import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gameLoadManifest } from '../../../web/scripts/game-load-manifest.mjs';

const root = resolve(import.meta.dirname, '../../..');
const output = resolve(root, '.local/redalert/verification/waiting');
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
  const { buildSync } = require('esbuild');
  buildSync({ stdin: { contents: "export { Scene } from './games/redalert/web/scene.ts';export { loadGameAssets } from './games/redalert/web/assets.ts';export { NativeWorld } from './games/redalert/web/runtime.ts';", resolveDir: root, loader: 'ts' }, outfile: resolve(output, 'web-dist/assets/qa-scene.js'), bundle: true, format: 'esm', platform: 'browser', target: 'es2022', alias: { fflate: resolve(dirname(require.resolve('fflate')), '../esm/browser.js') } });
  process.exit(0);
}
const fixture = JSON.parse(readFileSync(resolve(output, 'fixture.json'), 'utf8'));
const state = resolve(root, '.local/redalert/browser/waiting');
for (const name of ['sockets', 'profile', 'downloads', 'cache', 'tmp']) mkdirSync(resolve(state, name), { recursive: true });
mkdirSync(resolve(root, '.local/redalert/s'), { recursive: true });
const config = resolve(state, 'config.json');
writeFileSync(config, JSON.stringify({ profile: resolve(state, 'profile'), restoreSave: 'never', args: `--disable-breakpad,--disable-crash-reporter,--password-store=basic,--use-mock-keychain,--disk-cache-dir=${resolve(state, 'cache')}` }));
const environment = { ...process.env, AGENT_BROWSER_SOCKET_DIR: process.env.AGENT_BROWSER_SOCKET_DIR || resolve(root, '.local/redalert/s'), AGENT_BROWSER_DOWNLOAD_PATH: resolve(state, 'downloads'), AGENT_BROWSER_NO_VERSION_CHECK: '1', TMPDIR: resolve(state, 'tmp') };
const named = spawnSync('agent-browser', ['session', 'id', '--scope', 'worktree', '--prefix', 'rw'], { cwd: root, env: environment, encoding: 'utf8' });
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
const report = { passed: false, room: {} };
try {
  browser(['open', fixture.url]);
  assert.equal(evaluate(`fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:${JSON.stringify(fixture.name)},password:${JSON.stringify(fixture.password)}})}).then(response=>response.status)`), 200);
  browser(['open', fixture.url]);
  browser(['wait', '[aria-label="席位 1 阵营"]']);
  for (const width of [1280, 768, 320]) {
    browser(['set', 'viewport', String(width), '900']);
    const rows = evaluate(`(() => {const rows=[...document.querySelectorAll('.ra-room-options [data-redalert-seat-options]')];return {count:rows.length,overflow:document.documentElement.scrollWidth>innerWidth,rows:rows.map(row=>{const parts=[...row.querySelectorAll('select')].map(element=>{const rect=element.getBoundingClientRect();return {x:Math.round(rect.x),y:Math.round(rect.y),width:Math.round(rect.width),height:Math.round(rect.height)};});return parts;})};})()`);
    assert.equal(rows.count, 8, 'each seat must occupy one settings row');
    assert.equal(evaluate(`document.querySelectorAll('.waiting-seat').length===8&&[...document.querySelectorAll('.waiting-seat')].every((row,i)=>row.dataset.waitingSeat===String(i)&&row.querySelector('.waiting-seat-status')&&row.querySelectorAll('[data-redalert-seat-options] select').length===2&&row.querySelector('[aria-label="席位 '+(i+1)+' 阵营"]')&&row.querySelector('[aria-label="席位 '+(i+1)+' 队伍"]')!==null)`),true);
    assert.equal(rows.overflow, false);
    for (const row of rows.rows) {
      assert.equal(row[0].y, row[1].y);
      assert.ok(row[0].x + row[0].width <= row[1].x);
      assert.ok(row.every(part=>part.height >= 44));
    }
    browser(['screenshot', resolve(output, `waiting-${width}.png`), '--full']);
    report.room[width] = rows;
  }
  browser(['find', 'role', 'button', 'click', '--name', '我准备好了']);
  browser(['wait', '--fn', `[...document.querySelectorAll('button')].some(button=>button.textContent.includes('开始游戏')&&!button.disabled)`]);
  browser(['find', 'role', 'button', 'click', '--name', '开始游戏']);
  browser(['wait', '[data-redalert-ready="true"][data-input-enabled="true"]']);
  const started = evaluate(`fetch('/api/state').then(response=>response.json()).then(state=>({status:state.room.status,capacity:state.room.capacity,players:state.room.seats.length,factions:state.room.options.factions,teams:state.room.options.teams}))`);
  assert.equal(started.status, 'playing');
  assert.equal(started.capacity, 8);
  assert.equal(started.players, 2);
  assert.equal(started.factions.length, started.capacity);
  assert.equal(started.teams.length, started.capacity);
  assert.equal(evaluate(`document.querySelector('.ra-options-tab')!==null`), false, 'nonfunctional OPTIONS decoration remains');
  browser(['set', 'viewport', '1280', '800']);
  const point = () => evaluate(`(async()=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const canvas=document.querySelector('[data-redalert-stage]');const rect=canvas.getBoundingClientRect();return {x:Math.round(rect.x+Number(canvas.dataset.ownX)),y:Math.round(rect.y+Number(canvas.dataset.ownY))};})()`);
  const click = (at, button = 'left') => { browser(['mouse', 'move', String(at.x), String(at.y)]); browser(['mouse', 'down', button]); browser(['mouse', 'up', button]); };
  click(point());
  browser(['wait', '[data-selected-count="1"]']);
  click(point());
  browser(['wait', '[data-own-factories="1"]']);
  const rendering = evaluate(`(async()=>{const {Scene,loadGameAssets,NativeWorld}=await import('/src/qa-scene.js');const assets=await loadGameAssets('',()=>{},new AbortController().signal);const state=await(await fetch('/api/state')).json();const sync=(await(await fetch('/api/rooms/'+state.room.id+'/sync')).json()).data;const world=await NativeWorld.create(assets.core,assets.rules,Uint8Array.from(atob(sync.checkpoint),value=>value.charCodeAt(0)));const view=world.view(0);const base=view.objects.find(object=>object.name==='FACT'&&object.owner===12);if(!base)throw Error('missing native factory');const scene=new Scene(assets);const camera=scene.clamp({x:base.centerX-320,y:base.centerY-200,zoom:1000},640,400);const canvas=()=>{const value=document.createElement('canvas');value.style.cssText='position:fixed;left:0;top:0;width:640px;height:400px;visibility:hidden';document.body.append(value);return value;};const first=canvas(),second=canvas();scene.draw(first,view,camera,0);let warning='',thrown=false;try{warning=scene.draw(second,{...view,objects:[{...base,asset:'UNKNOWN_ANIM',name:'UNKNOWN_ANIM',type:6,sort:-2147483647,owner:-1},...view.objects]},camera,0)??'';}catch(failure){thrown=true;warning=String(failure);}const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',value.getContext('2d').getImageData(0,0,value.width,value.height).data))).map(value=>value.toString(16).padStart(2,'0')).join('');const same=await hash(first)===await hash(second);let mine=false;try{const image=scene.sprite({...base,asset:'OREMINE',name:'MINE',type:5,frame:0});mine=image.width===24&&image.height===24;}catch{}first.remove();second.remove();return {same,warning,thrown,mine};})()`);
  assert.equal(rendering.same, true, 'a failed effect exposes fog or removes surviving buildings');
  assert.equal(rendering.thrown, false);
  assert.ok(rendering.warning.includes('UNKNOWN_ANIM'));
  assert.equal(rendering.mine, true, 'native ore mine image alias is missing');
  report.rendering = rendering;
  const shadows = evaluate(`(async () => {
    const { Scene, loadGameAssets } = await import('/src/qa-scene.js');
    const assets = await loadGameAssets('', () => {}, new AbortController().signal);
    const result = [];
    for (const map of ['EIGHT', 'DESOLATE']) {
      const scene = new Scene(assets, map);
      for (const [asset, type] of [['E1', 1], ['MCV', 2], ['POWR', 4], ['T01', 5]]) {
        const name = asset + (type === 5 ? scene.theaterExt : '.SHP');
        const shape = assets.shapes.get(name);
        const index = shape.pixels.indexOf(4);
        const x = index % shape.width, y = Math.floor(index / shape.width);
        const sample = canvas => [...canvas.getContext('2d').getImageData(x, y, 1, 1).data];
        const object = { asset, type, frame: 0, sub: 0, flags: type === 5 ? 4112 : 4400, owner: type === 5 ? -1 : 12, color: 0 };
        const plain = scene.sprite({ ...object, flags: 0 });
        const shaded = scene.sprite(object);
        const canvas = document.createElement('canvas');
        canvas.width = shape.width;
        canvas.height = shape.height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(shaded, 0, 0);
        result.push({ map, name, plain: sample(plain), shadow: sample(shaded), onWhite: sample(canvas), cached: scene.sprite(object) === shaded });
      }
    }
    return result;
  })()`);
  for (const sample of shadows) {
    const alpha = sample.map === 'DESOLATE' ? 75 : 130;
    assert.deepEqual(sample.plain, [84, 252, 84, 255]);
    assert.deepEqual(sample.shadow, [0, 0, 0, alpha]);
    assert.deepEqual(sample.onWhite, [255 - alpha, 255 - alpha, 255 - alpha, 255]);
    assert.ok(sample.cached);
  }
  report.shadows = shadows;

  evaluate(`if(document.pointerLockElement)document.exitPointerLock();true`);
  browser(['wait', '[data-redalert-board][data-pointer-locked="false"]']);
  const cursors = {};
  const normalCursor = evaluate(`getComputedStyle(document.querySelector('[data-redalert-stage]')).cursor`);
  for (const [mode, name] of [['repair','维修建筑'],['sell','出售建筑']]) {
    browser(['find', 'role', 'button', 'click', '--name', name]);
    browser(['wait', `[aria-label="${name}"][aria-pressed="true"]`]);
    browser(['mouse', 'move', String(point().x), String(point().y)]);
    browser(['wait', '--fn', `getComputedStyle(document.querySelector('[data-redalert-stage]')).cursor.includes('data:image/png')&&getComputedStyle(document.querySelector('[data-redalert-stage]')).cursor!==${JSON.stringify(normalCursor)}`]);
    cursors[mode] = evaluate(`getComputedStyle(document.querySelector('[data-redalert-stage]')).cursor`);
    click(point(), 'right');
    browser(['wait', `[aria-label="${name}"][aria-pressed="false"]`]);
    browser(['wait','--fn',`getComputedStyle(document.querySelector('[data-redalert-stage]')).cursor===${JSON.stringify(normalCursor)}`]);
  }
  assert.notEqual(cursors.repair, cursors.sell);
  browser(['find', 'role', 'button', 'click', '--name', '出售建筑']);
  click(point());
  browser(['wait', '[data-own-factories="0"]']);
  report.modes = { originalCursors: true, distinctModes: true, rightClickCancels: true, actualSale: true };
  report.started = started;
  browser(['screenshot', resolve(output, 'sale-complete.png')]);
  report.passed = true;
} catch (failure) {
  report.error = failure instanceof Error ? failure.message : String(failure);
  browser(['screenshot', resolve(output, 'failed.png')]);
  throw failure;
} finally {
  writeFileSync(resolve(output, 'browser-result.json'), JSON.stringify(report, null, 2) + '\n');
  browser(['close']);
  writeFileSync(resolve(output, 'stop'), 'done\n');
}
