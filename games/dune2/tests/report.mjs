import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const root = resolve(".local/dune2/parity");
mkdirSync(resolve(root, "evidence"), { recursive: true });
const read = (name) => readFileSync(resolve(root, name), "utf8");
const load = (name) => JSON.parse(read(name + ".json"));
const films = {};
function film(name) {
  const path = resolve(root, name + ".mp4");
  const duration = Number(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      path,
    ]),
  );
  assert(Math.round(duration * 1000) > 9000);
  films[name] = {
    seconds: duration,
    sha256: createHash("sha256").update(readFileSync(path)).digest("hex"),
  };
}
const observed = load("evidence/original");
const samples = load("evidence/rules/original");
const checks = load("evidence/rules/comparison");
const events = load("evidence/rules/events");
const flight = load("evidence/md/flight");
const rea = load("evidence/rea/index");
const nativeFunctions = new Set(rea.map((entry) => entry.fn)).size;
assert.equal(observed.rom, samples.rom);
assert.equal(samples.duels.length, 32);
assert.equal(events.length, samples.duels.length);
assert.equal(samples.moving.length, 40);
const misses = samples.moving.filter(
  ({ trace }) => trace.at(-1)[2] === 200,
).length;
for (const [test, [passed, count]] of Object.entries(checks))
  assert(count > 0 && passed === count, test);
for (const key of [
  "travel",
  "mining",
  "unloading",
  "inRange",
  "towers",
  "craters",
  "deviation",
  "trajectory",
  "movingHP",
  "movingPosition",
  "pairedImpacts",
  "streamedPosition",
  "demolition",
  "duel",
  "path",
  "foundations",
])
  assert(checks[key], key);
assert.equal(flight.length, 330);
for (const row of flight) assert.deepEqual(row.actual, row.expected);
const trajectories = samples.duels.map((d, n) => {
  const event = events[n];
  assert.equal(event.kind, d.kind);
  const rows = d.trace.slice(0, -1).map(([x, y, angle], i) => {
    const [u, v, heading] = event.track.slice(i * 3, i * 3 + 3);
    assert.deepEqual([u - 8320, v - 8320, heading], [x, y, angle]);
    return [i + 1, x + "，" + y, u - 8320 + "，" + (v - 8320), angle, heading];
  });
  return { kind: d.kind, dx: d.dx, dy: d.dy, seed: d.seed, rows };
});
const names = {
  tank: "坦克",
  siege: "攻城坦克",
  devastator: "毁灭者",
  trike: "三轮车",
  quad: "四轮车",
  soldier: "步兵",
  trooper: "重装兵",
  troopers: "重兵小队",
  launcher: "导弹车",
  sonic: "声波坦克",
};
const traceOptions = trajectories
  .map((d, n) => {
    assert(names[d.kind]);
    return (
      '<option value="' +
      n +
      '">' +
      (n + 1) +
      " · " +
      names[d.kind] +
      "　(" +
      d.dx +
      ", " +
      d.dy +
      ")　" +
      d.seed.toString(16).padStart(6, "0") +
      "</option>"
    );
  })
  .join("");
const summaryRows = [
  ["地面行进", "crossing", "单格移动", "travel", "中间和到达坐标"],
  ["地形与寻路", "path", "完整路径", "routeCost", "路径代价"],
  ["武器", "inRange", "距离判定", "weapon", "有效发射"],
  ["连续射击", "pair", "生命与重装", "pairedImpacts", "双发落点组"],
  ["固定目标", "trajectory", "弹道和朝向", "duel", "生命读数"],
  ["移动目标", "movingPosition", "位置读数", "movingHP", "生命读数"],
  ["防御与爆破", "towers", "炮塔和导弹塔", "demolition", "特殊爆破"],
  ["爆炸", "blast", "衰减", "craters", "地表变化"],
  ["控制与建造", "deviation", "偏离者效果", "foundations", "地基覆盖"],
  ["采集车", "mining", "采集尝试", "unloading", "不同耐久卸货"],
]
  .map(
    ([name, k1, label1, k2, label2]) =>
      "<tr><td>" +
      name +
      "</td><td>" +
      label1 +
      "</td><td>" +
      checks[k1].join(" / ") +
      "</td><td>" +
      label2 +
      "</td><td>" +
      checks[k2].join(" / ") +
      "</td></tr>",
  )
  .join("");
