import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const source = path.join(root, ".local/runemaster/research/original");
const output = path.join(root, "games/runemaster/assets/public/runemaster/audio");
const temporary = path.join(root, ".local/runemaster/tmp");
const report = path.join(root, ".local/runemaster/verification/media");
for (const directory of [output, temporary, report]) mkdirSync(directory, { recursive: true });

function execute(command, args) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    env: { ...process.env, TMPDIR: temporary },
    maxBuffer: 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw result.error ?? Error(result.stderr);
  return result.stdout;
}

const entries = readdirSync(source).filter((name) => name.endsWith(".ogg")).sort().map((name) => {
  const original = path.join(source, name);
  const body = readFileSync(original);
  const sha256 = createHash("sha256").update(body).digest("hex");
  const probe = JSON.parse(execute("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name,sample_rate,channels,duration_ts,time_base:format=duration", "-of", "json", original]));
  const stream = probe.streams[0];
  if (!stream || stream.codec_name !== "vorbis") throw Error(`Unexpected original audio format for ${name}`);
  const sampleRate = Number(stream.sample_rate);
  const durationMs = Math.round(Number(probe.format.duration) * 1000);
  const pcmHash = execute("ffmpeg", ["-v", "error", "-i", original, "-map", "0:a:0", "-c:a", "pcm_s16le", "-f", "hash", "-hash", "sha256", "-"]).trim().replace(/^SHA256=/, "");
  const destination = path.join(output, name);
  copyFileSync(original, destination);
  if (createHash("sha256").update(readFileSync(destination)).digest("hex") !== sha256) throw Error(`Audio copy changed ${name}`);
  return {
    id: name === "complete.ogg" ? "wavComplete" : path.basename(name, ".ogg"),
    path: `/runemaster/audio/${name}`,
    key: `bga/runemaster/${sha256}.ogg`,
    bytes: body.length,
    sha256,
    mime: "audio/ogg",
    codec: "vorbis",
    durationMs,
    sampleRate,
    channels: stream.channels,
    pcmSHA256: pcmHash,
  };
});

if (entries.length < 30 || !entries.some((entry) => entry.id === "wavRuneSelect") || !entries.some((entry) => entry.id === "Music_01")) throw Error("Incomplete original audio inventory");
const manifest = {
  version: 1,
  source: {
    application: "RuneMaster Puzzle",
    publisher: "ATTOMEDIA / PolarBear Team",
    platform: "Android",
    version: "3.5.5",
    packageSHA256: "cddbfad0bd5d52b46faf932c795cb584d2f458a51dbddc19002562bbdfa4ad8f",
    resourceDirectory: "assets/",
  },
  entries,
};
writeFileSync(path.join(root, "games/runemaster/assets/audio-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
writeFileSync(path.join(report, "audio.json"), JSON.stringify({ passed: true, clips: entries.length, bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0), unchangedOriginalEncoding: true, entries }, null, 2) + "\n");
process.stdout.write(JSON.stringify({ passed: true, clips: entries.length, retainedOriginalVorbis: true }) + "\n");
