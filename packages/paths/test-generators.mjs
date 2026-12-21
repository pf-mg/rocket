// Geradores fast-check compartilhados pelos testes de propriedade do servidor
// (bun test) e do desktop (node --test). Recebe a instância de `fast-check`
// do pacote chamador, pois a biblioteca é devDependency só desses dois apps.
//
//   import fc from "fast-check";
//   import { createGenerators } from "@openwork/paths/test-generators";
//   const gen = createGenerators(fc);

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const ENV_KEYS = Object.freeze([
  "HOME",
  "USERPROFILE",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "OPENCODE_CONFIG",
  "OPENCODE_CONFIG_DIR",
  "OPENCODE_CONFIG_CONTENT",
  "OPENCODE_DB",
  "OPENCODE_TEST_HOME",
  "OPENCODE_TEST_MANAGED_CONFIG_DIR",
  "OPENCODE_DISABLE_AUTOUPDATE",
  "APPDATA",
  "LOCALAPPDATA",
]);

export const PLATFORMS = Object.freeze(["win32", "darwin", "linux"]);

const SEGMENT_CHARS = [
  ..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
  ..."-_.",
  " ",
  ..."áéíóúâêôãõçÁÉÍÓÚÂÊÔÃÕÇüñ",
];

export function createGenerators(fc) {
  // Segmento de caminho válido nas três plataformas: com espaços e acentos,
  // sem separadores, sem espaço/ponto nas pontas e sem nomes especiais.
  const pathSegment = fc
    .array(fc.constantFrom(...SEGMENT_CHARS), { minLength: 1, maxLength: 12 })
    .map((chars) => chars.join(""))
    .map((s) => s.replace(/^[ .]+|[ .]+$/g, ""))
    .filter((s) => s.length > 0 && s !== "." && s !== "..")
    .filter((s) => !/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s));

  const segments = (min = 1, max = 4) => fc.array(pathSegment, { minLength: min, maxLength: max });

  // Caminho absoluto no estilo da plataforma informada.
  const absolutePathFor = (platform, { minDepth = 1, maxDepth = 4 } = {}) => {
    if (platform === "win32") {
      return fc
        .tuple(fc.constantFrom("C", "D", "E"), segments(minDepth, maxDepth))
        .map(([drive, parts]) => `${drive}:\\${parts.join("\\")}`);
    }
    return segments(minDepth, maxDepth).map((parts) => `/${parts.join("/")}`);
  };

  const platform = fc.constantFrom(...PLATFORMS);

  const platformPath = platform.chain((p) =>
    absolutePathFor(p).map((value) => ({ platform: p, path: value })),
  );

  // Mesmo caminho com variações de separador e de caixa, para testar normalização.
  const pathVariant = (value, plat) =>
    fc.tuple(fc.boolean(), fc.boolean()).map(([swapSep, swapCase]) => {
      let out = value;
      if (plat === "win32" && swapSep) out = out.replace(/\\/g, "/");
      if (plat === "win32" && swapCase) out = out.toUpperCase();
      return out;
    });

  // Ambiente: cada chave de ENV_KEYS aparece ou não, com valor de caminho absoluto.
  const env = (opts = {}) => {
    const { platform: plat = "linux", keys = ENV_KEYS } = opts;
    const shape = Object.fromEntries(
      keys.map((key) => [key, fc.option(absolutePathFor(plat), { nil: undefined, freq: 2 })]),
    );
    return fc.record(shape).map((record) => {
      const out = {};
      for (const [key, value] of Object.entries(record)) {
        if (value !== undefined) out[key] = value;
      }
      return out;
    });
  };

  // Ambiente mais PATH, sempre presente, que o motor deve preservar.
  const envWithPath = (opts = {}) =>
    fc.tuple(env(opts), fc.constant(process.env.PATH ?? "")).map(([e, p]) => ({ ...e, PATH: p }));

  // Árvore de arquivos: lista de caminhos relativos (com "/") e conteúdos.
  const fileTree = ({ maxFiles = 8 } = {}) =>
    fc
      .uniqueArray(
        fc.record({
          rel: segments(1, 3).map((parts) => parts.join("/")),
          content: fc.string({ maxLength: 64 }),
        }),
        { maxLength: maxFiles, selector: (f) => f.rel.toLowerCase() },
      )
      // Um arquivo não pode ser também diretório de outro.
      .map((files) =>
        files.filter(
          (f) => !files.some((g) => g.rel.toLowerCase().startsWith(`${f.rel.toLowerCase()}/`)),
        ),
      );

  return {
    pathSegment,
    platform,
    platformPath,
    absolutePathFor,
    pathVariant,
    env,
    envWithPath,
    fileTree,
  };
}

// Cria a árvore numa pasta temporária nova e devolve { root, files, cleanup }.
export function materializeFileTree(files, { prefix = "rocket-pbt-" } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  for (const file of files) {
    const target = path.join(root, ...file.rel.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.content);
  }
  return {
    root,
    files,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

// Lista caminhos relativos (com "/") de todos os arquivos sob `root`.
export function listTree(root) {
  const out = [];
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
      else out.push(rel);
    }
  };
  walk(root, "");
  return out.sort();
}
