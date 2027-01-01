import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const request = JSON.parse(readFileSync("/input/probe.json", "utf8"));
const html = readFileSync("/input/frame.html", "utf8");
const browser = await chromium.launch({
  headless: true,
  args: ["--disable-dev-shm-usage"],
});
const checks = [];
try {
  for (const [width, height, touch] of [
    [1280, 800, false],
    [390, 844, true],
    [844, 390, true],
    [820, 1180, true],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: touch,
      isMobile: touch,
    });
    const attempts = [];
    await page.route(/^https?:/, (route) => {
      attempts.push("network");
      return route.abort();
    });
    const host = "http://127.0.0.1/studio-check";
    await page.route(
      host,
      (route) =>
        route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}iframe{width:100%;height:100%;border:0;position:fixed}</style><iframe sandbox="allow-scripts"></iframe>',
        }),
      { times: 1 },
    );
    await page.goto(host);
    await page.evaluate(
      ({ html, room, preparation, realtime, prediction, sync }) => {
        const frame = document.querySelector("iframe");
        if (realtime) frame.allow = "gamepad *";
        window.probe = {
          drawn: false,
          error: "",
          ready: false,
          actions: [],
          playing: !preparation,
          sync: 0,
        };
        addEventListener("message", (e) => {
          if (e.source !== frame.contentWindow || e.origin !== "null") return;
          if (e.data?.type === "ready") {
            window.probe.ready = e.data.module;
            frame.contentWindow.postMessage(
              {
                type: "room",
                room: preparation
                  ? { ...room, status: "waiting", game: undefined, you: 0 }
                  : room,
                preparation,
                host: preparation,
                feedback: !!realtime && !preparation,
                clientRules: prediction === true,
                inputWindow: realtime && !preparation ? 8 : 0,
                clock: { serverNow: Date.now() },
              },
              "*",
            );
          }
          if (e.data?.type === "sync") {
            const data = e.data;
            if (
              Array.isArray(data) ||
              Object.keys(data).length !== 3 ||
              !Number.isSafeInteger(data.request) ||
              data.request <= 0
            )
              return;
            const ok =
              !!prediction &&
              !!realtime &&
              !!window.probe.ready &&
              window.probe.playing &&
              window.probe.sync === 0 &&
              data.version === room.version &&
              sync !== null &&
              typeof sync === "object" &&
              !Array.isArray(sync);
            if (ok) window.probe.sync++;
            frame.contentWindow.postMessage(
              {
                type: "synced",
                request: data.request,
                ok,
                ...(ok
                  ? {
                      value: {
                        version: room.version,
                        serverNow: Date.now(),
                        data: sync,
                      },
                    }
                  : {}),
              },
              "*",
            );
          }
          if (e.data?.type === "error")
            window.probe.error = String(e.data.message);
          if (e.data?.type === "drawn") window.probe.drawn = true;
          if (e.data?.type === "action")
            window.probe.actions.push(e.data.action);
        });
        frame.srcdoc = html;
      },
      {
        html,
        room: request.room,
        preparation: !!request.preparation,
        realtime: !!request.realtime,
        prediction: !!request.prediction,
        sync: request.sync,
      },
    );
    await page.waitForFunction(
      () => window.probe.drawn || window.probe.error,
      null,
      { timeout: 5000 },
    );
    const { ready, error } = await page.evaluate(() => window.probe);
    assert.ok(!error, error);
    assert.ok(
      ready.hasBoard &&
        ready.hasRules &&
        ready.bots &&
        ready.id === request.source &&
        ready.catalog === request.source &&
        ready.min === request.min &&
        ready.max === request.max &&
        !!ready.realtime === !!request.realtime &&
        (!request.realtime || !!ready.preparation === !!request.preparation),
      "project.metadata 入口、人数、玩法速查、电脑或即时房间能力不匹配",
    );
    const frame = page.frames()[1];
    const board = frame.locator("#board");
    if (request.preparation) {
      assert.ok(
        await board.locator("button,input,select,canvas,[role=button]").count(),
        "room.prepare 缺少准备操作界面",
      );
      await page.evaluate(
        ({ room, realtime, prediction }) => {
          window.probe.drawn = false;
          window.probe.playing = true;
          document.querySelector("iframe").contentWindow.postMessage(
            {
              type: "room",
              room,
              feedback: !!realtime,
              clientRules: prediction === true,
              inputWindow: realtime ? 8 : 0,
              clock: { serverNow: Date.now() },
            },
            "*",
          );
        },
        {
          room: request.room,
          realtime: !!request.realtime,
          prediction: !!request.prediction,
        },
      );
      await page.waitForFunction(
        () => window.probe.drawn || window.probe.error,
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => window.probe.error), "");
    }
    await board
      .locator(":scope > *")
      .first()
      .waitFor({ state: "visible", timeout: 3500 });
    const metrics = await board.evaluate((node) => ({
      text: node.innerText.trim().length,
      buttons: node.querySelectorAll("button,canvas,[role=button],svg").length,
      images: [...node.querySelectorAll("img")].filter(
        (i) => i.complete && !i.naturalWidth,
      ).length,
    }));
    assert.ok(
      metrics.buttons > 0 && metrics.images === 0,
      "device.play 缺少操作界面或图像损坏",
    );
    if (!checks.length) {
      const assets = await frame.evaluate(async () => {
        const files = JSON.parse(document.querySelector("#files").textContent);
        for (const [name, url] of Object.entries(files)) {
          if (
            !name.includes("/studio/") ||
            !String(url).startsWith("data:image/")
          )
            continue;
          const image = new Image();
          image.src = url;
          await image.decode();
          if (
            !image.naturalWidth ||
            !image.naturalHeight ||
            image.naturalWidth * image.naturalHeight > 16777216
          )
            throw Error("bundle.integrity " + name);
        }
        return true;
      });
      assert.equal(assets, true, "bundle.integrity 图片无法解码");
    }
    const point = frame.locator('[data-gomoku-cell="112"]');
    if (request.source === "gomoku") {
      assert.match(
        await frame.locator("svg image").first().getAttribute("href"),
        /^data:image\/webp/,
      );
      for (const target of [point, frame.locator("[data-gomoku-confirm]")]) {
        await target[touch ? "tap" : "click"]({ timeout: 3800 });
      }
      await page.waitForFunction(() => window.probe.actions.length > 0, null, {
        timeout: 2500,
      });
      const actions = await page.evaluate(() => window.probe.actions);
      assert.ok(
        actions.length === 1 &&
          actions[0].type === "place" &&
          actions[0].x === 7 &&
          actions[0].y === 7,
        "room.input 落子没有到达宿主",
      );
    }
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(() => window.probe.error), "");
    assert.equal(attempts.length, 0, "bundle.seal 游戏仍在请求外部资源");
    checks.push({
      width,
      height,
      touch,
      metrics,
      sync: await page.evaluate(() => window.probe.sync),
    });
    await page.close();
  }
  console.log(
    JSON.stringify({
      passed: true,
      verification: "sealed-initial-render",
      checks,
    }),
  );
} finally {
  await browser.close();
}
