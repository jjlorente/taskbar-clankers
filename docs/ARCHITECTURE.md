# Architecture

```
AI tool (Claude Code, later Codex...)
   │  hook (every event)
   ▼
taskbar-clankers.exe hook <source>     ← the same executable, in "helper" mode
   │  reads the JSON from stdin, adds time, parent processes and environment hints,
   │  trims heavy fields and sends it (always exits with code 0, prints nothing)
   ▼
POST http://127.0.0.1:<port>/v1/events/<source>   (with token)
   ▼
Source adapter  (src-tauri/src/adapters/)
   │  turns the tool's own event into a common AgentEvent
   ▼
Store  (src-tauri/src/store.rs)
   │  state machine per session: status, activity, narration, helpers, desk...
   ▼
"sessions" event → office window  (src/)
   │  scene.ts decides who walks in, sits, asks to go home or leaves;
   │  layout.ts places the desks; renderer.ts draws it all
   ▼
Click on a character → jump.rs → focuses its terminal / opens its session
```

## Pieces

| File | What it does |
|---|---|
| `src-tauri/src/main.rs` | Starts the app, the hook helper (`hook <source>`) or a command (`install`, `uninstall`, `status`). |
| `src-tauri/src/hook_cli.rs` | The helper the hooks run. |
| `src-tauri/src/server.rs` | Local server (127.0.0.1 only, with token, rejects requests from browsers). |
| `src-tauri/src/model.rs` | Common event and session model, the same for every tool. |
| `src-tauri/src/adapters/` | One adapter per tool. |
| `src-tauri/src/installer/` | Adds and removes our hooks in each tool's settings, leaving everything else alone. |
| `src-tauri/src/store.rs` | State of each session. |
| `src-tauri/src/jump.rs` | What happens on click. |
| `src-tauri/src/overlay.rs` | Places and sizes the office window (default: bottom left above the taskbar; the person can drag it anywhere) and lets clicks through except on characters and buttons. |
| `src-tauri/src/platform/` | Windows code (processes, windows, monitors). |
| `src-tauri/src/tray.rs` | Tray icon menu. |
| `src-tauri/src/locale.rs` | Texts of the tray menu and dialogs, per language. |
| `src-tauri/src/config.rs` | Preferences: consent per tool, hidden, language, position. |
| `src/scene.ts` | Who is in the office and what they do on screen (entering, seated, leaving, asking to go home), and what is clickable. |
| `src/layout.ts` | Where desks, door and handle go. |
| `src/ambient.ts`, `src/season.ts` | Office life: chats, treats, visits, seasons and time of day. |
| `src/renderer.ts`, `src/art/` | Draws everything, pixel by pixel. |
| `src/i18n.ts`, `src/i18n-life.ts` | Texts of the office, per language. |

## Character states

| Status | When |
|---|---|
| `ready` | Session open, no messages yet. |
| `thinking` | Between tools, the model is thinking. |
| `working` | Using a tool (edit, terminal, search, web, read...). |
| `needsPermission` | Asks permission for something. |
| `needsAnswer` | Asks you something, or finished with a question. |
| `done` | Finished its turn: says so, gets sleepy and asks to go home (sleeps deeper after a while). |
| `failed` | API, billing or login error. |
| `compacting` | Tidying up its memory (compaction). |
| `ended` | The session closed: stands up, says goodbye and walks out through the door. |

Also: helpers (subagents) around the lead, a short stumble when a tool fails, and a session is marked
as closed on its own when its process no longer exists. Interruptions (Esc, or "No" in a permission
dialog) don't always fire a hook, so while a session is busy or waiting, the end of its transcript is
checked for them when the file changes.

### What the bubble says

While working, the bubble shows the current step of the session's task list ("2/4 Running the tests").
Without a list, it shows the latest sentence the agent wrote in the current turn, read from the end of
the session transcript when a tool starts; without one, the tool and its target ("Editing code: main.ts").

### Going home

When a session finishes, its character says "I've finished my work!", then asks "Can I go home now?":

- **Yes**: the backend marks the session as `dismissed` and the character walks out. It is not closed:
  as soon as the session does something new (a prompt, a tool, a question), the character comes back
  through the door.
- **No**: it stays, grumpy for a moment, and its session opens. It does not ask again until it finishes
  something new.

## Where each session runs and what the click does

The app looks at the agent's parent process:

- **Terminal** (PowerShell, cmd, Windows Terminal...): brings its window to the front. If the session
  has closed in the meantime, it reopens it with `claude --resume <id>`.
- **VS Code / Cursor / Windsurf** (extension): opens that session with the extension's link.
- **Claude desktop app**: opens that session in the app with `claude://code/continue?session=<id>`,
  where the id is the app's own id for the session (`local_...`), which the app passes to each session
  as `CLAUDE_CODE_HOST_SESSION_ID`. Without it, the app is just brought to the front.

## Moving the office

The office window is only as wide as the office (it grows and shrinks as characters come and go, up
to the width of its monitor). By default it sits at the bottom left of the primary monitor, right above
the taskbar. Dragging the handle at the left lets Windows move the window freely; when the button is
released, the office stays exactly where it was dropped, on the monitor under the cursor (always fully
inside its work area). The choice is saved in `config.json` (monitor name and top-left corner). If that
monitor is unplugged, it goes back to the primary monitor. "Reset office position" in the tray menu
restores the default.

## Languages

English is the default. The language is chosen from the tray menu and saved in `config.json`. Office
texts live in `src/i18n.ts` and `src/i18n-life.ts`, tray and dialog texts in `src-tauri/src/locale.rs`; to add a language, add
it to both.

## Security and privacy

- Everything is local. The server only listens on 127.0.0.1, refuses requests from web pages and
  requires a random token per start, stored in `~/.taskbar-clankers/runtime.json` (without it, it only
  answers its name and version).
- The helper only sends the app the fields it needs, shortened (the lists are at the top of
  `hook_cli.rs`), and a few known environment variables. Prompts, file contents, tool results and the
  arguments of commands are not among them: of a command without a description, only its name is sent; of a web address,
  only the site.
- The sentence in the bubble comes from the end of the session's transcript, which Claude Code already
  keeps on the computer. It is kept in memory only.
- `app.log` records starts, errors and changes of settings. Only with `CLANKERS_DEBUG=1` does it also
  record every event: file names, descriptions, searches and error texts, but never prompts or replies.
- The helper sends nothing unless the app that wrote `runtime.json` is still running, always exits 0
  and prints nothing, so it can never block or change what the AI tool does.
- Sessions are reopened by running the tool by its absolute path from `PATH`, never a program found in
  the session's folder. Only links of known apps are opened.
- Uninstalling runs `taskbar-clankers cleanup`, which removes the hooks and the autostart entry. The
  data folder and the backup of the tool's settings stay.
- Each tool's settings are only changed with permission, a backup is kept and an unreadable file is
  never overwritten.

## Development variables

| Variable | Effect |
|---|---|
| `CLANKERS_HOME` | Data folder (default `~/.taskbar-clankers`). |
| `CLANKERS_PORT` | First port to try (default 47821). |
| `CLANKERS_DEBUG=1` | Logs every event in `app.log` and enables `POST /v1/debug/jump/<key>`. |
| `CLANKERS_NO_SETUP=1` | Does not ask to connect tools at startup. |
| `CLANKERS_CLAUDE_SETTINGS` | Uses another Claude Code settings file (tests). |
