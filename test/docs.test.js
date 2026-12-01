import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOCS, connectionsOf, snippetFor, isBlocks } from '../src/docs/index.js';
import { PALETTE } from '../src/catalog.js';
import { buildModel } from '../src/hcl/model.js';

const squash = (s) => s.replace(/[ \t]+/g, ' ').trim();
/** All samples and connecting blocks of a provider, as the files of one module. */
function moduleOf(docs) {
  const files = {};
  const seen = new Set();
  Object.entries(docs).forEach(([type, d]) => {
    const parts = [...d.samples.map((s) => s[1]), ...(d.links || []).map((l) => l[1]).filter(isBlocks)];
    // A connecting block may repeat one that a sample already declares.
    const blocks = parts.join('\n\n').split(/\n\n(?=(?:#[^\n]*\n)*(?:resource|data|variable) ")/);
    files[`${type}.tf`] = blocks.filter((b) => {
      const head = b.match(/^(?:resource|data|variable)(?: "[^"]+")+/m)?.[0];
      if (!head || seen.has(head)) return !head;
      seen.add(head);
      return true;
    }).join('\n\n') + '\n';
  });
  return files;
}

for (const [provider, docs] of Object.entries(DOCS)) {
  test(`docs: every ${provider} palette resource has samples, and nothing else is listed`, () => {
    assert.deepEqual(Object.keys(docs).sort(), PALETTE[provider].map((e) => e[0]).sort());
    for (const [type, d] of Object.entries(docs)) {
      assert.ok(d.about, type);
      assert.ok(d.samples.length, type);
      assert.ok(d.samples.some(([, code]) => code.includes(`"${type}"`)), `${type} sample declares it`);
    }
  });

  test(`docs: ${provider} samples parse, and every reference in them is declared`, () => {
    const files = moduleOf(docs);
    const model = buildModel(files);
    assert.deepEqual(model.errors ?? [], []);
    const declared = new Set([...model.nodes.values()].map((n) => n.address));
    for (const [file, text] of Object.entries(files)) {
      const code = text.replace(/^\s*#.*$/gm, '');
      for (const [ref] of code.matchAll(/(?<![\w./-])(?:data\.)?(?:aws|google|azurerm)_[a-z0-9_]+\.[a-z_][\w-]*(?=[.[\]},)\s"])/g)) {
        assert.ok(declared.has(ref), `${file}: ${ref} is not declared`);
      }
    }
  });

  test(`docs: ${provider} connections point at known resources and match a sample`, () => {
    for (const [type, d] of Object.entries(docs)) {
      for (const [to, code] of d.links || []) {
        assert.ok(docs[to], `${type} -> ${to}`);
        if (isBlocks(code)) {
          assert.ok(code.includes(`${to}.`) && (code.includes(`${type}.`) || code.includes('# then, inside')), `${type} -> ${to} block joins both`);
          continue;
        }
        assert.ok(code.includes(`${to}.`), `${type} -> ${to} references it`);
        const sample = d.samples.map(([, s]) => squash(s)).join('\n').split('\n').map(squash);
        for (const line of code.split('\n')) assert.ok(sample.includes(squash(line)), `${type} -> ${to}: "${line}" is not in a sample`);
      }
    }
  });
}

test('docs: connections are listed from both ends', () => {
  const vpc = connectionsOf('aws', 'aws_vpc');
  assert.equal(vpc.uses.length, 0);
  assert.ok(vpc.usedBy.some((c) => c.other === 'aws_subnet' && c.code === 'vpc_id = aws_vpc.main.id'));
  assert.ok(connectionsOf('aws', 'aws_subnet').uses.some((c) => c.other === 'aws_vpc'));
});

test('docs: a connecting argument is shown inside its enclosing blocks', () => {
  assert.equal(snippetFor('aws', 'aws_lambda_function', 'subnet_ids = [aws_subnet.main.id]'), `resource "aws_lambda_function" "private" {
  vpc_config {
    subnet_ids         = [aws_subnet.main.id]
  }
}`);
  assert.equal(snippetFor('aws', 'aws_sqs_queue', 'deadLetterTargetArn = aws_sqs_queue.dead_letters.arn'), `resource "aws_sqs_queue" "orders" {
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dead_letters.arn
  })
}`);
});

test('docs: every connection snippet is balanced HCL', () => {
  for (const [provider, docs] of Object.entries(DOCS)) {
    for (const [type, d] of Object.entries(docs)) {
      for (const [to, code] of d.links || []) {
        const shown = snippetFor(provider, type, code);
        if (!isBlocks(code)) assert.ok(shown.startsWith('resource "'), `${type} -> ${to}`);
        assert.deepEqual(buildModel({ 'a.tf': `${shown}\n` }).errors, [], `${type} -> ${to}`);
      }
    }
  }
});
