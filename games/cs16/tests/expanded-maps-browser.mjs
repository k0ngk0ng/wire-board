import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
const root = resolve('.');
const base = resolve('.local/cs16/verification/new-maps');
const site = resolve('.local/cs16/tmp/expanded-site');
const out = resolve(base, 'browser');
mkdirSync(out, { recursive: true });
const origin = JSON.parse(readFileSync(resolve(site, '.local/cs16/browser/urls.json'))).main;
const { chromium } = await import(resolve('.local/tools/rea/7.2.0/node_modules/rea-agents/node_modules/playwright-core/index.mjs'));
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', env: { ...process.env, TMPDIR: resolve('.local/cs16/tmp'), XDG_CACHE_HOME: resolve('.local/cs16/tmp/browser-cache') }, args: ['--disable-background-networking', '--no-first-run'] });
const report = { passed: false, scope: 'Local production frontend and HTTP/WebSocket service, two human seats and independent ten-seat computer matches; Chromium simulated touch', cases: [], errors: [] };
const clients = [];
const ids = ['de_dust', 'cs_italy', 'de_nuke', 'fy_pool_day', 'awp_india', 'cs_mansion'];
async function request(c, path, body) {
  const response = body ? await c.context.request.post(origin + '/api' + path, { data: body }) : await c.context.request.get(origin + '/api' + path);
  const value = await response.json();
  assert.ok(response.ok(), JSON.stringify([path, response.status(), value]));
  return value;
}
const state = async c => (await request(c, '/state')).room;
async function command(c, type, extra = {}) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const room = await state(c);
    const response = await c.context.request.post(origin + '/api/rooms/' + room.id, { data: { type, version: room.version, nonce: randomUUID(), ...extra } });
    if (response.status() === 409) continue;
    assert.ok(response.ok(), await response.text());
    return response.json();
  }
  throw Error('Room did not stabilize');
}
const frame = c => c.page.locator('[data-cs16-canvas]').evaluate(canvas => canvas.__cs16Frame);
async function ready(c, id) {
  await c.page.locator('[data-cs16-board][data-ready=true]').waitFor({ timeout: 90000 });
  await c.page.waitForFunction(id => document.querySelector('[data-cs16-canvas]')?.__cs16Frame?.inputEnabled && document.querySelector('[data-cs16-canvas]').__cs16Frame.mapId === id && document.querySelector('[data-cs16-canvas]').__cs16Frame.phase === 'live', id, { timeout: 60000 });
}
async function touch(c, type, points) {
  await c.session.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], i) => ({ x, y, id: i + 1, force: 1, radiusX: 4, radiusY: 4 })) });
}
async function touchMove(c, id, width, height) {
  await c.page.setViewportSize({ width, height });
  await c.page.locator('[data-cs16-canvas]').scrollIntoViewIfNeeded();
  await c.page.waitForTimeout(80);
  const stick = await c.page.locator('[data-cs16-stick="move"]').boundingBox();
  const aim = await c.page.locator('[data-cs16-fire-area]').boundingBox();
  assert.ok(stick && aim);
  const start = await frame(c);
  const left = [stick.x + stick.width / 2, stick.y + stick.height / 2];
  const right = [aim.x + aim.width * 0.7, aim.y + aim.height * 0.35];
  await touch(c, 'touchStart', [left, right]);
  for (let n = 1; n <= 5; n++) await touch(c, 'touchMove', [[left[0], left[1] - Math.min(28, stick.height / 3)], [right[0] - 8 * n, right[1]]]);
  await c.page.waitForTimeout(150);
  await touch(c, 'touchEnd', []);
  await c.page.waitForTimeout(100);
  const after = await frame(c);
  assert.ok(start.yaw !== after.yaw, JSON.stringify([id, width, start, after]));
  assert.ok(after.x !== start.x || after.y !== start.y, JSON.stringify([id, width, 'movement', start, after]));
  assert.ok(after.receivedSeq > start.receivedSeq && after.appliedSeq > start.appliedSeq);
  await c.page.screenshot({ path: resolve(out, id + '-' + width + '.png') });
  return { width, height, before: start, after };
}
try {
  for (const [i, viewport] of [{ width: 1280, height: 900 }, { width: 320, height: 760 }].entries()) {
    const context = await browser.newContext({ viewport, hasTouch: i === 1 });
    const page = await context.newPage();
    const c = { context, page };
    clients.push(c);
    page.on('pageerror', err => report.errors.push(err.message));
    await page.goto(origin);
    await request(c, '/register', { name: 'Expanded' + i + randomUUID().slice(0, 7), password: 'cs16-browser-password', invite: 'cs16-browser' });
    c.session = await context.newCDPSession(page);
  }
  const [host, peer] = clients;
  for (const id of ids) {
    const room = await request(host, '/rooms', { kind: 'cs16', capacity: 10, name: 'Expanded maps', options: { map: id, maxRounds: 2, roundSeconds: 60 } });
    await request(peer, '/rooms/' + room.id, { type: 'join', version: (await state(host)).version, nonce: randomUUID() });
    await Promise.all(clients.map(c => c.page.reload()));
    for (const c of clients) {
      await c.page.locator('[data-cs16-map] img').first().waitFor();
      await c.page.waitForFunction(() => document.querySelectorAll('[data-cs16-map] img').length === 12 && [...document.querySelectorAll('[data-cs16-map] img')].every(i => i.complete && i.naturalWidth > 0));
      const labels = await c.page.locator('[data-cs16-map]').evaluateAll(buttons => buttons.map(b => [b.dataset.cs16Map, b.querySelector('strong').textContent]));
      assert.equal(labels.length, 12);
      assert.ok(labels.every(([id, label]) => id === label));
      assert.deepEqual(labels.filter(([name]) => ids.includes(name)).map(([name]) => name), ids);
      assert.equal(await c.page.locator('[data-cs16-map][aria-pressed=true]').getAttribute('data-cs16-map'), id);
    }
    await host.page.screenshot({ path: resolve(out, id + '-selection.png') });
    await command(host, 'ready'); await command(peer, 'ready'); await command(host, 'start');
    await Promise.all(clients.map(c => ready(c, id)));
    await host.page.locator('[data-cs16-canvas]').click();
    const before = await frame(host);
    await host.page.keyboard.down('w');
    await host.page.waitForTimeout(220);
    await host.page.keyboard.up('w');
    await host.page.mouse.move(640, 420); await host.page.mouse.move(690, 420);
    await host.page.mouse.down(); await host.page.waitForTimeout(120); await host.page.mouse.up();
    await host.page.keyboard.press('Escape');
    await host.page.waitForTimeout(100);
    const after = await frame(host);
    assert.ok(after.receivedSeq > before.receivedSeq && after.appliedSeq > before.appliedSeq);
    assert.ok(before.x !== after.x || before.y !== after.y);
    assert.ok(after.effects.weaponShots > before.effects.weaponShots);
    const view = (await state(host)).game.data;
    assert.equal(view.mapId, id);
    assert.ok(view.players[0].inventory.some(i => i.id === (id === 'awp_india' ? 'awp' : 'knife')));
    if (id === 'awp_india') assert.equal(view.buyAllowed, false);
    await host.page.screenshot({ path: resolve(out, id + '-desktop.png') });
    const mobile = [];
    for (const [width, height] of [[320, 760], [760, 390], [1024, 768]]) mobile.push(await touchMove(peer, id, width, height));
    report.cases.push({ map: id, rulesSHA256: view.rulesSHA256, desktop: { before, after }, mobile });
    await command(host, 'close');
    await command(peer, 'leave'); await command(host, 'leave');
    await peer.page.setViewportSize({ width: 320, height: 760 });
  }
  assert.equal(report.errors.length, 0, JSON.stringify(report.errors));
  report.passed = true;
} catch (error) {
  report.errors.push(error.stack);
  for (const [i, c] of clients.entries()) await c.page.screenshot({ path: resolve(out, 'failure-' + i + '.png') }).catch(() => {});
} finally {
  await browser.close();
  report.sources = Object.fromEntries(['games/cs16/web/content.ts', 'games/cs16/web/Board.tsx', 'games/cs16/data/maps.go', 'games/cs16/tests/expanded-maps-browser.mjs'].map(p => [p, createHash('sha256').update(readFileSync(resolve(root, p))).digest('hex')]));
  writeFileSync(resolve(out, 'result.json'), JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ passed: report.passed, maps: report.cases.map(c => c.map), errors: report.errors }));
if (!report.passed) process.exitCode = 1;
