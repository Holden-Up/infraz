import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/state.js';
import { SAMPLES } from '../src/samples.js';

const fresh = (mode = 'live') => {
  const s = new Store();
  s.syncMode = mode;
  s.load({ ...SAMPLES.aws.files }, 'aws');
  return s;
};

test('load builds model, layers and positions for every node', () => {
  const s = fresh();
  assert.equal(s.model.nodes.size, 29);
  for (const id of s.model.nodes.keys()) assert.ok(s.meta.positions[id], `position for ${id}`);
  assert.ok(s.meta.layers.some((l) => l.id === 'cat:network'));
});

test('live mode: diagram edits write code immediately', () => {
  const s = fresh();
  s.dispatch({ t: 'connect', from: '|aws_instance.app_a', to: '|aws_subnet.public_a' });
  assert.match(s.code['compute.tf'], /subnet_id\s+= aws_subnet\.public_a\.id/);
  assert.equal(s.model.nodes.get('|aws_instance.app_a').parent, '|aws_subnet.public_a');
  assert.deepEqual(s.dirtyFiles, ['compute.tf']);
});

test('manual mode: edits queue until applied, code edits wait for refresh', () => {
  const s = fresh('manual');
  const before = s.code['data.tf'];
  const r = s.dispatch({ t: 'add', path: 'data.tf', type: 'aws_sqs_queue', name: 'jobs' }, { position: { x: 1, y: 2 } });
  assert.equal(s.code['data.tf'], before, 'code untouched');
  assert.ok(s.model.nodes.has(r.id), 'diagram previews it');
  assert.deepEqual(s.meta.positions[r.id], { x: 1, y: 2 });
  assert.equal(s.pendingOps.length, 1);

  s.setCode('variables.tf', s.code['variables.tf'] + '\nresource "aws_sns_topic" "alerts" {}\n');
  assert.ok(s.codeAhead);
  assert.ok(!s.model.nodes.has('|aws_sns_topic.alerts'));

  s.refreshDiagram({ quiet: true });
  assert.ok(s.model.nodes.has('|aws_sns_topic.alerts'));
  assert.ok(s.model.nodes.has(r.id), 'pending edit survives refresh');

  s.applyToCode();
  assert.match(s.code['data.tf'], /resource "aws_sqs_queue" "jobs"/);
  assert.equal(s.pendingOps.length, 0);
});

test('undo and redo restore code and diagram', () => {
  const s = fresh();
  const orig = s.code['network.tf'];
  s.dispatch({ t: 'delete', id: '|aws_eip.nat' });
  assert.ok(!s.model.nodes.has('|aws_eip.nat'));
  s.undo();
  assert.equal(s.code['network.tf'], orig);
  assert.ok(s.model.nodes.has('|aws_eip.nat'));
  s.redo();
  assert.ok(!s.model.nodes.has('|aws_eip.nat'));
});

test('rename keeps position and layer', () => {
  const s = fresh();
  const p = { ...s.meta.positions['|aws_vpc.main'] };
  s.assignLayer(['|aws_vpc.main'], s.addLayer('Core'));
  s.dispatch({ t: 'rename', id: '|aws_vpc.main', name: 'core' });
  assert.deepEqual(s.meta.positions['|aws_vpc.core'], p);
  assert.equal(s.layerOf(s.model.nodes.get('|aws_vpc.core')).name, 'Core');
  assert.equal(s.model.nodes.get('|aws_subnet.public_a').parent, '|aws_vpc.core');
});

test('renaming in the code editor carries the position over', () => {
  const s = fresh();
  const p = { ...s.meta.positions['|aws_eip.nat'] };
  s.setCode('network.tf', s.code['network.tf'].replace('"aws_eip" "nat"', '"aws_eip" "nat_ip"'));
  s.refreshDiagram({ quiet: true });
  assert.deepEqual(s.meta.positions['|aws_eip.nat_ip'], p);
});

test('hidden layers and folder scope filter visible nodes', () => {
  const s = fresh();
  const all = s.visibleIds().length;
  s.updateLayers((m) => { m.layers.find((l) => l.id === 'cat:security').visible = false; });
  assert.ok(s.visibleIds().length < all);
  s.setScope('modules/database');
  assert.ok(s.visibleIds().every((id) => id.startsWith('modules/database|')));
});

test('targetFile picks a sensible file', () => {
  const s = fresh();
  assert.equal(s.targetFile('network', ''), 'network.tf');
  assert.equal(s.targetFile('compute', ''), 'compute.tf');
  assert.equal(s.targetFile('messaging', 'modules/database'), 'modules/database/main.tf');
});

test('errors from ops are reported, not thrown', () => {
  const s = fresh();
  const toasts = [];
  s.addEventListener('toast', (e) => toasts.push(e.detail));
  const r = s.dispatch({ t: 'rename', id: '|aws_subnet.public_a', name: 'public_b' });
  assert.equal(r, null);
  assert.equal(toasts.at(-1).kind, 'error');
});
