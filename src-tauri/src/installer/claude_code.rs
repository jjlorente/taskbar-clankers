//! Claude Code hooks live in `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json`).

use super::{hook_command, HookInstaller, InstallState, MARKER};
use crate::runtime::{atomic_write, home_dir};
use serde_json::{json, Map, Value};
use std::path::PathBuf;

/// Every hook event the overlay uses. Claude Code warns at every start about
/// events it does not know, so only events supported by current releases go
/// here. `Interrupt` is left out on purpose: older releases reject it, and
/// interrupts are still seen through `PostToolUseFailure` (`is_interrupt`)
/// and the idle notification.
pub const EVENTS: &[&str] = &[
    "SessionStart",
    "SessionEnd",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "PermissionRequest",
    "PermissionDenied",
    "Notification",
    "Stop",
    "StopFailure",
    "SubagentStart",
    "SubagentStop",
    "PreCompact",
    "PostCompact",
    "TaskCreated",
    "TaskCompleted",
    "CwdChanged",
];

/// Seconds Claude Code waits for our helper at most (it normally takes milliseconds).
const HOOK_TIMEOUT_SECS: u64 = 5;

pub struct ClaudeCodeInstaller {
    path_override: Option<PathBuf>,
}

impl ClaudeCodeInstaller {
    pub fn new() -> Self {
        Self { path_override: std::env::var_os("CLANKERS_CLAUDE_SETTINGS").map(PathBuf::from) }
    }

    #[cfg(test)]
    pub fn with_path(path: PathBuf) -> Self {
        Self { path_override: Some(path) }
    }

    fn read(&self) -> Result<Value, String> {
        let path = self.config_path();
        match std::fs::read_to_string(&path) {
            Ok(text) if text.trim().is_empty() => Ok(json!({})),
            Ok(text) => {
                let v: Value = serde_json::from_str(text.trim_start_matches('\u{feff}'))
                    .map_err(|e| format!("{} is not valid JSON ({e}). Nothing was changed.", path.display()))?;
                if v.is_object() {
                    Ok(v)
                } else {
                    Err(format!("{} does not contain a JSON object. Nothing was changed.", path.display()))
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(json!({})),
            Err(e) => Err(format!("Could not read {}: {e}", path.display())),
        }
    }

    fn write(&self, root: &Value) -> Result<(), String> {
        let path = self.config_path();
        // A symlinked settings file (dotfiles) is updated where it really lives.
        let path = match std::fs::symlink_metadata(&path) {
            Ok(m) if m.file_type().is_symlink() => std::fs::canonicalize(&path).map_err(|e| format!("Could not follow {}: {e}", path.display()))?,
            _ => path,
        };
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let backup = backup_path(&path);
        if path.exists() && !backup.exists() {
            std::fs::copy(&path, &backup).map_err(|e| format!("Could not create the backup copy: {e}"))?;
        }
        let mut text = serde_json::to_string_pretty(root).map_err(|e| e.to_string())?;
        text.push('\n');
        atomic_write(&path, text.as_bytes()).map_err(|e| format!("Could not save {}: {e}", path.display()))
    }
}

fn backup_path(path: &std::path::Path) -> PathBuf {
    let mut p = path.as_os_str().to_owned();
    p.push(".clankers-backup");
    PathBuf::from(p)
}

fn is_ours(hook: &Value) -> bool {
    hook.get("command").and_then(Value::as_str).map(|c| c.contains(MARKER)).unwrap_or(false)
}

/// Remove every entry we added. Returns whether anything changed.
fn remove_ours(root: &mut Value) -> bool {
    let Some(obj) = root.as_object_mut() else { return false };
    let Some(hooks) = obj.get_mut("hooks").and_then(Value::as_object_mut) else { return false };
    let mut changed = false;
    let mut emptied_events = Vec::new();
    for (event, groups) in hooks.iter_mut() {
        let Some(groups) = groups.as_array_mut() else { continue };
        let before = groups.len();
        groups.retain_mut(|group| {
            let Some(list) = group.get_mut("hooks").and_then(Value::as_array_mut) else { return true };
            let had = list.len();
            list.retain(|h| !is_ours(h));
            if list.len() != had {
                changed = true;
                return !list.is_empty();
            }
            true
        });
        if groups.is_empty() && before > 0 {
            emptied_events.push(event.clone());
        }
    }
    for e in emptied_events {
        hooks.remove(&e);
    }
    if changed && hooks.is_empty() {
        obj.remove("hooks");
    }
    changed
}

/// Commands of our hooks, per event.
fn our_commands(root: &Value) -> Map<String, Value> {
    let mut out = Map::new();
    if let Some(hooks) = root.get("hooks").and_then(Value::as_object) {
        for (event, groups) in hooks {
            let cmds: Vec<Value> = groups
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|g| g.get("hooks").and_then(Value::as_array))
                .flatten()
                .filter(|h| is_ours(h))
                .filter_map(|h| h.get("command").cloned())
                .collect();
            if !cmds.is_empty() {
                out.insert(event.clone(), Value::Array(cmds));
            }
        }
    }
    out
}

impl HookInstaller for ClaudeCodeInstaller {
    fn config_path(&self) -> PathBuf {
        if let Some(p) = &self.path_override {
            return p.clone();
        }
        match std::env::var_os("CLAUDE_CONFIG_DIR") {
            Some(d) if !d.is_empty() => PathBuf::from(d).join("settings.json"),
            _ => home_dir().join(".claude").join("settings.json"),
        }
    }

