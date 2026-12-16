//! Claude Code integration, driven by Claude Code hooks.
//!
//! Reference: https://code.claude.com/docs/en/hooks

use super::{base_name, hook_meta, short, str_field, url_host, Adapter};
use crate::installer::claude_code::ClaudeCodeInstaller;
use crate::installer::HookInstaller;
use crate::model::{AgentEvent, AttentionKind, EventKind, Host, PlanChange, PlanStep, ProcessInfo, StepStatus, ToolKind};
use crate::runtime::now_ms;
use serde_json::Value;

pub const ID: &str = "claude-code";

/// Executable names of the Claude Code process (native build, npm build).
const AGENT_NAMES: &[&str] = &["claude.exe", "node.exe", "bun.exe", "claude"];

pub struct ClaudeCode {
    installer: ClaudeCodeInstaller,
}

impl ClaudeCode {
    pub fn new() -> Self {
        Self { installer: ClaudeCodeInstaller::new() }
    }
}

impl Adapter for ClaudeCode {
    fn id(&self) -> &'static str {
        ID
    }

    fn display_name(&self) -> &'static str {
        "Claude Code"
    }

    fn normalize(&self, payload: &Value) -> Option<AgentEvent> {
        normalize(payload, now_ms())
    }

    fn host(&self, process: &ProcessInfo) -> Host {
        // The agent's own parent is the most reliable signal: environment
        // variables can leak into terminals opened from other apps.
        if let Some(agent) = &process.agent {
            let parent = process
                .ancestors
                .iter()
                .position(|a| a.pid == agent.pid)
                .and_then(|i| process.ancestors.get(i + 1));
            if let Some(host) = parent.and_then(|p| classify_parent(&p.name)) {
                return host;
            }
        }
        let entry = process
            .env
            .get("CLAUDE_CODE_ENTRYPOINT")
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if entry.contains("desktop") {
            Host::DesktopApp
        } else if entry.contains("vscode") || entry.contains("jetbrains") || entry.contains("ide") {
            Host::Ide
        } else if entry == "cli" || process.agent.is_some() {
            Host::Terminal
        } else {
            Host::Unknown
        }
    }

    fn ide_link(&self, session_id: &str, process: &ProcessInfo) -> Option<String> {
        if self.host(process) != Host::Ide || !is_safe_id(session_id) {
            return None;
        }
        let editor = process
            .ancestors
            .iter()
            .map(|p| p.name.to_ascii_lowercase())
            .find_map(|n| match n.as_str() {
                "code.exe" | "code" => Some("vscode"),
                "code - insiders.exe" => Some("vscode-insiders"),
                "cursor.exe" | "cursor" => Some("cursor"),
                "windsurf.exe" | "windsurf" => Some("windsurf"),
                _ => None,
            })?;
        Some(format!("{editor}://anthropic.claude-code/open?session={session_id}"))
    }

    /// The desktop app gives each session its own id (`local_<uuid>`) in the
    /// environment, and opens it with `claude://code/continue?session=<id>`.
    fn app_link(&self, _session_id: &str, process: &ProcessInfo) -> Option<String> {
        if self.host(process) != Host::DesktopApp {
            return None;
        }
        let id = process.env.get("CLAUDE_CODE_HOST_SESSION_ID")?;
        let rest = id.strip_prefix("local_")?;
        let valid = !rest.is_empty() && rest.len() <= 64 && rest.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
        valid.then(|| format!("claude://code/continue?session={id}"))
    }

    fn interrupted_at(&self, transcript: &std::path::Path) -> Option<u64> {
        interrupted_at(transcript)
    }

    fn resume_command(&self, session_id: &str) -> Option<(String, Vec<String>)> {
        if !is_safe_id(session_id) {
            return None;
        }
        Some(("claude".into(), vec!["--resume".into(), session_id.into()]))
    }

    fn installer(&self) -> &dyn HookInstaller {
        &self.installer
    }
}

/// What kind of program launched the agent process.
fn classify_parent(name: &str) -> Option<Host> {
    let n = name.to_ascii_lowercase();
    let n = n.trim_end_matches(".exe");
    match n {
        "powershell" | "pwsh" | "cmd" | "bash" | "zsh" | "fish" | "nu" | "sh" | "wsl" | "windowsterminal" | "openconsole" | "conhost" | "wezterm-gui" | "alacritty" | "mintty"
        | "tabby" | "hyper" | "explorer" => Some(Host::Terminal),
        "code" | "code - insiders" | "cursor" | "windsurf" | "idea64" | "pycharm64" | "webstorm64" | "rider64" | "goland64" | "clion64" => Some(Host::Ide),
        "claude" => Some(Host::DesktopApp),
        _ => None,
    }
}

