import { Download, ShieldCheck } from "lucide-react";
import release from "../releases/desktop.json";
import installers from "../releases/mac-installers.json";
import "./client-distribution.css";

const systems = [
  [
    "macos-aarch64",
    "macOS",
    "Apple 芯片",
    "打开 DMG，将 Joyverse 拖入「应用程序」。",
  ],
  ["windows-x86_64", "Windows", "x64", "解压整个文件夹，打开 Joyverse.exe。"],
] as const;

const origin = import.meta.env.VITE_CDN_ORIGIN || "";

function Integrity({
  file,
  publicKey,
}: {
  file: { sha256: string; signature: string };
  publicKey: string;
}) {
  return (
    <details>
      <summary>校验信息</summary>
      <strong>SHA-256</strong>
      <code>{file.sha256}</code>
      <strong>Ed25519 签名</strong>
      <code>{file.signature}</code>
      <strong>公钥（SPKI）</strong>
      <code>{publicKey}</code>
    </details>
  );
}

export default function Distribution() {
  return (
    <section className="jv-client" data-client-distribution>
      <div>
        <h1>乐境桌面客户端</h1>
        <p>正式版 {release.version} · 支持自动更新</p>
      </div>
      <div className="jv-client-systems">
        {systems.map(([id, system, arch, install]) => {
          const mac = id === "macos-aarch64";
          const file = mac ? installers.apps.player : release.platforms[id];
          const format = mac ? "dmg" : "zip";
          return (
            <article key={id}>
              <h2>{system}</h2>
              <p>
                {arch} · {format.toUpperCase()} ·{" "}
                {(file.bytes / 1048576).toFixed(1)} MB
              </p>
              <a
                className="jv-primary"
                data-package-link={id}
                href={origin + "/bga/_common/" + file.sha256 + "." + format}
                download={
                  mac
                    ? installers.apps.player.file
                    : "Joyverse-" + release.version + "-" + id + ".zip"
                }
              >
                <Download aria-hidden size={18} />
                下载 {system} 版
              </a>
              <p>{install}</p>
              <Integrity file={file} publicKey={release.packageKey} />
            </article>
          );
        })}
      </div>
      <div className="jv-client-notice">
        <ShieldCheck aria-hidden size={20} />
        <p>
          安装包由乐境项目独立签名，系统可能提示开发者未验证。请核对文件的
          SHA-256，若不一致请勿打开。
        </p>
      </div>
      <a href="#sdk" className="jv-sdk-link">
        打开工作室
      </a>
    </section>
  );
}
