import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const { createVm, realWord } = await import(pathToFileURL(process.argv[2]).href);
const output = process.argv[3];
await mkdir(dirname(output), { recursive: true });
const environment = (wrongReturn = false) => {
  const log = [];
  const units = {};
  let vm;
  const native = {
    WBRecord: (value) => log.push(value),
    GetUnitState: (unit, field) => wrongReturn ? 7 : ({ bits: units[unit.id][field.enumValue] }),
    SetUnitState: (unit, field, value) => {
      units[unit.id][field.enumValue] = value.bits;
    },
  };
  vm = createVm(native);
  return { vm, log, units };
};
const numeric = environment();
assert.equal(numeric.vm.invoke("WBIntegerDivision"), -7);
assert.equal(numeric.vm.invoke("WBPromotedDivision").bits, realWord(7).bits);
assert.equal(numeric.vm.invoke("WBRealDivision").bits, realWord(7.1875).bits);
assert.equal(numeric.vm.invoke("WBQuantizedCompare"), true);
assert.equal(numeric.vm.invoke("WBShortCircuit"), false);
assert.equal(numeric.vm.invoke("WBNanCompare"), true);
assert.equal(numeric.vm.invoke("WBRealBoundary"), true);
assert.equal(numeric.vm.invoke("WBNull"), true);
assert.throws(() => numeric.vm.invoke("WBZeroDivision"), /division.*WBZeroDivision/i);
assert.equal(numeric.vm.invoke("WBArray"), 42);
assert.throws(() => numeric.vm.invoke("WBArrayFailure"), /array.*8192/i);
assert.throws(() => numeric.vm.invoke("WBNativeFailure"), /WBMissingNative.*WBNativeFailure/i);
assert.throws(() => numeric.vm.invoke("WBPrototypeFailure"), /toString.*WBPrototypeFailure/i);
assert.ok(numeric.vm.nativeCoverage().missing.includes("toString"));
const invalidNative = environment(true);
const invalidUnit = invalidNative.vm.allocateHandle("unit", {});
assert.throws(() => invalidNative.vm.invoke("NCO", [invalidUnit]), /GetUnitState.*NCO/);

const timer = environment();
const hero = timer.vm.allocateHandle("unit", { fixture: true });
timer.units[hero.id] = [realWord(5).bits, realWord(7500).bits, realWord(1).bits, realWord(1500).bits];
timer.vm.setGlobal("WBHero", hero);
timer.vm.invoke("WBArmTimer");
timer.vm.advanceUs(124999);
assert.deepEqual(timer.log, []);
const saved = timer.vm.snapshot();
const resumed = environment();
resumed.units[hero.id] = [...timer.units[hero.id]];
resumed.vm.restore(saved);
assert.throws(() => resumed.vm.restore({ ...saved, digest: "foreign" }), /checkpoint|digest/);
timer.vm.advanceUs(125000);
resumed.vm.advanceUs(125000);
assert.deepEqual(timer.log, [10]);

const stopwatch = environment();
stopwatch.vm.invoke("WBArmStopwatch");
stopwatch.vm.advanceUs(100000);
assert.equal(stopwatch.vm.invoke("WBClockElapsed").bits, realWord(.1).bits);
stopwatch.vm.advanceUs(500000);
assert.equal(stopwatch.vm.invoke("WBClockElapsed").bits, realWord(.5).bits);
assert.deepEqual(resumed.log, timer.log);
assert.deepEqual(resumed.units, timer.units);
assert.equal(timer.units[hero.id][0], realWord(7500).bits);
assert.equal(timer.units[hero.id][2], realWord(1500).bits);
assert.deepEqual(resumed.vm.snapshot(), timer.vm.snapshot());
timer.vm.advanceUs(1000000);
assert.deepEqual(timer.log, [10]);

const trigger = environment();
trigger.vm.invoke("WBArmTrigger");
assert.equal(trigger.vm.object(trigger.vm.getGlobal("WBTrigger"),"trigger").evaluations,0);
assert.equal(trigger.vm.invoke("WBExplicitEvaluate"),0);
assert.equal(trigger.vm.getGlobal("WBEvalObserved"),0);
assert.deepEqual(trigger.log,[7]);trigger.log.length=0;
trigger.vm.advanceUs(199999);
assert.deepEqual(trigger.log, []);
const beforeTrigger=trigger.vm.snapshot(),triggerReplay=environment();triggerReplay.vm.restore(beforeTrigger);
trigger.vm.advanceUs(200000);
triggerReplay.vm.advanceUs(200000);
assert.deepEqual(trigger.log, [7, 8, trigger.vm.getGlobal("WBTrigger").id]);
assert.equal(trigger.vm.getGlobal("WBEvalObserved"),1);
assert.deepEqual(triggerReplay.vm.snapshot(),trigger.vm.snapshot());
assert.equal(trigger.vm.invoke("WBExplicitEvaluate"),1);
assert.equal(trigger.vm.getGlobal("WBEvalObserved"),1);
assert.equal(trigger.vm.invoke("WBExplicitExecute"),1);
const rejected=environment();rejected.vm.invoke("WBArmTrigger");rejected.vm.setGlobal("WBAccept",false);rejected.vm.advanceUs(200000);
assert.deepEqual(rejected.log,[7]);assert.equal(rejected.vm.getGlobal("WBEvalObserved"),1);

const sleep = environment();
sleep.vm.invoke("WBParent");
assert.deepEqual(sleep.log, [1]);
sleep.vm.advanceUs(99999);
assert.deepEqual(sleep.log, [1]);
const checkpoint = sleep.vm.snapshot();
const clone = environment();
clone.vm.restore(checkpoint);
sleep.vm.advanceUs(100000);
clone.vm.advanceUs(100000);
assert.deepEqual(sleep.log, [1, 2, 3]);
assert.deepEqual(clone.log, [2, 3]);
assert.deepEqual(clone.vm.snapshot(), sleep.vm.snapshot());

const original = await import(pathToFileURL(process.argv[4]).href);
const incomplete = original.createVm({}, { initialize: false });
assert.equal(incomplete.snapshot().initialized, false);
const nativeCoverage = incomplete.nativeCoverage();
assert.equal(nativeCoverage.required.length, 558);
assert.ok(nativeCoverage.missing.length > 400);
assert.throws(() => incomplete.requireNativeCoverage(), /native coverage/);
assert.equal(incomplete.snapshot().initialized, false);

const result = {
  passed: true,
  integerDivision: -7,
  integerPromotionBits: realWord(7).bits,
  realDivisionBits: realWord(7.1875).bits,
  quantizedComparisons: true,
  unknownNativeRejected: true,
  arrayBoundaryVerified: true,
  originalNcoExecuted: true,
  timerDeadlineUs: 125000,
  triggerCallbacks: true,
  explicitEvaluationDoesNotIncrement:true,
  eventIncrementBeforeCondition:true,
  rejectedEventStillCounted:true,
  eventCountRestored:true,
  sleepingStackRestored: true,
  replayIdentical: true,
  fullRequiredNatives: nativeCoverage.required.length,
  fullMissingNatives: nativeCoverage.missing.length,
  incompleteBootstrapRejected: true,
};
await writeFile(output, `${JSON.stringify(result, null, 2)}\n`);
await writeFile(join(dirname(output), "native-coverage.json"), `${JSON.stringify(nativeCoverage, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(result)}\n`);
