import fs from 'node:fs';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function connect(port = 9333, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const t = await (await fetch(`http://localhost:${port}/json`)).json();
      const page = t.find((x) => x.type === 'page');
      if (page) break;
    } catch {}
    await sleep(500);
  }
  const targets = await (await fetch(`http://localhost:${port}/json`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const pending = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result ?? m.error); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception?.description ?? r.exceptionDetails)); return r.result?.value; };
  const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`/tmp/e2e/${name}.png`, Buffer.from(r.data, 'base64')); };
  const waitFor = async (fn, what, timeout = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < timeout) { try { const v = await ev(fn); if (v) return v; } catch {} await sleep(150); } throw new Error('timeout waiting for ' + what); };
  const text = () => ev('document.body.innerText');
  const hasText = (s) => ev(`document.body.innerText.includes(${JSON.stringify(s)})`);
  const waitText = (s, t) => waitFor(`document.body.innerText.includes(${JSON.stringify(s)})`, `text "${s}"`, t);
  const click = (label, scope = 'document') => waitFor(`(()=>{const el=[...${scope}.querySelectorAll('button,a,[role=button]')].filter(b=>!b.disabled).find(b=>b.textContent.trim().includes(${JSON.stringify(label)})||b.getAttribute('aria-label')===${JSON.stringify(label)});if(!el)return false;el.click();return true})()`, `button "${label}"`);
  const setVal = (el, v) => `(()=>{const el=${el};const p=el instanceof HTMLSelectElement?HTMLSelectElement.prototype:el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(el,${JSON.stringify(v)});el.dispatchEvent(new Event(el instanceof HTMLSelectElement?'change':'input',{bubbles:true}));return true})()`;
  const byLabel = (label, root = 'document') => `([...${root}.querySelectorAll('label')].find(l=>l.querySelector('span')?.textContent.trim().startsWith(${JSON.stringify(label)}))?.querySelector('input,select,textarea'))`;
  const fill = (label, v, root = 'document') => waitFor(`${byLabel(label, root)} ? ${setVal(byLabel(label, root), v)} : false`, `field "${label}"`);
  const go = (hash) => ev(`location.hash=${JSON.stringify(hash)}`);
  const key = (k) => ev(`window.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true}))`);
  return { send, ev, shot, waitFor, text, hasText, waitText, click, fill, go, key, ws, setVal };
}
export const results = [];
export async function step(name, fn) {
  try { const v = await fn(); results.push([name, true, v ?? '']); console.log('PASS', name, v ?? ''); }
  catch (e) { results.push([name, false, e.message]); console.log('FAIL', name, '->', e.message); throw e; }
}
