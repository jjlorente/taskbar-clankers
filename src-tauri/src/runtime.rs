//! Files shared between the running app and the hook helper, plus small utilities.
//!
//! Everything lives in `~/.taskbar-clankers` (override with `CLANKERS_HOME`).

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// How the hook helper finds the running app.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct RuntimeInfo {
    pub port: u16,
    pub token: String,
    pub pid: u32,
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
}

pub fn data_dir() -> PathBuf {
    match std::env::var_os("CLANKERS_HOME") {
        Some(d) if !d.is_empty() => PathBuf::from(d),
        _ => home_dir().join(".taskbar-clankers"),
    }
}

fn runtime_path() -> PathBuf {
    data_dir().join("runtime.json")
}

pub fn read_runtime() -> Option<RuntimeInfo> {
    let text = std::fs::read_to_string(runtime_path()).ok()?;
    serde_json::from_str(&text).ok()
}

pub fn write_runtime(info: &RuntimeInfo) -> std::io::Result<()> {
    std::fs::create_dir_all(data_dir())?;
    atomic_write(&runtime_path(), &serde_json::to_vec_pretty(info)?)
}

/// Remove the runtime file, but only if it still belongs to this process.
pub fn remove_runtime_if_ours(pid: u32) {
    if read_runtime().map(|i| i.pid == pid).unwrap_or(false) {
        let _ = std::fs::remove_file(runtime_path());
    }
}

/// Write to a temporary file next to `path`, then rename over it, so readers
/// never see a half-written file.
pub fn atomic_write(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(format!(".{}.tmp", std::process::id()));
    let tmp = PathBuf::from(tmp);
    {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
    }
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// Random 128-bit hex token for the local API.
pub fn new_token() -> String {
    let mut bytes = [0u8; 16];
    if crate::platform::random_bytes(&mut bytes) {
        return bytes.iter().map(|b| format!("{b:02x}")).collect();
    }
    fallback_token()
}

fn fallback_token() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut out = String::with_capacity(32);
    for i in 0..2u64 {
        let mut h = RandomState::new().build_hasher();
        h.write_u64(now_ms() ^ i.rotate_left(17));
        h.write_u32(std::process::id());
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

/// Append a line to `app.log`, keeping the file small.
pub fn log(msg: &str) {
    let dir = data_dir();
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = dir.join("app.log");
    if std::fs::metadata(&path).map(|m| m.len() > 1_000_000).unwrap_or(false) {
        let _ = std::fs::rename(&path, dir.join("app.log.old"));
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{} {}", now_ms(), msg);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_long_and_different() {
        let a = new_token();
        let b = new_token();
        assert_eq!(a.len(), 32);
        assert_ne!(a, b);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn atomic_write_replaces_existing_file() {
        let dir = std::env::temp_dir().join(format!("clankers-test-{}", new_token()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("f.json");
        atomic_write(&p, b"one").unwrap();
        atomic_write(&p, b"two").unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "two");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "no temp files left");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
