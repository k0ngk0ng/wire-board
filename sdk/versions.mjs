import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, realpath, lstat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  checkSubmission,
  contentRevision,
  planGameUpdate,
  verifyGameVersion,
} from "./game-version.ts";

function invalid(code, field) {
  throw Object.assign(Error(code), { code, field });
}

async function load(file) {
  const raw = await readFile(file);
  if (raw.length > 8388608) invalid("MANIFEST_SIZE", file);
  return JSON.parse(raw);
}

async function measure(root, file) {
  const path = file?.path;
  if (
    typeof path !== "string" ||
    !/^\/[a-zA-Z0-9._/-]+$/.test(path) ||
    path
      .slice(1)
      .split("/")
      .some((p) => !p || p.startsWith("."))
  )
    invalid("OBJECT_PATH", path);
  if (
    /\.(?:html?|exe|dmg|pkg|msi|bat|cmd|ps1|dll|app|sh|node)$/i.test(path) ||
    ["text/html", "application/xhtml+xml"].includes(
      String(file.mime).toLowerCase(),
    )
  )
    invalid("OBJECT_TYPE", path);
  const local = join(root, path.slice(1));
  if ((await realpath(local)) !== local || !(await lstat(local)).isFile())
    invalid("OBJECT_PATH", path);
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const part of createReadStream(local)) {
    hash.update(part);
    bytes += part.length;
  }
  return {
    path,
    sha256: hash.digest("hex"),
    bytes,
    mime: file.mime,
    encoding: file.encoding ?? "",
  };
}

async function run() {
  const [project, previousPath] = process.argv.slice(2);
  if (!project) invalid("MANIFEST_REQUIRED", "game.json");
  const root = await realpath(dirname(resolve(project)));
  const spec = await load(project);
  const previous = previousPath ? await load(previousPath) : undefined;
  if (previous) {
    verifyGameVersion(previous);
    if (
      !Array.isArray(previous.files) ||
      previous.files.some((file) => file.owned === false) ||
      (await contentRevision(previous.gameId, previous.files)) !==
        previous.revision
    )
      invalid("CONTENT_REVISION", previousPath);
  }
  if (!Array.isArray(spec.files) || !spec.files.length)
    invalid("OBJECT_METADATA", "files");
  const release = {
    gameId: spec.gameId,
    version: spec.version,
    api: spec.api,
    protocol: spec.protocol,
    saveSchema: spec.saveSchema,
    readableSaves: spec.readableSaves,
    files: [],
  };
  const names = new Set();
  for (const file of spec.files) {
    const name = file?.path;
    if (typeof name !== "string" || names.has(name.toLowerCase()))
      invalid("OBJECT_PATH", name);
    names.add(name.toLowerCase());
  }
  for (const file of spec.files) release.files.push(await measure(root, file));
  release.revision = await contentRevision(release.gameId, release.files);
  const action = checkSubmission(previous, release);
  const { bytes, missing } = planGameUpdate(
    previous?.files ?? [],
    release.files,
  );
  return {
    passed: true,
    action,
    bytes,
    missing: missing.map((item) => item.path),
    release,
  };
}

try {
  console.log(JSON.stringify(await run()));
} catch (error) {
  console.log(
    JSON.stringify({
      passed: false,
      code: error.code ?? "MANIFEST_INVALID",
      field: error.field ?? "game.json",
    }),
  );
  process.exitCode = 1;
}
