//! Tray icon menu: connect or disconnect each tool, hide or reset the office,
//! choose the language, start with Windows, quit.

use crate::app::AppState;
use crate::config::Consent;
use crate::installer::InstallState;
use crate::locale::{tr, Lang, Msg};
use crate::platform::autostart;
use std::sync::atomic::Ordering;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

const TRAY_ID: &str = "main";

fn integration_label(lang: Lang, state: InstallState, name: &str) -> String {
    tr(
        lang,
        match state {
            InstallState::Installed => Msg::Disconnect(name),
            InstallState::Outdated => Msg::Repair(name),
            InstallState::NotInstalled => Msg::Connect(name),
            InstallState::Unreadable => Msg::Unreadable(name),
        },
    )
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let state = app.state::<AppState>();
    let lang = crate::app::language(app);
    let title = MenuItem::with_id(app, "title", "Taskbar Clankers", false, None::<&str>)?;
    let mut integrations = Vec::new();
    for adapter in state.registry.all() {
        let st = adapter.installer().status(&state.exe);
        integrations.push(MenuItem::with_id(
            app,
            format!("integration:{}", adapter.id()),
            integration_label(lang, st, adapter.display_name()),
            st != InstallState::Unreadable,
            None::<&str>,
        )?);
    }
    let hidden = state.overlay.user_hidden.load(Ordering::Relaxed);
    let toggle = MenuItem::with_id(app, "toggle", tr(lang, if hidden { Msg::ShowOffice } else { Msg::HideOffice }), true, None::<&str>)?;
    let reset = MenuItem::with_id(app, "reset-position", tr(lang, Msg::ResetPosition), true, None::<&str>)?;
    let mut languages = Vec::new();
    for l in Lang::ALL {
        languages.push(CheckMenuItem::with_id(app, format!("lang:{}", l.code()), l.native_name(), true, l == lang, None::<&str>)?);
    }
    let language_items: Vec<&dyn tauri::menu::IsMenuItem<Wry>> = languages.iter().map(|i| i as &dyn tauri::menu::IsMenuItem<Wry>).collect();
    let language = Submenu::with_items(app, tr(lang, Msg::Language), true, &language_items)?;
    let autostart = CheckMenuItem::with_id(app, "autostart", tr(lang, Msg::StartWithWindows), true, autostart::enabled(&state.exe), None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", tr(lang, Msg::Quit), true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;

    let mut items: Vec<&dyn tauri::menu::IsMenuItem<Wry>> = vec![&title, &sep1];
    for i in &integrations {
        items.push(i);
    }
    items.push(&toggle);
    items.push(&reset);
    items.push(&language);
    items.push(&autostart);
    items.push(&sep2);
    items.push(&quit);
    Menu::with_items(app, &items)
}

pub fn refresh(app: &AppHandle) {
    if let (Some(tray), Ok(menu)) = (app.tray_by_id(TRAY_ID), build_menu(app)) {
        let _ = tray.set_menu(Some(menu));
    }
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let menu = build_menu(app)?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Taskbar Clankers")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| on_menu(app, event.id.as_ref()));
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "quit" => app.exit(0),
        "toggle" => {
            let state = app.state::<AppState>();
            let hidden = !state.overlay.user_hidden.load(Ordering::Relaxed);
            state.overlay.user_hidden.store(hidden, Ordering::Relaxed);
            if let Ok(mut cfg) = state.config.lock() {
                cfg.hidden = hidden;
                cfg.save();
            }
            refresh(app);
        }
        "autostart" => {
            let exe = app.state::<AppState>().exe.clone();
            let on = !autostart::enabled(&exe);
            if !autostart::set(&exe, on) {
                crate::runtime::log(&format!("autostart: could not turn {}", if on { "on" } else { "off" }));
            }
            refresh(app);
        }
        "reset-position" => {
            let state = app.state::<AppState>();
            if let Ok(mut p) = state.overlay.placement.lock() {
                *p = None;
            }
            crate::app::save_placement(app, None);
            state.overlay.relayout.store(true, Ordering::Relaxed);
        }
        other => {
            if let Some(source) = other.strip_prefix("integration:") {
                toggle_integration(app, source);
            } else if let Some(lang) = other.strip_prefix("lang:").and_then(Lang::from_code) {
                crate::app::set_language(app, lang);
            }
        }
    }
}

fn toggle_integration(app: &AppHandle, source: &str) {
    let state = app.state::<AppState>();
    let Some(adapter) = state.registry.get(source) else { return };
    let installer = adapter.installer();
    let (result, consent) = match installer.status(&state.exe) {
        InstallState::Installed => (installer.uninstall(), Consent::Declined),
        _ => (installer.install(&state.exe), Consent::Granted),
    };
    match result {
        Ok(()) => {
            if let Ok(mut cfg) = state.config.lock() {
                cfg.consent.insert(source.to_string(), consent);
                cfg.save();
            }
            crate::runtime::log(&format!("integration {source}: {consent:?}"));
        }
        Err(e) => {
            crate::runtime::log(&format!("integration {source} failed: {e}"));
            app.dialog().message(e).title("Taskbar Clankers").kind(MessageDialogKind::Error).show(|_| {});
        }
    }
    refresh(app);
}
