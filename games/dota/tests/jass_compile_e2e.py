import hashlib
import json
import os
from collections import Counter
from pathlib import Path
import re
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/jass'
out.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore

source = AssetStore(root).read(r'scripts\war3map.j')
jass = re.sub(r'\r\n?', '\n', source.decode('latin1'))
nco = re.search(r'(?m)^function NCO [\s\S]*?^endfunction$', jass)[0]
fixture = '''type widget extends handle
type unit extends widget
type unitstate extends handle
type timer extends handle
type trigger extends handle
type boolexpr extends handle
type conditionfunc extends boolexpr
type triggercondition extends handle
type triggeraction extends handle
type event extends handle
native ConvertUnitState takes integer value returns unitstate
native GetUnitState takes unit value, unitstate field returns real
native SetUnitState takes unit value, unitstate field, real amount returns nothing
native I2R takes integer value returns real
native R2I takes real value returns integer
native CreateTimer takes nothing returns timer
native TimerStart takes timer value, real timeout, boolean periodic, code callback returns nothing
native GetExpiredTimer takes nothing returns timer
native DestroyTimer takes timer value returns nothing
native TimerGetElapsed takes timer value returns real
native CreateTrigger takes nothing returns trigger
native Condition takes code callback returns conditionfunc
native TriggerAddCondition takes trigger value, boolexpr condition returns triggercondition
native TriggerAddAction takes trigger value, code action returns triggeraction
native TriggerRegisterTimerEvent takes trigger value, real timeout, boolean periodic returns event
native TriggerEvaluate takes trigger value returns boolean
native GetTriggerEvalCount takes trigger value returns integer
native TriggerExecute takes trigger value returns nothing
native GetTriggeringTrigger takes nothing returns trigger
native GetHandleId takes handle value returns integer
native TriggerSleepAction takes real timeout returns nothing
native WBRecord takes integer value returns nothing
native WBMissingNative takes integer value returns nothing
native toString takes integer value returns nothing
globals
constant unitstate UNIT_STATE_LIFE=ConvertUnitState(0)
constant unitstate UNIT_STATE_MAX_LIFE=ConvertUnitState(1)
constant unitstate UNIT_STATE_MANA=ConvertUnitState(2)
constant unitstate UNIT_STATE_MAX_MANA=ConvertUnitState(3)
integer array WBValues
unit WBHero=null
timer WBTimer=null
trigger WBTrigger=null
integer WBEvalObserved=-1
boolean WBAccept=true
endglobals
function WBIntegerDivision takes nothing returns integer
return -115/16
endfunction
function WBPromotedDivision takes nothing returns real
return 115/16
endfunction
function WBRealDivision takes nothing returns real
return I2R(115)/16
endfunction
function WBQuantizedCompare takes nothing returns boolean
return 1./10+2./10==3./10 and -1.1 < -1.0 and -0.==0.
endfunction
function WBShortCircuit takes nothing returns boolean
return false and 1/0>0
endfunction
function WBNanCompare takes nothing returns boolean
return 0./0.!=0./0. and not (0./0.==0./0.) and not (0./0.<1.)
endfunction
function WBRealBoundary takes nothing returns boolean
return 16777216.+1.==16777216.
endfunction
function WBNull takes nothing returns boolean
return WBHero==null and WBTimer==null
endfunction
function WBZeroDivision takes nothing returns integer
return 1/0
endfunction
function WBArray takes nothing returns integer
local integer array values
set values[8191]=42
return values[0]+values[8191]
endfunction
function WBArrayFailure takes nothing returns nothing
set WBValues[8192]=1
endfunction
function WBNativeFailure takes nothing returns nothing
call WBMissingNative(1)
endfunction
function WBPrototypeFailure takes nothing returns nothing
call toString(1)
endfunction
function WBTimerCallback takes nothing returns nothing
call WBRecord(10)
call NCO(WBHero)
call DestroyTimer(GetExpiredTimer())
endfunction
function WBArmTimer takes nothing returns nothing
set WBTimer=CreateTimer()
call TimerStart(WBTimer,.125,false,function WBTimerCallback)
endfunction
function WBArmStopwatch takes nothing returns nothing
set WBTimer=CreateTimer()
call TimerStart(WBTimer,.5,false,null)
endfunction
function WBClockElapsed takes nothing returns real
return TimerGetElapsed(WBTimer)
endfunction
function WBCondition takes nothing returns boolean
call WBRecord(7)
set WBEvalObserved=GetTriggerEvalCount(GetTriggeringTrigger())
return WBAccept
endfunction
function WBAction takes nothing returns nothing
call WBRecord(8)
call WBRecord(GetHandleId(GetTriggeringTrigger()))
endfunction
function WBArmTrigger takes nothing returns nothing
set WBTrigger=CreateTrigger()
call TriggerAddCondition(WBTrigger,Condition(function WBCondition))
call TriggerAddAction(WBTrigger,function WBAction)
call TriggerRegisterTimerEvent(WBTrigger,.2,false)
endfunction
function WBExplicitEvaluate takes nothing returns integer
call TriggerEvaluate(WBTrigger)
return GetTriggerEvalCount(WBTrigger)
endfunction
function WBExplicitExecute takes nothing returns integer
call TriggerExecute(WBTrigger)
return GetTriggerEvalCount(WBTrigger)
endfunction
function WBChild takes nothing returns nothing
local integer value=2
call WBRecord(1)
call TriggerSleepAction(.1)
call WBRecord(value)
endfunction
function WBParent takes nothing returns nothing
call WBChild()
call WBRecord(3)
endfunction
'''
fixture_path = out / 'fixture.j'
fixture_path.write_bytes((fixture + nco + '\n').encode('latin1'))
compiler = root / 'games/dota/build/jass_compile.py'
fixture_output = out / 'fixture'
command = [sys.executable, '-B', str(compiler), '--source', str(fixture_path), '--output-dir', str(fixture_output)]
subprocess.run(command, check=True)
names = ['typed.json', 'program.json', 'program.mjs']
first = {name: hashlib.sha256((fixture_output / name).read_bytes()).hexdigest() for name in names}
subprocess.run(command, check=True)
assert first == {name: hashlib.sha256((fixture_output / name).read_bytes()).hexdigest() for name in names}
rejections = []
for name, text, expected in [('undefined', 'function WBError takes nothing returns nothing\ncall WBUnknown()\nendfunction\n', 'undefined function WBUnknown'), ('type', 'globals\ninteger WBValue=1.\nendglobals\n', 'cannot assign real to integer'), ('string', 'function WBError takes nothing returns string\nreturn "unterminated\nendfunction\n', 'newline in string')]:
    bad = out / ('bad-' + name + '.j')
    bad.write_text(text)
    result = subprocess.run([sys.executable, '-B', str(compiler), '--source', str(bad), '--output-dir', str(out / ('bad-' + name))], capture_output=True, text=True)
    assert result.returncode != 0 and expected in result.stderr
    rejections.append({'name': name, 'rejected': True, 'diagnostic': expected})
