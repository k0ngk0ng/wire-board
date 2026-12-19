const motion: Record<number, string> = {
  2: "move0",
  4: "move1",
  6: "move2",
  8: "move3",
  18: "react0",
  20: "move4",
  22: "move5",
  26: "move6",
  28: "move7",
  30: "move4",
  34: "move6",
  36: "move8",
  38: "move8",
  40: "react1",
  58: "move10",
  62: "move10",
  64: "move9",
  66: "react0",
  70: "move10",
  72: "move11",
  76: "power8",
  78: "react1",
  86: "strike0",
  88: "strike4",
  90: "strike5",
  92: "strike4",
  106: "strike2",
  108: "strike3",
  110: "strike9",
  112: "strike1",
  116: "strike6",
  118: "strike7",
  120: "move8",
  122: "strike7",
  124: "strike6",
  130: "strike11",
  132: "move11",
  136: "strike8",
  138: "strike9",
  140: "strike5",
  142: "strike9",
  144: "strike10",
  146: "strike11",
  148: "move11",
  152: "power1",
  154: "power3",
  156: "power8",
  158: "power9",
  160: "power10",
  162: "power9",
  164: "react4",
  166: "react5",
  168: "react4",
  170: "react5",
  172: "react8",
  174: "react6",
  176: "react8",
  178: "react6",
  180: "react6",
  182: "react7",
  184: "react7",
  186: "react8",
  188: "react6",
  192: "react8",
  194: "react9",
  200: "power4",
};
type Aura = {
  frame: string;
  width: number;
  height: number;
  x: number;
  y: number;
  alpha: number;
};
type Sprite = { key: string; effects: Aura[] };

function aura(
  frame: string,
  width: number,
  height: number,
  x: number,
  y: number,
  alpha = 1,
): Aura {
  return { frame, width, height, x, y, alpha };
}
function glow(frame: string, size: number, x: number, y: number, alpha = 1) {
  return aura(frame, size, size, x, y, alpha);
}

export function yomiSprite(
  code: number,
  parameter: number,
  frame: number,
  tick: number,
): Sprite {
  const pose = code & 255;
  const phase = (frame >> 2) & 3;
  const shield = "energy" + phase;
  const burst = "energy" + (8 + phase);
  const empowered = (code & 0x4000) !== 0;
  const variant = (code >> 8) & 3;
  const effects: Aura[] = [];
  if ((code & 0x1000) === 0) {
    let key = motion[parameter] ?? "move0";
    if (pose === 9 || pose === 0x2c) {
      key = "react3";
      effects.push(glow(shield, 100, 0, -40));
    } else if (pose === 10 || pose === 0x2d) {
      key = "react1";
      effects.push(glow(shield, 79, 0, -30));
    } else if (pose === 0x11) key = "react11";
    else if (pose === 0x14) key = "power0";
    else if (pose === 0x13) {
      key = "power" + (8 + ((frame >> 3) & 1));
      effects.push(glow(shield, 94, 0, -42));
    }
    if (empowered && pose <= 10) effects.push(glow(burst, 17, 1, -47));
    return { key, effects };
  }
  if (empowered) effects.push(glow(shield, 94, 0, -43, 0.54));
  let key = "move0";
  if (pose === 0x50) {
    if (code & 0x2000) {
      key = tick < 15 ? "stance1" : tick < 21 ? "stance2" : "stance3";
      if (tick >= 14 && tick <= 21)
        effects.push(glow("ritual" + (8 + ((tick - 14) >> 1)), 54, 38, -51));
    } else if (tick <= 13) {
      key = "stance0";
      effects.push(glow("ritual" + (4 + phase), 18 + tick * 2, 6, -64, 0.72));
    } else key = tick < 20 ? "stance1" : "strike0";
  } else if (pose === 0x51) {
    const fast = variant === 1;
    const start = fast ? 8 : 15;
    const age = tick - start;
    const reach = fast ? 72 : 108;
    if (age < 0) {
      key = tick * 2 < start ? "stance4" : "stance5";
      effects.push(glow(burst, 18 + tick, 0, -43));
    } else {
      key = age < 7 ? "stance6" : "stance7";
      if (age < 11) {
        const width = 2 * (reach - Math.max(0, 2 - age) * 24) + 16;
        effects.push(
          aura(
            "ritual" + Math.min(3, Math.floor(age / 2)),
            width,
            Math.round(width * 0.52),
            0,
            -22,
            Math.min(1, (11 - age) / 6),
          ),
        );
      }
    }
  } else if (pose === 0x52 || pose === 0x53) {
    const last = pose === 0x53 ? 51 : [28, 18, 20][variant];
    if (tick < 6) key = "stance8";
    else if (tick < last - 5) key = pose === 0x53 ? "power10" : "stance9";
    else if (tick < last + 3) key = "stance10";
    else key = tick < last + 11 ? "stance11" : "stance4";
    if (tick < last) effects.push(glow("ritual8", tick < 6 ? 15 : 26, 10, -54));
  } else if (pose === 0x54) {
    if (tick < 24) {
      key = tick < 5 ? "move10" : "power11";
      effects.push(glow(burst, 35, 28, -21));
    } else {
      key = tick < 32 ? "stance11" : "react9";
      const width = 92 + Math.min(5, tick - 24) * 12;
      effects.push(
        aura(
          "ritual" + Math.min(3, (tick - 24) >> 1),
          width,
          58,
          0,
          -10,
          Math.min(1, (38 - tick) / 8),
        ),
      );
    }
  } else if (pose === 0x55) {
    key = tick < 6 ? "stance4" : tick < 13 ? "stance7" : "move8";
    if (tick >= 5 && tick < 18)
      effects.push(
        aura(
          "ritual" + Math.min(3, (tick - 5) >> 1),
          120,
          26,
          0,
          -9,
          Math.min(1, (18 - tick) / 7),
        ),
      );
  }
  return { key, effects };
}

export function yomiSeal(
  code: number,
  tick: number,
  x: number,
  y: number,
): Aura[] {
  if ((code & 0x1000) === 0) return [];
  const action = code & 255;
  if (action !== 0x52 && action !== 0x53) return [];
  const ultimate = action === 0x53;
  const variant = (code >> 8) & 3;
  const last = ultimate ? 51 : [28, 18, 20][variant];
  const radius = ultimate ? 65 : [19, 15, 24][variant];
  const effects: Aura[] = [];
  if (tick < last) {
    const size = 2 * radius + Math.round(((last - tick) * 57) / last);
    const frame = tick >= last - 4 ? 7 : 4 + (Math.floor(tick / 3) % 3);
    effects.push(
      glow("ritual" + frame, size, x, y, Math.min(0.9, (tick + 1) / 6)),
    );
    if (ultimate)
      effects.push(glow("energy" + ((tick >> 2) & 3), size + 15, x, y, 0.62));
  }
  for (const impact of ultimate ? [16, 27, 38, 51] : [last]) {
    const age = tick - impact;
    if (age < 0 || age >= 10) continue;
    const size = impact === last ? radius * 2 + 32 : 76;
    effects.push(
      glow(
        "ritual" + (8 + Math.min(3, Math.floor(age / 2))),
        size,
        x,
        y,
        Math.min(1, (10 - age) / 4),
      ),
    );
  }
  return effects;
}
