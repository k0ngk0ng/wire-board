import {readFileSync,readdirSync,mkdirSync,existsSync,writeFileSync,openSync,closeSync}from "node:fs";
import {createHash}from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const game = path.join(root, "games/dota");
const policy = JSON.parse(
  readFileSync(path.join(game, "build/source-lint.json")),
);
const require = createRequire(path.join(root, "web/package.json"));
const ts = require("typescript");
const issues = [];
let checked = 0;
function check(filename, source) {
  checked++;
  const rootFile = policy.rootFiles.includes(filename);
  if (!rootFile && !policy.directories.includes(filename.split("/")[0]))
    issues.push(filename + ": unexpected source directory");
  if (!rootFile && policy.rootFiles.includes(path.basename(filename)))
    issues.push(filename + ": file belongs in the game root");
  if (!new RegExp(policy.filename).test(path.basename(filename)))
    issues.push(filename + ": invalid filename");
  if (policy.forbiddenPayloadExtensions.includes(path.extname(filename)))
    issues.push(filename + ": resource payload in source tree");
  for (const alias of policy.forbiddenLocalAliases) {
    if (source.includes(".local/" + alias))
      issues.push(filename + ": obsolete local resource directory");
  }
  const suffix = path.extname(filename);
  if (rootFile && suffix === ".json") {
    try {
      JSON.parse(source);
    } catch {
      issues.push(filename + ": invalid JSON");
    }
  }
  if ([".mjs",".ts",".tsx"].includes(suffix)) {
    const tree = ts.createSourceFile(
      filename,
      source,
      ts.ScriptTarget.ESNext,
      true,
      suffix===".tsx"?ts.ScriptKind.TSX:suffix===".ts"?ts.ScriptKind.TS:ts.ScriptKind.JS,
    );
    const comments = new Set();
    const inspect = (node) => {
      ts.forEachLeadingCommentRange(source, node.pos, (position) =>
        comments.add(position),
      );
      ts.forEachTrailingCommentRange(source, node.end, (position) =>
        comments.add(position),
      );
      if (ts.isStringLiteral(node) && /\.wasm(?:$|\?)/.test(node.text))
        issues.push(filename + ": WASM runtime");
      if (
        ts.isPropertyAccessExpression(node) &&
        node.expression.getText(tree) === "WebAssembly"
      )
        issues.push(filename + ": WASM runtime");
      if (
        (ts.isVariableDeclaration(node) ||
          ts.isParameter(node) ||
          ts.isFunctionDeclaration(node)) &&
        node.name &&
        ts.isIdentifier(node.name) &&
        !new RegExp(policy.javascriptVariable).test(node.name.text)
      )
        issues.push(filename + ": invalid identifier " + node.name.text);
      if (
        ts.isClassDeclaration(node) &&
        node.name &&
        !new RegExp(policy.javascriptClass).test(node.name.text)
      )
        issues.push(filename + ": invalid class name");
      ts.forEachChild(node, inspect);
    };
    inspect(tree);
    if (comments.size) issues.push(filename + ": code comment");
  }
  if(suffix === ".go"){
    const cache=path.join(root,".local/dota/cache");
    const env={...process.env,GOTOOLCHAIN:"local",GOCACHE:path.join(cache,"go-build"),GOMODCACHE:path.join(cache,"go-mod"),GOPATH:path.join(cache,"go-path"),GOTMPDIR:path.join(cache,"go-tmp"),GOTELEMETRY:"off"};
    for(const key of ["GOCACHE","GOMODCACHE","GOPATH","GOTMPDIR"])mkdirSync(env[key],{recursive:true});
    const proxy=path.join(root,".local/go-mod/cache/download");
    if(existsSync(proxy))env.GOPROXY=new URL("file://"+proxy+"/").href+","+(process.env.GOPROXY??"https://proxy.golang.org");
    const inputs=path.join(cache,"lint-input");mkdirSync(inputs,{recursive:true});
    const input=path.join(inputs,createHash("sha256").update(source).digest("hex")+".go");writeFileSync(input,source);
    const descriptor=openSync(input,"r");let run;
    try{run=spawnSync("go",["run","games/dota/build/lint_go.go","--",filename],{stdio:[descriptor,"pipe","pipe"],encoding:"utf8",cwd:root,env,timeout:30000});}finally{closeSync(descriptor);}
    if(run.status)issues.push(run.stdout||run.stderr);
  }
  if (suffix === ".py") {
    const result = spawnSync(
      "python3",
      ["-B", path.join(game, "build/lint_python.py"), filename],
      { input: source, encoding: "utf8", cwd: root },
    );
    if (result.status) issues.push(result.stdout || result.stderr);
  }
  if (suffix === ".j") {
    for (const match of source.matchAll(/^function\s+(\w+)/gm)) {
      if (!new RegExp(policy.jassFunction).test(match[1]))
        issues.push(filename + ": invalid JASS function name");
    }
  }
  if (suffix === ".css") {
    for (const match of source.matchAll(/\.([a-zA-Z_][a-zA-Z0-9_-]*)/g)) {
      if (!new RegExp(policy.cssClass).test(match[1]))
        issues.push(filename + ": unscoped CSS class");
    }
  }
  if (suffix === ".html") {
    for (const match of source.matchAll(/class="([^"]+)"/g)) {
      for (const name of match[1].split(/\s+/)) {
        if (!new RegExp(policy.cssClass).test(name))
          issues.push(filename + ": unscoped HTML class");
      }
    }
  }
  if (suffix === ".j" && /^\s*\/\//m.test(source))
    issues.push(filename + ": JASS comment");
  if (suffix === ".css" && source.includes("/*"))
    issues.push(filename + ": CSS comment");
  if (suffix === ".html" && source.includes("<!--"))
    issues.push(filename + ": HTML comment");
}
function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(filename);
    else
      check(
        path.relative(game, filename).replaceAll(path.sep, "/"),
        readFileSync(filename, "utf8"),
      );
  }
}
if (process.argv[2] === "--stdin")
  check(process.argv[3], readFileSync(0, "utf8"));
else {
  for (const filename of policy.rootFiles)
    check(filename, readFileSync(path.join(game, filename), "utf8"));
  for (const directory of policy.directories) walk(path.join(game, directory));
}
console.log(
  JSON.stringify(
    { passed: issues.length === 0, scope: "games/dota", checked, issues },
    null,
    2,
  ),
);
process.exitCode = issues.length ? 1 : 0;
