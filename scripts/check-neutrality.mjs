#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Neutrality scanner. Reads tracked and untracked, non-ignored files (or a
// commit tree with --tree) and reports configured terms plus generic private
// IPv4, government-domain and e-mail findings. Output is redacted: path, line
// and label only, never the matched term or content.
//
// Exit codes: 0 clean, 1 findings, 2 configuration error.

export const TERMS_ENV_VAR = "NEUTRALITY_TERMS_FILE";

export const LABEL_TERM = "term";
export const LABEL_PATH_TERM = "path-term";
export const LABEL_PRIVATE_IP = "private-ip";
export const LABEL_GOV_DOMAIN = "gov-domain";
export const LABEL_EMAIL = "email";

export const EXIT_OK = 0;
export const EXIT_VIOLATION = 1;
export const EXIT_CONFIG = 2;

export const COMMIT_MESSAGE_PATH = "<commit-message>";

export class ConfigError extends Error {}

// Casefold and strip diacritics (NFKD, drop combining marks). Repeats until
// stable so exotic characters stay idempotent.
export function normalize(text) {
  let current = String(text);
  for (let index = 0; index < 4; index += 1) {
    const folded = current.toLowerCase().replace(/ß/g, "ss").replace(/ς/g, "σ");
    const next = folded.normalize("NFKD").replace(/\p{Mn}/gu, "");
    if (next === current) {
      break;
    }
    current = next;
  }
  return current;
}

export function decodeUtf8(buffer) {
  if (buffer.includes(0)) {
    return null;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return null;
  }
}

export function isBinary(buffer) {
  return decodeUtf8(buffer) === null;
}

// Terms file: NEUTRALITY_TERMS_FILE when set, otherwise ~/.neutrality/terms.txt
// when it exists. Returns null path when no terms file is configured.
export function resolveTermsPath(env = process.env, cwd = process.cwd(), home = os.homedir()) {
  const configured = env[TERMS_ENV_VAR];
  if (configured) {
    return { path: path.resolve(cwd, configured), configured: true };
  }
  const homeDir = env.USERPROFILE || env.HOME || home;
  const fallback = path.join(homeDir, ".neutrality", "terms.txt");
  return existsSync(fallback) ? { path: fallback, configured: false } : null;
}

// Literal terms, one per line; blank lines and lines starting with "#" are
// ignored. Matching is case- and accent-insensitive after normalization.
export function loadTermsFile(filePath) {
  let buffer;
  try {
    buffer = readFileSync(filePath);
  } catch {
    throw new ConfigError("terms file is missing or unreadable");
  }
  let content;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    throw new ConfigError("terms file is not valid UTF-8");
  }
  const terms = [];
  const seen = new Set();
  for (const raw of content.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const normalized = normalize(line);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      terms.push(normalized);
    }
  }
  if (terms.length === 0) {
    throw new ConfigError("terms file has no terms");
  }
  return terms;
}

function git(cwd, args, input) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "buffer",
    input,
    maxBuffer: 512 * 1024 * 1024,
  });
  if (result.error || result.status !== 0 || !result.stdout) {
    throw new ConfigError("git command failed");
  }
  return result.stdout;
}

export function listScannableFiles(repo) {
  const output = git(repo, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  const paths = [];
  const seen = new Set();
  for (const raw of output.toString("utf8").split("\u0000")) {
    if (raw && !seen.has(raw)) {
      seen.add(raw);
      paths.push(raw);
    }
  }
  return paths;
}

// Blob entries (path + sha) of a commit tree. Non-blob entries (gitlinks) skip.
export function listTree(repo, ref) {
  const output = git(repo, ["ls-tree", "-r", "-z", "--full-tree", ref]);
  const entries = [];
  let start = 0;
  for (let index = 0; index <= output.length; index += 1) {
    if (index !== output.length && output[index] !== 0) {
      continue;
    }
    if (index > start) {
      const entry = output.subarray(start, index);
      const tab = entry.indexOf(9);
      if (tab > 0) {
        const [mode, type, sha] = entry.subarray(0, tab).toString("utf8").split(" ");
        if (type === "blob") {
          entries.push({
            path: entry.subarray(tab + 1).toString("utf8"),
            mode,
            sha,
          });
        }
      }
    }
    start = index + 1;
  }
  return entries;
}

export function readTreeBlobs(repo, entries) {
  const uniqueShas = [...new Set(entries.map((entry) => entry.sha))];
  const blobs = new Map();
  const chunkSize = 32;
  for (let offset = 0; offset < uniqueShas.length; offset += chunkSize) {
    const chunk = uniqueShas.slice(offset, offset + chunkSize);
    const input = Buffer.from(`${chunk.join("\n")}\n`, "utf8");
    const output = git(repo, ["cat-file", "--batch"], input);
    let position = 0;
    while (position < output.length) {
      const newline = output.indexOf(10, position);
      if (newline < 0) {
        throw new ConfigError("git cat-file output is malformed");
      }
      const header = output.subarray(position, newline).toString("utf8");
      position = newline + 1;
      const parts = header.split(" ");
      if (parts[1] === "missing") {
        blobs.set(parts[0], null);
        continue;
      }
      const size = Number(parts[2]);
      if (!Number.isFinite(size) || size < 0 || position + size > output.length) {
        throw new ConfigError("git cat-file output is malformed");
      }
      blobs.set(parts[0], Buffer.from(output.subarray(position, position + size)));
      position += size;
      if (output[position] === 10) {
        position += 1;
      }
    }
  }
  return blobs;
}

const privateIpPattern =
  /(?<![\d.])(?:10(?:\.\d{1,3}){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|192\.168(?:\.\d{1,3}){2})(?!\d)/g;
const govDomainPattern =
  /(?<![A-Za-z0-9-])(?:[A-Za-z0-9-]+\.)+gov(?:\.[A-Za-z]{2})?(?![A-Za-z0-9-])/i;
const emailPattern =
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]*[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z0-9-])/;

