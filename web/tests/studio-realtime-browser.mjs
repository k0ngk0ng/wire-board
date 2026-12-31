import assert from "node:assert/strict";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const { chromium } = await import(
  pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT)
);
const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (file) => readFile(resolve(root, file), "utf8");
const moduleSource = `
import React from "react"
function Preparation(p) {
  window.setup=p
  return <main style={{height:348}}><button onClick={()=>p.prepare({type:"pick",arena:4})}>选场</button></main>
}
function Board(p) {
  window.board=p
  React.useLayoutEffect(()=>{
    window.releaseReady=p.onReady
    const key=({code})=>void p.act({type:"input",code})
    window.addEventListener("keydown",key)
    return ()=>window.removeEventListener("keydown",key)
  },[])
  return <main><button onClick={()=>{void p.act({type:"down"});void p.act({type:"up"})}}>按键</button><p>{p.data.frame}</p></main>
}
export default {id:"realtime",name:"测试",minPlayers:2,maxPlayers:4,supportsBots:true,realtime:true,asyncBoard:true,Board,Preparation,Rules:Board}
`;
async function compile(contents) {
  const result = await build({
    stdin: { contents, loader: "tsx", resolveDir: root },
    write: false,
    outfile: "bundle.js",
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "es2022",
    jsx: "automatic",
    legalComments: "none",
    nodePaths: [resolve(root, "web/node_modules")],
    define: {
      "import.meta.env": JSON.stringify({
        PROD: true,
        BASE_URL: "/",
        VITE_CDN_ORIGIN: "",
      }),
      "process.env.NODE_ENV": '"production"',
    },
    plugins: [
      {
        name: "room-fixture",
        setup(b) {
          b.onResolve({ filter: /\?worker&url$/ }, ({ path }) => ({
            path,
            namespace: "worker",
          }));
          b.onLoad({ filter: /.*/, namespace: "worker" }, () => ({
            contents: 'export default "/worker.js"',
          }));

          b.onResolve(
            { filter: /games\/SOURCE_ID\/web\/(module|catalog)$/ },
            ({ path }) => ({ path, namespace: "author" }),
          );
          b.onLoad({ filter: /.*/, namespace: "author" }, ({ path }) => ({
            contents: path.endsWith("module")
              ? moduleSource
              : 'export default { id:"realtime" }',
            loader: "tsx",
            resolveDir: root,
          }));
          b.onLoad({ filter: /game-api\/registry\.ts$/ }, async ({ path }) => ({
            contents:
              (await readFile(path, "utf8")).replaceAll(
                "import.meta.glob",
                "stubGlob",
              ) + "\nfunction stubGlob(){return {}}",
            loader: "ts",
          }));
        },
      },
    ],
  });
  return result.outputFiles.find((f) => f.path.endsWith(".js")).text;
}
const child = await compile(await read("sdk/studio/build/frame.tsx"));
const payload = JSON.stringify({ assets: {}, board: child });
const frameHash = createHash("sha256").update(payload).digest("hex");
const host = await compile(`
import {createRoot} from 'react-dom/client'
import { NavigationController } from "./web/src/controllers/NavigationController"
import { GameOverlayRoot } from "./web/src/ui/game-overlay-root"
import {gameModule,registerPublications} from './web/src/game-api/registry'
const digest="a".repeat(64),frameHash="${frameHash}",frameSize=${Buffer.byteLength(payload)}
const kind="ugc_arena",root=createRoot(document.querySelector('main'))
const meta={id:"arena",source:"realtime",title:"测试",players:[2,3,4],options:{arena:2}}
registerPublications([{kind,digest,frameHash,frameSize,realtime:true,preparation:true,meta},{kind:"ugc_other",digest,meta:{...meta,id:"other"}}])
const publication=gameModule(kind)
window.publication=[publication.realtime,publication.streamInputOnly,!!publication.Preparation,!!gameModule("ugc_other").realtime]
window.sent=[]
window.ready=0
const game={data:{view:{frame:71},digest,frameHash,frameSize},finished:false,actors:[0]}
window.props={busy:false,host:true,room:{id:"private",kind,name:"hidden",seats:[{id:"secret",name:"私密"},{id:"other",name:"好友",bot:true}],host:"secret",capacity:4,status:"waiting",you:0,options:{arena:2},version:5},options:{arena:2},prepare:a=>sent.push(["prepare",a]),act:async a=>{sent.push(["act",a]);await new Promise(done=>setTimeout(done,100))},sound:true,inputWindow:3,controllerBindings:{keyboard:{a:"KeyK"},device:"private-id"},clock:{serverNow:20},onReady:()=>window.ready++}
window.attachController=()=>{
 const div=document.createElement("div")
 document.body.append(div)
 const mounted=createRoot(div)
 mounted.render(<GameOverlayRoot.Provider value={document.querySelector("main")}><NavigationController gameId={kind} userId="secret" enabled onProfileChange={profile=>{if(profile)window.render({controllerBindings:profile})}}/></GameOverlayRoot.Provider>)
}
window.render=(changes={},room={})=>{
 const p=window.props
 Object.assign(p,changes)
 p.room={...p.room,...room}
 if(p.room.status==="playing")p.room.game=game
 const Surface=p.room.status==="waiting"?publication.Preparation:publication.Board
 root.render(<Surface {...p}/>)
}
`);
const shell = `<!doctype html><meta charset="utf-8"><div id="board" style="min-height:100vh"></div><script type="application/json" id="files"></script><script>
addEventListener('message',e=>{
 if(e.source!==parent||e.data.type!=="project")return
 document.querySelector('#files').textContent=JSON.stringify(e.data.content.assets)
 const script=document.createElement('script')
 script.textContent=e.data.content.board
 document.body.append(script)
})
parent.postMessage({type:"receive-project"},"*")
</script>`;
const errors = [],
  unexpected = [],
  checks = [];
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.JOYVERSE_CHROME,
  args: [
    "--disable-dev-shm-usage",
    "--autoplay-policy=no-user-gesture-required",
  ],
});
try {
  for (const [width, height, touch] of [
    [1280, 760, false],
    [320, 620, true],
    [844, 390, true],
    [568, 320, true],
    [820, 1080, true],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: touch,
      isMobile: touch,
    });
    page.setDefaultTimeout(4000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "127.0.0.1") {
        const p = url.pathname;
        if (p === "/")
          return route.fulfill({
            contentType: "text/html",
            body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><main></main>',
          });
        if (
          p === "/api/controllers" &&
          url.searchParams.get("game") === "ugc_arena"
        ) {
          const key = "game:ugc_arena";
          const pad = {
            deadzone: 0.25,
            bindings: { a: [{ type: "button", index: 5 }] },
          };
          return route.fulfill({
            json: {
              models: [{ id: key, gameId: "ugc_arena", layout: "classic-2" }],
              profiles: {
                [key]: {
                  revision: 4,
                  keyboard: { a: "KeyV" },
                  keyboardAlt: { a: ["KeyN"] },
                  turboHz: 12,
                  gamepadDevice: "standard:Connected",
                  gamepads: {
                    "standard:Connected": pad,
                    "raw:Disconnected": pad,
                    "standard:Unselected": pad,
                  },
                },
              },
            },
          });
        }
        if (p.startsWith("/api/studio/shell/"))
          return route.fulfill({ contentType: "text/html", body: shell });
        if (p.startsWith("/studio-games/"))
          return route.fulfill({
            contentType: "application/json",
            body: payload,
          });
      }
      unexpected.push(url.pathname);
      return route.abort();
    });
    await page.goto("http://127.0.0.1/");
    await page.addScriptTag({ content: host });
    assert.deepEqual(await page.evaluate(() => window.publication), [
      true,
      true,
      true,
      false,
    ]);
    await page.evaluate(() => window.render());
    let child = page.frameLocator("iframe");
    const press = touch ? "tap" : "click";
    const prep = child.getByText("选场");
    await prep.waitFor();
    assert.equal(await page.locator("iframe[data-game-focus]").count(), 0);
    const prepState = await prep.evaluate(() => [
      setup.host,
      setup.room.host,
      setup.room.seats[0].id,
      setup.room.seats[1].bot,
      setup.options.arena,
      JSON.stringify(setup.room).includes("私密"),
    ]);
    assert.deepEqual(prepState, [true, "1", "1", true, 2, false]);
    assert.equal(await page.getAttribute("iframe", "sandbox"), "allow-scripts");
    await page.evaluate(() =>
      window.render({
        prepare: async () => {
          window.rejected = true;
          return false;
        },
      }),
    );
    await prep[press]();
    await page.waitForFunction(() => window.rejected);
    await page.evaluate(() =>
      window.render({
        prepare: async (a) => {
          sent.push(["prepare", a]);
          return true;
        },
      }),
    );
    await prep[press]();
    await page.waitForFunction(() => sent.length === 1);
    assert.deepEqual(await page.evaluate(() => sent), [
      ["prepare", { type: "pick", arena: 4 }],
    ]);
    await prep.evaluate(() =>
      parent.postMessage(
        { type: "action", version: 5, action: { type: "wrong-phase" } },
        "*",
      ),
    );
    await page.evaluate(() =>
      window.render({ host: false }, { you: 1, version: 6 }),
    );
    await page.waitForFunction(
      () => document.querySelector("iframe").clientHeight >= 340,
    );
    await page.evaluate(() =>
      window.render(
        { busy: true, host: true },
        { status: "playing", you: 0, version: 7 },
      ),
    );
    const button = child.getByText("按键");
    await button.waitFor();
    assert.equal(await page.evaluate(() => ready), 0);
    await button.evaluate(() => releaseReady());
    await page.waitForFunction(() => ready === 1);
    await page.evaluate(() => window.render({ busy: false }, { version: 8 }));
    const hostFrame = page.frames()[1];
    await hostFrame.waitForFunction(
      () => !board.busy && board.room.version === 8,
    );
    assert.deepEqual(
      await hostFrame.evaluate(() => [
        board.controllerBindings.keyboard.a,
        board.controllerBindings.device ?? null,
        board.inputWindow,
        board.room.game.data.frame,
      ]),
      ["KeyK", null, 3, 71],
    );
    if (!touch) {
      await page.evaluate(() => {
        window.pads = ["Connected", "Unselected"].map((id, index) => ({
          index,
          id,
          mapping: "standard",
          connected: true,
          buttons: [],
          axes: [],
        }));
        Object.defineProperty(navigator, "getGamepads", {
          value: () => window.pads,
        });
        window.attachController();
      });
      await hostFrame.waitForFunction(
        () => board.controllerBindings?.keyboard.a === "KeyV",
      );
      assert.deepEqual(
        await hostFrame.evaluate(() =>
          JSON.parse(JSON.stringify(board.controllerBindings)),
        ),
        {
          keyboard: { a: "KeyV" },
          keyboardAlt: { a: ["KeyN"] },
          turboHz: 12,
          gamepadDevice: "standard:Connected",
          gamepads: {
            "standard:Connected": {
              deadzone: 0.25,
              bindings: { a: [{ type: "button", index: 5 }] },
            },
          },
        },
      );
      await page.evaluate(() => {
        window.pads = [];
        dispatchEvent(new Event("gamepaddisconnected"));
      });
      await hostFrame.waitForFunction(
        () => board.controllerBindings?.gamepadDevice === "none",
      );
      assert.equal(
        await hostFrame.evaluate(() =>
          JSON.stringify(board.controllerBindings).includes("Connected"),
        ),
        false,
      );
      await page.evaluate(() => {
        window.pads = [
          {
            id: "Connected",
            index: 1,
            mapping: "standard",
            connected: true,
            buttons: [],
            axes: [],
          },
        ];
        dispatchEvent(new Event("gamepadconnected"));
      });
      await hostFrame.waitForFunction(
        () =>
          board.controllerBindings?.gamepads?.["standard:Connected"]?.bindings
            .a[0].index === 5,
      );
      await page.evaluate(() => {
        for (const [userId, model, revision, a] of [
          ["secret", "game:ugc_arena", 5, "KeyP"],
          ["secret", "game:ugc_arena", 4, "KeyQ"],
          ["stranger", "game:ugc_arena", 6, "KeyR"],
          ["secret", "game:another", 7, "KeyS"],
        ]) {
          dispatchEvent(
            new CustomEvent("controller-settings-changed", {
              detail: {
                userId,
                model,
                profile: {
                  revision,
                  keyboard: { a },
                  gamepadDevice: "none",
                  turboHz: 6,
                },
              },
            }),
          );
        }
      });
      await hostFrame.waitForFunction(
        () =>
          board.controllerBindings?.keyboard.a === "KeyP" &&
          board.controllerBindings.turboHz === 6,
      );
      await page.evaluate(() => {
        const slot = document.querySelector("main");
        slot.tabIndex = -1;
        slot.focus();
        slot.querySelector("[data-game-focus]")?.focus({ preventScroll: true });
      });
      assert.equal(
        await page.evaluate(() => document.activeElement?.tagName),
        "IFRAME",
      );
      await page.keyboard.press("j");
      await page.waitForFunction(() => sent.length === 2);
      assert.deepEqual(await page.evaluate(() => sent[1]), [
        "act",
        { type: "input", code: "KeyJ" },
      ]);
    }
    await button[press]();
    await page.waitForFunction(() => sent.at(-1)[1].type === "up");
    assert.deepEqual(
      await page.evaluate(() => sent.slice(-2).map((e) => e[1].type)),
      ["down", "up"],
    );
    const before = await page.evaluate(() => sent.length);
    await hostFrame.evaluate(() => {
      for (const [type, version, action] of [
        ["prepare", 8, {}],
        ["action", 2, {}],
        ["action", 8, { text: "a".repeat(17000) }],
        ["action", 8, []],
      ])
        parent.postMessage({ type, version, action }, "*");
    });
    await page.evaluate(() => {
      window.postMessage(
        { type: "action", version: 8, action: { type: "forged" } },
        "*",
      );
      render({ inputWindow: 0 }, { version: 9 });
    });
    await hostFrame.waitForFunction(() => board.inputWindow === 0);
    await button[press]();
    await page.evaluate(() =>
      render({ inputWindow: 3 }, { version: 10, spectating: true }),
    );
    await hostFrame.waitForFunction(() => board.room.spectating);
    await button[press]();
    await page.evaluate(() => render({}, { version: 11, spectating: false }));
    await hostFrame.waitForFunction(() => board.room.version === 11);
    assert.equal(await page.evaluate(() => sent.length), before);
    assert.equal(await page.evaluate(() => ready), 1);
    const effects = await hostFrame.evaluate(async () => {
      const wav = new Uint8Array(844),
        data = new DataView(wav.buffer);
      wav.set([
        82, 73, 70, 70, 68, 3, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32, 16, 0,
        0, 0, 1, 0, 1, 0, 64, 31, 0, 0, 64, 31, 0, 0, 1, 0, 8, 0, 100, 97, 116,
        97, 32, 3, 0, 0,
      ]);
      wav.fill(128, 44);
      const clip = [
        "data:audio/wav",
        "base64," + btoa(String.fromCharCode(...wav)),
      ].join(";");
      window.effect = (id, src = clip) =>
        board.audio.transient("hit", [src], { playbackID: id });
      return [
        await effect("one"),
        await effect("one"),
        await effect("bad", clip.slice(0, 80)),
        await effect("badurl", "https://example.invalid/clip"),
      ];
    });
    assert.deepEqual(effects, [true, false, false, false]);
    await page.evaluate(() => render({ sound: false }, { version: 12 }));
    await hostFrame.waitForFunction(() => !board.sound);
    assert.equal(await hostFrame.evaluate(() => effect("muted")), false);
    await page.evaluate(() => render({ sound: true }, { version: 13 }));
    await hostFrame.waitForFunction(() => board.sound);
    assert.equal(await hostFrame.evaluate(() => effect("muted")), false);
    const fit = (await read("web/src/game-api/host.css")).replaceAll(
      /^@import.*$/gm,
      "",
    );
    await page.addStyleTag({ content: fit });
    const geometry = await page.evaluate(() => {
      const slot = document.querySelector("main");
      const child = slot.querySelector("iframe");
      slot.className = "game-viewport-fit";
      slot.dataset.fitActive = "true";
      const measure = (size) => {
        slot.style.setProperty("--game-viewport-height", size);
        return [slot.clientHeight, child.clientHeight];
      };
      const tight = measure("74px");
      const tall = measure("660px");
      slot.dataset.fitFullscreen = "true";
      slot.parentElement.style.height = "218px";
      const full = measure("100%");
      return { tight, tall, full };
    });
    assert.equal(geometry.tight[0], geometry.tight[1]);
    assert.ok(
      geometry.tight[0] >= Math.min(224, Math.floor((height * 7) / 10)),
    );
    if (touch && width === 320) assert.ok(geometry.tight[1] >= 440);
    assert.deepEqual(geometry.tall, [660, 660]);
    assert.deepEqual(geometry.full, [218, 218]);
    assert.equal(await page.evaluate(() => ready), 1);
    checks.push({ width, height, touch, actions: before, geometry });
    await page.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(unexpected, []);
  console.log(
    JSON.stringify({
      passed: true,
      scope: "Studio sandbox frame with synthetic host and game",
      checks,
      errors,
      unexpected,
    }),
  );
} finally {
  await browser.close();
}