(out / 'rejections.json').write_text(json.dumps(rejections, indent=2) + '\n')
subprocess.run([sys.executable, '-B', str(compiler), '--full-map', '--output-dir', str(root / '.local/dota/jass')], check=True)
program = json.loads((root / '.local/dota/jass/program.json').read_bytes())
assert len([function for function in program['functions'] if function['source'] == 'map']) == 4676
assert len([function for function in program['functions'] if function['source'] == 'map' and function['constant']]) == 80
assert any(function['name'] == 'main' for function in program['functions'])
assert not program['runtimeReady']
assert program['nativeRequirements']
assert len(program['nativeRequirements']) == 558
assert any(b'\xe8\x85\xbe' in value.encode('latin1') for value in program['strings'] if '@IceFrogdev' in value)
subprocess.run(['node', str(root / 'games/dota/tests/jass_execution.mjs'), str(fixture_output / 'program.mjs'), str(out / 'execution-result.json'), str(root / '.local/dota/jass/program.mjs')], check=True)
goja = out / 'goja'
goja.mkdir(parents=True, exist_ok=True)
entry = 'import {createVm,realWord} from ' + json.dumps(str(fixture_output / 'program.mjs')) + ';\n'
entry += 'import {createVm as createOriginalVm} from ' + json.dumps(str(root / '.local/dota/jass/program.mjs')) + ';\n'
entry += '''const check=(condition,name)=>{if(!condition)throw new Error(name);};
const log=[];
const units={};
const vm=createVm({WBRecord:(value)=>log.push(value),GetUnitState:(unit,field)=>({bits:units[unit.id][field.enumValue]}),SetUnitState:(unit,field,value)=>{units[unit.id][field.enumValue]=value.bits;}});
check(vm.invoke("WBIntegerDivision")===-7,"integer division");
check(vm.invoke("WBRealDivision").bits===realWord(7.1875).bits,"binary32 division");
check(vm.invoke("WBQuantizedCompare")===true,"binary32 comparison");
check(vm.invoke("WBNanCompare")===true,"NaN comparison");
check(vm.invoke("WBShortCircuit")===false,"short circuit");
check(vm.invoke("WBArray")===42,"array boundary");
let rejected=false;
try{vm.invoke("WBPrototypeFailure");}catch(error){rejected=/toString/.test(error.message);}
check(rejected,"native rejection");
const hero=vm.allocateHandle("unit",{});
units[hero.id]=[realWord(1).bits,realWord(7500).bits,realWord(1).bits,realWord(1500).bits];
vm.setGlobal("WBHero",hero);
vm.invoke("WBArmTimer");
vm.advanceUs(125000);
check(units[hero.id][0]===realWord(7500).bits,"original NCO");
vm.invoke("WBParent");
const snapshot=vm.snapshot();
const other=createVm({WBRecord:(value)=>log.push(value)});
other.restore(snapshot);
vm.advanceUs(225000);
other.advanceUs(225000);
check(JSON.stringify(vm.snapshot())===JSON.stringify(other.snapshot()),"deterministic restoration");
const original=createOriginalVm({},{initialize:false});
const coverage=original.nativeCoverage();
check(coverage.required.length===558&&coverage.missing.length>400,"full coverage gate");
globalThis.JASS_PROOF={passed:true,integerDivision:-7,realDivisionBits:realWord(7.1875).bits,originalNcoExecuted:true,snapshotReplay:true,requiredNatives:coverage.required.length,missingNatives:coverage.missing.length};
'''
(goja / 'entry.mjs').write_text(entry)
subprocess.run([str(root / 'web/node_modules/.bin/esbuild'), str(goja / 'entry.mjs'), '--bundle', '--format=iife', '--target=es2015', '--minify', '--legal-comments=none', '--log-level=error', '--outfile=' + str(goja / 'program.js')], check=True)
(goja / 'runner.go').write_text('''package main

import (
    "encoding/json"
    "fmt"
    "os"
    "github.com/dop251/goja"
)

func main() {
    data, err := os.ReadFile(os.Args[1])
    if err != nil { panic(err) }
    runtime := goja.New()
    if _, err = runtime.RunString(string(data)); err != nil { panic(err) }
    result, err := json.Marshal(runtime.Get("JASS_PROOF").Export())
    if err != nil { panic(err) }
    fmt.Println(string(result))
}
''')
environment = dict(os.environ)
for key, relative in [('GOCACHE', 'go-build'), ('GOMODCACHE', 'go-mod'), ('GOPATH', 'go-path'), ('GOTMPDIR', 'go-tmp')]:
    directory = root / '.local/dota/cache' / relative
    directory.mkdir(parents=True, exist_ok=True)
    environment[key] = str(directory)
