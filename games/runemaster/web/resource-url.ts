export function resourceURL(entry: { path: string; key: string }, configured: string | undefined, production: boolean, localVerification: boolean) {
  if (!configured) {
    if (production && !localVerification) throw new Error("缺少 CDN_ORIGIN 配置");
    return entry.path;
  }
  const url = new URL(configured);
  if (url.protocol !== "https:" || url.pathname !== "/" || url.username || url.password || url.search || url.hash) throw new Error("CDN_ORIGIN 必须是 HTTPS 来源地址");
  return `${url.origin}/${entry.key}`;
}
