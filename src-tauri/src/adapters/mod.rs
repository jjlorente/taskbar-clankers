//! Integrations with AI coding tools.
//!
//! Each tool gets one [`Adapter`]: it turns the tool's raw hook payloads into
//! normalized [`AgentEvent`]s and knows tool-specific things (how to resume a
//! session, which process is the agent, how to install its hooks).
//! To support a new tool, add a module here and register it in [`Registry::new`].

pub mod claude_code;

use crate::installer::HookInstaller;
use crate::model::{AgentEvent, Host, ProcEntry, ProcessInfo};
use serde_json::Value;
use std::collections::BTreeMap;

/// Key the hook helper adds to every payload with data it collected itself.
pub const META_KEY: &str = "_clankers";

pub trait Adapter: Send + Sync {
    /// Stable id used in URLs and hook commands, for example `claude-code`.
    fn id(&self) -> &'static str;
    /// Human-readable name.
    fn display_name(&self) -> &'static str;
    /// Turn one raw payload into a normalized event. `None` drops it.
    fn normalize(&self, payload: &Value) -> Option<AgentEvent>;
    /// When the person interrupted the session (ms since epoch), if that is the
    /// last thing its transcript says. Not every interruption fires a hook.
    fn interrupted_at(&self, transcript: &std::path::Path) -> Option<u64>;
    /// Where the session runs, from its process information.
    fn host(&self, process: &ProcessInfo) -> Host;
    /// A link that opens this session inside an IDE extension, when it runs in one.
    fn ide_link(&self, session_id: &str, process: &ProcessInfo) -> Option<String>;
    /// A link that opens this session inside the tool's own desktop app, when it runs in one.
    fn app_link(&self, session_id: &str, process: &ProcessInfo) -> Option<String>;
    /// Program and arguments that reopen an ended session in a terminal.
    fn resume_command(&self, session_id: &str) -> Option<(String, Vec<String>)>;
    /// Installs and removes this tool's hooks.
    fn installer(&self) -> &dyn HookInstaller;
}

pub struct Registry {
    adapters: Vec<Box<dyn Adapter>>,
}

impl Registry {
    pub fn new() -> Self {
        Self {
            adapters: vec![Box::new(claude_code::ClaudeCode::new())],
        }
    }

    pub fn get(&self, id: &str) -> Option<&dyn Adapter> {
        self.adapters.iter().find(|a| a.id() == id).map(|a| a.as_ref())
    }

    pub fn all(&self) -> impl Iterator<Item = &dyn Adapter> {
        self.adapters.iter().map(|a| a.as_ref())
    }
}

/// Data the hook helper attaches to each payload.
pub struct HookMeta {
    pub ts_ms: u64,
    pub process: Option<ProcessInfo>,
}

/// Read the helper's metadata. `agent_names` are lowercase executable names
/// that identify the agent process among the parents (nearest match wins).
pub fn hook_meta(payload: &Value, agent_names: &[&str], now_ms: u64) -> HookMeta {
    let meta = payload.get(META_KEY);
    let ts_ms = meta
        .and_then(|m| m.get("tsMs"))
        .and_then(Value::as_u64)
        .unwrap_or(now_ms);
    let process = meta.map(|m| {
        let ancestors: Vec<ProcEntry> = m
            .get("ancestors")
            .and_then(|a| serde_json::from_value(a.clone()).ok())
            .unwrap_or_default();
        let env: BTreeMap<String, String> = m
            .get("env")
            .and_then(|e| serde_json::from_value(e.clone()).ok())
            .unwrap_or_default();
        let agent = ancestors
            .iter()
            .find(|p| agent_names.contains(&p.name.to_ascii_lowercase().as_str()))
            .cloned();
        ProcessInfo { agent, ancestors, env }
    });
    HookMeta { ts_ms, process }
}

