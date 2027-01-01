import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { renderToStaticMarkup } from "react-dom/server";

test("review displays measured response and continuous progress", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const base = join(root, ".local/kakutou/latency/tmp/report-ui");
  await mkdir(base, { recursive: true });
  const temporary = await mkdtemp(join(base, "case-"));
  try {
    const file = join(temporary, "report.cjs");
    await build({
      entryPoints: [join(root, "web/src/studio/fluency-report.tsx")],
      outfile: file,
      bundle: true,
      platform: "node",
      format: "cjs",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
      logLevel: "silent",
    });
    const { FluencyReport, FailureEvidence } = createRequire(import.meta.url)(
      file,
    );
    const historical = renderToStaticMarkup(FluencyReport({ realtime: true }));
    assert.match(historical, /历史版本.*未记录流畅度实测/);
    assert.equal(renderToStaticMarkup(FluencyReport({ realtime: false })), "");
    const row = {
      name: "normal",
      seat: 0,
      touch: false,
      responseP95US: 17000,
      responseP99US: 24000,
      responseMaxUS: 30000,
      rafP95US: 16667,
      visiblePerSecondMilli: 59000,
      visibleIntervalP95US: 18000,
      worldPermille: 999,
      rttP50US: 1000,
      ackP95US: 12000,
      bytes: 12345,
    };
    const html = renderToStaticMarkup(
      FluencyReport({ realtime: true, performance: [row] }),
    );
    for (const value of [
      "流畅度实测通过",
      "P95",
      "P99",
      "最大",
      "17",
      "24",
      "30",
      "59",
      "99.9",
      "键盘",
      "正常",
      "RTT",
      "ACK",
    ])
      assert.ok(html.includes(value), value);
    assert.ok(!html.includes("undefined"));
    const slow = renderToStaticMarkup(
      FluencyReport({
        realtime: true,
        performance: [{ ...row, name: "mixed", seat: 1, touch: true }],
      }),
    );
    assert.match(slow, /快慢同局/);
    assert.match(slow, /触屏/);
    const failure = renderToStaticMarkup(
      FailureEvidence({
        digest: "a".repeat(64),
        evidence: true,
        performance: [row],
      }),
    );
    assert.match(failure, /配置场景流畅度实测未通过/);
    assert.match(failure, /下载原始实测证据/);
    assert.ok(failure.includes("/api/studio/evidence/" + "a".repeat(64)));
    assert.ok(!failure.includes("实测通过"));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
