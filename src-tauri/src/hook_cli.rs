//! `taskbar-clankers hook <source>`: the command AI tools run on every hook.
//!
//! It reads the hook payload from stdin, adds what only it can see (time,
//! parent processes, a few environment hints), trims heavy fields and posts it
//! to the running app. It never prints anything and always exits 0, so it can
//! never change or block what the AI tool does, even when the app is closed.

use crate::adapters::{url_host, META_KEY};
use crate::runtime::{now_ms, read_runtime};
use serde_json::{json, Map, Value};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

const MAX_INPUT_BYTES: u64 = 32 * 1024 * 1024;
/// The only fields that leave the helper. What the person types, file contents
/// and tool results are not among them.
const FIELDS: &[&str] = &[
    "hook_event_name", "session_id", "session_title", "transcript_path", "cwd", "new_cwd", "source", "reason", "agent_id", "agent_type", "tool_name",
    "tool_input", "is_interrupt", "error", "error_message", "message", "notification_type", "last_assistant_message", "background_tasks",
];
/// The same for what a tool is asked to do: enough to say "Reading main.ts" or
/// to know the step of the task list.
const INPUT_FIELDS: &[&str] = &[
    "file_path", "notebook_path", "pattern", "query", "url", "description", "command", "subagent_type", "skill", "items", "todos", "advance", "done",
    "start", "taskId", "status", "subject", "activeForm",
];
const STEP_FIELDS: &[&str] = &["content", "activeForm", "status"];
/// Paths are kept whole, up to this; any other text is cut much shorter.
const MAX_PATH_CHARS: usize = 2_000;
const MAX_TEXT_CHARS: usize = 200;
const MAX_STEPS: usize = 50;
/// The reply's start gives the narration and its end tells whether it asks
/// something: keep both ends, not the middle.
const HEAD_AND_TAIL_KEY: &str = "last_assistant_message";
const HEAD_CHARS: usize = 400;
const TAIL_CHARS: usize = 200;
/// Never secrets: only hints about where the agent runs. The host session id
/// is the desktop app's own id for the session (`local_...`), used to open it.
const ENV_HINTS: &[&str] = &["CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_HOST_SESSION_ID", "TERM_PROGRAM", "WT_SESSION", "TERM"];

pub fn run(source: &str) -> i32 {
    if let Err(stage) = forward(source) {
        if std::env::var("CLANKERS_DEBUG").map(|v| v == "1").unwrap_or(false) {
            crate::runtime::log(&format!("hook {source}: {stage}"));
        }
    }
    0
}

fn forward(source: &str) -> Result<(), String> {
    if source.is_empty() || source.len() > 40 || !source.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("invalid source".into());
    }
    let ts = now_ms();
    let mut raw = Vec::new();
    std::io::stdin().take(MAX_INPUT_BYTES).read_to_end(&mut raw).map_err(|e| format!("stdin: {e}"))?;
    let runtime = read_runtime().ok_or("app not running")?;
    // A crashed app leaves its runtime file behind: never send to a port it no longer owns.
    if !crate::platform::process::is_alive(runtime.pid, 0) {
        return Err("app not running (stale runtime file)".into());
    }
    let text = String::from_utf8_lossy(&raw);
    let mut payload: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| format!("json ({} bytes): {e}", raw.len()))?;
    let body = enrich(&mut payload, ts, crate::platform::process::ancestors(), env_hints()).ok_or("payload is not an object")?;
    post(runtime.port, &format!("/v1/events/{source}"), &runtime.token, &body).map_err(|e| format!("post: {e}"))?;
    Ok(())
}

fn env_hints() -> Map<String, Value> {
    ENV_HINTS
        .iter()
        .filter_map(|k| std::env::var(k).ok().filter(|v| !v.is_empty()).map(|v| (k.to_string(), Value::String(v.chars().take(200).collect()))))
        .collect()
}

/// Trim the payload and attach the helper's metadata. Returns the request body.
pub fn enrich(payload: &mut Value, ts_ms: u64, ancestors: Vec<crate::model::ProcEntry>, env: Map<String, Value>) -> Option<Vec<u8>> {
    if !payload.is_object() {
        return None;
    }
    keep_needed(payload.as_object_mut()?);
    payload.as_object_mut()?.insert(META_KEY.to_string(), json!({ "tsMs": ts_ms, "ancestors": ancestors, "env": env }));
    serde_json::to_vec(payload).ok()
}

fn head_and_tail(s: &str) -> String {
    let n = s.chars().count();
    if n <= HEAD_CHARS + TAIL_CHARS {
        return s.to_string();
    }
    let head: String = s.chars().take(HEAD_CHARS).collect();
    let tail: String = s.chars().skip(n - TAIL_CHARS).collect();
    format!("{head}\n…\n{tail}")
}

