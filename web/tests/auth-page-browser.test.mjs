import assert from "node:assert/strict";
import test from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

test(
  "on-demand login dialog and registration work on desktop and phone",
  {
    skip:
      process.env.AUTH_PAGE_BROWSER !== "1" ||
      process.env.GITHUB_ACTIONS === "true",
    timeout: 180000,
  },
  async () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const output = path.join(root, ".local/_common/joyverse/verification/auth");
    const temporary = path.join(output, "browser-temporary");
    const environment = {
      ...process.env,
      TMPDIR: path.join(temporary, "tmp"),
      AGENT_BROWSER_PROFILE: path.join(temporary, "profile"),
      AGENT_BROWSER_SOCKET_DIR: path.join(root, ".local/_common/login/s"),
      AGENT_BROWSER_NO_VERSION_CHECK: "1",
      AGENT_BROWSER_SCREENSHOT_DIR: output,
    };
    for (const directory of [
      output,
      temporary,
      environment.TMPDIR,
      environment.AGENT_BROWSER_PROFILE,
      environment.AGENT_BROWSER_SOCKET_DIR,
    ])
      await mkdir(directory, { recursive: true });
    const require = createRequire(new URL("../package.json", import.meta.url));
    const execute = promisify(execFile);
    const session = (
      await execute(
        "agent-browser",
        ["session", "id", "--scope", "worktree", "--prefix", "au"],
        { cwd: root, env: environment },
      )
    ).stdout.trim();
    const browser = async (...args) => {
      const response = await execute(
        "agent-browser",
        ["--session", session, ...args, "--json"],
        { cwd: root, env: environment, timeout: 30000, maxBuffer: 4 << 20 },
      );
      const value = JSON.parse(response.stdout);
      assert.equal(value.success, true, response.stdout);
      return value.data;
    };
    const evaluate = async (expression) =>
      (await browser("eval", expression)).result;
    const fixture = path.join(temporary, "fixture.tsx");
    await writeFile(
      fixture,
      `import {createRoot} from "react-dom/client";import {Auth} from "/src/ui/auth";import "/src/style.css";import "/src/ui/platform.css";const q=new URLSearchParams(location.search);createRoot(document.getElementById("root")!).render(<Auth onClose={()=>{document.getElementById("submission")!.textContent="closed"}} busy={q.has("busy")} error={q.has("error")?"密码错误":""} invited={q.has("invited")} submit={(body,register)=>{document.getElementById("submission")!.textContent=JSON.stringify({body,register})}}/>);`,
    );
    const html =
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>登录页验收</title><style>body{margin:0}</style><div id="root"></div><output id="submission" hidden></output><script type="module" src="/@fs/' +
      fixture +
      '"></script></html>';
    const server = await require("vite").createServer({
      configFile: false,
      root: path.join(root, "web"),
      cacheDir: path.join(temporary, "vite"),
      publicDir: false,
      esbuild: { jsx: "automatic" },
      optimizeDeps: {
        noDiscovery: true,
        include: [
          "react",
          "react-dom",
          "react-dom/client",
          "react/jsx-runtime",
          "react/jsx-dev-runtime",
          "lucide-react",
        ],
      },
      resolve: {
        dedupe: ["react", "react-dom", "lucide-react", "three", "fflate"],
      },
      server: { host: "127.0.0.1", port: 0, hmr: false, fs: { allow: [root] } },
      plugins: [
        {
          name: "auth-verification",
          configureServer(vite) {
            vite.middlewares.use((req, res, next) => {
              if (req.url !== "/" && !req.url.startsWith("/?")) return next();
              res.setHeader("Content-Type", "text/html; charset=utf-8");
              res.end(html);
            });
          },
        },
      ],
    });
    const report = { passed: false, layouts: [] };
    try {
      await server.listen();
      const origin = "http://127.0.0.1:" + server.httpServer.address().port;
      const open = async (query) => {
        await browser("open", origin + "/?" + query);
        await browser("wait", ".jv-auth");
      };
      const submission = () =>
        evaluate('document.getElementById("submission").textContent');
      await open("invited");
      await browser("wait", "--text", "登录后将自动进入邀请的房间");
      await browser("snapshot", "-i");
      await browser("fill", "input[name=name]", "layout-player");
      await browser("fill", "input[name=password]", "local-test-password");
      await browser("click", ".login-submit");
      assert.deepEqual(JSON.parse(await submission()), {
        body: { name: "layout-player", password: "local-test-password" },
        register: false,
      });
      await browser("press", "Escape");
      assert.equal(await submission(), "closed");
      await open("");
      await browser("click", "[data-register]");
      for (const [width, height] of [
        [1440, 900],
        [1024, 768],
        [768, 1024],
        [390, 900],
        [320, 740],
        [844, 390],
      ]) {
        await browser("set", "viewport", String(width), String(height));
        await browser("wait", "input[name=invite]");
        const layout = await evaluate(
          `(()=>{const form=document.querySelector('.jv-auth');const box=form.getBoundingClientRect();return {width:innerWidth,screen:document.documentElement.scrollWidth,inner:form.scrollWidth,client:form.clientWidth,top:Math.round(box.top),bottom:Math.round(box.bottom),inputs:[...form.querySelectorAll("input")].map(input=>({size:parseInt(getComputedStyle(input).fontSize,10),height:Math.round(input.getBoundingClientRect().height)})),legacy:!!document.querySelector(".login-hero,.login-page")}})()`,
        );
        report.layouts.push(layout);
        assert.ok(
          layout.screen <= width &&
            layout.inner <= layout.client &&
            layout.top >= 0 &&
            layout.bottom <= height &&
            !layout.legacy,
          JSON.stringify(layout),
        );
        assert.ok(
          layout.inputs.length === 4 &&
            layout.inputs.every(
              (input) => input.height >= 44 && input.size >= 16,
            ),
        );
        await browser("scrollintoview", ".login-submit");
        assert.ok(
          await evaluate(
            '(()=>{const b=document.querySelector(".login-submit").getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight})()',
          ),
        );
        await browser(
          "screenshot",
          path.join(output, "register-" + width + ".png"),
        );
      }
      for (const [name, value] of Object.entries({
        name: "layout-player",
        password: "local-test-password",
        passwordConfirm: "incorrect",
        invite: "local-invite",
      }))
        await browser("fill", "input[name=" + name + "]", value);
      await browser("click", ".login-submit");
      await browser("wait", "--text", "两次输入的密码不一致");
      assert.equal(await submission(), "");
      await browser(
        "fill",
        "input[name=passwordConfirm]",
        "local-test-password",
      );
      await browser("click", ".login-submit");
      assert.deepEqual(JSON.parse(await submission()), {
        body: {
          name: "layout-player",
          password: "local-test-password",
          invite: "local-invite",
        },
        register: true,
      });
      await open("busy");
      assert.equal(
        await evaluate('document.querySelector(".login-submit").disabled'),
        true,
      );
      await open("error");
      assert.equal(
        await evaluate('document.querySelector("[role=alert]").innerText'),
        "密码错误",
      );
      report.passed = true;
    } catch (error) {
      report.error = String(error);
      throw error;
    } finally {
      await writeFile(
        path.join(output, "browser-result.json"),
        JSON.stringify(report, null, 2) + "\n",
      );
      await browser("close").catch(() => {});
      await server.close();
      await rm(temporary, { recursive: true, force: true });
    }
  },
);
