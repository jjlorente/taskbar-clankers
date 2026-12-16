# Adding another tool (Codex, etc.)

The rest of the app does not change: all it takes is an adapter and an installer.

1. **Adapter**: create `src-tauri/src/adapters/<tool>.rs` and implement the `Adapter` trait
   (`src-tauri/src/adapters/mod.rs`):
   - `id()`: stable identifier, for example `codex`. It goes in the URL and in the hook command.
   - `normalize()`: turns each of the tool's events into an `AgentEvent` (see `model.rs`). Events that
     change nothing are returned as `EventKind::Ignored`, not dropped. Fill `narration` when the tool
     exposes what the agent says it is doing.
   - `host()`, `ide_link()`, `app_link()`, `resume_command()`: where a session runs, how to open it and how
     to reopen it.
   - `interrupted_at()`: when the person interrupted the session, for tools that don't send an event for it.
   - The helper (`hook_cli.rs`) only forwards the fields in its lists: add the ones the new tool needs.
   - Use `hook_meta()` to read what the helper adds (time, processes, environment), giving the agent's
     executable names.
2. **Installer**: create `src-tauri/src/installer/<tool>.rs` and implement `HookInstaller`.
   Follow the rules in `installer/mod.rs`: only touch entries with `--clankers-hook`, never overwrite
   unreadable files, keep a backup and write atomically. The command to register comes from
   `hook_command(exe, "<id>")`.
3. **Register** the adapter in `Registry::new()`.
4. **Tests**: follow the style of the tests in `adapters/claude_code.rs` and `installer/claude_code.rs`,
   with payloads like the ones the tool sends.

The tray menu and the first-run prompt go through every registered adapter, so the new tool shows up
on its own.
