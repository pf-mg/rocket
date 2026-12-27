import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { copyFile, link, lstat, mkdir, open, readdir, realpath, stat, unlink, utimes } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import type { ScheduledTaskBatchSource, ScheduledTaskDenial, ScheduledTaskFile, ScheduledTaskPack } from "@openwork/types/scheduled-tasks";

import { isPathInside } from "../autonomy-policy.js";
import type { AutonomyPromptFile } from "../execution-runner.js";

export type BatchFile = {
  path: string;
  /** Path relative to the source, with `/`. */
  name: string;
  bytes: number;
  mtimeMs: number;
};

export type BatchScan = {
  files: BatchFile[];
  /** Files per extension before the type filter. */
  types: Record<string, number>;
  bytes: number;
  truncated: boolean;
};

export const MAX_BATCH_FILES = 10_000;
/** Larger files are only cited: the engine keeps a copy of every attachment. */
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const MAX_DEPTH = 32;
/** Never read, in any language, for any task and at any depth: a batch over a subfolder leaves its own there. */
export const RESERVED_FOLDERS = ["Resultados", "Processados", "Results", "Processed"];
const SYSTEM_FILES = new Set(["thumbs.db", "desktop.ini"]);

function isHidden(name: string): boolean {
  return name.startsWith(".") || name.startsWith("~$") || SYSTEM_FILES.has(name.toLowerCase());
}

export function fileExtension(path: string): string {
  return extname(path).slice(1).toLowerCase();
}

function toName(base: string, path: string): string {
  return relative(base, path).split(sep).join("/");
}

export function sourceBase(source: ScheduledTaskBatchSource): string {
  if (source.kind === "folder") return resolve(source.path);
  const folders = source.paths.map((path) => dirname(resolve(path)));
  let base = folders[0] ?? "";
  while (!folders.every((folder) => isPathInside(base, folder)) && dirname(base) !== base) base = dirname(base);
  return base;
}

/**
 * Lists the files of a batch. Hidden files are left out, links to folders are
 * not followed and a link to a file counts only when it stays in the source.
 */
export async function scanBatchFiles(
  source: ScheduledTaskBatchSource,
  options: { exclude?: string[]; limit?: number } = {},
): Promise<BatchScan> {
  const limit = options.limit ?? MAX_BATCH_FILES;
  const base = sourceBase(source);
  const found = new Map<string, BatchFile>();
  const scan: BatchScan = { files: [], types: {}, bytes: 0, truncated: false };

  const add = async (path: string, wanted: ReadonlySet<string> | null) => {
    const info = await stat(path).catch(() => null);
    if (!info?.isFile() || found.has(path)) return;
    const extension = fileExtension(path);
    scan.types[extension] = (scan.types[extension] ?? 0) + 1;
    if (wanted && !wanted.has(extension)) return;
    if (found.size >= limit) {
      scan.truncated = true;
      return;
    }
    found.set(path, { path, name: toName(base, path), bytes: info.size, mtimeMs: info.mtimeMs });
  };

  if (source.kind === "files") {
    for (const entry of source.paths) {
      const path = resolve(entry);
      if ((await lstat(path).catch(() => null))?.isFile()) await add(path, null);
    }
  } else {
    const wanted = source.extensions.length ? new Set(source.extensions) : null;
    const realBase = await realpath(base);
    const excluded = (options.exclude ?? []).map((path) => resolve(path));
    const isExcluded = (path: string) => excluded.some((folder) => isPathInside(folder, path))
      || toName(base, dirname(path)).split("/").some((name) => RESERVED_FOLDERS.includes(name));
    const visit = async (folder: string, depth: number): Promise<void> => {
      const entries = await readdir(folder, { withFileTypes: true });
      for (const entry of entries) {
        if (isHidden(entry.name)) continue;
        const path = join(folder, entry.name);
        if (isExcluded(path)) continue;
        if (entry.isDirectory()) {
          if (RESERVED_FOLDERS.includes(entry.name)) continue;
          if (source.recursive && depth < MAX_DEPTH) await visit(path, depth + 1).catch(() => undefined);
        } else if (entry.isFile()) {
          await add(path, wanted);
        } else if (entry.isSymbolicLink()) {
          const target = await realpath(path).catch(() => null);
          if (!target || !isPathInside(realBase, target)) continue;
          // The file itself is processed (and moved), never the link.
          const actual = join(base, relative(realBase, target));
          if (toName(base, actual).split("/").some(isHidden) || isExcluded(actual)) continue;
          await add(actual, wanted);
        }
      }
    };
    await visit(base, 0);
  }

  const collator = new Intl.Collator(undefined, { numeric: true });
  scan.files = [...found.values()].sort((left, right) => collator.compare(left.name, right.name));
  scan.bytes = scan.files.reduce((total, file) => total + file.bytes, 0);
  return scan;
}

