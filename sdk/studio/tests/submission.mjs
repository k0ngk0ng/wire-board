import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";

const [bin, destination, base] = process.argv.slice(2);
const {
  STUDIO_TEST_ORIGIN: origin,
  STUDIO_INVITE: invite,
  STUDIO_REVIEW_PASSWORD: admin,
} = process.env;
for (const url of [base, origin])
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(admin && invite);
const out = resolve(destination),
  password = randomBytes(14).toString("hex");
const name = "Creator" + password.slice(0, 6);
await mkdir(out, { recursive: true });
const temp = await mkdtemp(join(out, "送审 验收 "));
const checks = [];
function expect(test, truth) {
  assert.ok(truth, test);
  checks.push(test);
}
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
let catalogCalls = 0;
let mode = "",
  redirects = 0,
  uploads = 0,
  submitted = 0;
const proxy = createServer(async (req, res) => {
  try {
    const path = req.url;
    if (path === "/api/studio/templates") catalogCalls++;
    if (path === "/redirect") {
      redirects++;
      res.writeHead(500);
      return res.end();
    }
    if (mode === "redirect") {
      res.writeHead(307, { location: origin + "/redirect" });
      return res.end();
    }
    if (mode === "oversize") {
      return res.end("x".repeat(9 << 20));
    }
    if (mode === "expired") {
      res.writeHead(401);
      return res.end(JSON.stringify({ error: "过期" }));
    }
    if (mode === "offline" && path === "/api/studio/templates")
      return res.end(JSON.stringify({ online: false }));
    const parts = [];
    for await (const part of req) parts.push(part);
    const body = Buffer.concat(parts);
    const verify = path === "/api/studio/check",
      submit = path.startsWith("/api/studio/submit/");
    if (verify || submit) uploads++;
    if (submit) submitted++;
    if (mode === "busy" && verify) {
      res.writeHead(429);
      return res.end(JSON.stringify({ error: "稍后再试" }));
    }
    const reply = await fetch(base + path, {
      method: req.method,
      headers: {
        cookie: req.headers.cookie || "",
        "content-type": req.headers["content-type"] || "",
      },
      body: body.length ? body : undefined,
    });
    const raw = Buffer.from(await reply.arrayBuffer());
    if (submit && mode === "lost") {
      res.destroy();
      return;
    }
    const cookie = reply.headers.get("set-cookie");
    if (cookie) res.setHeader("set-cookie", cookie);
    res.statusCode = reply.status;
    if (verify && mode === "wrong")
      return res.end(
        JSON.stringify({ ...JSON.parse(raw), digest: "0".repeat(64) }),
      );
    res.end(raw);
  } catch {
    res.writeHead(502);
    res.end();
  }
});
proxy.listen(Number(new URL(origin).port), "127.0.0.1");
await once(proxy, "listening");
async function api(path, body, cookie = "", code = 200) {
  const response = await fetch(base + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers: { cookie, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  assert.equal(response.status, code, path);
  return response;
}
const child = spawn(resolve(bin), [], {
  cwd: temp,
  env: { ...process.env, STUDIO_CHECK_DIR: temp },
  stdio: ["pipe", "pipe", "inherit"],
});
const lines = createInterface({ input: child.stdout });
let dir = temp;
async function call(op, data = {}, fail = false) {
  const line = once(lines, "line");
  child.stdin.write(JSON.stringify({ op, dir, ...data }) + "\n");
  const [raw] = await line;
  assert.ok(
    !raw.includes(password) &&
      !raw.includes(admin) &&
      !raw.includes("wb_session"),
  );
  const r = JSON.parse(raw);
  assert.equal(r.ok, !fail, op + " " + (r.error || "unexpected success"));
  return r;
}
try {
  const author = (await api("register", { name, password, invite })).headers
    .get("set-cookie")
    .split(";")[0];
  const inspector = (
    await api("login", { name: "Inspector", password: admin })
  ).headers
    .get("set-cookie")
    .split(";")[0];
  const project = await call("create", {
    source: "turnbased",
    welcome: { title: "云端棋局", brief: "检查轮流取子与结算。" },
  });
  dir = project.root;
  const cover = resolve(bin, "..", "templates", "gomoku.png");
  await call("image", {
    archive: cover,
    intent: "cover",
    license: "MITNC-1.0",
  });
  const file = join(dir, "studio.json"),
    original = await readFile(file, "utf8");
  const local = await call("review");
  expect(
    "no silent upload or sign in",
    !local.user && !local.canSubmit && uploads === 0 && catalogCalls === 0,
  );
  mode = "redirect";
  await call("login", { name, password }, true);
  expect("no credentials redirected", redirects === 0);
  mode = "oversize";
  expect(
    "anonymous review stays local even when the service is unavailable",
    !(await call("review")).canSubmit && catalogCalls === 0,
  );
  mode = "";
  await call("login", { name, password });
  mode = "oversize";
  await call("review", {}, true);
  mode = "";
  const first = await call("review");
  expect(
    "project and account confirmed",
    first.relationship === "new" &&
      first.user === name &&
      first.canSubmit &&
      first.version === project.version &&
      first.id === project.id,
  );
  const proof = { base: first.digest };
  await call("verifyOnline", proof, true);
  await call("submit", proof, true);
  await call("check");
  const archive = join(temp, "独立 备份.zip");
  await call("export", { archive });
  const raw = await readFile(archive);
  expect(
    "review and backup identify same original bytes",
    hash(raw) === proof.base,
  );
  mode = "offline";
  expect("offline submission disabled", !(await call("review")).canSubmit);
  await call("verifyOnline", proof, true);
  mode = "";
  await writeFile(file, original + "\n");
  await call("verifyOnline", proof, true);
  expect("offline, changed, unchecked and bypass never upload", uploads === 0);
  await writeFile(file, original);
  await call("check");
  mode = "busy";
  await call("verifyOnline", proof, true);
  mode = "wrong";
  await call("verifyOnline", proof, true);
  await call("submit", proof, true);
  mode = "";
  await call("verifyOnline", proof);
  await writeFile(file, original + "\n");
  await call("submit", proof, true);
  expect("edited during verification cannot reach the queue", submitted === 0);
  await writeFile(file, original);
  await call("check");
  await call("verifyOnline", proof);
  await call("logout");
  await call("login", { name, password });
  await call("submit", proof, true);
  await call("verifyOnline", proof);
  mode = "lost";
  await call("submit", proof, true);
  mode = "";
  const queued = await call("review");
  expect(
    "lost receipt recovers one pending version",
    queued.status === "pending" && !queued.canSubmit && submitted === 1,
  );
  const beforeProgress = uploads;
  const waiting = await call("progress", { dir: "", id: project.id });
  expect(
    "direct progress without a folder",
    waiting.waiting &&
      waiting.status === "pending" &&
      waiting.digest === proof.base &&
      waiting.history.includes("等待审核") &&
      uploads === beforeProgress,
  );
  const blocked = await call("open", {}, true);
  expect(
    "pending game stays read only",
    blocked.waiting && blocked.id === project.id,
  );
  for (const op of [
    "startCheck",
    "play",
    "prompt",
    "check",
    "save",
    "configure",
    "add",
    "image",
  ])
    expect("blocks " + op, (await call(op, {}, true)).waiting);
  const other = await call("create", { dir: temp, source: "blank" });
  expect(
    "another project works while pending",
    !!other.root && !(await call("open", { dir: other.root })).waiting,
  );
  expect(
    "changed version stays locked",
    await (async () => {
      await writeFile(
        file,
        JSON.stringify({ ...JSON.parse(original), version: "1.8.0" }),
      );
      const r = await call("open", {}, true);
      await writeFile(file, original);
      return r.waiting;
    })(),
  );
  const loginCount = uploads;
  await call("logout");
  expect(
    "logout hides progress",
    !(await call("progress", { dir: "" })).history,
  );
  expect(
    "local submission lock survives logout",
    (await call("open", {}, true)).waiting,
  );
  await call("login", { name: "Inspector", password: admin });
  expect(
    "reviewer status view filters other authors",
    !(await call("progress", { dir: "" })).history.includes(project.title),
  );
  expect(
    "unrelated login cannot release project",
    (await call("open", {}, true)).waiting,
  );
  await call("logout");
  await call("login", { name, password });
  expect(
    "recover previous submission without checking",
    (await call("progress", { dir: "" })).count === 1 && uploads === loginCount,
  );
  const source = Buffer.from(
    await (
      await api("studio/source/" + proof.base, null, inspector)
    ).arrayBuffer(),
  );
  expect("reviewer receives exact ZIP", source.equals(raw));
  const review = "studio/review/" + proof.base;
  await api(review, { digest: proof.base, approve: true }, author, 403);
  await api(
    review,
    { digest: proof.base, approve: false, reason: "请改进提示" },
    inspector,
  );
  const returned = await call("progress", { dir: "", id: project.id });
  expect(
    "rejection releases project",
    !returned.waiting &&
      returned.status === "rejected" &&
      returned.history.includes("请改进提示") &&
      (await call("open")).id === project.id,
  );
  const denied = await call("review");
  expect(
    "rejection with feedback",
    denied.status === "rejected" &&
      denied.history.includes("请改进提示") &&
      !denied.canSubmit,
  );
  await writeFile(file, original + "\n");
  expect(
    "sealed version cannot be replaced",
    !(await call("review")).canSubmit,
  );
  const next = { ...JSON.parse(original), version: "1.0.1" };
  await writeFile(file, JSON.stringify(next));
  const updated = await call("review");
  expect(
    "new version unlocked",
    updated.canSubmit && updated.version === "1.0.1",
  );
  const revision = { base: updated.digest };
  await call("check");
  const checked = await call("verifyOnline", revision);
  expect("verified independently", checked.status === "checked");
  const pending = await call("submit", revision);
  expect(
    "pending is not published",
    pending.status === "pending" && pending.digest === revision.base,
  );
  await api(
    "studio/review/" + revision.base,
    { digest: revision.base, approve: true },
    inspector,
  );
  const finished = await call("progress", { dir: "", id: project.id });
  expect(
    "approval releases project",
    !finished.waiting &&
      finished.status === "published" &&
      (await call("open")).id === project.id,
  );
  const live = await call("review");
  expect(
    "history and published version",
    live.status === "published" &&
      live.history.includes("请改进提示") &&
      live.history.includes("当前版本") &&
      !live.canSubmit,
  );
  const kind = "ugc_" + project.id;
  expect(
    "available without platform restart",
    (await (await api("store")).text()).includes(kind),
  );
  const content = await (await api("games/" + kind + "/content")).json();
  expect(
    "exact approved build available to players",
    content.build === revision.base,
  );
  mode = "expired";
  await call("review", {}, true);
  mode = "";
  expect("session expires", !(await call("review")).user);
  await call("login", { name: "Inspector", password: admin });
  expect(
    "reviewer sees only own history in desktop",
    !(await call("review")).history.includes("请改进提示"),
  );
  await call("logout");
  const report = {
    passed: true,
    os: process.platform,
    checks,
    submitted,
    sha256: proof.base,
    approved: revision.base,
    kind,
  };
  await writeFile(
    join(out, "submission.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report));
} finally {
  child.stdin.end();
  proxy.close();
  proxy.closeAllConnections();
  await rm(temp, { recursive: true, force: true });
}
