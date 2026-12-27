import type { ComponentProps } from "react";
import archive from "../releases/studio.json";
import apps from "../releases/studio-apps.json";
import installers from "../releases/mac-installers.json";
import { checksum, type Kit, type Template } from "./project";
import Studio from "./workspace";

const decode = (data: string) =>
  Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
async function get(item: Kit | Template) {
  const sha = "sha256" in item ? item.sha256 : item.digest;
  const signature = item.signature;
  if (!/^[0-9a-f]{64}$/.test(sha) || !signature)
    throw Error("下载清单校验失败");
  const res = await fetch(
    (import.meta.env.VITE_CDN_ORIGIN || "") + "/bga/_common/" + sha + ".zip",
    { redirect: "error", credentials: "omit" },
  );
  if (!res.ok) throw Error("下载失败，请重试");
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.length !== item.bytes || (await checksum(body)) !== sha)
    throw Error("下载内容校验失败，请重试");
  try {
    const key = await crypto.subtle.importKey(
      "spki",
      decode(archive.kit.packageKey),
      "Ed25519",
      false,
      ["verify"],
    );
    if (!(await crypto.subtle.verify("Ed25519", key, decode(signature), body)))
      throw Error();
  } catch {
    throw Error("项目签名校验失败，请使用支持 Ed25519 的新版浏览器重试");
  }
  return body;
}

const mac = installers.apps.studio;
const release = {
  ...archive,
  apps: {
    version: apps.version,
    platforms: {
      "macos-aarch64": {
        ...mac,
        href:
          (import.meta.env.VITE_CDN_ORIGIN || "") +
          "/bga/_common/" +
          mac.sha256 +
          ".dmg",
      },
      "windows-x86_64": apps.platforms["windows-x86_64"],
    },
  },
  get,
  distributed: !!import.meta.env.VITE_CDN_ORIGIN,
};
export default function StudioSite(
  props: Pick<ComponentProps<typeof Studio>, "user" | "login" | "art">,
) {
  return <Studio {...props} release={release} />;
}
