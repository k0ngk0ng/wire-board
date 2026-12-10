const buffer = new ArrayBuffer(4);
const view = new DataView(buffer);
const copy = (value) => JSON.parse(JSON.stringify(value));
const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const nan = (bits) => (bits & 2147483647) > 2139095040;
const zero = (bits) => (bits & 2147483647) === 0;

export function realWord(value) {
  view.setFloat32(0, value, true);
  const bits = view.getUint32(0, true);
  return { bits: nan(bits) ? 2143289344 : bits };
}

function realNumber(bits) {
  view.setUint32(0, bits, true);
  return view.getFloat32(0, true);
}

function integerCompare(left, right, operator) {
  if (operator === "==") return left === right;
  if (operator === "!=") return left !== right;
  if (operator === "<") return left < right;
  if (operator === "<=") return left <= right;
  if (operator === ">") return left > right;
  if (operator === ">=") return left >= right;
  throw new Error("unknown comparison " + operator);
}

function realCompare(left, right, operator) {
  if (nan(left) || nan(right)) return operator === "!=";
  if (zero(left) && zero(right)) return ["==", "<=", ">="].includes(operator);
  const order = (bits) => (bits & 2147483648 ? ~bits : bits ^ 2147483648) >>> 0;
  return integerCompare(order(left), order(right), operator);
}

export class JassVm {
  constructor(program, native = {}, options = {}) {
    if (program.schema !== 1 || program.abi !== "jass-binary32-words-v1") {
      throw new Error("unsupported JASS program ABI");
    }
    this.program = program;
    this.native = native;
    this.options = options;
    this.functions = new Map(program.functions.map((row) => [row.id, row]));
    this.namedFunctions = new Map(program.functions.map((row) => [row.name, row]));
    this.namedGlobals = new Map(program.globals.map((row) => [row.name, row]));
    this.currentThread = null;
    this.state = {
      digest: program.digest,
      globals: program.globals.map(() => 0),
      arrays: {},
      strings: [null, ...program.strings],
      handles: {},
      enums: {},
      threads: {},
      completed: [],
      queue: [],
      timeUs: 0,
      nextHandle: 1,
      nextThread: 1,
      nextSequence: 1,
      initialized: false,
      initialization: "new",
    };
    for (const row of program.globals) {
      if (row.array) this.state.arrays[row.slot] = {};
    }
    this.stringIds = new Map(this.state.strings.map((value, index) => [value, index]));
    this.core = this.coreNatives();
    if (options.initialize !== false) this.initializeGlobals();
  }

  initializeGlobals() {
    if (this.state.initialization !== "new") throw new Error("JASS globals already initialized or initialization failed");
    this.state.initialization = "running";
    const program = this.program;
    const initial = { id: 0, name: "<globals>", parameters: [], returns: "nothing", locals: [], source: "initializers", instructions: [...program.initializers, ["return", 0, 0]] };
    try {
      this.start(initial, [], {});
      this.state.initialized = true;
      this.state.initialization = "complete";
    } catch (error) {
      this.state.initialization = "failed";
      throw error;
    }
  }

  handleType(type) {
    while (type !== null && type !== undefined) {
      if (type === "handle") return true;
      type = this.program.types[type];
    }
    return false;
  }

  subtype(type, expected) {
    while (type !== null && type !== undefined) {
      if (type === expected) return true;
      type = this.program.types[type];
    }
    return false;
  }

  allocateHandle(type, payload = {}) {
    if (!this.handleType(type)) throw new Error("invalid JASS handle type " + type);
    const id = this.state.nextHandle++;
    this.state.handles[id] = { id, type, payload };
    return this.reference(id);
  }

  reference(id) {
    if (!id) return null;
    const row = this.state.handles[id];
    if (!row) throw new Error("unknown JASS handle " + id);
    const result = { id, type: row.type };
    if (row.payload.enumValue !== undefined) result.enumValue = row.payload.enumValue;
    return result;
  }