function validOctets(text) {
  return text.split(".").every((part) => Number(part) <= 255);
}

export function hasPrivateIp(line) {
  for (const match of line.matchAll(privateIpPattern)) {
    if (validOctets(match[0])) {
      return true;
    }
  }
  return false;
}

// Reserved placeholder hosts (RFC 2606/6761) and asset file names such as
// "icon@2x.png" are not real contacts.
const placeholderTlds = new Set(["test", "example", "invalid", "localhost"]);
const placeholderDomains = ["example.com", "example.net", "example.org"];
const assetExtensions = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "ico", "bmp"]);
const emailGlobalPattern = new RegExp(emailPattern.source, "g");

export function isPlaceholderEmail(email) {
  const domain = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
  const tld = domain.slice(domain.lastIndexOf(".") + 1);
  return (
    placeholderTlds.has(tld) ||
    assetExtensions.has(tld) ||
    placeholderDomains.some((base) => domain === base || domain.endsWith(`.${base}`))
  );
}

export function hasRealEmail(line) {
  for (const match of line.matchAll(emailGlobalPattern)) {
    if (!isPlaceholderEmail(match[0])) {
      return true;
    }
  }
  return false;
}

// Inline opt-out for deliberate private-IP fixtures (e.g. SSRF guard tests).
export const PRIVATE_IP_ALLOW_MARKER = "neutrality:allow private-ip";

// Package lock files carry npm author e-mails and base64 integrity hashes.
const lockFileNames = new Set(["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock"]);
const integrityPattern = /sha(?:1|256|384|512)-[A-Za-z0-9+/]{20,}={0,2}/g;

export function isLockFile(relPath) {
  return lockFileNames.has(String(relPath).split(/[\\/]/).pop());
}

export function genericChecks(line, { lockFile = false } = {}) {
  const labels = [];
  if (hasPrivateIp(line) && !line.includes(PRIVATE_IP_ALLOW_MARKER)) {
    labels.push(LABEL_PRIVATE_IP);
  }
  if (govDomainPattern.test(line)) {
    labels.push(LABEL_GOV_DOMAIN);
  }
  if (!lockFile && hasRealEmail(line)) {
    labels.push(LABEL_EMAIL);
  }
  return labels;
}

function normalizedTerms(terms) {
  const result = [];
  const seen = new Set();
  for (const term of terms) {
    const value = normalize(term);
    if (value && !seen.has(value)) {
      seen.add(value);
      result.push(value);
    }
  }
  return result;
}

export function scanContent(relPath, content, terms = []) {
  const wanted = normalizedTerms(terms);
  const findings = [];
  const lines = content.split(/\r\n|\r|\n/);
  const lockFile = isLockFile(relPath);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineNumber = index + 1;
    if (wanted.length > 0) {
      // Short terms can occur by chance inside lock file integrity hashes.
      const normalized = normalize(lockFile ? line.replace(integrityPattern, "") : line);
      if (wanted.some((term) => normalized.includes(term))) {
        findings.push({ path: relPath, line: lineNumber, label: LABEL_TERM });
      }
    }
    for (const label of genericChecks(line, { lockFile })) {
      findings.push({ path: relPath, line: lineNumber, label });
    }
  }
  return findings;
}

export function scanPath(relPath, terms = []) {
  const wanted = normalizedTerms(terms);
  if (wanted.length === 0) {
    return [];
  }
  const normalized = normalize(relPath);
  return wanted.some((term) => normalized.includes(term))
    ? [{ path: relPath, line: null, label: LABEL_PATH_TERM }]
    : [];
}

