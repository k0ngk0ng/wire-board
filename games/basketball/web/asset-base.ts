export function resolveBasketballAssetsBase(platformBase: string, cdn = import.meta.env?.VITE_CDN_ORIGIN): string {
  const base = platformBase.replace(/\/+$/, "");
  if (!base || base === "/" || base.endsWith("/_media")) return "/bga";
  try {
    const url = new URL(base);
    if (url.origin === cdn && !url.username && !url.password)
      return "/bga";
  } catch {
  }
  return base;
}
