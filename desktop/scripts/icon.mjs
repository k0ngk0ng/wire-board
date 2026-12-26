import { readFile, writeFile, mkdir, copyFile, access } from "node:fs/promises";
import { join } from "node:path";

export async function makeIcon(root, work, windows, exec, compile) {
  const dir = join(work, "tmp", "icon", windows ? "windows" : "macos");
  const set = join(dir, "Joyverse.iconset");
  const ico = join(dir, "Joyverse.ico");
  await mkdir(set, { recursive: true });
  if (process.platform === "darwin") {
    const template = await readFile(join(root, "web/src/ui/brand.tsx"), "utf8");
    const symbol = JSON.parse(
      template.match(/const symbolPath\s*=\s*(".*?");/s)[1],
    );
    const source = join(dir, "mark.svg");
    await writeFile(
      source,
      '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><rect x="50" y="50" width="924" height="924" rx="206" fill="#121212"/><path transform="translate(156 154)scale(1.23)" d="' +
        symbol +
        '" fill="#00a0d0"/></svg>',
    );
    const bitmap = async (size) => {
      const output = join(dir, "icon-" + size + ".png");
      exec(
        "/usr/bin/sips",
        ["-s", "format", "png", "-Z", String(size), source, "--out", output],
        { stdio: "pipe" },
      );
      return output;
    };
    if (!windows) {
      const dest = join(dir, "Joyverse.icns");
      for (const size of [16, 32, 128, 256, 512]) {
        for (const scale of [1, 2]) {
          const label = scale === 2 ? "@2x" : "";
          await copyFile(
            await bitmap(size * scale),
            join(set, "icon_" + size + "x" + size + label + ".png"),
          );
        }
      }
      exec("/usr/bin/iconutil", ["-c", "icns", "-o", dest, set]);
      return dest;
    }
    const sizes = [16, 24, 32, 48, 64, 128, 256];
    const header = Buffer.alloc(6 + 16 * sizes.length);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(sizes.length, 4);
    const parts = [header];
    let offset = header.length;
    for (const [i, size] of sizes.entries()) {
      const png = await readFile(await bitmap(size));
      const at = 6 + 16 * i;
      header[at] = header[at + 1] = size % 256;
      header.writeUInt16LE(1, at + 4);
      header.writeUInt16LE(32, at + 6);
      header.writeUInt32LE(png.length, at + 8);
      header.writeUInt32LE(offset, at + 12);
      offset += png.length;
      parts.push(png);
    }
    await writeFile(ico, Buffer.concat(parts));
  }
  if (!windows) throw Error("macOS 请在 Mac 上打包");
  await access(ico);
  const rc = join(dir, "Joyverse.rc");
  await writeFile(rc, '1 ICON "Joyverse.ico"\n');
  const object = join(dir, "Joyverse.res");
  if (process.platform === "win32")
    exec("rc.exe", ["/fo", object, rc], { cwd: dir });
  else
    exec(
      "x86_64-w64-mingw32-windres",
      ["--output-format=coff", "Joyverse.rc", object],
      { cwd: dir },
    );
  compile[0] = "rustc";
  compile.push("--bin", "joyverse", "--", "-C", "link-arg=" + object);
}
