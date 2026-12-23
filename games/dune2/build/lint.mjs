import { readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const root = "games/dune2";
const policies = {
  go: [
    /^server\/[a-z][a-z0-9_]*\.go$/,
    /\bfloat(?:32|64)\b|\bunsafe\b|\bmath\/rand\b/,
  ],
  javascript: [
    /^(build|tests)\/[a-z][a-z0-9-]*\.mjs$/,
    /\b(?:eval|Function)\s*\(/,
  ],
  typescript: [
    /^web\/(?:[a-z][a-z0-9-]*|[A-Z][A-Za-z0-9]*)\.tsx?$/,
    /\b(?:AudioContext|WebAssembly|eval|dangerouslySetInnerHTML)\b|new Audio\s*\(/,
  ],
  python: [
    /^build\/[a-z][a-z0-9_]*\.py$/,
    /\b(?:exec|eval)\s*\(|shell\s*=\s*True/,
  ],
  css: [/^web\/[a-z][a-z0-9-]*\.css$/, /@import|url\(\s*['"]?data:/i],
};
const { languages } = JSON.parse(
  readFileSync(join(root, "build/local-paths-lint.json"), "utf8"),
);
function check(path, s) {
  const lang = Object.keys(languages).find((lang) =>
    languages[lang].includes(extname(path)),
  );
  assert(lang, path);
  const [name, ban] = policies[lang];
  assert(name.test(path), path);
  assert(!ban.test(s), path);
  assert(
    !/(?:^|\n)\s*(?:\/\/|\/\*|#\s)|\.local\/(?:md-dune2|dune2-|dune-2)|\b(?:WebAssembly|libretro)\s*\(/.test(
      s,
    ),
    path,
  );
}
const cases = [
  ["server/combat.go", "float64"],
  ["tests/houses.mjs", "eval" + "(input)"],
  ["web/Board.tsx", "new Audio()"],
  ["build/art.py", "exec(data)"],
  ["web/style.css", "@import 'file'"],
];
for (const [path, invalid] of cases) {
  check(path, "");
  assert.throws(() => check(path, invalid));
  assert.throws(() => check("other/" + path, ""));
  assert.throws(() => check(path, ".local/" + "md-dune2/log"));
  assert.throws(() => check(path, "// sample"));
}
const files = [];
for (const dir of ["server", "tests", "build", "web"]) {
  for (const file of readdirSync(join(root, dir), { recursive: true })) {
    const path = join(dir, file);
    if (
      !statSync(join(root, path)).isFile() ||
      [".json", ".md"].includes(extname(file))
    )
      continue;
    check(path, readFileSync(join(root, path), "utf8"));
    files.push(path);
  }
}
const format = execFileSync("gofmt", ["-l", join(root, "server")], {
  encoding: "utf8",
});
assert.equal(format, "");
console.log(
  JSON.stringify(
    { pass: true, positive: cases.length, negative: cases.length * 4, files },
    null,
    2,
  ),
);
