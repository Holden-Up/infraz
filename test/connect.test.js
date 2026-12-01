import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findRule, PALETTE, CONTAINERS } from '../src/catalog.js';
import { applyOp } from '../src/hcl/writer.js';
import { parseHCL } from '../src/hcl/parser.js';
import { buildModel } from '../src/hcl/model.js';

const attrOf = (from, to) => findRule(from, to)?.attr;
const blocks = (...types) => ({ 'main.tf': types.map((t) => `resource "${t}" "${t.split('_').pop()}" {\n}\n`).join('\n') });
/** Connect two otherwise empty resources and return the source block's text. */
function connected(from, to, files = blocks(from, to)) {
  const id = (t) => `|${t}.${t.split('_').pop()}`;
  const r = applyOp(files, { t: 'connect', from: id(from), to: id(to) });
  assert.ifError(r.error);
  const text = r.files['main.tf'];
  assert.deepEqual(parseHCL(text).errors, []);
  assert.ok(buildModel(r.files).edges.some((e) => e.from === id(from) && e.to === id(to)), 'edge is drawn');
  return text.slice(0, text.indexOf(`resource "${to}"`));
}

test('connect: each service gets its own KMS argument', () => {
  const expected = {
    aws_lambda_function: 'kms_key_arn', aws_dynamodb_table: 'server_side_encryption.kms_key_arn',
    aws_sqs_queue: 'kms_master_key_id', aws_sns_topic: 'kms_master_key_id', aws_ecr_repository: 'encryption_configuration.kms_key',
    aws_db_instance: 'kms_key_id', aws_efs_file_system: 'kms_key_id', aws_cloudwatch_log_group: 'kms_key_id',
  };
  for (const [type, attr] of Object.entries(expected)) assert.equal(attrOf(type, 'aws_kms_key'), attr, type);
  const takesKey = PALETTE.aws.map(([t]) => t).filter((t) => findRule(t, 'aws_kms_key'));
  assert.deepEqual(takesKey.sort(), Object.keys(expected).sort(), 'no other palette resource has a KMS argument');
});

