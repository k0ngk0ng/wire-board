import { createRoot } from "react-dom/client";
import template from "../starters/realtime/web/module";
import type { NetworkView } from "../starters/realtime/web/scene";
import type { BoardProps } from "../../../web/src/game-api/module";

type Paint = { epoch: string; frame: number; pixel: number; atMS: number; rafUS: number | null };
type Reply = { session: number; frame: number; needSync: boolean; view: { epoch: string; frame: number; position: number[] } };
type Snapshot = { version: number; data: { checkpoint: unknown; view: NetworkView } };
type Pending = { resolve: (value: Snapshot) => void; reject: (reason: Error) => void; value: Snapshot };
type Runtime = typeof globalThis & { Go: new () => { importObject: WebAssembly.Imports; run: (instance: WebAssembly.Instance) => Promise<void> }; studioClientRules: (request: string) => string };

const runtime = globalThis as Runtime;
const mode = new URLSearchParams(location.search).get("mode") ?? "transient";
const trace = {
  requests: [] as { epoch: string; atMS: number; ordinal: number }[],
  rules: [] as { op: unknown; session: unknown; frame: unknown; buttons: unknown; epoch?: string; atMS: number; needSync?: boolean }[],
  inputs: [] as Record<string, unknown>[],
  paints: [] as Paint[],
  ready: [] as { epoch: string; paint?: Paint; atMS: number }[],
  failures: [] as string[],
  native: [] as { type: string; trusted: boolean; code?: string; pointerType?: string }[],
  runtimeErrors: [] as string[],
};
let generation = 1;
let version = 1;
let authorityFrame = 0;
let latest: Reply | undefined;
let activeRAF: number | null = null;
let mounted = true;
let paused = false;
let timer: ReturnType<typeof setInterval> | undefined;
let pending: Pending[] = [];
let data: NetworkView;
const root = createRoot(document.getElementById("root")!);
const now = () => Math.round(performance.now());
const epoch = () => "lifecycle-" + generation;
const checkpoint = () => ({ epoch: epoch(), frame: authorityFrame, position: [generation === 1 ? 10000 : 20000, 10000], buttons: [0, 0], applied: [0, 0], automated: [false, false], winner: -1 });
const hash = (bytes: Uint8ClampedArray) => {
  let value = 2166136261;
  for (const byte of bytes) value = Math.imul(value ^ byte, 16777619);
  return value >>> 0;
};
const nativeRAF = requestAnimationFrame.bind(window);
window.requestAnimationFrame = (callback) => nativeRAF((time) => {
  const previous = activeRAF;
  activeRAF = Math.round(time * 1000);
  try { callback(time); } finally { activeRAF = previous; }
});
const fillRect = CanvasRenderingContext2D.prototype.fillRect;
CanvasRenderingContext2D.prototype.fillRect = function (...args: Parameters<typeof fillRect>) {
  const result = fillRect.apply(this, args);
  if (args[0] === 0 && args[1] === 0 && args[2] === 512 && args[3] === 200 && latest?.view) {
    const view = latest.view;
    const entry = { epoch: view.epoch, frame: view.frame, atMS: now(), rafUS: activeRAF };
    queueMicrotask(() => {
      trace.paints.push({ ...entry, pixel: hash(this.getImageData(0, 0, this.canvas.width, this.canvas.height).data) });
    });
  }
  return result;
};
for (const type of ["keydown", "keyup", "pointerdown", "pointerup", "pointercancel"]) {
  addEventListener(type, (event) => {
    const key = event as KeyboardEvent;
    const pointer = event as PointerEvent;
    trace.native.push({ type, trusted: event.isTrusted, code: key.code, pointerType: pointer.pointerType });
  }, true);
}
const rules = {
  request<T>(command: Readonly<Record<string, unknown>>): T {
    const reply = JSON.parse(runtime.studioClientRules(JSON.stringify(command))) as { data: Reply; error: string };
    if (reply.error) throw Error(reply.error);
    if (reply.data.view) latest = reply.data;
    trace.rules.push({ op: command.op, session: command.session ?? reply.data.session, frame: command.frame ?? reply.data.frame, buttons: command.buttons, epoch: reply.data.view?.epoch, atMS: now(), needSync: reply.data.needSync });
    return reply.data as T;
  },
};
async function view(): Promise<NetworkView> {
  const world = checkpoint();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(world)));
  const from = Math.max(1, world.frame - 119);
  return { epoch: world.epoch, frame: world.frame, revision: world.frame, sequence: 0, applied: 0, canInput: true, finished: false, winners: [], sync: { from, frame: world.frame, digest: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""), events: Array.from({ length: world.frame - from + 1 }, (_, index) => ({ frame: from + index, buttons: [0, 0] as [number, number], applied: [0, 0] as [number, number], automated: [false, false] as [boolean, boolean] })) } };
}
async function command(name: string) {
  if (name !== "sync") throw Error("unexpected lifecycle command");
  const ordinal = trace.requests.filter((entry) => entry.epoch === epoch()).length;
  trace.requests.push({ epoch: epoch(), atMS: now(), ordinal });
  const value = { version, data: { checkpoint: checkpoint(), view: data } };
  if (mode === "pending" || mode === "recovery-pending" && ordinal > 0)
    return new Promise<Snapshot>((resolve, reject) => { pending.push({ resolve, reject, value }); });
  if (mode === "persistent" || mode === "consecutive" && ordinal < 2 || mode === "transient" && ordinal === 0 || mode === "epoch" && generation === 2 && ordinal === 0)
    throw Error("temporary snapshot failure");
  return value;
}
function render() {
  if (!mounted) return;
  root.render(<template.Board {...{
    room: { you: 0, status: "playing", version, spectating: false, seats: [{}, {}], game: { paused } },
    data, rules, command, inputWindow: 8, clock: { paused }, sound: false, audioEnabled: false,
    act: async (input: Record<string, unknown>) => { trace.inputs.push(structuredClone(input)); },
    onReady() { trace.ready.push({ epoch: epoch(), paint: trace.paints.at(-1), atMS: now() }); },
    onLoadError(message: string) { trace.failures.push(message); },
  } as unknown as BoardProps<NetworkView>} />);
}
async function push(frame = authorityFrame + 3) {
  authorityFrame = frame;
  version++;
  data = await view();
  render();
}
function unmount() {
  if (!mounted) return;
  mounted = false;
  clearInterval(timer);
  root.unmount();
}
Object.assign(window, {
  lifecycle: {
    trace,
    push,
    startUpdates() { clearInterval(timer); timer = setInterval(() => { void push(); }, 50); },
    stopUpdates() { clearInterval(timer); },
    pause(value: boolean) { paused = value; render(); },
    async switchEpoch() { generation++; authorityFrame = 0; version++; data = await view(); render(); },
    unmount,
    finishPending(reject = false) { const waiting = pending; pending = []; for (const item of waiting) { if (reject) item.reject(Error("late snapshot failure")); else item.resolve(item.value); } },
    status() {
      const canvas = document.querySelector("canvas");
      const counts = new Map<number, number>();
      for (const paint of trace.paints) if (paint.rafUS !== null) counts.set(paint.rafUS, (counts.get(paint.rafUS) ?? 0) + 1);
      return { ...structuredClone(trace), canvas: !!canvas, pixel: canvas ? hash(canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data) : undefined, alert: document.querySelector('[role="alert"]')?.textContent, enabled: Array.from(document.querySelectorAll("button"), (button) => !button.disabled), maximumPaintsPerRAF: Math.max(0, ...counts.values()), pending: pending.length, mounted };
    },
  },
});
void (async () => {
  const go = new runtime.Go();
  const program = await fetch("/browser.wasm").then((response) => response.arrayBuffer());
  const module = await WebAssembly.instantiate(program, go.importObject);
  void go.run(module.instance).catch((error) => { trace.runtimeErrors.push(String(error)); });
  if (typeof runtime.studioClientRules !== "function") throw Error("actual Go browser port did not initialize");
  data = await view();
  render();
})().catch((error) => { trace.runtimeErrors.push(String(error)); });
