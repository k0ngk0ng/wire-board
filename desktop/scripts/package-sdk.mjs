import {
  createPrivateKey,
  createPublicKey,
  createHash,
  sign,
} from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const version = process.env.JOYVERSE_SDK_VERSION;
if (
  !/^\d+\.\d+\.\d+$/.test(version ?? "") ||
  !(await readFile(join(root, "sdk/README.md"), "utf8")).startsWith(
    "# 乐境游戏开发 SDK " + version + " ",
  )
)
  throw Error("请核对 SDK 版本");
const dir = join(root, ".local/_common/desktop-client/build/sdk", version);
await mkdir(dir, { recursive: true });
const tmp = await mkdtemp(join(dir, "packing-"));
try {
  const files = [
    "LICENSE",
    "sdk/README.md",
    "sdk/versions.mjs",
    "sdk/game-version.ts",
    "sdk/example/game.json",
    "sdk/example/rules.mjs",
    "sdk/example/test.mjs",
  ];
  const archive = join(tmp, "joyverse-sdk.zip");
  execFileSync("zip", ["-q", "-X", archive, ...files], { cwd: root });
  const bytes = await readFile(archive);
  const key = createPrivateKey(
    await readFile(
      join(root, ".local/_common/desktop-release/application.pem"),
    ),
  );
  const packageKey = createPublicKey(key)
    .export({ type: "spki", format: "der" })
    .toString("base64");
  const release = {
    version,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    packageKey,
    signature: sign(null, bytes, key).toString("base64"),
  };
  await writeFile(join(dir, "joyverse-sdk.zip"), bytes);
  await mkdir(join(root, "web/src/releases"), { recursive: true });
  await writeFile(
    join(root, "web/src/releases/sdk.json"),
    JSON.stringify(release, null, 2) + "\n",
  );
} finally {
  await rm(tmp, { recursive: true, force: true });
}
