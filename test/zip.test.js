import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZip, writeZip } from '../src/io/zip.js';
import { normalizeRoot, wanted } from '../src/io/importers.js';

test('writeZip output round-trips through readZip', async () => {
  const files = { 'main.tf': 'resource "a" "b" {}\n', 'modules/net/vpc.tf': 'ünïcode = "✓"\n' };
  const zip = writeZip(files);
  const back = await readZip(zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength));
  assert.deepEqual(back, files);
});

test('readZip inflates deflated archives made by a real zip tool', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'infraz-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'proj/modules'), { recursive: true });
  writeFileSync(join(dir, 'proj/main.tf'), 'resource "aws_vpc" "main" {\n  cidr_block = "10.0.0.0/16"\n}\n'.repeat(20));
  writeFileSync(join(dir, 'proj/modules/x.tf'), 'variable "v" {}\n');
  writeFileSync(join(dir, 'proj/README.md'), '# hi');
  const zipPath = join(dir, 'p.zip');
  try {
    execFileSync('python3', ['-c', `import shutil; shutil.make_archive(${JSON.stringify(zipPath.slice(0, -4))}, 'zip', ${JSON.stringify(dir)}, 'proj')`]);
  } catch { t.skip('python3 not available'); return; }
  const buf = readFileSync(zipPath);
  const files = await readZip(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), wanted);
  assert.deepEqual(Object.keys(files).sort(), ['proj/main.tf', 'proj/modules/x.tf']);
  assert.match(files['proj/main.tf'], /cidr_block/);
  assert.deepEqual(Object.keys(normalizeRoot(files).files).sort(), ['main.tf', 'modules/x.tf']);
});

test('wanted skips .terraform and non-terraform files', () => {
  assert.ok(wanted('a/main.tf'));
  assert.ok(wanted('prod.tfvars'));
  assert.ok(!wanted('.terraform/modules/x/main.tf'));
  assert.ok(!wanted('README.md'));
});
