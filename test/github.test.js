import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRepo, fromGitHub, MAX_FILES } from '../src/io/github.js';

const SHA = 'a'.repeat(40);
const blob = (path, mode = '100644') => ({ path, mode, type: 'blob' });

/** A stand-in for GitHub: refs that resolve, and the tree of the repository. */
function github(tree, { refs = ['HEAD'], truncated = false } = {}) {
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    if (url.includes('/commits/')) {
      return refs.includes(url.split('/commits/')[1]) ? new Response(SHA) : new Response('', { status: 422 });
    }
    if (url.includes('/git/trees/')) return Response.json({ tree, truncated });
    return new Response(`# ${url.split(`/${SHA}/`)[1]}\n`);
  };
  return { fetcher, calls };
}

test('parseRepo accepts the usual ways of naming a repository', () => {
  for (const s of ['o/r', ' o/r/ ', 'https://github.com/o/r', 'github.com/o/r.git', 'git@github.com:o/r.git',
    'ssh://git@github.com/o/r', 'https://www.github.com/o/r?tab=readme#x']) {
    assert.deepEqual(parseRepo(s), { owner: 'o', repo: 'r', rest: [], isFile: false }, s);
  }
  assert.deepEqual(parseRepo('https://github.com/o/r/tree/main/infra/prod').rest, ['main', 'infra', 'prod']);
  assert.equal(parseRepo('https://github.com/o/r/blob/main/main.tf').isFile, true);
});

test('parseRepo rejects anything that is not a GitHub repository', () => {
  for (const s of ['', 'r', 'https://gitlab.com/o/r', 'o/..', 'o/r/issues/1', 'o/r/tree', 'o/r/tree/main/%2E%2E', 'o/r%zz', '../r', null]) {
    assert.equal(parseRepo(s), null, String(s));
  }
});

test('fromGitHub loads only Terraform files, keeping repository paths', async () => {
  const { fetcher, calls } = github([
    blob('README.md'), blob('infra/main.tf'), blob('infra/dev.tfvars'), blob('.infraz.json'),
    blob('infra/.terraform/modules/x.tf'), blob('infra/link.tf', '120000'), { path: 'infra', type: 'tree', mode: '040000' },
  ]);
  const r = await fromGitHub('o/r', fetcher);
  assert.deepEqual(Object.keys(r.files).sort(), ['.infraz.json', 'infra/dev.tfvars', 'infra/main.tf']);
  assert.equal(r.files['infra/main.tf'], '# infra/main.tf\n');
  assert.equal(r.name, 'r');
  assert.equal(r.truncated, false);
  assert.equal(calls.length, 5);
});

test('fromGitHub opens one folder, on a branch whose name has a slash', async () => {
  const { fetcher } = github([blob('envs/prod/main.tf'), blob('envs/production/other.tf'), blob('root.tf')], { refs: ['feature/x'] });
  for (const url of ['o/r/tree/feature/x/envs/prod', 'o/r/blob/feature/x/envs/prod/main.tf']) {
    const r = await fromGitHub(url, fetcher);
    assert.deepEqual(Object.keys(r.files), ['main.tf'], url);
    assert.equal(r.name, 'prod');
  }
});

test('fromGitHub encodes file names in download URLs', async () => {
  const { fetcher, calls } = github([blob('a b/#1.tf')]);
  await fromGitHub('o/r', fetcher);
  assert.ok(calls.at(-1).endsWith(`/${SHA}/a%20b/%231.tf`));
});

test('fromGitHub explains why nothing was loaded', async () => {
  await assert.rejects(fromGitHub('nope', github([]).fetcher), /Enter a GitHub repository/);
  await assert.rejects(fromGitHub('o/r', github([blob('README.md'), blob('.infraz.json')]).fetcher), /No \.tf files found in o\/r/);
  await assert.rejects(fromGitHub('o/r/tree/gone', github([]).fetcher), /not found/);
  const many = Array.from({ length: MAX_FILES + 1 }, (_, i) => blob(`f${i}.tf`));
  await assert.rejects(fromGitHub('o/r', github(many).fetcher), /limit/);
  await assert.rejects(fromGitHub('o/r', async () => new Response('', { status: 404 })), /Only public repositories/);
  await assert.rejects(fromGitHub('o/r', async () => new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0' } })), /rate limit/);
  await assert.rejects(fromGitHub('o/r', async () => { throw new TypeError('offline'); }), /Could not reach GitHub/);
});
