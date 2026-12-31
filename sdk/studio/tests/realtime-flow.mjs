import { build, version } from "../../../web/node_modules/esbuild/lib/main.js";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const mode = process.argv[2];
const project = JSON.parse(await readFile("studio.json", "utf8"));
assert.equal(project.id, "flow_race");
assert.equal(project.source, "realtime");
if (mode === "build") {
  const frame = await readFile(
    new URL("../build/frame.tsx", import.meta.url),
    "utf8",
  );
  const web = fileURLToPath(new URL("../../../web/", import.meta.url));
  await build({
    stdin: {
      contents: frame
        .replaceAll("SOURCE_ID", "realtime")
        .replaceAll("./web/src/", join(web, "src") + "/"),
      loader: "tsx",
      resolveDir: process.cwd(),
    },
    nodePaths: [join(web, "node_modules")],
    outfile: "frame.js",
    bundle: true,
    minify: true,
    jsx: "automatic",
    legalComments: "none",
    target: "es2022",
    platform: "browser",
    format: "iife",
    loader: { ".svg": "dataurl", ".woff2": "empty", ".woff": "empty" },
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env": JSON.stringify({
        PROD: true,
        BASE_URL: "/",
        VITE_CDN_ORIGIN: "",
      }),
    },
  });
  console.log([process.version, version].join(" "));
} else {
  assert.equal(mode, "render");
  const { chromium } = await import(
    pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT)
  );
  const { room, firstAction, preparation } = JSON.parse(
    await readFile("probe.json", "utf8"),
  );
  const html = await readFile("frame.html", "utf8");
  const pagePath = join(process.cwd(), "frame-host.html");
  await writeFile(
    pagePath,
    '<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1"><iframe sandbox="allow-scripts" style="position:fixed;inset:0;width:100%;height:100%;border:0"></iframe>',
  );
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.JOYVERSE_CHROME,
    args: [
      "--disable-breakpad",
      "--disable-crash-reporter",
      "--disable-background-networking",
    ],
  });
  const results = [];
  try {
    for (const [width, height, touch] of [
      [1280, 800, false],
      [390, 844, true],
      [844, 390, true],
      [820, 1180, true],
    ]) {
      const page = await browser.newPage({
        viewport: { width, height },
        isMobile: touch,
        hasTouch: touch,
        offline: true,
      });
      const errors = [];
      page.setDefaultTimeout(4000);
      page.on("pageerror", (err) => errors.push(String(err)));
      await page.route(/^https?:/, (route) => {
        errors.push("network");
        return route.abort();
      });
      await page.goto(pathToFileURL(pagePath).href);
      await page.evaluate(
        ({ html, room, preparation }) => {
          const frame = document.querySelector("iframe");
          window.messages = [];
          addEventListener("message", ({ source, data, origin }) => {
            if (source !== frame.contentWindow || origin !== "null") return;
            window.messages.push(data);
            if (data?.type === "ready" || data?.type === "prepare") {
              const waiting = data.type === "ready" && preparation;
              source.postMessage(
                {
                  type: "room",
                  room: waiting
                    ? { ...room, status: "waiting", game: undefined }
                    : room,
                  preparation: waiting,
                  host: true,
                  clock: { serverNow: Date.now() },
                  inputWindow: 8,
                  sound: false,
                },
                "*",
              );
            }
          });
          frame.srcdoc = html;
        },
        { html, room, preparation },
      );
      await page.waitForFunction(() =>
        window.messages.some((m) => m.type === "drawn"),
      );
      const board = page.frameLocator("iframe");
      const select = board.getByRole("button", { name: "赛道 8" });
      if (touch) await select.tap();
      else await select.click();
      await page.waitForFunction(
        () => window.messages.filter((m) => m.type === "drawn").length === 2,
      );
      assert.equal(await board.locator("progress").count(), 4);
      const right = board.getByRole("button", { name: "向右" });
      if (touch) await right.tap();
      else await right.press("ArrowRight");
      await page.waitForFunction(() =>
        window.messages.some((m) => m.type === "action"),
      );
      const messages = await page.evaluate(() => window.messages);
      const ready = messages.find((m) => m.type === "ready").module;
      assert.ok(
        ready.realtime &&
          ready.preparation &&
          ready.min === 4 &&
          ready.max === 4 &&
          ready.hasBoard &&
          ready.hasRules &&
          ready.bots &&
          ready.id === "realtime",
      );
      assert.deepEqual(
        messages.filter((m) => m.type === "prepare").map((m) => m.action),
        [{ arena: 7 }],
      );
      assert.deepEqual(
        messages.filter((m) => m.type === "action").map((m) => m.action),
        [firstAction],
      );
      assert.deepEqual(
        messages.filter((m) => m.type === "error"),
        [],
      );
      assert.deepEqual(errors, []);
      results.push([width, height, touch]);
      await page.close();
    }
    console.log(JSON.stringify(results));
  } finally {
    await browser.close();
  }
}
