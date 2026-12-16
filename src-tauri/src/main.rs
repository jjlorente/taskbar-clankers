// No console window, ever: the hook helper must not flash one either.
#![windows_subsystem = "windows"]

mod adapters;
mod app;
mod cli;
mod config;
mod hook_cli;
mod installer;
mod jump;
mod locale;
mod model;
mod overlay;
mod platform;
mod runtime;
mod server;
mod store;
mod tray;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("hook") => std::process::exit(hook_cli::run(args.get(2).map(String::as_str).unwrap_or(""))),
        Some(cmd @ ("install" | "uninstall" | "status" | "cleanup")) => std::process::exit(cli::run(cmd, args.get(2).map(String::as_str))),
        _ => app::run(),
    }
}
