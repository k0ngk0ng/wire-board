import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const task =
  process.env.KAKUTOU_LATENCY_ROOT ?? join(root, ".local/kakutou/latency");
assert.ok(resolve(task).endsWith("/.local/kakutou/latency"));
const area = join(task, "tmp/browser-build");
const evidence = join(task, "evidence/browser-build-result.json");
mkdirSync(area, { recursive: true });
mkdirSync(join(task, "evidence"), { recursive: true });
const checks = [];
const env = {
  ...process.env,
  GOENV: "off",
  GOTOOLCHAIN: "local",
  GOTELEMETRY: "off",
  GOCACHE: join(task, "cache/go"),
  TMPDIR: area,
  GOTMPDIR: area,
  GOPROXY: "off",
  GOSUMDB: "off",
};
mkdirSync(env.GOCACHE, { recursive: true });
const fixture = join(area, "fixture");
mkdirSync(join(fixture, "server"), { recursive: true });
const run = (command, args, extra = {}) =>
  execFileSync(command, args, {
    cwd: fixture,
    env: { ...env, ...extra },
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 4194304,
  });
try {
  const bridge = readFileSync(
    join(root, "sdk/studio/build/browser-bridge.go.in"),
    "utf8",
  );
  assert.ok(bridge.includes("studioClientRules"));
  assert.ok(bridge.includes("fastValidJSON"));
  const lint = readFileSync(join(root, "sdk/studio/build/lint.mjs"), "utf8");
  writeFileSync(
    join(fixture, "lint.mjs"),
    lint.replace(
      "/kit/web/node_modules/typescript/lib/typescript.js",
      pathToFileURL(join(root, "web/node_modules/typescript/lib/typescript.js"))
        .href,
    ),
  );
  const { lintProject } = await import(
    pathToFileURL(join(fixture, "lint.mjs")).href
  );
  mkdirSync(join(fixture, "web"), { recursive: true });
  writeFileSync(
    join(fixture, "web/module.tsx"),
    "const request = props.rules?.request;\n",
  );
  assert.deepEqual(lintProject(fixture), []);
  for (const code of [
    "WebAssembly.instantiate(bytes, {})",
    "new Go()",
    "studioClientRules('{}')",
    "new Worker('x')",
    "fetch('x')",
    "eval('x')",
  ]) {
    writeFileSync(join(fixture, "web/module.tsx"), code + ";\n");
    assert.throws(() => lintProject(fixture), /project.lint/);
  }
  checks.push({ id: "browser.sandbox-lint", pass: true, checks: 7 });
  const modulePath = "github.com/k0ngk0ng/wire-board/browserfixture";
  writeFileSync(
    join(fixture, "go.mod"),
    `module ${modulePath}\n\ngo 1.26.0\n\nrequire github.com/k0ngk0ng/wire-board v0.0.0\n\nreplace github.com/k0ngk0ng/wire-board => ${root}\n`,
  );
  writeFileSync(
    join(fixture, "main.go"),
    bridge.replace(
      "github.com/k0ngk0ng/wire-board/games/SOURCE_ID/server",
      modulePath + "/server",
    ),
  );
  writeFileSync(
    join(fixture, "server/module.go"),
    `package server
import (
"encoding/json"
"errors"
"strconv"
"strings"
"github.com/k0ngk0ng/wire-board/internal/gameapi"
)
var counter int
var realtimeMode = "yes"
var clientMode = "yes"
func Module() gameapi.Module {
m:=gameapi.Module{Realtime:realtimeMode!="no"}
if clientMode=="no"{return m}
m.ClientRules=func(raw json.RawMessage)(any,error){
var q struct { Op string }
if json.Unmarshal(raw,&q)!=nil{return nil,errors.New("fixture json")}
switch q.Op {
case "__studio_handshake__":counter+=1000;return map[string]int{"protocol":777},nil
case "step":counter++;return map[string]int{"counter":counter},nil
case "raw":counter++;return json.RawMessage(\`{"counter":\`+strconv.Itoa(counter)+\`,"fast":true}\`),nil
case "raw-invalid":return json.RawMessage("{"),nil
case "raw-large":return json.RawMessage(\`"\`+strings.Repeat("x",2<<20)+\`"\`),nil
case "panic":panic("fixture panic")
case "error":return nil,errors.New("fixture error")
case "medium":return strings.Repeat("x",80<<10),nil
case "large":return strings.Repeat("x",3<<20),nil
}
return nil,errors.New("fixture operation")
}
return m
}
`,
  );
  run(
    "go",
    [
      "build",
      "-mod=readonly",
      "-buildvcs=false",
      "-trimpath",
      "-ldflags=-s -w",
      "-o",
      "browser.wasm",
      "main.go",
    ],
    { GOOS: "js", GOARCH: "wasm", CGO_ENABLED: "0" },
  );
  const goroot = run("go", ["env", "GOROOT"]).trim();
  const support = join(goroot, "lib/wasm/wasm_exec.js");
  writeFileSync(
    join(fixture, "run.cjs"),
    `const assert=require("node:assert/strict");const fs=require("node:fs");require(${JSON.stringify(support)});(async()=>{const go=new Go();const wasm=await WebAssembly.instantiate(fs.readFileSync("browser.wasm"),go.importObject);void go.run(wasm.instance);const request=globalThis.studioClientRules;assert.equal(typeof request,"function");const call=q=>JSON.parse(request(JSON.stringify(q)));assert.deepEqual(call({Op:"step"}),{data:{counter:1},error:""});assert.deepEqual(call({Op:"step"}),{data:{counter:2},error:""});assert.deepEqual(call({Op:"raw"}),{data:{counter:3,fast:true},error:""});assert.ok(call({Op:"raw-invalid"}).error);assert.ok(call({Op:"raw-large"}).error);assert.equal(call({Op:"error"}).error,"fixture error");assert.ok(call({Op:"panic"}).error);assert.deepEqual(call({Op:"step"}),{data:{counter:4},error:""});for(const bad of ["{","{}{}","{\\"Op\\":\\"step\\",}","{\\"Op\\":01}","{\\"Op\\":\\"a\\nb\\"}","[1,]"])assert.ok(JSON.parse(request(bad)).error,"expected invalid json: "+bad);assert.deepEqual(JSON.parse(request('{"Op":"step","n":-42,"z":0,"b":[true,false,null],"nested":{"k":"v"}}')),{data:{counter:5},error:""});assert.ok(JSON.parse(request(1)).error);assert.ok(JSON.parse(request(" ".repeat((2<<20)+1))).error);assert.ok(call({Op:"large"}).error);assert.deepEqual(call({Op:"step"}),{data:{counter:6},error:""});const buf=globalThis.studioClientBuf;const callBuf=globalThis.studioClientRulesBuf;assert.ok(buf instanceof Uint8Array&&buf.byteLength>=65536&&typeof callBuf==="function");const enc=new TextEncoder();const dec=new TextDecoder();const fast=q=>{const s=typeof q==="string"?q:JSON.stringify(q);const {read,written}=enc.encodeInto(s,buf);assert.equal(read,s.length);const out=callBuf(written);return out<0?null:JSON.parse(dec.decode(buf.subarray(0,out)));};assert.deepEqual(fast({Op:"step"}),{data:{counter:7},error:""});assert.deepEqual(fast({Op:"raw"}),{data:{counter:8,fast:true},error:""});assert.equal(fast({Op:"error"}).error,"fixture error");assert.ok(fast("{").error);assert.equal(fast({Op:"medium"}),null);assert.ok(fast({Op:"large"}).error);assert.equal(callBuf(0),-1);assert.equal(callBuf(buf.byteLength+1),-1);process.stdout.write(JSON.stringify({checks:26,pass:true,bytes:fs.statSync("browser.wasm").size}));process.exit(0)})().catch(e=>{console.error(e);process.exit(1)});`,
  );
  const result = JSON.parse(run(process.execPath, ["run.cjs"]));
  checks.push({ id: "browser.native-rules", ...result });
  writeFileSync(
    join(fixture, "handshake.cjs"),
    `const assert=require("node:assert/strict");const fs=require("node:fs");require(${JSON.stringify(support)});(async()=>{const go=new Go();const wasm=await WebAssembly.instantiate(fs.readFileSync(process.argv[2]),go.importObject);void go.run(wasm.instance);const request=globalThis.studioClientRules;assert.equal(typeof request,"function");const call=q=>JSON.parse(request(JSON.stringify(q)));const hello=call({op:"__studio_handshake__"});const escaped=JSON.parse(request('{"op":"\\u005f_studio_handshake__"}'));if(process.argv[3]==="registered"){assert.deepEqual(hello,{data:{protocol:1},error:""});assert.deepEqual(escaped,{data:{protocol:1},error:""});assert.deepEqual(call({op:"step"}),{data:{counter:1},error:""})}else{assert.ok(hello.error);assert.notDeepEqual(hello.data,{protocol:1});assert.ok(escaped.error)}process.stdout.write(JSON.stringify({pass:true,mode:process.argv[3]}));process.exit(0)})().catch(e=>{console.error(e);process.exit(1)});`,
  );
  for (const [mode, linker] of [
    ["registered", ""],
    ["missing-client", "-X " + modulePath + "/server.clientMode=no"],
    ["not-realtime", "-X " + modulePath + "/server.realtimeMode=no"],
  ]) {
    const name = mode + ".wasm";
    run("go", ["build", "-mod=readonly", "-buildvcs=false", "-trimpath", "-ldflags=-s -w " + linker, "-o", name, "main.go"], { GOOS: "js", GOARCH: "wasm", CGO_ENABLED: "0" });
    checks.push({ id: "browser.trusted-handshake", ...JSON.parse(run(process.execPath, ["handshake.cjs", name, mode])) });
  }
  const wasi = readFileSync(
    join(root, "sdk/studio/build/bridge.go.in"),
    "utf8",
  );
  assert.ok(wasi.includes('"clientRules"'));
  assert.ok(wasi.includes('case "stream":'));
  assert.ok(wasi.includes('case "sync":'));
  assert.ok(wasi.includes("PREDICTION_ENABLED"));
  checks.push({ id: "browser.bridge-contract", pass: true, mode: "source" });
  writeFileSync(
    evidence,
    JSON.stringify({ pass: true, checks }, null, 2) + "\n",
  );
  process.stdout.write(JSON.stringify({ pass: true, checks, evidence }) + "\n");
} catch (error) {
  writeFileSync(
    evidence,
    JSON.stringify({ pass: false, checks, error: String(error) }, null, 2) +
      "\n",
  );
  throw error;
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