  object(reference, type) {
    const row = reference && this.state.handles[reference.id];
    if (!row || !this.subtype(row.type, type)) throw new Error("invalid " + type + " handle");
    return row.payload;
  }

  intern(value) {
    if (value === null) return 0;
    if (!this.stringIds.has(value)) {
      this.stringIds.set(value, this.state.strings.length);
      this.state.strings.push(value);
    }
    return this.stringIds.get(value);
  }

  external(word, type) {
    if (type === "real") return { bits: word >>> 0 };
    if (type === "boolean") return word !== 0;
    if (type === "string") return this.state.strings[word];
    if (type === "code") return word ? { code: word } : null;
    if (type === "nothing") return null;
    if (this.handleType(type)) return this.reference(word);
    return word | 0;
  }

  internal(value, type, label = "native result") {
    if (type === "nothing") return 0;
    if (type === "real") {
      if (!value || !Number.isInteger(value.bits) || value.bits < 0 || value.bits > 4294967295) {
        throw new Error(label + " requires explicit binary32 bits");
      }
      return nan(value.bits) ? 2143289344 : value.bits >>> 0;
    }
    if (type === "boolean") {
      if (typeof value !== "boolean") throw new Error(label + " requires boolean");
      return value ? 1 : 0;
    }
    if (type === "string") {
      if (value !== null && typeof value !== "string") throw new Error(label + " requires string");
      return this.intern(value);
    }
    if (type === "code") {
      if (value === null) return 0;
      if (!value || !this.functions.has(value.code)) throw new Error(label + " requires code reference");
      return value.code;
    }
    if (this.handleType(type)) {
      if (value === null) return 0;
      const row = value && this.state.handles[value.id];
      if (!row || !this.subtype(row.type, type)) throw new Error(label + " requires " + type);
      return row.id;
    }
    if (!Number.isSafeInteger(value) || value < -2147483648 || value > 2147483647) {
      throw new Error(label + " requires int32");
    }
    return value | 0;
  }

  getGlobal(name) {
    const row = this.namedGlobals.get(name);
    if (!row || row.array) throw new Error("unknown scalar global " + name);
    return this.external(this.state.globals[row.slot], row.type);
  }

  setGlobal(name, value) {
    const row = this.namedGlobals.get(name);
    if (!row || row.array || row.constant) throw new Error("invalid global assignment " + name);
    this.state.globals[row.slot] = this.internal(value, row.type, name);
  }

  frame(fn, values) {
    const locals = fn.locals.map(() => 0);
    const arrays = {};
    fn.locals.forEach((row) => {
      if (row.array) arrays[row.slot] = {};
    });
    values.forEach((value, index) => {
      locals[index] = value;
    });
    const result = { functionId: fn.id, pc: 0, stack: [], locals, arrays, line: fn.line ?? 0 };
    if (!fn.id) result.inline = fn;
    return result;
  }

  frameFunction(frame) {
    return frame.inline ?? this.functions.get(frame.functionId);
  }

  start(fn, values, context) {
    const thread = { id: this.state.nextThread++, frames: [this.frame(fn, values)], context: copy(context), status: "running", result: 0, returns: fn.returns };
    this.state.threads[thread.id] = thread;
    this.run(thread);
    return thread;
  }

  invoke(name, values = [], context = {}) {
    if (!this.state.initialized) throw new Error("JASS globals have not been initialized");
    const fn = this.namedFunctions.get(name);
    if (!fn || values.length !== fn.parameters.length) throw new Error("invalid JASS invocation " + name);
    const words = values.map((value, index) => this.internal(value, fn.parameters[index].type, name));
    const thread = this.start(fn, words, context);
    if (thread.status === "sleeping") return { suspended: true, thread: thread.id };
    return this.external(thread.result, fn.returns);
  }

  failure(message, thread = this.currentThread) {
    const frame = thread?.frames[thread.frames.length - 1];
    const fn = frame && this.frameFunction(frame);
    const error = new Error(message + (fn ? " in " + fn.name + " at " + fn.source + ":" + frame.line : ""));
    error.jassTrace = fn ? { function: fn.name, source: fn.source, line: frame.line } : null;
    return error;
  }

