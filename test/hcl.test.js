import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHCL, splitTopLevel } from '../src/hcl/parser.js';
import { buildModel, findRefs } from '../src/hcl/model.js';
import { applyOp } from '../src/hcl/writer.js';

const MAIN = `# Network
resource "aws_vpc" "main" {
  cidr_block = "10.0.0.0/16" # comment
  tags = {
    Name = "main-\${var.env}"
  }
}

resource "aws_subnet" "a" {
  vpc_id     = aws_vpc.main.id
  cidr_block = cidrsubnet(aws_vpc.main.cidr_block,
    8, 1)
}

resource "aws_subnet" "b" {
  vpc_id = aws_vpc.main.id
}

resource "aws_security_group" "web" {
  vpc_id = aws_vpc.main.id
  ingress {
    from_port   = 443
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_instance" "web" {
  ami                    = data.aws_ami.ubuntu.id
  subnet_id              = aws_subnet.a.id
  vpc_security_group_ids = [aws_security_group.web.id]
  user_data              = <<-EOF
    #!/bin/bash
    echo "}{"
  EOF
}

resource "aws_lb" "app" {
  subnets = [aws_subnet.a.id, aws_subnet.b.id]
}

data "aws_ami" "ubuntu" {
  most_recent = true
}

module "db" {
  source = "./modules/db"
  vpc_id = aws_vpc.main.id
}
`;

const files = () => ({ 'main.tf': MAIN });

test('parses blocks, nested blocks, heredocs and multi-line expressions', () => {
  const r = parseHCL(MAIN);
  assert.deepEqual(r.errors, []);
  assert.equal(r.blocks.length, 8);
  const inst = r.blocks.find((b) => b.labels[1] === 'web' && b.labels[0] === 'aws_instance');
  assert.deepEqual(inst.attrs.map((a) => a.key), ['ami', 'subnet_id', 'vpc_security_group_ids', 'user_data']);
  const subnet = r.blocks.find((b) => b.labels[1] === 'a');
  assert.match(subnet.attrs[1].value, /8, 1\)$/);
  const sg = r.blocks.find((b) => b.labels[0] === 'aws_security_group');
  assert.equal(sg.blocks[0].type, 'ingress');
  assert.equal(sg.blocks[0].attrs[1].value, '["0.0.0.0/0"]');
});

test('one-line blocks and comments', () => {
  const r = parseHCL('variable "x" {}\nlocals { a = 1 }\n/* c */ output "o" { value = local.a } // tail\n');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.blocks.map((b) => b.type), ['variable', 'locals', 'output']);
  assert.equal(r.blocks[1].attrs[0].value, '1');
});

test('reports errors without throwing', () => {
  const r = parseHCL('resource "a" "b" {\n  x = 1\n');
  assert.equal(r.errors.length, 1);
});

test('findRefs and splitTopLevel', () => {
  assert.deepEqual(findRefs('"${aws_s3_bucket.b.arn}/*" module.x.out data.aws_ami.u.id var.v'), ['aws_s3_bucket.b', 'module.x', 'data.aws_ami.u']);
  assert.deepEqual(splitTopLevel('[a.id, "x,y", f(1, 2)]'), ['a.id', '"x,y"', 'f(1, 2)']);
  assert.equal(splitTopLevel('concat(a, b)'), null);
});

test('model: nodes, edges and containment', () => {
  const m = buildModel(files());
  assert.equal(m.nodes.size, 8);
  const has = (f, t, a) => m.edges.some((e) => e.from === `|${f}` && e.to === `|${t}` && e.attr === a);
  assert.ok(has('aws_subnet.a', 'aws_vpc.main', 'vpc_id'));
  assert.ok(has('aws_instance.web', 'data.aws_ami.ubuntu', 'ami'));
  assert.ok(has('aws_security_group.web', 'aws_vpc.main', 'vpc_id'));
  assert.ok(has('module.db', 'aws_vpc.main', 'vpc_id'));
  assert.equal(m.nodes.get('|aws_instance.web').parent, '|aws_subnet.a');
  assert.equal(m.nodes.get('|aws_subnet.a').parent, '|aws_vpc.main');
  // ALB spans two subnets: placed in their common parent (the VPC)
  assert.equal(m.nodes.get('|aws_lb.app').parent, '|aws_vpc.main');
  assert.equal(m.nodes.get('|module.db').moduleDir, 'modules/db');
});

test('connect sets scalar and list arguments by rule', () => {
  let r = applyOp(files(), { t: 'connect', from: '|aws_instance.web', to: '|aws_subnet.b' });
  assert.ifError(r.error);
  assert.match(r.files['main.tf'], /subnet_id\s+= aws_subnet\.b\.id/);
  r = applyOp(r.files, { t: 'connect', from: '|aws_lb.app', to: '|aws_security_group.web' });
  assert.match(r.files['main.tf'], /security_groups = \[aws_security_group\.web\.id\]/);
  // reverse direction resolves too: subnet -> instance means instance.subnet_id
  r = applyOp(files(), { t: 'connect', from: '|aws_subnet.b', to: '|aws_instance.web' });
  assert.equal(r.from, '|aws_instance.web');
  assert.equal(parseHCL(r.files['main.tf']).errors.length, 0);
});

