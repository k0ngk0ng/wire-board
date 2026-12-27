import { execFileSync } from "node:child_process";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
} from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const work = join(root, ".local/_common/desktop-client");
const output = join(work, "build/installer-candidates");
const tmp = join(work, "tmp");
const system = "macos-aarch64";
const load = async (file) => JSON.parse(await readFile(file));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
if (process.platform !== "darwin") throw Error("请在 Mac 上构建安装盘");
await mkdir(tmp, { recursive: true });
await mkdir(output, { recursive: true });
const player = await load(join(root, "web/src/releases/desktop.json"));
const studio = await load(join(root, "web/src/releases/studio-apps.json"));
const key = createPublicKey({
  key: Buffer.from(player.packageKey, "base64"),
  type: "spki",
  format: "der",
});
const applications = [
  [
    "player",
    player,
    "Joyverse.app",
    "乐境",
    "app.joyverse.client",
    join(work, "build/stable", system, player.version, "Joyverse.zip"),
  ],
  [
    "studio",
    studio,
    "Joyverse Studio.app",
    "乐境工作室",
    "app.joyverse.studio",
    join(
      root,
      ".local/_common/studio/native/output/stable",
      system,
      "Joyverse-Studio-" + studio.version + "-" + system + ".zip",
    ),
  ],
];
const brand = await readFile(join(root, "web/src/ui/brand.tsx"), "utf8");
const glyph = JSON.parse(brand.match(/const symbolPath\s*=\s*("[^"]+")/)[1]);
const word = JSON.parse(brand.match(/const wordPath\s*=\s*("[^"]+")/)[1]);
const background = (title, version, scale) =>
  [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 660 400" width="' +
      660 * scale +
      '" height="' +
      400 * scale +
      '">',
    '<defs><linearGradient id="paper" x2="0.8" y2="1"><stop stop-color="#F6FAFF"/><stop offset="1" stop-color="#E2F1F9"/></linearGradient><linearGradient id="ink"><stop stop-color="#047FBB"/><stop offset="1" stop-color="#00A0D0"/></linearGradient></defs>',
    '<rect width="660" height="400" fill="url(#paper)"/>',
    '<g fill="none" stroke="#CDE5F2" stroke-width="1"><circle cx="655" cy="396" r="92"/><circle cx="655" cy="396" r="117"/><circle cx="655" cy="396" r="142"/><circle cx="0" cy="24" r="95"/><circle cx="0" cy="24" r="117"/></g>',
    '<g transform="translate(256 23) scale(0.069)"><path fill="#009FCE" d="' +
      glyph +
      '"/><path fill="#16293C" d="' +
      word +
      '"/></g>',
    '<text x="330" y="99" text-anchor="middle" font-family="PingFang SC" font-weight="600" font-size="23" fill="#152637">安装' +
      title +
      "</text>",
    '<rect x="43" y="124" width="574" height="177" rx="27" fill="#FFFFFF" stroke="#D8E9F4"/>',
    '<path d="M 298 201 L 361 201 M 345 185 L 361 201 L 345 217" stroke="url(#ink)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
    '<circle fill="#A3DBEB" cx="280" cy="201" r="3"/><circle fill="#D1ECF4" cx="268" cy="201" r="3"/>',
    '<text x="330" y="340" text-anchor="middle" font-family="PingFang SC" font-size="17" fill="#24425B">将左侧应用拖入右侧的「应用程序」文件夹</text>',
    '<text x="330" y="370" text-anchor="middle" font-family="Helvetica Neue" font-size="12" fill="#4C6378">macOS  ·  Apple silicon  ·  ' +
      version +
      "</text></svg>",
  ].join("");
const stage = await mkdtemp(join(tmp, "installer-"));
const run = (name, args) =>
  execFileSync(name, args, {
    encoding: "utf8",
    env: { ...process.env, TMPDIR: stage + "/" },
    maxBuffer: 8 << 20,
  }).trim();
try {
  const result = { packageKey: player.packageKey, apps: {} };
  for (const [
    kind,
    entry,
    bundle,
    title,
    identifier,
    archive,
  ] of applications) {
    const meta = entry.platforms[system];
    const version = entry.version;
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("安装版本号无效");
    const bytes = await readFile(archive);
    if (
      meta.bytes !== bytes.length ||
      sha(bytes) !== meta.sha256 ||
      !verify(null, bytes, key, Buffer.from(meta.signature, "base64"))
    )
      throw Error("原包验签失败");
    const dir = join(stage, kind);
    await mkdir(dir, { recursive: true });
    const zip = join(dir, "source.zip");
    await writeFile(zip, bytes, { flag: "wx" });
    const contents = join(dir, "original");
    run("/usr/bin/ditto", ["-x", "-k", zip, contents]);
    const app = join(contents, bundle);
    const plist = (field) =>
      run("/usr/bin/plutil", [
        "-extract",
        field,
        "raw",
        join(app, "Contents/Info.plist"),
      ]);
    if (
      (await readdir(contents)).join() !== bundle ||
      plist("CFBundleIdentifier") !== identifier ||
      plist("CFBundleShortVersionString") !== version
    )
      throw Error("应用身份或内容不一致");
    run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
    for (const resolution of [1, 2]) {
      const base = join(dir, resolution === 1 ? "layout" : "layout@2x");
      await writeFile(base + ".svg", background(title, version, resolution));
      run("/usr/bin/sips", [
        "-s",
        "format",
        "png",
        base + ".svg",
        "--out",
        base + ".png",
      ]);
    }
    const spec = {
      title: bundle.slice(0, -4),
      icon: join(app, "Contents/Resources/Joyverse.icns"),
      background: join(dir, "layout.png"),
      format: "UDZO",
      filesystem: "HFS+",
      "icon-size": 100,
      "text-size": 13,
      window: {
        position: { x: 180, y: 150 },
        size: { width: 660, height: 400 },
      },
      contents: [
        { type: "file", path: app, x: 156, y: 201 },
        {
          type: "link",
          path: "/Applications",
          name: "Applications",
          x: 504,
          y: 201,
        },
      ],
    };
    const settings = join(dir, "layout.json");
    await writeFile(settings, JSON.stringify(spec));
    const file =
      spec.title.replaceAll(" ", "-") + "-" + version + "-" + system + ".dmg";
    const disk = join(stage, file);
    run("python3", ["-B", "-m", "dmgbuild", "-s", settings, spec.title, disk]);
    run("/usr/bin/hdiutil", ["verify", disk]);
    const image = await readFile(disk);
    result.apps[kind] = {
      file,
      version,
      platform: system,
      source: meta.sha256,
      bytes: image.length,
      sha256: sha(image),
    };
    console.log(kind, version, image.length);
  }
  const signingKey = createPrivateKey(
    await readFile(
      join(root, ".local/_common/desktop-release/application.pem"),
    ),
  );
  if (!createPublicKey(signingKey).equals(key))
    throw Error("签名身份与官网不匹配");
  for (const record of Object.values(result.apps)) {
    const bytes = await readFile(join(stage, record.file));
    if (sha(bytes) !== record.sha256) throw Error("安装盘内容已变化");
    record.signature = sign(null, bytes, signingKey).toString("base64");
  }
  for (const record of Object.values(result.apps))
    await rename(join(stage, record.file), join(output, record.file));
  await writeFile(
    join(stage, "installers.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  await rename(join(stage, "installers.json"), join(output, "installers.json"));
} finally {
  await rm(stage, { force: true, recursive: true });
}
