// End-to-end smoke test that drives the real UI through the Chrome DevTools
// Protocol (no dependencies; needs Node 22+ for the global WebSocket).
//
//   1. npm start
//   2. start Chrome/Edge:  chrome --headless=new --remote-debugging-port=9333
//   3. node scripts/e2e.mjs [--cdp http://127.0.0.1:9333] [--app http://localhost:5173] [--shot out.png]
import { writeFileSync } from 'node:fs';

const arg = (name, d) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const CDP = arg('cdp', 'http://127.0.0.1:9333');
const APP = arg('app', 'http://localhost:5173');
const SHOT = arg('shot', null);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, seq = 0;
const pending = new Map();
const errors = [];

async function connect() {
  const res = await fetch(`${CDP}/json/new?about:blank`, { method: 'PUT' });
  const target = await res.json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
    }
  };
  return target;
}

const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});

async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
async function drag(a, b, steps = 12) {
  await mouse('mouseMoved', a.x, a.y, { buttons: 0 });
  await mouse('mousePressed', a.x, a.y);
  for (let i = 1; i <= steps; i++) await mouse('mouseMoved', a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps);
  await mouse('mouseReleased', b.x, b.y);
  await sleep(150);
}
async function click(p) { await mouse('mousePressed', p.x, p.y); await mouse('mouseReleased', p.x, p.y); await sleep(120); }
async function key(k, code, keyCode, modifiers = 0) {
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: keyCode, modifiers });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: keyCode, modifiers });
  await sleep(150);
}

// Screen point helpers evaluated in the page.
const nodePoint = (id, part = 'card') => evaluate(`
  const g = infraz.canvas.nodeEls.get(${JSON.stringify(id)});
  if (!g) throw new Error('node not rendered: ' + ${JSON.stringify(id)});
  const r = g.querySelector('.${part}').getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
const elPoint = (sel) => evaluate(`
  const e = document.querySelector(${JSON.stringify(sel)});
  if (!e) throw new Error('missing ' + ${JSON.stringify(sel)});
  e.scrollIntoView({ block: 'center' });
  const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);

