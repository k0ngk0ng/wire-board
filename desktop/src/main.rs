#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

mod config;
mod menu;
mod updates;

#[cfg(all(feature = "preview", target_os = "macos"))]
fn snapshot(view: &wry::WebView, target: std::path::PathBuf) {
    use wry::WebViewExtMacOS;
    let block = block2::RcBlock::new(move |image: *mut objc2_app_kit::NSImage, _| {
        if let Some(data) = unsafe { image.as_ref() }.and_then(|v| v.TIFFRepresentation()) {
            let _ = fs::write(&target, data.to_vec());
        }
    });
    unsafe {
        view.webview()
            .takeSnapshotWithConfiguration_completionHandler(None, &block);
    }
}

#[cfg(all(feature = "preview", target_os = "windows"))]
fn snapshot(view: &wry::WebView, target: std::path::PathBuf) {
    use webview2_com::{
        CapturePreviewCompletedHandler,
        Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
    };
    use windows::{Win32::UI::Shell::SHCreateStreamOnFileW, core::HSTRING};
    use wry::WebViewExtWindows;
    let dest = HSTRING::from(target.as_os_str());
    if let Ok(stream) = unsafe { SHCreateStreamOnFileW(&dest, 0x1011) } {
        let callback = CapturePreviewCompletedHandler::create(Box::new(|result| result));
        let _ = unsafe {
            view.webview().CapturePreview(
                COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                &stream,
                &callback,
            )
        };
    }
}

use anyhow::Result;
use config::{Config, LOCAL, PREVIEW};
use joyverse::{can_activate, navigation, platform};
use std::{
    env,
    fs::{self, File},
    process::Command,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::WindowBuilder,
};
use wry::{
    NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse, WebContext,
    WebViewBuilder,
};

enum Signal {
    Loaded,
    Start,
    Status(String),
    Menu(String),
    Display(bool),
    Check,
    Progress(u64),
    Checked(Result<bool>),
    Quit(bool),
}

fn update_state(webview: &wry::WebView, phase: &str, percent: u64) {
    let state = serde_json::json!({"phase":phase,"percent":percent});
    let _ = webview.evaluate_script(&format!(
        "window.dispatchEvent(new CustomEvent('joyverse-update-state',{{detail:{state}}}))"
    ));
}

fn main() -> Result<()> {
    let config = Arc::new(Config::load()?);
    let boot = File::create(config.root.join("boot.lock"))?;
    let worker = env::var_os("JOYVERSE_CHILD").is_some();
    if let Ok(expected) = env::var("JOYVERSE_CHILD") {
        anyhow::ensure!(expected == config.version.to_string(), "启动版本不匹配");
    }
    if !worker && boot.try_lock().is_err() {
        return Ok(());
    }
    let lock = File::create(config.root.join("app.lock"))?;
    if lock.try_lock().is_err() {
        File::create(config.root.join("focus"))?;
        return Ok(());
    }
    if !worker {
        lock.unlock()?;
        if updates::startup(&config)? {
            return Ok(());
        }
        lock.try_lock()?;
    }
    drop(boot);
    run(config, lock)
}