  schedule(atUs, task) {
    if (!Number.isSafeInteger(atUs) || atUs < this.state.timeUs) throw this.failure("invalid JASS deadline");
    this.state.queue.push({ ...task, atUs, sequence: this.state.nextSequence++ });
  }

  secondsToUs(value) {
    const result = Math.round(realNumber(value.bits) * 1000000);
    if (!Number.isSafeInteger(result) || result < 0) throw this.failure("invalid JASS timer duration");
    return result;
  }

  callCode(value, context) {
    const fn = value && this.functions.get(value.code);
    if (!fn || fn.parameters.length) throw this.failure("invalid JASS callback code");
    return this.start(fn, [], context);
  }

  evaluateTrigger(reference, context, event=false) {
    const trigger = this.object(reference, "trigger");
    if(event)trigger.evaluations++;
    const active = { ...context, triggeringTrigger: reference };
    for (const condition of trigger.conditions) {
      const thread = this.callCode(this.object(condition, "boolexpr").callback, active);
      if (thread.status !== "done") throw this.failure("trigger condition cannot suspend");
      if (!thread.result) return false;
    }
    return true;
  }

  executeTrigger(reference, context) {
    const trigger = this.object(reference, "trigger");
    trigger.executions++;
    const instructions = trigger.actions.map((action) => ["call", this.object(action, "triggeraction").callback.code, 0, 0]);
    instructions.push(["return", 0, 0]);
    this.start({ id: 0, name: "<trigger-actions>", parameters: [], returns: "nothing", locals: [], source: "native:TriggerExecute", instructions }, [], { ...context, triggeringTrigger: reference });
  }

