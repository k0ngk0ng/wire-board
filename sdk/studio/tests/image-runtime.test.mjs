import assert from "node:assert/strict";
import { readFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import test from "node:test";

const source = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");

test("trusted fluency host and frontend are sealed into the verifier image", () => {
  for (const [from, to] of [
    ["artifacts/studio-fluency-host", "/kit/fluency-host"],
    ["artifacts/studio-fluency-web", "/kit/fluency-web"],
  ]) {
    const instruction = "COPY " + from + " " + to;
    assert.ok(source.split("\n").includes(instruction), instruction);
    assert.ok(source.indexOf(instruction) < source.indexOf("USER 10001:10001"));
  }
  assert.ok(!source.includes("COPY /input"));
  assert.match(source, /ENTRYPOINT \["node","\/kit\/tool\/build\.mjs"\]/);
});

const stageFailureScenarios = [
  "umask077 makes license or Node types unreadable to the verifier",
  "private staged directories cannot be traversed by uid10001",
  "helper loses execution or ordinary files retain execution",
  "permission normalization changes author files or private caches",
  "unselected author material enters the public build context",
  "offline stage fixture invokes real build tools or network",
  "stage writes outside the fixture workspace",
  "a staged symbolic link changes a source file during chmod",
];

const stageFixture = String.raw`
from pathlib import Path
import hashlib
import importlib.util
import io
import json
import os
import stat
import sys

module_path=Path(sys.argv[1])
area=Path(sys.argv[2])
mask=int(sys.argv[3],8)
linked=sys.argv[4]=="linked"
os.umask(mask)
root=area/'repository'
root.mkdir()
files={
 'go.mod':b'module fixture', 'go.sum':b'', 'LICENSE':b'fixture license',
 'web/package.json':b'{}','web/package-lock.json':b'{}','web/tsconfig.json':b'{}',
 'sdk/game-version.ts':b'export const version = 1;',
 'sdk/studio/Dockerfile':b'FROM scratch',
 'internal/gameapi/module.go':b'package gameapi',
 'web/src/module.ts':b'export const value = 1;',
 'web/src/tool.mjs':b'export const tool = 1;',
 'web/src/omitted.png':b'ignored public artwork',
 'sdk/studio/build/build.mjs':b'export const build = 1;',
 'author-project/private.txt':b'author private material',
}
resources={}
for name in ['fc','md']:
 path='web/src/controllers/assets/'+name+'-controller.svg'
 value=('<svg>'+name+'</svg>').encode()
 files[path]=value
 resources[path]={'bytes':len(value),'sha256':hashlib.sha256(value).hexdigest()}
files['assets/resources.json']=json.dumps({'files':resources}).encode()
for name,value in files.items():
 path=root/name
 path.parent.mkdir(parents=True,exist_ok=True)
 path.write_bytes(value)
(root/'web/src/tool.mjs').chmod(0o700)
(root/'author-project').chmod(0o700)
(root/'author-project/private.txt').chmod(0o600)
for path in [root/'.local/_common/studio/tmp/trusted-helper-cache',root/'.local/_common/studio/tmp/trusted-helper-cache/go',root/'.local/_common/studio/tmp/trusted-helper-cache/gopath',root/'.local/_common/studio/tmp/trusted-helper-cache/tmp']:
 path.mkdir(parents=True,exist_ok=True)
 path.chmod(0o700)
source_modes={name:stat.S_IMODE((root/name).stat().st_mode) for name in files}
source_directory_modes={str(path.relative_to(root)):stat.S_IMODE(path.stat().st_mode) for path in root.rglob('*') if path.is_dir()}
cache=root/'.local/_common/studio/tmp/private-modules'
cache.mkdir(parents=True)
cache.chmod(0o700)
secret=cache/'private-cache'
secret.write_bytes(b'private cache')
secret.chmod(0o600)
os.environ['GOMODCACHE']=str(cache)
spec=importlib.util.spec_from_file_location('stage_fixture',module_path)
image=importlib.util.module_from_spec(spec)
spec.loader.exec_module(image)
image.ROOT=root
commands=[]
requests=[]
context=root/'.local/_common/studio/tmp/public-context'
context.mkdir(parents=True)
def run(command,**options):
 commands.append(command)
 assert options.get('check') is True
 assert Path(options['cwd'])==root
 if command[0]=='go':
  assert '-buildvcs=false' in command
  target=Path(command[command.index('-o')+1])
  target.write_bytes(b'\x7fELFfixture')
  target.chmod(0o700)
 elif command[0]=='node':
  target=Path(command[-1])
  target.mkdir(parents=True)
  (target/'index.html').write_bytes(b'<main>fixture</main>')
  (target/'fluency-entry.js').write_bytes(b'fixture')
  if linked:(target/'source-link').symlink_to(root/'author-project/private.txt')
 else:raise AssertionError('unexpected real tool')
def fetch(url,**options):
 requests.append({'timeout':options['timeout']})
 return io.BytesIO(b'fixture node types archive')
image.subprocess.run=run
image.urlopen=fetch
writes=[]
def audit(event,args):
 path=None
 if event=='open' and isinstance(args[0],(str,bytes)) and args[2]&(os.O_WRONLY|os.O_RDWR|os.O_CREAT|os.O_TRUNC|os.O_APPEND):path=args[0]
 elif event in ['os.mkdir','os.chmod','os.utime']:path=args[0]
 elif event=='os.symlink':path=args[1]
 if path is not None and isinstance(path,(str,bytes)):
  target=Path(os.fsdecode(path)).resolve()
  assert target.is_relative_to(root),'stage attempted write outside its workspace'
  writes.append(str(target.relative_to(root)))
sys.addaudithook(audit)
error=None
try:image.stage(context)
except Exception as failure:error=type(failure).__name__+': '+str(failure)
rows={str(path.relative_to(context)): {'mode':stat.S_IMODE(path.stat().st_mode),'directory':path.is_dir(),'linked':path.is_symlink()} for path in context.rglob('*')}
rows['.']={'mode':stat.S_IMODE(context.stat().st_mode),'directory':True,'linked':False}
unchanged=all(stat.S_IMODE((root/name).stat().st_mode)==mode for name,mode in source_modes.items()) and all(stat.S_IMODE((root/name).stat().st_mode)==mode for name,mode in source_directory_modes.items())
print(json.dumps({'error':error,'rows':rows,'sourceUnchanged':unchanged,'privateModuleMode':stat.S_IMODE(cache.stat().st_mode),'privateCacheMode':stat.S_IMODE(secret.stat().st_mode),'privateHelperCacheModes':[stat.S_IMODE(path.stat().st_mode) for path in (root/'.local/_common/studio/tmp/trusted-helper-cache').rglob('*') if path.is_dir()],'commands':[row[0] for row in commands],'requests':requests,'writesWithinWorkspace':len(writes)>0,'authorCopied':(context/'author-project').exists(),'ignoredArtworkCopied':(context/'web/src/omitted.png').exists()}))
`;

function stageWithUmask(mask, linked = false) {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const parent = join(root, ".local/_common/studio/tmp");
  mkdirSync(parent, { recursive: true });
  const area = mkdtempSync(join(parent, "image-stage-test-"));
  try {
    const result = spawnSync("python3", ["-B", "-c", stageFixture, fileURLToPath(new URL("../image.py", import.meta.url)), area, mask.toString(8), linked ? "linked" : "plain"], {
      encoding: "utf8",
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", TMPDIR: area },
      timeout: 15000,
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  } finally {
    rmSync(area, { recursive: true, force: true });
  }
}

for (const mask of [0o022, 0o077]) {
  test("actual image stage keeps public permissions under umask" + mask.toString(8), (t) => {
    assert.equal(stageFailureScenarios.length, 8);
    const result = stageWithUmask(mask);
    t.diagnostic(JSON.stringify(result));
    assert.equal(result.error, null);
    for (const [name, row] of Object.entries(result.rows)) {
      assert.equal(row.linked, false, name);
      assert.equal(row.mode, row.directory || name === "artifacts/studio-fluency-host" ? 0o755 : 0o644, name);
    }
    assert.equal(result.rows.LICENSE.mode, 0o644);
    assert.equal(result.rows["sdk/studio/build/node-types.tgz"].mode, 0o644);
    assert.equal(result.sourceUnchanged, true);
    assert.equal(result.privateModuleMode, 0o700);
    assert.equal(result.privateCacheMode, 0o600);
    for (const mode of result.privateHelperCacheModes) assert.equal(mode, 0o700);
    assert.deepEqual(result.commands, ["go", "node"]);
    assert.deepEqual(result.requests, [{ timeout: 45 }]);
    assert.equal(result.writesWithinWorkspace, true);
    assert.equal(result.authorCopied, false);
    assert.equal(result.ignoredArtworkCopied, false);
  });
}

test("actual image stage rejects links before changing source permissions", () => {
  const result = stageWithUmask(0o077, true);
  assert.match(result.error, /symbolic link/);
  assert.equal(result.sourceUnchanged, true);
  assert.equal(result.privateModuleMode, 0o700);
  assert.equal(result.privateCacheMode, 0o600);
});