/** First, middle and last: a sample less uniform than the first three. */
export function sampleFiles<T>(files: T[], size = 3): T[] {
  if (files.length <= size) return [...files];
  return Array.from({ length: size }, (_, index) => files[Math.round((index * (files.length - 1)) / (size - 1))]!);
}

/** Files left in the folder of one item, which no other item can write to. */
export async function listOutputFiles(folder: string, limit = 50): Promise<ScheduledTaskFile[]> {
  const files: ScheduledTaskFile[] = [];
  const visit = async (current: string, depth: number): Promise<void> => {
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (files.length >= limit) return;
      const path = join(current, entry.name);
      if (entry.isDirectory() && depth < 8) await visit(path, depth + 1);
      else if (entry.isFile()) files.push({ path, bytes: (await stat(path)).size });
    }
  };
  await visit(folder, 0);
  return files;
}

// ---------------------------------------------------------------------------
// Writing and moving without ever replacing a file
// ---------------------------------------------------------------------------

function numbered(path: string, attempt: number): string {
  if (attempt === 1) return path;
  const extension = extname(path);
  return join(dirname(path), `${basename(path, extension)} (${attempt})${extension}`);
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

/** Creates `path`, or the first numbered name that is free. */
export async function writeNewFile(path: string, content: string | AsyncIterable<string>): Promise<string> {
  await mkdir(dirname(path), { recursive: true });
  for (let attempt = 1; ; attempt += 1) {
    const candidate = numbered(path, attempt);
    let handle;
    try {
      handle = await open(candidate, "wx");
    } catch (error) {
      if (errorCode(error) === "EEXIST" && attempt < 10_000) continue;
      throw error;
    }
    try {
      if (typeof content === "string") await handle.writeFile(content, "utf8");
      else for await (const chunk of content) await handle.appendFile(chunk, "utf8");
      await handle.sync();
    } catch (error) {
      await handle.close();
      await unlink(candidate).catch(() => undefined);
      throw error;
    }
    await handle.close();
    return candidate;
  }
}

async function digest(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

export type MoveOptions = {
  /** Told the exact destination before anything happens, for crash recovery. */
  onTarget?: (path: string) => Promise<void>;
  /** Replaced in tests to act like another volume. */
  linkFile?: (from: string, to: string) => Promise<void>;
  copy?: (from: string, to: string) => Promise<void>;
};

/**
 * Moves a file without replacing another. In the same volume the new name is
 * created as a hard link, which fails when the name is taken. Elsewhere the
 * copy is compared with the original before the original is removed.
 */
export async function moveWithoutOverwrite(from: string, wanted: string, options: MoveOptions = {}): Promise<string> {
  const linkFile = options.linkFile ?? link;
  const copy = options.copy ?? ((source: string, target: string) => copyFile(source, target, constants.COPYFILE_EXCL));
  const info = await lstat(from);
  if (!info.isFile()) throw new Error(`Not a regular file: ${from}`);
  await mkdir(dirname(wanted), { recursive: true });
  for (let attempt = 1; ; attempt += 1) {
    const target = numbered(wanted, attempt);
    if (await lstat(target).catch(() => null)) {
      if (attempt >= 10_000) throw new Error(`No free name for ${wanted}`);
      continue;
    }
    await options.onTarget?.(target);
    try {
      await linkFile(from, target);
    } catch (error) {
      const code = errorCode(error);
      if (code === "EEXIST") continue;
      if (!code || !["EXDEV", "EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EMLINK", "EINVAL", "UNKNOWN"].includes(code)) throw error;
      try {
        await copy(from, target);
      } catch (copyError) {
        if (errorCode(copyError) === "EEXIST") continue;
        // The name was free a moment ago, so what is there is our partial copy.
        await unlink(target).catch(() => undefined);
        throw copyError;
      }
      const [original, copied] = await Promise.all([digest(from), digest(target)]).catch(() => ["", null] as const);
      if (original !== copied) {
        await unlink(target).catch(() => undefined);
        throw new Error(`The copy of ${basename(from)} does not match the original`);
      }
      await utimes(target, info.atime, info.mtime).catch(() => undefined);
    }
    try {
      await unlink(from);
    } catch (error) {
      await unlink(target).catch(() => undefined);
      throw error;
    }
    return target;
  }
}

/** Finishes or discards a move that a crash cut in half. True when it is done. */
export async function recoverMove(from: string, to: string): Promise<boolean> {
  const [source, target] = await Promise.all([lstat(from).catch(() => null), lstat(to).catch(() => null)]);
  if (!target) return false;
  if (!source) return true;
  if (source.dev !== target.dev || source.ino !== target.ino) return false;
  await unlink(from);
  return true;
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

const MIME_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

async function looksLikeText(path: string): Promise<boolean> {
  const handle = await open(path, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4_096), 0, 4_096, 0);
    return !buffer.subarray(0, bytesRead).includes(0);
  } finally {
    await handle.close();
  }
}

/** The file as a chat attachment, or null when the model gets only its path. */
export async function promptAttachment(file: Pick<BatchFile, "path" | "bytes">): Promise<AutonomyPromptFile | null> {
  if (file.bytes === 0 || file.bytes > MAX_ATTACHMENT_BYTES) return null;
  const mime = MIME_TYPES[fileExtension(file.path)] ?? (await looksLikeText(file.path) ? "text/plain" : null);
  return mime ? { url: pathToFileURL(file.path).href, mime, filename: basename(file.path) } : null;
}

/**
 * One result folder per file. The extension is left out, because a folder
 * called `a.xml` reads as a file, unless the name would meet another item's.
 */
export function itemFolderNames(names: string[]): string[] {
  const key = (name: string) => name.toLowerCase();
  const stem = (name: string) => name.replace(/([^/])\.[^./]*$/, "$1");
  const taken = new Map<string, number>();
  const count = (name: string) => taken.set(key(name), (taken.get(key(name)) ?? 0) + 1);
  for (const name of names) {
    count(name);
    if (stem(name) !== name) count(stem(name));
    // Folders of the source hold the results of the files inside them.
    const parts = name.split("/");
    for (let depth = 1; depth < parts.length; depth += 1) count(parts.slice(0, depth).join("/"));
  }
  return names.map((name) => (taken.get(key(stem(name))) === 1 ? stem(name) : name));
}

const PACK_NAMES: Record<ScheduledTaskPack, [string, string]> = {
  consult: ["Consultar arquivos", "Look at files"],
  organize: ["Organizar arquivos", "Organize files"],
  convert: ["Converter documentos e dados", "Convert documents and data"],
  web: ["Pesquisar na web", "Search the web"],
  browser: ["Usar o navegador", "Use the browser"],
  scripts: ["Executar scripts", "Run scripts"],
};

const ACTIONS: Record<string, [string, string]> = {
  list: ["listar uma pasta", "list a folder"],
  read: ["ler um arquivo pelo terminal", "read a file in the terminal"],
  search: ["pesquisar nos arquivos", "search the files"],
  inspect: ["ver informações de um arquivo", "see details of a file"],
  create_folder: ["criar uma pasta", "create a folder"],
  copy: ["copiar arquivos", "copy files"],
  move: ["mover arquivos", "move files"],
  rename: ["renomear arquivos", "rename files"],
  convert: ["converter um documento", "convert a document"],
  query_data: ["consultar ou gravar dados", "query or save data"],
  run_script: ["executar um script", "run a script"],
  web: ["pesquisar na web", "search the web"],
  browser: ["usar o navegador", "use the browser"],
};

const FAULTS: Record<string, [string, string]> = {
  outside: ["envolve uma pasta que não está autorizada", "it involves a folder that is not authorized"],
  protected: ["alteraria os originais ou gravaria fora da pasta de resultados", "it would change the originals or write outside the result folder"],
  exists: ["substituiria um arquivo que já existe", "it would replace a file that already exists"],
  syntax: ["foi escrito de um jeito que não dá para conferir com segurança", "it was written in a way that cannot be checked safely"],
  option: ["usa uma opção que nenhum pacote libera", "it uses an option that no pack allows"],
  unknown: ["usa um programa que nenhum pacote libera", "it uses a program that no pack allows"],
};

/** Says in plain words what was refused and what to do about it. */
export function describeBlocked(denials: ScheduledTaskDenial[], portuguese: boolean): string {
  const say = ([pt, en]: [string, string]) => (portuguese ? pt : en);
  const sentences = denials.map(({ operation, action, target, packs, fault }) => {
    const short = target.length > 120 ? `${target.slice(0, 119)}…` : target;
    const what = short ? ` (${short})` : "";
    const wanted = say(ACTIONS[action] ?? ["executar um comando", "run a command"]);
    if (packs.length > 0) {
      const names = packs.map((pack) => `“${say(PACK_NAMES[pack])}”`).join(portuguese ? " e " : " and ");
      return portuguese
        ? `O modelo quis ${wanted}, o que está desligado nesta tarefa. Para permitir: ${names}.`
        : `The model wanted to ${wanted}, which is off in this task. To allow it: ${names}.`;
    }
    if (operation === "shell") {
      const reason = FAULTS[fault];
      return portuguese
        ? `O modelo quis ${wanted}${what}, mas o comando ${reason?.[0] ?? "não está autorizado"}. Peça no prompt outro caminho para o resultado.`
        : `The model wanted to ${wanted}${what}, but ${reason?.[1] ?? "the command is not authorized"}. Ask in the prompt for another way to the result.`;
    }
    if (operation === "write") {
      return portuguese
        ? `O modelo tentou gravar fora da pasta de resultados deste arquivo${what}. Peça no prompt que ele grave somente nessa pasta.`
        : `The model tried to write outside this file's result folder${what}. Ask it in the prompt to write only in that folder.`;
    }
    if (operation === "external_directory" || operation === "read") {
      return portuguese
        ? `O modelo tentou acessar uma pasta que não está autorizada${what}. Se ela for necessária, autorize-a em Configurações > Permissões.`
        : `The model tried to reach a folder that is not authorized${what}. If it is needed, authorize it in Settings > Permissions.`;
    }
    return portuguese
      ? `O modelo tentou usar algo que não está autorizado: ${operation}${what}. Veja Configurações > Permissões.`
      : `The model tried to use something that is not authorized: ${operation}${what}. See Settings > Permissions.`;
  });
  return [...new Set(sentences)].slice(0, 3).join(" ")
    || (portuguese ? "A operação pedida não foi autorizada." : "The requested operation was not authorized.");
}

const FILE_VARIABLE = /\{\{\s*arquivo\s*(?:[:|][^{}]*)?\}\}/gi;

export function batchPrompt(input: {
  prompt: string;
  file: Pick<BatchFile, "name" | "path">;
  outputFolder: string;
  output: "answer" | "files" | "both";
  editOriginals: boolean;
  /** Patterns of the authorized commands; null when none may run. */
  commands: string[] | null;
  /** What the command packs of the task allow. */
  packs: string[];
  web: boolean;
  connectors: boolean;
  /** False when nobody is there to answer. */
  attended: boolean;
  portuguese: boolean;
}): string {
  // The replacement is a function: a file name may contain `$&`.
  const text = input.prompt.replace(FILE_VARIABLE, () => input.file.name);
  const commands = input.commands?.length ? input.commands.join(" | ") : null;
  const lines = input.portuguese
    ? [
        `Arquivo desta vez: ${input.file.path}`,
        "Trate somente este arquivo. Os demais do lote são tratados em outras conversas.",
        input.output === "answer"
          ? "Entregue o resultado na própria resposta, sem criar arquivos."
          : `Grave os arquivos que gerar somente nesta pasta, que já existe e é só deste arquivo: ${input.outputFolder}`,
        ...(input.output === "answer" ? [] : ["Se o pedido citar um arquivo comum a todo o lote, grave nessa pasta apenas a parte deste arquivo e avise na resposta."]),
        input.editOriginals
          ? "Você pode alterar o arquivo original."
          : "O arquivo original é somente leitura: não tente alterá-lo, movê-lo nem apagá-lo.",
        `Para ler, use as ferramentas read, glob e grep.${input.output === "answer" ? "" : " Para gravar, use write e edit."}`,
        ...input.packs,
        ...(commands ? [`${input.packs.length ? "Também estão autorizados estes comandos" : "Comandos de terminal autorizados"}, um por chamada e sem encadear com &&, ; ou |: ${commands}`] : []),
        ...(commands || input.packs.length ? [] : ["Comandos de terminal não estão autorizados."]),
        input.web
          ? "Navegador e internet estão autorizados. Só envie o conteúdo do arquivo a um site se o pedido exigir."
          : `${input.connectors ? "Navegador e internet" : "Navegador, internet e serviços externos"} não estão autorizados: não leve o conteúdo do arquivo para fora deste computador.`,
        "Se algo for recusado, não tente contornar. Termine o que for possível e diga na resposta o que ficou de fora.",
        ...(input.attended ? [] : ["Ninguém responderá perguntas. Decida com o que tiver e termine com a resposta final em texto."]),
      ]
    : [
        `File for this turn: ${input.file.path}`,
        "Work on this file only. The others in the batch are handled in other conversations.",
        input.output === "answer"
          ? "Give the result in the answer itself, without creating files."
          : `Save the files you create only in this folder, which already exists and belongs to this file alone: ${input.outputFolder}`,
        ...(input.output === "answer" ? [] : ["If the request mentions a file shared by the whole batch, save only this file's part in that folder and say so in the answer."]),
        input.editOriginals
          ? "You may change the original file."
          : "The original file is read-only: do not try to change, move or delete it.",
        `To read, use the read, glob and grep tools.${input.output === "answer" ? "" : " To save, use write and edit."}`,
        ...input.packs,
        ...(commands ? [`${input.packs.length ? "These commands are authorized too" : "Authorized terminal commands"}, one per call and not chained with &&, ; or |: ${commands}`] : []),
        ...(commands || input.packs.length ? [] : ["Terminal commands are not authorized."]),
        input.web
          ? "The browser and the internet are authorized. Send the content of the file to a site only if the request needs it."
          : `${input.connectors ? "The browser and the internet" : "The browser, the internet and external services"} are not authorized: do not take the content of the file out of this computer.`,
        "If something is refused, do not try to work around it. Finish what is possible and say in the answer what was left out.",
        ...(input.attended ? [] : ["Nobody will answer questions. Decide with what you have and end with the final answer as text."]),
      ];
  return [text, "", "---", ...lines].join("\n");
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** Excel refuses longer cells. */
const MAX_CELL_CHARS = 32_000;

/** Quotes a value and keeps spreadsheets from reading it as a formula. */
export function csvCell(value: string): string {
  const text = value.length > MAX_CELL_CHARS ? `${value.slice(0, MAX_CELL_CHARS - 1)}…` : value;
  const safe = /^[\s\u0000]*[=+\-@]/.test(text) || /^[\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** With a BOM and, in Portuguese, `;`: what Excel expects there. */
export async function* csvLines(
  rows: AsyncIterable<string[]>,
  header: string[],
  portuguese: boolean,
): AsyncIterable<string> {
  const separator = portuguese ? ";" : ",";
  yield `\uFEFF${header.map(csvCell).join(separator)}\r\n`;
  for await (const row of rows) yield `${row.map(csvCell).join(separator)}\r\n`;
}
