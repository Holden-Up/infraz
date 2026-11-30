import { test } from 'node:test';
import assert from 'node:assert/strict';
import { complete, expand, depthAt } from '../src/ui/completion.js';
import { buildTree } from '../src/ui/explorer.js';
import { fuzzy } from '../src/ui/quickopen.js';
import { buildModel } from '../src/hcl/model.js';
import { Store } from '../src/state.js';
import { SAMPLES } from '../src/samples.js';
import { TEMPLATES } from '../src/templates.js';

const ctxOf = (code, path = 'main.tf') => ({ model: buildModel(code), code, path });
const at = (text) => { const pos = text.indexOf('|'); return { text: text.replace('|', ''), pos }; };

test('completion: resource types inside resource "…"', () => {
  const { text, pos } = at('resource "aws_s3|');
  const r = complete(text, pos, ctxOf({ 'main.tf': text }));
  assert.ok(r.items.some((i) => i.label === 'aws_s3_bucket'));
  assert.equal(r.from, pos - 'aws_s3'.length);
});

test('completion: typing a type name at top level offers a whole resource block', () => {
  const { text, pos } = at('aws_vp|');
  const r = complete(text, pos, ctxOf({ 'main.tf': text }));
  const vpc = r.items.find((i) => i.label === 'aws_vpc');
  assert.ok(vpc, 'aws_vpc offered');
  const x = expand(vpc.insert);
  assert.match(x.text, /^resource "aws_vpc" "vpc" \{\n  cidr_block/);
  assert.equal(x.text.slice(x.selStart, x.selEnd), 'vpc');
});

test('completion: block keywords at top level, not inside blocks', () => {
  const top = complete('var', 3, ctxOf({}));
  assert.ok(top.items.some((i) => i.label === 'variable'));
  const { text, pos } = at('resource "aws_instance" "a" {\n  co|\n}');
  const inner = complete(text, pos, ctxOf({ 'main.tf': text }));
  assert.ok(inner.items.some((i) => i.label === 'count'));
  assert.ok(!inner.items.some((i) => i.label === 'variable'));
});

test('completion: references, var. and attributes', () => {
  const code = {
    'main.tf': 'variable "region" {}\nresource "aws_vpc" "main" {}\nresource "aws_subnet" "a" {\n  vpc_id = \n}\n',
  };
  const ctx = ctxOf(code);
  const base = code['main.tf'];
  const p = base.indexOf('vpc_id = ') + 'vpc_id = '.length;
  const ins = (s) => base.slice(0, p) + s + base.slice(p);

  let t = ins('aws_vpc.m');
  let r = complete(t, p + 9, ctx);
  assert.deepEqual(r.items.map((i) => i.label), ['main']);

  t = ins('aws_vpc.main.');
  r = complete(t, p + 13, ctx);
  assert.ok(r.items.some((i) => i.label === 'id'));

  t = ins('var.');
  r = complete(t, p + 4, ctx);
  assert.deepEqual(r.items.map((i) => i.label), ['region']);

  t = ins('aws_v');
  r = complete(t, p + 5, ctx);
  assert.ok(r.items.some((i) => i.insert === 'aws_vpc.main.id'));
});

test('completion: nothing inside comments or plain strings', () => {
  assert.equal(complete('# aws_vp', 8, ctxOf({})), null);
  const t = 'resource "a" "b" {\n  name = "aws_vp';
  assert.equal(complete(t, t.length, ctxOf({})), null);
});

test('expand indents continuation lines and finds the placeholder', () => {
  const x = expand('locals {\n  {|}\n}', '  ');
  assert.equal(x.text, 'locals {\n    \n  }');
  assert.equal(x.selStart, x.selEnd);
  assert.equal(x.text.slice(0, x.selStart), 'locals {\n    ');
  assert.equal(depthAt('a {\n b { "}" \n', 14), 2);
});

test('explorer tree nests folders and keeps empty ones', () => {
  const t = buildTree(['main.tf', 'modules/db/main.tf', 'modules/db/vars.tf', 'env/prod.tfvars'], ['modules/cache']);
  assert.deepEqual([...t.dirs.keys()].sort(), ['env', 'modules']);
  assert.deepEqual([...t.dirs.get('modules').dirs.keys()].sort(), ['cache', 'db']);
  assert.equal(t.dirs.get('modules').dirs.get('db').files.length, 2);
  assert.deepEqual(t.files, ['main.tf']);
});

test('quick open fuzzy ranks prefix and path-segment matches first', () => {
  assert.ok(fuzzy('network.tf', 'net') > fuzzy('internet.tf', 'net'));
  assert.ok(fuzzy('aws_security_group.alb', 'asg') > 0);
  assert.equal(fuzzy('main.tf', 'xyz'), 0);
});

test('store: create, rename across folders, delete; positions follow; undo restores', () => {
  const s = new Store();
  s.syncMode = 'live';
  s.load({ ...SAMPLES.aws.files }, 'aws');
  s.createFile('extra.tf', 'resource "aws_sqs_queue" "jobs" {}\n');
  assert.ok(s.model.nodes.has('|aws_sqs_queue.jobs'));
  const pos = s.meta.positions['|aws_sqs_queue.jobs'];
  assert.ok(pos);

  assert.equal(s.movePaths([['extra.tf', 'queues/extra.tf']]), 1);
  assert.ok(!('extra.tf' in s.code) && 'queues/extra.tf' in s.code);
  assert.ok(s.model.nodes.has('queues|aws_sqs_queue.jobs'));
  assert.deepEqual(s.meta.positions['queues|aws_sqs_queue.jobs'], pos);

  // folder move
  s.movePaths([['queues/', 'svc/queues/']]);
  assert.ok('svc/queues/extra.tf' in s.code);

  assert.equal(s.deletePaths(['svc/']), 1);
  assert.ok(!Object.keys(s.code).some((p) => p.startsWith('svc/')));
  s.undo();
  assert.ok('svc/queues/extra.tf' in s.code);
  // renaming onto an existing file is refused
  assert.equal(s.movePaths([['svc/queues/extra.tf', 'compute.tf']]), 0);
});

test('store: createFile with no project starts one', () => {
  const s = new Store();
  s.createFile('main.tf', '');
  assert.equal(s.project.name, 'untitled');
  assert.deepEqual(Object.keys(s.code), ['main.tf']);
});

test('templates parse cleanly', () => {
  for (const [k, t] of Object.entries(TEMPLATES)) {
    const m = buildModel(t.files);
    assert.equal(m.errors.length, 0, `${k}: ${JSON.stringify(m.errors)}`);
  }
});

test('store: layer colors from .infraz.json must be plain hex', () => {
  const layer = (id, color) => ({ id, name: id, color, visible: true, locked: false });
  const meta = {
    layers: [
      layer('cat:network', 'red;background-image:url(https://example.com/x)'),
      layer('L1', 'url(https://example.com/x)'),
      layer('L2', '#AbC123'),
      layer('constructor', ['#ffffff']),
      null,
    ],
  };
  const s = new Store();
  s.load({ 'main.tf': 'resource "aws_vpc" "main" {}\n', '.infraz.json': JSON.stringify(meta) }, 'untrusted');
  const colors = Object.fromEntries(s.meta.layers.map((l) => [l.id, l.color]));
  assert.equal(colors['cat:network'], '#38bdf8');
  assert.equal(colors.L1, '#8b93a7');
  assert.equal(colors.L2, '#AbC123');
  assert.equal(colors.constructor, '#8b93a7');
  assert.ok(s.meta.layers.every((l) => /^#[0-9a-f]{6}$/i.test(l.color)));

  s.load({ 'main.tf': '', '.infraz.json': '{"layers":"nope"}' }, 'broken');
  assert.deepEqual(s.meta.layers, []);
});
