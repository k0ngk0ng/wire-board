import { execFileSync } from "node:child_process";

try {
  const result = execFileSync("/kit/fluency-host", ["--fluency-host"], {
    env: { ...process.env, STUDIO_FLUENCY_WORK: "/tmp" },
    encoding: "utf8",
    maxBuffer: 8 << 20,
    stdio: ["ignore", "pipe", "pipe"],
  });
  process.stdout.write(result);
} catch (error) {
  if (error.stdout && Buffer.byteLength(error.stdout) <= (8 << 20))
    process.stdout.write(error.stdout);
  process.stderr.write("fluency.host isolated browser helper failed\n");
  process.exitCode = 1;
}
