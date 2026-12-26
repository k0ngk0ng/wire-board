import { Download, ShieldCheck } from "lucide-react";
import release from "../releases/desktop.json";
import sdk from "../releases/sdk.json";
import "./client-distribution.css";

const systems = [
  [
    "macos-aarch64",
    "macOS",
    "Apple 芯片",
    "解压后将 Joyverse 拖入「应用程序」。",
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

export default function Distribution({ page }: { page: "sdk" | "client" }) {
  if (page === "sdk")
    return (
      <section className="jv-client" data-sdk-distribution>
        <div>
          <h1>乐境游戏开发 SDK</h1>
          <p>预览版 {sdk.version} · Node.js 24 · macOS 和 Windows</p>
        </div>
        <article>
          <h2>版本与兼容性检查工具</h2>
          <p>
            用自己的编辑器或 AI
            修改双人取石示例，测试规则，检查游戏版本、文件变更和存档兼容声明。无需安装依赖。
          </p>
          <a
            className="jv-primary"
            data-sdk-archive
            href={origin + "/bga/_common/" + sdk.sha256 + ".zip"}
            download={"Joyverse-SDK-" + sdk.version + ".zip"}
          >
            <Download aria-hidden size={18} />
            下载开发 SDK · ZIP
          </a>
          <Integrity file={sdk} publicKey={sdk.packageKey} />
        </article>
        <div>
          <h2>运行示例</h2>
          <p>在解压目录打开终端，依次运行以下命令。</p>
          <pre>
            <code>
              {
                "node --test sdk/example/test.mjs\nnode sdk/versions.mjs sdk/example/game.json"
              }
            </code>
          </pre>
          <p>预览版只做本地检查，暂不支持联机测试、在线提交或上架。</p>
        </div>
      </section>
    );
  return (
    <section className="jv-client" data-client-distribution>
      <div>
        <h1>乐境桌面客户端</h1>
        <p>正式版 {release.version} · 支持自动更新</p>
      </div>
      <div className="jv-client-systems">
        {systems.map(([id, system, arch, install]) => {
          const file = release.platforms[id];
          return (
            <article key={id}>
              <h2>{system}</h2>
              <p>
                {arch} · ZIP · {(file.bytes / 1048576).toFixed(1)} MB
              </p>
              <a
                className="jv-primary"
                data-package-link={id}
                href={origin + "/bga/_common/" + file.sha256 + ".zip"}
                download={"Joyverse-" + release.version + "-" + id + ".zip"}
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
        下载游戏开发 SDK
      </a>
    </section>
  );
}
