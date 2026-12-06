import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import path from 'node:path';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const runName = process.env.CS16_HUD_REPORT ?? 'current';
assert.match(runName, /^[a-z0-9-]+$/);
const out = path.join(root, '.local/cs16/verification/hud-grenade', runName);
const temporary = path.join(out, 'temporary');
const environment = {
  ...process.env,
  TMPDIR: path.join(temporary, 'tmp'),
  XDG_CACHE_HOME: path.join(temporary, 'cache'),
  XDG_CONFIG_HOME: path.join(temporary, 'config'),
  XDG_DATA_HOME: path.join(temporary, 'data'),
  AGENT_BROWSER_PROFILE: path.join(temporary, 'profile'),
  AGENT_BROWSER_SOCKET_DIR: path.join(root, '.local/cs16/s'),
  AGENT_BROWSER_NO_VERSION_CHECK: '1',
  AGENT_BROWSER_ARGS: '--mute-audio,--disable-breakpad,--disable-crash-reporter',
};
for (const directory of [out, temporary, environment.TMPDIR, environment.XDG_CACHE_HOME, environment.XDG_CONFIG_HOME, environment.XDG_DATA_HOME, environment.AGENT_BROWSER_PROFILE, environment.AGENT_BROWSER_SOCKET_DIR]) {
  await mkdir(directory, { recursive: true });
}
const require = createRequire(new URL('../../../web/package.json', import.meta.url));
const execute = promisify(execFile);
const files = [
  'games/cs16/web/Board.tsx',
  'games/cs16/web/crosshair.ts',
  'games/cs16/web/target-id.ts',
  'games/cs16/web/feedback.ts',
  'games/cs16/web/presentation.ts',
  'games/cs16/web/style.css',
  'games/cs16/tests/hud-grenade-fixture.tsx',
  'games/cs16/tests/hud-grenade-browser.mjs',
];
const hashes = async () => Object.fromEntries(await Promise.all(files.map(async file => [file, createHash('sha256').update(await readFile(path.join(root, file))).digest('hex')])));
const report = { passed: false, checks: [], sources: await hashes(), crosshair: {}, observer: {}, targetId: {} };
let server, session, socket, attached, serial = 0;
const pending = new Map();
const browser = async (...args) => {
  const result = await execute('agent-browser', ['--session', session, ...args, '--json'], { cwd: root, env: environment, timeout: 35000, maxBuffer: 4 << 20 });
  const body = JSON.parse(result.stdout);
  assert.ok(body.success, result.stdout);
  return body.data;
};
const call = (method, params = {}, selected = attached) => new Promise((resolve, reject) => {
  const id = ++serial;
  const timer = setTimeout(() => { pending.delete(id); reject(Error(method + ' timeout')); }, 10000);
  pending.set(id, { resolve, reject, timer });
  socket.send(JSON.stringify({ id, method, params, ...(selected ? { sessionId: selected } : {}) }));
});
const evaluate = async code => {
  const value = await call('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true });
  assert.equal(value.exceptionDetails, undefined, JSON.stringify(value.exceptionDetails));
  return value.result.value;
};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async predicate => {
  for (let attempt = 0; attempt < 150; attempt++) {
    const value = await predicate();
    if (value) return value;
    await pause(20);
  }
  throw Error('condition timed out');
};
const screenshot = async name => {
  const image = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile(path.join(out, name + '.png'), Buffer.from(image.data, 'base64'));
};
const check = (name, ok) => { report.checks.push({ name, passed: !!ok }); assert.ok(ok, name); };

try {
  const manifest = JSON.parse(await readFile(path.join(root, 'games/cs16/assets/public/cs16/manifest.json'), 'utf8'));
  const hud = manifest.hud;
  await require('esbuild').build({
    entryPoints: [path.join(root, 'games/cs16/tests/hud-grenade-fixture.tsx')],
    outfile: path.join(temporary, 'fixture.js'),
    bundle: true,
    jsx: 'automatic',
    nodePaths: [path.join(root, 'web/node_modules')],
    define: { 'process.env.NODE_ENV': '"production"' },
    legalComments: 'none',
    plugins: [{
      name: 'hud-grenade-mock-renderer',
      setup(build) {
        build.onLoad({ filter: /games\/cs16\/web\/(?:assets|renderer)\.ts$/ }, args => ({
          contents: args.path.endsWith('/assets.ts')
            ? `export async function loadBattleAssets(){return {audit:{},sounds:new Map(),weapons:[{id:'ak47',cycle:10,ammo:30,automatic:true},{id:'mp5navy',cycle:8,ammo:30,automatic:true},{id:'m3',cycle:88,ammo:8,automatic:true},{id:'hegrenade',cycle:50,ammo:1,automatic:false}],manifest:{hud:${JSON.stringify(hud)},maps:{de_dust2:{rules:{sha256:'a'.repeat(64)}}}},motion:player=>player,canSmooth:()=>false,dynamics(){}}}`
            : `export class BattleRenderer{visualStats={};aimed;constructor(){window.cs16HudAudit.setCrosshairTarget=hit=>{this.aimed=hit;}}get crosshairTarget(){return this.aimed}prepare(){return Promise.resolve()}update(){}draw(view,player,seat){return player??view.players.find(item=>item.seat===seat)??view.players[0]}feedback(kind,at){window.cs16HudAudit.feedbacks.push({kind,at})}event(){}dispose(){}}`,
          loader: 'ts',
        }));
      },
    }],
  });
  const controls = JSON.parse(await readFile(path.join(root, 'games/cs16/controls.json'), 'utf8'));
  const profile = { revision: 1, turboHz: 10, keyboard: Object.fromEntries(controls.actions.map(action => [action.id, action.keys?.[0] ?? ''])) };
  const model = { id: 'game:cs16', name: '反恐精英', buttons: controls.actions.map(action => ({ id: action.id, label: action.label })), defaults: profile };
  const routes = new Map([
    ['/', [Buffer.from('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:#3a4640}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>'), 'text/html']],
    ['/fixture.js', [await readFile(path.join(temporary, 'fixture.js')), 'text/javascript']],
    ['/fixture.css', [await readFile(path.join(temporary, 'fixture.css')), 'text/css']],
    ['/api/controllers', [Buffer.from(JSON.stringify({ models: [model], profiles: { 'game:cs16': profile } })), 'application/json']],
    ['/cs16/' + hud.atlas.file, [await readFile(path.join(root, 'games/cs16/assets/public/cs16', hud.atlas.file)), hud.atlas.mime]],
  ]);
  server = createServer((request, response) => {
    const entry = routes.get(new URL(request.url, 'http://localhost').pathname);
    response.writeHead(entry ? 200 : 404, { 'Content-Type': entry?.[1] ?? 'text/plain' });
    response.end(entry?.[0] ?? '');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  session = (await execute('agent-browser', ['session', 'id', '--scope', 'worktree', '--prefix', 'hg' + process.pid], { cwd: root, env: environment })).stdout.trim();
  await browser('open', origin);
  await browser('wait', '--fn', 'document.querySelector("[data-cs16-board]")?.dataset.ready==="true"');
  const endpoint = await browser('get', 'cdp-url');
  socket = new WebSocket(typeof endpoint === 'string' ? endpoint : endpoint.cdpUrl);
  socket.onmessage = ({ data }) => {
    const body = JSON.parse(data), item = pending.get(body.id);
    if (!item) return;
    clearTimeout(item.timer);
    pending.delete(body.id);
    body.error ? item.reject(Error(JSON.stringify(body.error))) : item.resolve(body.result);
  };
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const target = (await call('Target.getTargets', {}, undefined)).targetInfos.find(item => item.type === 'page' && item.url.startsWith(origin));
  attached = (await call('Target.attachToTarget', { targetId: target.targetId, flatten: true }, undefined)).sessionId;
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, screenWidth: 1280, screenHeight: 800, deviceScaleFactor: 1, mobile: false });
  await pause(60);

  const readCrosshair = () => evaluate('(()=>{const el=document.querySelector("[data-cs16-crosshair]");const rect=el.getBoundingClientRect();return {gap:Number(el.dataset.gap),len:Number(el.dataset.len),alpha:Number(el.dataset.alpha),weapon:el.dataset.weapon,width:Math.round(rect.width)}})()');
  const akRest = await until(async () => { const c = await readCrosshair(); return c.weapon === 'ak47' && c.gap === 4 ? c : null; });
  await evaluate('window.cs16HudAudit.fireShot("ak47");window.cs16HudAudit.fireShot("ak47");window.cs16HudAudit.fireShot("ak47");true');
  const akSpray = await until(async () => { const c = await readCrosshair(); return c.gap >= 11 ? c : null; });
  await screenshot('desktop-crosshair-ak47-spray');
  await evaluate('window.cs16HudAudit.setWeapon("mp5navy");true');
  const mp5Rest = await until(async () => { const c = await readCrosshair(); return c.weapon === 'mp5navy' && c.gap === 6 ? c : null; });
  await evaluate('window.cs16HudAudit.fireShot("mp5navy");window.cs16HudAudit.fireShot("mp5navy");true');
  const mp5Shot = await until(async () => { const c = await readCrosshair(); return c.gap >= 8 ? c : null; });
  report.crosshair = { akRest, akSpray, mp5Rest, mp5Shot };
  check('AK47 spray expands crosshair significantly wider than rest', akSpray.width > akRest.width && akSpray.gap > akRest.gap && akSpray.len > akRest.len);
  check('MP5 single shot stays tighter than AK47 spray', mp5Shot.gap < akSpray.gap);

  await evaluate('window.cs16HudAudit.setTarget({kind:"player",seat:1,distance:180});true');
  const friendId = await until(() => evaluate('(()=>{const el=document.querySelector("[data-cs16-target-id]");return el?.dataset.tone==="ct"?{text:el.textContent,tone:el.dataset.tone,color:getComputedStyle(el).color}:null})()'));
  await screenshot('desktop-target-friend');
  await evaluate('window.cs16HudAudit.setTarget({kind:"player",seat:3,distance:240});true');
  const enemyId = await until(() => evaluate('(()=>{const el=document.querySelector("[data-cs16-target-id]");return el?.dataset.tone==="t"?{text:el.textContent,tone:el.dataset.tone,color:getComputedStyle(el).color}:null})()'));
  await screenshot('desktop-target-enemy');
  await evaluate('window.cs16HudAudit.setTarget({kind:"hostage",id:1,distance:150});true');
  const hostageId = await until(() => evaluate('(()=>{const el=document.querySelector("[data-cs16-target-id]");return el?.dataset.tone==="hostage"?{text:el.textContent,tone:el.dataset.tone}:null})()'));
  await evaluate('window.cs16HudAudit.setBlinded(true);true');
  const blindedCleared = await until(() => evaluate('document.querySelector("[data-cs16-target-id]")?.dataset.tone===""'));
  await evaluate('window.cs16HudAudit.setBlinded(false);window.cs16HudAudit.setTarget(undefined);true');
  report.targetId = { friendId, enemyId, hostageId, blindedCleared };
  check('teammate target ID displays friend name and health in CT color', friendId.text === '友方：反恐队员一  生命：78%');
  check('enemy target ID displays enemy name without health in T color', enemyId.text === '敌人：匪徒头目' && !enemyId.text.includes('生命'));
  check('hostage target ID displays hostage health', hostageId.text === '人质  生命：88%');
  check('flash blindness clears target ID immediately', blindedCleared === true);

  await evaluate('window.cs16HudAudit.setAlive(false);true');
  const initialSpec = await until(() => evaluate('(()=>{const el=document.querySelector(".cs16-spectator");return el?{text:el.textContent,seat:Number(el.dataset.cs16ObserverSeat),hasSelect:!!el.querySelector("select"),rect:el.getBoundingClientRect().toJSON(),board:document.querySelector("[data-cs16-board]").getBoundingClientRect().toJSON()}:null})()'));
  await screenshot('desktop-spectator');
  const canvasBox = await evaluate('document.querySelector("[data-cs16-canvas]").getBoundingClientRect().toJSON()');
  const cx = Math.round(canvasBox.left + canvasBox.width / 2);
  const cy = Math.round(canvasBox.top + canvasBox.height / 2);
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 });
  const afterLeft = await until(() => evaluate('(()=>{const el=document.querySelector(".cs16-spectator");return Number(el?.dataset.cs16ObserverSeat)===2?{text:el.textContent,seat:Number(el.dataset.cs16ObserverSeat)}:null})()'));
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'right', clickCount: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'right', clickCount: 1 });
  const afterRight = await until(() => evaluate('(()=>{const el=document.querySelector(".cs16-spectator");return Number(el?.dataset.cs16ObserverSeat)===1?{text:el.textContent,seat:Number(el.dataset.cs16ObserverSeat)}:null})()'));
  check('dead spectator hides dropdown and shows observed player name at bottom', !initialSpec.hasSelect && initialSpec.text === '反恐队员一' && initialSpec.rect.bottom > initialSpec.board.top + initialSpec.board.height * 0.75);
  check('left click cycles to next teammate and right click cycles back', afterLeft.text === '反恐队员二' && afterRight.text === '反恐队员一');

  await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await call('Emulation.setDeviceMetricsOverride', { width: 320, height: 568, screenWidth: 320, screenHeight: 568, deviceScaleFactor: 1, mobile: true });
  await pause(80);
  const mobileBox = await evaluate('document.querySelector("[data-cs16-canvas]").getBoundingClientRect().toJSON()');
  const rx = Math.round(mobileBox.left + mobileBox.width * 0.75);
  const my = Math.round(mobileBox.top + mobileBox.height * 0.5);
  await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: rx, y: my, id: 1 }] });
  await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const afterTouch = await until(() => evaluate('(()=>{const el=document.querySelector(".cs16-spectator");return Number(el?.dataset.cs16ObserverSeat)===2?{text:el.textContent,seat:Number(el.dataset.cs16ObserverSeat),overflow:document.documentElement.scrollWidth>innerWidth}:null})()'));
  await screenshot('mobile-spectator-320x568');
  report.observer = { initialSpec, afterLeft, afterRight, afterTouch };
  check('mobile 320px touch switches spectator cleanly without overflow', afterTouch.text === '反恐队员二' && !afterTouch.overflow);

  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
} finally {
  socket?.close();
  for (const item of pending.values()) clearTimeout(item.timer);
  if (session) await browser('close').catch(() => {});
  if (server) await new Promise(resolve => server.close(resolve));
  await writeFile(path.join(out, 'result.json'), JSON.stringify(report, null, 2) + '\n');
  await rm(temporary, { recursive: true, force: true });
  process.stdout.write(JSON.stringify({ passed: report.passed, error: report.error, output: out, checks: report.checks }) + '\n');
}
process.exitCode = report.passed ? 0 : 1;
