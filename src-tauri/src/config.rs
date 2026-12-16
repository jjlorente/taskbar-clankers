//! Preferences kept between runs (`~/.taskbar-clankers/config.json`).

use crate::locale::Lang;
use crate::runtime::{atomic_write, data_dir};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Consent {
    Granted,
    Declined,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    /// Per integration id: may we keep its hooks installed?
    pub consent: BTreeMap<String, Consent>,
    /// Office hidden from the tray menu.
    pub hidden: bool,
    /// Language of the office and the menus.
    pub language: Lang,
    /// Where the person dragged the office. `None`: primary monitor, above the taskbar.
    pub placement: Option<Placement>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Placement {
    /// Monitor device name (for example `\\.\DISPLAY2`).
    pub monitor: String,
    /// Top-left corner of the office, in physical pixels from the top-left of
    /// the monitor's work area. Missing: bottom left of that monitor.
    pub x: Option<i32>,
    pub y: Option<i32>,
}

impl Placement {
    pub fn corner(&self) -> Option<(i32, i32)> {
        self.x.zip(self.y)
    }
}

impl Config {
    /// Read the saved preferences. A bad or unknown value only loses that
    /// value, never the rest; an unreadable file is kept aside as
    /// `config.json.broken` before it can be overwritten.
    pub fn load() -> Self {
        let path = data_dir().join("config.json");
        let mut text = std::fs::read_to_string(&path);
        for _ in 0..3 {
            match &text {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                    // Probably locked for a moment (antivirus, sync tools).
                    std::thread::sleep(std::time::Duration::from_millis(50));
                    text = std::fs::read_to_string(&path);
                }
                _ => break,
            }
        }
        let Ok(text) = text else { return Self::default() };
        match serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')) {
            Ok(Value::Object(fields)) => Self::from_fields(&fields),
            _ => {
                let _ = std::fs::copy(&path, data_dir().join("config.json.broken"));
                Self::default()
            }
        }
    }

    fn from_fields(fields: &Map<String, Value>) -> Self {
        fn field<T: DeserializeOwned + Default>(fields: &Map<String, Value>, key: &str) -> T {
            fields.get(key).cloned().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
        }
        let consent = match fields.get("consent") {
            Some(Value::Object(m)) => m.iter().filter_map(|(k, v)| serde_json::from_value(v.clone()).ok().map(|c| (k.clone(), c))).collect(),
            _ => BTreeMap::new(),
        };
        Config { consent, hidden: field(fields, "hidden"), language: field(fields, "language"), placement: field(fields, "placement") }
    }

    pub fn save(&self) {
        let dir = data_dir();
        let _ = std::fs::create_dir_all(&dir);
        if let Ok(data) = serde_json::to_vec_pretty(self) {
            let _ = atomic_write(&dir.join("config.json"), &data);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_bad_value_does_not_lose_the_rest() {
        let text = r#"{"consent":{"claude-code":"granted","other":"maybe"},"language":"fr","hidden":true,"placement":12}"#;
        let fields: Map<String, Value> = serde_json::from_str(text).unwrap();
        let cfg = Config::from_fields(&fields);
        assert_eq!(cfg.consent.get("claude-code"), Some(&Consent::Granted));
        assert_eq!(cfg.consent.len(), 1);
        assert_eq!(cfg.language, Lang::En);
        assert!(cfg.hidden);
        assert!(cfg.placement.is_none());
    }

    #[test]
    fn an_old_placement_does_not_lose_the_rest_of_the_config() {
        let old = r#"{"consent":{"claude-code":"granted"},"language":"es","placement":{"monitor":"\\\\.\\DISPLAY2","offset":0}}"#;
        let cfg: Config = serde_json::from_str(old).unwrap();
        assert_eq!(cfg.consent.get("claude-code"), Some(&Consent::Granted));
        assert_eq!(cfg.language, Lang::Es);
        let p = cfg.placement.unwrap();
        assert_eq!(p.monitor, r"\\.\DISPLAY2");
        assert_eq!(p.corner(), None, "old placements go to the bottom left of that monitor");
    }
}
