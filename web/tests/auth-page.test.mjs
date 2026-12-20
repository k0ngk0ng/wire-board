import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { mkdir, readFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(new URL("../package.json", import.meta.url));

test("the initial view uses the launcher and offers an optional sign in", async () => {
  const main = await readFile(path.join(root, "web/src/main.tsx"), "utf8");
  const auth = await readFile(path.join(root, "web/src/ui/auth.tsx"), "utf8");
  assert.match(main, /<Launcher/);
  assert.match(auth, /<Modal/);
  assert.doesNotMatch(auth, /login-hero|login-page|hero.webp/);
});

test("login preserves invitation, credentials, errors, pending state and release entry", async () => {
  const temporary = path.join(
    root,
    ".local/_common/login/verification/ssr-cache",
  );
  await mkdir(temporary, { recursive: true });
  const server = await require("vite").createServer({
    configFile: false,
    define: {
      "import.meta.env.VITE_CDN_ORIGIN": JSON.stringify(
        "https://assets.example.test",
      ),
    },
    root: path.join(root, "web"),
    cacheDir: temporary,
    publicDir: false,
    esbuild: { jsx: "automatic" },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, fs: { allow: [root] } },
  });
  try {
    const { Auth } = await server.ssrLoadModule("/src/ui/auth.tsx");
    const { createElement } = require("react");
    const { renderToStaticMarkup } = require("react-dom/server");
    const render = (props) =>
      renderToStaticMarkup(
        createElement(Auth, {
          busy: false,
          error: "",
          invited: false,
          submit: () => {},
          ...props,
        }),
      );
    const markup = render({});
    assert.match(markup, /role="dialog"/);
    assert.doesNotMatch(markup, /<main|<img/);
    assert.match(markup, /name="name"/);
    assert.match(markup, /name="password"/);
    assert.match(markup, /autoComplete="current-password"/i);
    assert.match(markup, /href="\/releases"/);
    assert.doesNotMatch(markup, /https:\/\/.*(?:fonts|feishu)/);
    assert.match(render({ invited: true }), /登录后将自动进入邀请的房间/);
    assert.match(render({ error: "密码错误" }), /role="alert"[^>]*>密码错误/);
    assert.match(render({ busy: true }), /disabled=""/);
    assert.match(render({ busy: true }), /请稍候/);
  } finally {
    await server.close();
    await rm(temporary, { recursive: true, force: true });
  }
});
