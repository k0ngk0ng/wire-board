import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  rm,
  copyFile,
  symlink,
} from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const work = join(root, ".local/_common/desktop-client");
const output = join(work, "reports");
await mkdir(output, { recursive: true });
const tmp = await mkdtemp(join(work, "sdk-test-"));
const previous = join(tmp, "accepted.json");
const receipt = join(tmp, "candidate.json");
const commands = [];
const execute = (files, code) => {
  const result = spawnSync(
    process.execPath,
    ["--experimental-strip-types", join(tmp, "sdk/versions.mjs"), ...files],
    { cwd: tmp, encoding: "utf8" },
  );
  const info = JSON.parse(result.stdout);
  commands.push(info);
  assert.equal(result.status, code ? 1 : 0, JSON.stringify(info));
  if (code) assert.equal(info.code, code);
  return info;
};
const spec = {
  gameId: "stonepick",
  version: "1.0.0",
  api: 1,
  protocol: 1,
  saveSchema: 1,
  readableSaves: [1],
  files: [
    { path: "/board.js", mime: "text/javascript", encoding: "gzip" },
    { path: "/art.txt", mime: "text/plain", encoding: "" },
  ],
};
const publish = async (data) =>
  writeFile(join(tmp, "game.json"), JSON.stringify(data));
try {
  await mkdir(join(tmp, "sdk"));
  for (const file of ["game-version.ts", "versions.mjs"])
    await copyFile(join(root, "sdk", file), join(tmp, "sdk", file));
  await writeFile(join(tmp, "board.js"), "export const size = 5;");
  await writeFile(join(tmp, "art.txt"), "abc");
  await publish(spec);
  const first = execute(["game.json"]);
  assert.equal(first.action, "new");
  await writeFile(previous, JSON.stringify(first.release));
  assert.equal(execute(["game.json", "accepted.json"]).action, "reuse");
  await writeFile(join(tmp, "art.txt"), "abd");
  execute(["game.json", "accepted.json"], "VERSION_CONFLICT");
  await publish({ ...spec, version: "1.0.1" });
  const next = execute(["game.json", "accepted.json"]);
  assert.equal(next.action, "update");
  assert.equal(next.bytes, 3);
  assert.deepEqual(next.missing, ["/art.txt"]);
  await writeFile(receipt, JSON.stringify(next.release));
  await publish({ ...spec, version: "1.0.2", api: 100 });
  execute(["game.json", "candidate.json"], "HOST_API");
  await publish({
    ...spec,
    version: "1.0.2",
    saveSchema: 2,
    readableSaves: [2],
  });
  execute(["game.json", "candidate.json"], "SAVE_COMPATIBILITY");
  await publish({
    ...spec,
    version: "1.0.2",
    files: [{ ...spec.files[0], path: "/../board.js" }],
  });
  execute(["game.json", "candidate.json"], "OBJECT_PATH");
  await publish({
    ...spec,
    files: [spec.files[0], { ...spec.files[0], path: "/Board.js" }],
  });
  execute(["game.json"], "OBJECT_PATH");
  await publish({
    ...spec,
    files: [{ path: "/index.html", mime: "text/html" }],
  });
  execute(["game.json"], "OBJECT_TYPE");
  await symlink("board.js", join(tmp, "link.js"));
  await publish({
    ...spec,
    version: "1.0.2",
    files: [{ ...spec.files[0], path: "/link.js" }],
  });
  execute(["game.json", "candidate.json"], "OBJECT_PATH");
  await writeFile(
    join(output, "sdk-submit.json"),
    JSON.stringify({ passed: true, commands }, null, 2) + "\n",
  );
} finally {
  await rm(tmp, { recursive: true, force: true });
}