/// Leave only what the office needs, shortened.
fn keep_needed(payload: &mut Map<String, Value>) {
    payload.retain(|k, _| FIELDS.contains(&k.as_str()));
    for (key, v) in payload.iter_mut() {
        match key.as_str() {
            "tool_input" => match v {
                Value::Object(input) => keep_input(input),
                _ => *v = Value::Null,
            },
            // Only how many there are.
            "background_tasks" => {
                *v = match v {
                    Value::Array(a) => json!(a.len()),
                    Value::Object(o) => json!(o.len()),
                    Value::Number(_) => v.take(),
                    _ => Value::Null,
                }
            }
            HEAD_AND_TAIL_KEY => {
                if let Value::String(s) = v {
                    *s = head_and_tail(s);
                }
            }
            "transcript_path" | "cwd" | "new_cwd" => shorten(v, MAX_PATH_CHARS),
            _ => shorten(v, MAX_TEXT_CHARS),
        }
    }
}

fn keep_input(input: &mut Map<String, Value>) {
    input.retain(|k, _| INPUT_FIELDS.contains(&k.as_str()));
    // A description says it better, and commands may carry secrets.
    if input.get("description").and_then(Value::as_str).is_some_and(|d| !d.trim().is_empty()) {
        input.remove("command");
    }
    for (key, v) in input.iter_mut() {
        match (key.as_str(), &mut *v) {
            ("items" | "todos", Value::Array(steps)) => {
                steps.truncate(MAX_STEPS);
                for step in steps {
                    match step {
                        Value::Object(fields) => {
                            fields.retain(|k, _| STEP_FIELDS.contains(&k.as_str()));
                            fields.values_mut().for_each(|f| shorten(f, MAX_TEXT_CHARS));
                        }
                        _ => *step = Value::Null,
                    }
                }
            }
            ("done", Value::Array(numbers)) => {
                numbers.truncate(MAX_STEPS);
                numbers.retain(Value::is_number);
            }
            ("command", Value::String(c)) => *c = command_name(c),
            ("url", Value::String(u)) => *u = url_host(u),
            ("file_path" | "notebook_path", _) => shorten(v, MAX_PATH_CHARS),
            _ => shorten(v, MAX_TEXT_CHARS),
        }
    }
}

/// Cut a text; a list or an object where a simple value belongs is dropped.
fn shorten(v: &mut Value, max: usize) {
    match v {
        Value::String(s) => {
            if let Some((end, _)) = s.char_indices().nth(max) {
                s.truncate(end);
            }
        }
        Value::Array(_) | Value::Object(_) => *v = Value::Null,
        _ => {}
    }
}

/// Programs whose second word is a subcommand, so it is safe and useful to show.
const WITH_SUBCOMMAND: &[&str] = &["git", "gh", "npm", "pnpm", "yarn", "bun", "deno", "cargo", "go", "dotnet", "docker", "kubectl", "pip", "uv", "gradle", "mvn"];

