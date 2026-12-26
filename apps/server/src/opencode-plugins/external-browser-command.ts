/**
 * Recognises shell commands and MCP tools that open a browser other than
 * Rocket's. It covers the ordinary ways an agent does it (open, xdg-open,
 * start, a browser binary, AppleScript, automation one-liners); it is a guard
 * against habit, not a sandbox: a script file can still launch a browser.
 */

const BROWSER_NAME = /^(google[ -]?chrome|chrome|chromium|firefox|safari|microsoft[ -]?edge|msedge|edge|brave|opera|vivaldi|arc|zen)(\b|[ -])/i;
const BROWSER_BUNDLE = /(chrome|chromium|firefox|safari|edgemac|brave|opera|vivaldi|thebrowser)/i;
const URL_ARGUMENT = /^(https?:\/\/|www\.)/i;
const PAGE_FILE = /\.(html?|xhtml|webloc|url)$/i;
const WEB_URL = /https?:\/\/(?!(localhost|127\.0\.0\.1|\[::1\])(?=[:/\s"'`)]|$))/i;
const PREFIXES = new Set(["sudo", "nohup", "command", "exec", "time", "env", "caffeinate", "setsid", "builtin", "xargs", "npx", "bunx", "pnpx", "uvx"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "fish"]);
const INTERPRETERS = /^(node|bun|deno|python[\d.]*|ruby|perl)$/i;
const EXTERNAL_BROWSER_TOOL = /^(playwright|puppeteer|chrome[-_]?devtools|browser[-_]?mcp|browser[-_]?use|claude[-_]in[-_]chrome)([-_]|$)/i;

/** Split a command line into simple commands and words, honouring quotes. */
function simpleCommands(input: string): string[][] {
  const commands: string[][] = [];
  let words: string[] = [];
  let word = "";
  let started = false;
  let quote = "";
  const endWord = () => {
    if (started) words.push(word);
    word = "";
    started = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index] ?? "";
    if (quote) {
      if (char === quote) quote = "";
      else if (char === "\\" && quote === "\"" && /["\\$`]/.test(input[index + 1] ?? "")) word += input[++index] ?? "";
      else word += char;
      continue;
    }
    if (char === "'" || char === "\"") { quote = char; started = true; continue; }
    if (char === "\\" && input[index + 1] === "\n") { index += 1; continue; }
    // A backslash escapes the next character in POSIX shells but separates
    // folders on Windows, so it only escapes what a shell would split on.
    if (char === "\\" && /[\s"'\\;&|()$`]/.test(input[index + 1] ?? "")) { word += input[++index] ?? ""; started = true; continue; }
    if (/[;&|\n()`]/.test(char)) {
      // The & of redirections such as 2>&1 does not end the command.
      if (char === "&" && word.endsWith(">")) { word += char; continue; }
      endCommand();
      continue;
    }
    if (/\s/.test(char)) { endWord(); continue; }
    word += char;
    started = true;
  }
  endCommand();
  return commands;
}

function programName(value: string): string {
  return (value.split(/[\\/]/).at(-1) ?? "").replace(/\.(exe|cmd|bat|app)$/i, "");
}

function opensPage(words: string[]): boolean {
  return words.some((word) => URL_ARGUMENT.test(word) || (!word.startsWith("-") && PAGE_FILE.test(word)));
}

function commandOpensBrowser(input: string[], whole: string, depth: number): boolean {
  let words = input;
  while (words.length) {
    const first = words[0] ?? "";
    if (/^[A-Za-z_]\w*=/.test(first) || first === "$" || first === "{" || first === "!" || /^(then|do|else|if|while)$/.test(first)) {
      words = words.slice(1);
    } else if (PREFIXES.has(first)) {
      words = words.slice(1);
      while (words[0]?.startsWith("-")) words = words.slice(1);
    } else break;
  }
  const program = programName(words[0] ?? "").toLowerCase();
  const args = words.slice(1);
  if (!program) return false;

  if (SHELLS.has(program)) {
    const flag = args.findIndex((arg) => /^-[a-z]*c$/i.test(arg));
    return flag >= 0 && depth < 4 && externalBrowserCommand(args[flag + 1] ?? "", depth + 1);
  }
  if (program === "eval") return depth < 4 && externalBrowserCommand(args.join(" "), depth + 1);
  if (program === "cmd") return depth < 4 && externalBrowserCommand(args.filter((arg) => !/^\/[a-z]$/i.test(arg)).join(" "), depth + 1);
  if (program === "powershell" || program === "pwsh") {
    return depth < 4 && externalBrowserCommand(args.filter((arg) => !arg.startsWith("-")).join(" "), depth + 1);
  }

  if (program === "open") {
    const named = args.some((arg, index) => {
      const previous = args[index - 1] ?? "";
      return (/^-[a-zA-Z]*a$/.test(previous) && BROWSER_NAME.test(programName(arg))) || (/^-[a-zA-Z]*b$/.test(previous) && BROWSER_BUNDLE.test(arg));
    });
    return named || opensPage(args) || args.some((arg) => arg.startsWith("$") && WEB_URL.test(whole));
  }
  if (["xdg-open", "wslview", "start", "start-process", "saps", "explorer"].includes(program)) {
    return opensPage(args) || args.some((arg) => BROWSER_NAME.test(programName(arg)));
  }
  if (program === "gio") return args[0] === "open" && opensPage(args);
  if (["sensible-browser", "x-www-browser", "www-browser", "gnome-open"].includes(program)) return true;
  if (program === "osascript") return /open location|\b(google chrome|safari|firefox|microsoft edge|brave browser|chromium|opera|arc)\b/i.test(whole);
  if (program === "playwright") return /^(open|codegen|cr|ff|wk)$/.test(args[0] ?? "");
  if (INTERPRETERS.test(program)) {
    if (args.some((arg, index) => arg === "webbrowser" && args[index - 1] === "-m")) return true;
    if (/webbrowser\s*\.\s*open/.test(whole)) return true;
    // Automation one-liners against websites; local rendering stays allowed.
    return /\b(playwright|puppeteer|selenium)\b/.test(whole) && (WEB_URL.test(whole) || /headless\s*[:=]\s*false/i.test(whole));
  }
  // A real browser binary. Rendering a local file headlessly (for example, to
  // make a PDF) is document work, not browsing.
  if (/^(google-chrome|google chrome|chrome|chromium|firefox|safari|microsoft-edge|microsoft edge|msedge|brave|brave browser|brave-browser|opera|vivaldi)(-(stable|beta|dev|browser|unstable))?$/.test(program)) {
    if (args.some((arg) => /^--?(version|help)$/.test(arg))) return false;
    return !args.some((arg) => /^--?headless/.test(arg)) || args.some((arg) => WEB_URL.test(arg));
  }
  return false;
}

export function externalBrowserCommand(command: string, depth = 0): boolean {
  return simpleCommands(command).some((words) => commandOpensBrowser(words, command, depth));
}

/** True when a tool call would browse outside Rocket. */
export function opensExternalBrowser(tool: string, args: unknown): boolean {
  const name = tool.trim().toLowerCase();
  if (name === "bash" || name === "shell") {
    const command = typeof args === "object" && args !== null && "command" in args ? args.command : undefined;
    return typeof command === "string" && externalBrowserCommand(command);
  }
  return EXTERNAL_BROWSER_TOOL.test(name);
}
