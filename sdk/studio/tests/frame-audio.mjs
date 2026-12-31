import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "../../../web/node_modules/esbuild/lib/main.js";

const { chromium, webkit } = await import(
  pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT)
);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const program = await build({
  stdin: {
    contents: await readFile(
      new URL("../build/frame.tsx", import.meta.url),
      "utf8",
    ),
    loader: "tsx",
    resolveDir: root,
  },
  nodePaths: [root + "web/node_modules"],
  write: false,
  outfile: "fixture.js",
  jsx: "automatic",
  bundle: true,
  format: "iife",
  minify: true,
  target: "es2022",
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" },
  plugins: [
    {
      name: "audio-room",
      setup(api) {
        api.onResolve(
          { filter: /games\/SOURCE_ID\/web\/(catalog|module)$/ },
          ({ path }) => ({ path, namespace: "game" }),
        );
        api.onLoad({ filter: /.*/, namespace: "game" }, () => ({
          contents:
            'export default {id:"probe",Board(p){window.board=p;return <button type="button" onClick={()=>{window.started=p.audio.music(["/probe/studio/full.wav"],{playbackID:"first",volume:0.25,startOffset:1})}}>开始</button>}}',
          resolveDir: root,
          loader: "tsx",
        }));
      },
    },
  ],
});
const script = program.outputFiles.find((f) => f.path.endsWith(".js")).text;
const hash = createHash("sha256").update(script).digest("base64");
function wave(samples, broken = false) {
  const body = Buffer.alloc(44 + 2 * samples);
  body.write("RIFF", 0);
  body.writeUInt32LE(body.length - (broken ? 4 : 8), 4);
  body.write("WAVEfmt ", 8);
  body.writeUInt32LE(16, 16);
  body.writeUInt16LE(1, 20);
  body.writeUInt16LE(1, 22);
  body.writeUInt32LE(44100, 24);
  body.writeUInt32LE(88200, 28);
  body.writeUInt16LE(2, 32);
  body.writeUInt16LE(16, 34);
  body.write("data", 36);
  body.writeUInt32LE(samples * 2, 40);
  return "data:audio/wav;base64," + body.toString("base64");
}
const files = {
  "/probe/studio/full.wav": wave(44100 * 28),
  "/probe/studio/short.wav": wave(44100),
  "/probe/studio/bad.wav": wave(44100, true),
  "/probe/studio/external.wav": "https://example.invalid/sample.wav",
};
if (process.argv[2]) {
  const clip = await readFile(process.argv[2]);
  assert.equal(clip.toString("ascii", 0, 4), "fLaC");
  files["/probe/studio/long.flac"] =
    "data:audio/flac;base64," + clip.toString("base64");
  if (process.argv[3]) {
    const effect = await readFile(process.argv[3]);
    assert.equal(effect.toString("ascii", 0, 4), "fLaC");
    files["/probe/studio/effect.flac"] =
      "data:audio/flac;base64," + effect.toString("base64");
  }
  const bad = Buffer.from(clip);
  bad.fill(0, 18, 26);
  files["/probe/studio/bad.flac"] =
    "data:audio/flac;base64," + bad.toString("base64");
}
const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none';media-src data: blob:;script-src 'sha256-${hash}';connect-src 'none'"><div id="board"></div><script id="files" type="application/json">${JSON.stringify(files)}</script><script>${script}</script>`;
const engine = process.env.BROWSER_ENGINE === "webkit" ? webkit : chromium;
const browser = await engine.launch({
  headless: true,
  executablePath: engine === chromium ? process.env.JOYVERSE_CHROME : undefined,
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const stray = [],
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(/^https?:/, (route) => {
    if (route.request().url() === "http://127.0.0.1/")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><iframe sandbox="allow-scripts"></iframe>',
      });
    stray.push(route.request().url().slice(0, 80));
    return route.abort();
  });
  await page.goto("http://127.0.0.1/");
  await page.evaluate((html) => {
    const node = document.querySelector("iframe");
    window.sync = (version, sound = true, paused = false) =>
      node.contentWindow.postMessage(
        {
          type: "room",
          room: { version, status: "playing", game: { paused } },
          sound,
          clock: { paused },
        },
        "*",
      );
    addEventListener("message", (e) => {
      if (e.source === node.contentWindow && e.data?.type === "ready")
        window.sync(1);
    });
    node.srcdoc = html;
  }, html);
  await page.frameLocator("iframe").getByRole("button").waitFor();
  const child = page.frames()[1];
  const status = await child.evaluate(async () => {
    window.channel = board.audio;
    window.lane = () =>
      document.querySelector('audio[data-platform-track="cue"]');
    window.music = () => document.querySelector("audio[data-platform-music]");
    window.full = "/probe/studio/full.wav";
    window.short = "/probe/studio/short.wav";
    return [
      await channel.prepare([full]),
      await channel.prepare(["/probe/studio/bad.wav"]),
      await channel.prepare(["/probe/studio/external.wav"]),
      await channel.music(["https://example.invalid/missing.wav"]),
      await channel.track("cue", ["../full.wav"]),
      await channel.track("cue", [short], { rate: 8 }),
      await channel.music([short], { volume: NaN }),
      await channel.music([short], { startOffset: -1 }),
    ];
  });
  assert.deepEqual(status, [
    true,
    false,
    false,
    false,
    false,
    false,
    false,
    false,
  ]);
  await page.frameLocator("iframe").getByRole("button").click();
  assert.equal(await child.evaluate(() => started), true);
  await child.waitForFunction(
    () => music() && !music().paused && music().currentTime > 1,
  );
  const same = await child.evaluate(async () => {
    window.bg = music();
    const pos = bg.currentTime;
    const replay = await channel.music([full], {
      playbackID: "first",
      volume: 0.5,
    });
    return [
      replay,
      bg === music(),
      bg.currentTime >= pos,
      bg.volume,
      bg.loop,
      bg.src.startsWith("blob:") || bg.src.startsWith("data:audio/"),
    ];
  });
  assert.deepEqual(same, [true, true, true, 0.5, true, true]);
  const tracks = await child.evaluate(async () => {
    const one = await channel.track("cue", [full], {
      playbackID: "one",
      startOffset: 2,
      rate: 1.25,
    });
    const clip = lane();
    const again = await channel.track("cue", [full], {
      playbackID: "one",
      rate: 1.25,
    });
    channel.muteTrack("cue", true);
    const wasMuted = clip.muted;
    channel.pauseTrack("cue");
    const stopped = clip.paused;
    const seek = channel.seekTrack("cue", 4);
    const resume = await channel.resumeTrack("cue");
    channel.muteTrack("cue", false);
    return [
      one,
      again,
      clip === lane(),
      wasMuted,
      stopped,
      seek,
      resume,
      !clip.paused,
      !clip.muted,
      clip.playbackRate,
      clip.currentTime >= 4,
      !bg.paused,
    ];
  });
  assert.deepEqual(tracks, [
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    1.25,
    true,
    true,
  ]);
  const sync = async (version, sound, paused) => {
    await page.evaluate((args) => sync(...args), [version, sound, paused]);
    await child.waitForFunction((n) => board.room.version === n, version);
  };
  await child.waitForFunction(
    () =>
      bg.currentTime > 1.15 &&
      lane().currentTime > 4.15 &&
      !bg.seeking &&
      !lane().seeking,
  );
  await sync(2, true, true);
  await child.waitForFunction(() => bg.paused && lane().paused);
  await child.waitForFunction(() => {
    const state = JSON.stringify([bg.currentTime, lane().currentTime]);
    if (state !== window.pausedState) {
      window.pausedState = state;
      window.steady = 0;
    }
    return ++window.steady >= 14;
  });
  const pausedAt = await child.evaluate(() => [
    bg.currentTime,
    lane().currentTime,
    bg.paused,
    lane().paused,
  ]);
  assert.deepEqual(pausedAt.slice(-2), [true, true]);
  await child.evaluate(
    () => new Promise((resolve) => setTimeout(resolve, 100)),
  );
  assert.deepEqual(
    await child.evaluate(() => [bg.currentTime, lane().currentTime]),
    pausedAt.slice(0, 2),
  );
  await sync(3, true, false);
  await child.waitForFunction(
    ([first, next]) => bg.currentTime > first && lane().currentTime > next,
    pausedAt,
  );
  assert.deepEqual(
    await child.evaluate(async () => {
      const swap = await channel.track("cue", [full], { playbackID: "two" });
      const stale = await channel.track("cue", [full], { playbackID: "one" });
      channel.stopTrack("cue");
      const stopped = await channel.track("cue", [full], { playbackID: "two" });
      const request = channel.track("cue", [full], { playbackID: "pending" });
      channel.stopTrack("cue");
      return [swap, stale, stopped, await request];
    }),
    [true, false, false, false],
  );
  await sync(4, false, false);
  assert.deepEqual(
    await child.evaluate(async () => [
      bg.paused,
      await channel.track("cue", [short], { playbackID: "muted" }),
      await channel.music([short], { loop: false, playbackID: "mute-song" }),
    ]),
    [true, false, false],
  );
  await sync(5, true, false);
  assert.deepEqual(
    await child.evaluate(async () => [
      bg.paused,
      await channel.track("cue", [short], { playbackID: "muted" }),
      await channel.music([short], { loop: false, playbackID: "mute-song" }),
    ]),
    [true, false, false],
  );
  assert.equal(
    await child.evaluate(() =>
      channel.music([short], {
        loop: false,
        playbackID: "end",
        startOffset: 0.85,
      }),
    ),
    true,
  );
  await child.waitForFunction(() => music().paused);
  assert.equal(
    await child.evaluate(() =>
      channel.music([short], { loop: false, playbackID: "end" }),
    ),
    false,
  );
  assert.equal(
    await child.evaluate(() =>
      channel.music([short], {
        playbackID: "new",
        startOffset: 2.3,
        loopStartSeconds: 0.2,
      }),
    ),
    true,
  );
  await child.waitForFunction(
    () => music().currentTime > 0.6 && !music().paused,
  );
  await child.evaluate(() => channel.stopMusic());
  await child.waitForFunction(() => music().paused);
  if (process.argv[2]) {
    assert.deepEqual(
      await child.evaluate(async () => {
        const src = "/probe/studio/long.flac";
        return [
          await channel.music(["/probe/studio/bad.flac"], {
            playbackID: "broken",
          }),
          await channel.prepare([src]),
          await channel.music([src], {
            volume: 0,
            playbackID: "lossless",
            startOffset: 0.3,
          }),
        ];
      }),
      [false, true, true],
    );
    await child.waitForFunction(
      () =>
        music().currentTime > 0.4 && !music().paused && music().duration > 1,
    );
    if (process.argv[3]) {
      const effects = await child.evaluate(async () => {
        const source = "/probe/studio/effect.flac";
        const opts = { playbackID: "short-flac", volume: 0 };
        return [
          await channel.prepare([source]),
          await channel.transient("impact", [source], opts),
          await channel.transient("impact", [source], opts),
        ];
      });
      assert.deepEqual(effects, [true, true, false]);
    }
    console.log(
      JSON.stringify({
        source: "flac",
        transient: !!process.argv[3],
        duration: await child.evaluate(() => music().duration),
      }),
    );
  }
  await child.evaluate(() => dispatchEvent(new Event("pagehide")));
  assert.equal(await child.locator("audio[src]").count(), 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(stray, []);
  console.log(
    JSON.stringify({
      passed: true,
      browser: browser.version(),
      fixture: "silent signed PCM16, 44.1kHz, 28s and 1s",
      pausedAt,
      stray,
      errors,
    }),
  );
} finally {
  await browser.close();
}
