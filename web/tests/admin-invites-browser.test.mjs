import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

test(
  "generated invitations register real accounts and remain manageable on three devices",
  {
    skip: !process.env.INVITE_API_URL,
    timeout: 240000,
  },
  async () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const output = path.join(
      root,
      ".local/starcraft/validation/invites/browser",
    );
    const temporary = path.join(output, "temporary");
    const environment = {
      ...process.env,
      TMPDIR: path.join(temporary, "tmp"),
      XDG_CACHE_HOME: path.join(temporary, "cache"),
      XDG_CONFIG_HOME: path.join(temporary, "config"),
      XDG_DATA_HOME: path.join(temporary, "data"),
      AGENT_BROWSER_NO_VERSION_CHECK: "1",
      AGENT_BROWSER_SOCKET_DIR:
        process.env.STARCRAFT_BROWSER_SOCKET_DIR ??
        path.join(root, ".local/starcraft"),
    };
    for (const directory of [
      output,
      temporary,
      environment.TMPDIR,
      environment.XDG_CACHE_HOME,
      environment.XDG_CONFIG_HOME,
      environment.XDG_DATA_HOME,
      environment.AGENT_BROWSER_SOCKET_DIR,
    ])
      await mkdir(directory, { recursive: true });
    const execute = (args, input) =>
      new Promise((resolve, reject) => {
        const process = spawn("agent-browser", args, {
          cwd: root,
          env: environment,
          stdio: ["pipe", "pipe", "pipe"],
        });
        let stdout = "",
          stderr = "";
        const timer = setTimeout(() => {
          process.kill();
          reject(Error("browser command timed out"));
        }, 35000);
        process.stdout.on("data", (value) => {
          stdout += value;
        });
        process.stderr.on("data", (value) => {
          stderr += value;
        });
        process.once("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
        process.once("exit", (code) => {
          clearTimeout(timer);
          if (code) reject(Error(stdout + stderr));
          else resolve(stdout);
        });
        process.stdin.end(input);
      });
    const session = (
      await execute(["session", "id", "--scope", "worktree", "--prefix", "inv"])
    ).trim();
    const profile = path.join(temporary, "profile");
    const browser = async (...args) => {
      const result = JSON.parse(
        await execute([
          "--session",
          session,
          "--profile",
          profile,
          ...args,
          "--json",
        ]),
      );
      assert.equal(result.success, true);
      return result.data;
    };
    const evaluate = async (source) => {
      const result = JSON.parse(
        await execute(
          [
            "--session",
            session,
            "--profile",
            profile,
            "eval",
            "--stdin",
            "--json",
          ],
          source,
        ),
      );
      assert.equal(result.success, true);
      return result.data.result;
    };
    const wait = (source) => browser("wait", "--fn", source);
    const require = createRequire(new URL("../package.json", import.meta.url));
    const vite = await require("vite").createServer({
      configFile: false,
      root: path.join(root, "web"),
      cacheDir: path.join(temporary, "vite"),
      publicDir: false,
      plugins: [
        require("@vitejs/plugin-react").default({
          exclude: /\/temporary\/vite\//,
        }),
        {
          name: "invite-harness",
          configureServer(server) {
            server.middlewares.use(
              "/invite-test",
              async (requestMessage, response) => {
                response.setHeader("Content-Type", "text/html");
                response.end(
                  await server.transformIndexHtml(
                    "/invite-test",
                    '<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/tests/fixtures/admin-invites.tsx"></script></html>',
                  ),
                );
              },
            );
          },
        },
      ],
      resolve: {
        alias: Object.fromEntries(
          ["react", "react-dom", "lucide-react", "fflate", "three"].map(
            (name) => [name, path.join(root, "web/node_modules", name)],
          ),
        ),
        dedupe: ["react", "react-dom", "lucide-react"],
      },
      optimizeDeps: { entries: ["tests/fixtures/admin-invites.tsx"] },
      server: {
        host: "127.0.0.1",
        port: 0,
        proxy: {
          "/api": { target: process.env.INVITE_API_URL, changeOrigin: false },
        },
        fs: { allow: [root] },
      },
    });
    await vite.listen();
    const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
    const report = {
      passed: false,
      checks: [],
      viewports: [],
      sourceSHA256: {},
    };
    const check = (name, condition) => {
      assert(condition, name);
      report.checks.push(name);
    };
    let socket;
    try {
      await browser("open", origin + "/invite-test");
      await browser("wait", "input[name=name]");
      const cdp = await browser("get", "cdp-url");
      socket = new WebSocket(cdp.cdpUrl);
      await new Promise((resolve, reject) => {
        socket.addEventListener("open", resolve, { once: true });
        socket.addEventListener("error", reject, { once: true });
      });
      let serial = 0;
      const pending = new Map();
      socket.addEventListener("message", (event) => {
        const message = JSON.parse(event.data),
          request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id);
        if (message.error) request.reject(Error(message.error.message));
        else request.resolve(message.result);
      });
      const send = (method, params, sessionId) =>
        new Promise((resolve, reject) => {
          const id = ++serial;
          pending.set(id, { resolve, reject });
          socket.send(
            JSON.stringify({
              id,
              method,
              params,
              ...(sessionId ? { sessionId } : {}),
            }),
          );
        });
      const targets = await send("Target.getTargets", {});
      const page = targets.targetInfos.find(
        (target) => target.type === "page" && target.url.startsWith(origin),
      );
      const attached = (
        await send("Target.attachToTarget", {
          targetId: page.targetId,
          flatten: true,
        })
      ).sessionId;
      await send("Browser.grantPermissions", {
        origin,
        permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
      });
      const tap = async (selector) => {
        const point = await evaluate(
          `(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        await send(
          "Input.dispatchTouchEvent",
          { type: "touchStart", touchPoints: [{ ...point, id: 1 }] },
          attached,
        );
        await send(
          "Input.dispatchTouchEvent",
          { type: "touchEnd", touchPoints: [] },
          attached,
        );
      };
      const login = async () => {
        await browser("fill", "input[name=name]", "InviteRoot");
        await browser(
          "fill",
          "input[name=password]",
          "invite-root-password-123",
        );
        await browser("click", ".login-submit");
        await browser("wait", ".admin-tabs");
      };
      await login();
      check(
        "new invite management tab",
        (await browser("snapshot", "-i")).snapshot.includes("邀请码管理"),
      );
      await browser(
        "find",
        "role",
        "button",
        "click",
        "--name",
        "邀请码管理",
        "--exact",
      );
      await browser("wait", "[data-invite-id]");
      check(
        "default code imported",
        await evaluate(
          'document.querySelector(".admin-invites").textContent.includes("test-invite")',
        ),
      );
      check(
        "no hand-entered invite field",
        await evaluate('!document.querySelector(".admin-invites input")'),
      );
      await evaluate(
        '(()=>{const original=window.fetch;window.inviteGenerateCount=0;window.fetch=async (...args)=>{const response=await original(...args);if(args[0]==="/api/admin/invites"&&args[1]?.method==="POST"){window.inviteGenerateCount++;if(window.inviteGenerateCount===1)await new Promise(resolve=>setTimeout(resolve,1500));}return response;}})()',
      );
      const textContrast = async (selector) =>
        evaluate(
          `(()=>{const element=document.querySelector(${JSON.stringify(selector)}),color=getComputedStyle(element).color;let background=element;while(background.parentElement&&getComputedStyle(background).backgroundColor==="rgba(0, 0, 0, 0)")background=background.parentElement;const light=value=>{const rgb=value.match(/[0-9.]+/g).slice(0,3).map(Number).map(channel=>channel/255).map(channel=>channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4);return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;},a=light(color),b=light(getComputedStyle(background).backgroundColor);return Math.round((Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)*1000)})()`,
        );
      const codes = [];
      for (const [device, width, height, touch] of [
        ["desktop", 1440, 1000, false],
        ["phone", 320, 800, true],
        ["pad", 768, 1024, true],
      ]) {
        await browser("set", "viewport", String(width), String(height));
        await send(
          "Emulation.setTouchEmulationEnabled",
          { enabled: touch, maxTouchPoints: touch ? 5 : 1 },
          attached,
        );
        const before = await evaluate(
          'document.querySelectorAll("[data-invite-id]").length',
        );
        if (touch) await tap("[data-invite-generate]");
        else {
          await browser("focus", "[data-invite-generate]");
          await browser("press", "Enter");
        }
        if (!touch) {
          check(
            "pending generation disables submission",
            await evaluate(
              'document.querySelector("[data-invite-generate]").disabled',
            ),
          );
          await browser("press", "Enter");
        }
        await wait(
          `document.querySelectorAll("[data-invite-id]").length===${before + 1}`,
        );
        if (!touch)
          check(
            "one generation request despite repeated Enter",
            await evaluate("window.inviteGenerateCount===1"),
          );
        const generated = await evaluate(
          '(()=>{const e=[...document.querySelectorAll("[data-invite-id]")].find(e=>!e.hasAttribute("data-invite-default"));return {id:e.dataset.inviteId,code:e.querySelector("code").textContent}})()',
        );
        check(
          device + " generated unique code",
          /^[a-f0-9]{32}$/.test(generated.code) &&
            !codes.includes(generated.code),
        );
        codes.push(generated.code);
        const selector = `[data-invite-id="${generated.id}"]`;
        await browser("click", selector + " [data-invite-copy]");
        await wait(
          'document.querySelector(".admin-invites").textContent.includes("已复制")',
        );
        check(
          device + " actual clipboard",
          (await evaluate("navigator.clipboard.readText()")) === generated.code,
        );
        if (touch) await tap(selector + " [data-invite-toggle]");
        else await browser("click", selector + " [data-invite-toggle]");
        await wait(
          `document.querySelector(${JSON.stringify(selector)}).textContent.includes("已停用")`,
        );
        if (touch) await tap(selector + " [data-invite-toggle]");
        else await browser("click", selector + " [data-invite-toggle]");
        await wait(
          `document.querySelector(${JSON.stringify(selector)}).textContent.includes("使用中")`,
        );
        check(device + " disable and enable", true);
        const geometry = await evaluate(
          '({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,buttons:[...document.querySelectorAll(".admin-invites button")].map(e=>{const r=e.getBoundingClientRect();return {width:Math.round(r.width),height:Math.round(r.height)}})})',
        );
        check(
          device + " no horizontal overflow",
          geometry.scrollWidth <= width,
        );
        if (touch)
          check(
            device + " touch targets",
            geometry.buttons.every(
              (button) => button.width >= 44 && button.height >= 44,
            ),
          );
        check(
          device + " readable invite code",
          (await textContrast(".admin-invite-card code")) >= 4500,
        );
        await browser("screenshot", path.join(output, device + ".png"));
        report.viewports.push({ device, width, height, touch, geometry });
      }
      const countBeforeFailure = await evaluate(
        'document.querySelectorAll("[data-invite-id]").length',
      );
      await evaluate(
        'fetch("/api/invite-fixture",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({fail:true})}).then(response=>{if(!response.ok)throw Error("failure setup failed")})',
      );
      await browser("click", "[data-invite-generate]");
      await browser("wait", ".admin-invites [role=alert]");
      check(
        "failed transaction is visible without phantom code",
        await evaluate(
          `document.querySelectorAll("[data-invite-id]").length===${countBeforeFailure}&&!document.querySelector("[data-invite-generate]").disabled`,
        ),
      );
      await evaluate(
        'fetch("/api/invite-fixture",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({fail:false})}).then(response=>{if(!response.ok)throw Error("failure cleanup failed")})',
      );
      await browser("click", "[data-invite-generate]");
      await wait(
        `document.querySelectorAll("[data-invite-id]").length===${countBeforeFailure + 1}`,
      );
      check("generation retry succeeds", true);
      await browser("click", "[data-invite-logout]");
      await browser("wait", "input[name=name]");
      await browser("click", "[data-register]");
      await browser("fill", "input[name=name]", "BrowserInvitePlayer");
      await browser(
        "fill",
        "input[name=password]",
        "invite-player-password-123",
      );
      await browser(
        "fill",
        "input[name=passwordConfirm]",
        "invite-player-password-123",
      );
      await browser("fill", "input[name=invite]", codes[0]);
      await browser("click", ".login-submit");
      await browser("wait", "[data-invite-player]");
      check(
        "real registration with generated code",
        await evaluate(
          'document.querySelector("[data-invite-player]").textContent==="BrowserInvitePlayer"',
        ),
      );
      await browser("click", "[data-invite-logout]");
      await browser("wait", "input[name=name]");
      await login();
      await browser("fill", ".admin-search input", "BrowserInvitePlayer");
      await wait(
        'document.querySelector(".admin-user-list").textContent.includes("BrowserInvitePlayer")',
      );
      check(
        "registered user source visible",
        await evaluate(
          'document.querySelector(".admin-user-list").textContent.includes(' +
            JSON.stringify(codes[0]) +
            ")",
        ),
      );
      for (const [device, width, height] of [
        ["desktop", 1440, 1000],
        ["phone", 320, 800],
        ["pad", 768, 1024],
      ]) {
        await browser("set", "viewport", String(width), String(height));
        check(
          device + " readable registration source",
          (await textContrast(".admin-user-invite code")) >= 4500,
        );
        check(
          device + " user source without overflow",
          await evaluate("document.documentElement.scrollWidth<=innerWidth"),
        );
        await browser(
          "screenshot",
          path.join(output, "registered-source-" + device + ".png"),
        );
      }
      await browser("fill", ".admin-search input", "InviteRoot");
      check(
        "historical source remains unknown",
        await evaluate(
          'document.querySelector(".admin-user-list").textContent.includes("历史未记录")',
        ),
      );
      check("no browser errors", !(await browser("errors")).errors.length);
      report.passed = true;
    } catch (error) {
      report.error = error.message;
      try {
        report.browserErrors = await browser("errors");
        report.failureSnapshot = await browser("snapshot", "-i");
        await browser("screenshot", path.join(output, "failure.png"));
      } catch {}
      throw error;
    } finally {
      socket?.close();
      try {
        await browser("close");
      } catch {}
      await vite.close();
      await rm(temporary, { recursive: true, force: true });
      for (const name of [
        "internal/server/admin_invites.go",
        "internal/server/server.go",
        "internal/server/admin.go",
        "web/src/admin.tsx",
        "web/src/admin.css",
        "web/src/admin/invite-codes.tsx",
        "web/src/admin/invite-codes.css",
        "internal/server/admin_invites_browser_test.go",
        "web/tests/fixtures/admin-invites.tsx",
        "web/tests/admin-invites-browser.test.mjs",
      ]) {
        report.sourceSHA256[name] = createHash("sha256")
          .update(await readFile(path.join(root, name)))
          .digest("hex");
      }
      await writeFile(
        path.join(output, "result.json"),
        JSON.stringify(report, null, 2) + "\n",
      );
    }
  },
);