/// Session ids are UUIDs; anything else is refused before reaching a command line.
pub fn is_safe_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn normalize(payload: &Value, now: u64) -> Option<AgentEvent> {
    let event_name = str_field(payload, "hook_event_name")?;
    let session_id = str_field(payload, "session_id")?.to_string();
    let meta = hook_meta(payload, AGENT_NAMES, now);

    let kind = match event_name {
        "SessionStart" => EventKind::SessionStarted {
            reason: str_field(payload, "source").unwrap_or("startup").to_string(),
        },
        "SessionEnd" => EventKind::SessionEnded {
            reason: str_field(payload, "reason").unwrap_or("other").to_string(),
        },
        "UserPromptSubmit" => EventKind::PromptSubmitted,
        "PreToolUse" => {
            let name = str_field(payload, "tool_name").unwrap_or("?").to_string();
            let input = payload.get("tool_input").cloned().unwrap_or(Value::Null);
            EventKind::ToolStarted { tool: tool_kind(&name), detail: tool_detail(&name, &input), name }
        }
        "PostToolUse" => EventKind::ToolFinished {
            name: str_field(payload, "tool_name").unwrap_or("?").to_string(),
            ok: true,
            error: None,
        },
        "PostToolUseFailure" => {
            let name = str_field(payload, "tool_name").unwrap_or("?").to_string();
            if payload.get("is_interrupt").and_then(Value::as_bool) == Some(true) {
                EventKind::Interrupted
            } else {
                EventKind::ToolFinished {
                    name,
                    ok: false,
                    error: str_field(payload, "error").map(|e| short(e, 160)),
                }
            }
        }
        "PermissionRequest" => EventKind::PermissionRequested {
            tool_name: str_field(payload, "tool_name").map(str::to_string),
        },
        "PermissionDenied" => EventKind::PermissionDenied {
            tool_name: str_field(payload, "tool_name").map(str::to_string),
        },
        "Notification" => notification(payload),
        "Stop" => EventKind::TurnFinished {
            asked_question: str_field(payload, "last_assistant_message").map(ends_with_question).unwrap_or(false),
            background_tasks: count(payload.get("background_tasks")),
        },
        "StopFailure" => EventKind::TurnFailed {
            error: str_field(payload, "error")
                .or_else(|| str_field(payload, "error_message"))
                .or_else(|| str_field(payload, "reason"))
                .map(|e| short(e, 160)),
        },
        "Interrupt" => EventKind::Interrupted,
        "SubagentStart" => EventKind::SubagentStarted {
            id: str_field(payload, "agent_id")?.to_string(),
            agent_type: str_field(payload, "agent_type").map(str::to_string),
        },
        "SubagentStop" => EventKind::SubagentFinished { id: str_field(payload, "agent_id")?.to_string() },
        "PreCompact" => EventKind::CompactStarted,
        "PostCompact" => EventKind::CompactFinished,
        "TaskCreated" => EventKind::TaskCreated,
        "TaskCompleted" => EventKind::TaskCompleted,
        "CwdChanged" => EventKind::CwdChanged,
        other => EventKind::Ignored { name: other.to_string() },
    };

    // Subagent lifecycle events carry the subagent's id, but they belong to the
    // main session; every other event with an agent_id happened inside one.
    let in_subagent = !matches!(kind, EventKind::SubagentStarted { .. } | EventKind::SubagentFinished { .. });
    let agent_id = if in_subagent { str_field(payload, "agent_id").map(str::to_string) } else { None };
    let agent_type = if in_subagent { str_field(payload, "agent_type").map(str::to_string) } else { None };

    // The transcript belongs to the main session, so only main-session tool
    // calls read their narration from it.
    let narration = match event_name {
        "PreToolUse" if agent_id.is_none() => str_field(payload, "transcript_path").filter(|p| is_local_transcript(p)).and_then(|p| latest_assistant_text(std::path::Path::new(p))),
        "Stop" => str_field(payload, "last_assistant_message").and_then(narration_from),
        _ => None,
    };

    let plan = match event_name {
        "PreToolUse" if agent_id.is_none() => {
            let input = payload.get("tool_input").cloned().unwrap_or(Value::Null);
            plan_change(str_field(payload, "tool_name").unwrap_or(""), &input)
        }
        _ => None,
    };

    Some(AgentEvent {
        source: ID.to_string(),
        session_id,
        ts_ms: meta.ts_ms,
        transcript: str_field(payload, "transcript_path").filter(|p| is_local_transcript(p)).map(Into::into),
        cwd: str_field(payload, "new_cwd")
            .filter(|_| event_name == "CwdChanged")
            .or_else(|| str_field(payload, "cwd"))
            .map(str::to_string),
        title: str_field(payload, "session_title").map(|t| short(t, 60)),
        agent_id,
        agent_type,
        process: meta.process,
        narration,
        plan,
        kind,
    })
}

fn step_status(v: Option<&Value>) -> StepStatus {
    match v.and_then(Value::as_str) {
        Some("in_progress") => StepStatus::InProgress,
        Some("completed") => StepStatus::Completed,
        _ => StepStatus::Pending,
    }
}

fn step_text(v: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|k| str_field(v, k)).map(str::trim).filter(|t| !t.is_empty()).map(|t| short(t, NARRATION_CHARS))
}