/// "example.com" or "localhost:3000" from an address. Never what may come with
/// it (user, password, path or query); empty when it isn't clear.
pub fn url_host(url: &str) -> String {
    let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
    let authority = rest.split(['/', '\\', '?', '#']).next().unwrap_or("");
    let host = authority.rsplit('@').next().unwrap_or("");
    let (name, port) = match host.rsplit_once(':') {
        Some((name, port)) if !host.ends_with(']') => (name, port),
        _ => (host, ""),
    };
    let ipv6 = name.starts_with('[') && name.ends_with(']') && name[1..name.len() - 1].chars().all(|c| c.is_ascii_hexdigit() || c == ':' || c == '.');
    let named = !name.is_empty() && name.chars().all(|c| c.is_alphanumeric() || "-._".contains(c));
    if (ipv6 || named) && port.chars().all(|c| c.is_ascii_digit()) {
        host.to_string()
    } else {
        String::new()
    }
}

/// Non-empty string field.
pub fn str_field<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str).filter(|s| !s.trim().is_empty())
}

/// Shorten text for a bubble or tooltip, on a character boundary.
pub fn short(s: &str, max_chars: usize) -> String {
    let one_line = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if one_line.chars().count() <= max_chars {
        one_line
    } else {
        let mut out: String = one_line.chars().take(max_chars.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}

/// Last component of a Windows or Unix path.
pub fn base_name(path: &str) -> String {
    path.trim_end_matches(['/', '\\'])
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(path)
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn short_keeps_short_text_and_cuts_long_text() {
        assert_eq!(short("hola  mundo\n", 20), "hola mundo");
        assert_eq!(short("abcdefghij", 5), "abcd…");
        assert_eq!(short("ñañañaña", 4), "ñañ…");
    }

    #[test]
    fn base_name_handles_both_separators() {
        assert_eq!(base_name("C:\\Users\\me\\proj"), "proj");
        assert_eq!(base_name("/home/me/proj/"), "proj");
        assert_eq!(base_name("file.rs"), "file.rs");
    }

    #[test]
    fn only_the_host_of_an_address_is_shown() {
        for (url, host) in [
            ("https://example.com/a?b#c", "example.com"),
            ("http://localhost:3000/x", "localhost:3000"),
            ("http://[::1]:8080/", "[::1]:8080"),
            ("example.com/page", "example.com"),
            ("https://user:SECRET@example.com/x", "example.com"),
            ("https://SECRET@example.com", "example.com"),
            ("https://a@b:SECRET@example.com:8443/x", "example.com:8443"),
            ("user:SECRET@example.com", "example.com"),
            // A password with a bar in it: nothing here is safe to show.
            ("https://user:SEC/RET@example.com", ""),
            ("https://user:SEC?RET@example.com", ""),
            ("", ""),
        ] {
            assert_eq!(url_host(url), host, "{url}");
        }
    }

    #[test]
    fn hook_meta_finds_nearest_agent_process() {
        let payload = json!({
            "_clankers": {
                "tsMs": 42,
                "ancestors": [
                    {"pid": 10, "name": "bash.exe", "created": 1},
                    {"pid": 20, "name": "Claude.EXE", "created": 2},
                    {"pid": 30, "name": "claude.exe", "created": 3}
                ],
                "env": {"CLAUDE_CODE_ENTRYPOINT": "cli"}
            }
        });
        let meta = hook_meta(&payload, &["claude.exe"], 0);
        assert_eq!(meta.ts_ms, 42);
        let p = meta.process.unwrap();
        assert_eq!(p.agent.unwrap().pid, 20);
        assert_eq!(p.env.get("CLAUDE_CODE_ENTRYPOINT").unwrap(), "cli");
    }

    #[test]
    fn hook_meta_without_helper_data_uses_now() {
        let meta = hook_meta(&json!({}), &["claude.exe"], 7);
        assert_eq!(meta.ts_ms, 7);
        assert!(meta.process.is_none());
    }

    #[test]
    fn registry_finds_claude_code() {
        let r = Registry::new();
        assert!(r.get("claude-code").is_some());
        assert!(r.get("nope").is_none());
    }
}