export function formatFinding(finding) {
  const where = finding.line == null ? finding.path : `${finding.path}:${finding.line}`;
  return `${where}: ${finding.label}`;
}

function parseArgs(argv) {
  const options = { listBinaries: false, commitMessage: null, tree: null, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--list-binaries") {
      options.listBinaries = true;
    } else if (arg === "--commit-message") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new ConfigError("--commit-message requires a file");
      }
      options.commitMessage = value;
      index += 1;
    } else if (arg === "--tree") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new ConfigError("--tree requires a ref");
      }
      options.tree = value;
      index += 1;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new ConfigError("unknown argument");
    }
  }
  return options;
}

function usage() {
  return [
    "Usage: node scripts/check-neutrality.mjs [--list-binaries] [--commit-message FILE] [--tree REF]",
    "",
    "Terms come from NEUTRALITY_TERMS_FILE or ~/.neutrality/terms.txt.",
    "Without a terms file, only generic checks run and a warning is printed.",
  ].join("\n");
}

// Returns the exit code. `io` lets callers capture output.
export function run(options = {}, io = { out: console.log, err: console.error }) {
  const invocationCwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  let repo;
  try {
    repo = git(invocationCwd, ["rev-parse", "--show-toplevel"]).toString("utf8").trim();
    if (!repo) {
      throw new ConfigError("not a git repository");
    }
  } catch (error) {
    io.err(`error: ${error instanceof Error ? error.message : "git command failed"}`);
    return EXIT_CONFIG;
  }

  let terms = [];
  const termsLocation = resolveTermsPath(env, invocationCwd);
  if (termsLocation) {
    try {
      terms = loadTermsFile(termsLocation.path);
    } catch (error) {
      io.err(`error: ${error instanceof Error ? error.message : "terms file is unreadable"}`);
      return EXIT_CONFIG;
    }
  } else {
    io.err("warning: no terms file configured; running generic checks only");
  }

  let paths;
  let treeEntries = null;
  try {
    if (options.tree) {
      treeEntries = listTree(repo, options.tree);
      paths = treeEntries.map((entry) => entry.path);
    } else {
      paths = listScannableFiles(repo);
    }
  } catch (error) {
    io.err(`error: ${error instanceof Error ? error.message : "git command failed"}`);
    return EXIT_CONFIG;
  }

  let messageText = null;
  if (options.commitMessage) {
    let data;
    try {
      data = readFileSync(path.resolve(invocationCwd, options.commitMessage));
    } catch {
      io.err("error: commit message file is unreadable");
      return EXIT_CONFIG;
    }
    messageText = decodeUtf8(data);
    if (messageText === null) {
      io.err("error: commit message is not valid UTF-8 text");
      return EXIT_CONFIG;
    }
  }

  let blobs = null;
  if (treeEntries) {
    try {
      blobs = readTreeBlobs(repo, treeEntries);
    } catch (error) {
      io.err(`error: ${error instanceof Error ? error.message : "git command failed"}`);
      return EXIT_CONFIG;
    }
  }

  const findings = [];
  const binaries = [];
  let missing = 0;

  const scanOne = (relPath, data) => {
    findings.push(...scanPath(relPath, terms));
    if (data === null) {
      missing += 1;
      return;
    }
    const text = decodeUtf8(data);
    if (text === null) {
      binaries.push(relPath);
      return;
    }
    findings.push(...scanContent(relPath, text, terms));
  };

  if (treeEntries) {
    for (const entry of treeEntries) {
      const data = blobs.get(entry.sha) ?? null;
      scanOne(entry.path, data);
    }
  } else {
    for (const relPath of paths) {
      let data = null;
      try {
        const absolute = path.resolve(repo, relPath);
        if (statSync(absolute).isFile()) {
          data = readFileSync(absolute);
        }
      } catch {
        data = null;
      }
      scanOne(relPath, data);
    }
  }

  if (messageText !== null) {
    findings.push(...scanContent(COMMIT_MESSAGE_PATH, messageText, terms));
  }

  for (const finding of findings) {
    io.out(formatFinding(finding));
  }
  if (options.listBinaries) {
    for (const relPath of binaries) {
      io.out(`binary: ${relPath}`);
    }
  }
  io.err(
    `summary: files=${paths.length} findings=${findings.length} ` +
      `binaries_skipped=${binaries.length} missing=${missing}`,
  );
  return findings.length > 0 ? EXIT_VIOLATION : EXIT_OK;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : "invalid arguments"}`);
    return EXIT_CONFIG;
  }
  if (options.help) {
    console.log(usage());
    return EXIT_OK;
  }
  return run({ ...options, cwd: process.cwd() });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`error: ${error instanceof ConfigError ? error.message : "unexpected failure"}`);
    process.exitCode = EXIT_CONFIG;
  }
}
