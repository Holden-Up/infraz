// Documentation viewer: samples and connections for every palette resource.
// A tab per cloud, a menu of its resources, and the page of the selected one.
import { DOCS, connectionsOf, snippetFor, isBlocks, registryUrl } from '../docs/index.js';
import { PALETTE, PROVIDERS, CATEGORIES, categoryOf, typeLabel } from '../catalog.js';
import { iconSvg, resourceIconName } from './icons.js';
import { highlight } from './editor.js';
import { esc, h } from './widgets.js';

const KEY = 'infraz:docs';
const CLOUDS = Object.keys(DOCS);

/** The cloud and, for each cloud, the resource last viewed. Unknown values fall back. */
function restore() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* storage unavailable or invalid */ }
  const provider = CLOUDS.includes(saved?.provider) ? saved.provider : CLOUDS[0];
  const types = Object.fromEntries(CLOUDS.map((p) => {
    const t = saved?.types?.[p];
    return [p, Object.hasOwn(DOCS[p], t ?? '') ? t : PALETTE[p][0][0]];
  }));
  return { provider, types };
}

function remember(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
}

const codeBlock = (heading, code) => `
  <div class="docs-code">
    <header><span>${heading}</span><button type="button" class="btn ghost sm" data-copy>${iconSvg('copy', 13)} Copy</button></header>
    <pre><code>${highlight(code)}</code></pre>
  </div>`;

function connectionSection(provider, title, items) {
  if (!items.length) return '';
  return `<section><h4>${title}</h4>${items.map(({ owner, other, code }) => {
    const snippet = snippetFor(provider, owner, code);
    // A sample may declare helper resources (a node pool, say), so name the one the argument is in.
    const where = isBlocks(code) ? 'add these blocks' : `set in <code>${snippet.match(/^resource "([^"]+)"/)[1]}</code>`;
    const link = `<button type="button" class="docs-link" data-go="${other}">${other}</button>`;
    return codeBlock(`${link} <small>· ${where}</small>`, snippet);
  }).join('')}</section>`;
}

export function openDocs() {
  if (document.querySelector('dialog.docs')) return;
  const state = restore();
  const d = h(`<dialog class="dialog docs" aria-labelledby="docs-title">
    <div class="docs-head">${iconSvg('book', 18)}<h3 id="docs-title">Documentation</h3>
      <button type="button" class="icon-btn" data-close title="Close (Esc)">${iconSvg('x', 16)}</button></div>
    <div class="docs-tabs" role="tablist">${CLOUDS.map((p) => `
      <button type="button" role="tab" data-prov="${p}" style="--prov:${PROVIDERS[p].color}"><i></i>${PROVIDERS[p].label}</button>`).join('')}</div>
    <div class="docs-body">
      <nav class="docs-menu" aria-label="Resources"></nav>
      <article class="docs-page" tabindex="-1"></article>
    </div>
  </dialog>`);
  const menu = d.querySelector('.docs-menu');
  const page = d.querySelector('.docs-page');

  const renderMenu = () => {
    const order = Object.keys(CATEGORIES);
    const groups = Object.groupBy
      ? Object.groupBy(PALETTE[state.provider], ([type]) => categoryOf(type, 'resource'))
      : PALETTE[state.provider].reduce((g, e) => { (g[categoryOf(e[0], 'resource')] ||= []).push(e); return g; }, {});
    menu.innerHTML = Object.keys(groups).sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((cat) => `
      <h4>${CATEGORIES[cat].label}</h4>${groups[cat].map(([type, label]) => `
      <button type="button" data-go="${type}" title="${type}" style="--cat:${CATEGORIES[cat].color}">${iconSvg(resourceIconName(type, cat, 'resource'), 15)}<span>${esc(label)}</span></button>`).join('')}`).join('');
  };

  const show = (type) => {
    const { provider } = state;
    state.types[provider] = type;
    remember(state);
    for (const b of menu.querySelectorAll('button')) b.setAttribute('aria-current', String(b.dataset.go === type));
    menu.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
    const doc = DOCS[provider][type];
    const { uses, usedBy } = connectionsOf(provider, type);
    page.innerHTML = `
      <h2>${esc(typeLabel(type))}</h2>
      <div class="docs-type"><code>${type}</code><a href="${registryUrl(provider, type)}" target="_blank" rel="noopener noreferrer">All arguments on the Terraform Registry ↗</a></div>
      <p>${esc(doc.about)}</p>
      <section><h4>Samples</h4>${doc.samples.map(([title, code]) => codeBlock(esc(title), code)).join('')}</section>
      ${connectionSection(provider, 'Connects to', uses.map((c) => ({ ...c, owner: type })))}
      ${connectionSection(provider, 'Used by', usedBy.map((c) => ({ ...c, owner: c.other })))}
      ${uses.length || usedBy.length ? '' : '<section><h4>Connections</h4><p>No connections to other palette resources yet. See the samples above.</p></section>'}`;
    page.scrollTop = 0;
  };

  const openCloud = (provider) => {
    state.provider = provider;
    for (const b of d.querySelectorAll('[data-prov]')) b.setAttribute('aria-selected', String(b.dataset.prov === provider));
    renderMenu();
    show(state.types[provider]);
  };

  const close = () => { d.close(); d.remove(); };
  d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  // A text selection dragged out onto the backdrop also ends in a click there: only a press that started on it closes.
  let pressedOutside = false;
  d.addEventListener('pointerdown', (e) => { pressedOutside = e.target === d; });
  d.addEventListener('click', async (e) => {
    if ((e.target === d && pressedOutside) || e.target.closest('[data-close]')) return close();
    const tab = e.target.closest('[data-prov]');
    if (tab) return openCloud(tab.dataset.prov);
    const go = e.target.closest('[data-go]');
    if (go) {
      show(go.dataset.go);
      // A link inside the page is gone after redrawing, so keep keyboard focus in the dialog.
      if (!menu.contains(go)) page.focus();
      return;
    }
    const copy = e.target.closest('[data-copy]');
    if (!copy) return;
    let label = 'Copied';
    try {
      await navigator.clipboard.writeText(`${copy.closest('.docs-code').querySelector('pre').textContent.trimEnd()}\n`);
    } catch {
      label = 'Select and copy by hand';
    }
    copy.textContent = label;
  });

  document.body.append(d);
  d.showModal();
  openCloud(state.provider);
}