const collection = observed.harvest;
assert.equal(
  collection.transfers.reduce((s, t) => s + t.credits, 0),
  700,
);
assert.equal(Object.values(observed.starts).length, 6);
for (const round of Object.values(observed.starts))
  assert(round.groundMismatch === 0 && round.terrainMatches === 4096);
film("evidence/md-refinery");
film("evidence/md-combat");
const fields = load("evidence/controls/openings/field");
const series = load("evidence/controls/openings/openings-result");
const sprites = load("evidence/md/animated-pixels");
assert.equal(fields.length, 6);
assert.equal(series.length, 6);
assert.equal(sprites.length, 16);
assert([...fields, ...series, ...sprites].every((row) => row.mismatch === 0));
assert(series.every((s) => s.frames === 180));
const distinct = Object.values(load("evidence/md/openings")).reduce(
  (n, s) => n + s.distinct,
  0,
);
const timings = {};
const sounds = JSON.parse(
  readFileSync(resolve(".local/dune2/campaign/evidence/sounds.json")),
);
function verifyMusic(scene, titles) {
  const tracks = scene.playback
    .filter((item) => item.duration > 90)
    .map((item) => Math.round(item.duration * 1000));
  for (const title of titles) {
    const song = sounds[title];
    assert(
      tracks.includes(Math.round((song.frames * 1000) / song.rate)),
      title,
    );
  }
  return tracks;
}
const reports = {},
  network = [];
