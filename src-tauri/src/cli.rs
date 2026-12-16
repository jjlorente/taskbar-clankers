//! Command-line integration management, also used by the installer:
//!
//! ```text
//! taskbar-clankers install   [tool]   add our hooks (all tools when omitted)
//! taskbar-clankers uninstall [tool]   remove them
//! taskbar-clankers status    [tool]
//! taskbar-clankers cleanup            the app is being uninstalled: remove the
//!                                     hooks, the autostart entry and the consent
//! ```

use crate::adapters::{Adapter, Registry};
use crate::config::{Config, Consent};
use crate::installer::InstallState;
use crate::platform::autostart;
use crate::runtime::log;

pub fn run(command: &str, tool: Option<&str>) -> i32 {
    let registry = Registry::new();
    let exe = match std::env::current_exe() {
        Ok(p) => p.to_string_lossy().into_owned(),
        Err(e) => {
            println!("error: {e}");
            return 1;
        }
    };
    let targets: Vec<&dyn Adapter> = match tool {
        Some(id) => registry.get(id).into_iter().collect(),
        None => registry.all().collect(),
    };
    if targets.is_empty() {
        println!("error: unknown tool {:?}", tool.unwrap_or_default());
        return 2;
    }
    let mut config = Config::load();
    if command == "cleanup" {
        return cleanup(&exe, &registry, config);
    }
    let mut code = 0;
    for adapter in targets {
        let installer = adapter.installer();
        let result = match command {
            "install" => installer.install(&exe).map(|_| Some(Consent::Granted)),
            "uninstall" => installer.uninstall().map(|_| Some(Consent::Declined)),
            _ => Ok(None),
        };
        match result {
            Ok(consent) => {
                if let Some(c) = consent {
                    config.consent.insert(adapter.id().to_string(), c);
                    log(&format!("cli {command} {}: ok", adapter.id()));
                }
                println!("{}: {:?} ({})", adapter.id(), installer.status(&exe), installer.config_path().display());
            }
            Err(e) => {
                log(&format!("cli {command} {}: {e}", adapter.id()));
                println!("{}: error: {e}", adapter.id());
                code = 1;
            }
        }
    }
    if matches!(command, "install" | "uninstall") {
        config.save();
    }
    code
}

/// Leave nothing behind that would call a program that is gone. The consent is
/// forgotten (not declined), so a new installation asks again.
fn cleanup(exe: &str, registry: &Registry, mut config: Config) -> i32 {
    let mut code = 0;
    for adapter in registry.all() {
        let installer = adapter.installer();
        if matches!(installer.status(exe), InstallState::Installed | InstallState::Outdated) {
            if let Err(e) = installer.uninstall() {
                log(&format!("cleanup {}: {e}", adapter.id()));
                code = 1;
                continue;
            }
        }
        config.consent.remove(adapter.id());
    }
    if autostart::enabled(exe) {
        autostart::set(exe, false);
    }
    config.save();
    log("cleanup: done");
    code
}
