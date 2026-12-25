import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as Press,
} from "react";
import type { BoardProps, GameRoom } from "../../../web/src/game-api/module";
import { useGameController } from "../../../web/src/controllers/use-game-controller";
import { specs } from "./catalog-data";
import {
  assetPath,
  clamp,
  clans,
  contains,
  dimensions,
  index,
  isMarket,
  limit,
  magnify,
  missing,
  pass,
  tech,
  placementMask,
  world,
  type Point,
  type Options,
  type Unit,
  type View,
} from "./state";
import { Battlefield, type Interaction } from "./field";

import { Soundscape, sounds } from "./audio";
const editionOf = (room: GameRoom) =>
  (room.options as Options | undefined)?.edition ?? "remastered";
export function battleAssets(room: GameRoom) {
  const base =
    editionOf(room) === "remastered" ? "/dune2/remastered/" : "/dune2/";
  const extension = editionOf(room) === "remastered" ? ".webp" : ".png";
  const map = (room.game?.data as Partial<View> | undefined)?.map ?? (room.options as Options | undefined)?.map ?? "arrakis8";
  const ground =
    map === "rift"
      ? []
      : map !== "skirmish"
        ? ["/dune2/" + map + ".png"]
        : editionOf(room) === "remastered"
          ? ["/dune2/atlas.png"]
          : [];
  return [
    base + "atlas" + extension,
    base + "console" + extension,
    "/dune2/effects.png",
    ...ground,
    ...sounds(map),
  ];
}
function region(x: number, y: number, w: number, h: number): CSSProperties {
  return {
    left: x / 3.2 + "%",
    top: y / 2.24 + "%",
    width: w / 3.2 + "%",
    height: h / 2.24 + "%",
  };
}
function choices(
  first: Unit | undefined,
  own: Unit[],
  p: View["players"][number],
) {
  if (!first || first.build || tech[first.kind].speed) return [];
  const k = first.kind;
  const market = k === "starport";
  const options = specs.filter((v) => {
    if (!pass(v, p, market)) return false;
    if (market) return isMarket(v);
    if (!v.from.split(",").includes(k) || missing(v, own).length) return false;
    return k === "yard" ? v.speed === 0 : v.speed > 0;
  });
  const sequence = [
    "slab",
    "wind",
    "tile",
    "refinery",
    "silo",
    "outpost",
    "barracks",
    "wor",
    "light",
    "high",
    "repair",
    "starport",
    "wall",
    "turret",
    "rocket",
    "palace",
  ];
  if (k === "light" || k === "heavy") {
    const vehicles = [
      "trike",
      "raider",
      "quad",
      "harvester",
      "mcv",
      "tank",
      "siege",
      "launcher",
      "devastator",
      "sonic",
      "deviator",
    ];
    options.sort((a, b) => vehicles.indexOf(a.kind) - vehicles.indexOf(b.kind));
  }
  if (k === "yard")
    options.sort((a, b) => sequence.indexOf(a.kind) - sequence.indexOf(b.kind));
  return options.map((v) => v.kind);
}
const at = (e: Press<HTMLCanvasElement>) => {
  const b = e.currentTarget.getBoundingClientRect();
  return {
    x: ((e.clientX - b.left) * 320) / b.width,
    y: ((e.clientY - b.top) * 224) / b.height,
  };
};
const boxHoldMs = 400;
type Drag = Point & {
  at: number;
  touch: boolean;
  canHold: boolean;
  start: Point;
  screen: Point;
  multi: boolean;
  box: boolean;
  right: boolean;
  drag: boolean;
};
type WindowName = "map" | "panel" | "options" | "orders" | "confirm";
type Row = { title: string; name: string; go: () => void; id?: string };

