import { execFileSync } from "node:child_process";
import {
  cp,
  mkdir,
  readdir,
  copyFile,
  writeFile,
  readFile,
  realpath,
} from "node:fs/promises";
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
} from "node:crypto";
import { stageVersion } from "./updates.mjs";
import { makeIcon } from "./icon.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const work = path.join(root, ".local/_common/desktop-client");
const target = path.join(work, "cache/target");
const preview = process.argv.includes("--preview");
const local = process.argv.includes("--local");
if (preview && local) throw Error("只能选择一个构建渠道");
const stable = !preview && !local;
const project = process.argv.includes("--project");
if (project && local) throw Error("本地开发包使用单独的签名渠道");
const systemSigning = stable && !project;
const windows = process.argv.includes("--windows");
const platform = windows ? "windows-x86_64" : "macos-aarch64";
const version = process.env.JOYVERSE_VERSION || "0.1.0";
const channel = preview ? "preview" : local ? "local" : "stable";
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("版本号无效");
const output = path.join(work, "build", channel, platform, version);
const environment = {
  ...process.env,
  JOYVERSE_VERSION: version,
  CARGO_HOME: path.join(work, "cache/cargo"),
  CARGO_TARGET_DIR: target,
  TMPDIR: path.join(work, "tmp"),
  CLANG_MODULE_CACHE_PATH: path.join(work, "cache/modules"),
};
for (const dir of [
  output,
  target,
  environment.CARGO_HOME,
  environment.TMPDIR,
  environment.CLANG_MODULE_CACHE_PATH,
])
  await mkdir(dir, { recursive: true });
const exec = (name, args, extra = {}) =>
  execFileSync(name, args, {
    cwd: path.join(root, "desktop"),
    env: environment,
    stdio: "inherit",
    ...extra,
  });
