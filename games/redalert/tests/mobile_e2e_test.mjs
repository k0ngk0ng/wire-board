import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gameLoadManifest } from '../../../web/scripts/game-load-manifest.mjs';

const root = resolve(import.meta.dirname, '../../..');
const output = resolve(root, '.local/redalert/verification/mobile');
mkdirSync(output, { recursive: true });
if (process.argv.includes('--build')) {
  const require = createRequire(resolve(root, 'web/package.json'));
  const { build } = require('vite');
  const plugin = require('@vitejs/plugin-react');
  const publicDir = resolve(output, 'public');
  mkdirSync(publicDir, { recursive: true });
  cpSync(resolve(root, 'web/public'), publicDir, { recursive: true });
  cpSync(resolve(root, 'games/redalert/assets/public/redalert'), resolve(publicDir, 'redalert'), { recursive: true });
  await build({ root: resolve(root, 'web'), configFile: false, cacheDir: resolve(output, 'vite-cache'), publicDir, define: { 'import.meta.env.VITE_CDN_ORIGIN': JSON.stringify('') }, plugins: [(plugin.default ?? plugin)(), gameLoadManifest()], resolve: { dedupe: ['react', 'react-dom', 'lucide-react', 'three', 'fflate'] }, worker: { format: 'es' }, build: { target: 'es2022', outDir: resolve(output, 'web-dist'), emptyOutDir: true, chunkSizeWarningLimit: 2000 } });
  process.exit(0);
}
const fixture = JSON.parse(readFileSync(resolve(output, 'fixture.json'), 'utf8'));
const state = resolve(root, '.local/redalert/browser/mobile');
for (const name of ['sockets', 'profile', 'downloads', 'cache', 'tmp']) mkdirSync(resolve(state, name), { recursive: true });
mkdirSync(resolve(root, '.local/redalert/s'), { recursive: true });
const config = resolve(state, 'config.json');
writeFileSync(config, JSON.stringify({ profile: resolve(state, 'profile'), restoreSave: 'never', args: `--disable-breakpad,--disable-crash-reporter,--password-store=basic,--use-mock-keychain,--disk-cache-dir=${resolve(state, 'cache')}` }));
const environment = { ...process.env, AGENT_BROWSER_SOCKET_DIR: process.env.AGENT_BROWSER_SOCKET_DIR || resolve(root, '.local/redalert/s'), AGENT_BROWSER_DOWNLOAD_PATH: resolve(state, 'downloads'), AGENT_BROWSER_NO_VERSION_CHECK: '1', TMPDIR: resolve(state, 'tmp') };
const named = spawnSync('agent-browser', ['session', 'id', '--scope', 'worktree', '--prefix', 'rt'], { cwd: root, env: environment, encoding: 'utf8' });
assert.equal(named.status, 0, named.stderr);
const session = named.stdout.trim();
const browser = (args, input) => {
  const result = spawnSync('agent-browser', ['--session', session, '--config', config, '--json', ...args], { cwd: root, env: environment, input, encoding: 'utf8', timeout: 60000, maxBuffer: 8388608 });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const parsed = JSON.parse(result.stdout);
  assert.ok(parsed.success, JSON.stringify(parsed));
  return parsed.data;
};
const evaluate = script => browser(['eval', '--stdin'], script).result;
const report = { passed: false, engine: 'Chromium trusted touch emulation', room: {}, touch: [] };
let socket;
try {
  browser(['open', fixture.url]);
  assert.equal(evaluate(`fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:${JSON.stringify(fixture.name)},password:${JSON.stringify(fixture.password)}})}).then(response=>response.status)`), 200);
  browser(['open', fixture.url]);
  browser(['wait', '[aria-label="席位 1 阵营"]']);
  assert.equal(evaluate(`(async()=>{let room=(await(await fetch('/api/state')).json()).room;for(const action of [{type:'room_settings',capacity:2,options:{factions:[0,1],teams:[0,1]}},{type:'ready'},{type:'start'}]){const response=await fetch('/api/rooms/'+room.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...action,version:room.version,nonce:crypto.randomUUID()})});if(!response.ok)return response.status;room=(await(await fetch('/api/state')).json()).room;}return 200;})()`), 200);
  browser(['wait', '[data-redalert-ready="true"][data-input-enabled="true"]']);
  socket = new WebSocket(browser(['get', 'cdp-url']).cdpUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let serial = 0;
  const pending = new Map();
  socket.addEventListener('message', event => { const result = JSON.parse(String(event.data)); const entry = pending.get(result.id); if (entry) { pending.delete(result.id); if (result.error) entry.reject(new Error(result.error.message)); else entry.resolve(result.result); } });
  const send = (method, params, sessionId) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
  const targets = await send('Target.getTargets', {});
  const target = targets.targetInfos.find(target => target.type === 'page' && target.url.replace(/\/$/, '') === fixture.url);
  assert.ok(target);
  const { sessionId } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  const touch = (type, points) => send('Input.dispatchTouchEvent', { type, touchPoints: points.map(point=>({ radiusX: 8, radiusY: 8, force: 1, ...point })) }, sessionId);
  const tap = async (x, y, drift = 0) => { await touch('touchStart', [{ id: 1, x, y }]); if (drift) await touch('touchMove', [{ id: 1, x: x + drift, y: y + 1 }]); await touch('touchEnd', []); };
  const button = async name => { browser(['wait', `[aria-label=${JSON.stringify(name)}]:not(:disabled)`]); const point = evaluate(`(() => {const button=[...document.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')===${JSON.stringify(name)});if(!button)throw Error('missing '+${JSON.stringify(name)});button.scrollIntoView({block:'nearest'});const rect=button.getBoundingClientRect();return {x:Math.round(rect.left+rect.width/2),y:Math.round(rect.top+rect.height/2)};})()`); await tap(point.x, point.y); };
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, sessionId);
  evaluate(`window.redalertTrustedTouch=[];for(const type of ['pointerdown','pointermove','pointerup','pointercancel'])document.querySelector('[data-redalert-board]').addEventListener(type,event=>{if(window.redalertTrustedTouch.length<300)window.redalertTrustedTouch.push({type,pointerType:event.pointerType,trusted:event.isTrusted});});`);
  let power = 0;
  for (const [width, height] of [[390, 844], [1024, 768], [768, 1024]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true }, sessionId);
    browser(['wait', '--fn', `innerWidth===${width}&&innerHeight===${height}`]);
    if (width === 390) assert.equal(evaluate(`document.querySelector('.ra-sidebar-tab')?.getAttribute('aria-expanded')`), 'true', 'production panel should open by default');
    if (evaluate(`document.querySelector('.ra-sidebar-tab')?.getAttribute('aria-expanded')==='true'`)) { const label=evaluate(`document.querySelector('.ra-sidebar-tab').getAttribute('aria-label')`); await button(label); }
    const location = evaluate(`(async()=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const canvas=document.querySelector('[data-redalert-stage]');const rect=canvas.getBoundingClientRect();return {x:Math.round(rect.x+Number(canvas.dataset.ownX)),y:Math.round(rect.y+Number(canvas.dataset.ownY)),width:Math.round(rect.width),height:Math.round(rect.height),worldX:Math.round(Number(canvas.dataset.cameraX)+Number(canvas.dataset.ownX)*1000/Number(canvas.dataset.zoom)),worldY:Math.round(Number(canvas.dataset.cameraY)+Number(canvas.dataset.ownY)*1000/Number(canvas.dataset.zoom))};})()`);
    await tap(location.x, location.y, 8);
    browser(['wait', '[data-selected-count="1"]']);
    if (width === 390) {
      await tap(location.x + 60, location.y + 24, 8);
      browser(['wait', '--fn', `Math.abs(Number(document.querySelector('[data-redalert-stage]').dataset.ownX)-${Math.round(location.x)})>=20`]);
      const moved=evaluate(`(() => {const canvas=document.querySelector('[data-redalert-stage]');const rect=canvas.getBoundingClientRect();return {x:Math.round(rect.x+Number(canvas.dataset.ownX)),y:Math.round(rect.y+Number(canvas.dataset.ownY))};})()`);
      await tap(moved.x, moved.y, 8);
      browser(['wait', '--fn', `document.querySelector('[data-redalert-board]').dataset.ownFactories==='1'||document.querySelector('.ra-error').textContent.includes('无法展开')`]);
      if (evaluate(`document.querySelector('[data-redalert-board]').dataset.ownFactories==='0'`)) {
        const back=evaluate(`(() => {const canvas=document.querySelector('[data-redalert-stage]');const rect=canvas.getBoundingClientRect();return {x:Math.round(rect.x+(${location.worldX}-Number(canvas.dataset.cameraX))*Number(canvas.dataset.zoom)/1000),y:Math.round(rect.y+(${location.worldY}-Number(canvas.dataset.cameraY))*Number(canvas.dataset.zoom)/1000)};})()`);
        await tap(back.x,back.y);
        browser(['wait','--fn',`(() => {const canvas=document.querySelector('[data-redalert-stage]');return Math.abs(Math.round(Number(canvas.dataset.cameraX)+Number(canvas.dataset.ownX)*1000/Number(canvas.dataset.zoom))-${location.worldX})<=1&&Math.abs(Math.round(Number(canvas.dataset.cameraY)+Number(canvas.dataset.ownY)*1000/Number(canvas.dataset.zoom))-${location.worldY})<=1;})()`]);
        const returned=evaluate(`(() => {const canvas=document.querySelector('[data-redalert-stage]');const rect=canvas.getBoundingClientRect();return {x:Math.round(rect.x+Number(canvas.dataset.ownX)),y:Math.round(rect.y+Number(canvas.dataset.ownY))};})()`);
        await tap(returned.x,returned.y,8);
        browser(['wait', '[data-own-factories="1"]']);
      }
    }
    await button('展开生产面板');
    await button('建造 发电厂');
    if (width === 390) {
      browser(['wait', '[aria-label="暂停生产 发电厂"]']);
      const cameoPoint = evaluate(`(() => { const b = document.querySelector('[aria-label="暂停生产 发电厂"]'); b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      await touch('touchStart', [{ id: 1, x: cameoPoint.x, y: cameoPoint.y }]);
      await new Promise(resolve => setTimeout(resolve, 520));
      await touch('touchEnd', []);
      browser(['wait', '[aria-label="建造 发电厂"]']);
      await button('建造 发电厂');
    }
    browser(['wait', '[aria-label="放置 发电厂"]']);
    await button('放置 发电厂');
    browser(['wait', '[data-placement-active="true"]']);
    if (evaluate(`document.querySelector('.ra-sidebar-tab').getAttribute('aria-expanded')==='true'`)) await button('收起生产面板');
    await touch('touchStart', [{id:1,x:40,y:240},{id:2,x:100,y:240}]);
    await touch('touchEnd', []);
    browser(['wait', '[data-placement-active="false"]']);
    if (evaluate(`document.querySelector('.ra-sidebar-tab').getAttribute('aria-expanded')==='false'`)) await button('展开生产面板');
    await button('放置 发电厂');
    if (evaluate(`document.querySelector('.ra-sidebar-tab').getAttribute('aria-expanded')==='true'`)) await button('收起生产面板');
    const placement = evaluate(`(async()=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const canvas=document.querySelector('[data-redalert-stage]');const rect=canvas.getBoundingClientRect();return {x:Math.round(rect.x+Number(canvas.dataset.legalX)),y:Math.round(rect.y+Number(canvas.dataset.legalY))};})()`);
    assert.ok(Number.isFinite(placement.x) && Number.isFinite(placement.y));
    await tap(placement.x, placement.y, 8);
    power += 100;
    browser(['wait', `[data-authoritative-power="${power}"]`]);
    const beforeGesture = evaluate(`(async()=>{const canvas=document.querySelector('[data-redalert-stage]');const state=await(await fetch('/api/state')).json();return {x:Number(canvas.dataset.cameraX),y:Number(canvas.dataset.cameraY),zoom:Number(canvas.dataset.zoom),received:state.room.game.data.r};})()`);
    assert.ok(Number.isSafeInteger(beforeGesture.received));
    await touch('touchStart', [{id:1,x:120,y:180}]);
    await touch('touchMove', [{id:1,x:72,y:140}]);
    await touch('touchEnd', []);
    browser(['wait','--fn',`Number(document.querySelector('[data-redalert-stage]').dataset.cameraX)!==${beforeGesture.x}||Number(document.querySelector('[data-redalert-stage]').dataset.cameraY)!==${beforeGesture.y}`]);
    await touch('touchStart', [{id:1,x:90,y:240},{id:2,x:180,y:240}]);
    await touch('touchMove', [{id:1,x:70,y:240},{id:2,x:200,y:240}]);
    browser(['wait','--fn',`Number(document.querySelector('[data-redalert-stage]').dataset.zoom)>${beforeGesture.zoom}`]);
    await touch('touchEnd', [{id:2,x:200,y:240}]);
    await touch('touchMove', [{id:2,x:210,y:250}]);
    await touch('touchCancel', []);
    await touch('touchStart', [{id:1,x:70,y:240},{id:2,x:200,y:240}]);
    await touch('touchMove', [{id:1,x:90,y:240},{id:2,x:180,y:240}]);
    await touch('touchEnd', []);
    const received = evaluate(`fetch('/api/state').then(response=>response.json()).then(state=>state.room.game.data.r)`);
    assert.equal(received, beforeGesture.received, 'camera gestures submitted a gameplay command');
    const afterGesture = evaluate(`(() => {const canvas=document.querySelector('[data-redalert-stage]');const rect=canvas.getBoundingClientRect();return {x:Math.round(rect.x+Number(canvas.dataset.ownX)),y:Math.round(rect.y+Number(canvas.dataset.ownY))};})()`);
    await tap(afterGesture.x,afterGesture.y,8);
    browser(['wait', '[data-selected-count="1"]']);
    if (width === 390) {
      const beforeTactical = evaluate(`fetch('/api/state').then(response=>response.json()).then(state=>state.room.game.data.r)`);
      await button('触控强制攻击');
      browser(['wait', '[aria-label="触控强制攻击"][aria-pressed="true"]']);
      await tap(afterGesture.x + 48, afterGesture.y, 4);
      browser(['wait', '[aria-label="触控强制攻击"][aria-pressed="false"]']);
      await button('触控强制移动');
      browser(['wait', '[aria-label="触控强制移动"][aria-pressed="true"]']);
      await tap(afterGesture.x + 48, afterGesture.y + 12, 4);
      browser(['wait', '[aria-label="触控强制移动"][aria-pressed="false"]']);
      await button('停止');
      await button('区域警戒');
      await button('散开');
      browser(['wait', '--fn', `fetch('/api/state').then(response=>response.json()).then(state=>state.room.game.data.r>=${beforeTactical + 5})`]);
      const groupPoint = evaluate(`(() => { const b = document.querySelector('[aria-label="编组 1"]'); b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = b.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      await touch('touchStart', [{ id: 1, x: groupPoint.x, y: groupPoint.y }]);
      await new Promise(resolve => setTimeout(resolve, 520));
      await touch('touchEnd', []);
      await button('取消当前操作');
      browser(['wait', '[data-selected-count="0"]']);
      await button('编组 1');
      browser(['wait', '[data-selected-count="1"]']);
      await button('触控框选');
      browser(['wait', '[aria-label="触控框选"][aria-pressed="true"]']);
      await touch('touchStart', [{ id: 1, x: Math.max(16, afterGesture.x - 40), y: Math.max(80, afterGesture.y - 40) }]);
      await touch('touchMove', [{ id: 1, x: Math.min(width - 16, afterGesture.x + 40), y: Math.min(height - 90, afterGesture.y + 40) }]);
      await touch('touchEnd', []);
      browser(['wait', '[aria-label="触控框选"][aria-pressed="false"]']);
      await button('触控追加选择');
      browser(['wait', '[aria-label="触控追加选择"][aria-pressed="true"]']);
      await button('触控追加选择');
      browser(['wait', '[aria-label="触控追加选择"][aria-pressed="false"]']);
      await button('返回基地');
    }
    const geometry = evaluate(`(() => {const board=document.querySelector('[data-redalert-board]').getBoundingClientRect();const stage=document.querySelector('[data-redalert-stage]').getBoundingClientRect();const smallControls=[...document.querySelectorAll('[data-redalert-control]')].filter(element=>{const r=element.getBoundingClientRect();return r.width>0&&r.height>0&&(r.width<44||r.height<44);}).map(element=>element.getAttribute('aria-label'));return {boardWidth:Math.round(board.width),stageWidth:Math.round(stage.width),stageHeight:Math.round(stage.height),overflow:document.documentElement.scrollWidth>innerWidth,smallControls,error:document.querySelector('.ra-error').textContent};})()`);
    assert.ok(geometry.stageWidth * 4 >= width * 3, 'touch battlefield is too narrow');
    assert.deepEqual(geometry.smallControls, [], 'touch control smaller than 44x44');
    assert.equal(geometry.overflow, false);
    assert.equal(geometry.error, '');
    const tabs = evaluate(`(() => {const rectangle=element=>{const value=element.getBoundingClientRect();return {x:Math.round(value.x),y:Math.round(value.y),width:Math.round(value.width)};};return {credits:rectangle(document.querySelector('.ra-credits-tab .ra-art')),production:rectangle(document.querySelector('.ra-sidebar-tab .ra-art'))};})()`);
    assert.ok(tabs.credits.x + tabs.credits.width <= tabs.production.x, 'production toggle covers the credits');
    assert.equal(tabs.credits.y, tabs.production.y, 'original top tabs are not aligned');
    browser(['screenshot', resolve(output, `touch-${width}-${height}.png`)]);
    report.touch.push({ width, height, geometry, authoritativePower: power, selectedAfterCancel: true, productionAndPlacement: true, twoFingerPlacementCancel: true, panAndPinch: true, independentReleaseAndCancel: true, gesturesSubmittedNoCommands: true, receivedBeforeGestures: beforeGesture.received, receivedAfterGestures: received, ...(width === 390 ? { movedAndDeployedMCV: true } : {}) });
  }
  report.events = evaluate(`window.redalertTrustedTouch`);
  assert.ok(report.events.some(event=>event.pointerType==='touch'&&event.type==='pointerup'&&event.trusted));
  assert.ok(report.events.every(event=>event.trusted));
  report.passed = true;
} catch (failure) {
  report.error = failure instanceof Error ? failure.message : String(failure);
  report.debug = evaluate(`(async()=>{const state=await(await fetch('/api/state')).json();return {board:{...document.querySelector('[data-redalert-board]').dataset},stage:{...document.querySelector('[data-redalert-stage]').dataset},error:document.querySelector('.ra-error').textContent,game:state.room.game.data,sync:(await(await fetch('/api/rooms/'+state.room.id+'/sync')).json()).data};})()`);
  browser(['screenshot', resolve(output, 'failed.png')]);
  throw failure;
} finally {
  if (!report.events) report.events = evaluate(`window.redalertTrustedTouch ?? []`);
  socket?.close();
  writeFileSync(resolve(output, 'browser-result.json'), JSON.stringify(report, null, 2) + '\n');
  browser(['close']);
  writeFileSync(resolve(output, 'stop'), 'done\n');
}
