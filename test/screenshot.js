// Скриншоты в headless Chrome через DevTools Protocol + сбор JS-ошибок.
// Запуск: node test/screenshot.js  (нужен установленный Google Chrome)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import WebSocket from 'ws';

const PORT = 3997, DBG = 9333;
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = process.env.OUT || '/tmp/islandfight-shots';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const srv = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${DBG}`, '--user-data-dir=/tmp/islandfight-chrome', '--window-size=1280,720', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });
const cleanup = () => { srv.kill(); chrome.kill(); };
process.on('exit', cleanup);

let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch(`http://localhost:${DBG}/json`)).json()).find((t) => t.type === 'page'); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.once('open', r));
let id = 0;
const pending = new Map();
const errors = [];
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) errors.push(m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push('log: ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
});
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => { const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) errors.push('eval: ' + JSON.stringify(r.result.exceptionDetails.exception?.description)); return r.result?.result?.value; };
const shot = async (name) => { const r = await cmd('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.result.data, 'base64')); console.log('скриншот', `${OUT}/${name}.png`); };

await cmd('Runtime.enable'); await cmd('Log.enable'); await cmd('Page.enable');
await cmd('Page.navigate', { url: `http://localhost:${PORT}/?room=SHOT` });
await sleep(4000);
await shot('1-menu');
await js(`document.getElementById('name').value='Тестер'; document.getElementById('join-btn').click();`);
await sleep(800);
await js(`document.getElementById('add-bot').click()`);
await sleep(300);
await js(`document.getElementById('add-bot').click()`);
await sleep(1500);
await shot('2-lobby');
await sleep(4000);
await shot('3-onfoot');
console.log('fps-проба:', await js(`new Promise(r=>{let n=0;const t=performance.now();const f=()=>{n++; if(performance.now()-t<2000) requestAnimationFrame(f); else r(n/2)};requestAnimationFrame(f)})`));
// подходим к пушке и садимся
await js(`(()=>{const g=window.__game; const I=[${JSON.stringify((await import('../shared/config.js')).ISLANDS)}][0][g.S.slot]; g.S.me.teleport(I.x, 5, I.z-7.5); return true})()`);
await sleep(1500);
await js(`window.__game.toggleMount()`);
await sleep(2500);
console.log('mounted:', await js(`window.__game.S.mounted`));
await js(`window.__game.S.lastPower=0.75`);
await sleep(300);
await shot('4-mounted');
await js(`window.__game.fire()`);
await sleep(1500);
await shot('5-fired');
await sleep(12000);
await shot('6-later');
console.log('state:', await js(`JSON.stringify(window.__game.S.myState)`));
console.log(errors.length ? 'ОШИБКИ:\n' + errors.join('\n') : 'JS-ошибок нет');
cleanup();
process.exit(0);