/// The task list the agent keeps, from the tool it uses to keep it:
/// `update_plan` in the desktop app, `TodoWrite` or `TaskCreate`/`TaskUpdate`
/// in the CLI.
pub fn plan_change(tool: &str, input: &Value) -> Option<PlanChange> {
    if tool == "update_plan" || tool.ends_with("__update_plan") {
        if let Some(items) = input.get("items").and_then(Value::as_array) {
            let steps = items
                .iter()
                .filter_map(|i| Some(PlanStep { text: step_text(i, &["content"])?, status: step_status(i.get("status")) }))
                .collect();
            return Some(PlanChange::Replace(steps));
        }
        if input.get("advance").and_then(Value::as_bool) == Some(true) {
            return Some(PlanChange::Advance);
        }
        let index = |v: &Value| v.as_u64().filter(|n| *n >= 1).map(|n| n as usize - 1);
        let done: Vec<usize> = input.get("done").and_then(Value::as_array).map(|d| d.iter().filter_map(index).collect()).unwrap_or_default();
        let start = input.get("start").and_then(index);
        return (!done.is_empty() || start.is_some()).then_some(PlanChange::Mark { done, start });
    }
    match tool {
        "TodoWrite" => {
            let todos = input.get("todos").and_then(Value::as_array)?;
            let steps = todos
                .iter()
                .filter_map(|t| {
                    let status = step_status(t.get("status"));
                    // "Running the tests" reads better than "Run the tests" while it happens.
                    let keys: &[&str] = if status == StepStatus::InProgress { &["activeForm", "content"] } else { &["content", "activeForm"] };
                    Some(PlanStep { text: step_text(t, keys)?, status })
                })
                .collect();
            Some(PlanChange::Replace(steps))
        }
        "TaskCreate" => Some(PlanChange::Append(PlanStep { text: step_text(input, &["subject", "activeForm", "description"])?, status: StepStatus::Pending })),
        "TaskUpdate" => {
            let id = input.get("taskId").and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))?;
            let status = input.get("status").map(|s| step_status(Some(s)))?;
            (id >= 1).then(|| PlanChange::Update { index: id as usize - 1, status })
        }
        _ => None,
    }
}

/// How much of the end of the transcript to read looking for narration.
const TRANSCRIPT_TAIL_BYTES: u64 = 256 * 1024;
pub const NARRATION_CHARS: usize = 140;

/// Only a local `.jsonl` file: never a network share (opening one would send
/// the person's Windows credentials to that machine) or a device.
fn is_local_transcript(p: &str) -> bool {
    #[cfg(windows)]
    use std::path::{Component, Prefix};
    let path = std::path::Path::new(p);
    // The path as Windows reads it, whatever mix of bars it is written with.
    #[cfg(windows)]
    if !matches!(path.components().next(), Some(Component::Prefix(x)) if matches!(x.kind(), Prefix::Disk(_))) {
        return false;
    }
    path.is_absolute() && path.extension().is_some_and(|e| e.eq_ignore_ascii_case("jsonl"))
}

/// The last part of a transcript, in whole lines.
fn transcript_tail(path: &std::path::Path) -> Option<String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let start = len.saturating_sub(TRANSCRIPT_TAIL_BYTES);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut buf = Vec::new();
    file.take(TRANSCRIPT_TAIL_BYTES).read_to_end(&mut buf).ok()?;
    let text = String::from_utf8_lossy(&buf).into_owned();
    if start == 0 {
        return Some(text);
    }
    // The first line is probably cut in the middle.
    Some(text.split_once('\n').map(|(_, rest)| rest.to_string()).unwrap_or_default())
}

const INTERRUPT_MARK: &str = "[Request interrupted by user";

/// Esc, or "No" in a permission dialog, stops the turn without a Stop hook; the
/// transcript records it as a user message. Anything said later cancels it.
pub fn interrupted_at(path: &std::path::Path) -> Option<u64> {
    let text = transcript_tail(path)?;
    for line in text.lines().rev() {
        let Ok(entry) = serde_json::from_str::<Value>(line) else { continue };
        if entry.get("isSidechain").and_then(Value::as_bool) == Some(true) {
            continue; // a helper's conversation
        }
        match entry.get("type").and_then(Value::as_str) {
            Some("assistant") => return None,
            Some("user") => {
                let content = entry.get("message")?.get("content")?;
                let mark = |v: Option<&Value>| v.and_then(Value::as_str).is_some_and(|t| t.starts_with(INTERRUPT_MARK));
                let marked = mark(Some(content)) || content.as_array().is_some_and(|b| b.iter().any(|b| mark(b.get("text"))));
                return if marked { entry.get("timestamp").and_then(Value::as_str).and_then(iso_ms) } else { None };
            }
            _ => {}
        }
    }
    None
}

/// `2026-01-02T03:04:05.678Z` as ms since epoch.
fn iso_ms(s: &str) -> Option<u64> {
    let s = s.strip_suffix('Z')?;
    let (date, time) = s.split_once('T')?;
    let mut d = date.splitn(3, '-').map(|p| p.parse::<i64>().ok());
    let (y, m, day) = (d.next()??, d.next()??, d.next()??);
    let (hms, frac) = time.split_once('.').unwrap_or((time, "0"));
    let mut t = hms.splitn(3, ':').map(|p| p.parse::<i64>().ok());
    let (h, min, sec) = (t.next()??, t.next()??, t.next()??);
    let ms: i64 = format!("{frac:0<3}").get(..3)?.parse().ok()?;
    if !(1970..=9999).contains(&y) || !(1..=12).contains(&m) || !(1..=31).contains(&day) {
        return None;
    }
    // Days since 1970, counting years from March so leap days come last.
    let (yy, mm) = if m > 2 { (y, m - 3) } else { (y - 1, m + 9) };
    let days = 365 * yy + yy / 4 - yy / 100 + yy / 400 + (153 * mm + 2) / 5 + day - 1 - 719_468;
    u64::try_from(((days * 24 + h) * 60 + min) * 60_000 + sec * 1000 + ms).ok()
}

