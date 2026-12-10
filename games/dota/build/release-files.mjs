import { readFile, lstat, mkdir, writeFile, link, rename, unlink } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const root = fileURLToPath(new URL("../../../", import.meta.url));
export const local = path.join(root, ".local/dota");
export const digest = (body) => createHash("sha256").update(body).digest("hex");
export const json = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");

export async function localPath(value) {
  const file = path.resolve(root, value);
  if (!file.startsWith(local + path.sep)) throw Error("产物路径必须位于 .local/dota 内");
  let current = path.parse(file).root;
  for (const part of file.slice(current.length).split(path.sep)) {
    current = path.join(current, part);
    try {
      if ((await lstat(current)).isSymbolicLink()) throw Error("产物路径不能包含符号链接");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return file;
}

export async function save(file, body, immutable = false) {
  file = await localPath(file);
  await mkdir(path.dirname(file), { recursive: true });
  try {
    const old = await readFile(file);
    if (old.equals(Buffer.from(body))) return;
    if (immutable) throw Error("已有内容地址对象不能覆盖");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const temporary = file + ".pending-" + randomBytes(8).toString("hex");
  try {
    await writeFile(temporary, body, { flag: "wx" });
    await localPath(file);
    if (immutable) {
      try {
        await link(temporary, file);
      } catch (error) {
        if (error.code !== "EEXIST" || !(await readFile(file)).equals(Buffer.from(body))) throw error;
      }
    } else await rename(temporary, file);
  } finally {
    await unlink(temporary).catch((error) => { if (error.code !== "ENOENT") throw error; });
  }
}
