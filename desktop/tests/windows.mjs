import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const execute = promisify(execFile);
const options = [
  "-o",
  "BatchMode=yes",
  "-o",
  "StrictHostKeyChecking=yes",
  "-o",
  "UpdateHostKeys=no",
  "-o",
  "ControlPath=none",
  "-o",
  "ForwardAgent=no",
  "-o",
  "ConnectTimeout=8",
];
const encode = (source) => Buffer.from(source, "utf16le").toString("base64");
const shell = (source) =>
  "powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand " +
  encode(source);

export function windowsDriver(site, publicKey, binary, out, signer) {
  const target = process.env.JOYVERSE_WINDOWS_SSH;
  if (!target || !/^[\w.-]+@[\w.-]+$/.test(target))
    throw Error("需要 JOYVERSE_WINDOWS_SSH");
  const id = randomUUID();
  const task = "JoyverseTest-" + id;
  const port = Number(new URL(site).port);
  const path = "JoyverseDebug/" + id;
  const prefix =
    "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; $root=Join-Path $env:USERPROFILE 'JoyverseDebug'; $dir=Join-Path $root '" +
    id +
    "'; $name='" +
    task +
    "'; ";
  const ps = async (command) =>
    (
      await execute("ssh", [...options, target, shell(prefix + command)], {
        timeout: 30000,
      })
    ).stdout.trim();
  const scp = async (...args) =>
    execute("scp", [...options, ...args], { timeout: 60000 });
  let tunnel;
  let owned = false;
  let createdRoot = false;
  const prepare = async () => {
    const created = await ps(
      "if (!(Test-Path $root)){New-Item -ItemType Directory $root | Out-Null; Write-Output 'created'}; if ((Get-Item $root).Attributes -band [System.IO.FileAttributes]::ReparsePoint) {throw 'bad root'}; New-Item -ItemType Directory $dir | Out-Null; New-Item -ItemType Directory (Join-Path $dir 'profile') | Out-Null",
    );
    owned = true;
    createdRoot = created === "created";
    await scp(
      ...[
        "Joyverse.exe",
        "WebView2Loader.dll",
        "LICENSE",
        "THIRD_PARTY.md",
      ].map((f) => join(dirname(binary), f)),
      target + ":" + path + "/",
    );
    tunnel = spawn(
      "ssh",
      [
        ...options,
        "-T",
        "-o",
        "ExitOnForwardFailure=yes",
        "-R",
        port + ":127.0.0.1:" + port,
        target,
        shell("Write-Output 'ready'; Start-Sleep -Seconds 480"),
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    await new Promise((resolve, reject) => {
      tunnel.stdout.once("data", resolve);
      tunnel.once("exit", (code) => reject(Error("SSH tunnel failed " + code)));
    });
    const script =
      prefix +
      "$env:TEMP=$dir; $env:TMP=$dir; $env:JOYVERSE_SITE='" +
      site +
      "'; $env:JOYVERSE_FEED='" +
      site +
      "'; $env:JOYVERSE_PUBLIC_KEY='" +
      publicKey +
      "'; $env:JOYVERSE_SIGNER='" +
      signer +
      "'; $env:JOYVERSE_TEST_HOME=Join-Path $dir 'profile'; $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $env:JOYVERSE_TEST_HOME 'webview'; Set-Location $dir; Start-Process -FilePath (Join-Path $dir 'Joyverse.exe') -WorkingDirectory $dir -RedirectStandardError (Join-Path $dir 'app.log') -Wait";
    await ps(
      "$action=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -NonInteractive -EncodedCommand " +
        encode(script) +
        "' -WorkingDirectory $dir; $principal=New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited; Register-ScheduledTask -TaskName $name -Action $action -Principal $principal | Out-Null",
    );
  };
  const start = async () => {
    console.log("starting Windows process");
    await ps("Start-ScheduledTask -TaskName $name");
  };
  const marker = (file) =>
    ps(
      "New-Item -ItemType File -Path (Join-Path $dir 'profile/" +
        file +
        "') -Force | Out-Null",
    );
  const close = async () => {
    console.log("closing Windows process");
    await marker("quit");
    await ps(
      "for ($i=0;$i -lt 80;$i++){if((Get-ScheduledTask -TaskName $name).State -ne 'Running'){exit 0};Start-Sleep -Milliseconds 150}; throw 'still running'",
    );
    await delay(300);
  };
  const capture = async (name) => {
    console.log("capturing", name);
    await ps(
      "$f=Join-Path $dir 'profile/window.png'; if(Test-Path $f){Remove-Item $f};$request=Join-Path $dir 'profile/snapshot';for($i=0;$i -lt 120;$i++){if (($i % 25) -eq 0 -and !(Test-Path $request)){New-Item -ItemType File -Path $request | Out-Null};if((Test-Path $f) -and (Get-Item $f).Length -gt 1000){Start-Sleep -Milliseconds 300;exit 0};Start-Sleep -Milliseconds 100};throw 'no snapshot'",
    );
    await scp(
      target + ":" + path + "/profile/window.png",
      join(out, name + ".png"),
    );
  };
  const diagnostics = async () => {
    if (!owned) return;
    console.log(
      await ps(
        "Get-ChildItem -Path $dir -Filter app.log | Get-Content -TotalCount 3;Get-Process -Name Joyverse -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq (Join-Path $dir 'Joyverse.exe')} | Select-Object Id,Responding,MainWindowTitle,SessionId | Format-List;Get-ChildItem (Join-Path $dir 'profile') | Select-Object Name,Length | Format-Table;Get-CimInstance Win32_Process -Filter \"Name='Joyverse.exe'\" | Where-Object { $_.ExecutablePath -like ($dir+'*') } | Select-Object ProcessId,ExecutablePath;Get-ChildItem (Join-Path $dir 'profile/updates') | Select-Object Name,Length;Get-ScheduledTaskInfo -TaskName $name | Select-Object LastTaskResult",
      ),
    );
  };
  const cleanup = async () => {
    if (tunnel) tunnel.kill();
    if (!owned) return;
    await ps(
      "if(Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue){if((Get-ScheduledTask -TaskName $name).State -eq 'Running'){New-Item -ItemType File -Path (Join-Path $dir 'profile/quit') -Force | Out-Null;Start-Sleep -Seconds 2;Stop-ScheduledTask -TaskName $name};Unregister-ScheduledTask -TaskName $name -Confirm:$false}; Get-Process -Name Joyverse -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq (Join-Path $dir 'Joyverse.exe')} | Stop-Process -Force;for ($i=0;$i -lt 10;$i++){if (!(Test-Path $dir)){ break };Start-Sleep -Milliseconds 600; Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue}; if(Test-Path $dir){throw 'cleanup failed'};" +
        (createdRoot
          ? "if(!(Get-ChildItem -Force $root)){Remove-Item -LiteralPath $root}"
          : ""),
    );
  };
  return { prepare, start, close, capture, diagnostics, cleanup };
}
