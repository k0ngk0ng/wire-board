export function mediaAssetsBase(
  value: string,
  origin: string,
  cdn = import.meta.env?.VITE_CDN_ORIGIN,
): string {
  if (/^https:\/\/[^/]+\/bga\/?$/.test(value)) return origin + "/bga";
  return cdn &&
    value.startsWith(cdn + "/") &&
    /^\/bga\/web\/[a-f0-9]{40}\/?$/.test(value.slice(cdn.length))
    ? origin + "/_media"
    : value;
}

export function codeMediaBase(
  value: string,
  cdn = import.meta.env?.VITE_CDN_ORIGIN,
): string {
  if (/^https:\/\/[^/]+\/bga\/?$/.test(value)) return "/bga";
  return cdn &&
    value.startsWith(cdn + "/") &&
    /^\/bga\/web\/[a-f0-9]{40}\/?$/.test(value.slice(cdn.length))
    ? "/_media"
    : value;
}