for (const edition of ["classic", "remastered"]) {
  const dir = "results/" + edition + "/";
  const houses = load(dir + "technology/houses");
  assert.deepEqual(
    houses.map((item) => item.special),
    ["sonic", "devastator", "deviator"],
  );
  assert(houses.every((item) => item.used > item.produced));
  assert.deepEqual(load(dir + "mixed/browser").winners, [2]);
  const reconnect = load(dir + "mixed/reconnect");
  assert(
    reconnect.from < reconnect.to &&
      Math.abs(reconnect.desktop - reconnect.to) <= 2,
  );
  const traffic = load(dir + "mixed/delivery");
  assert.equal(traffic.length, 2);
  for (const link of traffic)
    for (const device of ["desktop", "touch"]) {
      const rec = link[device];
      assert(
        rec.localMarkerMs.count === 6 &&
          rec.localMarkerMs.max < 100 &&
          rec.ackMs.count === 6 &&
          rec.repeats === 0 &&
          rec.frameMs.p95 <= 50 &&
          rec.fps >= 30,
      );
      if (link.oneWayDelayMs[1] && device === "touch")
        assert(rec.ackMs.median >= 300);
      network.push({
        edition,
        delayed: link.oneWayDelayMs[1] > 0,
        device,
        ...rec,
      });
    }
  const economy = {};
  for (const key of ["arrakis8", "arrakis17", "arrakis27"]) {
    const map = load(dir + key + "/map");
    assert(map.edition === edition && map.battlefield === key && map.mouse);
    assert.equal(map.capacity, key === "arrakis8" ? 3 : 2);
    assert.equal(map.loaded.length, map.capacity);
    const { phases, paints } = load(dir + key + "/cycle-0");
    assert(phases.some((e) => e.mode === "exit" && e.earned === 700));
    assert(paints.dust > 0 && paints.bay > 0);
    economy[key] = {
      phases,
      dust: paints.dust,
      bay: paints.bay,
      tracksMs: verifyMusic(
        map,
        key === "arrakis17" ? ["command"] : ["trenching"],
      ),
    };
  }
  const { shots, flashes, bursts } = load(dir + "arrakis8/combat");
  assert(shots && flashes && bursts);
  const combat = load(dir + "arrakis8/impacts");
  assert(
    combat.filter((e) => e.kind === "siege" && e.track?.length).length >= 2,
  );
  assert(combat.filter((e) => e.kind === "explosion").length >= 2);
  for (const scenario of ["1", "room", "arrakis8", "arrakis17", "arrakis27"]) {
    const log = dir + edition + "-" + scenario;
    assert(read(log + ".log").includes("PASS"), log);
    assert(read(log + ".host.log").includes("--- PASS: TestDuneBrowser"), log);
  }
  reports[edition] = {
    economy,
    shots,
    flashes,
    bursts,
    combat,
    houses,
    reconnect,
  };
  const md = load(dir + "economy/cycle-0");
  const longRoom = load(dir + "economy/map");
  assert.equal(longRoom.capacity, 2);
  assert.equal(longRoom.loaded.length, 2);
  const phaseTick = (k) => md.phases.find((row) => row.mode === k).tick;
  assert.equal(md.receipts.length, 100);
  assert(
    md.receipts.every((v, i) => v.increment === 7 && v.remaining === 99 - i),
  );
  assert(read(dir + edition + "-md.log").includes("PASS"));
  assert(read(dir + edition + "-md.host.log").includes("--- PASS"));
  const stamp = (k) => Math.max(0.2, (phaseTick(k) - md.phases[0].tick) * 0.16);
  timings[edition] = {
    mine: stamp("mining") + 4,
    enter: stamp("enter") - 2,
    leave: stamp("exit") - 2,
    fire: Math.max(
      1.8,
      combat.find((e) => e.kind === "siege").ms / 1000 - 0.25,
    ),
  };
  const ruins = load(dir + "arrakis8/ruins");
  assert(ruins.cells.length > 0 && ruins.painted > 0);
  reports[edition].ruins = ruins;
  reports[edition].original = {
    phases: md.phases,
    receipts: md.receipts,
    tracksMs: verifyMusic(longRoom, ["trenching"]),
  };
  for (const what of [
    "arrakis8/harvest",
    "arrakis8/combat",
    "arrakis8/destroy",
    "economy/harvest",
  ]) {
    const name = dir + what;
    execFileSync("ffmpeg", [
      "-nostdin",
      "-y",
      "-v",
      "error",
      "-i",
      resolve(root, name + ".webm"),
      "-vf",
      edition === "classic" ? "fps=25,scale=960:672:flags=neighbor" : "fps=25",
      "-pix_fmt",
      "yuv420p",
      "-an",
      "-codec:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      edition === "classic" ? "15" : "18",
      "-movflags",
      "+faststart",
      resolve(root, name + ".mp4"),
    ]);
    film(name);
  }
}
const server = read("evidence/server.log");
const supplies = Array.from(
  server.matchAll(
    /(arrakis\d+) two full deliveries \[([\d ]+)\] \[([\d ]+)\]/g,
  ),
  ([, map, first, second]) => ({
    map,
    first: first.split(" ").map(Number),
    second: second.split(" ").map(Number),
  }),
);
assert.equal(supplies.length, 3);
const seats = {
  arrakis8: "中央矿带",
  arrakis17: "南北沙海",
  arrakis27: "三角高地",
};
const payments = Object.entries(seats)
  .map(([name, label]) => {
    const record = supplies.find((item) => item.map === name);
    assert(
      record &&
        record.first.length === 3 &&
        record.first.every((tick, i) => tick > 0 && tick < record.second[i]),
    );
    return (
      "<tr><td>" +
      label +
      "</td>" +
      record.first
        .map(
          (tick, i) =>
            "<td>" +
            (tick * 0.16).toFixed(1) +
            " / " +
            (record.second[i] * 0.16).toFixed(1) +
            "</td>",
        )
        .join("") +
      "</tr>"
    );
  })
  .join("");
const wins = { 2: [0, 0], 3: [0, 0, 0] };
for (const [, group, winner] of server.matchAll(
  /\[([a-z ]+)\] ticks \d+ winner \[(\d)\]/g,
))
  wins[group.split(" ").length][Number(winner)]++;
