use crate::config::{Config, LOCAL, PREVIEW, PROJECT};
use anyhow::{Context, Result, ensure};
use joyverse::{Manifest, decode, digest_ok};
use reqwest::{blocking::Client, redirect::Policy};
use std::{
    env,
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

const EXTENSION: &str = if cfg!(target_os = "macos") {
    "zip"
} else {
    "exe"
};

fn move_bytes(path: &Path, bytes: &[u8]) -> Result<()> {
    let scratch = path.with_extension("tmp");
    let mut file = File::create(&scratch)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    fs::rename(scratch, path)?;
    Ok(())
}

fn read_ticket(config: &Config, name: &str) -> Result<Manifest> {
    let mut raw = Vec::new();
    File::open(config.updates().join(name))?
        .take(16385)
        .read_to_end(&mut raw)?;
    decode(&raw, &config.key, config.channel, &config.version)
}

fn package(config: &Config, data: &Manifest) -> PathBuf {
    config
        .updates()
        .join(format!("{}.{}", data.sha256, EXTENSION))
}

fn verify_app(config: &Config, binary: &Path) -> Result<()> {
    ensure!(binary.is_file() && !binary.is_symlink(), "应用程序缺失");
    #[cfg(target_os = "macos")]
    {
        let bundle = binary.ancestors().nth(3).context("应用目录无效")?;
        let mut command = Command::new("/usr/bin/codesign");
        command.args(["--verify", "--deep", "--strict"]);
        if !(PREVIEW || LOCAL || PROJECT) {
            command.arg(format!("-R=anchor apple generic and identifier \"app.joyverse.client\" and certificate leaf[subject.OU] = \"{}\"", config.signer));
        }
        ensure!(
            command.arg(bundle).output()?.status.success(),
            "应用签名无效"
        );
    }
    #[cfg(target_os = "windows")]
    if !(PREVIEW || LOCAL || PROJECT) {
        use std::os::windows::process::CommandExt;
        let shell = PathBuf::from(env::var_os("SystemRoot").context("未找到系统目录")?)
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        let status = Command::new(shell)
            .creation_flags(0x08000000)
            .args(["-NoProfile","-NonInteractive","-Command",
                "$s=Get-AuthenticodeSignature -LiteralPath $env:JOYVERSE_IMAGE; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Thumbprint -ne $env:JOYVERSE_PUBLISHER) { exit 1 }"])
            .env("JOYVERSE_IMAGE", binary)
            .env("JOYVERSE_PUBLISHER", &config.signer)
            .status()?;
        ensure!(status.success(), "应用签名无效");
    }
    Ok(())
}

fn prepare(config: &Config, data: &Manifest) -> Result<PathBuf> {
    let path = package(config, data);
    ensure!(digest_ok(File::open(&path)?, data)?, "更新文件损坏");
    if PROJECT {
        joyverse::verify_project(
            &config.signer,
            data.package_signature.as_deref(),
            &fs::read(&path)?,
        )?;
    }
    #[cfg(target_os = "macos")]
    let binary = {
        let folder = config.updates().join(&data.sha256);
        let binary = folder.join("Joyverse.app/Contents/MacOS/joyverse");
        if !binary.is_file() {
            let scratch = config.updates().join("unpack");
            if scratch.exists() {
                fs::remove_dir_all(&scratch)?;
            }
            fs::create_dir(&scratch)?;
            let status = Command::new("/usr/bin/ditto")
                .args(["-x", "-k"])
                .arg(&path)
                .arg(&scratch)
                .status()?;
            ensure!(status.success(), "更新解压失败");
            verify_app(
                config,
                &scratch.join("Joyverse.app/Contents/MacOS/joyverse"),
            )?;
            fs::rename(scratch, folder)?;
        }
        binary
    };
    #[cfg(target_os = "windows")]
    let binary = {
        #[cfg(target_env = "gnu")]
        {
            let base = env::var_os("JOYVERSE_LAUNCHER")
                .map(PathBuf::from)
                .unwrap_or(env::current_exe()?);
            let loader = base.with_file_name("WebView2Loader.dll");
            let destination = config.updates().join("WebView2Loader.dll");
            if fs::read(&destination).ok() != Some(fs::read(&loader)?) {
                fs::copy(loader, destination)?;
            }
        }
        path
    };
    verify_app(config, &binary)?;
    if PROJECT {
        joyverse::verify_project(
            &config.signer,
            data.application_signature.as_deref(),
            &fs::read(&binary)?,
        )?;
    }
    Ok(binary)
}

fn download(config: &Config, idle: &AtomicBool, progress: impl Fn(u64)) -> Result<bool> {
    let client = Client::builder()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(180))
        .build()?;
    let response = client.get(config.endpoint("latest.json")?).send()?;
    if response.status().as_u16() == 204 {
        return Ok(false);
    }
    ensure!(response.status().as_u16() == 200, "更新服务暂不可用");
    let mut raw = Vec::new();
    response.take(16385).read_to_end(&mut raw)?;
    let Some(data) = joyverse::inspect_release(&raw, &config.key, config.channel, &config.version)?
    else {
        return Ok(false);
    };
    ensure!(
        !read_ticket(config, "failed").is_ok_and(|failed| failed.sha256 == data.sha256),
        "上次升级未成功"
    );
    ensure!(idle.load(Ordering::Acquire), "客户端繁忙");
    progress(0);
    let dest = package(config, &data);
    if !dest.is_file() || !digest_ok(File::open(&dest)?, &data)? {
        let scratch = config.updates().join("download.part");
        let uri = config.endpoint(&format!("{}.{}", data.sha256, EXTENSION))?;
        let mut source = client.get(uri).send()?;
        ensure!(
            source.status().as_u16() == 200
                && source.content_length().is_none_or(|v| v == data.bytes),
            "更新长度不匹配"
        );
        let mut file = File::create(&scratch)?;
        let mut block = [0; 65536];
        let mut bytes = 0u64;
        let mut percent = 0;
        loop {
            ensure!(idle.load(Ordering::Acquire), "客户端繁忙");
            let n = source.read(&mut block)?;
            if n == 0 {
                break;
            }
            bytes += n as u64;
            ensure!(bytes <= data.bytes, "超出更新包大小");
            file.write_all(&block[..n])?;
            let value = bytes * 100 / data.bytes;
            if value != percent {
                percent = value;
                progress(percent);
            }
        }
        file.sync_all()?;
        drop(file);
        ensure!(digest_ok(File::open(&scratch)?, &data)?, "更新包校验失败");
        fs::rename(&scratch, &dest)?;
    }
    prepare(config, &data)?;
    move_bytes(&config.updates().join("ready"), &raw)?;
    Ok(true)
}

