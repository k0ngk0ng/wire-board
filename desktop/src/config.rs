use anyhow::{Context, Result, ensure};
use ed25519_dalek::VerifyingKey;
use joyverse::{config_url, platform};
use semver::Version;
use std::{env, fs, path::PathBuf};
use url::Url;

pub const PREVIEW: bool = cfg!(feature = "preview");
pub const LOCAL: bool = cfg!(feature = "local");
pub const PROJECT: bool = cfg!(feature = "project");

pub struct Config {
    pub site: Url,
    pub feed: Url,
    pub root: PathBuf,
    pub version: Version,
    pub key: VerifyingKey,
    pub signer: String,
    pub channel: &'static str,
}

fn setting(name: &str, compiled: Option<&str>) -> Result<String> {
    if PREVIEW && let Ok(value) = env::var(name) {
        return Ok(value);
    }
    compiled
        .map(str::to_owned)
        .with_context(|| format!("未配置 {name}"))
}

impl Config {
    pub fn load() -> Result<Self> {
        let site = config_url(
            &setting("JOYVERSE_SITE", option_env!("JOYVERSE_SITE"))?,
            PREVIEW,
        )?;
        let feed = config_url(
            &setting("JOYVERSE_FEED", option_env!("JOYVERSE_FEED"))?,
            PREVIEW,
        )?;
        let mut raw = [0; 32];
        hex::decode_to_slice(
            setting("JOYVERSE_PUBLIC_KEY", option_env!("JOYVERSE_PUBLIC_KEY"))?,
            &mut raw,
        )?;
        let key = VerifyingKey::from_bytes(&raw)?;
        ensure!(
            platform() != "unsupported" && !key.is_weak(),
            "不支持的构建配置"
        );
        let version =
            Version::parse(option_env!("JOYVERSE_VERSION").unwrap_or(env!("CARGO_PKG_VERSION")))?;
        ensure!(
            version.pre.is_empty() && version.build.is_empty(),
            "版本号无效"
        );
        ensure!(!(PREVIEW && LOCAL), "构建渠道冲突");
        let (channel, root, signer) = if PREVIEW {
            ensure!(
                site.host_str() == Some("127.0.0.1") && feed.host_str() == Some("127.0.0.1"),
                "测试包仅连接本地"
            );
            (
                "preview",
                PathBuf::from(env::var("JOYVERSE_TEST_HOME")?),
                String::new(),
            )
        } else if LOCAL {
            (
                "local",
                dirs::data_local_dir()
                    .context("未找到用户目录")?
                    .join("JoyverseLocal"),
                String::new(),
            )
        } else {
            let signer = setting("JOYVERSE_SIGNER", option_env!("JOYVERSE_SIGNER"))?;
            let length = if PROJECT {
                64
            } else if cfg!(target_os = "macos") {
                10
            } else {
                40
            };
            ensure!(
                signer.len() == length
                    && signer
                        .bytes()
                        .all(|b| if PROJECT || cfg!(target_os = "windows") {
                            b.is_ascii_hexdigit()
                        } else {
                            b.is_ascii_uppercase() || b.is_ascii_digit()
                        }),
                "签名标识无效"
            );
            (
                "stable",
                dirs::data_local_dir()
                    .context("未找到用户目录")?
                    .join("Joyverse"),
                signer,
            )
        };
        let signer = if PREVIEW && PROJECT {
            setting("JOYVERSE_SIGNER", None)?
        } else {
            signer
        };
        if PROJECT {
            ensure!(
                !LOCAL && hex::decode(&signer)?.as_slice() != raw,
                "签名公钥必须独立"
            );
        }
        ensure!(root.is_absolute(), "用户目录无效");
        fs::create_dir_all(root.join("webview"))?;
        fs::create_dir_all(root.join("updates"))?;
        Ok(Self {
            site,
            feed,
            root,
            version,
            key,
            signer,
            channel,
        })
    }

    pub fn updates(&self) -> PathBuf {
        self.root.join("updates")
    }

    pub fn endpoint(&self, name: &str) -> Result<Url> {
        if self.channel == "stable" {
            if name == "latest.json" {
                return Ok(self
                    .site
                    .join(&format!("desktop/stable/{}/latest.json", platform()))?);
            }
            return Ok(self
                .feed
                .join(&format!("bga/_common/{}", name.replace(".exe", ".bin")))?);
        }
        Ok(self
            .feed
            .join(&format!("desktop/{}/{}/{name}", self.channel, platform()))?)
    }
}
