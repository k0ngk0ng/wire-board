import { execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { performance } from "node:perf_hooks";

const root = resolve(".local/_common/studio/native-ci");
const temp = join(root, "tmp");
const output = join(root, "results");
mkdirSync(temp, { recursive: true });
mkdirSync(output, { recursive: true });
const report = join(output, "first-run.jsonl");
const clock = () => Math.trunc(performance.now());
const record = (event, fields) =>
  appendFileSync(
    report,
    JSON.stringify({ event, elapsed: clock(), ...fields }) + "\n",
  );
const known = [
  "started.txt",
  "welcome.png",
  "details.png",
  "tools.png",
  "welcome.done",
  "blank.png",
  "home.png",
  "center.png",
  "editor.png",
  "compact.png",
  "checking.png",
  "preview",
  "game.png",
  "ui.json",
  "error.txt",
];
const query = `using namespace System.Windows.Automation
$ErrorActionPreference = 'Stop'
$app = Get-Process -Name Studio -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:STUDIO_OBSERVE_EXE } | Select-Object -First 1
if (!$app) { 'no-app'; return }
if ($env:STUDIO_OBSERVE_PREVIEW -ne 'yes') { 'app'; return }
$edge = Get-CimInstance -ClassName Win32_Process -Filter "Name='msedgewebview2.exe' AND ParentProcessId=$($app.Id)" -Property ProcessId -ErrorAction SilentlyContinue
if (!$edge) { 'no-engine'; return }
try {
  Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
  $own = [PropertyCondition]::new([AutomationElement]::ProcessIdProperty,$app.Id)
  $title = [PropertyCondition]::new([AutomationElement]::NameProperty,'试运行 · 工作室验收')
  $window = [AutomationElement]::RootElement.FindFirst([TreeScope]::Children,[AndCondition]::new($own,$title))
  if (!$window) { 'no-window'; return }
  $label = [PropertyCondition]::new([AutomationElement]::ControlTypeProperty,[ControlType]::Text)
  foreach ($item in $window.FindAll([TreeScope]::Descendants,$label)) {
    if ($item.Current.BoundingRectangle.Top -gt ($window.Current.BoundingRectangle.Top + 96)) { continue }
    switch -Regex ($item.Current.Name) {
      '^正在加载游戏' { 'loading'; return }
      '^第 1 手' { 'move-one'; return }
      '^第 2 手' { 'move-two'; return }
      '游戏入口和工程声明不一致' { 'entry-mismatch'; return }
      'WebView2|HRESULT|0x80' { 'browser-error'; return }
      'undefined|syntax|script|module|failed to' { 'script-error'; return }
    }
  }
  'other'
} catch { 'no-label' }`;
const queryStage = (folder, preview) => {
  if (process.platform !== "win32") return "no-app";
  try {
    const result = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(query, "utf16le").toString("base64"),
      ],
      {
        windowsHide: true,
        timeout: 5000,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        env: {
          ...process.env,
          STUDIO_OBSERVE_EXE: join(
            folder,
            "trial",
            "Joyverse Studio",
            "Studio.exe",
          ),
          STUDIO_OBSERVE_PREVIEW: preview ? "yes" : "no",
        },
      },
    ).trim();
    if (
      /^(?:no-app|app|no-engine|no-window|loading|move-one|move-two|entry-mismatch|browser-error|script-error|other|no-label)$/.test(
        result,
      )
    )
      return result;
  } catch {}
  return "unavailable";
};
const direct = (folder) =>
  lstatSync(folder, { throwIfNoEntry: false })?.isDirectory();
let previous = "",
  last = 0,
  final = false;
const observe = () => {
  if (final) return;
  try {
    for (const name of readdirSync(temp)) {
      if (!/^studio-[A-Za-z0-9]{6}$/.test(name)) continue;
      const dir = join(temp, name);
      const ui = join(dir, "ui-new");
      if (!direct(dir) || !direct(ui)) continue;
      const markers = known.filter((item) => existsSync(join(ui, item)));
      const key = markers.join(",");
      if (key !== previous || clock() - last >= 10000) {
        const stage = queryStage(dir, markers.includes("preview"));
        record("window", { markers, stage });
        previous = key;
        last = clock();
      }
      final = markers.includes("ui.json");
      return;
    }
    if (clock() - last >= 20000) {
      record("waiting");
      last = clock();
    }
  } catch {
    record("unavailable");
  }
};
const shell =
  process.platform === "win32"
    ? join(process.env.ProgramFiles, "Git", "bin", "bash.exe")
    : "bash";
record("start");
const child = spawn(
  shell,
  ["--noprofile", "--norc", "-e", "-o", "pipefail", process.argv[2]],
  { stdio: "inherit" },
);
const timer = setInterval(observe, 300);
try {
  const [code, signal] = await once(child, "exit");
  record("exit", { code, signal });
  process.exitCode = code ?? 1;
} finally {
  clearInterval(timer);
}
