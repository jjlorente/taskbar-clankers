// Writes THIRD-PARTY-NOTICES.txt: the license of every component that ends up
// in the program. Run it with `npm run notices` after changing dependencies.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const target = "x86_64-pc-windows-msvc";
const cargo = (...args) => execFileSync("cargo", args, { cwd: join(root, "src-tauri"), encoding: "utf8", maxBuffer: 1 << 28 });

// `cargo tree` knows what is really linked; `cargo metadata` knows where it is.
const used = new Set(cargo("tree", "--locked", "--target", target, "--edges", "normal", "--prefix", "none", "--format", "{p}").split("\n").map((l) => l.split(" ").slice(0, 2).join(" ")).filter(Boolean));
const packages = JSON.parse(cargo("metadata", "--locked", "--format-version", "1", "--filter-platform", target)).packages
  .filter((p) => p.name !== "taskbar-clankers" && used.has(`${p.name} v${p.version}`))
  .map((p) => ({ name: p.name, version: p.version, license: p.license ?? "see text", url: p.repository ?? `https://crates.io/crates/${p.name}`, dir: dirname(p.manifest_path) }));
const tauriApi = JSON.parse(readFileSync(join(root, "node_modules/@tauri-apps/api/package.json"), "utf8"));
packages.push({ name: tauriApi.name, version: tauriApi.version, license: tauriApi.license, url: "https://github.com/tauri-apps/tauri", dir: join(root, "node_modules/@tauri-apps/api") });
packages.sort((a, b) => (a.name < b.name ? -1 : 1));

const texts = new Map();
for (const p of packages) {
  for (const file of readdirSync(p.dir).filter((f) => /^(licen[sc]e|copying|notice|copyright)/i.test(f)).sort()) {
    const path = join(p.dir, file);
    let text;
    try {
      text = existsSync(path) ? readFileSync(path, "utf8").replaceAll("\r\n", "\n").trim() : "";
    } catch {
      continue; // a folder
    }
    if (text) texts.set(text, [...(texts.get(text) ?? []), `${p.name} ${p.version}`]);
  }
}

const line = "=".repeat(78);
const out = [
  "Taskbar Clankers is built with the components below. Each one keeps its own",
  "license. The source code of each component is at the address next to it.",
  "",
  ...packages.map((p) => `${p.name} ${p.version} | ${p.license} | ${p.url}`),
  "",
  ...[...texts].flatMap(([text, who]) => [line, who.join(", "), line, "", text, ""]),
];
writeFileSync(join(root, "THIRD-PARTY-NOTICES.txt"), out.join("\n"));
console.log(`${packages.length} components, ${texts.size} license texts`);