    fn tool_present(&self) -> bool {
        self.config_path().parent().map(|d| d.is_dir()).unwrap_or(false)
    }

    fn status(&self, exe: &str) -> InstallState {
        let Ok(root) = self.read() else { return InstallState::Unreadable };
        let ours = our_commands(&root);
        if ours.is_empty() {
            return InstallState::NotInstalled;
        }
        let expected = Value::String(hook_command(exe, super::super::adapters::claude_code::ID));
        let complete = EVENTS.iter().all(|e| ours.get(*e).and_then(Value::as_array).map(|c| c.len() == 1 && c[0] == expected).unwrap_or(false));
        if complete && ours.len() == EVENTS.len() {
            InstallState::Installed
        } else {
            InstallState::Outdated
        }
    }

    fn install(&self, exe: &str) -> Result<(), String> {
        super::check_exe_path(exe)?;
        let mut root = self.read()?;
        remove_ours(&mut root);
        let command = hook_command(exe, super::super::adapters::claude_code::ID);
        let obj = root.as_object_mut().expect("checked in read");
        let hooks = obj.entry("hooks").or_insert_with(|| json!({}));
        let hooks = hooks.as_object_mut().ok_or("The \"hooks\" field in the Claude Code settings is not an object. Nothing was changed.")?;
        for event in EVENTS {
            let groups = hooks.entry(event.to_string()).or_insert_with(|| json!([]));
            let groups = groups
                .as_array_mut()
                .ok_or_else(|| format!("The \"{event}\" hook in the Claude Code settings is not a list. Nothing was changed."))?;
            groups.push(json!({ "hooks": [{ "type": "command", "command": command, "timeout": HOOK_TIMEOUT_SECS }] }));
        }
        self.write(&root)
    }

