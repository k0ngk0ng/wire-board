import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = fileURLToPath(new URL("../../../", import.meta.url)),
  out = path.join(root, ".local/dota/validation/building-splats"),
  bundle = path.join(out, "hooks-bundle.mjs"),
  require = createRequire(path.join(root, "web/package.json")),
  report = {
    passed: false,
    scope:
      "Source/native-byte verification and isolated renderer module; real World GPU acceptance is separate",
    steps: [],
  };
mkdirSync(out, { recursive: true });
try {
  const source = spawnSync(
    "python3",
    ["-B", "games/dota/tests/building_splats_source_e2e.py"],
    { cwd: root, encoding: "utf8" },
  );
  report.steps.push({
    command: "python3 -B games/dota/tests/building_splats_source_e2e.py",
    exitCode: source.status,
    stdout: source.stdout,
    stderr: source.stderr,
  });
  if (source.status !== 0) throw Error(source.stderr || source.stdout);
  await require("esbuild").build({
    entryPoints: [
      path.join(root, "games/dota/tests/building_splats_hooks.mjs"),
    ],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: bundle,
    nodePaths: [path.join(root, "web/node_modules")],
    logLevel: "error",
  });
  const hooks = spawnSync("node", [bundle], { cwd: root, encoding: "utf8" });
  report.steps.push({
    command: "bundled building_splats_hooks.mjs",
    exitCode: hooks.status,
    stdout: hooks.stdout,
    stderr: hooks.stderr,
  });
  if (hooks.status !== 0) throw Error(hooks.stderr || hooks.stdout);
  report.passed = true;
} catch (error) {
  report.error = String(error);
  process.exitCode = 1;
} finally {
  try {
    unlinkSync(bundle);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  writeFileSync(
    path.join(out, "check.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
}
console.log(JSON.stringify(report));
