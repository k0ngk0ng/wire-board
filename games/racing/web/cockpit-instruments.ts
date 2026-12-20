import * as T from "three";
import type { ModernCar, ImportedCar } from "./classic-catalog";
import { mapOrientation, minimapTransform } from "./classic-minimap.ts";
import type { ClassicRuleTrack } from "./classic-road";

export type CabinCar = ModernCar | ImportedCar;
export type Panel =
  "cluster" | "map" | "badge" | "stereo" | "chronograph" | "tachometer" | "speedometer" | "load" | "trip" | "pcm";
type Road = Pick<ClassicRuleTrack, "id" | "points" | "name">;
type Reading = {
  speed: number;
  rpm: number;
  gear: string;
  index: number;
  load: number;
  braking: boolean;
  seconds: number;
};
type Brush = CanvasRenderingContext2D;
const tau = Math.PI * 2;
const white = "#f0f5fa";
const dark = "#0a1019";
const silver = "#b5c2cc";
const accents = {
  tesla: "#91cefe",
  mustang: "#54b7ff",
  veyron: "#ff9856",
  spyderrs: "#f8c826",
  octavia: "#81eb98",
  evo10: "#ff5747",
  model3: "#297ef4",
  ae86: "#ffad61",
};

function text(c: Brush, value: string | number, x: number, y: number, size: number, ink = white, weight = 600) {
  c.fillStyle = ink;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = weight + " " + size + "px Arial, sans-serif";
  c.fillText(String(value), x, y);
}

function line(c: Brush, ink: string, width: number, points: number[][]) {
  c.beginPath();
  for (const [x, y] of points) c.lineTo(x, y);
  c.strokeStyle = ink;
  c.lineWidth = width;
  c.stroke();
}

function circle(c: Brush, x: number, y: number, r: number, ink: string | CanvasGradient, width = 0) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  if (width) {
    c.strokeStyle = ink;
    c.lineWidth = width;
    c.stroke();
  } else {
    c.fillStyle = ink;
    c.fill();
  }
}

function box(c: Brush, color: string, x: number, y: number, w: number, h: number, r = 0) {
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}

function dial(
  c: Brush,
  x: number,
  y: number,
  r: number,
  value: number,
  maximum: number,
  step: number,
  label: string,
  ink: string,
  accent: string,
  gold = false,
) {
  c.save();
  c.translate(x, y);
  c.scale(r / 100, r / 100);
  const rim = c.createLinearGradient(0, -98, 0, 98);
  ["#8d9399", "#252b31", "#cad4de", "#282d36", "#828d96"].forEach((color, i) => rim.addColorStop(i / 4, color));
  circle(c, 0, 0, 100, rim);
  circle(c, 0, 0, 96, "#05080b");
  const face = c.createRadialGradient(0, 24, 18, 0, 0, 95);
  face.addColorStop(0, gold ? "#ffc730" : "#232831");
  face.addColorStop(1, gold ? "#dfa018" : "#05080c");
  circle(c, 0, 0, 92, face);
  const ticks = (maximum / step) * 5;
  const angle = (t: number) => ((-135 + 270 * t) * Math.PI) / 180;
  for (let i = 0; i <= ticks; i++) {
    const a = angle(i / ticks),
      s = Math.sin(a),
      k = -Math.cos(a);
    const tone = maximum <= 12 && i >= ticks - 6 ? "#fe4930" : ink;
    const inside = i % 5 === 0 ? 72 : 81;
    line(c, tone, i % 5 === 0 ? 3.2 : 1.6, [
      [s * inside, k * inside],
      [s * 89, k * 89],
    ]);
    if (i % 5 === 0) text(c, (step * i) / 5, s * 58, k * 58, maximum >= 200 ? 12.5 : 15, tone, 600);
  }
  text(c, label, 0, 41, 11, ink, 500);
  c.rotate(angle(T.MathUtils.clamp(value / maximum, 0, 1)));
  line(c, accent, 5, [
    [0, 13],
    [0, -82],
  ]);
  line(c, gold ? "#86210e" : "#ffddcb", 1.4, [
    [-1, 0],
    [-1, -81],
  ]);
  circle(c, 0, 0, 10, "#22262d");
  circle(c, 0, 0, 9, "#9da6ae", 1.5);
  c.restore();
}