  coreNatives() {
    const context = () => this.currentThread?.context ?? {};
    const core = {
      I2R: (value) => realWord(value),
      R2I: (value) => {
        const integer = Math.trunc(realNumber(value.bits));
        if (!Number.isSafeInteger(integer) || integer < -2147483648 || integer > 2147483647) throw this.failure("R2I outside int32");
        return integer | 0;
      },
      GetHandleId: (value) => value?.id ?? 0,
      TriggerSleepAction: (value) => ({ suspendUs: this.secondsToUs(value) }),
      ExecuteFunc: (name) => {
        const fn = this.namedFunctions.get(name);
        if (!fn || fn.parameters.length) throw this.failure("unknown ExecuteFunc target " + name);
        this.start(fn, [], context());
      },
      CreateTimer: () => this.allocateHandle("timer", { active: false, generation: 0, elapsedUs: 0 }),
      TimerStart: (reference, timeout, periodic, callback) => {
        const timer = this.object(reference, "timer");
        if (callback && !this.functions.has(callback.code)) throw this.failure("invalid timer callback");
        const duration = Math.max(this.options.minimumTimerUs ?? 1, this.secondsToUs(timeout));
        Object.assign(timer, { active: true, paused: false, startUs: this.state.timeUs, durationUs: duration, periodic, callback, generation: timer.generation + 1, elapsedUs: 0 });
        this.schedule(this.state.timeUs + duration, { kind: "timer", handle: reference.id, generation: timer.generation });
      },
      DestroyTimer: (reference) => {
        const timer = this.object(reference, "timer");
        timer.active = false;
        timer.generation++;
        timer.destroyed = true;
      },
      GetExpiredTimer: () => context().expiredTimer ?? null,
      TimerGetElapsed: (reference) => {
        const timer = this.object(reference, "timer");
        return realWord((timer.active && !timer.paused ? this.state.timeUs - timer.startUs : timer.elapsedUs) / 1000000);
      },
      TimerGetRemaining: (reference) => {
        const timer = this.object(reference, "timer");
        const elapsed = timer.active && !timer.paused ? this.state.timeUs - timer.startUs : timer.elapsedUs;
        return realWord(Math.max(0, (timer.durationUs ?? 0) - elapsed) / 1000000);
      },
      TimerGetTimeout: (reference) => realWord((this.object(reference, "timer").durationUs ?? 0) / 1000000),
      PauseTimer: (reference) => {
        const timer = this.object(reference, "timer");
        if (!timer.active || timer.paused) return;
        timer.elapsedUs = this.state.timeUs - timer.startUs;
        timer.paused = true;
        timer.generation++;
      },
      ResumeTimer: (reference) => {
        const timer = this.object(reference, "timer");
        if (!timer.active || !timer.paused) return;
        timer.startUs = this.state.timeUs - timer.elapsedUs;
        timer.paused = false;
        timer.generation++;
        this.schedule(this.state.timeUs + timer.durationUs - timer.elapsedUs, { kind: "timer", handle: reference.id, generation: timer.generation });
      },
      CreateTrigger: () => this.allocateHandle("trigger", { conditions: [], actions: [], enabled: true, destroyed: false, evaluations: 0, executions: 0 }),
      Condition: (callback) => this.allocateHandle("conditionfunc", { callback }),
      Filter: (callback) => this.allocateHandle("filterfunc", { callback }),
      TriggerAddCondition: (reference, condition) => {
        this.object(reference, "trigger").conditions.push(condition);
        return this.allocateHandle("triggercondition", { trigger: reference.id, condition });
      },
      TriggerAddAction: (reference, callback) => {
        const action = this.allocateHandle("triggeraction", { callback });
        this.object(reference, "trigger").actions.push(action);
        return action;
      },
      TriggerRegisterTimerEvent: (reference, timeout, periodic) => {
        this.object(reference, "trigger");
        const durationUs = Math.max(this.options.minimumTimerUs ?? 1, this.secondsToUs(timeout));
        const event = this.allocateHandle("event", { trigger: reference.id, periodic, durationUs });
        this.schedule(this.state.timeUs + durationUs, { kind: "trigger", handle: event.id });
        return event;
      },
      TriggerEvaluate: (reference) => this.evaluateTrigger(reference, context()),
      TriggerExecute: (reference) => this.executeTrigger(reference, context()),
      GetTriggeringTrigger: () => context().triggeringTrigger ?? null,
      GetTriggerEvalCount: (reference) => this.object(reference, "trigger").evaluations,
      GetTriggerExecCount: (reference) => this.object(reference, "trigger").executions,
      EnableTrigger: (reference) => { this.object(reference, "trigger").enabled = true; },
      DisableTrigger: (reference) => { this.object(reference, "trigger").enabled = false; },
      IsTriggerEnabled: (reference) => this.object(reference, "trigger").enabled,
      DestroyTrigger: (reference) => { this.object(reference, "trigger").destroyed = true; },
    };
    return core;
  }

  enumNative(row) {
    return row.name.startsWith("Convert") && row.parameters.length === 1 && row.parameters[0].type === "integer" && this.handleType(row.returns);
  }

  nativeCoverage() {
    const declarations = new Map(this.program.natives.map((row) => [row.name, row]));
    const supported = (name) => (owns(this.native, name) && typeof this.native[name] === "function") || (owns(this.core, name) && typeof this.core[name] === "function") || this.enumNative(declarations.get(name));
    return { required: this.program.nativeRequirements, registered: this.program.nativeRequirements.filter(supported), missing: this.program.nativeRequirements.filter((name) => !supported(name)), runtimeReady: false, scope: "Native registration; complete native semantics and ability effects require separate replay validation." };
  }

  requireNativeCoverage() {
    const coverage = this.nativeCoverage();
    if (coverage.missing.length) {
      const error = new Error("JASS native coverage missing " + coverage.missing.length + ": " + coverage.missing.slice(0, 12).join(", "));
      error.missingNatives = coverage.missing;
      throw error;
    }
    return coverage;
  }

  callNative(row, words) {
    try {
      return this.callNativeValue(row, words);
    } catch (error) {
      throw error.jassTrace ? error : this.failure(row.name + ": " + error.message);
    }
  }