/// A prompt the person sent (text, maybe with images), not a tool result.
fn is_prompt(content: &Value) -> bool {
    match content {
        Value::String(_) => true,
        Value::Array(blocks) => !blocks.is_empty() && !blocks.iter().any(|b| b.get("type").and_then(Value::as_str) == Some("tool_result")),
        _ => false,
    }
}

/// The latest text the assistant wrote in the current turn ("Now I'll run the
/// tests..."), read from the end of the transcript. The transcript format is
/// internal to Claude Code, so anything unexpected simply yields `None`.
pub fn latest_assistant_text(path: &std::path::Path) -> Option<String> {
    let text = transcript_tail(path)?;
    for line in text.lines().rev() {
        let Ok(entry) = serde_json::from_str::<Value>(line) else { continue };
        let content = entry.get("message").and_then(|m| m.get("content"));
        match entry.get("type").and_then(Value::as_str) {
            // A real prompt (not a tool result) starts the turn: stop there.
            Some("user") if content.is_some_and(is_prompt) => return None,
            Some("assistant") => {
                let found = content.and_then(Value::as_array).and_then(|blocks| {
                    blocks.iter().rev().find_map(|b| match b.get("type").and_then(Value::as_str) {
                        Some("text") => b.get("text").and_then(Value::as_str).and_then(narration_from),
                        Some("thinking") => b.get("thinking").and_then(Value::as_str).and_then(narration_from),
                        _ => None,
                    })
                });
                if found.is_some() {
                    return found;
                }
            }
            _ => {}
        }
    }
    None
}

/// First meaningful sentence(s) of a message, without markdown, shortened.
pub fn narration_from(message: &str) -> Option<String> {
    let mut in_code = false;
    let line = message.lines().map(str::trim).find(|l| {
        if l.starts_with("```") {
            in_code = !in_code;
            return false;
        }
        let l = l.trim_start_matches(['#', '>', '-', '*', ' ']).trim();
        !in_code && !l.is_empty() && !l.starts_with('|')
    })?;
    let line = line.trim_start_matches(['#', '>', '-', '*', ' ']).trim();
    let plain: String = line.chars().filter(|c| !matches!(c, '*' | '`')).collect();
    let plain = plain.trim();
    (!plain.is_empty()).then(|| short(plain, NARRATION_CHARS))
}

fn notification(payload: &Value) -> EventKind {
    let message = str_field(payload, "message").map(|m| short(m, 120));
    match str_field(payload, "notification_type").unwrap_or("") {
        "permission_prompt" => EventKind::NeedsAttention { kind: AttentionKind::Permission, message },
        "idle_prompt" => EventKind::Idle,
        "elicitation_dialog" | "elicitation_url_dialog" | "agent_needs_input" => {
            EventKind::NeedsAttention { kind: AttentionKind::Question, message }
        }
        "elicitation_complete" | "elicitation_response" => EventKind::AttentionResolved,
        "auth_storage_failure" => EventKind::NeedsAttention { kind: AttentionKind::Auth, message },
        other => EventKind::Ignored { name: format!("Notification:{other}") },
    }
}

fn count(v: Option<&Value>) -> u32 {
    match v {
        Some(Value::Array(a)) => a.len() as u32,
        Some(Value::Number(n)) => n.as_u64().unwrap_or(0) as u32,
        Some(Value::Object(o)) => o.len() as u32,
        _ => 0,
    }
}

fn ends_with_question(message: &str) -> bool {
    let trimmed = message.trim_end_matches(|c: char| c.is_whitespace() || matches!(c, '*' | '_' | '`' | ')' | '"' | '»'));
    trimmed.ends_with('?') || trimmed.ends_with('？')
}

pub fn tool_kind(name: &str) -> ToolKind {
    if name.starts_with("mcp__") {
        return ToolKind::Mcp;
    }
    match name {
        "Edit" | "Write" | "MultiEdit" | "NotebookEdit" => ToolKind::Edit,
        "Read" | "NotebookRead" => ToolKind::Read,
        "Grep" | "Glob" | "LS" | "ToolSearch" | "LSP" => ToolKind::Search,
        "Bash" | "PowerShell" | "BashOutput" | "KillShell" | "KillBash" | "Monitor" => ToolKind::Shell,
        "WebFetch" | "WebSearch" => ToolKind::Web,
        "Agent" | "Task" | "SendMessage" => ToolKind::Agent,
        "TodoWrite" | "TaskCreate" | "TaskUpdate" | "TaskList" | "TaskGet" => ToolKind::Todo,
        "AskUserQuestion" => ToolKind::Question,
        "ExitPlanMode" | "EnterPlanMode" => ToolKind::Plan,
        "Skill" | "SlashCommand" => ToolKind::Skill,
        _ => ToolKind::Other,
    }
}