function digitalRoad(c: Brush, x: number, y: number, w: number, h: number, light: boolean) {
  const gray = light ? "#b6bdc8" : "#4a5566";
  c.save();
  c.translate(x, y);
  c.scale(w / 200, h / 160);
  for (const sign of [-1, 1]) {
    line(c, gray, 3, [
      [sign * 9, 0],
      [sign * 76, 152],
    ]);
    line(c, gray, 1, [
      [sign * 17, 0],
      [sign * 101, 102],
    ]);
  }
  const paint = c.createLinearGradient(-30, 0, 30, 0);
  paint.addColorStop(0, "#74808c");
  paint.addColorStop(0.48, "#f8fafc");
  paint.addColorStop(1, "#818c9b");
  box(c, "#09121b44", -36, 64, 72, 80, 18);
  box(c, "#16202b", -32, 50, 64, 85, 13);
  c.fillStyle = paint;
  c.beginPath();
  c.roundRect(-31, 44, 62, 87, 14);
  c.fill();
  box(c, "#1b2634", -24, 59, 48, 41, 9);
  box(c, "#394552", -22, 62, 44, 10, 5);
  box(c, "#1c2736", -25, 102, 50, 7, 4);
  for (const x of [-29, 11]) box(c, "#f33436", x, 115, 18, 5, 3);
  c.restore();
}

function cluster(c: Brush, id: CabinCar, state: Reading, night: boolean) {
  const { speed, rpm, gear, load, braking } = state;
  const accent = accents[id];
  const ink = night ? "#d1def1" : white;
  const back = c.createLinearGradient(0, 0, 0, 280);
  back.addColorStop(0, id === "mustang" ? "#112d56" : "#151a24");
  back.addColorStop(0.65, "#040609");
  back.addColorStop(1, "#121824");
  c.fillStyle = back;
  c.fillRect(0, 0, 820, 300);
  const rev = rpm / 1000;
  if (id === "tesla") {
    text(c, speed, 145, 122, 110, ink, 500);
    text(c, "km/h", 145, 207, 24, silver, 400);
    text(c, gear, 50, 50, 26);
    digitalRoad(c, 400, 34, 245, 225, false);
    text(c, "P L A I D", 670, 125, 25);
    line(c, "#43505e", 7, [
      [550, 197],
      [775, 197],
    ]);
    line(c, braking ? "#7ace9b" : ink, 7, [
      [600, 197],
      [braking ? 550 : 600 + load * 1.75, 197],
    ]);
  } else if (id === "mustang") {
    for (const sign of [-1, 1]) {
      c.save();
      if (sign === 1) {
        c.translate(820, 0);
        c.scale(-1, 1);
      }
      for (let i = 0; i < 12; i++) {
        line(c, i === 0 ? accent : "#163f67", i === 0 ? 4 : 1, [
          [2, 206 + i * 4],
          [114, 72 + i * 6],
          [248, 72 + i * 6],
        ]);
      }
      c.restore();
    }
    for (let i = 0; i <= 80; i++) {
      const x = 96 + i * 7.8,
        y = 122 - Math.min(i, 18) * 4;
      const color = i >= 70 ? "#fa5654" : i * 100 <= rpm ? "#6fceff" : "#34486a";
      line(c, color, 6, [
        [x, y],
        [x + 9, y - 24],
      ]);
      if (i % 10 === 0) text(c, i / 10, x + 6, y + 16, 19);
    }
    text(c, speed, 405, 157, 102, ink, 700);
    text(c, "km/h", 405, 225, 20, silver);
    text(c, gear, 614, 163, 56, accent);
    text(c, "DARK HORSE", 208, 179, 20, accent, 700);
    line(c, accent, 3, [
      [136, 242],
      [319, 242],
      [334, 253],
      [483, 253],
      [498, 242],
      [684, 242],
    ]);
  } else if (id === "veyron") {
    dial(c, 137, 157, 103, rev, 8, 1, "×1000", ink, "#ec5a2e");
    dial(c, 681, 157, 103, load, 100, 20, "%", ink, "#ec5a2e");
    dial(c, 410, 145, 142, speed, 420, 30, "km/h", white, "#ff672e");
    text(c, "EB", 410, 111, 20, silver);
    text(c, gear, 410, 232, 27, accent);
  } else {
    const old = id === "ae86";
    const tint = old ? "#ffd595" : ink;
    const pointer = old ? "#f37d33" : "#a0fcb9";
    const delta = old ? 163 : 181;
    const radius = old ? 119 : 134;
    dial(c, 410 - delta, 147, radius, rev, old ? 9 : 8, 1, "×1000", tint, pointer);
    dial(c, 410 + delta, 147, radius, speed, old ? 180 : 260, 20, "km/h", tint, pointer);
    if (old) {
      for (const x of [67, 753]) {
        box(c, "#443a31", x - 15, 82, 30, 130, 3);
        for (let i = 0; i < 10; i++)
          box(c, i < (x === 67 ? load / 10 : rpm / 900) ? accent : "#181818", x - 11, 199 - i * 12, 22, 7);
        text(c, x === 67 ? "THR" : "RPM", x, 58, 16, tint);
      }
      text(c, "TWIN CAM 16", 410, 45, 15, tint);
    }
    box(c, "#141a21", 367, 86, 86, 124, 6);
    text(c, gear, 410, 114, 40, accent);
    text(c, speed, 410, 163, 38, tint);
    text(c, "km/h", 410, 193, 14, silver);
    if (!old) {
      line(c, accent, 4, [
        [363, 69],
        [457, 69],
      ]);
      line(c, accent, 3, [
        [363, 224],
        [457, 224],
      ]);
    }
  }
}

