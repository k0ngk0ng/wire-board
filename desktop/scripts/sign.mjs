import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
} from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stageVersion } from "./updates.mjs";

const version = process.env.JOYVERSE_VERSION;
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) throw Error("未指定有效的桌面版本");
const root = fileURLToPath(new URL("../../", import.meta.url));
const work = join(root, ".local/_common/desktop-client/build");
const area = join(work, "updates/desktop");
const keys = join(root, ".local/_common/desktop-release");
const privateKey = createPrivateKey(await readFile(join(keys, "manifest.pem")));
const packageKey = createPrivateKey(
  await readFile(join(keys, "application.pem")),
);
const publicKey = (key) =>
  createPublicKey(key)
    .export({ type: "spki", format: "der" })
    .toString("base64");
const metadata = {
  version,
  packageKey: publicKey(packageKey),
  updateKey: publicKey(privateKey),
  platforms: {},
};
for (const platform of ["macos-aarch64", "windows-x86_64"]) {
  const dir = join(work, "stable", platform, version);
  const mac = platform === "macos-aarch64";
  const application = join(
    dir,
    mac ? "Joyverse.app/Contents/MacOS/joyverse" : "Joyverse/Joyverse.exe",
  );
  const zip = join(dir, "Joyverse.zip");
  const bytes = await readFile(zip);
  const bin = await readFile(application);
  for (const key of [metadata.packageKey, metadata.updateKey])
    if (!bin.includes(Buffer.from(key, "base64").subarray(-32).toString("hex")))
      throw Error("应用公钥与签名材料不匹配");
  await stageVersion({
    area,
    channel: "stable",
    platform,
    version,
    privateKey,
    packageKey,
    application,
    source: mac ? zip : application,
  });
  const signature = sign(null, bytes, packageKey);
  await writeFile(zip + ".sig", signature);
  metadata.platforms[platform] = {
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    signature: signature.toString("base64"),
    ticket: JSON.parse(
      await readFile(join(area, "stable", platform, "latest.json")),
    ),
  };
}
await mkdir(join(root, "web/src/releases"), { recursive: true });
await writeFile(
  join(root, "web/src/releases/desktop.json"),
  JSON.stringify(metadata, null, 2) + "\n",
);