    fn uninstall(&self) -> Result<(), String> {
        let mut root = self.read()?;
        if remove_ours(&mut root) {
            self.write(&root)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXE: &str = "C:\\Apps\\Taskbar Clankers\\taskbar-clankers.exe";

    fn temp_settings(content: Option<&str>) -> (PathBuf, ClaudeCodeInstaller) {
        let dir = std::env::temp_dir().join(format!("clankers-inst-{}", crate::runtime::new_token()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        if let Some(c) = content {
            std::fs::write(&path, c).unwrap();
        }
        (path.clone(), ClaudeCodeInstaller::with_path(path))
    }

    fn read(path: &PathBuf) -> Value {
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    const USER_SETTINGS: &str = r#"{
  "model": "opus",
  "permissions": { "allow": ["Bash(npm test)"] },
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "echo mine" }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "notify.exe" }] }
    ]
  }
}"#;

    #[test]
    fn install_into_missing_file() {
        let (path, inst) = temp_settings(None);
        assert_eq!(inst.status(EXE), InstallState::NotInstalled);
        inst.install(EXE).unwrap();
        assert_eq!(inst.status(EXE), InstallState::Installed);
        let v = read(&path);
        assert_eq!(v["hooks"].as_object().unwrap().len(), EVENTS.len());
        let cmd = v["hooks"]["Stop"][0]["hooks"][0]["command"].as_str().unwrap();
        assert_eq!(cmd, "\"C:/Apps/Taskbar Clankers/taskbar-clankers.exe\" hook claude-code --clankers-hook");
        assert!(!backup_path(&path).exists(), "nothing to back up");
    }

    #[test]
    fn install_keeps_user_settings_and_hooks_and_is_idempotent() {
        let (path, inst) = temp_settings(Some(USER_SETTINGS));
        inst.install(EXE).unwrap();
        inst.install(EXE).unwrap();
        let v = read(&path);
        assert_eq!(v["model"], "opus");
        assert_eq!(v["permissions"]["allow"][0], "Bash(npm test)");
        let pre = v["hooks"]["PreToolUse"].as_array().unwrap();
        assert_eq!(pre.len(), 2, "user group + ours, no duplicates");
        assert_eq!(pre[0]["hooks"][0]["command"], "echo mine");
        assert_eq!(v["hooks"]["Stop"].as_array().unwrap().len(), 2);
        assert_eq!(inst.status(EXE), InstallState::Installed);
        // Key order of the user's file is preserved.
        let keys: Vec<&String> = v.as_object().unwrap().keys().collect();
        assert_eq!(keys, vec!["model", "permissions", "hooks"]);
        // Backup holds the original.
        assert_eq!(std::fs::read_to_string(backup_path(&path)).unwrap(), USER_SETTINGS);
    }

    #[test]
    fn uninstall_restores_user_hooks_only() {
        let (path, inst) = temp_settings(Some(USER_SETTINGS));
        inst.install(EXE).unwrap();
        inst.uninstall().unwrap();
        let v = read(&path);
        let original: Value = serde_json::from_str(USER_SETTINGS).unwrap();
        assert_eq!(v, original);
        assert_eq!(inst.status(EXE), InstallState::NotInstalled);
    }

    #[test]
    fn uninstall_removes_hooks_key_when_only_ours() {
        let (path, inst) = temp_settings(Some("{\"model\":\"sonnet\"}"));
        inst.install(EXE).unwrap();
        inst.uninstall().unwrap();
        assert_eq!(read(&path), json!({"model": "sonnet"}));
    }

    #[test]
    fn moved_app_is_reported_outdated_and_repaired() {
        let (path, inst) = temp_settings(None);
        inst.install("C:\\old\\taskbar-clankers.exe").unwrap();
        assert_eq!(inst.status(EXE), InstallState::Outdated);
        inst.install(EXE).unwrap();
        assert_eq!(inst.status(EXE), InstallState::Installed);
        assert_eq!(read(&path)["hooks"]["Stop"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn invalid_json_is_never_overwritten() {
        let bad = "{ \"model\": \"opus\", // comment\n }";
        let (path, inst) = temp_settings(Some(bad));
        assert_eq!(inst.status(EXE), InstallState::Unreadable);
        assert!(inst.install(EXE).is_err());
        assert!(inst.uninstall().is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), bad);
    }

    #[test]
    fn wrong_shapes_are_refused() {
        let (path, inst) = temp_settings(Some("{\"hooks\": []}"));
        assert!(inst.install(EXE).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{\"hooks\": []}");
        let (_, inst) = temp_settings(Some("{\"hooks\": {\"Stop\": {}}}"));
        assert!(inst.install(EXE).is_err());
    }

    #[test]
    fn utf8_bom_is_accepted() {
        let (path, inst) = temp_settings(Some("\u{feff}{\"model\":\"opus\"}"));
        inst.install(EXE).unwrap();
        assert_eq!(read(&path)["model"], "opus");
    }
}
