import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../build/fluency.mjs", import.meta.url), "utf8");
const start = source.indexOf("class PeerContextPool ");
const end = source.indexOf("\nconst peerContexts =", start);
assert.ok(start >= 0 && end > start, "trusted runner requires a bounded context pool");
const Pool = runInNewContext(source.slice(start, end) + ";PeerContextPool;", { URL, Map, Set, Error, Promise });
const plain = value => JSON.parse(JSON.stringify(value));

function environment(failure) {
  const trace = [], contexts = [];
  let serial = 0;
  const browsers = [0, 1].map(browserID => ({ async newContext(options) {
    const context = {
      id: ++serial, browserID, options: plain(options), closed: false,
      cookieJar: [], permissions: ["geolocation"], pageList: [], origins: new Map(),
      pages() { return [...context.pageList]; },
      serviceWorkers() { return []; },
      async clearCookies() { if (failure === "cookies") throw Error("controlled-cookie-cleanup"); context.cookieJar = []; trace.push(["cookies", context.id]); },
      async clearPermissions() { context.permissions = []; trace.push(["permissions", context.id]); },
      async newPage() {
        if (failure === "page-create") throw Error("controlled-page-create");
        const page = { id: ++serial, closed: false, async close() {
          if (failure === "page-close") throw Error("controlled-page-close");
          page.closed = true; context.pageList = context.pageList.filter(value => value !== page); trace.push(["page-close", context.id, page.id]);
        } };
        context.pageList.push(page); trace.push(["page-open", context.id, page.id]); return page;
      },
      async newCDPSession(page) { return { async send(method, params) {
        assert.ok(!context.closed && !page.closed);
        trace.push([method, context.id, plain(params)]);
        if (failure === "storage") throw Error("controlled-storage-cleanup");
        context.origins.delete(params.origin);
      }, async detach() { trace.push(["detach", context.id]); } }; },
      async close() { trace.push(["context-close", context.id]); if (failure === "context-close") throw Error("controlled-context-close"); context.closed = true; for (const page of [...context.pageList]) { page.closed = true; context.pageList = []; } },
    };
    contexts.push(context); return context;
  } }));
    const proxy = async (seed) => {
      const transport = {
        id: ++serial, seed, origin: "http://127.0.0.1:" + (41000 + serial), closed: false, resets: [],
        reset(nextSeed) { transport.resets.push(nextSeed); },
        async close() { transport.closed = true; trace.push(["proxy-close", transport.id]); },
      };
      return transport;
    };
  return { pool: new Pool(browsers, proxy), trace, contexts };
}

test("four roles own distinct bounded contexts and preserve fixed device and Chrome binding", async () => {
  const state = environment();
  const leases = [];
  for (const seat of [0, 1]) for (const counter of [false, true]) {
    const lease = await state.pool.acquire(seat, counter); leases.push(lease);
    assert.equal(lease.context.browserID, seat);
    assert.equal(lease.context.options.isMobile, seat === 1);
    assert.equal(lease.context.options.hasTouch, seat === 1);
    assert.equal(lease.context.options.viewport.width, seat ? 844 : 1280);
    await assert.rejects(state.pool.acquire(seat, counter));
  }
  assert.equal(new Set(leases.map(value => value.context)).size, 4);
  assert.equal(new Set(leases.map(value => value.transport)).size, 4);
  assert.equal(new Set(leases.map(value => value.transport.origin)).size, 4);
  await assert.rejects(state.pool.acquire(2, false));
  await Promise.all(leases.map(async lease => { await lease.page.close(); await state.pool.release(lease); }));
  assert.ok(leases.every(lease => lease.transport.closed === false && lease.transport.resets.length === 1));
  await state.pool.close();
  assert.ok(state.contexts.every(value => value.closed));
  assert.ok(leases.every(lease => lease.transport.closed === true));
});