const results = [];
async function check(name, fn) {
  try { await fn(); results.push(['✔', name]); } catch (e) { results.push(['✖', `${name}: ${e.message}`]); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

async function main() {
  await connect();
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 960, deviceScaleFactor: 1, mobile: false });
  // Start from a clean slate: the app remembers sync mode, layout and layers per project.
  await send('Page.navigate', { url: `${APP}/` });
  await sleep(1000);
  await evaluate('localStorage.clear(); return true');
  await send('Page.navigate', { url: `${APP}/?sample=aws&view=split` });
  await sleep(2500);

  await check('app boots with the AWS sample', async () => {
    const n = await evaluate('return infraz.store.model.nodes.size');
    assert(n === 29, `expected 29 nodes, got ${n}`);
  });

  await check('drag port → card writes a reference (live)', async () => {
    await drag(await nodePoint('|aws_instance.app_a', 'port'), await nodePoint('|aws_security_group.alb'));
    const code = await evaluate(`return infraz.store.code['compute.tf']`);
    assert(/vpc_security_group_ids\s*=\s*\[aws_security_group\.app\.id, aws_security_group\.alb\.id\]/.test(code), 'list not updated');
  });

  await check('undo (Ctrl+Z) reverts the code', async () => {
    await click(await elPoint('#btn-undo'));
    const code = await evaluate(`return infraz.store.code['compute.tf']`);
    assert(!code.includes('aws_security_group.alb.id]') || !/app_a[\s\S]*security_group\.alb\.id\][\s\S]*app_b/.test(code), 'still connected');
  });

  await check('dragging a card moves it without touching code', async () => {
    const before = await evaluate(`return JSON.stringify(infraz.store.code)`);
    const p0 = await evaluate(`return infraz.store.meta.positions['|aws_s3_bucket.assets']`);
    const a = await nodePoint('|aws_s3_bucket.assets');
    await drag(a, { x: a.x + 60, y: a.y + 40 });
    const p1 = await evaluate(`return infraz.store.meta.positions['|aws_s3_bucket.assets']`);
    assert(p1.x !== p0.x || p1.y !== p0.y, 'position unchanged');
    assert(before === (await evaluate(`return JSON.stringify(infraz.store.code)`)), 'code changed');
  });

  await check('dropping an instance into a subnet frame sets subnet_id', async () => {
    const target = await evaluate(`
      const f = infraz.canvas.frameRects.get('|aws_subnet.public_a');
      const v = infraz.canvas.view, r = infraz.canvas.svg.getBoundingClientRect();
      return { x: r.left + v.x + (f.x + f.w - 40) * v.k, y: r.top + v.y + (f.y + f.h - 16) * v.k };`);
    const a = await nodePoint('|aws_instance.app_b');
    // grab the card near its centre and move so its centre lands at target
    await drag(a, target, 20);
    const code = await evaluate(`return infraz.store.code['compute.tf']`);
    assert(/app_b[\s\S]*?subnet_id\s*=\s*aws_subnet\.public_a\.id/.test(code), 'subnet_id not changed');
    const parent = await evaluate(`return infraz.store.model.nodes.get('|aws_instance.app_b').parent`);
    assert(parent === '|aws_subnet.public_a', `parent is ${parent}`);
  });

  await check('clicking a palette item adds a resource to code', async () => {
    await click(await elPoint('.pal-item[data-type="aws_sqs_queue"]'));
    const has = await evaluate(`return Object.values(infraz.store.code).some((t) => t.includes('resource "aws_sqs_queue" "sqs_queue"'))`);
    assert(has, 'block not added');
    const sel = await evaluate(`return [...infraz.store.selection][0]`);
    assert(sel === '|aws_sqs_queue.sqs_queue', `selection is ${sel}`);
  });

  await check('inspector rename updates references', async () => {
    await evaluate(`infraz.store.select('|aws_vpc.main'); return true`);
    await sleep(150);
    await evaluate(`const i = document.querySelector('.inspector [data-f=name]'); i.value = 'core'; document.querySelector('.inspector [data-act=rename]').click(); return true`);
    await sleep(150);
    const code = await evaluate(`return Object.values(infraz.store.code).join('\\n')`);
    assert(!code.includes('aws_vpc.main') && code.includes('aws_vpc.core.id'), 'references not renamed');
  });

  await check('typing in the editor redraws the diagram (live)', async () => {
    await evaluate(`infraz.editor.openFile('variables.tf'); return true`);
    const ta = await elPoint('.code-area textarea');
    await click(ta);
    await key('End', 'End', 35, 2); // Ctrl+End
    await send('Input.insertText', { text: '\nresource "aws_sns_topic" "alerts" {\n' });
    await sleep(700);
    const has = await evaluate(`return infraz.store.model.nodes.has('|aws_sns_topic.alerts')`);
    assert(has, 'node not created from typed code');
  });

  await check('manual mode queues diagram edits until "Apply to code"', async () => {
    await click(await elPoint('#sync-mode [data-mode=manual]'));
    const before = await evaluate(`return infraz.store.code['network.tf']`);
    await click(await nodePoint('|aws_eip.nat'));
    await key('Delete', 'Delete', 46);
    const state = await evaluate(`return { pending: infraz.store.pendingOps.length, inDiagram: infraz.store.model.nodes.has('|aws_eip.nat'), code: infraz.store.code['network.tf'] }`);
    assert(state.pending === 1 && !state.inDiagram && state.code === before, JSON.stringify({ ...state, code: undefined }));
    await click(await elPoint('#btn-apply'));
    const after = await evaluate(`return infraz.store.code['network.tf']`);
    assert(!after.includes('resource "aws_eip" "nat"'), 'not applied');
  });

  await check('view modes and maximize/minimize', async () => {
    await click(await elPoint('[data-pane-max=code]'));
    assert((await evaluate(`return document.querySelector('.workspace').dataset.view`)) === 'code', 'not maximized');
    await click(await elPoint('[data-restore=diagram]'));
    assert((await evaluate(`return document.querySelector('.workspace').dataset.view`)) === 'split', 'not restored');
  });

  await check('layers: hiding a layer hides its nodes', async () => {
    await click(await elPoint('.side-tabs [data-tab=layers]'));
    await click(await elPoint('.layer[data-id="cat:security"] [data-act=vis]'));
    const shown = await evaluate(`return infraz.canvas.nodeEls.has('|aws_security_group.alb')`);
    assert(!shown, 'still visible');
  });

  await check('no uncaught errors', async () => assert(!errors.length, errors.join(' | ')));

  if (SHOT) {
    await click(await elPoint('.layer[data-id="cat:security"] [data-act=vis]'));
    await evaluate(`infraz.store.select('|aws_instance.app_b'); return true`);
    await sleep(300);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(SHOT, Buffer.from(data, 'base64'));
  }

  for (const [s, n] of results) console.log(s, n);
  ws.close();
  process.exit(results.some(([s]) => s === '✖') ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
