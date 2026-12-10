export function recordEffect(path, kind, source) {
  const frameCanvas = document.querySelector(".dota-world");
  const width = frameCanvas.width,
    height = frameCanvas.height;
  const before = document.createElement("canvas"),
    current = document.createElement("canvas");
  before.width = current.width = width;
  before.height = current.height = height;
  const old = before.getContext("2d", { willReadFrequently: true }),
    ctx = current.getContext("2d", { willReadFrequently: true });
  const record = {
    frames: [],
    trail: [],
    particles: 0,
    path,
    kind,
    done: false,
  };
  let stopped = false,
    seen = false,
    endAt = 0,
    baseline = false;
  const saved = new Set();
  const view = window.dota.inspect();
  const endpoints = view.visibleObjects
    .filter((o) => o.kind === "hero")
    .map((o) => o.screen);
  const parent = view.visibleObjects.find((o) => o.battleId === source);
  const midpoint =
    source > 2 && parent
      ? parent.screen
      : endpoints.reduce(
          (p, v) => [
            p[0] + v[0] / endpoints.length,
            p[1] + v[1] / endpoints.length,
          ],
          [0, 0],
        );
  const cropX = Math.max(
    0,
    Math.min(width - 480, Math.round(midpoint[0] - 240)),
  );
  const cropY = Math.max(
    0,
    Math.min(height - 250, Math.round(midpoint[1] - 135)),
  );
  function shot(name, item) {
    if (saved.has(name)) return;
    saved.add(name);
    const sx = Math.round(item.screen[0]),
      sy = Math.round(item.screen[1]);
    const x = Math.max(0, Math.min(width - 33, sx - 16)),
      y = Math.max(0, Math.min(height - 33, sy - 16));
    const a = old.getImageData(x, y, 33, 33).data,
      b = ctx.getImageData(x, y, 33, 33).data;
    let pixels = 0,
      maxDifference = 0;
    for (let k = 0; k < a.length; k += 4) {
      const change = Math.max(
        Math.abs(a[k] - b[k]),
        Math.abs(a[k + 1] - b[k + 1]),
        Math.abs(a[k + 2] - b[k + 2]),
      );
      if (change >= 24) pixels++;
      maxDifference = Math.max(maxDifference, change);
    }
    const crop = document.createElement("canvas");
    crop.width = 480;
    crop.height = 250;
    const ox = cropX,
      oy = cropY;
    crop
      .getContext("2d")
      .drawImage(
        current,
        ox,
        oy,
        crop.width,
        crop.height,
        0,
        0,
        crop.width,
        crop.height,
      );
    record.frames.push({
      name,
      screen: [sx, sy],
      world: item.world,
      cropPoint: [sx - ox, sy - oy],
      pixels,
      maxDifference,
      painted: item.painted,
      image: crop.toDataURL("image/png"),
    });
  }
  function sample() {
    if (stopped) return;
    const fx = window.dota.inspectEffects();
    ctx.drawImage(frameCanvas, 0, 0);
    const flight = fx.flights.find(
      (p) => p.path === path && p.source === source,
    );
    const impact = fx.bursts.find(
      (p) =>
        p.source === source &&
        (p.path === path ||
          (kind === "artillery" && p.path.endsWith("flyingmachineimpact.mdx"))),
    );
    if (!baseline || (!seen && !flight && !impact)) {
      old.drawImage(current, 0, 0);
      baseline = true;
    }
    if (flight) {
      seen = true;
      record.trail.push({
        screen: flight.screen,
        world: flight.world,
        fraction: flight.fraction,
      });
      if (flight.fraction < 0.36) shot("launch", flight);
      if (flight.fraction >= 0.36 && flight.fraction < 0.74)
        shot("flight", flight);
      if (flight.fraction >= 0.74) shot("approach", flight);
    }
    if (impact && seen) {
      if (!endAt) endAt = performance.now() + 110;
      if (performance.now() >= endAt) {
        shot("impact", impact);
        record.particles = fx.particles;
        record.done = true;
        return;
      }
    }
    requestAnimationFrame(sample);
  }
  window.effectRecording = record;
  if (window.stopEffectRecording) window.stopEffectRecording();
  window.stopEffectRecording = () => {
    stopped = true;
  };
  requestAnimationFrame(sample);
  return true;
}
