//! Wiring: local server, session store, overlay window, tray and first-run setup.

use crate::adapters::Registry;
use crate::config::{Config, Consent, Placement};
use crate::installer::InstallState;
use crate::jump::{jump, JumpOutcome};
use crate::locale::{tr, Lang, Msg};
use crate::model::{Host, SessionView};
use crate::overlay::{self, HitBox, OverlayShared};
use crate::runtime::{log, new_token, now_ms, remove_runtime_if_ours, write_runtime, RuntimeInfo};
use crate::store::Store;
use crate::{platform, server, tray};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

pub struct AppState {
    pub store: Arc<Mutex<Store>>,
    pub registry: Arc<Registry>,
    pub overlay: Arc<OverlayShared>,
    pub config: Mutex<Config>,
    /// Absolute path of this executable, used in hook commands.
    pub exe: String,
}

fn debug_enabled() -> bool {
    std::env::var("CLANKERS_DEBUG").map(|v| v == "1").unwrap_or(false)
}

/// Preferences the office needs to draw itself.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub language: Lang,
}

fn settings(app: &AppHandle) -> Settings {
    Settings { language: language(app) }
}

pub fn language(app: &AppHandle) -> Lang {
    app.state::<AppState>().config.lock().map(|c| c.language).unwrap_or_default()
}

pub fn set_language(app: &AppHandle, lang: Lang) {
    let state = app.state::<AppState>();
    if let Ok(mut cfg) = state.config.lock() {
        cfg.language = lang;
        cfg.save();
    }
    let _ = app.emit_to(overlay::LABEL, "settings", settings(app));
    tray::refresh(app);
}

pub fn save_placement(app: &AppHandle, placement: Option<Placement>) {
    let state = app.state::<AppState>();
    if let Ok(mut cfg) = state.config.lock() {
        cfg.placement = placement;
        cfg.save();
    };
}

fn publish(app: &AppHandle, store: &Mutex<Store>) {
    let snapshot = match store.lock() {
        Ok(st) => st.snapshot(),
        Err(_) => return,
    };
    let _ = app.emit_to(overlay::LABEL, "sessions", snapshot);
}

#[tauri::command]
fn get_sessions(state: State<'_, AppState>) -> Vec<SessionView> {
    state.store.lock().map(|s| s.snapshot()).unwrap_or_default()
}

#[tauri::command]
fn get_settings(app: AppHandle) -> Settings {
    settings(&app)
}

/// The person answered "yes, you can go home": the character walks out.
#[tauri::command]
fn dismiss_session(app: AppHandle, state: State<'_, AppState>, key: String) -> bool {
    let ok = state.store.lock().map(|mut s| s.dismiss(&key)).unwrap_or(false);
    if ok {
        publish(&app, &state.store);
    }
    ok
}

/// Mouse down on the office's grip: let Windows move the window until the
/// button is released; the overlay thread then snaps it into place.
#[tauri::command]
fn begin_move(window: tauri::WebviewWindow, state: State<'_, AppState>) {
    state.overlay.moving.store(true, Ordering::Relaxed);
    if window.start_dragging().is_err() {
        state.overlay.moving.store(false, Ordering::Relaxed);
    }
}

/// The office says how wide it needs to be (CSS pixels).
#[tauri::command]
fn set_office_width(state: State<'_, AppState>, width: f64) {
    if !width.is_finite() || width <= 0.0 {
        return;
    }
    if let Ok(mut w) = state.overlay.width_css.lock() {
        if (*w - width).abs() >= 1.0 {
            *w = width;
            state.overlay.relayout.store(true, Ordering::Relaxed);
        }
    }
}

/// How much room the office has on its monitor.
#[tauri::command]
fn get_bounds(state: State<'_, AppState>) -> Option<overlay::Bounds> {
    state.overlay.bounds.lock().ok().and_then(|b| *b)
}

#[tauri::command]
fn set_hitboxes(state: State<'_, AppState>, boxes: Vec<HitBox>) {
    if let Ok(mut b) = state.overlay.hitboxes.lock() {
        *b = boxes;
    }
}

