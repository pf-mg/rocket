/**
 * Command packs: which terminal commands a purpose ("look at files",
 * "organize files") authorizes, and with which arguments.
 *
 * Only what is understood is allowed. A command is split by a small parser
 * that knows words, quotes and the operators that join commands; anything else
 * a shell could expand or run (substitutions, variables, blocks, here-documents)
 * is refused. Every part must belong to an active pack, with known options, and
 * every path must stay inside the authorized folders after links are followed.
 */
import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix, win32, type PlatformPath } from "node:path";

export const COMMAND_PACKS = ["consult", "organize", "convert", "scripts"] as const;
export type CommandPack = (typeof COMMAND_PACKS)[number];

export function isCommandPack(value: unknown): value is CommandPack {
  return COMMAND_PACKS.some((pack) => pack === value);
}

export function commandPackList(value: unknown): CommandPack[] {
  return Array.isArray(value) ? COMMAND_PACKS.filter((pack) => value.includes(pack)) : [];
}

/** What the command was for, to say it to the person in plain words. */
export type CommandAction =
  | "list" | "read" | "search" | "inspect"
  | "create_folder" | "copy" | "move" | "rename"
  | "convert" | "query_data" | "run_script" | "other";

export type CommandFault =
  | "pack" // it would be allowed with another pack
  | "syntax" | "unknown" | "option" | "outside" | "protected" | "exists";

export type CommandCheck =
  | { ok: true }
  | { ok: false; fault: CommandFault; packs: CommandPack[]; action: CommandAction; message: string };

export type CommandContext = {
  packs: readonly CommandPack[];
  cwd: string;
  /** Receives a path with every link already followed. */
  canRead: (path: string) => boolean;
  /** Moving, creating or replacing something at this place. */
  canWrite: (path: string) => boolean;
  /** Output redirected to a file, held to the same rules as the write tool. */
  canCreate: (path: string) => boolean;
  platform?: NodeJS.Platform;
  /** On Windows the engine may use a Unix shell, with other quoting rules. */
  unixShell?: boolean;
};