  callNativeValue(row, words) {
    const values = words.map((word, index) => this.external(word, row.parameters[index].type));
    let value;
    if (owns(this.native, row.name) && typeof this.native[row.name] === "function") value = this.native[row.name].apply(this, values);
    else if (owns(this.core, row.name) && typeof this.core[row.name] === "function") value = this.core[row.name](...values);
    else if (this.enumNative(row)) {
      const key = row.returns + ":" + values[0];
      if (!this.state.enums[key]) this.state.enums[key] = this.allocateHandle(row.returns, { enumValue: values[0] }).id;
      value = this.reference(this.state.enums[key]);
    } else throw this.failure("unregistered native " + row.name);
    if (row.name === "TriggerSleepAction") return value;
    return this.internal(value === undefined && row.returns === "nothing" ? null : value, row.returns, row.name);
  }

  run(thread) {
    const previous = this.currentThread;
    this.currentThread = thread;
    let remaining = this.options.instructionBudget ?? 1000000;
    try {
      thread.status = "running";
      while (thread.frames.length && thread.status === "running") {
        if (--remaining < 0) throw this.failure("JASS instruction budget exceeded", thread);
        const frame = thread.frames[thread.frames.length - 1];
        const fn = this.frameFunction(frame);
        const instruction = fn.instructions[frame.pc++];
        if (!instruction) throw this.failure("JASS instruction pointer outside function", thread);
        const op = instruction[0];
        frame.line = instruction[instruction.length - 1];
        const stack = frame.stack;
        const pop = () => {
          if (!stack.length) throw this.failure("JASS operand stack underflow", thread);
          return stack.pop();
        };
        if (op === "const" || op === "code") stack.push(instruction[1]);
        else if (op === "get" || op === "set") {
          const values = instruction[1] === "global" ? this.state.globals : frame.locals;
          if (op === "get") stack.push(values[instruction[2]]);
          else values[instruction[2]] = pop();
        } else if (op === "getarray" || op === "setarray") {
          const value = op === "setarray" ? pop() : 0;
          const index = pop();
          if (!Number.isInteger(index) || index < 0 || index >= 8192) throw this.failure("JASS array index " + index + " outside 0..8191", thread);
          const arrays = instruction[1] === "global" ? this.state.arrays : frame.arrays;
          const array = arrays[instruction[2]];
          if (op === "getarray") stack.push(array[index] ?? 0);
          else if (value === 0) delete array[index];
          else array[index] = value;
        } else if (op === "i2r") stack.push(realWord(pop()).bits);
        else if (op === "ineg") stack.push(-pop() | 0);
        else if (op === "rneg") stack.push((pop() ^ 2147483648) >>> 0);
        else if (op === "not") stack.push(pop() ? 0 : 1);
        else if (["iadd", "isub", "imul", "idiv"].includes(op)) {
          const right = pop(), left = pop();
          if (op === "idiv" && (right === 0 || (left === -2147483648 && right === -1))) throw this.failure("invalid JASS integer division", thread);
          stack.push(op === "iadd" ? (left + right) | 0 : op === "isub" ? (left - right) | 0 : op === "imul" ? Math.imul(left, right) : Math.trunc(left / right) | 0);
        } else if (["radd", "rsub", "rmul", "rdiv"].includes(op)) {
          const right = realNumber(pop()), left = realNumber(pop());
          stack.push(realWord(op === "radd" ? left + right : op === "rsub" ? left - right : op === "rmul" ? left * right : left / right).bits);
        } else if (op === "concat") {
          const right = this.state.strings[pop()] ?? "";
          const left = this.state.strings[pop()] ?? "";
          stack.push(this.intern(left + right));
        } else if (op === "compare") {
          const right = pop(), left = pop();
          stack.push((instruction[1] === "real" ? realCompare(left, right, instruction[2]) : integerCompare(left, right, instruction[2])) ? 1 : 0);
        } else if (op === "pop") pop();
        else if (op === "jump") frame.pc = instruction[1];
        else if (op === "jfalse" || op === "jtrue") {
          const value = pop();
          if ((op === "jfalse" && value === 0) || (op === "jtrue" && value !== 0)) frame.pc = instruction[1];
        } else if (op === "jdebug") {
          if (!this.options.debug) frame.pc = instruction[1];
        } else if (op === "call" || op === "native") {
          const count = instruction[2];
          const words = stack.splice(stack.length - count, count);
          if (op === "call") {
            const target = this.functions.get(instruction[1]);
            thread.frames.push(this.frame(target, words));
          } else {
            const row = this.program.natives[instruction[1]];
            const value = this.callNative(row, words);
            if (row.name === "TriggerSleepAction") {
              thread.status = "sleeping";
              this.schedule(this.state.timeUs + value.suspendUs, { kind: "thread", thread: thread.id });
            } else if (row.returns !== "nothing") stack.push(value);
          }
        } else if (op === "return") {
          const value = instruction[1] ? pop() : 0;
          thread.frames.pop();
          if (thread.frames.length && fn.returns !== "nothing") thread.frames[thread.frames.length - 1].stack.push(value);
          else if (!thread.frames.length) thread.result = value;
        } else throw this.failure("unknown JASS instruction " + op, thread);
      }
      if (!thread.frames.length) {
        thread.status = "done";
        delete this.state.threads[thread.id];
        this.state.completed.push({ thread: thread.id, result: thread.result, returns: thread.returns });
        if (this.state.completed.length > 64) this.state.completed.shift();
      }
    } catch (error) {
      thread.status = "failed";
      throw error;
    } finally {
      this.currentThread = previous;
    }
  }

