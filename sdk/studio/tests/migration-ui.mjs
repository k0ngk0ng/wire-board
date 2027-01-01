import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { readFile, mkdir, writeFile, rm } from "node:fs/promises";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const task = resolve(process.env.KAKUTOU_LATENCY_ROOT);
assert.ok(task.endsWith("/.local/kakutou/latency"));
const temporary = join(task, "tmp/native-migration-ui");
const output = join(task, "evidence/native-migration/ui");
const cache = join(task, "cache/native-migration/swift");
const clang = join(task, "cache/native-migration/clang");
for (const directory of [temporary, output, cache, clang]) await mkdir(directory, { recursive: true });
const environment = { ...process.env, TMPDIR: temporary, SWIFT_MODULECACHE_PATH: cache, CLANG_MODULE_CACHE_PATH: clang };
const source = await readFile(join(root, "sdk/studio/native/Migration.swift"), "utf8");
const method = source.match(/  func migrationDialog\([\s\S]*?\n  \}/)?.[0];
assert.ok(method);
const helper = `import AppKit
final class MigrationEvidence {
${method}
}
@main struct Driver {
 static func main() throws {
  let config=try JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[1]))) as! [String:Any]
  let app=NSApplication.shared
  app.setActivationPolicy(.regular)
  app.appearance=NSAppearance(named:.darkAqua)
  app.activate(ignoringOtherApps:true)
  let expected=config["button"] as! String
  var clicked=false
  var matched=false
  var captured=false
  func visit(_ view:NSView)->NSButton? {
   if let text=view as? NSTextView,text.string == config["diff"] as? String {matched=true}
   var result:NSButton?
   if let button=view as? NSButton,button.title == expected {result=button}
   for child in view.subviews {if let found=visit(child),result == nil {result=found}}
   return result
  }
  DispatchQueue.main.asyncAfter(deadline:.now()+0.5){
   guard let window=app.windows.first(where:{$0.isVisible}),let content=window.contentView else {app.abortModal();return}
   let button=visit(content)
   if let bitmap=content.bitmapImageRepForCachingDisplay(in:content.bounds){
    content.cacheDisplay(in:content.bounds,to:bitmap)
    if let png=bitmap.representation(using:.png,properties:[:]){do{try png.write(to:URL(fileURLWithPath:config["png"] as! String));captured=true}catch{}}
   }
   clicked=button != nil
   if let button=button {button.performClick(nil)} else {app.abortModal()}
  }
  let result=MigrationEvidence().migrationDialog(config["title"] as! String,config["diff"] as! String,[expected,"取消"])
  let report:[String:Any]=["clicked":clicked,"textMatched":matched,"captured":captured,"response":result.rawValue]
  let data=try JSONSerialization.data(withJSONObject:report,options:[.sortedKeys])
  print(String(decoding:data,as:UTF8.self))
 }
}
`;
const swift = join(temporary, "MigrationEvidence.swift");
const view = join(temporary, "MigrationEvidence");
await writeFile(swift, helper);
execFileSync("swiftc", ["-swift-version", "5", "-module-cache-path", cache, "-target", "arm64-apple-macosx13.0", "-parse-as-library", "-module-name", "MigrationEvidence", swift, "-o", view], { env: environment, timeout: 90000, stdio: ["ignore", "pipe", "pipe"] });
const [binary, project] = process.argv.slice(2).map(value => resolve(value));
const processCore = spawn(binary, [], { env: environment, stdio: ["pipe", "pipe", "inherit"] });
const lines = createInterface({ input: processCore.stdout });
async function ask(op, fields = {}) {
  const response = once(lines, "line");
  processCore.stdin.write(JSON.stringify({ op, dir: project, ...fields }) + "\n");
  const value = JSON.parse((await response)[0]);
  assert.equal(value.ok, true, op + ": " + value.error);
  return value;
}
async function review(name, title, diff, button) {
  const config = join(temporary, name + ".json");
  await writeFile(config, JSON.stringify({ title, diff, button, png: join(output, name + ".png") }));
  const answer = JSON.parse(execFileSync(view, [config], { env: environment, timeout: 15000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim());
  assert.deepEqual(answer, { captured: true, clicked: true, response: 1000, textMatched: true });
  return answer;
}
try {
  await ask("open");
  const game = "games/realtime/server/module.go";
  const initial = await ask("read", { path: game });
  const draft = initial.text + "\n";
  await ask("save", { path: game, body: draft, base: initial.key });
  const meta = await readFile(join(project, "studio.json"));
  const rules = await readFile(join(project, "rules/realtime.md"));
  const authorTest = await readFile(join(project, "games/realtime/server/fighter_test.go"));
  const originalAgents = await readFile(join(project, "AGENTS.md"));
  const preview = await ask("migration_preview");
  assert.ok(preview.plan.changes.length);
  const appliedDialog = await review("upgrade", "升级固定 SDK 文件", preview.diff, "应用升级");
  await ask("migration_apply", { base: preview.plan.sourceDigest });
  assert.equal(await readFile(join(project, game), "utf8"), draft);
  assert.notDeepEqual(await readFile(join(project, "AGENTS.md")), originalAgents);
  await readFile(join(project, ".studio-versions/sdk-migration.json"));
  const reversal = await ask("migration_preview");
  assert.equal(reversal.undoAvailable, true);
  const undoDialog = await review("undo", "撤销本次 SDK 固定文件升级", reversal.undoDiff, "确认撤销");
  await ask("migration_undo", { base: reversal.undo.sourceDigest });
  assert.equal(await readFile(join(project, game), "utf8"), draft);
  assert.deepEqual(await readFile(join(project, "studio.json")), meta);
  assert.deepEqual(await readFile(join(project, "rules/realtime.md")), rules);
  assert.deepEqual(await readFile(join(project, "games/realtime/server/fighter_test.go")), authorTest);
  assert.deepEqual(await readFile(join(project, "AGENTS.md")), originalAgents);
  await assert.rejects(readFile(join(project, "SKILL.md")), { code: "ENOENT" });
  await assert.rejects(readFile(join(project, ".studio-versions/sdk-migration.json")), { code: "ENOENT" });
  const result = { passed: true, scope: "actual AppKit migrationDialog from current SDK with actual native core preview/save/apply/undo; separate driver, not the installed SDK or Windows UI", appliedDialog, undoDialog, savedDraft: true, authorFilesPreserved: true, undoLedgerRemoved: true };
  await writeFile(join(output, "result.json"), JSON.stringify(result, null, 2) + "\n");
  process.stdout.write(JSON.stringify(result) + "\n");
} finally {
  processCore.stdin.end();
  await once(processCore, "exit").catch(() => {});
  await rm(temporary, { recursive: true, force: true });
}
