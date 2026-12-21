import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { afterEach } from "node:test";
import { fileURLToPath } from "node:url";

import {
  EXIT_CONFIG,
  EXIT_OK,
  EXIT_VIOLATION,
  LABEL_EMAIL,
  LABEL_GOV_DOMAIN,
  LABEL_PATH_TERM,
  LABEL_PRIVATE_IP,
  LABEL_TERM,
  formatFinding,
  genericChecks,
  loadTermsFile,
  normalize,
  scanContent,
  scanPath,
} from "./check-neutrality.mjs";

const SCRIPT = fileURLToPath(new URL("./check-neutrality.mjs", import.meta.url));
const tempDirs = [];

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function tempDir(prefix = "neutrality-test-") {
  const directory = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(directory);
  return directory;
}

function git(repo, ...args) {
  const result = spawnSync(
    "git",
    ["-c", "user.name=t", "-c", `user.email=${["t", "t"].join("@")}`, ...args],
    { cwd: repo, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function makeRepo(files = {}) {
  const repo = tempDir("neutrality-repo-");
  git(repo, "init", "-q");
  for (const [relativePath, content] of Object.entries(files)) {
    const absolute = path.join(repo, relativePath);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  }
  return repo;
}

function writeTerms(term, extra = "") {
  const directory = tempDir("neutrality-home-");
  const file = path.join(directory, "terms.txt");
  writeFileSync(file, `# synthetic\n\n${term}\n${extra}`);
  return { home: directory, file };
}

function scan(repo, { args = [], termsFile = null, home = null, env = {} } = {}) {
  const childEnv = { ...process.env };
  delete childEnv.NEUTRALITY_TERMS_FILE;
  if (termsFile) {
    childEnv.NEUTRALITY_TERMS_FILE = termsFile;
  }
  const isolatedHome = home ?? tempDir("neutrality-home-clean-");
  childEnv.HOME = isolatedHome;
  childEnv.USERPROFILE = isolatedHome;
  Object.assign(childEnv, env);
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: repo,
    encoding: "utf8",
    env: childEnv,
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

function joinIp(a, b, c, d) {
  return [a, b, c, d].join(".");
}

function joinEmail(user, domainParts) {
  return [user, domainParts.join(".")].join("@");
}

function joinDomain(labels) {
  return labels.join(".");
}

test("normalize ignores case and accents", () => {
  assert.equal(normalize("Instituição AÇAÍ"), normalize("instituicao acai"));
  assert.equal(normalize("Straße"), "strasse");
  const term = "zqação";
  const findings = scanContent("x.txt", "ok\nZQACAO no texto\n", [term]);
  assert.deepEqual(findings, [{ path: "x.txt", line: 2, label: LABEL_TERM }]);
});

test("terms are literal: regular expression characters are not interpreted", () => {
  const term = "zq.a[b]+";
  assert.deepEqual(scanContent("x.txt", "zqa b\n", [term]), []);
  assert.deepEqual(scanContent("x.txt", "ZQ.A[B]+ aqui\n", [term]), [
    { path: "x.txt", line: 1, label: LABEL_TERM },
  ]);
});

test("invalid private IPv4 octets are not reported", () => {
  for (const valid of [
    joinIp(10, 0, 0, 1),
    joinIp(10, 255, 255, 255),
    joinIp(172, 16, 0, 1),
    joinIp(172, 31, 255, 254),
    joinIp(192, 168, 1, 1),
  ]) {
    assert.ok(genericChecks(`host ${valid}`).includes(LABEL_PRIVATE_IP), valid);
  }
  for (const invalid of [
    joinIp(10, 300, 1, 1),
    joinIp(172, 16, 999, 1),
    joinIp(192, 168, 256, 1),
    joinIp(172, 15, 0, 1),
    joinIp(172, 32, 0, 1),
    joinIp(192, 0, 2, 10),
  ]) {
    assert.ok(!genericChecks(`host ${invalid}`).includes(LABEL_PRIVATE_IP), invalid);
  }
});

test("government domains and e-mail addresses are reported generically", () => {
  const gov = joinDomain(["portal", "exemplo", "gov"]);
  const govCountry = joinDomain(["portal", "exemplo", "gov", "br"]);
  const email = joinEmail("pessoa", ["exemplo", "com"]);
  assert.ok(genericChecks(`site ${gov}`).includes(LABEL_GOV_DOMAIN));
  assert.ok(genericChecks(`site ${govCountry}`).includes(LABEL_GOV_DOMAIN));
  assert.ok(genericChecks(`contato ${email}`).includes(LABEL_EMAIL));
  assert.ok(!genericChecks(`site ${joinDomain(["exemplo", "com"])}`).includes(LABEL_GOV_DOMAIN));
});

test("placeholder e-mail hosts and asset names are not reported, real hosts still are", () => {
  for (const host of [["example", "com"], ["sub", "example", "org"], ["acme", "test"], ["x", "example"], ["a", "invalid"]]) {
    assert.ok(!genericChecks(`c ${joinEmail("pessoa", host)}`).includes(LABEL_EMAIL), host.join("."));
  }
  assert.ok(!genericChecks("path icons/128x128@2x.png").includes(LABEL_EMAIL));
  assert.ok(genericChecks(`c ${joinEmail("pessoa", ["acme", "com"])}`).includes(LABEL_EMAIL));
  // A real address next to a placeholder is still reported.
  const mixed = `${joinEmail("a", ["example", "com"])} ${joinEmail("b", ["empresa", "com"])}`;
  assert.ok(genericChecks(mixed).includes(LABEL_EMAIL));
});

test("private-IP inline marker only silences its own line", () => {
  const ip = joinIp(10, 0, 0, 5);
  assert.ok(!genericChecks(`x("${ip}"); // neutrality:allow private-ip`).includes(LABEL_PRIVATE_IP));
  assert.ok(genericChecks(`x("${ip}");`).includes(LABEL_PRIVATE_IP));
});

test("lock files ignore author e-mails and integrity-hash term matches, other files do not", () => {
  const term = "zqab";
  const hash = `sha512-AAAAAAAAAAAAAAAA${term}BBBBBBBBBBBBBBBBBBBB==`;
  const lockLine = `  resolution: {integrity: ${hash}}\n  author: ${joinEmail("dev", ["autor", "me"])}\n`;
  assert.deepEqual(scanContent("pnpm-lock.yaml", lockLine, [term]), []);
  assert.deepEqual(scanContent("sub/pnpm-lock.yaml", lockLine, [term]), []);
  assert.equal(scanContent("notes.txt", lockLine, [term]).length, 2);
  assert.equal(scanContent("pnpm-lock.yaml", `name: ${term}\n`, [term]).length, 1);
});

test("path-term is reported on the path, without a line number", () => {
  const term = "zqneutralterm";
  assert.deepEqual(scanPath(`dir/${term}-file.txt`, [term]), [
    { path: `dir/${term}-file.txt`, line: null, label: LABEL_PATH_TERM },
  ]);
  assert.equal(formatFinding({ path: "a.txt", line: null, label: LABEL_PATH_TERM }), "a.txt: path-term");
});

test("loadTermsFile ignores comments and blank lines, and rejects empty lists", () => {
  const workspace = tempDir("neutrality-terms-");
  const file = path.join(workspace, "terms.txt");
  writeFileSync(file, "# comment\n\n  zqterm  \n");
  assert.deepEqual(loadTermsFile(file), ["zqterm"]);
  writeFileSync(file, "# only comments\n\n");
  assert.throws(() => loadTermsFile(file), /has no terms/);
});

test("CLI exits 0 when clean and 1 with redacted output on findings", () => {
  const term = "zqsegredo";
  const terms = writeTerms(term);
  const repo = makeRepo({ "a.txt": "linha limpa\n" });
  const clean = scan(repo, { termsFile: terms.file });
  assert.equal(clean.code, EXIT_OK);
  assert.equal(clean.out, "");
  assert.match(clean.err, /findings=0/);

  writeFileSync(path.join(repo, "a.txt"), `ok\ncontém ${term.toUpperCase()} aqui\n`);
  const dirty = scan(repo, { termsFile: terms.file });
  assert.equal(dirty.code, EXIT_VIOLATION);
  assert.deepEqual(dirty.out.split("\n").filter(Boolean), ["a.txt:2: term"]);
  assert.ok(!(dirty.out + dirty.err).toLowerCase().includes(term));
  assert.ok(!(dirty.out + dirty.err).includes("contém"));
});

test("configuration errors exit 2 without echoing terms file contents", () => {
  const term = "zqsegredo";
  const repo = makeRepo({ "a.txt": "limpo\n" });
  const missing = scan(repo, { termsFile: path.join(repo, "absent.txt") });
  assert.equal(missing.code, EXIT_CONFIG);
  assert.equal(missing.out, "");
  assert.match(missing.err, /error:/);

  const invalidFile = path.join(tempDir("neutrality-invalid-"), "terms.txt");
  writeFileSync(invalidFile, Buffer.concat([Buffer.from(`${term}\n`), Buffer.from([0xff, 0xfe])]));
  const invalid = scan(repo, { termsFile: invalidFile });
  assert.equal(invalid.code, EXIT_CONFIG);
  assert.ok(!(invalid.out + invalid.err).toLowerCase().includes(term));

  const emptyFile = path.join(tempDir("neutrality-empty-"), "terms.txt");
  writeFileSync(emptyFile, `# ${term}\n\n`);
  const empty = scan(repo, { termsFile: emptyFile });
  assert.equal(empty.code, EXIT_CONFIG);
  assert.ok(!(empty.out + empty.err).toLowerCase().includes(term));
});

test("without a terms file, only generic checks run with a warning", () => {
  const repo = makeRepo({ "a.txt": "limpo\n" });
  const clean = scan(repo);
  assert.equal(clean.code, EXIT_OK);
  assert.match(clean.err, /warning: no terms file configured/);

  const email = joinEmail("pessoa", ["exemplo", "com"]);
  writeFileSync(path.join(repo, "a.txt"), `contato ${email}\n`);
  const dirty = scan(repo);
  assert.equal(dirty.code, EXIT_VIOLATION);
  assert.deepEqual(dirty.out.split("\n").filter(Boolean), ["a.txt:1: email"]);
  assert.ok(!dirty.out.includes(email));
});

test("binary files are skipped and listed with --list-binaries", () => {
  const term = "zqsegredo";
  const terms = writeTerms(term);
  const repo = makeRepo({
    "a.txt": "limpo\n",
    "nul.bin": Buffer.concat([Buffer.from(term), Buffer.from([0])]),
    "invalid.bin": Buffer.from([0xff, 0xfe, 0xfd]),
  });
  const result = scan(repo, { termsFile: terms.file, args: ["--list-binaries"] });
  assert.equal(result.code, EXIT_OK);
  assert.deepEqual(result.out.split("\n").filter(Boolean), [
    "binary: invalid.bin",
    "binary: nul.bin",
  ]);
  assert.match(result.err, /binaries_skipped=2/);
});

test("--tree scans committed content instead of the working tree", () => {
  const term = "zqsegredo";
  const terms = writeTerms(term);
  const repo = makeRepo({ "a.txt": `${term}\n` });
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  writeFileSync(path.join(repo, "a.txt"), "limpo\n");

  const tree = scan(repo, { termsFile: terms.file, args: ["--tree", "HEAD"] });
  assert.equal(tree.code, EXIT_VIOLATION);
  assert.deepEqual(tree.out.split("\n").filter(Boolean), ["a.txt:1: term"]);
  assert.ok(!(tree.out + tree.err).toLowerCase().includes(term));

  const working = scan(repo, { termsFile: terms.file });
  assert.equal(working.code, EXIT_OK);
  const badRef = scan(repo, { termsFile: terms.file, args: ["--tree", "no-such-ref"] });
  assert.equal(badRef.code, EXIT_CONFIG);
});

test("--commit-message scans the message file and rejects unreadable or binary files", () => {
  const term = "zqsegredo";
  const terms = writeTerms(term);
  const repo = makeRepo({ "a.txt": "limpo\n" });
  const outside = tempDir("neutrality-message-");
  const dirty = path.join(outside, "dirty.txt");
  writeFileSync(dirty, `assunto\n\nfala de ${term}\n`);
  const clean = path.join(outside, "clean.txt");
  writeFileSync(clean, "assunto\n\ncorpo\n");
  const binary = path.join(outside, "binary.txt");
  writeFileSync(binary, Buffer.from([0xff, 0x00]));

  const dirtyResult = scan(repo, { termsFile: terms.file, args: ["--commit-message", dirty] });
  assert.equal(dirtyResult.code, EXIT_VIOLATION);
  assert.deepEqual(dirtyResult.out.split("\n").filter(Boolean), ["<commit-message>:3: term"]);
  assert.ok(!(dirtyResult.out + dirtyResult.err).toLowerCase().includes(term));

  assert.equal(scan(repo, { termsFile: terms.file, args: ["--commit-message", clean] }).code, EXIT_OK);
  assert.equal(
    scan(repo, { termsFile: terms.file, args: ["--commit-message", path.join(outside, "absent.txt")] }).code,
    EXIT_CONFIG,
  );
  assert.equal(
    scan(repo, { termsFile: terms.file, args: ["--commit-message", binary] }).code,
    EXIT_CONFIG,
  );
});
