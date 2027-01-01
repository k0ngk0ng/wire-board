import assert from "node:assert/strict";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const task = resolve(
  process.env.KAKUTOU_LATENCY_ROOT ?? join(root, ".local/kakutou/latency"),
);
assert.ok(task.endsWith("/.local/kakutou/latency"));
const origin = process.env.STUDIO_FLUENCY_ORIGIN;
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const game = process.env.STUDIO_FLUENCY_GAME;
assert.match(game, /^ugc_[a-z][a-z0-9_]+$/);
const binding = {
  source: process.env.STUDIO_FLUENCY_ENTRY_SOURCE,
  frame: process.env.STUDIO_FLUENCY_ENTRY_FRAME,
  version: process.env.STUDIO_FLUENCY_ENTRY_VERSION,
};
assert.match(binding.source, /^[a-f0-9]{64}$/);
assert.match(binding.frame, /^[a-f0-9]{64}$/);
const { chromium } = await import(
  pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT)
);
const output = join(task, "evidence/fluency-entry");
const temporary = join(task, "tmp/fluency-entry/browser");
await mkdir(output, { recursive: true });
await mkdir(temporary, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.JOYVERSE_CHROME,
  env: { ...process.env, TMPDIR: temporary },
  args: ["--disable-dev-shm-usage", "--mute-audio"],
});
const peers = [];
const requests = [];
const errors = [];
const checks = [];
const heldEvidence = {};
let roomID;
let heldTrial;
const state = (peer) => call(peer, "state");
async function call(peer, path, body, wanted = 200) {
  const response = await peer.context.request.fetch(origin + "/api/" + path, {
    method: body ? "POST" : "GET",
    data: body,
    headers: peer.revision ? { "X-Game-Revision": peer.revision } : {},
  });
  const text = await response.text();
  assert.equal(response.status(), wanted, path + ": " + text.slice(0, 200));
  return text ? JSON.parse(text) : undefined;
}
async function command(peer, type, extra = {}) {
  const current = (await state(peers[0])).room;
  return call(peer, "rooms/" + roomID, {
    type,
    version: current.version,
    nonce: crypto.randomUUID(),
    ...extra,
  });
}
async function lifecycle(path, body = {}, method = "POST", wanted = 200) {
  const response = await peers[0].context.request.fetch(origin + path, {
    method,
    data: method === "DELETE" ? undefined : body,
    headers: {
      Authorization: "Bearer " + process.env.STUDIO_FLUENCY_ENTRY_CONTROL,
    },
  });
  assert.equal(
    response.status(),
    wanted,
    "Private held lifecycle request failed: " + path,
  );
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
}
function authorityFrame(snapshot) {
  const frame = snapshot.room?.game?.data?.view?.frame;
  assert.ok(Number.isSafeInteger(frame));
  return frame;
}
try {
  for (let seat = 0; seat < 2; seat++) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const peer = { context, seat, hold: true, held: [], sockets: [] };
    await call(peer, "register", {
      name: "Entry_" + crypto.randomUUID().slice(0, 8),
      password: crypto.randomUUID(),
      invite: "test-invite",
    });
    await call(peer, "library/purchase", { games: [game] });
    peer.revision = (await call(peer, "games/" + game + "/content")).revision;
    peers.push(peer);
    if (!seat)
      roomID = (
        await call(
          peer,
          "rooms",
          { kind: game, name: "可信入口隔离验收", capacity: 2, options: {} },
          201,
        )
      ).id;
    else await command(peer, "join");
  }
  for (const peer of peers) await command(peer, "ready");
  await command(peers[0], "start");
  for (const peer of peers) {
    await peer.context.routeWebSocket("**/api/ws?stream=1", (route) => {
      const server = route.connectToServer();
      peer.sockets.push({ route, server });
      route.onMessage((message) => server.send(message));
      server.onMessage((message) => {
        const packet = JSON.parse(String(message));
        if (peer.hold && packet.type === "state")
          peer.held.push(() => route.send(message));
        else route.send(message);
      });
    });
    peer.page = await peer.context.newPage();
    peer.page.on("request", (request) => {
      let body;
      try {
        body = request.postDataJSON();
      } catch {}
      requests.push({
        seat: peer.seat,
        path: new URL(request.url()).pathname,
        method: request.method(),
        type: body?.type,
      });
    });
    peer.page.on("pageerror", (error) => errors.push(error.message));
    await peer.page.goto(origin + "/", { waitUntil: "domcontentloaded" });
    await peer.page.waitForFunction(
      (room) => window.studioFluency?.roomID === room,
      roomID,
    );
    assert.equal(await peer.page.evaluate(() => studioFluency.inputWindow), 0);
    assert.equal(
      await peer.page.evaluate(() => studioFluency.connected),
      false,
    );
  }
  checks.push(
    "HTTP state never enables input before the first WebSocket state",
  );
  for (const peer of peers) {
    peer.hold = false;
    for (const send of peer.held.splice(0)) send();
  }
  for (const peer of peers)
    await peer.page.waitForFunction(
      () =>
        studioFluency.inputWindow === 8 &&
        studioFluency.ready &&
        !studioFluency.loading,
      undefined,
      { timeout: 15000 },
    );
  assert.ok(!(await state(peers[0])).room.loading);
  const installed = (await state(peers[0])).room.game.data;
  assert.equal(installed.digest, binding.source);
  assert.equal(installed.frameHash, binding.frame);
  checks.push(
    "Both real load_begin/load_ready handshakes release the server loading gate",
  );
  const first = peers[0];
  const frame = first.page.frames()[1];
  await frame.locator("canvas").first().focus();
  const previous = await first.page.evaluate(() => studioFluency.acks.length);
  await first.page.keyboard.press("ArrowRight");
  await first.page.waitForFunction(
    (count) =>
      studioFluency.acks.length > count &&
      studioFluency.acks.at(-1).status === 200,
    previous,
    { timeout: 4000 },
  );
  assert.equal(
    requests.filter((request) => request.type === "action").length,
    0,
  );
  checks.push(
    "Native keyboard input uses real StreamInputs/WebSocket ACK without HTTP action fallback",
  );
  first.hold = true;
  const connection = first.sockets.at(-1);
  connection.route.close({ code: 1012, reason: "entry recovery check" });
  connection.server.close({ code: 1012, reason: "entry recovery check" });
  await first.page.waitForFunction(
    () => studioFluency.inputWindow === 0 && !studioFluency.connected,
  );
  assert.equal(first.page.frames()[1], frame);
  for (let count = 0; first.held.length === 0 && count < 100; count++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(first.held.length);
  first.hold = false;
  for (const send of first.held.splice(0)) send();
  await first.page.waitForFunction(
    () => studioFluency.inputWindow === 8,
    undefined,
    { timeout: 5000 },
  );
  assert.equal(first.page.frames()[1], frame);
  checks.push(
    "Disconnect disables input and first reconnect state restores the same iframe",
  );
  assert.deepEqual(
    await first.page.evaluate(() => ({
      setter:
        Object.getOwnPropertyDescriptor(window, "studioFluency").set ===
        undefined,
      frozen: Object.isFrozen(studioFluency),
      history: Object.isFrozen(studioFluency.received),
    })),
    { setter: true, frozen: true, history: true },
  );
  checks.push(
    "Trusted diagnostics expose immutable metadata without world controls",
  );
  const cookies = await first.context.cookies();
  const query = await browser.newContext();
  await query.addCookies(cookies);
  const queryPage = await query.newPage();
  await queryPage.goto(origin + "/?room=foreign");
  await queryPage.getByRole("alert").waitFor();
  assert.equal(await queryPage.locator("iframe").count(), 0);
  checks.push("Room URL parameters cannot select another room");
  await query.close();
  const corrupt = await browser.newContext();
  await corrupt.addCookies(cookies);
  await corrupt.route("**/studio-games/**/game.json", async (route) => {
    const response = await route.fetch();
    const body = await response.body();
    body[0] ^= 1;
    await route.fulfill({ response, body });
  });
  const corruptPage = await corrupt.newPage();
  await corruptPage.goto(origin + "/");
  await corruptPage.waitForFunction(
    () => studioFluency.error.includes("校验"),
    undefined,
    { timeout: 10000 },
  );
  assert.equal(await corruptPage.evaluate(() => studioFluency.ready), false);
  checks.push(
    "Actual readPublication rejects corrupted game.json before readiness",
  );
  await corrupt.close();
  await lifecycle("/_fluency/base", { room: roomID });
  const cloned = await lifecycle("/_fluency/clone", { room: roomID });
  heldTrial = cloned.trial;
  assert.equal(cloned.state, cloned.controlState);
  const heldContext = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  await heldContext.addCookies([
    {
      name: "wb_session",
      value: cloned.sessions.find((value) => value.seat === 0).token,
      url: origin,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const heldPage = await heldContext.newPage();
  heldPage.on("pageerror", (error) => errors.push(error.message));
  await heldPage.goto(origin + "/", { waitUntil: "domcontentloaded" });
  await heldPage.waitForFunction(
    () =>
      studioFluency.ready &&
      studioFluency.connected &&
      !studioFluency.loading &&
      studioFluency.inputWindow === 0,
    undefined,
    { timeout: 15000 },
  );
  const heldPeer = { context: heldContext };
  const heldState = await state(heldPeer);
  assert.equal(heldState.room.id, cloned.room);
  assert.equal(heldState.room.game.paused, true);
  const heldFrame = authorityFrame(heldState);
  assert.equal(heldFrame, cloned.frame);
  const heldIframe = heldPage.frames()[1];
  await heldIframe.locator("canvas").first().focus();
  const heldAcknowledgements = await heldPage.evaluate(
    () => studioFluency.acks.length,
  );
  await heldPage.keyboard.press("ArrowRight");
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.equal(authorityFrame(await state(heldPeer)), heldFrame);
  assert.equal(
    await heldPage.evaluate(() => studioFluency.acks.length),
    heldAcknowledgements,
  );
  assert.equal(await heldPage.evaluate(() => studioFluency.inputWindow), 0);
  heldEvidence.held = {
    frame: heldFrame,
    version: heldState.room.version,
    paused: heldState.room.game.paused,
    diagnostic: await heldPage.evaluate(() => ({
      ready: studioFluency.ready,
      connected: studioFluency.connected,
      inputWindow: studioFluency.inputWindow,
      loading: studioFluency.loading,
      error: studioFluency.error,
    })),
  };
  await heldPage.screenshot({ path: join(output, "entry-held.png") });
  checks.push(
    "Legal held pause initializes actual rules and resources while ready=true and inputWindow=0",
  );
  await lifecycle(
    "/_fluency/clone/" + heldTrial + "/release",
    { control: false },
    "POST",
    204,
  );
  await heldPage.waitForFunction(
    () =>
      studioFluency.inputWindow === 8 &&
      studioFluency.received.some((value) => value.type === "game"),
    undefined,
    { timeout: 5000 },
  );
  let releasedState = await state(heldPeer);
  for (
    let attempt = 0;
    authorityFrame(releasedState) <= heldFrame && attempt < 50;
    attempt++
  ) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    releasedState = await state(heldPeer);
  }
  assert.equal(!!releasedState.room.game.paused, false);
  assert.ok(authorityFrame(releasedState) > heldFrame);
  assert.equal(heldPage.frames()[1], heldIframe);
  await heldIframe.locator("canvas").first().focus();
  await heldPage.keyboard.press("ArrowRight");
  await heldPage.waitForFunction(
    (count) =>
      studioFluency.acks.length > count &&
      studioFluency.acks.at(-1).status === 200,
    heldAcknowledgements,
    { timeout: 4000 },
  );
  heldEvidence.released = {
    frame: authorityFrame(releasedState),
    version: releasedState.room.version,
    paused: !!releasedState.room.game.paused,
    diagnostic: await heldPage.evaluate(() => ({
      ready: studioFluency.ready,
      connected: studioFluency.connected,
      inputWindow: studioFluency.inputWindow,
      loading: studioFluency.loading,
      error: studioFluency.error,
    })),
  };
  await heldPage.screenshot({ path: join(output, "entry-released.png") });
  checks.push(
    "Release naturally enables real input and fresh authoritative frames without replacing the iframe",
  );
  await heldContext.close();
  await lifecycle("/_fluency/clone/" + heldTrial, {}, "DELETE", 204);
  heldTrial = undefined;
  assert.deepEqual(errors, []);
  await first.page.screenshot({ path: join(output, "entry-real-http.png") });
  const result = {
    passed: true,
    scope:
      "actual isolated platform HTTP, published package, StudioRealtimeBoard, real WebSocket and client loading",
    binding,
    held: heldEvidence,
    checks,
    requests,
    errors,
  };
  await writeFile(
    join(output, "http-result.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  process.stdout.write(
    JSON.stringify({ passed: true, checks: checks.length }) + "\n",
  );
} catch (error) {
  await writeFile(
    join(output, "http-result.json"),
    JSON.stringify(
      {
        passed: false,
        binding,
        held: heldEvidence,
        checks,
        requests,
        errors,
        error: String(error),
      },
      null,
      2,
    ) + "\n",
  );
  throw error;
} finally {
  if (heldTrial && peers.length)
    await lifecycle("/_fluency/clone/" + heldTrial, {}, "DELETE", 204).catch(
      () => {},
    );
  if (roomID && peers.length) await command(peers[0], "close").catch(() => {});
  await browser.close();
  await rm(temporary, { recursive: true, force: true });
}
