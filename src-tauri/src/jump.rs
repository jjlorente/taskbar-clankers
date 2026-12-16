//! What happens when a character is clicked: go to its session.

use crate::adapters::Registry;
use crate::model::{Host, Status};
use crate::platform::{focus, process};
use crate::store::Store;
use serde::Serialize;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum JumpOutcome {
    /// Its terminal or window is now in front.
    Focused,
    /// Opened inside the IDE extension.
    OpenedInIde,
    /// Opened inside the tool's desktop app.
    OpenedInApp,
    /// The app hosting it is in front, but it cannot select the session itself.
    AppInFront,
    /// The session had ended: reopened in a new terminal.
    Resumed,
    NotFound,
}

/// Processes whose windows are never the right target.
const NOT_A_HOST: &[&str] = &["explorer.exe", "svchost.exe", "services.exe", "wininit.exe", "sihost.exe", "runtimebroker.exe", "conhost.exe", "openconsole.exe"];

pub fn jump(store: &Mutex<Store>, registry: &Registry, key: &str) -> JumpOutcome {
    let (view, proc_info) = match store.lock() {
        Ok(st) => (st.view(key), st.process_of(key)),
        Err(_) => return JumpOutcome::NotFound,
    };
    let Some(view) = view else { return JumpOutcome::NotFound };
    let Some(adapter) = registry.get(&view.source) else { return JumpOutcome::NotFound };

    let agent_alive = proc_info
        .as_ref()
        .and_then(|p| p.agent.as_ref())
        .map(|a| process::is_alive(a.pid, a.created))
        .unwrap_or(false);

    if let Some(p) = proc_info.as_ref() {
        // IDE extensions open a session by id, running or not.
        if let Some(link) = adapter.ide_link(&view.session_id, p) {
            if focus::open_url(&link) {
                return JumpOutcome::OpenedInIde;
            }
        }
        // Desktop apps can open one of their sessions by link, running or not.
        if let Some(link) = adapter.app_link(&view.session_id, p) {
            if focus::open_url(&link) {
                // The app switches to the session; also make sure it is in front.
                let hosts: Vec<u32> = p.ancestors.iter().filter(|a| !NOT_A_HOST.contains(&a.name.to_ascii_lowercase().as_str())).map(|a| a.pid).collect();
                focus::focus_process_tree(0, &hosts);
                return JumpOutcome::OpenedInApp;
            }
        }
        let hosts: Vec<u32> = p
            .ancestors
            .iter()
            .filter(|a| !NOT_A_HOST.contains(&a.name.to_ascii_lowercase().as_str()))
            .filter(|a| process::is_alive(a.pid, a.created))
            .map(|a| a.pid)
            .collect();
        let running = agent_alive && view.status != Status::Ended;
        let agent_pid = if running { p.agent.as_ref().map(|a| a.pid).unwrap_or(0) } else { 0 };
        if running || view.host == Host::DesktopApp {
            if focus::focus_process_tree(agent_pid, &hosts) {
                return if view.host == Host::DesktopApp { JumpOutcome::AppInFront } else { JumpOutcome::Focused };
            }
            // Still open somewhere we cannot reach; never start a second copy.
            return JumpOutcome::NotFound;
        }
    }

    // Only reopen sessions we know are closed.
    let known_dead = proc_info.as_ref().and_then(|p| p.agent.as_ref()).is_some() && !agent_alive;
    if view.status != Status::Ended && !known_dead {
        return JumpOutcome::NotFound;
    }
    if let Some((program, args)) = adapter.resume_command(&view.session_id) {
        if focus::open_terminal(&program, &args, view.cwd.as_deref()) {
            return JumpOutcome::Resumed;
        }
    }
    JumpOutcome::NotFound
}
