import sources from "../assets/sources.json";

const origin = import.meta.env.VITE_CDN_ORIGIN?.replace(/\/$/, "");
const files = new Map(
  sources.resources.map((entry) => [entry.logicalPath, entry]),
);

export function asset(relative: string) {
  const path = "nineball/" + relative;
  const entry = files.get(path);
  if (!entry) throw new Error("九球资源未登记");
  return origin ? origin + "/" + entry.key : "/" + path;
}

export function gameResources() {
  return origin
    ? []
    : sources.resources.map((entry) => "/" + entry.logicalPath);
}

export function residentResources() {
  return origin
    ? sources.resources.map((entry) => ({
        url: origin + "/" + entry.key,
        bytes: entry.bytes,
      }))
    : [];
}
