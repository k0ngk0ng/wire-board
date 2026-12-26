use anyhow::{Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::{Signature, VerifyingKey};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{Read, copy};
use url::Url;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub version: Version,
    pub platform: String,
    pub channel: String,
    pub bytes: u64,
    pub sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub application_signature: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub package_signature: Option<String>,
}

pub fn verify_project(signer: &str, signature: Option<&str>, bytes: &[u8]) -> Result<()> {
    let mut raw = [0; 32];
    hex::decode_to_slice(signer, &mut raw)?;
    let key = VerifyingKey::from_bytes(&raw)?;
    ensure!(!key.is_weak(), "签名公钥无效");
    let proof = Signature::from_slice(&STANDARD.decode(signature.unwrap_or_default())?)?;
    key.verify_strict(bytes, &proof)?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Ticket {
    payload: String,
    signature: String,
}

pub fn platform() -> &'static str {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "macos-aarch64"
    } else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        "windows-x86_64"
    } else {
        "unsupported"
    }
}

pub fn config_url(text: &str, preview: bool) -> Result<Url> {
    let url = Url::parse(text)?;
    let loopback = preview && url.scheme() == "http" && url.host_str() == Some("127.0.0.1");
    ensure!(url.scheme() == "https" || loopback, "需要 HTTPS 来源");
    ensure!(
        url.path() == "/"
            && url.query().is_none()
            && url.fragment().is_none()
            && url.username().is_empty()
            && url.password().is_none(),
        "站点配置无效"
    );
    Ok(url)
}

pub fn navigation(site: &Url, target: &str) -> bool {
    Url::parse(target).is_ok_and(|url| {
        url.origin() == site.origin() && url.username().is_empty() && url.password().is_none()
    })
}

pub fn decode(
    raw: &[u8],
    key: &VerifyingKey,
    channel: &str,
    current: &Version,
) -> Result<Manifest> {
    inspect_release(raw, key, channel, current)?.ok_or_else(|| anyhow::anyhow!("没有更新版本"))
}

pub fn inspect_release(
    raw: &[u8],
    key: &VerifyingKey,
    channel: &str,
    current: &Version,
) -> Result<Option<Manifest>> {
    ensure!(raw.len() <= 16384, "更新清单过大");
    let ticket: Ticket = serde_json::from_slice(raw)?;
    let payload = STANDARD.decode(ticket.payload)?;
    key.verify_strict(
        &payload,
        &Signature::from_slice(&STANDARD.decode(ticket.signature)?)?,
    )?;
    let data: Manifest = serde_json::from_slice(&payload)?;
    ensure!(
        data.platform == platform() && data.channel == channel,
        "更新目标不匹配"
    );
    ensure!(
        data.version.pre.is_empty() && data.version.build.is_empty(),
        "版本格式无效"
    );
    ensure!((1..=536870912).contains(&data.bytes), "更新包大小无效");
    ensure!(
        data.sha256.len() == 64
            && data
                .sha256
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)),
        "更新摘要无效"
    );
    Ok((data.version > *current).then_some(data))
}

pub fn digest_ok(input: impl Read, data: &Manifest) -> Result<bool> {
    let mut digest = Sha256::new();
    let n = copy(&mut input.take(data.bytes + 1), &mut digest)?;
    Ok(n == data.bytes && hex::encode(digest.finalize()) == data.sha256)
}

pub fn can_activate(state: &str, staged: bool) -> bool {
    staged && state == "idle"
}

#[derive(Default)]
pub struct MatchDisplay {
    requested: bool,
    restore: bool,
}

impl MatchDisplay {
    pub fn game(&mut self, requested: bool, active: bool) -> Option<bool> {
        if self.requested == requested {
            return None;
        }
        self.requested = requested;
        if requested {
            self.restore = !active;
            self.restore.then_some(true)
        } else {
            (std::mem::take(&mut self.restore) && active).then_some(false)
        }
    }

    pub fn manual(&mut self) {
        self.restore = false;
    }
}
