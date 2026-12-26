use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::{Signer, SigningKey};
use joyverse::{Manifest, can_activate, config_url, decode, digest_ok, navigation, platform};
use semver::Version;
use serde_json::json;
use std::io::Cursor;

fn ticket(data: &Manifest) -> Vec<u8> {
    let key = SigningKey::from_bytes(&[19; 32]);
    let payload = serde_json::to_vec(data).unwrap();
    serde_json::to_vec(&json!({
        "payload": STANDARD.encode(&payload),
        "signature": STANDARD.encode(key.sign(&payload).to_bytes())
    }))
    .unwrap()
}

fn sample() -> Manifest {
    Manifest {
        version: Version::new(1, 0, 1),
        platform: platform().to_owned(),
        channel: "stable".into(),
        bytes: 3,
        application_signature: None,
        package_signature: None,
        sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".into(),
    }
}

#[test]
fn project_signature_rejects_changes_and_wrong_key() {
    let signer = SigningKey::from_bytes(&[17; 32]);
    let signature = STANDARD.encode(signer.sign(b"application").to_bytes());
    let key = hex::encode(signer.verifying_key().to_bytes());
    assert!(joyverse::verify_project(&key, Some(&signature), b"application").is_ok());
    assert!(joyverse::verify_project(&key, Some(&signature), b"application!").is_err());
    assert!(joyverse::verify_project(&key, None, b"application").is_err());
    let different = SigningKey::from_bytes(&[19; 32]);
    assert!(
        joyverse::verify_project(
            &hex::encode(different.verifying_key().to_bytes()),
            Some(&signature),
            b"application"
        )
        .is_err()
    );
}

fn accepts(raw: &[u8]) -> bool {
    let key = SigningKey::from_bytes(&[19; 32]).verifying_key();
    decode(raw, &key, "stable", &Version::new(1, 0, 0)).is_ok()
}

#[test]
fn current_release_needs_a_valid_signature_and_target() {
    let key = SigningKey::from_bytes(&[19; 32]).verifying_key();
    let current = sample();
    let bytes = ticket(&current);
    assert!(
        joyverse::inspect_release(&bytes, &key, "stable", &current.version)
            .unwrap()
            .is_none()
    );
    assert!(joyverse::inspect_release(&bytes, &key, "preview", &current.version).is_err());
    assert!(joyverse::inspect_release(b"{}", &key, "stable", &current.version).is_err());
    assert!(decode(&bytes, &key, "stable", &current.version).is_err());
}

#[test]
fn bind_origins() {
    let site = config_url("https://lobby.example", false).unwrap();
    assert!(navigation(&site, "https://lobby.example/?room=123#store"));
    for bad in [
        "http://lobby.example",
        "https://lobby.example.xyz/",
        "https://user@lobby.example/",
        "https://lobby.example:123/",
        "https://evil.example/?next=lobby.example",
        "file:///tmp/app",
        "javascript:alert(1)",
        "data:text/html,no",
    ] {
        assert!(!navigation(&site, bad), "{bad}");
    }
    for bad in [
        "http://127.0.0.1:8000",
        "https://user@lobby.example/",
        "file:///a",
        "https://lobby.example/other",
        "https://lobby.example/?a",
        "https://lobby.example/#b",
    ] {
        assert!(config_url(bad, false).is_err(), "{bad}");
    }
    assert!(config_url("http://127.0.0.1:4200", true).is_ok());
    assert!(config_url("http://test.invalid", true).is_err());
}

#[test]
fn verify_manifest_before_install() {
    assert!(accepts(&ticket(&sample())));
    for version in ["0.99.99", "1.0.0", "1.0.0+meta", "1.0.1-dev", "1.0.1+meta"] {
        let mut data = sample();
        data.version = version.parse().unwrap();
        assert!(!accepts(&ticket(&data)), "{version}");
    }
    let mut data = sample();
    data.platform = "different".into();
    assert!(!accepts(&ticket(&data)));
    data = sample();
    data.channel = "preview".into();
    assert!(!accepts(&ticket(&data)));
    data = sample();
    data.sha256 = "bad".into();
    assert!(!accepts(&ticket(&data)));
    for n in [0, 1, 536870911, 536870912, 536870913] {
        data = sample();
        data.bytes = n;
        assert_eq!(accepts(&ticket(&data)), (1..=536870912).contains(&n));
    }
    let mut forged: serde_json::Value = serde_json::from_slice(&ticket(&sample())).unwrap();
    forged["signature"] = json!(STANDARD.encode([0; 64]));
    assert!(!accepts(&serde_json::to_vec(&forged).unwrap()));
    assert!(!accepts(&vec![0; 16385]));
}

#[test]
fn body_and_safe_exit() {
    let data = sample();
    for text in ["ab", "abc", "abcd", "aaa"] {
        assert_eq!(
            digest_ok(Cursor::new(text.as_bytes()), &data).unwrap(),
            text == "abc"
        );
    }
    for state in [
        "unknown",
        "busy",
        "loading",
        "room",
        "playing",
        "offline",
        "saving",
        "recovering",
        "exit",
    ] {
        assert!(!can_activate(state, true));
    }
    assert!(!can_activate("idle", false));
    assert!(can_activate("idle", true));
}

#[test]
fn native_match_fullscreen_tracks_ownership_of_the_transition() {
    let mut mode = joyverse::MatchDisplay::default();
    assert_eq!(mode.game(false, false), None);
    assert_eq!(mode.game(true, false), Some(true));
    assert_eq!(mode.game(true, true), None);
    assert_eq!(mode.game(false, true), Some(false));
    assert_eq!(mode.game(true, true), None);
    assert_eq!(mode.game(false, true), None);
    assert_eq!(mode.game(true, false), Some(true));
    mode.manual();
    assert_eq!(mode.game(true, false), None);
    assert_eq!(mode.game(false, true), None);
}