function navigation(road: Road, id: CabinCar, night: boolean) {
  const light = (id === "tesla" || id === "model3") && !night;
  const tone = light ? "#3068dc" : accents[id];
  const ink = light ? "#121b25" : white;
  const background = light ? "#f5f6f8" : "#10151e";
  const { bounds, project } = mapOrientation(road);
  const transform = minimapTransform(bounds, 402, 312, 24);
  const route = road.points.map((p) => {
    const q = project(p.x, p.y);
    return [q.x * transform.scale + transform.offsetX + 245, q.y * transform.scale + transform.offsetY + 35];
  });
  return (c: Brush, state: Reading) => {
    box(c, background, 0, 0, 660, 400);
    box(c, light ? "#dfe6ed" : "#1c2939", 234, 0, 426, 346);
    for (let i = 0; i < 9; i++) {
      const x = 236 + i * 53;
      line(c, light ? "#cbd4dc" : "#263648", 1, [
        [x, 0],
        [x, 346],
      ]);
      line(c, light ? "#cbd4dc" : "#263648", 1, [
        [234, i * 45],
        [660, i * 45],
      ]);
    }
    if (route.length) {
      c.lineJoin = "round";
      line(c, light ? "#ffffff" : "#080f1d", 14, route);
      line(c, tone, 7, route);
      const [x, y] = route[state.index] ?? route[0];
      circle(c, x, y, 11, white);
      circle(c, x, y, 8, "#ea393d");
    }
    box(c, background, 250, 12, 207, 40, 8);
    text(c, road.name, 353, 33, 21, ink);
    if (id !== "tesla" && id !== "model3") return;
    text(c, state.speed, 87, 74, 78, ink, 500);
    text(c, "km/h", 177, 96, 20, ink, 400);
    for (const [i, value] of ["P", "R", "N", "D"].entries()) {
      const active = state.gear === value;
      if (active) box(c, tone, 44 + i * 39, 127, 30, 28, 4);
      text(c, value, 59 + i * 39, 142, 18, active ? white : light ? "#6e7a8a" : "#a5adb5");
    }
    digitalRoad(c, 117, 171, 185, 163, light);
    box(c, "#11151d", 0, 346, 660, 54);
    for (const x of [71, 589]) {
      text(c, "21.0°", x, 376, 22);
      line(c, silver, 2.5, [
        [x - 42, 380],
        [x - 48, 373],
        [x - 42, 366],
      ]);
      line(c, silver, 2.5, [
        [x + 42, 380],
        [x + 48, 373],
        [x + 42, 366],
      ]);
    }
    for (let i = 0; i < 5; i++) {
      const x = 198 + 66 * i;
      box(c, ["#343b46", "#217cfa", "#1bca78", "#ee5561", "#657181"][i], x - 16, 358, 32, 32, 8);
      text(c, ["✳", "➤", "♫", "◀", "⋯"][i], x, 376, 20);
    }
  };
}

