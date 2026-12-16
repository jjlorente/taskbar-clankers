//! Local HTTP endpoint that receives hook events (127.0.0.1 only).
//!
//! - `POST /v1/events/<source>`: one hook payload (needs the token).
//! - `GET /v1/sessions`: current sessions as JSON (needs the token).
//! - `GET /v1/health`: identifies the app, no data.
//!
//! Requests from web pages are refused (they carry an `Origin` header and
//! cannot send the custom token header without a preflight we never allow).

use serde_json::Value;
use std::io::Read;
use std::sync::Arc;
use tiny_http::{Header, Method, Request, Response};

pub const DEFAULT_PORT: u16 = 47_821;
const PORT_ATTEMPTS: u16 = 20;
const MAX_BODY_BYTES: u64 = 8 * 1024 * 1024;
pub const APP_ID: &str = "taskbar-clankers";

pub type EventHandler = Arc<dyn Fn(&str, Value) + Send + Sync>;
pub type SnapshotFn = Arc<dyn Fn() -> Value + Send + Sync>;
/// Diagnostics only (`CLANKERS_DEBUG=1`): run the click action for a session.
pub type JumpFn = Arc<dyn Fn(&str) -> String + Send + Sync>;

/// Events waiting to be handled; more than this means the app is stuck.
const EVENT_QUEUE: usize = 1024;

pub struct ServerInfo {
    pub port: u16,
}

pub fn start(token: String, on_event: EventHandler, snapshot: SnapshotFn, debug_jump: Option<JumpFn>) -> Result<ServerInfo, String> {
    let base = std::env::var("CLANKERS_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(DEFAULT_PORT);
    let mut last_err = String::new();
    for port in base..base.saturating_add(PORT_ATTEMPTS) {
        match tiny_http::Server::http(("127.0.0.1", port)) {
            Ok(server) => {
                let debug_jump = debug_jump.clone();
                // Events are handled on their own thread, after the hook got its
                // answer: a slow app never slows the AI tool down.
                let (events, queue) = std::sync::mpsc::sync_channel::<(String, Value)>(EVENT_QUEUE);
                std::thread::Builder::new()
                    .name("clankers-events".into())
                    .spawn(move || {
                        for (source, payload) in queue {
                            on_event(&source, payload);
                        }
                    })
                    .map_err(|e| e.to_string())?;
                std::thread::Builder::new()
                    .name("clankers-http".into())
                    .spawn(move || {
                        for req in server.incoming_requests() {
                            handle(req, &token, &events, &snapshot, debug_jump.as_ref());
                        }
                    })
                    .map_err(|e| e.to_string())?;
                return Ok(ServerInfo { port });
            }
            Err(e) => last_err = e.to_string(),
        }
    }
    Err(format!("no free port from {base}: {last_err}"))
}

fn header<'a>(req: &'a Request, name: &'static str) -> Option<&'a str> {
    req.headers().iter().find(|h| h.field.equiv(name)).map(|h| h.value.as_str())
}

fn json_response(status: u16, body: String) -> Response<std::io::Cursor<Vec<u8>>> {
    Response::from_string(body)
        .with_status_code(status)
        .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json; charset=utf-8"[..]).expect("valid header"))
}

fn handle(mut req: Request, token: &str, events: &std::sync::mpsc::SyncSender<(String, Value)>, snapshot: &SnapshotFn, debug_jump: Option<&JumpFn>) {
    if header(&req, "Origin").is_some() {
        let _ = req.respond(Response::empty(403));
        return;
    }
    let path = req.url().split('?').next().unwrap_or("").to_string();
    let authorized = header(&req, "X-Clankers-Token").map(|t| constant_time_eq(t, token)).unwrap_or(false);

    let response = match (req.method(), path.as_str()) {
        (Method::Get, "/v1/health") => json_response(200, format!("{{\"app\":\"{APP_ID}\",\"version\":\"{}\"}}", env!("CARGO_PKG_VERSION"))),
        (_, _) if !authorized => json_response(401, "{\"error\":\"unauthorized\"}".into()),
        (Method::Get, "/v1/sessions") => json_response(200, snapshot().to_string()),
        (Method::Post, p) if p.starts_with("/v1/debug/jump/") && debug_jump.is_some() => {
            let key = p.trim_start_matches("/v1/debug/jump/").replace("%3A", ":").replace("%3a", ":");
            json_response(200, format!("{{\"outcome\":\"{}\"}}", debug_jump.map(|f| f(&key)).unwrap_or_default()))
        }
        (Method::Post, p) if p.starts_with("/v1/events/") => {
            let source = p.trim_start_matches("/v1/events/").to_string();
            match read_json(&mut req) {
                Some(v) => {
                    // Full queue: the app is stuck; dropping one update beats blocking the tool.
                    let _ = events.try_send((source, v));
                    json_response(204, String::new())
                }
                None => json_response(400, "{\"error\":\"bad json\"}".into()),
            }
        }
        _ => json_response(404, "{\"error\":\"not found\"}".into()),
    };
    let _ = req.respond(response);
}

fn read_json(req: &mut Request) -> Option<Value> {
    if req.body_length().map(|n| n as u64 > MAX_BODY_BYTES).unwrap_or(false) {
        return None;
    }
    let mut buf = Vec::new();
    req.as_reader().take(MAX_BODY_BYTES).read_to_end(&mut buf).ok()?;
    serde_json::from_slice(&buf).ok()
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Is another copy of the app already answering on this port?
pub fn is_app_running(port: u16) -> bool {
    use std::io::Write;
    use std::net::{SocketAddr, TcpStream};
    use std::time::Duration;
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut s) = TcpStream::connect_timeout(&addr, Duration::from_millis(300)) else { return false };
    let _ = s.set_read_timeout(Some(Duration::from_millis(800)));
    if s.write_all(format!("GET /v1/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n").as_bytes()).is_err() {
        return false;
    }
    let mut buf = String::new();
    let _ = s.take(4096).read_to_string(&mut buf);
    buf.contains(APP_ID)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hook_cli::post;
    use std::sync::Mutex;

    #[test]
    fn end_to_end_over_http() {
        std::env::set_var("CLANKERS_PORT", "47950");
        let got: Arc<Mutex<Vec<(String, Value)>>> = Arc::new(Mutex::new(vec![]));
        let sink = got.clone();
        let info = start(
            "tok123".into(),
            Arc::new(move |s, v| sink.lock().unwrap().push((s.to_string(), v))),
            Arc::new(|| serde_json::json!([{"key": "k"}])),
            None,
        )
        .unwrap();
        assert!(is_app_running(info.port));
        assert_eq!(post(info.port, "/v1/events/claude-code", "tok123", b"{\"a\":1}").unwrap(), 204);
        assert_eq!(post(info.port, "/v1/events/claude-code", "wrong!", b"{\"a\":1}").unwrap(), 401);
        assert_eq!(post(info.port, "/v1/events/claude-code", "tok123", b"not json").unwrap(), 400);
        let events = got.lock().unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].0, "claude-code");
        assert_eq!(events[0].1["a"], 1);
    }

    #[test]
    fn constant_time_eq_works() {
        assert!(constant_time_eq("abc", "abc"));
        assert!(!constant_time_eq("abc", "abd"));
        assert!(!constant_time_eq("abc", "abcd"));
    }
}
