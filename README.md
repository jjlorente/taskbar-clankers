<div align="center">

<img src="src-tauri/icons/128x128.png" width="96" alt="">

# Taskbar Clankers

**A tiny pixel-art office that lives on top of your Windows taskbar.**<br>
Every session of your AI coding assistant is a little character at its desk.

![Windows 10 and 11](https://img.shields.io/badge/Windows-10%20%7C%2011-4c6fbf)
![Works with Claude Code](https://img.shields.io/badge/works%20with-Claude%20Code-d08a45)
![English and Spanish](https://img.shields.io/badge/language-English%20%7C%20Espa%C3%B1ol-5c9c84)
![Nothing leaves your computer](https://img.shields.io/badge/data-stays%20on%20your%20PC-8a7fc4)

<img src="docs/media/office.gif" width="900" alt="The office above the taskbar: characters walk in and sit down, the boss visits, one asks for permission, one has a question and one finishes and asks to go home">

[Install](#install) · [What they tell you](#what-they-tell-you) · [Using the office](#using-the-office) · [Privacy](#privacy) · [Questions](#questions) · [Development](#development)

</div>

You start a task, switch to something else, and forget about it. Ten minutes later it turns out it had been
waiting for a "yes" all along.

With Taskbar Clankers you see it at a glance: who is working and on what, who needs you, and who has
finished. Click a character and you are in its session.

It is not a game to play. It is there to look nice, keep you company and keep you informed.

## A day at the office

<div align="center">
<img src="docs/media/story.gif" width="460" alt="A new character comes in through the door, sits down, works, asks for permission, finishes, asks to go home and leaves when told Yes">
</div>

1. You open a session: somebody comes in through the door and walks to a free desk.
2. It gets to work, and its bubble shows the step it is on.
3. It needs your permission: hand up, red bubble.
4. It finishes, gets sleepy and asks **"Can I go home now?"**
   - **Yes**: it says goodbye and leaves. The session is not closed; if you use it again, the character comes back.
   - **No**: it stays, a bit grumpy, and its session opens so you can give it more work.

## What they tell you

<table>
<tr>
<td align="center" valign="top" width="25%"><img src="docs/media/state-working.png" height="96" alt="2/4 Fix the login form"><br><b>Working</b><br>The step it is on, or what it is doing right now</td>
<td align="center" valign="top" width="25%"><img src="docs/media/state-permission.png" height="96" alt="May I use Bash?"><br><b>Needs permission</b><br>It can't go on without your OK</td>
<td align="center" valign="top" width="25%"><img src="docs/media/state-question.png" height="96" alt="I have a question!"><br><b>Has a question</b><br>It is waiting for your answer</td>
<td align="center" valign="top" width="25%"><img src="docs/media/state-finished.png" height="96" alt="I've finished my work!"><br><b>Finished</b><br>The work is ready for you</td>
</tr>
<tr>
<td align="center" valign="top"><img src="docs/media/state-home.png" height="96" alt="Can I go home now? Yes or No"><br><b>Wants to go home</b><br>Answer Yes or No</td>
<td align="center" valign="top"><img src="docs/media/state-helpers.png" height="96" alt="Thinking, with three helpers"><br><b>Leading a team</b><br>One intern for each subagent</td>
<td align="center" valign="top"><img src="docs/media/state-tidying.png" height="96" alt="Tidying up my memory"><br><b>Tidying up</b><br>Compacting the conversation</td>
<td align="center" valign="top"><img src="docs/media/state-error.png" height="96" alt="Something went wrong"><br><b>In trouble</b><br>A login, billing or service error</td>
</tr>
</table>

## Install

You need **Windows 10 or 11 (64-bit)** and **[Claude Code](https://code.claude.com/docs)**, in the terminal,
the desktop app or VS Code. It takes about a minute and needs no administrator rights.

1. **Download** the installer (`TaskbarClankers-…-x64-setup.exe`) from the [latest release](../../releases/latest).

2. **Run it.** The installer is not signed yet, so Windows may say *"Windows protected your PC"*. Choose
   **More info**, then **Run anyway**.
   <details><summary>Check the download first (optional)</summary>

   Run this in PowerShell, in the folder of the download, and compare the result with `SHA256SUMS.txt` from
   the same release:

   ```powershell
   Get-FileHash .\TaskbarClankers-*-x64-setup.exe
   ```
   </details>

3. **Follow the installer**, in English or Spanish, and open Taskbar Clankers.

4. **Choose Connect** when it asks whether it may connect to Claude Code. It adds a few hooks to
   `~/.claude/settings.json`, keeps a backup and leaves your other settings alone.

5. **Use Claude Code as always.** Open a session and somebody walks in. 🎉
   If a session that was already open does not show up, restart that session.

To have the office there every day, right-click its tray icon (next to the clock, maybe behind the **^**
arrow) and turn on **Start with Windows**.

### Uninstall

**Windows Settings → Apps → Installed apps → Taskbar Clankers → Uninstall.** It also removes its hooks from
Claude Code. Your preferences stay in `~/.taskbar-clankers`, and the backup in
`~/.claude/settings.json.clankers-backup`; you can delete both.

## Using the office

| You want to | Do this |
|---|---|
| Go to a session | Click its character |
| Send someone home, or not | Click **Yes** or **No** in the bubble |
| Move the office | Drag the handle at its left edge, anywhere and on any monitor |
| Put it back above the taskbar | Tray icon → **Reset office position** |
| Hide it for a while | Tray icon → **Hide office** |
| Change the language | Tray icon → **Language** |
| Connect or disconnect Claude Code | Tray icon → **Connect to / Disconnect from Claude Code** |

Everything around the characters lets your clicks through, and the office hides by itself while you use an app in
full screen, so it never gets in the way.

What a click opens depends on where the session runs:

- **Terminal**: brings its window to the front.
- **Claude desktop app**: opens that session in the app.
- **VS Code, Cursor or Windsurf**: opens that session in the extension.

## Office life

When nobody needs you, they have their own things going on. They chat, drink coffee, yawn (it is contagious),
get pizza, celebrate birthdays and get visits from the office cat. And sometimes the boss drops by.

<div align="center">
<img src="docs/media/life.gif" width="520" alt="The office cat visits a desk, and then a colleague brings a birthday cake">
</div>

The office also follows your calendar and your clock, with decorations for each season and lamps at night:

<div align="center">
<img src="docs/media/seasons.png" width="900" alt="The office in spring, summer, autumn, Halloween, Christmas and Valentine's Day">
</div>

## Privacy

- **Everything stays on your computer.** No account, no analytics, no cloud.
- **Your prompts, files and code are never saved.** The bubble shows one short sentence of what your assistant
  says it is doing, read from the session on your computer and held only in memory.
- **It only listens to your own computer** (127.0.0.1), with a new secret key each time it starts.
- **It can't change what your assistant does.** If the office is closed, the hooks do nothing.

The details are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#security-and-privacy).

## Questions

<details><summary><b>The office is empty</b></summary><br>

Characters only show up when there is a session. Check that the tray menu says **Disconnect from Claude Code**,
which means it is connected. If it says **Connect** or **Repair connection**, choose it. Then open a new session.
</details>

<details><summary><b>I can't see the tray icon</b></summary><br>

Windows hides new icons behind the **^** arrow next to the clock. Drag it out to keep it in sight.
</details>

<details><summary><b>A character left, but my session is still open</b></summary><br>

You told it to go home. It comes back as soon as you use that session again.
</details>

<details><summary><b>The office is in a bad place, or I lost it</b></summary><br>

Tray icon → **Reset office position**.
</details>

<details><summary><b>Does it use tokens or slow my assistant down?</b></summary><br>

It uses no tokens: it only listens to the events Claude Code already sends. Each one is handled by a small local
program that answers in milliseconds.
</details>

<details><summary><b>Does it work with Codex or other tools?</b></summary><br>

Not yet. The app is ready for more tools; [docs/ADDING-A-TOOL.md](docs/ADDING-A-TOOL.md) explains how to add one.
</details>

<details><summary><b>Mac or Linux?</b></summary><br>

Only Windows for now.
</details>

## Development

You need Node 22.12+, Rust (MSVC toolchain) and WebView2, which Windows 11 already includes.

```powershell
npm install
npm run tauri dev        # the app, with hot reload
npm run dev              # only the office, in the browser, with demo sessions
npm test                 # frontend tests
cd src-tauri; cargo test # core tests
npm run release          # the installer and its checksum, in release/
```

The browser demo accepts options in the address: `?lang=es`, `?season=halloween`, `?hour=23` or `?fast=1`.

<details><summary>Command line</summary><br>

```powershell
taskbar-clankers.exe status                 # is each tool connected?
taskbar-clankers.exe install claude-code    # add the hooks
taskbar-clankers.exe uninstall claude-code  # remove them
```
</details>

Built with [Tauri](https://tauri.app), Rust and TypeScript. All the art is original and drawn by code.

- [How it works](docs/ARCHITECTURE.md)
- [Adding a tool](docs/ADDING-A-TOOL.md)
- [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE). The components it is built with keep their own licenses: see
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

---

<div align="center"><sub>An independent project, not affiliated with or endorsed by Anthropic. Claude is a trademark of Anthropic.</sub></div>
