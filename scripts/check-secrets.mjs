import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Secret scanner. Fails when a tracked or untracked, non-ignored file is a
// certificate/key file by extension (secret:cert-file) or contains a PEM
// private key block (secret:private-key), contains a private-network IPv4
// address (secret:private-ip) or matches a pattern from the untracked
// `.scan-local.txt` (secret:local-pattern). The only allowlist is a fixed list of
// test files exempt from secret:private-ip (they test private-address handling).
// Private-key and cert-file rules are never allowlisted. Other docs and tests use
// the reserved example ranges 192.0.2.x, 198.51.100.x, 203.0.113.x.
// Output is redacted: path, line and rule, never the matched value.

export const PRIVATE_KEY_RULE = "secret:private-key";
export const CERT_FILE_RULE = "secret:cert-file";
export const PRIVATE_IP_RULE = "secret:private-ip";
export const LOCAL_PATTERN_RULE = "secret:local-pattern";
export const LOCAL_PATTERNS_FILE = ".scan-local.txt";

// Test files that exercise private-address handling. Exempt from secret:private-ip only.
export const PRIVATE_IP_ALLOWLIST = [
  "apps/app/tests/provider-origin.test.ts",
  "apps/server/src/extensions/google-workspace.test.ts",
  "apps/server/src/local-managed-mcp-url-guard.test.ts",
  "packages/sandbox-microsandbox/src/provider.test.ts",
];

function isPrivateIpAllowlisted(relPath) {
  return PRIVATE_IP_ALLOWLIST.includes(String(relPath).replace(/\\/g, "/"));
}

// 10/8, 172.16/12 and 192.168/16. Octets are range-checked in hasPrivateIp.
const privateIpPattern =
  /(?<![\d.])(?:10(?:\.\d{1,3}){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|192\.168(?:\.\d{1,3}){2})(?!\d)/g;

export function hasPrivateIp(line) {
  for (const match of line.matchAll(privateIpPattern)) {
    if (match[0].split(".").every((part) => Number(part) <= 255)) {
      return true;
    }
  }
  return false;
}

// Built so this file does not match itself.
const privateKeyPattern = /-{5}BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-{5}/;
const certFileExtensions = [".key", ".pem", ".crt", ".cer", ".p12", ".pfx", ".csr"];

const repoRoot = fileURLToPath(new URL("../", import.meta.url));

export function scanCertFile(relPath) {
  const lower = String(relPath).replace(/\\/g, "/").toLowerCase();
  return certFileExtensions.some((ext) => lower.endsWith(ext))
    ? [{ path: relPath, rule: CERT_FILE_RULE }]
    : [];
}

// Institution-specific patterns from the untracked `.scan-local.txt` at the repo
// root: one regex or literal per line, "#" for comments, case-insensitive. A line
// that is not a valid regex is matched as a literal. Missing file: no patterns.
export function loadLocalPatterns(root = repoRoot) {
  const file = path.join(root, LOCAL_PATTERNS_FILE);
  if (!existsSync(file)) {
    return [];
  }
  const patterns = [];
  for (const raw of readFileSync(file, "utf8").split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    try {
      patterns.push(new RegExp(line, "i"));
    } catch {
      patterns.push(new RegExp(line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
    }
  }
  return patterns;
}

export function scanText(relPath, content, localPatterns = []) {
  const findings = [];
  const lines = content.split(/\r\n|\r|\n/);
  for (let index = 0; index < lines.length; index += 1) {
    if (privateKeyPattern.test(lines[index])) {
      findings.push({ path: relPath, line: index + 1, rule: PRIVATE_KEY_RULE });
    }
    if (hasPrivateIp(lines[index]) && !isPrivateIpAllowlisted(relPath)) {
      findings.push({ path: relPath, line: index + 1, rule: PRIVATE_IP_RULE });
    }
    if (localPatterns.some((pattern) => pattern.test(lines[index]))) {
      findings.push({ path: relPath, line: index + 1, rule: LOCAL_PATTERN_RULE });
    }
  }
  return findings;
}

export function formatFinding(finding) {
  const where = finding.line == null ? finding.path : `${finding.path}:${finding.line}`;
  return `${where} rule=${finding.rule}`;
}

export function listScannableFiles(cwd = repoRoot) {
  const output = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd,
    encoding: "buffer",
    maxBuffer: 256 * 1024 * 1024,
  }).toString("utf8");
  return [...new Set(output.split("\u0000").filter(Boolean))];
}

// Returns the exit code. `io` lets callers capture output.
export function run(options = {}, io = { out: console.log, err: console.error }) {
  const cwd = options.cwd ?? repoRoot;
  const localPatterns = options.localPatterns ?? loadLocalPatterns(cwd);
  const findings = [];
  let scanned = 0;
  for (const relPath of listScannableFiles(cwd)) {
    const absolute = path.resolve(cwd, relPath);
    let buffer;
    try {
      if (!statSync(absolute).isFile()) {
        continue;
      }
      buffer = readFileSync(absolute);
    } catch {
      continue; // deleted in the working tree, or unreadable
    }
    findings.push(...scanCertFile(relPath));
    if (buffer.includes(0)) {
      continue; // binary
    }
    scanned += 1;
    findings.push(...scanText(relPath, buffer.toString("utf8"), localPatterns));
  }
  for (const finding of findings) {
    io.out(formatFinding(finding));
  }
  if (findings.length > 0) {
    io.err(`check-secrets: ${findings.length} finding(s) in ${new Set(findings.map((f) => f.path)).size} file(s).`);
    return 1;
  }
  io.out(`check-secrets: OK. Scanned ${scanned} file(s).`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    process.exitCode = run({ cwd: process.cwd() });
  } catch (error) {
    console.error(`check-secrets: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
