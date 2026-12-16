//! Texts shown by the native side (tray menu, dialogs). The office itself is
//! translated in the frontend (`src/i18n.ts`); both use the same language codes.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Lang {
    #[default]
    En,
    Es,
}

impl Lang {
    pub const ALL: [Lang; 2] = [Lang::En, Lang::Es];

    pub fn code(self) -> &'static str {
        match self {
            Lang::En => "en",
            Lang::Es => "es",
        }
    }

    pub fn from_code(code: &str) -> Option<Lang> {
        Lang::ALL.into_iter().find(|l| l.code() == code)
    }

    /// Name of the language in that language, for the language menu.
    pub fn native_name(self) -> &'static str {
        match self {
            Lang::En => "English",
            Lang::Es => "Español",
        }
    }
}

pub enum Msg<'a> {
    Connect(&'a str),
    Disconnect(&'a str),
    Repair(&'a str),
    Unreadable(&'a str),
    ShowOffice,
    HideOffice,
    ResetPosition,
    Language,
    StartWithWindows,
    Quit,
    ConsentBody { tool: &'a str, path: &'a str },
    ConsentAccept,
    ConsentLater,
}

pub fn tr(lang: Lang, msg: Msg) -> String {
    use Lang::*;
    use Msg::*;
    match (lang, msg) {
        (En, Connect(t)) => format!("Connect to {t}"),
        (Es, Connect(t)) => format!("Conectar con {t}"),
        (En, Disconnect(t)) => format!("Disconnect from {t}"),
        (Es, Disconnect(t)) => format!("Desconectar de {t}"),
        (En, Repair(t)) => format!("Repair connection to {t}"),
        (Es, Repair(t)) => format!("Reparar conexión con {t}"),
        (En, Unreadable(t)) => format!("{t}: settings file unreadable"),
        (Es, Unreadable(t)) => format!("{t}: configuración ilegible"),
        (En, ShowOffice) => "Show office".into(),
        (Es, ShowOffice) => "Mostrar oficina".into(),
        (En, HideOffice) => "Hide office".into(),
        (Es, HideOffice) => "Ocultar oficina".into(),
        (En, ResetPosition) => "Reset office position".into(),
        (Es, ResetPosition) => "Restablecer posición de la oficina".into(),
        (En, Language) => "Language".into(),
        (Es, Language) => "Idioma".into(),
        (En, StartWithWindows) => "Start with Windows".into(),
        (Es, StartWithWindows) => "Iniciar con Windows".into(),
        (En, Quit) => "Quit".into(),
        (Es, Quit) => "Salir".into(),
        (En, ConsentBody { tool, path }) => format!(
            "Connect Taskbar Clankers to {tool}?\n\nA few hooks will be added to {path} so each session shows up in the office. Your other settings are left alone and a backup copy is kept.\n\nYou can disconnect at any time from the tray icon."
        ),
        (Es, ConsentBody { tool, path }) => format!(
            "¿Conectar Taskbar Clankers con {tool}?\n\nSe añadirán unos hooks a {path} para que cada sesión aparezca en la oficina. Tus otros ajustes no se tocan y se guarda una copia de seguridad.\n\nPuedes desconectarlo cuando quieras desde el icono de la bandeja."
        ),
        (En, ConsentAccept) => "Connect".into(),
        (Es, ConsentAccept) => "Conectar".into(),
        (En, ConsentLater) => "Not now".into(),
        (Es, ConsentLater) => "Ahora no".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_round_trip_and_english_is_default() {
        assert_eq!(Lang::default(), Lang::En);
        for l in Lang::ALL {
            assert_eq!(Lang::from_code(l.code()), Some(l));
        }
        assert_eq!(Lang::from_code("xx"), None);
        assert_eq!(serde_json::to_string(&Lang::Es).unwrap(), "\"es\"");
    }

    #[test]
    fn every_language_has_every_text() {
        for l in Lang::ALL {
            assert!(tr(l, Msg::Connect("X")).contains('X'));
            assert!(tr(l, Msg::ConsentBody { tool: "X", path: "P" }).contains('P'));
        }
    }
}