class Refusal extends Error {
  constructor(readonly fault: CommandFault, message: string) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

type Word = { text: string; glob: boolean; quoted: boolean };
type Redirect = { input: boolean; target: Word };
/** How a part is joined to the one before it. */
type Join = ";" | "&&" | "||" | "|";
type Part = { words: Word[]; redirects: Redirect[]; join: Join };

const WHOLE_LINE = "Write one plain command, or join plain commands with && || ; or |.";

function syntax(what: string): Refusal {
  return new Refusal("syntax", `${what} is not accepted. ${WHOLE_LINE}`);
}

export function parseCommandLine(line: string, windows: boolean): Part[] {
  // Control characters may hide what the terminal really reads.
  if (/[\u0000-\u0008\u000b-\u001f\u007f\u0085\u2028\u2029]/.test(line)) throw syntax("A control character");
  // PowerShell takes these for its own quotes and dashes.
  if (windows && /[\u2018-\u201b]/.test(line.replace(/"[^"]*"/g, ""))) throw syntax("A typographic quote");
  if (windows && /[\u201c-\u201e]/.test(line)) throw syntax("A typographic quote");
  if (windows && /[\u2013-\u2015]/.test(line.replace(/"[^"]*"/g, ""))) throw syntax("A typographic dash");

  const parts: Part[] = [];
  let part: Part = { words: [], redirects: [], join: ";" };
  let word: Word | null = null;
  let literalGlob = false;
  let redirect: { input: boolean } | null = null;

  const add = (text: string, quoted: boolean) => {
    word ??= { text: "", glob: false, quoted: false };
    word.text += text;
    word.quoted ||= quoted;
    if (quoted && /[*?[\]]/.test(text)) literalGlob = true;
  };
  const endWord = () => {
    if (!word) return;
    if (word.glob && literalGlob) throw syntax("A pattern mixed with quotes");
    if (redirect) {
      part.redirects.push({ input: redirect.input, target: word });
      redirect = null;
    } else part.words.push(word);
    word = null;
    literalGlob = false;
  };
  const endPart = (join: Join) => {
    endWord();
    if (redirect) throw syntax("An incomplete redirection");
    if (part.words.length === 0) throw syntax("An empty command");
    parts.push(part);
    part = { words: [], redirects: [], join };
  };

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    const next = line[index + 1];
    if (char === '"') {
      let text = "";
      for (index += 1; ; index += 1) {
        const inner = line[index];
        if (inner === undefined) throw syntax("An open quote");
        if (inner === '"') break;
        if (windows) {
          if (/[$`%!\n]/.test(inner)) throw syntax(`${JSON.stringify(inner)} inside quotes`);
          text += inner;
          continue;
        }
        if (inner === "$" || inner === "`") throw syntax("A variable or a command inside quotes");
        if (inner === "\\") {
          const escaped = line[index + 1];
          if (escaped === "\n") throw syntax("A continued line");
          if (escaped !== undefined && /["\\$`]/.test(escaped)) {
            text += escaped;
            index += 1;
            continue;
          }
        }
        text += inner;
      }
      // The C runtime would read \" as a quote and join the next words.
      if (windows && (text.endsWith("\\") || line[index + 1] === '"')) throw syntax('A quote after "\\"');
      add(text, true);
      continue;
    }
    if (char === "'") {
      if (windows) throw syntax("A single quote (use double quotes)");
      const end = line.indexOf("'", index + 1);
      if (end < 0) throw syntax("An open quote");
      add(line.slice(index + 1, end), true);
      index = end;
      continue;
    }
    if (char === "\\" && !windows) {
      if (next === undefined || next === "\n") throw syntax("A continued line");
      add(next, true);
      index += 1;
      continue;
    }
    if (char === " " || char === "\t") {
      endWord();
      continue;
    }
    if (char === "\n") {
      endWord();
      if (part.words.length === 0 && part.redirects.length === 0) continue;
      endPart(";");
      continue;
    }
    if (char === ";") {
      if (next === ";") throw syntax('";;"');
      endPart(";");
      continue;
    }
    if (char === "|") {
      if (next === "&") throw syntax('"|&"');
      const either = next === "|";
      if (either) index += 1;
      endPart(either ? "||" : "|");
      continue;
    }
    if (char === "&") {
      if (next !== "&") throw syntax('A command in the background ("&")');
      index += 1;
      endPart("&&");
      continue;
    }
    if (char === ">" || char === "<") {
      // `2>` belongs to the redirection; `a2>` ends the word before it.
      const descriptor = word && !(word as Word).quoted && /^[012]$/.test((word as Word).text) ? (word as Word).text : null;
      if (descriptor) word = null;
      else endWord();
      if (redirect) throw syntax("An incomplete redirection");
      if (char === "<") {
        if (next === "<" || next === "(" || next === ">" || next === "&") throw syntax('"<<"');
        if (windows) throw syntax('"<"');
        redirect = { input: true };
        continue;
      }
      if (next === "&") {
        const target = line[index + 2];
        if (target !== "1" && target !== "2" || /[^\s;|&]/.test(line[index + 3] ?? " ")) throw syntax('">&"');
        index += 2;
        continue;
      }
      if (next === ">") index += 1;
      if (/[|(>]/.test(line[index + 1] ?? "")) throw syntax('">|"');
      redirect = { input: false };
      continue;
    }
    if (windows) {
      if (char === "$" && redirect && /^\$null(?![\w:.])/i.test(line.slice(index))) {
        add("$null", false);
        index += 4;
        continue;
      }
      // Means one thing to cmd and another to PowerShell, or runs something.
      if (/[$`%!^(){}[\]@#,=+~]/.test(char)) throw syntax(JSON.stringify(char));
    } else {
      if (/[$`(){}#^]/.test(char)) throw syntax(JSON.stringify(char));
      if (char === "~" && (word || !(next === undefined || next === "/" || /\s/.test(next)))) throw syntax('"~" in the middle of a word');
      if (char === "~") {
        add(homedir(), false);
        continue;
      }
      // `!` runs history and negates; `=name` is a program to zsh.
      if (!word && (char === "!" || char === "=")) throw syntax(JSON.stringify(char));
      if (char === "[" || char === "]") throw syntax("A pattern with brackets");
    }
    add(char, false);
    if (char === "*" || char === "?") word!.glob = true;
  }
  endWord();
  if (part.words.length > 0 || part.redirects.length > 0 || parts.length === 0 || part.join !== ";") endPart(";");
  return parts;
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/** Where the system would really go: links are followed before each `..`. */
export function physicalPath(cwd: string, path: string, paths: PlatformPath = process.platform === "win32" ? win32 : posix): string {
  const absolute = paths.isAbsolute(path);
  const start = absolute ? paths.parse(path).root : cwd;
  const real = (value: string) => {
    try {
      return realpathSync(value);
    } catch {
      return value;
    }
  };
  let current = real(start);
  for (const name of path.slice(absolute ? start.length : 0).split(paths.sep === "\\" ? /[\\/]+/ : /\/+/)) {
    if (!name || name === ".") continue;
    current = name === ".." ? paths.dirname(current) : real(paths.join(current, name));
    // A link to something that does not exist yet still leads there.
    try {
      if (lstatSync(current).isSymbolicLink()) throw new Refusal("outside", `${current} is a broken link.`);
    } catch (error) {
      if (error instanceof Refusal) throw error;
    }
  }
  return current;
}

type Scope = CommandContext & { windows: boolean; paths: PlatformPath; cwds: string[] };
type Access = "read" | "write" | "create";

/** Checked against every folder the command may be running in. */
function checkPath(scope: Scope, text: string, access: Access): string[] {
  if (!text) throw new Refusal("option", "An empty path is not accepted.");
  if (scope.windows) {
    // Drives only: `Env:`, `HKLM:` and alternate streams also use a colon.
    if (/:/.test(text.replace(/^[A-Za-z]:(?=[\\/])/, ""))) throw new Refusal("outside", `"${text}" is not a plain path.`);
    if (/^[\\/]/.test(text)) throw new Refusal("outside", `Use the full path, with the drive, instead of "${text}".`);
    // Windows drops these at the end of a name.
    if (/[ .](?=[\\/]|$)/.test(text.replace(/(^|[\\/])\.{1,2}(?=[\\/]|$)/g, "$1"))) throw new Refusal("outside", `"${text}" is not a plain path.`);
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !existsSync(scope.paths.resolve(scope.cwds[0]!, text))) {
    throw new Refusal("outside", `"${text}" looks like an address. Only local files are accepted.`);
  }
  return scope.cwds.map((cwd) => {
    const path = physicalPath(cwd, text, scope.paths);
    if (!scope.canRead(path)) throw new Refusal("outside", `${path} is outside the authorized folders.`);
    if (access === "write" && !scope.canWrite(path)) throw new Refusal("protected", `${path} cannot be changed here.`);
    if (access === "create" && !scope.canCreate(path)) throw new Refusal("protected", `${path} cannot be written here.`);
    return path;
  });
}

const MAX_MATCHES = 5_000;
const MAX_TREE = 20_000;

/** Reads the folder like the shell will, to know which files a pattern names. */
function expand(scope: Scope, word: Word): string[] {
  const wildcard = word.glob || (scope.windows && /[*?[]/.test(word.text));
  if (!wildcard) return [word.text];
  const cut = Math.max(word.text.lastIndexOf("/"), scope.windows ? word.text.lastIndexOf("\\") : -1);
  const folder = word.text.slice(0, cut + 1);
  const pattern = word.text.slice(cut + 1);
  if (/[*?[]/.test(folder)) throw new Refusal("option", "A pattern is accepted only in the file name, not in the folder.");
  // Brackets are part of many names; anything in the folder may match them.
  const source = pattern.includes("[") ? ".*" : pattern.replace(/[.+^${}()|\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  const matcher = new RegExp(`^${source}$`, scope.windows ? "is" : "s");
  const found = new Set<string>();
  for (const directory of checkPath(scope, folder || ".", "read")) {
    let names: string[];
    try {
      names = readdirSync(directory);
    } catch {
      names = [];
    }
    for (const name of names) {
      if (!matcher.test(name) || (name.startsWith(".") && !pattern.startsWith("."))) continue;
      if (!folder && name.startsWith("-")) throw new Refusal("option", `The pattern matches "${name}", which would be read as an option.`);
      found.add(`${folder}${name}`);
      if (found.size > MAX_MATCHES) throw new Refusal("option", "The pattern matches too many files.");
    }
  }
  return found.size ? [...found] : [`${folder}${pattern.replace(/[*?[]/g, "_")}`];
}

// ---------------------------------------------------------------------------
// Programs
// ---------------------------------------------------------------------------

type Kind = "read" | "write" | "text" | "number";
type Parsed = { options: Map<string, string[]>; positional: Word[] };
type Program = {
  pack: CommandPack;
  action: CommandAction;
  /** Letters without a value; they may come together (`-la`). */
  short?: string;
  /** Letters with a value. */
  valued?: Record<string, Kind>;
  /** Long names, with the kinds of the values that follow (`--name value` or `--name=value`). */
  long?: Record<string, Kind[]>;
  /** `-20` */
  count?: boolean;
  /** cmd switches (`/b`). */
  slash?: string;
  positional?: Kind;
  min?: number;
  max?: number;
  /** Reads names from what comes through the pipe, so it must be the first. */
  first?: boolean;
  check?: (parsed: Parsed, scope: Scope) => void;
  /** Replaces the whole reading of the arguments. */
  custom?: (args: Word[], scope: Scope) => void;
};

/** A pattern outside quotes would become the names of files. */
function plain(word: Word | undefined): string | null {
  if (word?.glob) throw new Refusal("option", `Put "${word.text}" between quotes.`);
  return word?.text ?? null;
}

function option(name: string): Refusal {
  return new Refusal("option", `The option "${name}" is not accepted.`);
}

function checkValue(scope: Scope, kind: Kind, value: string, name: string): void {
  if (scope.windows && /[*?]/.test(value)) {
    // There the program itself reads the pattern.
    if (kind === "write") throw option(`${name} ${value}`);
    if (kind === "read") {
      for (const path of expand(scope, { text: value, glob: true, quoted: false })) checkPath(scope, path, "read");
      return;
    }
  }
  if (kind === "number" && !/^[+-]?\d+[kKmMgG]?$/.test(value)) throw option(`${name} ${value}`);
  if (kind === "read" || kind === "write") checkPath(scope, value, kind);
}

function readArguments(program: Program, args: Word[], scope: Scope): Parsed {
  const options = new Map<string, string[]>();
  const positional: Word[] = [];
  const long = scope.windows
    ? Object.fromEntries(Object.entries(program.long ?? {}).map(([name, kinds]) => [name.toLowerCase(), kinds]))
    : program.long ?? {};
  const writes = program.pack !== "consult";
  let ended = false;
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index]!;
    const { text } = word;
    if (ended || text === "-" || (!text.startsWith("-") && !(scope.windows && program.slash !== undefined && text.startsWith("/")))) {
      positional.push(word);
      continue;
    }
    if (word.glob) throw new Refusal("option", "A pattern is not accepted in an option.");
    if (text === "--") {
      ended = true;
      continue;
    }
    // Some systems take an option after a file for the name of another file.
    if (writes && positional.length > 0 && !scope.windows && !long[text] && !long[text.split("=")[0]!]) {
      throw new Refusal("option", "Put the options before the files.");
    }
    if (text.startsWith("/")) {
      const name = text.slice(1).toLowerCase();
      if (!program.slash!.split(" ").includes(name)) throw option(text);
      continue;
    }
    const equal = text.startsWith("--") ? text.indexOf("=") : -1;
    const name = equal > 0 ? text.slice(0, equal) : text;
    const key = scope.windows ? name.toLowerCase() : name;
    const kinds = Object.hasOwn(long, key) ? long[key]! : null;
    if (kinds) {
      const values = equal > 0 ? [text.slice(equal + 1)] : args.slice(index + 1, index + 1 + kinds.length).map((entry) => entry.text);
      if (equal > 0 ? kinds.length !== 1 : args.slice(index + 1, index + 1 + kinds.length).some((entry) => entry.glob && !scope.windows)) throw option(text);
      if (values.length !== kinds.length) throw option(text);
      kinds.forEach((kind, position) => checkValue(scope, kind, values[position]!, name));
      options.set(key, values);
      if (equal < 0) index += kinds.length;
      continue;
    }
    if (program.count && /^-\d+$/.test(text)) continue;
    if (text.startsWith("--")) throw option(name);
    for (let letter = 1; letter < text.length; letter += 1) {
      const char = text[letter]!;
      if (program.short?.includes(char)) {
        options.set(`-${char}`, []);
        continue;
      }
      const kind = program.valued && Object.hasOwn(program.valued, char) ? program.valued[char]! : null;
      if (!kind) throw option(`-${char}`);
      const attached = text.slice(letter + 1);
      const following = args[index + 1];
      if (!attached && (!following || following.glob)) throw option(`-${char}`);
      const value = attached || following!.text;
      checkValue(scope, kind, value, `-${char}`);
      options.set(`-${char}`, [value]);
      if (!attached) index += 1;
      break;
    }
  }
  return { options, positional };
}

function runProgram(program: Program, args: Word[], scope: Scope): void {
  if (program.custom) return program.custom(args, scope);
  const parsed = readArguments(program, args, scope);
  const count = parsed.positional.length;
  if (count < (program.min ?? 0) || count > (program.max ?? Number.POSITIVE_INFINITY)) {
    throw new Refusal("option", "The number of arguments is not the expected one.");
  }
  program.check?.(parsed, scope);
  const { positional = "read" } = program;
  if (positional === "text") return;
  for (const word of parsed.positional) {
    if (word.text === "-" && positional === "read") continue;
    for (const path of expand(scope, word)) checkValue(scope, positional, path, "");
  }
}

/** A copy may follow the links it finds on the way down. */
function checkTree(scope: Scope, root: string): void {
  const folders = [root];
  let seen = 0;
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    let entries;
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if ((seen += 1) > MAX_TREE) throw new Refusal("option", "This folder has too many files to copy at once.");
      const path = scope.paths.join(folder, entry.name);
      if (entry.isSymbolicLink()) checkPath(scope, path, "read");
      else if (entry.isDirectory()) folders.push(path);
    }
  }
}

/** Copies and moves never replace a file: that would erase it. */
function transfer(scope: Scope, words: Word[], move: boolean): void {
  if (words.length < 2) throw new Refusal("option", "Give the origin and the destination.");
  const target = words.at(-1)!;
  if (target.glob) throw new Refusal("option", "A pattern is not accepted in the destination.");
  const sources = words.slice(0, -1).flatMap((word) => expand(scope, word));
  const names = new Set<string>();
  for (const source of sources) {
    // The parent is what changes when a file leaves it.
    const origins = checkPath(scope, source, move ? "write" : "read");
    if (!move) for (const origin of origins) checkTree(scope, origin);
    const name = scope.paths.basename(source.replace(/[\\/]+$/, ""));
    if (!name || name === "." || name === "..") throw new Refusal("option", `"${source}" cannot be copied or moved.`);
    if (names.has(name)) throw new Refusal("exists", `Two files named "${name}" would go to the same place.`);
    names.add(name);
  }
  for (const destination of checkPath(scope, target.text, "write")) {
    const folder = existsSync(destination) && statSync(destination).isDirectory();
    if (!folder && sources.length > 1) throw new Refusal("option", `The folder ${destination} does not exist.`);
    for (const name of folder ? names : [null]) {
      const path = name === null ? destination : scope.paths.join(destination, name);
      if (existsSync(path)) throw new Refusal("exists", `${path} already exists and would be replaced.`);
      if (!scope.canWrite(physicalPath(scope.paths.dirname(path), scope.paths.basename(path), scope.paths))) throw new Refusal("protected", `${path} cannot be changed here.`);
    }
  }
}

const TEXT_ONLY: Omit<Program, "pack" | "action"> = { custom: () => undefined };

/** Prints and nothing else; the arguments are never opened. */
const ECHO: Program = { pack: "consult", action: "other", ...TEXT_ONLY };

const GREP: Program = {
  pack: "consult", action: "search", short: "inrlLcvowxEFhHsaqz", count: true,
  valued: { e: "text", m: "number", A: "number", B: "number", C: "number" },
  long: {
    "--include": ["text"], "--exclude": ["text"], "--exclude-dir": ["text"], "--color": ["text"], "--ignore-case": [], "--line-number": [],
    "--recursive": [], "--count": [], "--files-with-matches": [], "--only-matching": [], "--max-count": ["number"],
  },
  check: (parsed) => {
    // The first word is what to look for, unless it came in -e.
    if (!parsed.options.has("-e") && plain(parsed.positional.shift()) === null) throw new Refusal("option", "Say what to look for.");
  },
};

const FIND_TESTS: Record<string, Kind[]> = {
  "-name": ["text"], "-iname": ["text"], "-path": ["text"], "-ipath": ["text"], "-type": ["text"], "-size": ["text"], "-maxdepth": ["number"],
  "-mindepth": ["number"], "-mtime": ["text"], "-mmin": ["text"], "-newer": ["read"], "-empty": [], "-print": [], "-print0": [], "-ls": [],
  "-not": [], "-a": [], "-and": [], "-o": [], "-or": [], "-prune": [], "(": [], ")": [], "!": [],
};

const FIND: Program = {
  pack: "consult", action: "list",
  custom: (args, scope) => {
    let index = 0;
    for (; index < args.length && !/^[-(!)]/.test(args[index]!.text); index += 1) {
      for (const path of expand(scope, args[index]!)) checkPath(scope, path, "read");
    }
    while (index < args.length) {
      const { text } = args[index]!;
      const kinds = Object.hasOwn(FIND_TESTS, text) ? FIND_TESTS[text]! : null;
      if (!kinds) throw option(text);
      kinds.forEach((kind, position) => {
        const value = args[index + 1 + position];
        if (!value || value.glob) throw new Refusal("option", `Put the value of ${text} between quotes.`);
        checkValue(scope, kind, value.text, text);
      });
      index += 1 + kinds.length;
    }
  },
};

const SED: Program = {
  pack: "consult", action: "read", short: "n",
  check: (parsed) => {
    // Its scripts can write files and run commands: only ranges of lines.
    const script = plain(parsed.positional.shift()) ?? "";
    if (!parsed.options.has("-n") || !/^\s*\d+(?:\s*,\s*(?:\d+|\$))?\s*p\s*$/.test(script)) {
      throw new Refusal("option", "sed is accepted only to show lines, as in: sed -n '1,20p' file");
    }
  },
};

const SQL_REACHES_OUT = /fsdir|zipfile|readfile|writefile|load_extension|attach|edit\s*\(|fts3_tokenizer|vacuum|sqlite_dbpage|writable_schema|temp_store_directory|data_store_directory|\blsmode\b/i;

const SQLITE: Program = {
  pack: "convert", action: "query_data", first: true, min: 2, positional: "text",
  long: {
    "-safe": [], "-readonly": [], "-json": [], "-csv": [], "-header": [], "-noheader": [], "-column": [], "-line": [], "-list": [],
    "-markdown": [], "-table": [], "-tabs": [], "-separator": ["text"], "-nullvalue": ["text"], "-bail": [], "-batch": [],
  },
  check: (parsed, scope) => {
    if (!parsed.options.has("-safe")) throw new Refusal("option", 'sqlite3 needs the option -safe, as in: sqlite3 -safe base.db "select 1"');
    const [database, ...statements] = parsed.positional;
    if (database!.glob) throw option(database!.text);
    if (database!.text !== ":memory:") {
      if (/^file:/i.test(database!.text)) throw new Refusal("outside", "Give the path of the database, not an address.");
      checkPath(scope, database!.text, parsed.options.has("-readonly") ? "read" : "write");
    }
    for (const statement of statements) {
      const text = plain(statement) ?? "";
      if (/^\s*\./.test(text)) {
        if (!/^\.(?:tables|schema|indexes|headers (?:on|off)|mode (?:csv|json|column|line|list|markdown|table|tabs))$/.test(text)) {
          throw new Refusal("option", "Only the dot commands .tables, .schema, .indexes, .headers and .mode are accepted.");
        }
      } else if (SQL_REACHES_OUT.test(text)) {
        throw new Refusal("option", "This SQL could reach other files (ATTACH, VACUUM INTO, fsdir and similar are not accepted).");
      }
    }
  },
};

const PANDOC_FORMAT = /^[a-z0-9_]+(?:[+-][a-z0-9_]+)*$/;

const PANDOC: Program = {
  pack: "convert", action: "convert", min: 1,
  short: "s",
  valued: { f: "text", t: "text", o: "write" },
  long: {
    "--sandbox": [], "--standalone": [], "--from": ["text"], "--to": ["text"], "--output": ["write"], "--wrap": ["text"], "--toc": [],
    "--columns": ["number"],
  },
  check: ({ options }) => {
    if (!options.has("--sandbox")) throw new Refusal("option", "pandoc needs the option --sandbox, as in: pandoc --sandbox -f docx -t markdown -o out.md in.docx");
    for (const name of ["-f", "-t", "--from", "--to"]) {
      // Anything else would be the path of a Lua program.
      if (options.has(name) && !PANDOC_FORMAT.test(options.get(name)![0]!)) throw option(name);
    }
    const output = options.get("-o")?.[0] ?? options.get("--output")?.[0] ?? "";
    // Other programs make the PDF, outside these rules.
    if (/\.pdf$/i.test(output) || /^(?:pdf|beamer|context|ms)\b/.test(options.get("-t")?.[0] ?? options.get("--to")?.[0] ?? "")) {
      throw new Refusal("option", "pandoc is not accepted to create a PDF.");
    }
  },
};

const PDFTOTEXT: Program = {
  pack: "convert", action: "convert", positional: "text", min: 2, max: 2,
  long: { "-layout": [], "-raw": [], "-nopgbrk": [], "-enc": ["text"], "-f": ["number"], "-l": ["number"], "-table": [], "-simple": [] },
  check: ({ positional }, scope) => {
    // Without the second name the text would be written beside the PDF.
    const [source, target] = positional;
    if (source!.glob || target!.glob) throw new Refusal("option", "Give one PDF at a time.");
    if (source!.text !== "-") checkPath(scope, source!.text, "read");
    if (target!.text !== "-") checkPath(scope, target!.text, "write");
  },
};

const PDFTOPPM: Program = {
  pack: "convert", action: "convert", positional: "text", min: 2, max: 2,
  long: { "-png": [], "-jpeg": [], "-tiff": [], "-gray": [], "-r": ["number"], "-f": ["number"], "-l": ["number"], "-singlefile": [], "-scale-to": ["number"] },
  check: ({ positional }, scope) => {
    if (positional.some((word) => word.glob)) throw new Refusal("option", "Give one PDF at a time.");
    checkPath(scope, positional[0]!.text, "read");
    checkPath(scope, positional[1]!.text, "write");
  },
};

const XMLLINT: Program = {
  pack: "convert", action: "query_data", min: 1,
  long: {
    "--nonet": [], "--noout": [], "--format": [], "--recover": [], "--huge": [], "--noblanks": [], "--html": [],
    "--xpath": ["text"], "--encode": ["text"], "--output": ["write"],
  },
  check: ({ options }) => {
    if (!options.has("--nonet")) throw new Refusal("option", "xmllint needs the option --nonet, as in: xmllint --nonet --xpath '//title' file.xml");
  },
};

const JQ: Program = {
  pack: "convert", action: "query_data", short: "rRcSsnej", long: { "--raw-output": [], "--compact-output": [], "--slurp": [], "--tab": [], "--arg": ["text", "text"], "--argjson": ["text", "text"] },
  check: ({ positional }) => {
    // The environment holds secrets, and modules are read from any folder.
    const filter = plain(positional.shift()) ?? "";
    if (!filter || /\$ENV|\benv\b|\bimport\b|\binclude\b|\bmodulemeta\b|get_search_list/.test(filter)) {
      throw new Refusal("option", "This jq filter is not accepted (env, import and include are not allowed).");
    }
  },
};

const TEXTUTIL: Program = {
  pack: "convert", action: "convert", min: 1,
  long: {
    "-convert": ["text"], "-cat": ["text"], "-info": [], "-output": ["write"], "-stdout": [], "-noload": [], "-nostore": [],
    "-format": ["text"], "-encoding": ["text"], "-inputencoding": ["text"], "-strip": [],
  },
  check: ({ options }) => {
    if (options.has("-info")) return;
    // A page may point to pictures on the internet.
    if (!options.has("-noload") || (!options.has("-output") && !options.has("-stdout"))) {
      throw new Refusal("option", "textutil needs -noload and -output, as in: textutil -convert txt -noload -output out.txt in.docx");
    }
  },
};

const SIPS: Program = {
  pack: "convert", action: "convert", min: 1,
  long: {
    "-g": ["text"], "--getProperty": ["text"], "-s": ["text", "text"], "--setProperty": ["text", "text"], "-z": ["number", "number"],
    "-Z": ["number"], "--resampleHeightWidthMax": ["number"], "-r": ["number"], "--out": ["write"],
  },
  check: ({ options }) => {
    for (const name of ["-s", "--setProperty"]) {
      const value = options.get(name);
      if (value && !/^(?:format|formatOptions)$/.test(value[0]!)) throw option(`${name} ${value[0]}`);
    }
    // Without a destination it changes the picture itself.
    if (!options.has("--out") && [...options.keys()].some((name) => name !== "-g" && name !== "--getProperty")) {
      throw new Refusal("option", "sips needs --out, as in: sips -s format png in.jpg --out out.png");
    }
  },
};

const SCRIPT: Program = { pack: "scripts", action: "run_script", custom: () => undefined };

const READ: Omit<Program, "short"> = { pack: "consult", action: "read" };
const LIST: Omit<Program, "short"> = { pack: "consult", action: "list" };
const INSPECT: Omit<Program, "short"> = { pack: "consult", action: "inspect" };

const SHARED: Record<string, Program> = {
  sqlite3: SQLITE, pandoc: PANDOC, pdftotext: PDFTOTEXT, pdftoppm: PDFTOPPM, xmllint: XMLLINT, jq: JQ,
  pdfinfo: { ...INSPECT, pack: "convert", long: { "-f": ["number"], "-l": ["number"], "-enc": ["text"] }, min: 1, max: 1 },
  python: SCRIPT, python3: SCRIPT, node: SCRIPT, pwsh: SCRIPT,
};

function unixPrograms(mac: boolean): Record<string, Program> {
  const hash: Program = { ...INSPECT, short: "bqr" };
  const tail: Program = { ...READ, short: "qv", valued: { n: "number", c: "number" }, count: true, long: { "--lines": ["number"], "--bytes": ["number"] } };
  return {
    ...SHARED,
    pwd: { ...LIST, short: "LP", max: 0 },
    true: ECHO, false: ECHO, echo: ECHO, printf: ECHO,
    ls: { ...LIST, short: "1aAlhrtSRFdiGTnpskcUum", long: { "--color": ["text"], "--all": [], "--human-readable": [], "--time-style": ["text"] } },
    tree: { ...LIST, short: "adfhsDFC", valued: { L: "number", I: "text", P: "text" } },
    find: FIND,
    cat: { ...READ, short: "nbesvtAET" },
    head: tail, tail,
    nl: { ...READ, valued: { b: "text", w: "number", s: "text" } },
    sed: SED,
    wc: { ...INSPECT, short: "clmwL" },
    stat: mac
      ? { ...INSPECT, short: "xlnqsr", valued: { f: "text", t: "text" } }
      : { ...INSPECT, short: "t", valued: { c: "text" }, long: { "--format": ["text"], "--printf": ["text"] } },
    file: { ...INSPECT, short: "biIkpz", long: { "--mime-type": [], "--mime": [], "--brief": [] } },
    du: { ...INSPECT, short: "shckamgx", valued: { d: "number" }, long: { "--max-depth": ["number"], "--apparent-size": [], "--summarize": [], "--human-readable": [] } },
    grep: GREP, egrep: GREP, fgrep: GREP,
    sort: { ...READ, short: "nrufbdghMVz", valued: { k: "text", t: "text" } },
    // Its second name is a file to write.
    uniq: { ...READ, short: "cduiD", valued: { f: "number", s: "number", w: "number" }, max: 1 },
    cut: { ...READ, short: "sn", valued: { d: "text", f: "text", c: "text", b: "text" } },
    tr: { ...READ, short: "cCdsu", positional: "text" },
    diff: { ...READ, short: "uqwbBiyNacs", valued: { U: "number", W: "number" }, long: { "--brief": [], "--side-by-side": [], "--unified": ["number"] }, min: 2, max: 2 },
    cmp: { ...READ, short: "sl", min: 2, max: 2 },
    md5: hash, md5sum: hash, sha1sum: hash, sha256sum: hash,
    shasum: { ...INSPECT, short: "b", valued: { a: "number" } },
    basename: { ...INSPECT, positional: "text" }, dirname: { ...INSPECT, positional: "text" },
    date: { ...INSPECT, short: "u", positional: "text", max: 1, check: ({ positional }) => {
      if (positional[0] && !positional[0].text.startsWith("+")) throw new Refusal("option", "date is accepted only to show the date.");
    } },
    which: { ...INSPECT, short: "as", positional: "text" },
    ...(mac ? { mdls: { ...INSPECT, valued: { n: "text" }, long: { "-name": ["text"], "-raw": [] } } satisfies Program, textutil: TEXTUTIL, sips: SIPS } : {}),
    iconv: { pack: "convert", action: "convert", short: "c", valued: { f: "text", t: "text" }, long: { "--from-code": ["text"], "--to-code": ["text"] } },
    mkdir: { pack: "organize", action: "create_folder", short: "pv", positional: "write", min: 1 },
    cp: { pack: "organize", action: "copy", short: "RrapvnX", positional: "text", check: ({ positional }, scope) => transfer(scope, positional, false) },
    mv: { pack: "organize", action: "move", short: "vn", positional: "text", check: ({ positional }, scope) => transfer(scope, positional, true) },
  };
}

/** Names of cmd and of PowerShell: the same word may reach either of them. */
function windowsPrograms(): Record<string, Program> {
  const paths: Record<string, Kind[]> = { "-Path": ["read"], "-LiteralPath": ["read"], "-Force": [], "-ErrorAction": ["text"] };
  const list: Program = {
    ...LIST, first: true, slash: "b s a l o w q n p",
    long: { ...paths, "-Recurse": [], "-File": [], "-Directory": [], "-Name": [], "-Filter": ["text"], "-Include": ["text"], "-Exclude": ["text"], "-Depth": ["number"] },
  };
  const read: Program = {
    ...READ, first: true, slash: "",
    long: { ...paths, "-TotalCount": ["number"], "-Head": ["number"], "-First": ["number"], "-Tail": ["number"], "-Raw": [], "-Encoding": ["text"] },
  };
  const target = (names: string[], values: Map<string, string[]>) => names.flatMap((name) => values.get(name) ?? []);
  const move = (action: CommandAction, moving: boolean): Program => ({
    pack: "organize", action, first: true, slash: "", positional: "text",
    long: { "-Path": ["text"], "-LiteralPath": ["text"], "-Destination": ["text"], ...(moving ? {} : { "-Recurse": [] }) },
    check: ({ options, positional }, scope) => {
      const named = target(["-path", "-literalpath", "-destination"], options).map((text): Word => ({ text, glob: false, quoted: true }));
      transfer(scope, [...named, ...positional], moving);
    },
  });
  const rename: Program = {
    pack: "organize", action: "rename", first: true, slash: "", positional: "text",
    long: { "-Path": ["text"], "-LiteralPath": ["text"], "-NewName": ["text"] },
    check: ({ options, positional }, scope) => {
      const [source, name, extra] = [...target(["-path", "-literalpath", "-newname"], options), ...positional.map((word) => word.text)];
      if (!source || !name || extra || /[*?[]/.test(source + name)) throw new Refusal("option", "Give one file and its new name.");
      if (/[\\/:]/.test(name)) throw new Refusal("option", "The new name cannot have a folder.");
      for (const path of checkPath(scope, source, "write")) {
        const renamed = scope.paths.join(scope.paths.dirname(path), name);
        if (existsSync(renamed)) throw new Refusal("exists", `${renamed} already exists.`);
        if (!scope.canWrite(renamed)) throw new Refusal("protected", `${renamed} cannot be changed here.`);
      }
    },
  };
  const folder: Program = { pack: "organize", action: "create_folder", first: true, slash: "", positional: "write", min: 1 };
  const search: Program = {
    ...READ, action: "search", slash: "i s n m c l r p", positional: "read",
    long: { "-Pattern": ["text"], "-Path": ["read"], "-LiteralPath": ["read"], "-SimpleMatch": [], "-CaseSensitive": [], "-Context": ["number"], "-List": [], "-Quiet": [] },
    check: ({ options, positional }) => {
      if (!options.has("-pattern") && !positional.shift()) throw new Refusal("option", "Say what to look for.");
    },
  };
  const view: Program = {
    ...INSPECT, positional: "text",
    long: {
      "-Property": ["text"], "-First": ["number"], "-Last": ["number"], "-Skip": ["number"], "-Unique": [], "-ExpandProperty": ["text"], "-Descending": [],
      "-Line": [], "-Word": [], "-Character": [], "-Sum": [], "-Average": [], "-Maximum": [], "-Minimum": [], "-AutoSize": [], "-Wrap": [],
    },
  };
  const data = (long: Record<string, Kind[]>): Program => ({
    pack: "convert", action: "convert", positional: "text", max: 0,
    long: { "-Delimiter": ["text"], "-Encoding": ["text"], "-NoTypeInformation": [], "-Depth": ["number"], "-Compress": [], ...long },
  });
  // Without its own path it would take one from the objects in the pipe.
  const save = (name: string): Program => ({
    ...data({ [name]: ["write"] }),
    check: ({ options }) => { if (!options.has(name.toLowerCase())) throw new Refusal("option", `Say where to save, with ${name}.`); },
  });
  const programs: Record<string, Program> = {
    ...SHARED,
    py: SCRIPT, powershell: SCRIPT,
    echo: ECHO, "write-output": ECHO, "write-host": ECHO,
    pwd: { ...LIST, max: 0 }, "get-location": { ...LIST, max: 0 },
    dir: list, ls: list, gci: list, "get-childitem": list, tree: { ...LIST, slash: "f a", max: 1 },
    type: read, cat: read, gc: read, "get-content": read, more: { ...READ, slash: "" },
    findstr: search, "select-string": search, sls: search,
    where: { ...INSPECT, positional: "text" },
    "get-item": { ...INSPECT, first: true, long: paths }, "test-path": { ...INSPECT, first: true, long: paths },
    "resolve-path": { ...INSPECT, first: true, long: paths },
    "get-filehash": { ...INSPECT, first: true, long: { ...paths, "-Algorithm": ["text"] } },
    "select-object": view, "sort-object": view, "measure-object": view, "format-table": view, "format-list": view, "out-string": view,
    mkdir: folder, md: folder,
    "new-item": {
      ...folder, long: { "-ItemType": ["text"], "-Path": ["write"], "-Force": [] }, min: 0,
      check: ({ options, positional }) => {
        // It also creates links, which would lead out of the folders.
        if (options.get("-itemtype")?.[0]?.toLowerCase() !== "directory") throw new Refusal("option", "New-Item is accepted only with -ItemType Directory.");
        if (!options.has("-path") && positional.length === 0) throw new Refusal("option", "Say which folder to create.");
      },
    },
    copy: move("copy", false), cp: move("copy", false), "copy-item": move("copy", false),
    move: move("move", true), mv: move("move", true), "move-item": move("move", true),
    ren: rename, rename, "rename-item": rename,
    "import-csv": { ...data({ "-Path": ["read"], "-LiteralPath": ["read"] }), first: true, positional: "read", max: 1, min: 0 },
    "convertfrom-csv": data({}), "convertto-csv": data({}), "convertfrom-json": data({}), "convertto-json": data({}),
    "export-csv": save("-Path"), "set-content": save("-Path"), "out-file": save("-FilePath"),
  };
  return programs;
}

const UNIX_FOLDERS = new Set(["/bin", "/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"]);

function findProgram(word: Word, scope: Scope): Program | null {
  if (word.glob) return null;
  let name = word.text;
  if (scope.windows) name = name.toLowerCase().replace(/\.exe$/, "");
  else if (UNIX_FOLDERS.has(posix.dirname(name))) name = posix.basename(name);
  const programs = scope.windows ? windowsPrograms() : unixPrograms((scope.platform ?? process.platform) === "darwin");
  return Object.hasOwn(programs, name) ? programs[name]! : null;
}

const NOWHERE = /^(?:\/dev\/null|\$null|nul)$/i;

/** Says whether every part of a command line is authorized by the active packs. */
export function checkCommand(line: string, context: CommandContext): CommandCheck {
  const onWindows = (context.platform ?? process.platform) === "win32";
  const windows = onWindows && !context.unixShell;
  const scope: Scope = { ...context, windows, paths: onWindows ? win32 : posix, cwds: [context.cwd] };
  const missing = new Set<CommandPack>();
  let action: CommandAction = "other";
  let wanted: CommandAction | null = null;
  try {
    const parts = parseCommandLine(line.trim(), windows);
    // Known before any part is refused, to tell the person what it was about.
    action = parts.map((part) => findProgram(part.words[0]!, scope)?.action ?? "other").find((entry) => entry !== "other") ?? "other";
    // Every folder the command may be in; `cd x &&` leaves only one.
    let reached = scope.cwds;
    let certain = true;
    for (const [position, part] of parts.entries()) {
      if (part.join === ";" || part.join === "||") scope.cwds = reached;
      certain = part.join === ";" || (certain && part.join === "&&");
      const [name, ...args] = part.words;
      for (const { input, target } of part.redirects) {
        if (target.glob) throw syntax("A pattern in a redirection");
        if (!input && NOWHERE.test(target.text)) continue;
        if (windows) throw syntax("Saving with \">\" (use the write tool)");
        checkPath(scope, target.text, input ? "read" : "create");
      }
      if (/^(?:cd|set-location|chdir)$/i.test(name!.text)) {
        const folders = args.filter((word) => word.text !== "--");
        if (folders.length !== 1 || folders[0]!.glob || /^-/.test(folders[0]!.text)) throw new Refusal("option", "cd needs one folder.");
        const entered = checkPath(scope, folders[0]!.text, "read");
        reached = [...new Set([...reached, ...entered])];
        if (reached.length > 16) throw new Refusal("option", "Too many changes of folder.");
        // It may fail or not run, and then what comes next stays where it was.
        scope.cwds = certain && parts[position + 1]?.join === "&&" ? entered : reached;
        continue;
      }
      const program = findProgram(name!, scope);
      if (!program) {
        throw new Refusal("unknown", `"${name!.text}" is not in any permission pack.`);
      }
      if (program.first && (part.join === "|" || part.redirects.some((entry) => entry.input))) {
        throw new Refusal("option", `"${name!.text}" cannot receive data from another command here.`);
      }
      runProgram(program, args, scope);
      if (!context.packs.includes(program.pack) && program !== ECHO) {
        missing.add(program.pack);
        wanted ??= program.action;
      }
    }
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return { ok: false, fault: error.fault, packs: [], action: error.fault === "unknown" ? "other" : action, message: error.message };
  }
  if (missing.size === 0) return { ok: true };
  return {
    ok: false, fault: "pack", packs: COMMAND_PACKS.filter((pack) => missing.has(pack)), action: wanted ?? action,
    message: "this kind of command is not authorized in this task or workspace",
  };
}

/** Commands of each pack found on this computer, to show the person. */
export function installedPrograms(path = process.env.PATH ?? "", platform: NodeJS.Platform = process.platform): Record<CommandPack, string[]> {
  const windows = platform === "win32";
  const folders = path.split(windows ? ";" : ":").filter(Boolean);
  const builtin = /^(?:dir|ls|gci|type|cat|gc|sls|md|mkdir|copy|cp|move|mv|ren|rename|pwd|echo|[a-z]+-[a-z]+)$/;
  const has = (name: string) => (windows && builtin.test(name))
    || folders.some((folder) => existsSync(join(folder, windows ? `${name}.exe` : name)));
  const result: Record<CommandPack, string[]> = { consult: [], organize: [], convert: [], scripts: [] };
  for (const [name, program] of Object.entries(windows ? windowsPrograms() : unixPrograms(platform === "darwin"))) {
    if (program !== ECHO && has(name)) result[program.pack].push(name);
  }
  return result;
}

/** What the model reads before it starts. */
export function commandPackInstructions(packs: readonly CommandPack[], installed = installedPrograms(), platform: NodeJS.Platform = process.platform): string[] {
  const lines = packs.flatMap((pack) => {
    const names = installed[pack];
    if (!names.length) return [];
    if (pack === "scripts") return [`- Run scripts: ${names.join(", ")}. Save the script with the write tool and then run the file.`];
    const label = { consult: "Look at files", organize: "Organize files (never replacing an existing one)", convert: "Convert documents and data" }[pack];
    return [`- ${label}: ${names.join(", ")}`];
  });
  if (!lines.length) return [];
  const forms = packs.includes("convert")
    ? [
        ["sqlite3", 'sqlite3 -safe base.db "create table ..."'], ["pandoc", "pandoc --sandbox -f docx -t markdown -o out.md in.docx"],
        ["pdftotext", "pdftotext in.pdf out.txt"], ["xmllint", "xmllint --nonet --xpath '//title' in.xml"],
        ["textutil", "textutil -convert txt -noload -output out.txt in.docx"], ["sips", "sips -s format png in.jpg --out out.png"],
      ].filter(([name]) => installed.convert.includes(name!)).map(([, form]) => form)
    : [];
  return [
    "Terminal commands authorized in this session, only on files inside the authorized folders:",
    ...lines,
    ...(forms.length ? [`Accepted forms: ${forms.join(" ; ")}`] : []),
    platform === "win32"
      ? "Commands may be joined with && || ; or |. Use double quotes and full paths. Variables, $( ), and saving with > are refused."
      : "Commands may be joined with && || ; or |, with 2>/dev/null when needed. Variables, $( ), here-documents and other programs are refused.",
  ];
}
