import { connect, createServer } from "node:net";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

export async function delayLink(origin) {
  let delay = 0;
  const target = new URL(origin);
  const sockets = new Set();
  const proxy = createServer((local) => {
    const remote = connect(Number(target.port), target.hostname);
    function pipe(src, dest) {
      sockets.add(src);
      let last = 0;
      function forward(fn) {
        const now = performance.now();
        last = Math.max(now + delay, last);
        if (last <= now) fn();
        else setTimeout(fn, Math.ceil(last - now));
      }
      src.on("data", (chunk) =>
        forward(() => {
          if (!dest.destroyed && !dest.write(chunk)) src.pause();
        }),
      );
      dest.on("drain", () => src.resume());
      src.on("end", () => forward(() => dest.end()));
      src.on("close", () => sockets.delete(src));
      src.on("error", () => dest.destroy());
    }
    pipe(local, remote);
    pipe(remote, local);
  });
  await new Promise((ok, fail) =>
    proxy.once("error", fail).listen(0, "127.0.0.1", ok),
  );
  return {
    origin: "http://127.0.0.1:" + proxy.address().port,
    delay: (ms) => {
      delay = ms;
    },
    stop: () => {
      proxy.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}

function summarize(info) {
  const { ticks, packets, inputs, gaps, markers, elapsed } = info;
  const times = (xs) => {
    const samples = [...xs].sort((a, b) => a - b);
    return {
      count: xs.length,
      median: samples[Math.floor(xs.length / 2)],
      p95: samples[Math.ceil(xs.length * 0.95) - 1],
      max: samples.at(-1),
    };
  };
  const updates = packets.filter((p) => p.delta);
  const events = updates.flatMap((p) => p.events ?? []);
  const steps = ticks.at(-1)[0] - ticks[0][0];
  const deltaMs = ticks.at(-1)[1] - ticks[0][1] - steps * 160;
  const details = {
    elapsed,
    steps,
    deltaMs,
    fps: Math.floor((gaps.length * 1000) / elapsed),
    frameMs: times(gaps),
    localMarkerMs: times(markers),
    inputBytes: times(inputs.map((p) => p.size)),
    ackMs: times(inputs.map((p) => p.ackMs)),
    deltaBytes: times(updates.map((p) => p.size)),
    avgBytes: Math.ceil(
      updates.reduce((s, p) => s + p.size, 0) / updates.length,
    ),
    events: events.length,
    repeats: events.length - new Set(events).size,
    full: packets.length - updates.length,
  };
  return details;
}

export async function checkDelivery(clients, delay, out) {
  const reports = [];
  for (const { page, state } of clients) {
    await page.waitForFunction(
      (t) => Number(document.querySelector(".dune-board")?.dataset.tick) > t,
      (await state()).game.data.tick,
    );
  }
  for (const latency of [0, 150]) {
    delay(latency);
    await clients[0].page.waitForTimeout(650);
    const samples = await Promise.all(
      clients.map(async ({ page }, i) => {
        const use = (item) => (i ? item.tap() : item.click());
        const map = page.locator("[data-map]");
        const box = await map.boundingBox();
        await page.evaluate(() => {
          const stats = window.dunePaints;
          for (const key of ["ticks", "gaps", "inputs", "markers", "packets"])
            stats[key] = [];
          stats.start = performance.now();
        });
        for (let n = 0; n < 6; n++) {
          await use(page.locator("[data-options]"));
          await use(page.locator("[data-dune-army]"));
          await page
            .locator("[data-selected=quad]")
            .waitFor({ timeout: 2000 })
            .catch(async (e) => {
              await page.screenshot({
                path: resolve(out, "order-" + i + ".png"),
              });
              const d = (await clients[i].state()).game.data;
              console.error(
                i,
                n,
                await page
                  .locator(".dune-board")
                  .evaluate((el) => ({ ...el.dataset })),
                d.tick,
                d.units
                  .filter((u) => u.owner === i)
                  .map((u) => [u.kind, u.mode]),
              );
              throw e;
            });
          const position = {
            x: (box.width * (n % 2 ? 39 : 229)) / 320,
            y: (box.height * 132) / 224,
          };
          if (i) {
            await use(
              page.getByRole("button", { name: "四轮车 · 指令", exact: true }),
            );
            await use(page.getByRole("button", { name: "移动", exact: true }));
            await map.tap({ position });
          } else await map.click({ position, button: "right" });
          await page.waitForTimeout(850);
        }
        return page.evaluate(() => ({
          ...window.dunePaints,
          elapsed: Math.round(performance.now() - window.dunePaints.start),
        }));
      }),
    );
    const reportsNow = samples.map(summarize);
    reports.push({
      oneWayDelayMs: [0, latency],
      desktop: reportsNow[0],
      touch: reportsNow[1],
    });
    writeFileSync(
      resolve(out, "delivery.json"),
      JSON.stringify(reports, null, 2),
    );
    writeFileSync(
      resolve(out, "traffic-" + latency + ".json"),
      JSON.stringify(samples),
    );
    for (const [i, r] of reportsNow.entries()) {
      assert(r.steps >= 30 && Math.abs(r.deltaMs) <= 320);
      assert(r.fps >= 30 && r.frameMs.p95 <= 50);
      assert(r.deltaBytes.count >= 30 && r.avgBytes < 4096 && !r.repeats);
      assert(!samples[i].packets.some((p) => p.delta && p.terrain));
      assert(
        r.ackMs.count === 6 && samples[i].inputs.every((p) => p.status === 200),
      );
      assert(r.localMarkerMs.count === 6 && r.localMarkerMs.max < 100);
      if (i && latency)
        assert(
          r.ackMs.median >= latency * 2 && r.localMarkerMs.max < r.ackMs.median,
        );
    }
  }
  const [a, b] = clients;
  const old = (await b.state()).game.data;
  const owned = old.units.find((u) => u.owner === 1 && u.kind === "quad");
  await b.page.reload();
  await b.page.waitForFunction(
    (t) => Number(document.querySelector(".dune-board")?.dataset.tick) > t,
    old.tick,
  );
  const current = (await b.state()).game.data;
  const other = (await a.state()).game.data;
  assert(current.units.some((u) => u.owner === 1 && u.id === owned.id));
  assert(Math.abs(other.tick - current.tick) <= 2);
  assert(current.players[1].harvest >= old.players[1].harvest);
  delay(0);
  writeFileSync(
    resolve(out, "reconnect.json"),
    JSON.stringify({
      from: old.tick,
      to: current.tick,
      desktop: other.tick,
      unit: owned.id,
    }),
  );
}