test("a reused role keeps its fixed proxy origin while resetting sockets and clearing storage", async () => {
  const state = environment();
  const first = await state.pool.acquire(1, false, 101);
  const origin = first.transport.origin;
  first.origins.add(origin);
  const oldPage = first.page;
  first.context.cookieJar.push("old-session"); first.context.origins.set(origin, "private-old-state");
  await oldPage.close();
  await state.pool.release(first);
  assert.equal(first.transport.closed, false);
  assert.equal(first.transport.resets.length, 1);
  const second = await state.pool.acquire(1, false, 102);
  assert.equal(second.context, first.context);
  assert.equal(second.transport, first.transport);
  assert.equal(second.transport.origin, origin);
  assert.equal(second.transport.resets.at(-1), 102);
  assert.notEqual(second, first);
  assert.deepEqual(second.context.cookieJar, []);
  assert.deepEqual(second.context.permissions, []);
  assert.equal(second.context.origins.size, 0);
  assert.equal(second.context.pages().length, 1);
  const page = second.page;
  assert.notEqual(page, oldPage);
  await assert.rejects(state.pool.release(first));
  assert.equal(page.closed, false);
  await page.close(); await state.pool.release(second); await state.pool.reset();
  assert.equal(first.transport.closed, true);
  await state.pool.close();
});

test("a context cannot become idle while an old author page remains alive", async () => {
  const state = environment(); const lease = await state.pool.acquire(0, true);
  await assert.rejects(state.pool.release(lease));
  assert.throws(() => state.pool.assertHealthy());
  await assert.rejects(state.pool.acquire(0, true));
  await state.pool.close();
});

for (const failure of ["cookies", "storage", "page-close", "context-close"]) {
  test("cleanup failure remains a failure and never lends the contaminated role again: " + failure, async () => {
    const state = environment(failure); const lease = await state.pool.acquire(0, false);
    lease.origins.add("http://127.0.0.1:41001");
    if (failure === "page-close") await assert.rejects(lease.page.close());
    else if (failure !== "context-close") await lease.page.close();
    if (failure === "storage") { await state.pool.release(lease); await assert.rejects(state.pool.acquire(0, false)); }
    else await assert.rejects(state.pool.release(lease));
    assert.throws(() => state.pool.assertHealthy());
    await assert.rejects(state.pool.acquire(0, false));
    await state.pool.close().catch(() => {});
    assert.equal(state.contexts.length, 1);
  });
}

test("closing the pool rejects later work and does not silently reuse active pages", async () => {
  const state = environment(); const lease = await state.pool.acquire(0, false);
  const page = lease.page;
  await state.pool.close();
  assert.equal(page.closed, true);
  await assert.rejects(state.pool.acquire(0, false));
});

test("cleanup runs in the next fresh author page before lending and never opens an extra helper page", async () => {
  const state = environment();
  for (let index = 0; index < 6; index++) {
    const lease = await state.pool.acquire(0, false);
    assert.ok(lease.page && !lease.page.closed);
    assert.equal(lease.context.pages().length, 1);
    assert.equal(lease.context.origins.size, 0);
    assert.equal(state.trace.filter(row => row[0] === "page-open").length, index + 1);
    lease.origins.add("http://127.0.0.1:41001");
    lease.context.origins.set("http://127.0.0.1:41001", "old");
    await lease.page.close(); await state.pool.release(lease);
    assert.equal(lease.context.pages().length, 0);
    assert.equal(state.trace.filter(row => row[0] === "page-open").length, index + 1);
  }
  await state.pool.close();
});

test("a failed fresh page construction poisons the context before it can be lent", async () => {
  const state = environment("page-create");
  await assert.rejects(state.pool.acquire(0, false));
  assert.throws(() => state.pool.assertHealthy());
  assert.ok(state.contexts.every(value => value.closed));
});

