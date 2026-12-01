// Import the Terraform files of a public GitHub repository, straight from the browser.
// The REST API lists the files; their contents come from raw.githubusercontent.com,
// which does not count against the API rate limit.
import { wanted } from './importers.js';

const API = 'https://api.github.com/repos';
const RAW = 'https://raw.githubusercontent.com';
export const MAX_FILES = 400;
const PARALLEL = 8;

const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

/**
 * Accepts "owner/repo", a github.com URL (optionally .../tree/<ref>/<folder> or
 * .../blob/<ref>/<file>) or an SSH remote. Returns {owner, repo, rest, isFile},
 * where rest holds the ref and folder segments, or null if it is not a repository.
 */
export function parseRepo(input) {
  let s = String(input ?? '').trim()
    .replace(/^git@github\.com:/i, '')
    .replace(/^(?:(?:https?|ssh):\/\/)?(?:git@|www\.)?github\.com\//i, '');
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null;
  s = s.split(/[?#]/)[0];
  let parts;
  try { parts = s.split('/').filter(Boolean).map(decodeURIComponent); } catch { return null; }
  const [owner, name, kind, ...rest] = parts;
  const repo = name?.replace(/\.git$/i, '');
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(owner || '') || !/^[\w.-]+$/.test(repo || '') || /^\.\.?$/.test(repo)) return null;
  if (kind && ((kind !== 'tree' && kind !== 'blob') || !rest.length)) return null;
  if (rest.some((p) => p === '.' || p === '..')) return null;
  return { owner, repo, rest, isFile: kind === 'blob' };
}

async function request(fetcher, url, accept) {
  let res;
  try {
    res = await fetcher(url, accept ? { headers: { accept } } : undefined);
  } catch {
    throw new Error('Could not reach GitHub. Check your connection.');
  }
  if (res.ok) return res;
  if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
    const when = reset ? ` after ${new Date(reset).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ' later';
    throw new Error(`GitHub rate limit reached. Try again${when}.`);
  }
  const message = res.status === 404 ? 'Repository not found. Only public repositories can be opened.'
    : res.status === 409 ? 'That repository is empty.'
      : `GitHub request failed (${res.status})`;
  throw Object.assign(new Error(message), { status: res.status });
}

/** Branch names may contain "/", so try longer prefixes of the URL path until one is a ref. */
async function resolveRef(fetcher, base, rest) {
  for (let n = rest.length ? 1 : 0; n <= rest.length; n++) {
    const ref = n ? rest.slice(0, n).join('/') : 'HEAD';
    try {
      const res = await request(fetcher, `${base}/commits/${encodePath(ref)}`, 'application/vnd.github.sha');
      return { sha: (await res.text()).trim(), path: rest.slice(n).join('/') };
    } catch (e) {
      if (e.status !== 422) throw e;
    }
  }
  throw new Error('Branch, tag or commit not found');
}

/** Returns {files, name, truncated}. Paths are relative to the folder in the URL, if any. */
export async function fromGitHub(input, fetcher = (...a) => fetch(...a)) {
  const spec = parseRepo(input);
  if (!spec) throw new Error('Enter a GitHub repository, such as owner/repo or https://github.com/owner/repo');
  const { owner, repo } = spec;
  const base = `${API}/${owner}/${repo}`;
  const { sha, path } = await resolveRef(fetcher, base, spec.rest);
  const { tree, truncated } = await (await request(fetcher, `${base}/git/trees/${sha}?recursive=1`)).json();

  const dir = spec.isFile ? path.split('/').slice(0, -1).join('/') : path;
  const prefix = dir ? `${dir}/` : '';
  // Mode 120000 is a symlink: its content is only the path it points to.
  const found = tree.filter((e) => e.type === 'blob' && e.mode !== '120000' && e.path.startsWith(prefix) && wanted(e.path.slice(prefix.length)));
  if (!found.some((e) => /\.(tf|tfvars)$/.test(e.path))) {
    const where = dir ? `${owner}/${repo}/${dir}` : `${owner}/${repo}`;
    throw new Error(truncated ? `${where} is too large to search completely, and no .tf files were found` : `No .tf files found in ${where}`);
  }
  if (found.length > MAX_FILES) {
    throw new Error(`${found.length} Terraform files found (limit ${MAX_FILES}). Paste the URL of one folder instead.`);
  }

  const files = {};
  let next = 0;
  const worker = async () => {
    while (next < found.length) {
      const e = found[next++];
      const res = await request(fetcher, `${RAW}/${owner}/${repo}/${sha}/${encodePath(e.path)}`);
      files[e.path.slice(prefix.length)] = await res.text();
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return { files, name: dir.split('/').pop() || repo, truncated: !!truncated };
}
