use crate::Signal;
use anyhow::Result;
use muda::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use std::sync::Arc;
#[cfg(target_os = "windows")]
use tao::platform::windows::WindowExtWindows;
use tao::{
    event_loop::EventLoopProxy,
    window::{Fullscreen, Window},
};

pub struct SystemMenu {
    root: Menu,
    mode: MenuItem,
    navigation: Vec<MenuItem>,
    previous: Option<(bool, bool, u32, u32, u32, u32)>,
}

impl SystemMenu {
    pub fn install(window: &Window, proxy: EventLoopProxy<Signal>, version: &str) -> Result<Self> {
        let root = Menu::new();
        let app = Submenu::new("乐境", true);
        let games = Submenu::new("游戏", true);
        let edit = Submenu::new("编辑", true);
        let view = Submenu::new("窗口", true);
        let item = |key: &str, name: &str| MenuItem::with_id(key, name, true, None);
        let version = MenuItem::new(format!("乐境 {version}"), false, None);
        let check = item("updates", "检查更新…");
        let changes = item("releases", "更新日志");
        let settings = item("settings", "设置…");
        let store = item("store", "商店");
        let library = item("library", "游戏库");
        let local = item("local", "已下载的游戏");
        let controls = item("controls", "控制器设置…");
        app.append_items(&[
            &version,
            &check,
            &changes,
            &PredefinedMenuItem::separator(),
            &settings,
        ])?;
        #[cfg(target_os = "macos")]
        app.append_items(&[
            &PredefinedMenuItem::separator(),
            &PredefinedMenuItem::hide(Some("隐藏乐境")),
            &PredefinedMenuItem::hide_others(Some("隐藏其他应用")),
        ])?;
        app.append_items(&[
            &PredefinedMenuItem::separator(),
            &MenuItem::with_id(
                "quit",
                "退出乐境",
                true,
                if cfg!(target_os = "macos") {
                    Some(muda::accelerator::Accelerator::new(
                        muda::accelerator::Modifiers::META,
                        muda::accelerator::Code::KeyQ,
                    ))
                } else {
                    None
                },
            ),
        ])?;
        games.append_items(&[
            &store,
            &library,
            &local,
            &PredefinedMenuItem::separator(),
            &controls,
        ])?;
        edit.append_items(&[
            &PredefinedMenuItem::undo(Some("撤销")),
            &PredefinedMenuItem::redo(Some("重做")),
            &PredefinedMenuItem::separator(),
            &PredefinedMenuItem::cut(Some("剪切")),
            &PredefinedMenuItem::copy(Some("复制")),
            &PredefinedMenuItem::paste(Some("粘贴")),
            &PredefinedMenuItem::select_all(Some("全选")),
        ])?;
        let mode = item("toggle", "进入全屏    F11");
        view.append_items(&[
            &mode,
            &PredefinedMenuItem::separator(),
            &item("minimize", "最小化"),
            &item("maximize", "缩放窗口"),
        ])?;
        root.append_items(&[&app, &games, &edit, &view])?;
        MenuEvent::set_event_handler(Some(Arc::new(move |event| {
            let _ = proxy.send_event(Signal::Menu(event.id.0));
        })));
        #[cfg(target_os = "macos")]
        {
            let _ = window;
            root.init_for_nsapp();
            view.set_as_windows_menu_for_nsapp();
        }
        #[cfg(target_os = "windows")]
        unsafe {
            root.init_for_hwnd(window.hwnd())?;
        }
        Ok(Self {
            root,
            mode,
            navigation: vec![check, changes, settings, store, library, local, controls],
            previous: None,
        })
    }

    pub fn set_fullscreen(&mut self, window: &Window, active: bool) {
        if active == window.fullscreen().is_some() {
            return;
        }
        #[cfg(target_os = "windows")]
        if active {
            unsafe {
                let _ = self.root.hide_for_hwnd(window.hwnd());
            }
        }
        window.set_fullscreen(active.then(|| Fullscreen::Borderless(window.current_monitor())));
        #[cfg(target_os = "windows")]
        if !active {
            unsafe {
                let _ = self.root.show_for_hwnd(window.hwnd());
            }
        }
        self.previous = None;
    }

    pub fn refresh(
        &mut self,
        window: &Window,
        webview: &wry::WebView,
        can_navigate: bool,
        force: bool,
    ) {
        let active = window.fullscreen().is_some();
        let size = window.outer_size();
        let monitor = window
            .current_monitor()
            .map(|v| v.size())
            .unwrap_or_default();
        let measured = (
            active,
            can_navigate,
            size.width,
            size.height,
            monitor.width,
            monitor.height,
        );
        if self.previous == Some(measured) && !force {
            return;
        }
        if self.previous.is_none_or(|old| old.1 != can_navigate) {
            for entry in &self.navigation {
                entry.set_enabled(can_navigate)
            }
        }
        if self.previous.is_none_or(|old| old.0 != active) {
            self.mode.set_text(if active {
                "退出全屏    F11"
            } else {
                "进入全屏    F11"
            });
        }
        self.previous = Some(measured);
        let info = serde_json::json!({"active":active,"width":size.width,"height":size.height,"screenWidth":monitor.width,"screenHeight":monitor.height,"menu":self.root.items().len()>=4});
        let _ = webview.evaluate_script(&format!(
            "window.dispatchEvent(new CustomEvent('joyverse-window-state',{{detail:{info}}}))"
        ));
    }
}