  advanceUs(nowUs) {
    if (!Number.isSafeInteger(nowUs) || nowUs < this.state.timeUs) throw new Error("JASS clock must be ordered integer microseconds");
    let events = this.options.eventBudget ?? 100000;
    for (;;) {
      this.state.queue.sort((left, right) => left.atUs - right.atUs || left.sequence - right.sequence);
      if (!this.state.queue.length || this.state.queue[0].atUs > nowUs) break;
      if (--events < 0) throw this.failure("JASS event budget exceeded");
      const task = this.state.queue.shift();
      this.state.timeUs = task.atUs;
      if (task.kind === "thread") {
        const thread = this.state.threads[task.thread];
        if (thread?.status === "sleeping") this.run(thread);
      } else if (task.kind === "timer") {
        const reference = this.reference(task.handle);
        const timer = this.object(reference, "timer");
        if (!timer.active || timer.paused || timer.generation !== task.generation) continue;
        timer.elapsedUs = timer.durationUs;
        if (timer.periodic) {
          timer.startUs = this.state.timeUs;
          this.schedule(this.state.timeUs + timer.durationUs, task);
        } else timer.active = false;
        if (timer.callback) this.callCode(timer.callback, { expiredTimer: reference });
      } else if (task.kind === "trigger") {
        const event = this.object(this.reference(task.handle), "event");
        const reference = this.reference(event.trigger);
        const trigger = this.object(reference, "trigger");
        if (trigger.destroyed) continue;
        if (event.periodic) this.schedule(this.state.timeUs + event.durationUs, { kind: "trigger", handle: task.handle });
        if (trigger.enabled && this.evaluateTrigger(reference, {},true)) this.executeTrigger(reference, {});
      } else throw new Error("unknown JASS scheduled task");
    }
    this.state.timeUs = nowUs;
  }

  snapshot() {
    if (this.currentThread) throw new Error("cannot checkpoint a running JASS native call");
    return copy(this.state);
  }

  restore(snapshot) {
    if (!snapshot || snapshot.digest !== this.program.digest || typeof snapshot.initialized !== "boolean" || !Number.isSafeInteger(snapshot.timeUs) || snapshot.timeUs < 0 || !Array.isArray(snapshot.globals) || snapshot.globals.length !== this.program.globals.length || !Array.isArray(snapshot.queue) || !snapshot.threads || !snapshot.handles || !Array.isArray(snapshot.strings)) {
      throw new Error("invalid JASS checkpoint or program digest");
    }
    this.state = copy(snapshot);
    this.stringIds = new Map(this.state.strings.map((value, index) => [value, index]));
  }
}