test("actual Chrome reuse preserves fresh iframe and WASM memory while clearing browser state", { skip: !process.env.STUDIO_CONTEXT_PLAYWRIGHT }, async () => {
  const { createServer } = await import("node:http");
  const { mkdir, rm, writeFile } = await import("node:fs/promises");
  const { resolve, join } = await import("node:path");
  const { pathToFileURL } = await import("node:url");
  const { createHash } = await import("node:crypto");
  const root = resolve(process.cwd());
  const task = resolve(root, "../../latency");
  assert.ok(task.endsWith("/.local/kakutou/latency"));
  const scratch = join(task, "tmp/context-isolation-" + process.pid);
  const output = join(task, "evidence/fluency-context-reuse/browser-acquire-cleanup");
  await mkdir(scratch, { recursive: true }); await mkdir(output, { recursive: true });
  const priorTemporary = process.env.TMPDIR;
  process.env.TMPDIR = scratch;
  const { chromium } = await import(pathToFileURL(process.env.STUDIO_CONTEXT_PLAYWRIGHT).href);
  assert.ok(process.env.UI_CHROME);
  const program = [0,97,115,109,1,0,0,0,5,3,1,0,1,7,10,1,6,109,101,109,111,114,121,2,0];
  const server = createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Type", "text/html");
    if (request.url === "/child") response.end('<script>(async()=>{const value=await WebAssembly.instantiate(new Uint8Array(' + JSON.stringify(program) + '),{});const bytes=new Uint8Array(value.instance.exports.memory.buffer);const initial=bytes[0];bytes[0]=71;const id=crypto.randomUUID();setInterval(()=>parent.postMessage({id,initial},"*"),20)})()</script>');
    else response.end('<script>window.samples=[];addEventListener("message",event=>{if(event.source===document.querySelector("iframe")?.contentWindow)window.samples.push(event.data)})</script><iframe sandbox="allow-scripts" src="/child"></iframe>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  const browsers = [];
  const report = { passed: false, sourceSHA256: createHash("sha256").update(source).digest("hex"), rows: [] };
  let pool;
  try {
    for (let index = 0; index < 2; index++) browsers.push(await chromium.launch({ headless: true, executablePath: process.env.UI_CHROME, env: { ...process.env, TMPDIR: scratch }, args: ["--disable-background-networking", "--disable-crash-reporter", "--mute-audio"] }));
    pool = new Pool(browsers);
    const ids = new Set(), contexts = new Set();
    for (const [index, role] of [[0,false],[0,true],[1,false],[1,true],[0,false],[1,true]].entries()) {
      const lease = await pool.acquire(...role); contexts.add(lease.context);
      assert.deepEqual(await lease.context.cookies(), []);
      const page = lease.page; lease.origins.add(origin);
      await page.goto(origin);
      await page.waitForFunction(() => window.samples.length >= 2);
      const clean = await page.evaluate(async () => ({ privateValue: localStorage.getItem("private"), databases: (await indexedDB.databases()).map(value => value.name), caches: await caches.keys(), ids: [...new Set(window.samples.map(value => value.id))], initial: [...new Set(window.samples.map(value => value.initial))] }));
      assert.equal(clean.privateValue, null); assert.deepEqual(clean.databases, []); assert.deepEqual(clean.caches, []); assert.deepEqual(clean.initial, [0]); assert.equal(clean.ids.length, 1); assert.ok(!ids.has(clean.ids[0])); ids.add(clean.ids[0]);
      await lease.context.addCookies([{ name: "wb_session", value: "isolated-" + index, url: origin, httpOnly: true }]);
      await page.evaluate(async () => {
        localStorage.setItem("private", "old-world");
        await (await caches.open("private-cache")).put("/private", new Response("old-world"));
        await new Promise((resolve, reject) => { const request = indexedDB.open("private-world", 1); request.onsuccess = () => { request.result.close(); resolve(); }; request.onerror = () => reject(request.error); });
      });
      await page.screenshot({ path: join(output, "role-" + index + ".png") });
      const oldFrame = page.frames().find(value => value.parentFrame());
      assert.ok(oldFrame);
      await page.close();
      assert.equal(page.isClosed(), true);
      await assert.rejects(oldFrame.evaluate(() => window.samples));
      await pool.release(lease);
      assert.equal(lease.context.pages().length, 0);
      report.rows.push({ role, freshFrame: clean.ids[0], initialMemory: clean.initial[0], clearedStorage: true, closedPage: page.isClosed() });
    }
    assert.equal(contexts.size, 4); assert.equal(ids.size, 6);
    pool.assertHealthy(); report.passed = true;
  } finally {
    if (pool) await pool.close().catch(() => {});
    await Promise.allSettled(browsers.map(value => value.close()));
    await new Promise(resolve => server.close(resolve));
    await writeFile(join(output, "result.json"), JSON.stringify(report, null, 2) + "\n");
    await rm(scratch, { recursive: true, force: true });
    if (priorTemporary === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = priorTemporary;
  }
});

test("a final context shutdown failure cannot return a successful native helper exit",async()=>{
 const begin=source.lastIndexOf("} finally {");const finish=source.lastIndexOf("}");
 assert.ok(begin>=0&&finish>begin);
 const state={exitCode:0,errors:[]};
 await runInNewContext("(async()=>{"+source.slice(begin+"} finally {".length,finish)+"})()",{
  allPeers:new Set(),dispose:async()=>{},browsers:[],
  peerContexts:{async close(){throw Error("controlled-context-close")}},
  process:state,console:{error(value){state.errors.push(String(value))}},activeCase:"normal",cases:[],
 });
 assert.equal(state.exitCode,1);assert.ok(state.errors.length>0);
});
