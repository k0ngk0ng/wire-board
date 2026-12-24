export function monitor() {
  const stats = (window.dunePaints = {
    dust: 0,
    rubble: 0,
    bay: 0,
    shots: 0,
    flashes: 0,
    bursts: 0,
    phases: [],
    gaps: [],
    ticks: [],
    inputs: [],
    packets: [],
    markers: [],
  });
  const ctx = CanvasRenderingContext2D.prototype;
  const draw = ctx.drawImage,
    fill = ctx.fillRect,
    stroke = ctx.stroke;
  const active = (g) => g.canvas.matches("[data-map]") && !document.hidden;
  const visible = (g, x, y) => {
    const t = g.getTransform();
    const a = ((t.a * x + t.c * y + t.e) * 320) / g.canvas.width,
      b = ((t.b * x + t.d * y + t.f) * 224) / g.canvas.height;
    return (
      a > 0 &&
      b > 0 &&
      a < 320 &&
      b < 224 &&
      !(a >= 240 && b >= 144 && b < 208) &&
      !(a >= 270 && b < 115)
    );
  };
  let last = 0,
    lastTick = -1,
    painted = false,
    press = 0;
  ctx.drawImage = function (img, ...args) {
    if (active(this)) {
      painted = true;
      if (
        img?.src?.endsWith("/dune2/effects.png") &&
        visible(this, args[4] + args[6] / 2, args[5] + args[7] / 2)
      ) {
        const idx = (args[1] / 32) * 16 + args[0] / 32;
        if (idx >= 352 && idx < 372) stats.rubble++;
        if (idx >= 223 && idx <= 225) {
          stats.dust++;
          if (!stats.phases.includes(idx)) stats.phases.push(idx);
        }
        if (args[1] === 640 && args[0] < 96) stats.bay++;
        if (idx === 174 || (idx >= 263 && idx <= 282)) stats.shots++;
        if (idx >= 153 && idx <= 155) stats.flashes++;
        if (idx >= 183 && idx <= 212) stats.bursts++;
      }
    }
    return draw.call(this, img, ...args);
  };
  ctx.fillRect = function (...args) {
    if (
      this.fillStyle === "#fff6bc" &&
      active(this) &&
      visible(this, args[0], args[1])
    )
      stats.bay++;
    return fill.apply(this, args);
  };
  document.addEventListener(
    "pointerup",
    (e) => {
      if (e.target.matches("[data-map]")) press = e.timeStamp;
    },
    true,
  );
  ctx.stroke = function (...args) {
    const value = stroke.apply(this, args);
    const pending = stats.inputs.at(-1);
    if (
      press &&
      pending &&
      pending.order &&
      pending.pressed === press &&
      this.strokeStyle === "#d2ff61" &&
      active(this)
    ) {
      stats.markers.push(Math.round(performance.now() - press));
      press = 0;
    }
    return value;
  };
  const now = () => Math.round(performance.now());
  const size = (s) => new TextEncoder().encode(s).length;
  window.WebSocket = class extends WebSocket {
    constructor(...a) {
      super(...a);
      this.addEventListener("message", (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === "game") {
          const d = msg.game.data;
          stats.packets.push({
            at: now(),
            size: size(e.data),
            tick: d.tick,
            delta: !!d.delta,
            terrain: !!d.terrain,
            events: d.effects?.map((f) => f.id),
          });
        }
        if (msg.type === "ack") {
          const item = stats.inputs.find((r) => r.nonce === msg.nonce);
          if (item) {
            item.ackMs = now() - item.sent;
            item.status = msg.status;
          }
        }
      });
    }
    send(s) {
      const msg = JSON.parse(s);
      if (msg.type === "input")
        stats.inputs.push({
          nonce: msg.nonce,
          order: msg.action.type === "order",
          pressed: press,
          sent: now(),
          size: size(s),
        });
      return super.send(s);
    }
  };
  const sample = (now) => {
    const board = document.querySelector(".dune-board");
    if (board && !document.hidden && painted) {
      if (last && stats.gaps.length < 12000)
        stats.gaps.push(Math.round(now - last));
      last = now;
      const tick = Number(board.dataset.tick);
      if (tick !== lastTick) {
        stats.ticks.push([tick, Math.round(now)]);
        lastTick = tick;
      }
    } else if (!board || document.hidden) last = 0;
    painted = false;
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}