/// "npm test", "git push": the program and its subcommand. Never the rest,
/// which may carry passwords or keys.
fn command_name(command: &str) -> String {
    let is_assignment = |w: &&str| w.split_once('=').is_some_and(|(name, _)| !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'));
    let first_line = command.trim().lines().next().unwrap_or("");
    if first_line.split_whitespace().next().as_ref().is_some_and(is_assignment) {
        return String::new(); // Its value may have spaces: there is no safe place to cut.
    }
    let mut words = first_line.split_whitespace();
    let Some(program) = words.next() else { return String::new() };
    let program = program.trim_matches(|c| c == '"' || c == '\'').rsplit(['/', '\\']).next().unwrap_or("");
    if program.is_empty() || !program.chars().all(|c| c.is_alphanumeric() || "-_.+".contains(c)) {
        return String::new();
    }
    let simple = |w: &&str| w.len() <= 20 && w.starts_with(|c: char| c.is_ascii_lowercase()) && w.chars().all(|c| c.is_ascii_lowercase() || c == '-' || c == ':');
    let stem = program.trim_end_matches(".exe").trim_end_matches(".cmd");
    match words.next().filter(|w| WITH_SUBCOMMAND.contains(&stem) && simple(w)) {
        Some(sub) => format!("{program} {sub}"),
        None => program.to_string(),
    }
}

/// Minimal HTTP POST to the local app. Returns the status code.
pub fn post(port: u16, path: &str, token: &str, body: &[u8]) -> std::io::Result<u16> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(300))?;
    stream.set_write_timeout(Some(Duration::from_millis(1500)))?;
    stream.set_read_timeout(Some(Duration::from_millis(800)))?;
    let head = format!(
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nX-Clankers-Token: {token}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()?;
    let mut buf = [0u8; 32];
    let n = stream.read(&mut buf)?;
    let line = String::from_utf8_lossy(&buf[..n]);
    line.split_whitespace()
        .nth(1)
        .and_then(|c| c.parse().ok())
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidData, "bad response"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::ProcEntry;

    fn sent(mut p: Value) -> Value {
        serde_json::from_slice(&enrich(&mut p, 0, vec![], Map::new()).unwrap()).unwrap()
    }

    #[test]
    fn enrich_adds_metadata() {
        let mut env = Map::new();
        env.insert("CLAUDE_CODE_ENTRYPOINT".into(), json!("cli"));
        let body = enrich(&mut json!({"hook_event_name": "Stop"}), 99, vec![ProcEntry { pid: 1, name: "claude.exe".into(), created: 2 }], env).unwrap();
        let v: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(v["_clankers"]["tsMs"], 99);
        assert_eq!(v["_clankers"]["ancestors"][0]["name"], "claude.exe");
        assert_eq!(v["_clankers"]["env"]["CLAUDE_CODE_ENTRYPOINT"], "cli");
    }

    #[test]
    fn nothing_private_leaves_the_helper() {
        const S: &str = "SECRET";
        let v = sent(json!({
            "hook_event_name": "PreToolUse", "session_id": "s", "tool_name": "Write", "cwd": "C:\\work",
            "prompt": S, "tool_response": {"x": S}, "custom_instructions": S, "tool_calls": [S], "brand_new_field": S, "message": {"nested": S},
            "background_tasks": [{"command": S}, {"command": S}],
            "tool_input": {
                "file_path": "a.rs", "content": S, "new_source": S, "old_string": S, "new_string": S, "edits": [S], "any_mcp_argument": S,
                "description": "Deploy", "command": format!("deploy --key {S}"), "query": {"nested": S}, "url": format!("https://me:{S}@example.com/{S}?key={S}"),
                "items": [{"content": "Update the dependencies", "status": "in_progress", "notes": S}, S], "done": [1, S]
            }
        }));
        assert!(!v.to_string().contains(S), "{v}");
        assert_eq!(v["tool_input"]["file_path"], "a.rs");
        assert_eq!(v["tool_input"]["description"], "Deploy");
        assert_eq!(v["tool_input"]["url"], "example.com");
        assert_eq!(v["tool_input"]["items"][0], json!({"content": "Update the dependencies", "status": "in_progress"}));
        assert_eq!(v["background_tasks"], 2);
        let long = sent(json!({"hook_event_name": "PostToolUseFailure", "error": "é".repeat(5000)}));
        assert_eq!(long["error"].as_str().unwrap().chars().count(), MAX_TEXT_CHARS);
    }

    #[test]
    fn commands_are_reduced_to_their_name() {
        for (command, name) in [
            ("npm test -- --watch", "npm test"),
            ("git push https://me:pass@host/x", "git push"),
            ("\"C:/tools/node.exe\" x.js", "node.exe"),
            ("mysql -pSECRET", "mysql"),
            ("curl https://x.y/?key=SECRET", "curl"),
            ("login hunter", "login"),
            ("TOKEN=SECRET npm run deploy", ""),
            ("PASS='two words' npm test", ""),
            ("$(echo SECRET)", ""),
            ("", ""),
        ] {
            assert_eq!(command_name(command), name, "{command}");
        }
    }

    #[test]
    fn prompts_never_leave_and_long_replies_keep_both_ends() {
        let reply = format!("Starting now.\n{}\nShall I push it?", "x".repeat(3000));
        let mut p = json!({ "hook_event_name": "Stop", "prompt": "my secret plan", "last_assistant_message": reply });
        let body = enrich(&mut p, 0, vec![], Map::new()).unwrap();
        let v: Value = serde_json::from_slice(&body).unwrap();
        assert!(v.get("prompt").is_none());
        let kept = v["last_assistant_message"].as_str().unwrap();
        assert!(kept.starts_with("Starting now."));
        assert!(kept.ends_with("Shall I push it?"));
        assert!(kept.chars().count() < 700);
    }

    #[test]
    fn enrich_rejects_non_objects() {
        assert!(enrich(&mut json!([1, 2]), 0, vec![], Map::new()).is_none());
    }

    #[test]
    fn invalid_source_names_are_refused() {
        assert_eq!(run("../evil"), 0);
        assert!(forward("../evil").is_err());
        assert!(forward("").is_err());
    }
}
