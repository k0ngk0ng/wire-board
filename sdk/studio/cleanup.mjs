import { lstatSync, realpathSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const targets = Object.freeze(["tmp", "runner", "cache", "catalog"]);

function checkDirectory(workspace, relative) {
  let current = workspace;
  for (const component of relative.split("/")) {
    current = join(current, component);
    const info = lstatSync(current, { throwIfNoEntry: false });
    if (info && (!info.isDirectory() || info.isSymbolicLink()))
      throw Error("studio cleanup requires ordinary workspace directories");
  }
}

export function cleanupStudio(workspace, moduleCache, run = spawnSync) {
  if (
    !isAbsolute(workspace) ||
    realpathSync(workspace) !== resolve(workspace)
  )
    throw Error("studio cleanup requires the current physical workspace");
  const root = resolve(workspace);
  const expected = join(root, ".local/_common/studio/cache/go-mod");
  if (
    typeof moduleCache !== "string" ||
    !isAbsolute(moduleCache) ||
    resolve(moduleCache) !== expected
  )
    throw Error("studio cleanup requires its explicit workspace module cache");
  for (const target of [...targets, "cache/go-mod"])
    checkDirectory(root, ".local/_common/studio/" + target);
  const result = run("go", ["clean", "-modcache"], {
    cwd: root,
    env: {
      ...process.env,
      GOENV: "off",
      GOTOOLCHAIN: "local",
      GOTELEMETRY: "off",
      GOMODCACHE: expected,
    },
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error("studio cleanup module cache command failed");
  for (const target of targets)
    rmSync(join(root, ".local/_common/studio", target), {
      recursive: true,
      force: true,
    });
  return { passed: true, removed: [...targets] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
  if (process.cwd() !== root)
    throw Error("studio cleanup must run from its current workspace");
  console.log(JSON.stringify(cleanupStudio(root, process.env.GOMODCACHE)));
}
