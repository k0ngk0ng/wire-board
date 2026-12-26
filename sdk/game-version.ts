export type GameVersion = {
  gameId: string;
  version: string;
  revision: string;
  api: number;
  protocol: number;
  saveSchema: number;
  readableSaves: number[];
};

export type ContentObject = {
  path: string;
  sha256: string;
  bytes: number;
  mime: string;
  encoding: "" | "gzip";
};

function reject(code: string, field: string): never {
  throw Object.assign(new Error(code + " " + field), { code, field });
}

function components(version: string) {
  if (
    typeof version !== "string" ||
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)
  )
    reject("VERSION_FORMAT", "version");
  const values = version.split(".").map(Number);
  if (!values.every(Number.isSafeInteger)) reject("VERSION_FORMAT", "version");
  return values;
}

const hash = (value: string) =>
  typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const schema = (value: number) => Number.isSafeInteger(value) && value >= 0;

export function verifyGameVersion(entry: GameVersion) {
  if (
    !entry ||
    typeof entry.gameId !== "string" ||
    !/^[a-z][a-z0-9_-]*$/.test(entry.gameId)
  )
    reject("GAME_ID", "gameId");
  components(entry.version);
  if (!hash(entry.revision)) reject("CONTENT_REVISION", "revision");
  if (entry.api !== 1) reject("HOST_API", "api");
  if (entry.protocol !== 1) reject("SYNC_PROTOCOL", "protocol");
  if (
    !schema(entry.saveSchema) ||
    !Array.isArray(entry.readableSaves) ||
    !entry.readableSaves.every(schema) ||
    new Set(entry.readableSaves).size !== entry.readableSaves.length ||
    (entry.saveSchema > 0 && !entry.readableSaves.includes(entry.saveSchema))
  )
    reject("SAVE_COMPATIBILITY", "readableSaves");
}

export function checkSubmission(
  previous: GameVersion | undefined,
  next: GameVersion,
) {
  verifyGameVersion(next);
  if (!previous) return "new";
  verifyGameVersion(previous);
  if (previous.gameId !== next.gameId) reject("GAME_ID", "gameId");
  const a = components(previous.version);
  const b = components(next.version);
  const change = b.findIndex((part, i) => part !== a[i]);
  if (change < 0) {
    if (
      previous.revision !== next.revision ||
      previous.saveSchema !== next.saveSchema ||
      previous.readableSaves.length !== next.readableSaves.length ||
      !previous.readableSaves.every((item) => next.readableSaves.includes(item))
    )
      reject("VERSION_CONFLICT", "version");
    return "reuse";
  }
  if (b[change] < a[change]) reject("VERSION_DOWNGRADE", "version");
  if (
    previous.saveSchema > next.saveSchema ||
    previous.readableSaves.some(
      (version) => version > 0 && !next.readableSaves.includes(version),
    )
  )
    reject("SAVE_COMPATIBILITY", "readableSaves");
  return "update";
}

export function objectKey(file: ContentObject) {
  if (
    !file ||
    !hash(file.sha256) ||
    !Number.isSafeInteger(file.bytes) ||
    file.bytes <= 0 ||
    typeof file.mime !== "string" ||
    !/^[\w.+-]+\/[\w.+-]+$/.test(file.mime) ||
    !["", "gzip"].includes(file.encoding)
  )
    reject("OBJECT_METADATA", file?.path);
  return JSON.stringify([file.sha256, file.bytes, file.mime, file.encoding]);
}

export function planGameUpdate<T extends ContentObject>(
  available: readonly ContentObject[],
  desired: readonly T[],
) {
  const known = new Set(available.map(objectKey));
  const paths = new Set<string>();
  const missing: T[] = [];
  let bytes = 0;
  for (const file of desired) {
    const key = objectKey(file);
    if (
      typeof file.path !== "string" ||
      !/^\/[a-zA-Z0-9._/-]+$/.test(file.path) ||
      file.path
        .slice(1)
        .split("/")
        .some((part) => !part || part.startsWith(".")) ||
      paths.has(file.path)
    )
      reject("OBJECT_PATH", file.path);
    paths.add(file.path);
    if (known.has(key)) continue;
    known.add(key);
    missing.push(file);
    bytes += file.bytes;
    if (!Number.isSafeInteger(bytes)) reject("OBJECT_METADATA", "bytes");
  }
  return { missing, bytes };
}

export async function contentRevision(
  gameId: string,
  files: readonly (ContentObject & { owned?: boolean })[],
) {
  if (!/^[a-z][a-z0-9_-]*$/.test(gameId)) reject("GAME_ID", "gameId");
  planGameUpdate([], files);
  const rows = files
    .filter((file) => file.owned !== false)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (!rows.length) reject("CONTENT_REVISION", "files");
  const record =
    gameId +
    "\n" +
    rows
      .map(
        (file) =>
          [file.path, file.sha256, file.bytes, file.mime, file.encoding].join(
            "\0",
          ) + "\n",
      )
      .join("");
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(record),
  );
  return Array.from(new Uint8Array(hash), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
}