export function Board(props: BoardProps<View>) {
  const { room, data } = props,
    edition = editionOf(room),
    scale = edition === "classic" ? 1 : 4;
  const { width, height } = dimensions(data.map);
  const epoch = room.matchId ?? room.id;
  const mix = useMemo(
    () => new Soundscape(epoch, props.assets),
    [epoch, props.assets],
  );
  const me = room.spectating ? -1 : room.you;
  const player = data.players[Math.max(0, me)];
  const own = data.units.filter((u) => u.owner === me);
  const auto = !!room.seats[me]?.autoPlay;
  const can =
    me >= 0 && !room.game?.finished && !player.out && !auto && !room.loading;
  const root = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    field = useRef<Battlefield | null>(null);
  const latest = useRef(props);
  const pressedTarget = useRef<EventTarget | null>(null);
  latest.current = props;
  const [ids, selectIds] = useState<number[]>([]);
  const [page, setPage] = useState<WindowName>("map");
  const [focus, hover] = useState(0);
  const [mode, setMode] = useState("");
  const [radar, toggleRadar] = useState(true);
  const [ready, setReady] = useState(false);
  const [hidden, hide] = useState(0);
  const [last, setLast] = useState<Record<number, string>>({});
  const selected = own.filter((u) => ids.includes(u.id)),
    first = selected[0];
  const yard = own.find((u) => u.kind === "yard" && !u.build);
  const mobile = first && tech[first.kind].speed > 0;
  const work = first?.queue?.[0] ?? "";
  const placing =
    first?.kind === "yard" &&
    work &&
    !first.time &&
    first.id !== hidden &&
    page === "map"
      ? work
      : "";
  const supply =
    first?.kind === "wind"
      ? " · 用电 " + player.used + " / 发电 " + player.power
      : first?.kind === "harvester"
        ? " · 载矿 " + (first.cargo ?? 0) + " / 100"
        : first?.kind === "refinery" || first?.kind === "silo"
          ? " · 储量 " + player.credits + " / 容量 " + player.capacity
          : "";
  const items = choices(first, own, player);
  const preferred = first
    ? items.includes(last[first.id])
      ? last[first.id]
      : items[0]
    : undefined;
  const scroll = useRef<Point | null>(null);
  const lastTap = useRef<{ id: number; at: number } | null>(null);
  const vehicleAction = useRef(0);
  const pointers = useRef(new Map<number, Drag>());
  const state = useRef<Interaction>({
    selection: [],
    actor: me,
    mark: null,
    placement: "",
    mode: "",
    box: null,
    point: null,
    pointer: null,
    panel: null,
    preferred: "",
    radar: true,
    menu: [],
    current: 0,
  }).current;
  function armBox(p: Drag, now: number) {
    if (
      !p.canHold ||
      p.drag ||
      p.multi ||
      p.box ||
      state.placement ||
      state.mode ||
      Math.floor(now) - p.at < boxHoldMs
    )
      return;
    p.box = true;
    lastTap.current = null;
    state.box = p.start;
    state.pointer = null;
  }
  const open = (k: WindowName) => {
    if (k !== "map") lastTap.current = null;
    if (k !== "map") mix.cue("menu");
    hover(0);
    setPage(k);
    scroll.current = null;
    state.box = null;
    pointers.current.clear();
  };
  function send(a: Record<string, unknown>) {
    if (!can || props.inputWindow === 0) return;
    void props.act(a).catch(() => {
      if (state.mark) state.mark.bad = true;
    });
  }
  function select(next: number[]) {
    lastTap.current = null;
    selectIds(next);
    setMode("");
    hide(0);
    open("map");
  }
  function panel(u?: Unit) {
    if (!u || !can) return;
    selectIds([u.id]);
    setMode("");
    open("panel");
  }
  function useVehicle(u: Unit, type: "deploy" | "detonate") {
    if (!can || props.inputWindow === 0 || vehicleAction.current) return;
    vehicleAction.current = u.id;
    lastTap.current = null;
    state.mark = { p: u, time: performance.now() };
    void props.act({ type, id: u.id }).then(
      () => {
        vehicleAction.current = 0;
        select([]);
      },
      () => {
        vehicleAction.current = 0;
        if (state.mark) state.mark.bad = true;
        mix.cue("invalid");
      },
    );
  }
  function cancel() {
    if (page === "confirm") {
      open("options");
      return;
    }
    if (page !== "map") {
      open("map");
      return;
    }
    if (placing) {
      hide(first.id);
      return;
    }
    if (mode) {
      setMode("");
      return;
    }
    select([]);
  }
  function zoom(ratio: number) {
    const f = field.current;
    if (!f) return;
    if (!ratio) f.focus(player.home, true);
    else magnify(f.camera, ratio);
  }
  function order(k: string, p: Point, target = 0) {
    const group = selected
      .filter(
        (u) =>
          tech[u.kind].speed > 0 &&
          !u.dock &&
          (!(k === "harvest" || k === "return") || u.kind === "harvester"),
      )
      .map((u) => u.id);
    if (group.length)
      mix.cue(
        k === "move"
          ? "moving-out"
          : k === "attack"
            ? "yes-sir"
            : "acknowledged",
        true,
      );
    if (
      group.length &&
      ["move", "attack", "patrol", "harvest", "return"].includes(k)
    )
      state.mark = { p, time: performance.now() };
    if (group.length)
      send({
        type: "order",
        ids: group.slice(0, 36),
        mode: k,
        x: p.x,
        y: p.y,
        target,
      });
    setMode("");
    open("map");
  }
  function chooseItem(k: string) {
    if (!first || !can) return;
    if (first.kind === "yard" && work) {
      if (!first.time) {
        hide(0);
        open("map");
      }
      return;
    }
    if (!items.includes(k) || player.credits < tech[k].cost) {
      mix.cue("invalid");
      return;
    }
    mix.cue("building");
    setLast((prev) => ({ ...prev, [first.id]: k }));
    send({ type: tech[k].speed ? "train" : "produce", id: first.id, kind: k });
    hide(0);
    open("map");
  }
  function activate(i: number) {
    if (!first) return;
    if (i === 0) open("map");
    else if (i === 1) {
      if (first.hp < tech[first.kind].hp || first.repair) {
        send({ type: "repair", id: first.id });
        open("map");
      }
    } else if (i === 2) {
      if (work) {
        send({ type: "cancel", id: first.id });
        open("map");
      }
    } else if (items[i - 3]) chooseItem(items[i - 3]);
  }
  function arm(k: string) {
    open("map");
    setMode(k);
  }
  function quick() {
    if (first?.kind === "palace") {
      if (!first.ready && player.power >= player.used) arm("power");
      return;
    }
    if (first?.kind === "yard" && work) {
      hide(hidden ? 0 : first.id);
      return;
    }
    if (preferred) chooseItem(preferred);
    else if (mobile) open("orders");
  }
  const army = () =>
    select(
      own
        .filter((u) => tech[u.kind].speed && tech[u.kind].reach)
        .map((u) => u.id)
        .slice(0, 36),
    );
  const home = () => {
    field.current?.focus(player.home, true);
    select(yard ? [yard.id] : []);
  };
  function click(p: Point, pointer?: Point, mouse = false) {
    if (!can || page !== "map") return;
    state.point = p;
    const u =
      (pointer && field.current?.pick(data.units, pointer)) ??
      data.units.find((v) => v.owner !== me && contains(v, p)) ??
      data.units.find((v) => contains(v, p));
    if (placing) {
      if (!placementMask(data, me, placing, p)) {
        mix.cue("invalid");
        return;
      }
      mix.cue("placement");
      send({ type: "build", id: first.id, kind: placing, ...p });
      state.mark = { p, time: performance.now() };
      return;
    }
    if (first && mode === "power") {
      state.mark = { p, time: performance.now() };
      send({ type: "power", id: first.id, ...p });
      setMode("");
      return;
    }
    if (first && mode === "rally") {
      state.mark = { p, time: performance.now() };
      send({ type: "rally", id: first.id, ...p });
      setMode("");
      return;
    }
    if (first && mode) {
      order(mode, p, mode === "attack" && u?.owner !== me ? u?.id : 0);
      return;
    }
    if (u?.owner === me) {
      if (u.dock) return;
      const now = Math.floor(performance.now());
      if (first?.id === u.id && selected.length === 1) {
        if (
          u.kind === "mcv" &&
          lastTap.current?.id === u.id &&
          now - lastTap.current.at <= boxHoldMs
        ) {
          useVehicle(u, "deploy");
          return;
        }
        if (u.kind === "devastator") {
          useVehicle(u, "detonate");
          return;
        }
      }
      if (u.id === first?.id && !mobile) {
        panel(u);
        return;
      }
      if (first?.kind === "harvester" && u.kind === "refinery") {
        order("return", p);
        return;
      }
      if (!mouse && first?.id === u.id && mobile && u.kind !== "mcv") {
        select([]);
        return;
      }
      select([u.id]);
      if (u.kind === "mcv") lastTap.current = { id: u.id, at: now };
      if (tech[u.kind].speed) mix.cue("reporting", true);
      else mix.cue("select");
      return;
    }
    if (mobile) {
      const k =
        u && u.owner !== me
          ? "attack"
          : first.kind === "harvester" && data.spice[index(p, data.map)]
            ? "harvest"
            : "move";
      order(k, p, k === "attack" ? u?.id : 0);
      if (!mouse && selected.length === 1) select([]);
    } else select([]);
  }
  const row = (
    title: string,
    name: string,
    go: () => void,
    id?: string,
  ): Row => ({ title, name, go, id });
  const back = row("RESUME", "返回战场", () => open("map"), "resume");
  const rows: Row[] = [];
  if (page === "confirm")
    rows.push(
      back,
      row(
        "SURRENDER",
        "确认投降",
        () => {
          send({ type: "surrender" });
          select([]);
        },
        "dune-confirm",
      ),
    );
  if (page === "options") {
    rows.push(back, row("RETURN TO BASE", "回到基地", home));
    if (can && yard)
      rows.push(
        row("CONSTRUCTION YARD", "建造厂", () => panel(yard), "dune-build"),
      );
    if (can) rows.push(row("SELECT ARMY", "选择作战部队", army, "dune-army"));
    rows.push(
      row(radar ? "RADAR IS ON" : "RADAR IS OFF", "雷达", () =>
        toggleRadar(!radar),
      ),
      row("ZOOM IN", "放大", () => zoom(1.2), "zoom-in"),
      row("ZOOM OUT", "缩小", () => zoom(0.83), "zoom-out"),
      row("RESET VIEW", "重置视角", () => zoom(0)),
    );
    if (can)
      rows.push(
        row("SURRENDER", "投降", () => open("confirm"), "dune-surrender"),
      );
  }
  if (page === "orders" && first) {
    rows.push(back);
    if (mobile) {
      rows.push(
        row("MOVE", "移动", () => arm("move")),
        row("ATTACK", "进攻", () => arm("attack")),
        row("GUARD", "警戒", () => order("guard", first)),
        row("STOP", "停止", () => order("stop", first)),
        row("PATROL", "巡逻", () => arm("patrol")),
      );
      if (first.kind === "harvester")
        rows.push(
          row("HARVEST", "采集", () => arm("harvest")),
          row("RETURN", "返回精炼厂", () => order("return", first)),
        );
      if (first.kind === "carryall" || first.kind === "thopter")
        rows.push(
          row("AUTO", first.kind === "carryall" ? "自动接送" : "自动作战", () =>
            order("hunt", first),
          ),
        );
      if (first.kind === "mcv")
        rows.push(
          row("DEPLOY", "展开", () => {
            useVehicle(first, "deploy");
          }),
        );
      if (first.kind === "devastator")
        rows.push(
          row("DETONATE", "自爆", () => {
            useVehicle(first, "detonate");
          }),
        );
    } else {
      rows.push(row("PRODUCTION", "生产", () => panel(first)));
      if (first.kind !== "yard")
        rows.push(
          row("SELL", "出售", () => {
            send({ type: "sell", id: first.id });
            select([]);
          }),
        );
      if (items.length && first.kind !== "yard" && first.kind !== "refinery")
        rows.push(row("RALLY", "集结", () => arm("rally")));
    }
  }
  const offset = focus >= 18 ? 3 * Math.floor((focus - 15) / 3) : 0;
  Object.assign(state, {
    actor: me,
    selection: ids,
    mode,
    placement: placing,
    preferred,
    radar,
    menu: rows.map((r) => r.title),
    current: focus,
    panel:
      page === "panel" && first
        ? { items, focus, offset, credits: player.credits, phase: 0 }
        : null,
  });
  const pressed = useRef(new Set<string>()),
    repeat = useRef(0);
  const handle = useRef<(n: number) => void>(() => {});
  const controller = useGameController({
    root,
    gameId: "dune2",
    userId: room.seats[me]?.id ?? "",
    scope: room.matchId ?? room.id,
    enabled: () => !!can && ready,
    changed: () => handle.current(performance.now()),
    error: () => {},
  });
  handle.current = (now) => {
    const c = field.current?.camera;
    if (!c || !can) return;
    const keys = controller.current?.sample(now) ?? new Set<string>();
    for (const key of keys) {
      const dx = Number(key === "right") - Number(key === "left"),
        dy = Number(key === "down") - Number(key === "up");
      if (pressed.current.has(key) && (!(dx || dy) || repeat.current > now))
        continue;
      if (key === "cancel") {
        cancel();
        continue;
      }
      if (key === "options") {
        open(page === "options" ? "map" : "options");
        continue;
      }
      if (dx || dy) scroll.current = null;
      if (dx || dy) repeat.current = now + (page === "map" ? 40 : 135);
      if (page === "panel") {
        if (key === "choose") activate(focus);
        else if (dx || dy)
          hover(clamp(focus + dx + 3 * dy, 0, items.length + 2));
        continue;
      }
      if (rows.length) {
        if (key === "choose") rows[focus]?.go();
        else if (dx || dy) hover((focus + dx + dy + rows.length) % rows.length);
        continue;
      }
      if (dx || dy) {
        const pt = state.pointer ?? { x: 121, y: 89 };
        const step = pressed.current.has(key) ? 5 : 3;
        const x = pt.x + dx * step,
          y = pt.y + dy * step;
        state.pointer = { x: clamp(x, 12, 308), y: clamp(y, 12, 212) };
        c.x += (x - state.pointer.x) / c.tile;
        c.y += (y - state.pointer.y) / c.tile;
        limit(c);
        state.point = world(c, state.pointer.x, state.pointer.y);
      } else if (key === "choose") {
        const pt = state.pointer ?? { x: 121, y: 89 };
        click(world(c, pt.x, pt.y));
      } else if (key === "build") panel(yard);
      else if (key === "quick") quick();
      else if (key === "army") army();
      else if (key === "base") home();
      else if (key === "zoomIn" || key === "zoomOut")
        zoom(key === "zoomIn" ? 1.2 : 0.83);
      else if (key === "stop") order("stop", player.home);
    }
    pressed.current = keys;
  };
  useEffect(() => {
    let raf = 0,
      stopped = false,
      signaled = false;
    const input = canvas.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const b = input.getBoundingClientRect(),
        c = field.current?.camera;
      if (c && !state.menu.length && !state.panel && !pointers.current.size)
        magnify(
          c,
          e.deltaY < 0 ? 1.14 : 0.88,
          (e.offsetX * 320) / b.width,
          (e.offsetY * 224) / b.height,
        );
    };
    function clear() {
      if (document.hidden) mix.stop();
      scroll.current = null;
      lastTap.current = null;
      pointers.current.clear();
      pressed.current.clear();
      state.box = null;
      state.point = null;
      state.pointer = null;
    }
    let lastFrame = 0;
    function tick(time: number) {
      if (stopped) return;
      const p = latest.current;
      handle.current(time);
      if (pointers.current.size === 1) {
        for (const pointer of pointers.current.values()) armBox(pointer, time);
      }
      const elapsed = Math.min(50, Math.max(0, time - lastFrame));
      lastFrame = time;
      const edge = scroll.current,
        camera = field.current?.camera;
      if (
        edge &&
        camera &&
        !pointers.current.size &&
        !state.menu.length &&
        !state.panel &&
        !document.hidden &&
        !p.room.loading &&
        !p.room.game?.finished
      ) {
        const distance =
          (elapsed * 0.23) /
          (camera.tile * Math.max(1, Math.hypot(edge.x, edge.y)));
        camera.x += distance * edge.x;
        camera.y += distance * edge.y;
        limit(camera);
        if (state.pointer)
          state.point = world(camera, state.pointer.x, state.pointer.y);
      }
      const drawn = field.current?.animate(p.data, state, time);
      if (drawn && !signaled) {
        signaled = true;
        setReady(true);
        p.onReady?.();
      }
      mix.update(
        p.audio,
        !!(signaled && p.sound && !p.room.loading && !p.room.game?.finished),
        p.room.spectating ? -1 : p.room.you,
        p.data,
      );
      raf = requestAnimationFrame(tick);
    }
    const resolveAsset = (path: string) => assetPath(props.assets, path);
    const [src, shell, fx, desert] = battleAssets(latest.current.room).map(
      resolveAsset,
    );
    const animations = new Image();
    animations.crossOrigin = "anonymous";
    animations.src = fx;
    const landscape = desert.endsWith(".png") ? new Image() : undefined;
    if (landscape) {
      landscape.crossOrigin = "anonymous";
      landscape.src = desert;
    }
    const img = new Image(),
      ui = new Image();
    img.src = src;
    ui.src = shell;
    input.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("blur", clear);
    window.addEventListener("resize", clear);
    document.addEventListener("visibilitychange", clear);
    Promise.all([
      img.decode(),
      animations.decode(),
      landscape?.decode(),
      ui.decode(),
      latest.current.audio
        .prepare(sounds(latest.current.data.map).map(resolveAsset))
        .catch(() => false),
    ])
      .then(() => {
        if (stopped) return;
        field.current = new Battlefield(
          input,
          ui,
          img,
          scale,
          animations,
          landscape,
        );
        raf = requestAnimationFrame(tick);
      })
      .catch(() => {
        if (!stopped) latest.current.onLoadError?.("沙丘图集加载失败");
      });
    return () => {
      stopped = true;
      mix.stop();
      field.current = null;
      cancelAnimationFrame(raf);
      input.removeEventListener("wheel", wheel);
      window.removeEventListener("blur", clear);
      window.removeEventListener("resize", clear);
      document.removeEventListener("visibilitychange", clear);
      clear();
    };
  }, [mix, props.assets, scale]);
  useEffect(() => {
    if (!can || (ids.length && !first)) {
      select([]);
      state.point = null;
      state.box = null;
    }
  }, [can, first?.id]);
  useEffect(() => {
    if (placing && !state.point) {
      state.point = { x: first.x, y: first.y };
    }
  }, [placing]);
  function down(e: Press<HTMLCanvasElement>) {
    const c = field.current?.camera;
    if (!c) return;
    if (page !== "map") {
      if (e.button === 2) cancel();
      return;
    }
    const q = at(e),
      ps = pointers.current,
      touch = e.pointerType === "touch" || e.pointerType === "pen";
    scroll.current = null;
    if (e.button === 1 || e.button === 2 || e.altKey) {
      lastTap.current = null;
      e.preventDefault();
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    ps.set(e.pointerId, {
      ...q,
      start: q,
      screen: { x: e.clientX, y: e.clientY },
      at: Math.floor(e.timeStamp),
      touch,
      canHold: touch && e.button === 0 && can && !placing && !mode,
      drag: false,
      box:
        e.pointerType === "mouse" &&
        e.button === 0 &&
        !e.altKey &&
        !placing &&
        !mode,
      multi: ps.size > 0,
      right: e.button === 2,
    });
    if (ps.size > 1) {
      lastTap.current = null;
      for (const p of ps.values()) p.multi = true;
      state.box = null;
      return;
    }
    state.pointer = q;
    state.point = world(c, q.x, q.y);
  }
  function move(e: Press<HTMLCanvasElement>) {
    const c = field.current?.camera;
    if (!c || page !== "map") return;
    const ps = pointers.current,
      p = ps.get(e.pointerId),
      q = at(e);
    state.pointer = q;
    state.point = world(c, q.x, q.y);
    if (!p) {
      if (e.pointerType === "mouse" && e.buttons === 0 && !ps.size) {
        const axis = (pos: number, end: number) =>
          pos < 9 ? -(1 - pos / 12) : pos > end - 9 ? 1 - (end - pos) / 12 : 0;
        const x = axis(q.x, 320),
          y = axis(q.y, 224);
        scroll.current = x || y ? { x, y } : null;
      }
      return;
    }
    const last = p.drag || p.multi ? p : p.start;
    const dx = q.x - last.x,
      dy = q.y - last.y;
    if (ps.size === 2) {
      const other = [...ps.values()].find((x) => x !== p)!;
      const before = Math.hypot(other.x - p.x, other.y - p.y),
        after = Math.hypot(other.x - q.x, other.y - q.y);
      if (
        Math.round(before * 256) > 5 * 256 &&
        Math.round(after * 256) > 5 * 256
      )
        magnify(c, after / before, (other.x + q.x) / 2, (other.y + q.y) / 2);
      c.x -= dx / (2 * c.tile);
      c.y -= dy / (2 * c.tile);
      limit(c);
    } else if (!p.multi) {
      armBox(p, e.timeStamp);
      if (
        !p.drag &&
        Math.round(
          Math.hypot(e.clientX - p.screen.x, e.clientY - p.screen.y) * 256,
        ) >=
          (p.touch ? 12 : 4) * 256
      ) {
        p.drag = true;
        lastTap.current = null;
        if (p.box) state.box = p.start;
      }
      if (p.box && state.box) state.pointer = p.drag ? q : null;
      if (p.drag && !p.box) {
        c.x -= dx / c.tile;
        c.y -= dy / c.tile;
        limit(c);
        state.point = world(c, q.x, q.y);
      }
    }
    p.x = q.x;
    p.y = q.y;
  }
  function up(e: Press<HTMLCanvasElement>, aborted = false) {
    const c = field.current?.camera,
      p = pointers.current.get(e.pointerId);
    if (!p || !c) return;
    if (!aborted && !p.multi) move(e);
    pointers.current.delete(e.pointerId);
    const box = state.box;
    state.box = null;
    if (aborted || p.multi) return;
    const q = at(e),
      a = world(c, q.x, q.y);
    if (!p.drag) {
      if (p.touch && (p.box || Math.floor(e.timeStamp) - p.at >= boxHoldMs))
        return;
      if (p.right) cancel();
      else if (e.button === 0) click(a, q, e.pointerType === "mouse");
    } else if (can && p.box && box && field.current) {
      const f = field.current;
      select(
        own
          .filter(
            (u) => tech[u.kind].speed > 0 && !u.dock && f.intersects(u, box, q),
          )
          .map((u) => u.id)
          .slice(0, 36),
      );
    }
  }
  function navigate(e: Press<HTMLButtonElement>) {
    const b = e.currentTarget.getBoundingClientRect(),
      c = field.current?.camera;
    if (!c) return;
    c.x = ((e.clientX - b.left) * width) / b.width;
    c.y = ((e.clientY - b.top) * height) / b.height;
    limit(c);
  }
  function hot(title: string, i: number) {
    return {
      "aria-label": title,
      "aria-current": focus === i,
      title,
      onPointerMove: (e: Press<HTMLButtonElement>) => {
        if (e.pointerType === "mouse" && focus !== i) hover(i);
      },
      onFocus: () => hover(i),
    };
  }
  return (
    <div
      className="dune-board"
      data-terrain={data.map ?? "skirmish"}
      data-count={selected.length}
      data-tick={data.tick}
      data-edition={edition}
      data-selected={first?.kind ?? ""}
      data-building-ticks={first?.build ?? 0}
      data-auto={auto ? "yes" : "no"}
      data-panel={page === "panel" ? first?.kind : page}
      data-work={work}
      data-placing={placing}
      data-game-controls=""
      ref={root}
      onPointerDownCapture={(e) => {
        pressedTarget.current = e.target;
        if (e.target !== canvas.current && pointers.current.size) {
          pointers.current.clear();
          state.box = null;
        }
        if (e.target !== canvas.current && e.button === 2) {
          e.preventDefault();
          e.stopPropagation();
          cancel();
        }
      }}
      onClickCapture={(e) => {
        if (
          e.detail &&
          pressedTarget.current === canvas.current &&
          e.target !== canvas.current
        ) {
          e.preventDefault();
          e.stopPropagation();
        }
        pressedTarget.current = null;
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas
        data-map=""
        tabIndex={0}
        onClick={(e) => e.currentTarget.focus({ preventScroll: true })}
        aria-label="厄拉科斯战场"
        width={320 * scale}
        height={224 * scale}
        ref={canvas}
        onPointerDown={down}
        onPointerMove={move}
        onPointerLeave={() => {
          scroll.current = null;
        }}
        onPointerUp={(e) => up(e)}
        onPointerCancel={(e) => up(e, true)}
        onLostPointerCapture={(e) => up(e, true)}
      />
      {page === "map" && (
        <>
          <button
            data-options=""
            style={region(264, 8, 48, 25)}
            aria-label={"选项 · 资金 " + player.credits}
            title="选项"
            onClick={() => open("options")}
          />
          {radar && (
            <button
              style={region(240, 144, 64, 64)}
              aria-label="战术小地图"
              data-radar=""
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                navigate(e);
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) navigate(e);
              }}
            />
          )}
          {first && can && (
            <>
              <button
                title={
                  tech[first.kind].name +
                  supply +
                  (first.repair ? " · 维修中" : "")
                }
                aria-label={
                  tech[first.kind].name +
                  " · 指令" +
                  supply +
                  (first.repair ? " · 维修中" : "")
                }
                style={region(272, 48, 32, 32)}
                onClick={() => (mobile ? open("orders") : panel(first))}
              />
              {!mobile && first.kind !== "yard" && (
                <button
                  style={region(270, 124, 36, 14)}
                  title={"出售 " + tech[first.kind].name}
                  aria-label={"出售 " + tech[first.kind].name}
                  onClick={() => {
                    send({ type: "sell", id: first.id });
                    select([]);
                  }}
                />
              )}
              {(work || preferred || first.kind === "palace") && (
                <button
                  data-power={first.kind === "palace" ? "" : undefined}
                  aria-label={
                    first.kind === "palace"
                      ? clans[player.house].power
                      : "快捷生产 " + tech[work || preferred!].name
                  }
                  style={region(272, 88, 32, 32)}
                  onClick={quick}
                />
              )}
            </>
          )}
        </>
      )}
      {page === "panel" && first && (
        <>
          {["退出", first.repair ? "停止维修" : "维修", "停止"].map(
            (label, i) => (
              <button
                key={label}
                {...hot(label, i)}
                data-exit={i === 0 ? "" : undefined}
                style={region(32 + i * 32, 48, 32, 24)}
                aria-disabled={
                  i === 1
                    ? first.hp === tech[first.kind].hp && !first.repair
                    : i === 2
                      ? !work
                      : false
                }
                onClick={() => activate(i)}
              />
            ),
          )}
          {items.slice(offset, offset + 15).map((k, j) => (
            <button
              key={k}
              data-kind={k}
              {...hot(tech[k].name + " · " + tech[k].cost, j + 3 + offset)}
              style={region(
                32 + (j % 3) * 32,
                72 + Math.floor(j / 3) * 24,
                32,
                24,
              )}
              onClick={() => activate(j + 3 + offset)}
            />
          ))}
          <button
            style={region(160, 40, 96, 56)}
            aria-label="确认选项"
            onClick={() => activate(focus)}
          />
          {items.length > 15 && (
            <>
              <button
                style={region(202, 138, 23, 22)}
                aria-label="上一行"
                onClick={() => hover(Math.max(3, focus - 3))}
              />
              <button
                style={region(225, 138, 23, 22)}
                aria-label="下一行"
                onClick={() => hover(Math.min(items.length + 2, offset + 18))}
              />
            </>
          )}
          <button
            style={region(264, 119, 42, 58)}
            aria-label="建筑指令"
            title="建筑指令"
            onClick={() => open("orders")}
          />
        </>
      )}
      {rows.map((r, i) => (
        <button
          key={r.title}
          {...hot(r.name, i)}
          {...(r.id ? { ["data-" + r.id]: "" } : {})}
          style={region(20, 37 + i * 16, 280, 16)}
          onClick={r.go}
        />
      ))}
    </div>
  );
}