assert.equal(
  wins[2].reduce((a, b) => a + b),
  9,
);
assert.equal(
  wins[3].reduce((a, b) => a + b),
  27,
);
assert.equal((server.match(/original match \d+/g) ?? []).length, 6);
assert.equal(
  (server.match(/arrakis\d+ [23] seats \d+ ticks/g) ?? []).length,
  6,
);
const dense = Array.from(
  server.matchAll(
    /dense rooms=(\d+) mobile=108 viewers=3 p50Us=(\d+) p95Us=(\d+) maxUs=(\d+) avgBytes=(\d+) maxBytes=(\d+)/g,
  ),
  (m) => m.slice(1).map(Number),
);
assert.equal(dense.length, 2);
assert(dense.every((data) => data[2] < 160000));
assert(
  server.includes("--- PASS: TestComputerMatches") &&
    read("evidence/race.log").includes("\nPASS\n"),
);
const evidence = {
  source: observed.rom,
  computers: { supplies, wins },
  mechanics: {
    checks,
    misses,
    duels: samples.duels.length,
    moving: samples.moving.length,
    tracked: flight.length,
    nativeFunctions,
  },
  films,
  reports,
  network,
  dense,
  fields,
  series,
  sprites,
  distinct,
  timings,
};
writeFileSync(
  resolve(root, "verification.json"),
  JSON.stringify(evidence, null, 2) + "\n",
);
function movie(title, file, battle, at) {
  return (
    "<article><h3>" +
    title +
    '</h3><video controls muted playsinline preload="metadata" src="' +
    file +
    ".mp4#t=" +
    at +
    '" data-mine="' +
    file +
    '" data-fire="' +
    battle +
    '"></video></article>'
  );
}
const rows = network
  .map(
    (d) =>
      "<tr><td>" +
      (d.edition === "classic" ? "经典" : "重制") +
      "</td><td>" +
      (d.delayed ? "触屏端增加 300 ms" : "正常") +
      "</td><td>" +
      (d.device === "desktop" ? "桌面" : "触屏") +
      "</td><td>" +
      d.localMarkerMs.median +
      "</td><td>" +
      d.ackMs.median +
      "</td><td>" +
      d.fps +
      "</td><td>" +
      d.frameMs.p95 +
      "</td><td>" +
      d.avgBytes +
      "</td></tr>",
  )
  .join("");