fn tool_detail(name: &str, input: &Value) -> Option<String> {
    let s = |k: &str| str_field(input, k);
    let detail = match tool_kind(name) {
        ToolKind::Edit | ToolKind::Read => s("file_path").or_else(|| s("notebook_path")).map(base_name),
        ToolKind::Search => s("pattern").or_else(|| s("query")).map(|p| short(p, 40)),
        ToolKind::Shell => s("description").or_else(|| s("command")).map(|c| short(c, 48)),
        ToolKind::Web => s("url").map(url_host).or_else(|| s("query").map(|q| short(q, 40))),
        ToolKind::Agent => s("description").or_else(|| s("subagent_type")).map(|d| short(d, 40)),
        ToolKind::Mcp => name.strip_prefix("mcp__").and_then(|r| r.split("__").next()).map(str::to_string),
        ToolKind::Skill => s("skill").or_else(|| s("command")).map(|d| short(d, 40)),
        _ => None,
    };
    detail.filter(|d| !d.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::ProcEntry;
    use serde_json::json;

    fn ev(v: Value) -> AgentEvent {
        normalize(&v, 1000).expect("event")
    }

    #[test]
    fn requires_event_name_and_session() {
        assert!(normalize(&json!({"session_id": "s"}), 0).is_none());
        assert!(normalize(&json!({"hook_event_name": "Stop"}), 0).is_none());
    }

    #[test]
    fn session_start_and_end() {
        let e = ev(json!({"hook_event_name": "SessionStart", "session_id": "s1", "source": "resume", "cwd": "C:\\p\\web"}));
        assert_eq!(e.kind, EventKind::SessionStarted { reason: "resume".into() });
        assert_eq!(e.cwd.as_deref(), Some("C:\\p\\web"));
        assert_eq!(e.ts_ms, 1000);
        let e = ev(json!({"hook_event_name": "SessionEnd", "session_id": "s1", "reason": "clear"}));
        assert_eq!(e.kind, EventKind::SessionEnded { reason: "clear".into() });
    }

    #[test]
    fn pre_tool_use_maps_kind_and_detail() {
        let e = ev(json!({"hook_event_name": "PreToolUse", "session_id": "s", "tool_name": "Edit",
            "tool_input": {"file_path": "C:\\p\\src\\main.rs", "old_string": "a", "new_string": "b"}}));
        assert_eq!(e.kind, EventKind::ToolStarted { tool: ToolKind::Edit, name: "Edit".into(), detail: Some("main.rs".into()) });

        let e = ev(json!({"hook_event_name": "PreToolUse", "session_id": "s", "tool_name": "Bash",
            "tool_input": {"command": "npm test", "description": "Run tests"}}));
        assert_eq!(e.kind, EventKind::ToolStarted { tool: ToolKind::Shell, name: "Bash".into(), detail: Some("Run tests".into()) });

        let e = ev(json!({"hook_event_name": "PreToolUse", "session_id": "s", "tool_name": "WebFetch",
            "tool_input": {"url": "https://docs.rs/serde/latest"}}));
        assert_eq!(e.kind, EventKind::ToolStarted { tool: ToolKind::Web, name: "WebFetch".into(), detail: Some("docs.rs".into()) });

        let e = ev(json!({"hook_event_name": "PreToolUse", "session_id": "s", "tool_name": "mcp__github__create_issue", "tool_input": {}}));
        assert_eq!(e.kind, EventKind::ToolStarted { tool: ToolKind::Mcp, name: "mcp__github__create_issue".into(), detail: Some("github".into()) });

        let e = ev(json!({"hook_event_name": "PreToolUse", "session_id": "s", "tool_name": "AskUserQuestion", "tool_input": {}}));
        assert!(matches!(e.kind, EventKind::ToolStarted { tool: ToolKind::Question, .. }));
    }

    #[test]
    fn tool_kinds_cover_known_tools() {
        assert_eq!(tool_kind("Task"), ToolKind::Agent);
        assert_eq!(tool_kind("Agent"), ToolKind::Agent);
        assert_eq!(tool_kind("Grep"), ToolKind::Search);
        assert_eq!(tool_kind("PowerShell"), ToolKind::Shell);
        assert_eq!(tool_kind("TodoWrite"), ToolKind::Todo);
        assert_eq!(tool_kind("ExitPlanMode"), ToolKind::Plan);
        assert_eq!(tool_kind("SomethingNew"), ToolKind::Other);
    }

    #[test]
    fn tool_failure_and_interrupt() {
        let e = ev(json!({"hook_event_name": "PostToolUseFailure", "session_id": "s", "tool_name": "Bash", "error": "exit 1"}));
        assert_eq!(e.kind, EventKind::ToolFinished { name: "Bash".into(), ok: false, error: Some("exit 1".into()) });
        let e = ev(json!({"hook_event_name": "PostToolUseFailure", "session_id": "s", "tool_name": "Bash", "is_interrupt": true}));
        assert_eq!(e.kind, EventKind::Interrupted);
    }

    #[test]
    fn notifications() {
        let n = |t: &str| ev(json!({"hook_event_name": "Notification", "session_id": "s", "notification_type": t, "message": "Claude needs your permission"})).kind;
        assert_eq!(n("permission_prompt"), EventKind::NeedsAttention { kind: AttentionKind::Permission, message: Some("Claude needs your permission".into()) });
        assert_eq!(n("idle_prompt"), EventKind::Idle);
        assert!(matches!(n("elicitation_dialog"), EventKind::NeedsAttention { kind: AttentionKind::Question, .. }));
        assert!(matches!(n("agent_needs_input"), EventKind::NeedsAttention { kind: AttentionKind::Question, .. }));
        assert_eq!(n("elicitation_complete"), EventKind::AttentionResolved);
        assert!(matches!(n("auth_success"), EventKind::Ignored { .. }));
        assert!(matches!(n("brand_new_type"), EventKind::Ignored { .. }));
    }

    #[test]
    fn stop_detects_questions_and_background_tasks() {
        let e = ev(json!({"hook_event_name": "Stop", "session_id": "s", "last_assistant_message": "¿Sigo?\n"}));
        assert_eq!(e.kind, EventKind::TurnFinished { asked_question: true, background_tasks: 0 });
        let e = ev(json!({"hook_event_name": "Stop", "session_id": "s", "last_assistant_message": "**Want me to commit?**"}));
        assert_eq!(e.kind, EventKind::TurnFinished { asked_question: true, background_tasks: 0 });
        let e = ev(json!({"hook_event_name": "Stop", "session_id": "s", "last_assistant_message": "Done.", "background_tasks": [{}, {}]}));
        assert_eq!(e.kind, EventKind::TurnFinished { asked_question: false, background_tasks: 2 });
    }

    #[test]
    fn subagent_events() {
        let e = ev(json!({"hook_event_name": "SubagentStart", "session_id": "s", "agent_id": "a1", "agent_type": "Explore"}));
        assert_eq!(e.kind, EventKind::SubagentStarted { id: "a1".into(), agent_type: Some("Explore".into()) });
        assert_eq!(e.agent_id, None);
        let e = ev(json!({"hook_event_name": "PreToolUse", "session_id": "s", "agent_id": "a1", "agent_type": "Explore", "tool_name": "Grep", "tool_input": {"pattern": "fn main"}}));
        assert_eq!(e.agent_id.as_deref(), Some("a1"));
        assert!(normalize(&json!({"hook_event_name": "SubagentStop", "session_id": "s"}), 0).is_none());
    }

    #[test]
    fn cwd_changed_prefers_new_cwd() {
        let e = ev(json!({"hook_event_name": "CwdChanged", "session_id": "s", "cwd": "C:\\old", "new_cwd": "C:\\new"}));
        assert_eq!(e.cwd.as_deref(), Some("C:\\new"));
    }

    #[test]
    fn unknown_events_are_ignored_not_dropped() {
        let e = ev(json!({"hook_event_name": "FutureEvent", "session_id": "s"}));
        assert_eq!(e.kind, EventKind::Ignored { name: "FutureEvent".into() });
    }

    #[test]
    fn host_and_links() {
        let a = ClaudeCode::new();
        let mut p = ProcessInfo::default();
        p.env.insert("CLAUDE_CODE_ENTRYPOINT".into(), "claude-desktop".into());
        assert_eq!(a.host(&p), Host::DesktopApp);
        assert_eq!(a.ide_link("abc", &p), None);

        p.env.insert("CLAUDE_CODE_ENTRYPOINT".into(), "claude-vscode".into());
        p.ancestors.push(ProcEntry { pid: 1, name: "Code.exe".into(), created: 0 });
        assert_eq!(a.host(&p), Host::Ide);
        assert_eq!(a.ide_link("abc-123", &p).as_deref(), Some("vscode://anthropic.claude-code/open?session=abc-123"));
        assert_eq!(a.ide_link("bad&id", &p), None);

        p.env.insert("CLAUDE_CODE_ENTRYPOINT".into(), "cli".into());
        assert_eq!(a.host(&p), Host::Terminal);
    }

    #[test]
    fn host_comes_from_the_agent_parent_first() {
        let a = ClaudeCode::new();
        let entry = |pid, name: &str| ProcEntry { pid, name: name.into(), created: 0 };
        let mut p = ProcessInfo::default();
        // Leaked desktop entrypoint, but the agent runs inside Windows Terminal.
        p.env.insert("CLAUDE_CODE_ENTRYPOINT".into(), "claude-desktop".into());
        p.ancestors = vec![entry(1, "cmd.exe"), entry(2, "node.exe"), entry(3, "powershell.exe"), entry(4, "WindowsTerminal.exe")];
        p.agent = Some(entry(2, "node.exe"));
        assert_eq!(a.host(&p), Host::Terminal);
        // Desktop app: the CLI's parent is the desktop app (also named claude.exe).
        p.ancestors = vec![entry(1, "cmd.exe"), entry(2, "claude.exe"), entry(3, "Claude.exe")];
        p.agent = Some(entry(2, "claude.exe"));
        assert_eq!(a.host(&p), Host::DesktopApp);
        // VS Code extension.
        p.env.insert("CLAUDE_CODE_ENTRYPOINT".into(), "claude-vscode".into());
        p.ancestors = vec![entry(2, "claude.exe"), entry(3, "Code.exe")];
        assert_eq!(a.host(&p), Host::Ide);
        assert!(a.ide_link("abc", &p).unwrap().starts_with("vscode://"));
        // Unknown parent: fall back to the entrypoint.
        p.ancestors = vec![entry(2, "claude.exe"), entry(3, "mystery.exe")];
        assert_eq!(a.host(&p), Host::Ide);
    }

    #[test]
    fn task_lists_from_the_desktop_app() {
        let input = json!({"intro": "x", "items": [
            {"content": "Answer the question", "status": "completed"},
            {"content": "Update the dependencies", "status": "in_progress"},
            {"content": "", "status": "pending"},
            {"content": "Report", "status": "pending"}]});
        let Some(PlanChange::Replace(steps)) = plan_change("mcp__ccd_turn__update_plan", &input) else { panic!() };
        assert_eq!(steps.len(), 3, "empty steps are skipped");
        assert_eq!(steps[1], PlanStep { text: "Update the dependencies".into(), status: StepStatus::InProgress });
        assert_eq!(plan_change("mcp__ccd_turn__update_plan", &json!({"advance": true})), Some(PlanChange::Advance));
        assert_eq!(plan_change("mcp__ccd_turn__update_plan", &json!({"done": [2], "start": 4})), Some(PlanChange::Mark { done: vec![1], start: Some(3) }));
        assert_eq!(plan_change("mcp__ccd_turn__update_plan", &json!({})), None);
        assert_eq!(plan_change("mcp__other__thing", &input), None);
    }

    #[test]
    fn task_lists_from_the_cli() {
        let input = json!({"todos": [
            {"content": "Run the tests", "activeForm": "Running the tests", "status": "in_progress"},
            {"content": "Fix lint", "activeForm": "Fixing lint", "status": "pending"}]});
        let Some(PlanChange::Replace(steps)) = plan_change("TodoWrite", &input) else { panic!() };
        assert_eq!(steps[0].text, "Running the tests");
        assert_eq!(steps[1].text, "Fix lint");
        assert_eq!(
            plan_change("TaskCreate", &json!({"subject": "Write docs", "description": "long"})),
            Some(PlanChange::Append(PlanStep { text: "Write docs".into(), status: StepStatus::Pending }))
        );
        assert_eq!(plan_change("TaskUpdate", &json!({"taskId": "2", "status": "in_progress"})), Some(PlanChange::Update { index: 1, status: StepStatus::InProgress }));
        assert_eq!(plan_change("TaskUpdate", &json!({"taskId": "0", "status": "completed"})), None);
    }

    #[test]
    fn plan_only_from_the_main_session() {
        let e = ev(json!({"hook_event_name": "PreToolUse", "session_id": "s", "tool_name": "TodoWrite",
            "tool_input": {"todos": [{"content": "a", "status": "pending"}]}}));
        assert!(e.plan.is_some());
        let e = ev(json!({"hook_event_name": "PreToolUse", "session_id": "s", "agent_id": "x", "tool_name": "TodoWrite",
            "tool_input": {"todos": [{"content": "a", "status": "pending"}]}}));
        assert!(e.plan.is_none());
    }

    #[test]
    fn desktop_sessions_open_by_their_app_id() {
        let a = ClaudeCode::new();
        let entry = |pid, name: &str| ProcEntry { pid, name: name.into(), created: 0 };
        let mut p = ProcessInfo { ancestors: vec![entry(1, "cmd.exe"), entry(2, "claude.exe"), entry(3, "Claude.exe")], agent: Some(entry(2, "claude.exe")), ..Default::default() };
        p.env.insert("CLAUDE_CODE_ENTRYPOINT".into(), "claude-desktop".into());
        assert_eq!(a.app_link("cli-id", &p), None, "no host session id");
        p.env.insert("CLAUDE_CODE_HOST_SESSION_ID".into(), "local_00000000-0000-4000-8000-000000000001".into());
        assert_eq!(a.app_link("cli-id", &p).as_deref(), Some("claude://code/continue?session=local_00000000-0000-4000-8000-000000000001"));
        for bad in ["local_", "local_a&b=c", "other_123", "local_x y"] {
            p.env.insert("CLAUDE_CODE_HOST_SESSION_ID".into(), bad.into());
            assert_eq!(a.app_link("cli-id", &p), None, "{bad}");
        }
        // Terminal sessions never get an app link.
        p.env.insert("CLAUDE_CODE_HOST_SESSION_ID".into(), "local_abc".into());
        p.ancestors = vec![entry(1, "cmd.exe"), entry(2, "node.exe"), entry(3, "powershell.exe")];
        p.agent = Some(entry(2, "node.exe"));
        assert_eq!(a.app_link("cli-id", &p), None);
    }

    fn transcript(lines: &[Value]) -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!("clankers-transcript-{}.jsonl", crate::runtime::new_token()));
        let body: Vec<String> = lines.iter().map(|l| l.to_string()).collect();
        std::fs::write(&p, body.join("\n") + "\n").unwrap();
        p
    }

    fn assistant(blocks: Value) -> Value {
        json!({"type": "assistant", "message": {"role": "assistant", "content": blocks}})
    }

    #[test]
    fn narration_is_the_latest_text_of_the_current_turn() {
        let p = transcript(&[
            json!({"type": "user", "message": {"role": "user", "content": "first prompt"}}),
            assistant(json!([{"type": "text", "text": "Old turn text."}])),
            json!({"type": "user", "message": {"role": "user", "content": "second prompt"}}),
            assistant(json!([{"type": "thinking", "thinking": ""}])),
            assistant(json!([{"type": "text", "text": "## Plan\n\nNow I'll run the **tests** with `npm test`.\nMore lines."}])),
            assistant(json!([{"type": "tool_use", "name": "Bash"}])),
            json!({"type": "user", "message": {"role": "user", "content": [{"type": "tool_result"}]}}),
            json!({"type": "system"}),
            json!("garbage line"),
        ]);
        assert_eq!(latest_assistant_text(&p).as_deref(), Some("Plan"));
        std::fs::remove_file(&p).unwrap();

        let p = transcript(&[
            json!({"type": "user", "message": {"role": "user", "content": "go"}}),
            assistant(json!([{"type": "text", "text": "Now I'll run the **tests** with `npm test`."}])),
            assistant(json!([{"type": "tool_use", "name": "Bash"}])),
        ]);
        assert_eq!(latest_assistant_text(&p).as_deref(), Some("Now I'll run the tests with npm test."));
        std::fs::remove_file(&p).unwrap();
    }

    #[test]
    fn no_narration_when_the_turn_has_no_text_yet() {
        let p = transcript(&[
            assistant(json!([{"type": "text", "text": "Previous turn."}])),
            json!({"type": "user", "message": {"role": "user", "content": "new prompt"}}),
            assistant(json!([{"type": "tool_use", "name": "Read"}])),
        ]);
        assert_eq!(latest_assistant_text(&p), None);
        std::fs::remove_file(&p).unwrap();
        assert_eq!(latest_assistant_text(std::path::Path::new("C:\\does\\not\\exist.jsonl")), None);
    }

    #[test]
    fn narration_cleanup() {
        assert_eq!(narration_from("\n\n- **Done:** all tests pass").as_deref(), Some("Done: all tests pass"));
        assert_eq!(narration_from("```\ncode\n```\nAfter code").as_deref(), Some("After code"));
        assert_eq!(narration_from("   \n  "), None);
        assert_eq!(narration_from(&"x".repeat(500)).unwrap().chars().count(), NARRATION_CHARS);
    }

    #[test]
    fn stop_carries_the_final_message_as_narration() {
        let e = ev(json!({"hook_event_name": "Stop", "session_id": "s", "last_assistant_message": "All set.\nDetails..."}));
        assert_eq!(e.narration.as_deref(), Some("All set."));
    }

    #[test]
    fn interruptions_are_read_from_the_transcript() {
        assert_eq!(iso_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(iso_ms("2024-02-29T12:00:00.5Z"), Some(1_709_208_000_500));
        assert_eq!(iso_ms("2026-01-02T03:04:05.678Z"), Some(1_767_323_045_678));
        assert_eq!(iso_ms("garbage"), None);

        let path = std::env::temp_dir().join(format!("clankers-interrupt-{}.jsonl", std::process::id()));
        let mark = r#"{"type":"user","isSidechain":false,"timestamp":"2026-01-02T03:04:05.678Z","message":{"content":[{"type":"text","text":"[Request interrupted by user for tool use]"}]}}"#;
        let said = r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Working on it."}]}}"#;
        let noise = r#"{"type":"last-prompt"}"#;
        let check = |lines: &[&str]| {
            std::fs::write(&path, lines.join("\n")).unwrap();
            interrupted_at(&path)
        };
        assert_eq!(check(&[said, mark, noise]), Some(1_767_323_045_678));
        assert_eq!(check(&[mark, said]), None, "it went on afterwards");
        assert_eq!(check(&[said]), None);
        assert_eq!(check(&[&mark.replace("\"isSidechain\":false", "\"isSidechain\":true"), noise]), None);
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn prompts_with_images_start_a_turn() {
        assert!(is_prompt(&json!("hi")));
        assert!(is_prompt(&json!([{"type": "text", "text": "look"}, {"type": "image"}])));
        assert!(!is_prompt(&json!([{"type": "tool_result", "content": "ok"}])));
        assert!(!is_prompt(&json!([])));
    }

    #[test]
    fn transcripts_are_read_only_from_local_files() {
        #[cfg(windows)]
        for share in [r"\\host\share\x.jsonl", "//host/share/x.jsonl", r"\/host/share/x.jsonl", r"/\host\share\x.jsonl", r"\\?\UNC\host\share\x.jsonl", r"\\.\pipe\x.jsonl", r"\\?\C:\x.jsonl", r"\x.jsonl", "C:x.jsonl"] {
            assert!(!is_local_transcript(share), "{share}");
        }
        assert!(is_local_transcript("C:\\Users\\a\\.claude\\projects\\p\\s.jsonl"));
        assert!(!is_local_transcript("\\\\evil-host\\share\\s.jsonl"));
        assert!(!is_local_transcript("//evil-host/share/s.jsonl"));
        assert!(!is_local_transcript("\\\\?\\C:\\s.jsonl"));
        assert!(!is_local_transcript("relative\\s.jsonl"));
        assert!(!is_local_transcript("C:\\Windows\\win.ini"));
    }

    #[test]
    fn resume_command_rejects_unsafe_ids() {
        let a = ClaudeCode::new();
        assert_eq!(a.resume_command("1b2c-3d").unwrap().1, vec!["--resume".to_string(), "1b2c-3d".to_string()]);
        assert!(a.resume_command("x\" & calc").is_none());
        assert!(a.resume_command("").is_none());
    }
}