function badge(c: Brush, id: CabinCar) {
  if (id === "spyderrs") {
    c.fillStyle = "#e7b33e";
    c.beginPath();
    c.moveTo(67, 33);
    c.quadraticCurveTo(150, 10, 233, 33);
    c.lineTo(221, 142);
    c.quadraticCurveTo(208, 191, 150, 217);
    c.quadraticCurveTo(92, 191, 79, 142);
    c.fill();
    text(c, "PORSCHE", 150, 47, 25, dark, 800);
    for (let i = 0; i < 5; i++) box(c, i % 2 ? "#bf2821" : "#191c22", 87, 65 + i * 20, 126, 16);
    circle(c, 150, 117, 38, "#dfa61f");
    text(c, "♞", 150, 119, 58, dark);
  } else if (id === "octavia") {
    circle(c, 150, 120, 103, silver);
    circle(c, 150, 120, 93, "#121518");
    text(c, "ŠKODA", 150, 74, 31);
    c.fillStyle = "#75bc31";
    c.beginPath();
    c.moveTo(75, 111);
    c.quadraticCurveTo(169, 67, 189, 141);
    c.lineTo(216, 135);
    c.lineTo(201, 163);
    c.lineTo(115, 163);
    c.fill();
    circle(c, 163, 124, 7, dark);
  } else if (id === "mustang") {
    c.fillStyle = "#d7e1ef";
    c.beginPath();
    for (const [x, y] of [
      [10, 118],
      [51, 84],
      [71, 53],
      [90, 67],
      [153, 96],
      [226, 85],
      [266, 99],
      [297, 143],
      [248, 113],
      [254, 136],
      [222, 151],
      [270, 171],
      [219, 165],
      [194, 146],
      [220, 123],
      [173, 132],
      [111, 126],
      [68, 151],
      [39, 187],
      [41, 160],
      [76, 126],
      [24, 141],
      [8, 151],
      [21, 123],
      [74, 102],
      [61, 86],
    ])
      c.lineTo(x, y);
    c.fill();
  } else if (id === "veyron") {
    c.save();
    c.translate(150, 120);
    c.scale(-1, 1);
    text(c, "E", 29, 5, 140, "#e1e3e8", 800);
    c.restore();
    text(c, "B", 180, 125, 140, "#e1e3e8", 800);
  } else {
    text(c, id === "ae86" ? "T R U E N O" : "T E S L A", 150, 117, id === "ae86" ? 39 : 44, "#d9dee4", 600);
    if (id === "ae86") box(c, "#cf3d32", 26, 149, 248, 6);
  }
}

function painter(kind: Panel, id: CabinCar, night: boolean, road: Road) {
  if (kind === "map") return navigation(road, id, night);
  if (kind === "pcm") {
    const map = navigation(road, id, night);
    return (c: Brush, state: Reading) => {
      c.save();
      c.scale(1, 1.14);
      map(c, state);
      c.restore();
      box(c, "#0c0f14", 0, 0, 235, 400);
      const accent = accents[id];
      text(
        c,
        id === "spyderrs" ? "PORSCHE" : id === "evo10" ? "EVOLUTION" : id === "mustang" ? "MUSTANG" : "ŠKODA",
        117,
        44,
        24,
        white,
      );
      line(c, accent, 5, [
        [22, 79],
        [212, 79],
      ]);
      text(c, state.speed, 115, 149, 82, white);
      text(c, "km/h", 115, 211, 21, silver);
      text(c, state.gear + "    " + state.rpm + " rpm", 115, 269, 24, accent);
      for (let i = 0; i < 16; i++)
        box(c, i * 100 < state.load * 16 ? accent : "#36404c", 24 + i * 12, 300, 10, 14);
      box(c, "#0c0f14", 0, 344, 660, 56);
      for (const [i, s] of ["TUNER", "MEDIA", "PHONE", "NAV", "CAR"].entries()) {
        text(c, s, i * 132 + 66, 375, 22, i === 3 ? accents[id] : silver);
        if (i === 3) box(c, accents[id], 412, 344, 99, 5);
      }
    };
  }
  if (kind === "trip")
    return (c: Brush, state: Reading) => {
      box(c, "#090d13", 0, 0, 196, 165);
      const tone = accents[id];
      text(c, state.gear, 96, 28, 40, tone);
      line(c, tone, 3, [
        [18, 57],
        [178, 57],
      ]);
      text(c, state.speed, 96, 100, 69, white);
      text(c, "km/h", 96, 146, 24, silver);
    };
  if (kind === "tachometer" || kind === "speedometer" || kind === "load")
    return (c: Brush, state: Reading) => {
      const rs = id === "spyderrs";
      const accent = rs ? "#f53d24" : "#ff4029";
      if (kind === "speedometer")
        dial(c, 150, 150, 149, state.speed, rs ? 360 : 300, rs ? 40 : 30, "km/h", white, accent);
      else if (kind === "tachometer") {
        dial(c, 150, 150, 149, state.rpm / 1000, rs ? 10 : 9, 1, "×1000", rs ? dark : white, accent, rs);
        if (rs) {
          text(c, state.gear, 150, 110, 32, dark);
          box(c, dark, 101, 230, 98, 36, 6);
          text(c, state.speed, 150, 249, 30);
        }
      } else {
        circle(c, 150, 150, 149, "#11171f");
        circle(c, 150, 150, 143, silver, 5);
        text(c, "SPORT", 150, 65, 21, accents[id]);
        text(c, state.rpm, 150, 120, 45);
        text(c, "rpm", 150, 160, 21, silver);
        text(c, state.load + " %", 150, 217, 24);
        for (let i = 0; i < 20; i++) box(c, i * 5 < state.load ? accents[id] : "#333d4d", 62 + i * 9, 185, 7, 11);
      }
    };
  if (kind === "cluster") return (c: Brush, state: Reading) => cluster(c, id, state, night);
  if (kind === "stereo")
    return (c: Brush, state: Reading) => {
      box(c, "#101411", 0, 0, 520, 112);
      text(c, "TOYOTA", 83, 41, 30, "#f9b777");
      text(c, "STEREO", 83, 80, 22, "#b88d60");
      for (let i = 0; i < 15; i++)
        box(c, i < state.load * 0.15 ? "#feb95c" : "#494132", 180 + i * 21, 35, 15, 47, 1);
    };
  if (kind === "chronograph")
    return (c: Brush, state: Reading) => {
      circle(c, 120, 120, 119, "#090d10");
      for (let i = 0; i < 60; i++) {
        const a = (i * tau) / 60;
        const s = Math.sin(a),
          t = -Math.cos(a);
        const inner = i % 5 === 0 ? 85 : 98;
        line(c, white, i % 5 === 0 ? 4 : 2, [
          [120 + s * inner, 120 + t * inner],
          [120 + s * 108, 120 + t * 108],
        ]);
        if (i % 5 === 0) text(c, i || 60, 120 + s * 65, 120 + t * 65, 18);
      }
      for (const [period, radius, color] of [
        [3600, 54, white],
        [60, 92, "#ffa434"],
      ] as const) {
        const a = (state.seconds * tau) / period;
        line(c, color, 4, [
          [120, 120],
          [120 + Math.sin(a) * radius, 120 - Math.cos(a) * radius],
        ]);
      }
      circle(c, 120, 120, 7, silver);
    };
  return (c: Brush) => badge(c, id);
}

