export const assetCacheName = "wire-board-resident-assets-v1";
export const mappingCacheName = "wire-board-resident-mappings-v1";
export const normalized = (value: string) => {
  const url = new URL(value, location.href);
  url.hash = "";
  url.search = "";
  return url.href;
};

export function mappingURL(build: string, source: string) {
  const url = new URL("/__wire-board-resident-map", location.origin);
  url.searchParams.set("build", build);
  url.searchParams.set("source", source);
  return url.href;
}