/// Runs on the main thread on purpose: Windows lets the process that just got
/// the click hand focus to another window.
#[tauri::command]
fn jump_to_session(state: State<'_, AppState>, key: String) -> JumpOutcome {
    let outcome = jump(&state.store, &state.registry, &key);
    if debug_enabled() {
        log(&format!("jump {key} -> {outcome:?}"));
    }
    outcome
}

fn handle_event(app: &AppHandle, store: &Mutex<Store>, registry: &Registry, source: &str, payload: Value) {
    let Some(adapter) = registry.get(source) else {
        log(&format!("event from unknown source {source:?}"));
        return;
    };
    let Some(event) = adapter.normalize(&payload) else { return };
    if debug_enabled() {
        let proc_summary = event.process.as_ref().map(|p| {
            let agent = p.agent.as_ref().map(|a| format!("{}#{}", a.name, a.pid)).unwrap_or_else(|| "?".into());
            let chain: Vec<&str> = p.ancestors.iter().map(|a| a.name.as_str()).collect();
            format!("agent={agent} chain={} env={:?}", chain.join(">"), p.env)
        });
        log(&format!("event {source} {} {:?} subagent={:?} {}", event.session_id, event.kind, event.agent_id, proc_summary.unwrap_or_default()));
    }
    let host = event.process.as_ref().map(|p| adapter.host(p)).unwrap_or(Host::Unknown);
    let changed = match store.lock() {
        Ok(mut st) => st.apply(event, host, adapter.display_name()),
        Err(_) => false,
    };
    if changed {
        publish(app, store);
    }
}

fn start_sweeper(app: AppHandle, store: Arc<Mutex<Store>>, registry: Arc<Registry>) {
    std::thread::Builder::new()
        .name("clankers-sweep".into())
        .spawn(move || {
            let mut checked = HashMap::new();
            loop {
                std::thread::sleep(Duration::from_secs(2));
                let mut changed = store.lock().map(|mut s| s.sweep(now_ms(), &platform::process::is_alive)).unwrap_or(false);
                changed |= find_interruptions(&store, &registry, &mut checked);
                if changed {
                    publish(&app, &store);
                }
            }
        })
        .expect("sweeper thread");
}

/// Esc and "No" in a permission dialog don't always fire a hook: look for them
/// in the transcripts that changed since the last look. Files are read without
/// holding the store.
fn find_interruptions(store: &Mutex<Store>, registry: &Registry, checked: &mut HashMap<String, SystemTime>) -> bool {
    let watched = store.lock().map(|s| s.watched_transcripts()).unwrap_or_default();
    checked.retain(|key, _| watched.iter().any(|(k, ..)| k == key));
    let mut changed = false;
    for (key, source, path) in watched {
        let Ok(modified) = std::fs::metadata(&path).and_then(|m| m.modified()) else { continue };
        if checked.insert(key.clone(), modified) == Some(modified) {
            continue;
        }
        let Some(ts) = registry.get(&source).and_then(|a| a.interrupted_at(&path)) else { continue };
        changed |= store.lock().map(|mut s| s.interrupted(&key, ts)).unwrap_or(false);
    }
    changed
}