export function bindInstruments(body: T.Group, road?: Road, night = false) {
  const tail = body.getObjectByName("rear-led") as T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>;
  const cabin = body.getObjectByName("cockpit")!;
  const id = cabin.userData.vehicle as CabinCar;
  const panels: ((reading: Reading) => void)[] = [];
  function initialize() {
    if (!road) return;
    cabin.traverse((node) => {
      const kind = node.userData.panel as Panel;
      if (!kind || !(node instanceof T.Mesh)) return;
      const material = node.material as T.MeshBasicMaterial;
      const draw = painter(kind, id, night, road);
      const canvas = document.createElement("canvas");
      const size = {
        cluster: [820, 294],
        map: [660, 400],
        badge: [300, 240],
        stereo: [520, 112],
        chronograph: [240, 240],
        trip: [196, 165],
        pcm: [660, 400],
        tachometer: [300, 300],
        speedometer: [300, 300],
        load: [300, 300],
      }[kind];
      canvas.width = size[0];
      canvas.height = size[1];
      const brush = canvas.getContext("2d")!;
      const texture = new T.CanvasTexture(canvas);
      texture.colorSpace = T.SRGBColorSpace;
      texture.generateMipmaps = false;
      texture.minFilter = T.LinearFilter;
      material.map = texture;
      material.needsUpdate = true;
      material.addEventListener("dispose", () => texture.dispose());
      let last = "";
      panels.push((state) => {
        const key =
          kind === "badge"
            ? "logo"
            : kind === "stereo"
              ? String(state.load)
              : kind === "chronograph"
                ? String(state.seconds)
                : [
                    state.speed,
                    state.gear,
                    state.rpm,
                    state.load,
                    state.braking,
                    kind === "map" || kind === "pcm" ? state.index : 0,
                  ].join("/");
        if (last === key) return;
        last = key;
        brush.save();
        draw(brush, state);
        brush.restore();
        texture.needsUpdate = true;
      });
    });
  }
  return (
    speedKmh: number,
    braking: boolean,
    car?: { gear?: number; rpm?: number; routeIndex?: number; throttle: number },
    seconds = 0,
  ) => {
    tail.material.color.set(braking ? "#ff5d50" : "#ee142c");
    if (!car || !road) return;
    if (!panels.length) initialize();
    const state = {
      speed: Math.round(Math.abs(speedKmh)),
      rpm: Math.round((car.rpm ?? 0) / 50) * 50,
      gear: car.gear === -1 ? "R" : id === "model3" || id === "tesla" ? "D" : String(car.gear ?? 1),
      load: Math.round(car.throttle * 20) * 5,
      braking,
      index: car.routeIndex ?? 0,
      seconds: Math.floor(seconds),
    };
    for (const draw of panels) draw(state);
  };
}