fn run(config: Arc<Config>, lock: File) -> Result<()> {
    let event_loop = EventLoopBuilder::<Signal>::with_user_event().build();
    let window = WindowBuilder::new()
        .with_title(if PREVIEW {
            "乐境 · 测试"
        } else if LOCAL {
            "乐境 · 开发版"
        } else {
            "乐境"
        })
        .with_inner_size(LogicalSize::new(1220, 780))
        .with_min_inner_size(LogicalSize::new(800, 540))
        .build(&event_loop)?;
    let mut menu = menu::SystemMenu::install(
        &window,
        event_loop.create_proxy(),
        &config.version.to_string(),
    )?;
    let mut fullscreen = joyverse::MatchDisplay::default();
    let site = config.site.clone();
    let origin = site.origin().ascii_serialization();
    let mut secret = [0; 24];
    getrandom::fill(&mut secret).map_err(|_| anyhow::anyhow!("创建会话失败"))?;
    let token = hex::encode(secret);
    let init = include_str!("host.js")
        .replace(
            "__FRAME__",
            &serde_json::to_string(include_str!("../../web/src/ui/desktop-frame.css"))?,
        )
        .replace("__TOKEN__", &token)
        .replace("__SITE__", &serde_json::to_string(&origin)?)
        .replace("__VERSION__", &config.version.to_string())
        .replace("__PLATFORM__", platform());
    let mut context = WebContext::new(Some(config.root.join("webview")));
    let load = event_loop.create_proxy();
    let messages = event_loop.create_proxy();
    let trusted = site.clone();
    let builder = WebViewBuilder::new_with_web_context(&mut context)
        .with_url(site.as_str())
        .with_devtools(false)
        .with_initialization_script(init)
        .with_background_color((18, 18, 18, 255))
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_navigation_handler(move |url| navigation(&site, &url) || url == "about:blank")
        .with_download_started_handler(|_, _| false)
        .with_permission_handler(|kind| match kind {
            PermissionKind::PointerLock | PermissionKind::Autoplay => PermissionResponse::Allow,
            _ => PermissionResponse::Deny,
        })
        .with_on_page_load_handler(move |phase, _| {
            let _ = load.send_event(match phase {
                PageLoadEvent::Started => Signal::Start,
                PageLoadEvent::Finished => Signal::Loaded,
            });
        })
        .with_ipc_handler(move |request| {
            if !navigation(&trusted, &request.uri().to_string()) {
                return;
            }
            let Some(command) = request.body().strip_prefix(&token) else {
                return;
            };
            match command {
                "busy" | "idle" | "unknown" => {
                    let _ = messages.send_event(Signal::Status(command.to_string()));
                }
                "game-fullscreen" | "game-window" => {
                    let _ = messages.send_event(Signal::Display(command == "game-fullscreen"));
                }
                "open-studio" => {
                    let _ = messages.send_event(Signal::Menu(String::from("studio")));
                }
                "toggle-fullscreen" => {
                    let _ = messages.send_event(Signal::Menu(String::from("toggle")));
                }
                "check" => {
                    let _ = messages.send_event(Signal::Check);
                }
                "restart" => {
                    let _ = messages.send_event(Signal::Quit(true));
                }
                _ => {}
            }
        });
    #[cfg(target_os = "macos")]
    let builder = {
        use sha2::{Digest, Sha256};
        use wry::WebViewBuilderExtDarwin;
        let mut identifier = [0; 16];
        identifier
            .copy_from_slice(&Sha256::digest(config.root.as_os_str().as_encoded_bytes())[..16]);
        builder
            .with_data_store_identifier(identifier)
            .with_allow_link_preview(false)
    };
    let webview = builder.build(&window)?;
    window.set_visible(true);
    window.set_focus();
    updates::healthy(&config)?;
    let proxy = event_loop.create_proxy();
    let idle = Arc::new(AtomicBool::new(false));
    let mut state = String::from("unknown");
    let mut staged = updates::ready(&config);
    let mut next = Some(Instant::now());
    let mut timeout = Some(Instant::now() + Duration::from_secs(25));
    let mut wake = Instant::now();
    let mut restart = false;
    let mut quit = false;
    let mut was_ready = false;
    let mut phase = if staged { "ready" } else { "idle" };
    let mut percent = 0;
    let mut offline = false;
    event_loop.run(move |event, _, control| {
        let _keep_alive = (&lock, &context);
        let now = Instant::now();
        let reload = matches!(event, Event::UserEvent(Signal::Loaded));
        let refresh = reload
            || matches!(
                event,
                Event::WindowEvent {
                    event: WindowEvent::Resized(_)
                        | WindowEvent::Focused(_)
                        | WindowEvent::ScaleFactorChanged { .. },
                    ..
                } | Event::UserEvent(Signal::Status(_) | Signal::Menu(_) | Signal::Display(_))
            );
        match event {
            Event::UserEvent(Signal::Display(active)) => {
                if let Some(target) = fullscreen.game(active, window.fullscreen().is_some()) {
                    menu.set_fullscreen(&window, target);
                }
            }
            Event::UserEvent(Signal::Menu(action)) => match action.as_str() {
                "toggle" => {
                    fullscreen.manual();
                    menu.set_fullscreen(&window, window.fullscreen().is_none());
                }
                "minimize" => window.set_minimized(true),
                "maximize" if window.fullscreen().is_none() => {
                    window.set_maximized(!window.is_maximized())
                }
                "quit" => quit = true,
                "studio" if state == "idle" => {
                    if let Ok(url) = config.site.join("/#sdk") {
                        #[cfg(target_os = "macos")]
                        let _ = Command::new("/usr/bin/open").arg(url.as_str()).spawn();
                        #[cfg(target_os = "windows")]
                        let _ = Command::new("rundll32.exe")
                            .args(["url.dll,FileProtocolHandler", url.as_str()])
                            .spawn();
                    }
                }
                "store" | "library" | "local" | "settings" | "controls" | "updates"
                | "releases"
                    if state == "idle" =>
                {
                    let destination = match action.as_str() {
                        "store" => "/#store",
                        "library" => "/#library",
                        "local" => "/#installed",
                        "settings" => "/#settings",
                        "controls" => "/#controllers",
                        "updates" => "/#updates",
                        _ => "/releases",
                    };
                    if action == "updates" && next.is_some() && !staged {
                        next = Some(now);
                        wake = now
                    }
                    if let Ok(url) = config.site.join(destination) {
                        let _ = webview.load_url(url.as_str());
                    }
                }
                _ => {}
            },
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => quit = true,
            Event::UserEvent(Signal::Quit(true)) if can_activate(&state, staged) => {
                restart = true;
                quit = true;
            }
            Event::UserEvent(Signal::Start) => {
                state.clear();
                idle.store(false, Ordering::Release);
                was_ready = false;
                if !offline {
                    timeout = Some(now + Duration::from_secs(25));
                }
            }
            Event::UserEvent(Signal::Loaded) => {
                update_state(&webview, phase, percent);
                let _ = webview.evaluate_script("window.dispatchEvent(new Event('joyverse-sync'))");
            }
            Event::UserEvent(Signal::Status(value)) => {
                offline = false;
                timeout = None;
                state = value;
                idle.store(state == "idle", Ordering::Release);
            }
            Event::UserEvent(Signal::Check) if state == "idle" && next.is_some() && !staged => {
                next = Some(now);
                wake = now;
            }
            Event::UserEvent(Signal::Progress(value)) => {
                phase = "downloading";
                percent = value;
                update_state(&webview, phase, percent);
            }
            Event::UserEvent(Signal::Checked(result)) => {
                phase = match result {
                    Ok(true) => {
                        staged = true;
                        "ready"
                    }
                    Ok(false) => "current",
                    Err(_) if state != "idle" => "paused",
                    Err(_) => "failed",
                };
                update_state(&webview, phase, percent);
                next = Some(now + Duration::from_secs(if PREVIEW { 3 } else { 1800 }));
            }
            _ => {}
        }
        if refresh || now >= wake {
            menu.refresh(&window, &webview, state == "idle", reload);
        }
        if now >= wake {
            wake = now + Duration::from_millis(if PREVIEW { 250 } else { 1000 });
            if fs::remove_file(config.root.join("focus")).is_ok() {
                window.set_minimized(false);
                window.set_focus();
            }
            if PREVIEW && fs::remove_file(config.root.join("quit")).is_ok() {
                quit = true;
            }
            #[cfg(feature = "preview")]
            if fs::remove_file(config.root.join("snapshot")).is_ok() {
                snapshot(
                    &webview,
                    config.root.join(if cfg!(target_os = "windows") {
                        "window.png"
                    } else {
                        "window.tiff"
                    }),
                );
            }
            if timeout.is_some_and(|t| t <= now) {
                timeout = None;
                offline = true;
                let _ = webview.load_html(
                    &include_str!("offline.html").replace("__SITE__", config.site.as_str()),
                );
            }
            if next.is_some_and(|t| t <= now) && state == "idle" && !staged {
                next = None;
                let reply = proxy.clone();
                let monitor = proxy.clone();
                phase = "checking";
                percent = 0;
                update_state(&webview, phase, percent);
                updates::check(
                    config.clone(),
                    idle.clone(),
                    move |value| {
                        let _ = monitor.send_event(Signal::Progress(value));
                    },
                    move |ready| {
                        let _ = reply.send_event(Signal::Checked(ready));
                    },
                );
            }
            if staged && !was_ready && state == "idle" {
                was_ready = true;
                let _ = webview
                    .evaluate_script("window.dispatchEvent(new Event('joyverse-update-ready'))");
            }
        }
        if quit {
            idle.store(false, Ordering::Release);
            if can_activate(&state, staged) && updates::activate(&config).is_ok() && restart {
                let launcher = env::var_os("JOYVERSE_LAUNCHER")
                    .map(std::path::PathBuf::from)
                    .or_else(|| env::current_exe().ok());
                if let Some(path) = launcher {
                    let _ = lock.unlock();
                    let _ = Command::new(path)
                        .env_remove("JOYVERSE_CHILD")
                        .env_remove("JOYVERSE_LAUNCHER")
                        .spawn();
                }
            }
            *control = ControlFlow::Exit;
        } else {
            *control = ControlFlow::WaitUntil(wake);
        }
    })
}