const cross = windows && process.platform !== "win32";
let localKey;
if (local) {
  const business = JSON.parse(
    await readFile(path.join(root, ".local/business.json"), "utf8"),
  );
  environment.JOYVERSE_SITE ||= business.PUBLIC_ORIGIN;
  environment.JOYVERSE_FEED ||= business.CDN_ORIGIN;
  const location = path.join(work, "local-signing-key.pem");
  try {
    await writeFile(
      location,
      generateKeyPairSync("ed25519").privateKey.export({
        type: "pkcs8",
        format: "pem",
      }),
      { flag: "wx", mode: 0o600 },
    );
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  localKey = createPrivateKey(await readFile(location));
  environment.JOYVERSE_PUBLIC_KEY = createPublicKey(localKey)
    .export({ type: "spki", format: "der" })
    .subarray(-32)
    .toString("hex");
}
const compile = ["build", "--release", "--locked"];
if (project) compile.push("--features", "project");
if (preview) {
  compile.push("--features", "preview");
  for (const name of [
    "JOYVERSE_SITE",
    "JOYVERSE_FEED",
    "JOYVERSE_PUBLIC_KEY",
    "JOYVERSE_SIGNER",
  ])
    delete environment[name];
} else {
  if (local) compile.push("--features", "local");
  if (stable) {
    const variable = (name) =>
      process.env.GITHUB_ACTIONS === "true"
        ? process.env[name]
        : execFileSync(
            "gh",
            ["variable", "get", name, "--repo", "k0ngk0ng/wire-board"],
            { encoding: "utf8" },
          ).trim();
    environment.JOYVERSE_SITE = variable("PUBLIC_ORIGIN");
    environment.JOYVERSE_FEED = variable("CDN_ORIGIN");
    if (
      project &&
      (!/^[0-9a-f]{64}$/.test(environment.JOYVERSE_SIGNER) ||
        environment.JOYVERSE_SIGNER === environment.JOYVERSE_PUBLIC_KEY)
    )
      throw Error("需要独立的项目签名公钥");
  }
  if (systemSigning && (!environment.JOYVERSE_SIGNER || cross))
    throw Error("正式版本需要在目标系统配置发布签名");
  for (const name of ["JOYVERSE_SITE", "JOYVERSE_FEED", "JOYVERSE_PUBLIC_KEY"])
    if (!environment[name]) throw Error("缺少正式构建配置 " + name);
  for (const name of ["JOYVERSE_SITE", "JOYVERSE_FEED"]) {
    const url = new URL(environment[name]);
    if (url.protocol !== "https:" || url.href !== url.origin + "/")
      throw Error("正式来源无效");
  }
  if (stable) {
    const health = await fetch(new URL("/healthz", environment.JOYVERSE_SITE), {
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    await health.body?.cancel();
    if (health.status !== 200) throw Error("正式站点健康检查失败");
  }
  if (!/^[0-9a-f]{64}$/.test(environment.JOYVERSE_PUBLIC_KEY))
    throw Error("更新公钥格式无效");
}
if (cross) {
  const sysroot = await realpath(path.join(work, "tools/sysroot")).catch(
    () => undefined,
  );
  compile.push("--target", "x86_64-pc-windows-gnu");
  environment.CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER =
    "x86_64-w64-mingw32-gcc";
  environment.CC_x86_64_pc_windows_gnu = "x86_64-w64-mingw32-gcc";
  environment.AR_x86_64_pc_windows_gnu = "x86_64-w64-mingw32-ar";
  if (sysroot)
    environment.CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS =
      "--sysroot=" + sysroot;
}
const icon = await makeIcon(root, work, windows, exec, compile);
exec("cargo", compile);
const release = path.join(
  target,
  cross ? "x86_64-pc-windows-gnu" : "",
  "release",
);
const copyNotices = async (dir) => {
  await mkdir(dir, { recursive: true });
  await copyFile(path.join(root, "LICENSE"), path.join(dir, "LICENSE"));
  await copyFile(
    path.join(root, "docs/THIRD_PARTY.md"),
    path.join(dir, "THIRD_PARTY.md"),
  );
  const triple = windows
    ? cross
      ? "x86_64-pc-windows-gnu"
      : "x86_64-pc-windows-msvc"
    : "aarch64-apple-darwin";
  const metadata = JSON.parse(
    exec(
      "cargo",
      [
        "metadata",
        "--locked",
        "--format-version=1",
        "--filter-platform",
        triple,
        ...(stable ? [] : ["--features", channel]),
      ],
      { stdio: ["ignore", "pipe", "inherit"], maxBuffer: 16777216 },
    ),
  );
  const notices = [];
  for (const pkg of metadata.packages) {
    if (pkg.name === "joyverse") continue;
    const source = path.dirname(pkg.manifest_path);
    const names = (await readdir(source, { withFileTypes: true }))
      .filter(
        (entry) =>
          entry.isFile() &&
          /^(license|licence|copying|notice|copyright)([-.].*)?$/i.test(
            entry.name,
          ),
      )
      .map((entry) => entry.name)
      .sort();
    notices.push(
      pkg.name + " " + pkg.version,
      pkg.license || "See upstream license",
      pkg.repository || "https://crates.io/crates/" + pkg.name,
    );
    for (const name of names)
      notices.push(await readFile(path.join(source, name), "utf8"));
  }
  if (windows)
    notices.push(
      "Microsoft Edge WebView2 Loader",
      "https://www.nuget.org/packages/Microsoft.Web.WebView2",
    );
  await writeFile(
    path.join(dir, "DEPENDENCIES.txt"),
    notices.join("\n\n") + "\n",
  );
};
if (windows) {
  const dir = path.join(output, "Joyverse");
  await copyNotices(dir);
  const exe = path.join(dir, "Joyverse.exe");
  await copyFile(path.join(release, "joyverse.exe"), exe);
  if (cross) {
    const bin = path.join(release, "build");
    const loader = (await readdir(bin, { recursive: true })).find(
      (p) =>
        p.includes("webview2-com-sys") &&
        p.endsWith("/out/x64/WebView2Loader.dll"),
    );
    if (!loader) throw Error("缺少 WebView2Loader.dll");
    await cp(path.join(bin, loader), path.join(dir, "WebView2Loader.dll"));
  }
  if (systemSigning) {
    if (!process.env.JOYVERSE_TIMESTAMP_URL) throw Error("缺少时间戳服务");
    exec("signtool", [
      "sign",
      "/fd",
      "sha256",
      "/sha1",
      environment.JOYVERSE_SIGNER,
      "/tr",
      environment.JOYVERSE_TIMESTAMP_URL,
      "/td",
      "sha256",
      exe,
    ]);
    exec("signtool", ["verify", "/pa", exe]);
  }
  console.log(dir);
} else {
  const app = path.join(output, "Joyverse.app");
  const contents = path.join(app, "Contents");
  const bin = path.join(contents, "MacOS");
  await mkdir(bin, { recursive: true });
  await copyNotices(path.join(contents, "Resources"));
  await copyFile(icon, path.join(contents, "Resources", "Joyverse.icns"));
  await copyFile(path.join(release, "joyverse"), path.join(bin, "joyverse"));
  const host = preview
    ? "127.0.0.1"
    : new URL(environment.JOYVERSE_SITE).hostname;
  const bundle = preview
    ? "app.joyverse.desktoptest"
    : local
      ? "app.joyverse.local"
      : "app.joyverse.client";
  const settings = {
    CFBundleIdentifier: bundle,
    CFBundleDisplayName: preview ? "乐境测试" : local ? "乐境开发版" : "乐境",
    CFBundleName: preview ? "Joyverse Test" : "Joyverse",
    CFBundleExecutable: "joyverse",
    CFBundlePackageType: "APPL",
    CFBundleIconFile: "Joyverse.icns",
    CFBundleShortVersionString: version,
    CFBundleVersion: version,
    NSHighResolutionCapable: true,
    WKAppBoundDomains: [host],
    NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
  };
  await writeFile(path.join(contents, "Info.plist"), JSON.stringify(settings));
  exec("/usr/bin/plutil", [
    "-convert",
    "xml1",
    path.join(contents, "Info.plist"),
  ]);
  if (systemSigning && !environment.JOYVERSE_SIGN_IDENTITY)
    throw Error("缺少 Developer ID");
  exec("/usr/bin/codesign", [
    "--force",
    "--sign",
    systemSigning ? environment.JOYVERSE_SIGN_IDENTITY : "-",
    ...(systemSigning ? ["--options", "runtime", "--timestamp"] : []),
    app,
  ]);
  exec("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
  exec("/usr/bin/ditto", [
    "-c",
    "-k",
    "--norsrc",
    "--noextattr",
    "--noacl",
    "--keepParent",
    app,
    path.join(output, "Joyverse.zip"),
  ]);
  console.log(app);
}
if (local) {
  await stageVersion({
    area: path.join(work, "build/updates/desktop"),
    channel,
    platform,
    version,
    privateKey: localKey,
    source: path.join(
      output,
      windows ? "Joyverse/Joyverse.exe" : "Joyverse.zip",
    ),
  });
}
if (windows && process.platform === "darwin") {
  exec("/usr/bin/ditto", [
    "-c",
    "-k",
    "--norsrc",
    "--noextattr",
    "--noacl",
    "--keepParent",
    path.join(output, "Joyverse"),
    path.join(output, "Joyverse.zip"),
  ]);
}
