// Ausência de legado (spec rocket-independence, tarefa 1.17; requisitos 1.2, 3.4, 5.4, 8.1).
// Falha se o código voltar a procurar banco externo, copiá-lo com VACUUM INTO, ler
// ~/.claude e ~/.agents, ou ler a configuração global do OpenCode, o bootstrap ou o
// sentinela do reset fora das pastas do Rocket (tarefa 1.18).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(here, "..");
const repo = path.resolve(desktop, "..", "..");
const roots = [
  path.join(desktop, "electron"),
  path.join(desktop, "scripts"),
  path.join(repo, "apps", "server", "src"),
  path.join(repo, "packages", "paths"),
];
const SOURCE = /\.(mjs|cjs|js|ts|tsx)$/;
const SKIP_DIRS = new Set(["node_modules", "dist", "test", "__snapshots__"]);

function listSources(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) listSources(full, out);
    } else if (SOURCE.test(entry.name) && !/\.(test|spec|property\.test)\.[^.]+$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const files = roots.flatMap((root) => listSources(root)).filter((f) => !f.endsWith("engine-test-harness.mjs"));
const rel = (file) => path.relative(repo, file).split(path.sep).join("/");

test("a varredura encontra os arquivos esperados", () => {
  const names = files.map(rel);
  assert.ok(names.includes("apps/desktop/electron/opencode-db.mjs"));
  assert.ok(names.includes("apps/desktop/electron/main.mjs"));
  assert.ok(names.includes("apps/server/src/engine-env.ts"));
});

test("opencodeDbCandidates não existe mais (nem em @openwork/paths, nem em quem o usava)", () => {
  const offenders = files.filter((f) => fs.readFileSync(f, "utf8").includes("opencodeDbCandidates")).map(rel);
  assert.deepEqual(offenders, []);
  assert.ok(!fs.existsSync(path.join(repo, "apps", "server", "src", "sandbox-legacy-sessions.ts")));
});

// A configuração global do OpenCode e as credenciais externas só podem ser lidas por
// @openwork/paths (que as define); o desktop e o servidor usam paths.engine.config.
const EXTERNAL_OPENCODE_PATH_HELPERS = [
  "globalOpencodeConfigDir",
  "resolveGlobalOpencodeConfigPath",
  "opencodeDataDirs",
  "opencodeCacheDirs",
  "legacyDesktopBootstrapPath",
];
test("desktop e servidor não leem a configuração global externa do OpenCode", () => {
  const offenders = files
    .filter((f) => !rel(f).startsWith("packages/paths/"))
    .flatMap((f) => {
      const source = fs.readFileSync(f, "utf8");
      return EXTERNAL_OPENCODE_PATH_HELPERS.filter((name) => source.includes(name)).map((name) => `${rel(f)}: ${name}`);
    });
  assert.deepEqual(offenders, []);
});

test("main.mjs: a raiz global do OpenCode vem de paths.engine.config", () => {
  const source = fs.readFileSync(path.join(desktop, "electron", "main.mjs"), "utf8");
  const start = source.indexOf("function globalOpencodeRoot()");
  assert.ok(start >= 0, "globalOpencodeRoot deve existir");
  const body = source.slice(start, source.indexOf("\n}", start));
  assert.match(body, /engine\.config/);
  assert.doesNotMatch(body, /OPENCODE_CONFIG_DIR|XDG_CONFIG_HOME|homedir|["'/\\]\.config/);
});


test("o bootstrap e o sentinela do reset não vêm de pastas do OpenWork", () => {
  const nuke = fs.readFileSync(path.join(desktop, "electron", "nuke.mjs"), "utf8");
  assert.match(nuke, /resetSentinelDir/);
  assert.doesNotMatch(nuke, /legacyDesktopBootstrapPath|desktopConfigHome|"openwork"/);
  const store = fs.readFileSync(path.join(desktop, "electron", "workspace-store.mjs"), "utf8");
  assert.doesNotMatch(store, /legacyDesktopBootstrapPath|LEGACY_DESKTOP_BOOTSTRAP_PATH/);
  const paths = fs.readFileSync(path.join(repo, "packages", "paths", "index.mjs"), "utf8");
  const start = paths.indexOf("export function desktopBootstrapPath");
  assert.ok(start >= 0);
  const body = paths.slice(start, paths.indexOf("\nexport function", start + 10));
  assert.doesNotMatch(body, /"openwork"|XDG_CONFIG_HOME|LOCALAPPDATA/);
});

// Tarefa 2.3 (requisitos 5.4, 10.1, 10.4): a migração Tauri → Electron saiu.
test("a migração Tauri → Electron não existe mais", () => {
  const appSources = [
    path.join(repo, "apps", "app", "vite.config.ts"),
    ...listSources(path.join(repo, "apps", "app", "src")),
  ];
  const offenders = [...files, ...appSources]
    .flatMap((f) => {
      const source = fs.readFileSync(f, "utf8");
      return ["loadMigrationReleaseEnv", "registerMigrationIpc", "ingestMigrationSnapshotOnElectronBoot", "openwork:migration:"]
        .filter((name) => source.includes(name))
        .map((name) => `${rel(f)}: ${name}`);
    });
  assert.deepEqual(offenders, []);
  assert.ok(!fs.existsSync(path.join(desktop, "electron", "migration.mjs")));
  assert.ok(!fs.existsSync(path.join(repo, "apps", "app", "src", "app", "lib", "migration.ts")));
});

// Tarefa 3.4 (requisitos 5.1, 5.4): o estado do workspace não é importado de arquivos antigos.
test("não há importação de workspace-state.json antigo", () => {
  const offenders = files
    .filter((f) => /migrateLegacyElectronWorkspaceState|legacyElectronWorkspaceStatePath/.test(fs.readFileSync(f, "utf8")))
    .map(rel);
  assert.deepEqual(offenders, []);
});

test("não há cópia de banco com VACUUM INTO", () => {
  const offenders = files.filter((f) => /VACUUM\s+INTO/i.test(fs.readFileSync(f, "utf8"))).map(rel);
  assert.deepEqual(offenders, []);
});

test("opencode-db.mjs não aceita OPENCODE_DB herdado nem caminhos de outras ferramentas", () => {
  const source = fs.readFileSync(path.join(desktop, "electron", "opencode-db.mjs"), "utf8");
  assert.doesNotMatch(source, /process\.env\.OPENCODE_DB|env\.OPENCODE_DB/);
  assert.doesNotMatch(source, /\.local["',\s/\\]+share|XDG_DATA_HOME|homedir\(/);
});

test("main.mjs não lê ~/.claude nem ~/.agents", () => {
  const source = fs.readFileSync(path.join(desktop, "electron", "main.mjs"), "utf8");
  assert.doesNotMatch(source, /["'`/\\]\.agents["'`/\\]|["']\.agents["']/, "referência a .agents");
  // Nenhuma linha que combine a pasta pessoal do usuário com .claude.
  const homeClaude = source
    .split(/\r?\n/)
    .map((line, index) => ({ line, n: index + 1 }))
    .filter(({ line }) => line.includes(".claude") && /homedir|userHome|USERPROFILE|process\.env\.HOME|\bhomeDir\b/.test(line));
  assert.deepEqual(homeClaude, []);
  // As raízes globais de skills não incluem .claude nem .agents.
  const start = source.indexOf("async function collectGlobalSkillRoots");
  assert.ok(start >= 0, "collectGlobalSkillRoots deve existir");
  const body = source.slice(start, source.indexOf("\nasync function collectSkillRoots", start));
  assert.doesNotMatch(body, /\.claude|\.agents|homedir/);
});

// Tarefa 4.2 (requisitos 6.1, 6.4, 6.5): o Rocket guarda a configuração do workspace em
// `.rocket/` e nunca cria nem lê `.opencode/` ou `.claude/` dentro do workspace.
// Exceções: `externalRoots` em packages/paths/rocket-paths.mjs (lista o que o Rocket NÃO
// pode tocar) e linhas que partem da pasta pessoal do usuário (skills globais).
test("o código não cria nem lê .opencode/ ou .claude/ no workspace", () => {
  const workspaceRoots = [
    ...files,
    ...listSources(path.join(repo, "apps", "app", "src")),
    ...listSources(path.join(repo, "apps", "app", "scripts")),
  ];
  const EXTERNAL_DIR = /(?:^|["'`\s(\/\\,])\.(?:opencode|claude)(?![\w-])/;
  const HOME_ROOTED = /homedir\(|globalClaude|\bhome\(/;
  // Uso declarativo permitido (tarefa 4.5): a lista de exclusão da exportação cita essas
  // pastas para NÃO exportá-las. Só vale neste arquivo e só na declaração do Set de nomes;
  // qualquer outra linha que cite as pastas (criar, ler, juntar caminhos) continua falhando.
  const DECLARATIVE_EXCLUSIONS = {
    "apps/desktop/electron/workspace-archive.mjs": /^\s*const EXTERNAL_CONFIG_DIRS = new Set\(\[(\s*"\.[a-z]+"\s*,?)+\]\);\s*$/,
  };
  const isDeclarative = (file, line) => DECLARATIVE_EXCLUSIONS[rel(file)]?.test(line) ?? false;
  const offenders = workspaceRoots
    .filter((file) => rel(file) !== "packages/paths/rocket-paths.mjs")
    .flatMap((file) =>
      fs
        .readFileSync(file, "utf8")
        .split(/\r?\n/)
        .map((line, index) => ({ line, n: index + 1 }))
        .filter(({ line }) => EXTERNAL_DIR.test(line) && !HOME_ROOTED.test(line) && !isDeclarative(file, line))
        .map(({ n }) => `${rel(file)}:${n}`),
    );
  assert.deepEqual(offenders, []);
});
test("a pasta do Rocket no workspace é .rocket/ e criar workspace não cria .opencode/", () => {
  const store = fs.readFileSync(path.join(desktop, "electron", "workspace-store.mjs"), "utf8");
  assert.doesNotMatch(store, /\.opencode|\.claude/);
  assert.match(store, /rocketWorkspacePaths/);
  const main = fs.readFileSync(path.join(desktop, "electron", "main.mjs"), "utf8");
  const start = main.indexOf("async function collectProjectSkillRoots");
  assert.ok(start >= 0, "collectProjectSkillRoots deve existir");
  const body = main.slice(start, main.indexOf("\nasync function collectGlobalSkillRoots", start));
  assert.match(body, /rocketWorkspacePaths/);
  assert.doesNotMatch(body, /\.opencode|\.claude|"skill"/);
});

// Tarefa 4.7 (requisitos 6.3, 6.4): nenhuma tela grava nem lê o `opencode.json` do workspace. O escopo
// "project" ainda existe na assinatura por compatibilidade, mas o app só pede "global".
test("o app não lê nem grava a configuração do motor com escopo project", () => {
  const offenders = listSources(path.join(repo, "apps", "app", "src"))
    .filter((f) => !f.includes(`${path.sep}i18n${path.sep}`))
    .flatMap((file) =>
      fs
        .readFileSync(file, "utf8")
        .split(/\r?\n/)
        .map((line, index) => ({ line, n: index + 1 }))
        .filter(({ line }) => /(read|write)OpencodeConfig(File)?\(\s*(\w+,\s*)?"project"/.test(line) || /(upsertMcpInConfig|setMcpEnabledInConfig)\(\s*"project"/.test(line))
        .map(({ n }) => `${rel(file)}:${n}`),
    );
  assert.deepEqual(offenders, []);
});

test("servidor e pacote de caminhos não resolvem opencode.json dentro do workspace", () => {
  const offenders = [...files]
    .filter((f) => /workspaceOpencodeConfigCandidates|resolveWorkspaceOpencodeConfigPath|opencodeConfigPath\(/.test(fs.readFileSync(f, "utf8")))
    .map(rel);
  assert.deepEqual(offenders, []);
});