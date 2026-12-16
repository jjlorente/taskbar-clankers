// Builds the installer without leaving paths of this computer inside the program,
// then checks that none are left and puts the installer and its checksum in
// release/. Run it with `npm run release`.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const home = homedir();
const cargoHome = process.env.CARGO_HOME ?? join(home, ".cargo");
// The last match wins, so the most specific folders go last.
const remap = [[home, "/home"], [cargoHome, "/cargo"], [root, "/src"]];
const flags = remap.map(([from, to]) => `--remap-path-prefix=${from}=${to}`);

const build = spawnSync("npx tauri build", {
  cwd: root,
  shell: true,
  stdio: "inherit",
  env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join("\x1f") },
});
if (build.status !== 0) process.exit(build.status ?? 1);

const exe = join(root, "src-tauri", "target", "release", "taskbar-clankers.exe");
if (!existsSync(exe)) throw new Error(`not found: ${exe}`);
const bytes = readFileSync(exe);
const leaks = [home, home.replaceAll("\\", "/")].filter((p) => bytes.includes(p) || bytes.includes(Buffer.from(p, "utf16le")));
if (leaks.length) {
  console.error("The program still contains paths of this computer. Don't publish it.");
  process.exit(1);
}
console.log("No paths of this computer inside the program.");

const { version } = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
const out = join(root, "release");
const name = `TaskbarClankers-${version}-x64-setup.exe`;
mkdirSync(out, { recursive: true });
copyFileSync(join(root, "src-tauri", "target", "release", "bundle", "nsis", `Taskbar Clankers_${version}_x64-setup.exe`), join(out, name));
const sum = createHash("sha256").update(readFileSync(join(out, name))).digest("hex");
writeFileSync(join(out, "SHA256SUMS.txt"), `${sum}  ${name}\n`);
console.log(`release/${name}\n${sum}`);
