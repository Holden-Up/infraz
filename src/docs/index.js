// Everything the documentation viewer shows.
import aws from './aws.js';
import google from './google.js';
import azurerm from './azure.js';

export const DOCS = { aws, google, azurerm };

/** Registry page of a resource type. */
export function registryUrl(provider, type) {
  const name = type.slice(type.indexOf('_') + 1);
  return `https://registry.terraform.io/providers/hashicorp/${provider}/latest/docs/resources/${name}`;
}

export const isBlocks = (code) => /^(resource|data) "/.test(code);
const squash = (s) => s.replace(/[ \t]+/g, ' ').trim();
const indentOf = (s) => s.length - s.trimStart().length;

/**
 * The HCL to show for a connection of `type`. Arguments are shown inside the
 * blocks that enclose them in the sample, so nested ones land in the right place.
 */
export function snippetFor(provider, type, code) {
  if (isBlocks(code)) return code;
  const wanted = code.split('\n').map(squash);
  for (const [, sample] of DOCS[provider][type].samples) {
    const lines = sample.split('\n');
    const at = lines.findIndex((_, i) => wanted.every((w, j) => squash(lines[i + j] || '') === w));
    if (at < 0) continue;
    const open = [];
    const close = [];
    let depth = indentOf(lines[at]);
    for (let i = at - 1; i >= 0 && depth > 0; i--) {
      if (!lines[i].trim() || indentOf(lines[i]) >= depth || !/[{[(]$/.test(lines[i])) continue;
      depth = indentOf(lines[i]);
      open.unshift(lines[i]);
      close.push(lines.find((l, k) => k > at && indentOf(l) === depth && /^\s*[}\])]/.test(l)));
    }
    return [...open, ...lines.slice(at, at + wanted.length), ...close].join('\n');
  }
  return code;
}

/** Connections of a type: what it references, and which resources reference it. */
export function connectionsOf(provider, type) {
  const all = DOCS[provider];
  const uses = (all[type]?.links || []).map(([other, code]) => ({ other, code }));
  const usedBy = Object.entries(all)
    .filter(([other]) => other !== type)
    .flatMap(([other, d]) => (d.links || []).filter(([to]) => to === type).map(([, code]) => ({ other, code })));
  return { uses, usedBy };
}
