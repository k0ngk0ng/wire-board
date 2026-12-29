import { createHash, createPublicKey, sign } from "node:crypto";
import { unzipSync } from "../../../web/node_modules/fflate/esm/index.mjs";
export function studioTicket(bytes, version, platform, identity, signer, keys) {
  const exported = (key) =>
    createPublicKey(key)
      .export({ type: "spki", format: "der" })
      .toString("base64");
  if (
    !["macos-aarch64", "windows-x86_64"].includes(platform) ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    keys.packageKey === keys.updateKey ||
    exported(identity) !== keys.packageKey ||
    exported(signer) !== keys.updateKey ||
    signer.asymmetricKeyType !== "ed25519" ||
    identity.asymmetricKeyType !== "ed25519"
  )
    throw Error("更新签名身份或平台错误");
  const mac = platform === "macos-aarch64";
  const prefix = mac ? "Joyverse Studio.app/Contents/" : "Joyverse Studio/";
  const files = unzipSync(bytes);
  const core = Buffer.from(
    files[prefix + "Resources/studio-core" + (mac ? "" : ".exe")],
  );
  if (!core.includes(keys.updateKey) || !core.includes(keys.packageKey))
    throw Error("安装包没有绑定指定的更新公钥");
  const binary = files[prefix + (mac ? "MacOS/Studio" : "Studio.exe")];
  const payload = Buffer.from(
    JSON.stringify({
      product: "studio",
      channel: "stable",
      platform,
      version,
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      package_signature: sign(null, bytes, identity).toString("base64"),
      application_signature: sign(null, binary, identity).toString("base64"),
    }),
  );
  return {
    payload: payload.toString("base64"),
    signature: sign(null, payload, signer).toString("base64"),
  };
}