environment.update({'GOTELEMETRY': 'off', 'GOTOOLCHAIN': 'local', 'GOSUMDB': 'off'})
proxy = root / '.local/go-mod/cache/download'
if proxy.is_dir():
    environment['GOPROXY'] = proxy.as_uri() + ',' + environment.get('GOPROXY', 'https://proxy.golang.org')
go_run = subprocess.run(['go', 'run', str(goja / 'runner.go'), str(goja / 'program.js')], cwd=root, env=environment, capture_output=True, text=True)
(goja / 'run.log').write_text(go_run.stdout + go_run.stderr)
assert go_run.returncode == 0, go_run.stderr
goja_result = json.loads(go_run.stdout)
assert goja_result['passed']
(out / 'goja-result.json').write_text(json.dumps(goja_result, indent=2) + '\n')
execution = json.loads((out / 'execution-result.json').read_bytes())
assert execution['passed']
typed = json.loads((root / '.local/dota/jass/typed.json').read_bytes())
statements = Counter(re.findall(r'(?m)^(local|set|call|if|elseif|else|endif|loop|endloop|exitwhen|return)\b', jass))
map_functions = [function for function in program['functions'] if function['source'] == 'map']
direct_native_ids = {instruction[1] for function in map_functions for instruction in function['instructions'] if instruction[0] == 'native'}
direct_native_names = sorted(program['natives'][index]['name'] for index in direct_native_ids)
coverage = json.loads((out / 'native-coverage.json').read_bytes())
inventory = {'generatedBy': 'games/dota/tests/jass_compile_e2e.py', 'source': program['sources'], 'jass': {'bytes': len(source), 'lines': len(jass.split('\n')) - int(jass.endswith('\n')), 'functions': len(map_functions), 'ordinaryFunctions': sum(not function['constant'] for function in map_functions), 'constantFunctions': sum(function['constant'] for function in map_functions), 'statements': dict(statements), 'executableStatements': sum(value for key, value in statements.items() if key not in ['local', 'else', 'endif', 'endloop']), 'statementDefinition': 'set/call/if/elseif/loop/exitwhen/return; excludes declarations and structural delimiters', 'globalTypes': dict(Counter(row['type'] for row in typed['globals'] if row['source'] == 'map'))}, 'nativeDeclarations': len(program['natives']), 'nativeSignatures': {row['name']: row for row in program['natives']}, 'requiredMapNatives': direct_native_names, 'requiredMapNativeCount': len(direct_native_names), 'requiredFullBootstrap': program['nativeRequirements'], 'requiredFullBootstrapCount': len(program['nativeRequirements']), 'nativeAdapterCoverage': coverage, 'scope': 'Static source and typed bytecode requirements. Registered endpoints are not full native-semantic or ability-effect verification.'}
assert inventory['jass']['executableStatements'] == 64788
assert inventory['requiredMapNativeCount'] == 476
(out / 'inventory.json').write_text(json.dumps(inventory, indent=2) + '\n')
result = {'passed': True, 'fixtureDigests': first, 'originalNcoSha256': hashlib.sha256(nco.encode('latin1')).hexdigest(), 'originalMapFunctions': 4676, 'compiledFunctions': len(program['functions']), 'requiredNatives': len(program['nativeRequirements']), 'fullRuntimeReady': program['runtimeReady'], 'execution': execution, 'goja': goja_result}
(out / 'result.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result))