const html = `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>沙丘 2 · 实战对照</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#111314;color:#f5eee0;font:15px/1.65 system-ui,sans-serif}main{max-width:1520px;margin:auto;padding:36px 4vw 54px}h1,h2,h3,p{margin:0}h1{font-size:clamp(26px,3vw,40px);letter-spacing:.03em}h2{font-size:21px}h3{font-size:15px;margin:10px 0;color:#f8c379}p{color:#bfbdb8;margin:9px 0 16px}section{margin-top:34px;padding-top:24px;border-top:1px solid #373735}header,nav{display:flex;justify-content:space-between;gap:9px;align-items:center;flex-wrap:wrap}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}article{min-width:0}video,img{width:100%;display:block;border:1px solid #434340;border-radius:6px;background:#070808}video{aspect-ratio:10/7}button{font:inherit;background:#232627;border:1px solid #50514c;border-radius:6px;padding:6px 14px;color:inherit;cursor:pointer}button[aria-pressed=true]{color:#191710;background:#f0ae55;border-color:#f0ae55}button:hover{border-color:#f0ae55}.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;white-space:nowrap;font-variant-numeric:tabular-nums}th,td{text-align:right;border-bottom:1px solid #303231;padding:9px 10px}th{font-weight:500;color:#babcb6}th:first-child,td:first-child{text-align:left}a{color:#f6b856;margin-right:22px}a:hover{color:white}.pair{display:grid;grid-template-columns:1fr 1fr;gap:20px}small{font-size:13px;color:#f8c379;letter-spacing:2px}@media(max-width:800px){main{padding:18px}.grid,.pair{grid-template-columns:1fr}section{margin-top:24px}nav{margin-top:12px}h3{margin:6px 0}}
.pixels img{image-rendering:pixelated}.pixels h3{margin-bottom:4px}select{font:inherit;color:#fff;padding:6px 9px;background:#252929;border:1px solid #4e5356;border-radius:6px}a{display:inline-block}audio{vertical-align:middle;width:min(100%,310px)}.grid video{object-fit:contain}
#trace{max-width:100%}#positions td{font-family:ui-monospace,monospace}#physics h3{margin:0}.matrix td:nth-child(odd):not(:first-child){color:#ffe1a2}.matrix td:nth-child(even){color:#c7c6bd}summary{cursor:pointer;color:#f6b856}details{margin:18px 0}details[open] summary{margin-bottom:12px}a{padding:3px 0}#speed{max-width:120px}
</style>
<main>
<small>MEGA DRIVE　/　欧版实测</small>
<header><h1>沙丘 2 · 实战对照</h1><nav><button data-mode="mine" aria-pressed="true">采矿</button><button data-mode="enter" aria-pressed="false">进厂</button><button data-mode="leave" aria-pressed="false">离厂</button><button data-mode="fire" aria-pressed="false">交火</button><select id="speed" aria-label="播放速度"><option value="1">正常速度</option><option value="0.5">半速</option><option value="0.25">四分之一速</option></select><button id="play">一起播放</button></nav></header>
<p id="notes">采集车到达矿格后扬尘，矿层逐级变淡，耗尽后另找矿格。平台两段录像都选择原版采矿节奏。</p>
<div class="grid">${movie("MD 原版", "evidence/md-refinery", "evidence/md-combat", 0.3)}${movie("经典版", "results/classic/economy/harvest", "results/classic/arrakis8/combat", timings.classic.mine)}${movie("重制版", "results/remastered/economy/harvest", "results/remastered/arrakis8/combat", timings.remastered.mine)}</div>
<p>点击动作切换到对应片段。原版采矿录像分段截取，对战保留从生产到复采的连续画面。三段录像各自独立，均为无声画面。</p><a href="results/classic/arrakis8/destroy.mp4#t=7">经典版 · 摧毁建造厂</a><a href="results/remastered/arrakis8/destroy.mp4#t=6">重制版 · 摧毁建造厂</a>
<section><h2>相同起点下的独立演算</h2>
<p>开发时用 REA 核对 ${nativeFunctions} 个原版函数。对照时在本地设置相同的地形、距离、朝向、生命和随机种子，分别运行卡带函数和平台规则。40 组移动靶中有 ${misses} 组避开攻击。分数为一致数与取样数，不能据此推算整局还原率。</p>
<div class="scroll"><table class="matrix"><thead><tr><th>项目</th><th>测量内容</th><th>一致 / 取样</th><th>测量内容</th><th>一致 / 取样</th></tr></thead><tbody>${summaryRows}</tbody></table></div>
<details><summary>试验条件与范围</summary><p>平台每 160 毫秒推进一次，每步计算两次弹体和地面位移。测试包含 32 组定点发射、2 组连续双发和 40 组单格移动靶。防御塔测试固定搜索上限，检验选弹、威力、炮口和装填。毁灭者测试在原版函数入口把 D6 设为 0。偏离者使用各家族作为人类目标时的概率。多人视野、独立采矿随机数、电脑决策、部分特技和音乐切换仍有多人适配。整局按键与所有视频帧尚未做一一对照。</p></details>
<a href="evidence/rules/original.json">卡带函数读数</a><a href="evidence/rules/comparison.json">规则对照结果</a><a href="evidence/rules/events.json">发射方收到的事件</a><a href="evidence/rea/assembly.json">反汇编补充</a>
</section>
<section id="physics"><header><h2>逐步查看弹道</h2><select id="trace" aria-label="武器、目标偏移与种子">${traceOptions}</select></header>
<p>以射手中心为原点，每格 256 个坐标单位。下表对照原版弹体尚在飞行时的坐标和方向，以及浏览器通过房间视图实际收到的数据。方向值从正北起顺时针增加，一圈为 256。</p>
<div class="scroll"><table><thead><tr><th>子步</th><th>原版坐标</th><th>平台坐标</th><th>原版方向</th><th>平台方向</th></tr></thead><tbody id="positions"></tbody></table></div>
<p>经典版和重制版共核对 ${flight.length} 个画布绘制位置。重制版中纯粒子和弧线效果没有对应的图块中心，未计入此项。</p>
<a href="evidence/md/flight.json">浏览器绘制读数</a><a href="results/classic/arrakis8/impacts.json">经典实战命中</a><a href="results/remastered/arrakis8/impacts.json">重制实战命中</a></section>
<section class="pixels"><header><h2>同状态整帧对照</h2><select id="scene" aria-label="原版战役取样"><option value="A8">厄崔迪 第八关</option><option value="A9">厄崔迪 第九关</option><option value="H8">哈肯尼 第八关</option><option value="H9">哈肯尼 第九关</option><option value="O8">奥多斯 第八关</option><option value="O9">奥多斯 第九关</option></select></header>
<p>每关连续取样 180 帧，合计 1,080 帧，其中各关不同画面共 ${distinct} 个。每帧 320 × 224 像素，以原版提交的朝向、已探索范围、资金和动画相位在浏览器独立绘制。逐帧记录分别列出卡带原始差异和按固定坐标补上己方血条后的差异。此处只核对绘图。</p>
<div class="pair"><article><h3>原版参考帧</h3><img id="source" alt="MD 原版画面" src="evidence/A8.png"></article><article><h3>经典版 · 含己方血条</h3><img id="copy" alt="同状态重绘" src="evidence/controls/openings/A8-board.png"></article></div>
<p>图中守军来自战役对照输入。平台对战从单座建造厂开始。</p>
<a href="evidence/controls/openings/openings-result.json">逐帧记录</a><a href="evidence/md/animated-pixels.json">16 个特效取样</a><a href="evidence/md/phases.json">引导灯与矿尘时序</a><a href="evidence/md/computers.log">电脑完局记录</a></section>
<section><header><h2>原版音源试听</h2><nav><select id="sound" aria-label="选择试听音源"><option value="trenching">Trenching</option><option value="command">Command Post</option><option value="lego">The Lego Tune</option><option value="music">Spice Trip</option><option value="battle">Evasive Action</option><option value="reporting">部队报到</option><option value="complete">建造完成</option><option value="earning">资金增加</option><option value="cannon">开炮</option><option value="multi">连续爆炸</option></select><audio id="sample" controls preload="none" src="../../../games/dune2/assets/public/dune2/audio/trenching.flac"></audio></nav></header><p>本地内核输出与 FLAC 解码结果逐文件比对。试听需要保留仓库内的游戏音频目录。</p></section>
<section><h2>从一座建造厂起步</h2><p>每座精炼厂建成时附送一辆采集车，先卸下 1 单位香料，增加 7 资金。增购车辆每辆 300。满载 100 单位，进入工位后逐步增加 700 资金。按原版节奏，精炼厂耐久低于 507 时每次卸 1 单位，达到 507 时卸 2 单位，达到 809 时卸 3 单位。没铺地基的精炼厂落成耐久为 450。三张地图按六个原版关卡的地形去重，名称取自地貌。</p><a href="results/classic/arrakis8/harvest.mp4">经典版快速采矿</a><a href="results/remastered/arrakis8/harvest.mp4">重制版快速采矿</a><a href="evidence/rules/bay-health.json">原版工厂耐久记录</a>
<div class="pair"><article><h3>准备区 · 房主选图</h3><a href="results/remastered/economy/room.png"><img alt="选图" src="results/remastered/economy/room.png"></a></article><article><h3>开局 · 中央矿带</h3><a href="results/remastered/economy/opening-0.png"><img alt="只有一座建造厂" src="results/remastered/economy/opening-0.png"></a></article></div></section>
<section><h2>每个出生位的前两车收入</h2><p>三人电脑房，快速采矿。表中为开局后采集收入达到 700 和 1,400 的时间，单位为秒。随厂交付的初始 7 资金单独统计。三个家族按相同席位顺序在每张图上建厂。</p>
<div class="scroll"><table id="income"><thead><tr><th>地图</th><th>第一席</th><th>第二席</th><th>第三席</th></tr></thead><tbody>${payments}</tbody></table></div>
<p>三张图的双人和三人对局在原版、快速节奏下均能完局。中央矿带另测 36 种家族组合。双人九局按席位统计的胜场为 ${wins[2].join("、")}，三人二十七局为 ${wins[3].join("、")}。固定开局和电脑策略下第一席占优。这组数据不能推算真人胜率。</p></section>
<section><h2>两名玩家和一名电脑的同步表现</h2><p>本地 Chromium 浏览器，触屏使用设备模拟。慢连接通过 TCP 代理给触屏端上下行各增加 150 毫秒延迟。每组每端发送 6 条指令。落点时间从指针松开计到画布绘制，确认时间从发送计到服务器回复，均取中位数。增量大小按解压后的消息统计。</p>
<div class="scroll"><table><thead><tr><th>版本</th><th>连接条件</th><th>设备</th><th>落点 ms</th><th>确认 ms</th><th>帧 / 秒</th><th>帧间隔 P95 ms</th><th>平均增量 B</th></tr></thead><tbody>${rows}</tbody></table></div>
<p>满编压力测试单房 108 个移动单位，每房生成三个席位视图。单房 P95 为 ${(dense[0][2] / 1000).toFixed(1)} 毫秒，八房串行 P95 为 ${(dense[1][2] / 1000).toFixed(1)} 毫秒，每个逻辑步的时间预算为 160 毫秒。该项包含规则推进和编码，未计入公网传输。</p>
<a href="verification.json">实战记录</a><a href="evidence/original.json">原版读数</a><a href="evidence/rea/index.json">REA 证据目录</a><a href="evidence/server.log">服务端日志</a><a href="evidence/checks/menu-pixels.json">界面对照</a></section>
</main>
<script>
const videos=[...document.querySelectorAll("video")]
const speed=document.getElementById("speed")
speed.onchange=()=>{for(const v of videos)v.defaultPlaybackRate=v.playbackRate=Number(speed.value)}
const trace=document.getElementById("trace")
const traces=${JSON.stringify(trajectories)}
trace.onchange=()=>{
 document.getElementById("positions").innerHTML=traces[trace.value].rows.map(row=>"<tr><td>"+row.join("</td><td>")+"</td></tr>").join("")
}
trace.value="6"
trace.onchange()
const options=[...document.querySelectorAll("[data-mode]")]
const notes=document.getElementById("notes")
const times=[{mine:.3,enter:3.25,leave:10.3,fire:10.35},${JSON.stringify(timings.classic)},${JSON.stringify(timings.remastered)}]
const labels={mine:notes.textContent,enter:"满载返回时引导灯亮起。车停靠后逐笔卸料，每次增加 7 资金。",leave:"卸料结束后，采集车驶出工位，继续寻找香料。",fire:"原版取自哈肯尼第八关。两段平台实战展示攻城坦克转向、双发、弹道和命中。"}
let current="mine"
function jump(play){
 videos.forEach((video,i)=>{
  const next=video.dataset[current==="fire"?"fire":"mine"]+".mp4"
  video.pause()
  const offset=times[i][current]
  if(video.getAttribute("src").split("#")[0]!==next)video.src=next+"#t="+offset
  else video.currentTime=offset
  video.playbackRate=Number(speed.value)
  if(play)video.play().catch(()=>{})
 })
}
for(const button of options)button.onclick=()=>{
 for(const option of options)option.setAttribute("aria-pressed",String(option===button))
 current=button.dataset.mode
 notes.textContent=labels[current]
 jump(false)
}
document.getElementById("play").onclick=()=>jump(true)
document.getElementById("scene").onchange=e=>{
 document.getElementById("source").src="evidence/"+e.target.value+".png"
 document.getElementById("copy").src="evidence/controls/openings/"+e.target.value+"-board.png"
}
document.getElementById("sound").onchange=e=>{
 const audio=document.getElementById("sample")
 audio.src="../../../games/dune2/assets/public/dune2/audio/"+e.target.value+".flac"
 audio.play().catch(()=>{})
}
</script></html>`;
writeFileSync(resolve(root, "index.html"), html);
console.log(
  "PASS 10 films, 6 map sessions, 2 original-speed rooms, 2 technology sessions, 2 mixed rooms, 8 delivery samples, 1080 replayed frames",
);
