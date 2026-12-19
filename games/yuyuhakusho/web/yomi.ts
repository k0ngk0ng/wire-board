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
  204: "strike2",
  206: "strike3",
  208: "strike9",
  210: "strike4",
  212: "strike0",
  214: "strike2",
  216: "strike5",
  218: "strike1",
  220: "strike4",
  222: "strike7",
  224: "strike2",
  226: "strike3",
  228: "strike4",
  230: "strike5",
  232: "strike1",
  234: "power8",
  236: "power9",
  238: "power2",
  240: "power0",
  242: "power0",
  244: "react10",
  246: "react10",
  248: "react4",
  250: "react11",
  252: "power4",
  254: "power5",
  256: "power6",
};

export function yomiSprite(code: number, parameter: number, frame: number) {
  const phase = (frame >> 2) & 3;
  const shield = "energy" + phase;
  const shot = "energy" + (4 + phase);
  const burst = "energy" + (8 + phase);
  const pose = code & 255;
  if (!(code & 0x8000))
    return { key: code === 0x1000 ? shot : code === 0x2000 ? burst : shield };
  const guard = pose === 9 || pose === 10 || pose === 0x2c || pose === 0x2d;
  const high = pose === 9 || pose === 0x2c;
  if (guard)
    return {
      key: high ? "react3" : "react1",
      effect: shield,
      dy: high ? -40 : -30,
      size: high ? 100 : 79,
    };
  if (pose === 0x11) return { key: "react11" };
  if (pose === 0x14) return { key: "power0" };
  if (pose === 0x13)
    return {
      key: "power" + (8 + ((frame >> 3) & 1)),
      effect: shield,
      dy: -42,
      size: 94,
    };
  if (pose === 0xa3) return { key: motion[parameter] ?? "power5" };
  if (pose === 0xac) return { key: parameter === 106 ? "move11" : "power11" };
  if (pose >= 0xa0 && pose <= 0xa2) {
    if (parameter === 200) return { key: "power6" };
    if (parameter === 204 || (parameter === 212 && pose !== 0xa1))
      return { key: "power7" };
    if (parameter === 206 || parameter === 214 || parameter === 218)
      return { key: "power2" };
    return { key: "strike0" };
  }
  if (pose === 0xa4) return { key: parameter === 66 ? "power0" : "power1" };
  if (pose === 0xa6) return { key: parameter === 58 ? "react1" : "move8" };
  const key = motion[parameter] ?? "move0";
  if (pose === 0xa8 && parameter === 154)
    return { key, effect: shot, dy: -47, dx: 33, size: 31 };
  if (code & 0x4000 && pose < 9)
    return { key, effect: burst, dx: 1, dy: -47, size: 14 };
  return { key };
}