test('connect without a rule falls back to depends_on', () => {
  const r = applyOp(files(), { t: 'connect', from: '|aws_lb.app', to: '|data.aws_ami.ubuntu' });
  assert.match(r.files['main.tf'], /depends_on = \[data\.aws_ami\.ubuntu\]/);
  const m = buildModel(r.files);
  assert.ok(m.edges.some((e) => e.attr === 'depends_on'));
});

test('connect creates nested blocks when needed', () => {
  const src = 'resource "google_compute_instance" "vm" {\n  name = "vm"\n}\n\nresource "google_compute_subnetwork" "s" {\n  name = "s"\n}\n';
  const r = applyOp({ 'main.tf': src }, { t: 'connect', from: '|google_compute_instance.vm', to: '|google_compute_subnetwork.s' });
  assert.match(r.files['main.tf'], /network_interface \{\n    subnetwork = google_compute_subnetwork\.s\.id\n  \}/);
  assert.deepEqual(parseHCL(r.files['main.tf']).errors, []);
});

test('disconnect removes list items and scalar attributes', () => {
  let r = applyOp(files(), { t: 'disconnect', from: '|aws_lb.app', to: '|aws_subnet.b', attr: 'subnets' });
  assert.match(r.files['main.tf'], /subnets = \[aws_subnet\.a\.id\]/);
  r = applyOp(files(), { t: 'disconnect', from: '|aws_instance.web', to: '|aws_subnet.a', attr: 'subnet_id' });
  assert.doesNotMatch(r.files['main.tf'], /subnet_id\s+= aws_subnet\.a/);
  assert.deepEqual(parseHCL(r.files['main.tf']).errors, []);
});

test('rename updates label and references', () => {
  const r = applyOp(files(), { t: 'rename', id: '|aws_vpc.main', name: 'core' });
  assert.ifError(r.error);
  const t = r.files['main.tf'];
  assert.match(t, /resource "aws_vpc" "core"/);
  assert.doesNotMatch(t, /aws_vpc\.main/);
  assert.match(t, /cidrsubnet\(aws_vpc\.core\.cidr_block/);
  assert.equal(applyOp(files(), { t: 'rename', id: '|aws_subnet.a', name: 'b' }).error, 'aws_subnet.b already exists');
});

test('delete removes the block and its leading comment', () => {
  const r = applyOp(files(), { t: 'delete', id: '|aws_vpc.main' });
  assert.doesNotMatch(r.files['main.tf'], /# Network/);
  assert.doesNotMatch(r.files['main.tf'], /resource "aws_vpc"/);
  assert.match(r.message, /still reference/);
});

test('add, setAttr, removeAttr, move, duplicate', () => {
  let r = applyOp({}, { t: 'add', path: 'net.tf', type: 'aws_sqs_queue', name: 'jobs' });
  assert.equal(r.files['net.tf'], 'resource "aws_sqs_queue" "jobs" {\n  name = "jobs"\n}\n');
  r = applyOp(r.files, { t: 'setAttr', id: '|aws_sqs_queue.jobs', path: 'delay_seconds', value: '5' });
  assert.match(r.files['net.tf'], /\n  delay_seconds = 5\n/);
  r = applyOp(r.files, { t: 'setAttr', id: '|aws_sqs_queue.jobs', path: 'name', value: '"work"' });
  assert.match(r.files['net.tf'], /name = "work"/);
  r = applyOp(r.files, { t: 'removeAttr', id: '|aws_sqs_queue.jobs', path: 'delay_seconds' });
  assert.equal(r.files['net.tf'], 'resource "aws_sqs_queue" "jobs" {\n  name = "work"\n}\n');
  r = applyOp(r.files, { t: 'duplicate', id: '|aws_sqs_queue.jobs', name: 'jobs_2' });
  assert.match(r.files['net.tf'], /"jobs_2"/);
  r = applyOp({ ...r.files, 'main.tf': MAIN }, { t: 'move', id: '|aws_sqs_queue.jobs', toPath: 'main.tf' });
  assert.match(r.files['main.tf'], /aws_sqs_queue" "jobs" \{/);
  assert.doesNotMatch(r.files['net.tf'], /"jobs"/);
});

test('empty block gets attribute on its own lines', () => {
  const r = applyOp({ 'a.tf': 'resource "aws_eip" "x" {}\n' }, { t: 'setAttr', id: '|aws_eip.x', path: 'domain', value: '"vpc"' });
  assert.equal(r.files['a.tf'], 'resource "aws_eip" "x" {\n  domain = "vpc"\n}\n');
});

test('modules in subfolders are scoped separately', () => {
  const m = buildModel({ 'main.tf': MAIN, 'modules/db/main.tf': 'resource "aws_vpc" "main" {}\nresource "aws_db_instance" "x" { vpc_id = aws_vpc.main.id }\n' });
  assert.ok(m.nodes.has('modules/db|aws_vpc.main'));
  assert.ok(m.edges.some((e) => e.from === 'modules/db|aws_db_instance.x' && e.to === 'modules/db|aws_vpc.main'));
  const r = applyOp({ 'main.tf': MAIN, 'modules/db/main.tf': 'resource "aws_vpc" "main" {}\n' }, { t: 'connect', from: '|aws_instance.web', to: 'modules/db|aws_vpc.main' });
  assert.ok(r.error);
});
