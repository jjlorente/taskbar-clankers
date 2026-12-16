// Every visible text of the office, per language. English is the default.
// To add a language: copy `en`, translate it, add it to `LANGUAGES`, and add
// the same code to `Lang` in src-tauri/src/locale.rs (tray menu and dialogs).

import type { JumpOutcome, SessionView, Status, ToolKind } from "./types";
import { lifeEn, lifeEs, type Life } from "./i18n-life";

export type { Life };

export interface Strings {
  status: Record<Status, string>;
  tool: Record<ToolKind, string>;
  say: {
    hello: string;
    bye: string;
    thinking: string;
    question: string;
    permission: string;
    permissionFor: (tool: string) => string;
    failed: string;
    compacting: string;
    finished: string;
    canIGoHome: string;
    /** The same, for narrow desks where the long one doesn't fit. */
    canIGoHomeShort: string;
    grumpy: string;
    /** What the boss says on his visits. */
    backToWork: string;
    /** What the clankers answer the boss. */
    yesBoss: string[];
  };
  yes: string;
  no: string;
  helpers: (n: number) => string;
  finishedWith: (summary: string) => string;
  clickHint: string;
  moveHint: string;
  jump: (outcome: JumpOutcome, s: SessionView) => string | null;
  /** What the clankers say to pass the time. */
  life: Life;
}

const en: Strings = {
  status: {
    ready: "Ready to start",
    thinking: "Thinking…",
    working: "Working",
    needsPermission: "Needs your permission",
    needsAnswer: "Has a question for you",
    done: "Finished",
    failed: "Something went wrong",
    compacting: "Tidying up its memory",
    ended: "Gone home",
  },
  tool: {
    edit: "Editing code",
    read: "Reading",
    search: "Searching",
    shell: "Using the terminal",
    web: "Browsing the web",
    agent: "Handing out work",
    plan: "Planning",
    todo: "Organizing tasks",
    question: "Asking you",
    mcp: "Using a tool",
    skill: "Using a skill",
    other: "Working",
  },
  say: {
    hello: "Hi!",
    bye: "See you!",
    thinking: "Thinking",
    question: "I have a question!",
    permission: "I need your permission!",
    permissionFor: (tool) => `May I use ${tool}?`,
    failed: "Something went wrong…",
    compacting: "Tidying up my memory…",
    finished: "I've finished my work!",
    canIGoHome: "Can I go home now?",
    canIGoHomeShort: "Go home?",
    grumpy: "Hmph!",
    backToWork: "Back to work!",
    yesBoss: ["Yes!", "Yes, boss!", "On it!"],
  },
  yes: "Yes",
  no: "No",
  helpers: (n) => `${n} helper${n === 1 ? "" : "s"} working`,
  finishedWith: (summary) => `Finished: ${summary}`,
  clickHint: "Click: open the session",
  moveHint: "Drag to move the office",
  jump: (outcome, s) => {
    switch (outcome) {
      case "focused":
      case "openedInApp":
        return null;
      case "openedInIde":
        return "Opened in the editor";
      case "appInFront":
        return `Open “${s.title ?? s.name}” in the app`;
      case "resumed":
        return "Reopening the session…";
      case "notFound":
        return "Can't find its window";
    }
  },
  life: lifeEn,
};

const es: Strings = {
  status: {
    ready: "Lista para empezar",
    thinking: "Pensando…",
    working: "Trabajando",
    needsPermission: "Necesita tu permiso",
    needsAnswer: "Te ha hecho una pregunta",
    done: "Ha terminado",
    failed: "Algo ha fallado",
    compacting: "Ordenando su memoria",
    ended: "Se ha ido a casa",
  },
  tool: {
    edit: "Editando código",
    read: "Leyendo",
    search: "Buscando",
    shell: "Usando la terminal",
    web: "Mirando la web",
    agent: "Repartiendo trabajo",
    plan: "Planificando",
    todo: "Organizando tareas",
    question: "Preguntándote",
    mcp: "Usando una herramienta",
    skill: "Usando una habilidad",
    other: "Trabajando",
  },
  say: {
    hello: "¡Hola!",
    bye: "¡Hasta luego!",
    thinking: "Pensando",
    question: "¡Tengo una pregunta!",
    permission: "¡Necesito tu permiso!",
    permissionFor: (tool) => `¿Puedo usar ${tool}?`,
    failed: "Algo ha fallado…",
    compacting: "Ordenando mi memoria…",
    finished: "¡He terminado mi trabajo!",
    canIGoHome: "¿Me puedo ir ya?",
    canIGoHomeShort: "¿Me voy?",
    grumpy: "¡Jo!",
    backToWork: "¡A trabajar!",
    yesBoss: ["¡Sí!", "¡Sí, jefe!", "¡Voy!"],
  },
  yes: "Sí",
  no: "No",
  helpers: (n) => `${n} ayudante${n === 1 ? "" : "s"} trabajando`,
  finishedWith: (summary) => `Terminado: ${summary}`,
  clickHint: "Clic: abrir la sesión",
  moveHint: "Arrastra para mover la oficina",
  jump: (outcome, s) => {
    switch (outcome) {
      case "focused":
      case "openedInApp":
        return null;
      case "openedInIde":
        return "Abierta en el editor";
      case "appInFront":
        return `Abre «${s.title ?? s.name}» en la app`;
      case "resumed":
        return "Reabriendo la sesión…";
      case "notFound":
        return "No encuentro su ventana";
    }
  },
  life: lifeEs,
};

export const LANGUAGES: Record<string, Strings> = { en, es };

let current: Strings = en;

/** Unknown codes fall back to English. */
export function setLanguage(code: string) {
  current = LANGUAGES[code] ?? en;
}

export function t(): Strings {
  return current;
}

/** Short glyph shown above the interns. */
export const toolGlyph: Record<ToolKind, string> = {
  edit: "</>",
  read: "≡",
  search: "⌕",
  shell: ">_",
  web: "www",
  agent: "»»",
  plan: "▤",
  todo: "✓",
  question: "?",
  mcp: "⚙",
  skill: "★",
  other: "…",
};