test('connect: arguments the key depends on are written too', () => {
  assert.match(connected('aws_dynamodb_table', 'aws_kms_key'), /server_side_encryption \{\s+kms_key_arn = aws_kms_key\.key\.arn\s+enabled = true/);
  assert.match(connected('aws_ecr_repository', 'aws_kms_key'), /encryption_configuration \{\s+kms_key = aws_kms_key\.key\.arn\s+encryption_type = "KMS"/);
  assert.match(connected('aws_efs_file_system', 'aws_kms_key'), /encrypted = true/);
  const off = { 'main.tf': 'resource "aws_db_instance" "instance" {\n  storage_encrypted = false\n}\n\nresource "aws_kms_key" "key" {\n}\n' };
  const db = connected('aws_db_instance', 'aws_kms_key', off);
  assert.match(db, /storage_encrypted = true/);
  assert.doesNotMatch(db, /false/);
});

test('connect: ElastiCache takes security_group_ids', () => {
  for (const t of ['aws_elasticache_cluster', 'aws_elasticache_replication_group']) assert.equal(attrOf(t, 'aws_security_group'), 'security_group_ids', t);
  assert.equal(attrOf('aws_lb', 'aws_security_group'), 'security_groups');
});

test('connect: the two generations of Cloud Functions name the bucket differently', () => {
  assert.equal(attrOf('google_cloudfunctions_function', 'google_storage_bucket'), 'source_archive_bucket');
  assert.match(connected('google_cloudfunctions2_function', 'google_storage_bucket'),
    /build_config \{\s+source \{\s+storage_source \{\s+bucket = google_storage_bucket\.bucket\.name/);
});

test('connect: Azure arguments are only written where they exist', () => {
  assert.equal(attrOf('azurerm_service_plan', 'azurerm_subnet'), undefined);
  assert.equal(attrOf('azurerm_linux_function_app', 'azurerm_subnet'), 'virtual_network_subnet_id');
  assert.equal(attrOf('azurerm_linux_virtual_machine', 'azurerm_subnet'), undefined);
  assert.equal(attrOf('azurerm_postgresql_flexible_server', 'azurerm_subnet'), 'delegated_subnet_id');
  assert.equal(attrOf('azurerm_storage_account', 'azurerm_log_analytics_workspace'), undefined);
  assert.equal(attrOf('azurerm_kubernetes_cluster', 'azurerm_log_analytics_workspace'), 'oms_agent.log_analytics_workspace_id');
  for (const t of ['azurerm_resource_group', 'azurerm_storage_container', 'azurerm_role_assignment', 'azurerm_lb_rule', 'azurerm_subnet_network_security_group_association']) {
    assert.equal(attrOf(t, 'azurerm_resource_group'), undefined, t);
  }
  for (const t of ['azurerm_subnet', 'azurerm_storage_account', 'azurerm_lb', 'azurerm_postgresql_flexible_server', 'azurerm_cosmosdb_account']) {
    assert.equal(attrOf(t, 'azurerm_resource_group'), 'resource_group_name', t);
  }
});

test('connect: a resource with no matching argument falls back to depends_on', () => {
  assert.match(connected('azurerm_service_plan', 'azurerm_subnet'), /depends_on = \[azurerm_subnet\.subnet\]/);
});

test('connect: a blob container moves to storage_account_id', () => {
  const old = { 'main.tf': 'resource "azurerm_storage_container" "container" {\n  name                 = "a"\n  storage_account_name = "old"\n}\n\nresource "azurerm_storage_account" "account" {\n}\n' };
  const text = connected('azurerm_storage_container', 'azurerm_storage_account', old);
  assert.match(text, /storage_account_id\s+= azurerm_storage_account\.account\.id/);
  assert.doesNotMatch(text, /storage_account_name/);
});

test('connect: a new load balancer frontend is named, an existing name is kept', () => {
  assert.match(connected('azurerm_lb', 'azurerm_subnet'), /frontend_ip_configuration \{\s+subnet_id = azurerm_subnet\.subnet\.id\s+name = "internal"/);
  const named = { 'main.tf': 'resource "azurerm_lb" "lb" {\n  frontend_ip_configuration {\n    name = "mine"\n  }\n}\n\nresource "azurerm_public_ip" "ip" {\n}\n' };
  const text = connected('azurerm_lb', 'azurerm_public_ip', named);
  assert.match(text, /name = "mine"/);
  assert.doesNotMatch(text, /internal/);
});

test('connect: resources placed through a subnet argument are drawn inside the subnet', () => {
  for (const t of ['azurerm_linux_function_app', 'azurerm_lb', 'azurerm_postgresql_flexible_server']) {
    assert.ok(CONTAINERS.azurerm_subnet.includes(attrOf(t, 'azurerm_subnet')), t);
  }
});

test('connect: security groups on endpoints, interfaces and brokers', () => {
  assert.equal(attrOf('aws_vpc_endpoint', 'aws_security_group'), 'security_group_ids');
  assert.equal(attrOf('aws_network_interface', 'aws_security_group'), 'security_groups');
  assert.equal(attrOf('aws_mq_broker', 'aws_security_group'), 'security_groups');
  assert.equal(attrOf('aws_instance', 'aws_security_group'), 'vpc_security_group_ids');
});

const disconnected = (files, from, to) => {
  const edge = buildModel(files).edges.find((e) => e.from === from && e.to === to);
  const r = applyOp(files, { t: 'disconnect', from, to, attr: edge.attr });
  assert.ifError(r.error);
  assert.deepEqual(parseHCL(r.files['main.tf']).errors, []);
  return r.files['main.tf'];
};

test('connect: a Pub/Sub trigger is complete, and is removed as a whole', () => {
  const cases = [
    ['google_cloudfunctions_function', 'resource', 'google.pubsub.topic.publish'],
    ['google_cloudfunctions2_function', 'pubsub_topic', 'google.cloud.pubsub.topic.v1.messagePublished'],
  ];
  for (const [type, arg, event] of cases) {
    const files = { 'main.tf': `resource "${type}" "f" {\n  name         = "f"\n  trigger_http = true\n}\n\nresource "google_pubsub_topic" "t" {\n}\n` };
    const r = applyOp(files, { t: 'connect', from: `|${type}.f`, to: '|google_pubsub_topic.t' });
    const text = r.files['main.tf'];
    assert.match(text, new RegExp(`event_trigger \\{\\s+${arg} = google_pubsub_topic\\.t\\.id\\s+event_type = "${event}"`));
    // Only first-generation functions have trigger_http, which excludes event_trigger.
    assert.equal(text.includes('trigger_http'), type === 'google_cloudfunctions2_function');
    assert.doesNotMatch(disconnected(r.files, `|${type}.f`, '|google_pubsub_topic.t'), /event_trigger|event_type|\n\n\}/);
  }
});

const TABLE = '|aws_route_table.rt', IGW = '|aws_internet_gateway.igw', NAT = '|aws_nat_gateway.nat';
const table = (body = '') => ({
  'main.tf': `resource "aws_route_table" "rt" {\n${body}}\n\nresource "aws_internet_gateway" "igw" {\n}\n\nresource "aws_nat_gateway" "nat" {\n}\n`,
});
const route = (files, to) => applyOp(files, { t: 'connect', from: TABLE, to });
const routesOf = (text) => parseHCL(text).blocks[0].blocks.map((b) => Object.fromEntries(b.attrs.map((a) => [a.key, a.value])));

test('connect: a new route has a destination', () => {
  assert.deepEqual(routesOf(route(table(), IGW).files['main.tf']), [{ cidr_block: '"0.0.0.0/0"', gateway_id: 'aws_internet_gateway.igw.id' }]);
});

test('connect: a route never gets two targets', () => {
  const first = route(table(), IGW).files;
  assert.deepEqual(route(first, IGW).files, first, 'same target again changes nothing');
  const swapped = route(first, NAT);
  assert.deepEqual(routesOf(swapped.files['main.tf']), [{ cidr_block: '"0.0.0.0/0"', nat_gateway_id: 'aws_nat_gateway.nat.id' }]);
  assert.match(swapped.message, /instead of aws_internet_gateway\.igw\.id/);
});

test('connect: other routes are kept, and each can be removed on its own', () => {
  const specific = '  route {\n    cidr_block     = "10.1.0.0/16"\n    nat_gateway_id = aws_nat_gateway.nat.id\n  }\n';
  const both = route(table(specific), IGW).files;
  assert.equal(routesOf(both['main.tf']).length, 2);
  const left = disconnected(both, TABLE, IGW);
  assert.deepEqual(routesOf(left), [{ cidr_block: '"10.1.0.0/16"', nat_gateway_id: 'aws_nat_gateway.nat.id' }]);
  assert.deepEqual(routesOf(disconnected(both, TABLE, NAT)), [{ cidr_block: '"0.0.0.0/0"', gateway_id: 'aws_internet_gateway.igw.id' }]);
});

test('connect: unfinished routes are completed', () => {
  const destinationOnly = route(table('  route {\n    ipv6_cidr_block = "::/0"\n  }\n'), IGW).files['main.tf'];
  assert.deepEqual(routesOf(destinationOnly), [{ ipv6_cidr_block: '"::/0"', gateway_id: 'aws_internet_gateway.igw.id' }]);
  const targetOnly = route(table('  route {\n    gateway_id = aws_internet_gateway.igw.id\n  }\n'), NAT).files['main.tf'];
  assert.deepEqual(routesOf(targetOnly), [{ nat_gateway_id: 'aws_nat_gateway.nat.id', cidr_block: '"0.0.0.0/0"' }]);
});

test('connect: route written as an argument is not touched', () => {
  const files = table('  route = []\n');
  const r = route(files, IGW);
  assert.match(r.error, /edit it in the code/);
  assert.deepEqual(r.files, files);
});

const standalone = (body = '') => ({
  'main.tf': `resource "aws_route" "r" {\n  route_table_id = "rtb"\n${body}}\n\nresource "aws_internet_gateway" "igw" {\n}\n\nresource "aws_nat_gateway" "nat" {\n}\n`,
});
const point = (files, to) => applyOp(files, { t: 'connect', from: '|aws_route.r', to });
const argsOf = (text) => Object.fromEntries(parseHCL(text).blocks[0].attrs.map((a) => [a.key, a.value]));

test('connect: an aws_route gets a destination and keeps one target', () => {
  const first = point(standalone(), IGW).files;
  assert.deepEqual(argsOf(first['main.tf']), { route_table_id: '"rtb"', destination_cidr_block: '"0.0.0.0/0"', gateway_id: 'aws_internet_gateway.igw.id' });
  assert.deepEqual(point(first, IGW).files, first, 'same target again changes nothing');
  const swapped = point(first, NAT);
  assert.deepEqual(argsOf(swapped.files['main.tf']), { route_table_id: '"rtb"', destination_cidr_block: '"0.0.0.0/0"', nat_gateway_id: 'aws_nat_gateway.nat.id' });
  assert.match(swapped.message, /instead of aws_internet_gateway\.igw\.id/);
});

test('connect: an aws_route keeps its own destination and loses extra targets', () => {
  const body = '  destination_ipv6_cidr_block = "::/0"\n  gateway_id                  = aws_internet_gateway.igw.id\n  nat_gateway_id              = aws_nat_gateway.nat.id\n';
  const text = point(standalone(body), NAT).files['main.tf'];
  assert.deepEqual(argsOf(text), { route_table_id: '"rtb"', destination_ipv6_cidr_block: '"::/0"', nat_gateway_id: 'aws_nat_gateway.nat.id' });
});

const frontendOf = (text) => parseHCL(text).blocks[0].blocks.map((b) => b.attrs.map((a) => a.key).sort());
const lbFiles = (body) => ({
  'main.tf': `resource "azurerm_lb" "lb" {\n${body}}\n\nresource "azurerm_subnet" "s" {\n}\n\nresource "azurerm_public_ip" "ip" {\n}\n`,
});
const lbTo = (files, to) => applyOp(files, { t: 'connect', from: '|azurerm_lb.lb', to });

test('connect: a load balancer frontend is public or internal, never both', () => {
  const publicLb = lbFiles('  frontend_ip_configuration {\n    name                 = "front"\n    public_ip_address_id = azurerm_public_ip.ip.id\n  }\n');
  const internal = lbTo(publicLb, '|azurerm_subnet.s');
  assert.deepEqual(frontendOf(internal.files['main.tf']), [['name', 'subnet_id']]);
  assert.match(internal.message, /removed public_ip_address_id/);
  const pinned = lbTo({ 'main.tf': internal.files['main.tf'].replace('subnet_id', 'private_ip_address_allocation = "Dynamic"\n    zones = ["1"]\n    subnet_id') }, '|azurerm_public_ip.ip');
  assert.deepEqual(frontendOf(pinned.files['main.tf']), [['name', 'public_ip_address_id']]);
});

test('connect: several frontends of the other kind are left for the user', () => {
  const one = '  frontend_ip_configuration {\n    name                 = "a"\n    public_ip_address_id = azurerm_public_ip.ip.id\n  }\n';
  const files = lbFiles(one + one.replace('"a"', '"b"'));
  const r = lbTo(files, '|azurerm_subnet.s');
  assert.match(r.error, /edit them in the code/);
  assert.deepEqual(r.files, files);
});