/// First run and repairs: ask before adding hooks, keep them pointing at this exe.
fn setup_integrations(app: AppHandle) {
    if std::env::var("CLANKERS_NO_SETUP").map(|v| v == "1").unwrap_or(false) {
        return;
    }
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        for adapter in state.registry.all() {
            let installer = adapter.installer();
            let consent = state.config.lock().ok().and_then(|c| c.consent.get(adapter.id()).copied());
            match (installer.status(&state.exe), consent) {
                (InstallState::Installed, _) => {}
                (InstallState::Outdated, Some(Consent::Granted)) => {
                    // Our hooks exist but point at another copy (the app moved or updated).
                    match installer.install(&state.exe) {
                        Ok(()) => log(&format!("{}: hooks repaired", adapter.id())),
                        Err(e) => log(&format!("{}: repair failed: {e}", adapter.id())),
                    }
                }
                // Never repoint hooks at this copy without asking: it may be a stray download.
                (InstallState::NotInstalled | InstallState::Outdated, None) if installer.tool_present() => {
                    let lang = language(&app);
                    let path = installer.config_path().display().to_string();
                    let accepted = app
                        .dialog()
                        .message(tr(lang, Msg::ConsentBody { tool: adapter.display_name(), path: &path }))
                        .title("Taskbar Clankers")
                        .buttons(MessageDialogButtons::OkCancelCustom(tr(lang, Msg::ConsentAccept), tr(lang, Msg::ConsentLater)))
                        .blocking_show();
                    let decision = if accepted {
                        match installer.install(&state.exe) {
                            Ok(()) => Consent::Granted,
                            Err(e) => {
                                app.dialog().message(e).title("Taskbar Clankers").kind(MessageDialogKind::Error).blocking_show();
                                continue;
                            }
                        }
                    } else {
                        Consent::Declined
                    };
                    if let Ok(mut cfg) = state.config.lock() {
                        cfg.consent.insert(adapter.id().to_string(), decision);
                        cfg.save();
                    }
                }
                (InstallState::Unreadable, _) => log(&format!("{}: config unreadable, hooks not checked", adapter.id())),
                _ => {}
            }
        }
        tray::refresh(&app);
    });
}

pub fn run() {
    // One office at a time, even when started twice at the same moment.
    if !crate::platform::claim_single_instance() {
        return;
    }
    if let Some(info) = crate::runtime::read_runtime() {
        if server::is_app_running(info.port) {
            return;
        }
    }

    let exe = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    let config = Config::load();
    let overlay_shared = Arc::new(OverlayShared::default());
    overlay_shared.user_hidden.store(config.hidden, Ordering::Relaxed);
    if let Ok(mut p) = overlay_shared.placement.lock() {
        *p = config.placement.clone();
    }
    let store = Arc::new(Mutex::new(Store::new()));
    let registry = Arc::new(Registry::new());

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState { store: store.clone(), registry: registry.clone(), overlay: overlay_shared.clone(), config: Mutex::new(config), exe })
        .invoke_handler(tauri::generate_handler![get_sessions, get_settings, set_hitboxes, jump_to_session, dismiss_session, begin_move, set_office_width, get_bounds])
        .setup(move |app| {
            let handle = app.handle().clone();
            let token = new_token();
            let (ev_handle, ev_store, ev_registry) = (handle.clone(), store.clone(), registry.clone());
            let snap_store = store.clone();
            let (jump_store, jump_registry) = (store.clone(), registry.clone());
            let debug_jump: Option<server::JumpFn> = debug_enabled().then(|| {
                Arc::new(move |key: &str| format!("{:?}", jump(&jump_store, &jump_registry, key))) as server::JumpFn
            });
            let info = server::start(
                token.clone(),
                Arc::new(move |source, payload| handle_event(&ev_handle, &ev_store, &ev_registry, source, payload)),
                Arc::new(move || snap_store.lock().map(|s| serde_json::to_value(s.snapshot()).unwrap_or(Value::Null)).unwrap_or(Value::Null)),
                debug_jump,
            )
            .map_err(|e| {
                log(&format!("server failed: {e}"));
                e
            })?;
            write_runtime(&RuntimeInfo { port: info.port, token, pid: std::process::id() })?;
            log(&format!("started on port {}", info.port));

            start_sweeper(handle.clone(), store.clone(), registry.clone());
            overlay::start(handle.clone(), overlay_shared.clone());
            tray::create(&handle)?;
            setup_integrations(handle);
            Ok(())
        })
        .build(tauri::generate_context!());

    let app = match app {
        Ok(a) => a,
        Err(e) => {
            log(&format!("startup failed: {e}"));
            return;
        }
    };
    app.run(|_, event| {
        if let RunEvent::Exit = event {
            remove_runtime_if_ours(std::process::id());
        }
    });
}
