import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
} from "node:crypto";
import { readFile, mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export async function stageVersion({
  area,
  channel,
  platform,
  version,
  privateKey,
  source,
  packageKey,
  application,
}) {
  if (
    !["stable", "preview", "local"].includes(channel) ||
    !["macos-aarch64", "windows-x86_64"].includes(platform) ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    privateKey.asymmetricKeyType !== "ed25519"
  )
    throw Error("更新配置无效");
  const bytes = await readFile(source);
  if (!bytes.length || bytes.length > 536870912) throw Error("更新包大小无效");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const manifest = { channel, platform, version, bytes: bytes.length, sha256 };
  if (packageKey) {
    if (
      packageKey.asymmetricKeyType !== "ed25519" ||
      createPublicKey(packageKey).equals(createPublicKey(privateKey))
    )
      throw Error("应用签名密钥无效");
    manifest.package_signature = sign(null, bytes, packageKey).toString(
      "base64",
    );
    manifest.application_signature = sign(
      null,
      await readFile(application),
      packageKey,
    ).toString("base64");
  }
  const payload = Buffer.from(JSON.stringify(manifest));
  const ticket = {
    payload: payload.toString("base64"),
    signature: sign(null, payload, privateKey).toString("base64"),
  };
  const dir = join(area, channel, platform);
  const suffix = platform === "macos-aarch64" ? "zip" : "exe";
  await mkdir(dir, { recursive: true });
  const name = sha256 + "." + suffix;
  const dest = join(dir, name);
  try {
    await writeFile(dest, bytes, { flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST" || !(await readFile(dest)).equals(bytes)) throw e;
  }
  await writeFile(join(dir, "candidate.json"), JSON.stringify(ticket));
  await rename(join(dir, "candidate.json"), join(dir, "latest.json"));
  return { name, sha256, version, bytes: bytes.length };
}

if (process.argv.includes("--stable")) {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const work = join(root, ".local/_common/desktop-client");
  const platform = process.argv.includes("--windows")
    ? "windows-x86_64"
    : "macos-aarch64";
  const version = process.env.JOYVERSE_VERSION;
  const privateKey = createPrivateKey(
    await readFile(process.env.JOYVERSE_UPDATE_PRIVATE_KEY),
  );
  const publicKey = createPublicKey(privateKey)
    .export({ type: "spki", format: "der" })
    .subarray(-32)
    .toString("hex");
  if (publicKey !== process.env.JOYVERSE_PUBLIC_KEY)
    throw Error("签名密钥与客户端公钥不匹配");
  const source = join(
    work,
    "build/stable",
    platform,
    version,
    platform === "macos-aarch64" ? "Joyverse.zip" : "Joyverse/Joyverse.exe",
  );
  console.log(
    await stageVersion({
      area: join(work, "build/updates/desktop"),
      platform,
      channel: "stable",
      version,
      privateKey,
      source,
    }),
  );
}