pub fn check(
    config: Arc<Config>,
    idle: Arc<AtomicBool>,
    progress: impl Fn(u64) + Send + 'static,
    callback: impl FnOnce(Result<bool>) + Send + 'static,
) {
    thread::spawn(move || {
        let result = download(&config, &idle, progress);
        let _ = fs::remove_file(config.updates().join("download.part"));
        callback(result);
    });
}

pub fn ready(config: &Config) -> bool {
    read_ticket(config, "ready").is_ok()
}

pub fn activate(config: &Config) -> Result<()> {
    let dir = config.updates();
    read_ticket(config, "ready")?;
    fs::rename(dir.join("ready"), dir.join("next"))?;
    Ok(())
}

fn launch(config: &Config, data: &Manifest) -> Result<()> {
    let path = prepare(config, data)?;
    let health = config.updates().join("started");
    if health.exists() {
        fs::remove_file(&health)?;
    }
    let mut child = Command::new(path)
        .env("JOYVERSE_LAUNCHER", env::current_exe()?)
        .env("JOYVERSE_CHILD", data.version.to_string())
        .spawn()?;
    let until = Instant::now() + Duration::from_secs(25);
    while Instant::now() < until {
        ensure!(child.try_wait()?.is_none(), "新版本启动失败");
        if fs::read_to_string(&health).is_ok_and(|v| v == data.version.to_string()) {
            let _ = fs::remove_file(health);
            return Ok(());
        }
        thread::sleep(Duration::from_millis(100));
    }
    child.kill()?;
    child.wait()?;
    anyhow::bail!("新版本启动超时")
}

pub fn startup(config: &Config) -> Result<bool> {
    if env::var_os("JOYVERSE_CHILD").is_some() {
        return Ok(false);
    }
    let dir = config.updates();
    let active = read_ticket(config, "active").ok();
    if let Ok(next) = read_ticket(config, "next")
        && active.as_ref().is_none_or(|old| next.version > old.version)
    {
        if launch(config, &next).is_ok() {
            fs::rename(dir.join("next"), dir.join("active"))?;
            return Ok(true);
        }
        fs::rename(dir.join("next"), dir.join("failed"))?;
    }
    if let Some(current) = active {
        if launch(config, &current).is_ok() {
            return Ok(true);
        }
        fs::rename(dir.join("active"), dir.join("failed"))?;
    }
    Ok(false)
}

pub fn healthy(config: &Config) -> Result<()> {
    if let Ok(expected) = env::var("JOYVERSE_CHILD") {
        ensure!(expected == config.version.to_string(), "启动版本不匹配");
        move_bytes(&config.updates().join("started"), expected.as_bytes())?;
    }
    Ok(())
}
