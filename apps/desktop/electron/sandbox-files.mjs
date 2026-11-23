import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";

export class SandboxFileError extends Error {}

const maxBytes = 64 * 1024;
const tooLarge = () => new SandboxFileError("O arquivo excede o limite de 64 KiB.");
const sameFile = (first, second) => first.dev === second.dev && first.ino === second.ino;

export function sandboxFileName(name) {
  return typeof name === "string" && name.length > 0 && Buffer.byteLength(name) <= 255 &&
    name !== "." && name !== ".." && !/[\/\\\x00-\x1f\x7f]/u.test(name);
}

export async function readSandboxImport(selected) {
  if (!path.isAbsolute(selected)) throw new SandboxFileError("Selecione um arquivo local.");
  const before = await lstat(selected);
  if (!before.isFile()) throw new SandboxFileError("Selecione um arquivo regular, sem link simbólico.");
  if (before.size > maxBytes) throw tooLarge();
  const file = await open(selected, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const current = await file.stat();
    if (!current.isFile() || !sameFile(before, current)) throw new SandboxFileError("O arquivo selecionado mudou.");
    const bytes = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > maxBytes) throw tooLarge();
    const after = await file.stat();
    if (after.size !== length || current.size !== after.size || current.mtimeMs !== after.mtimeMs) {
      throw new SandboxFileError("O arquivo mudou durante a importação.");
    }
    return bytes.subarray(0, length);
  } finally {
    await file.close();
  }
}

export async function readSandboxExport(response) {
  const length = response.headers.get("content-length");
  if (length !== null && Number(length) > maxBytes) throw tooLarge();
  const chunks = [];
  let size = 0;
  const reader = response.body?.getReader();
  if (reader) {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          throw tooLarge();
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  return Buffer.concat(chunks, size);
}

export async function writeSandboxExport(selected, bytes) {
  if (!path.isAbsolute(selected) || !sandboxFileName(path.basename(selected))) throw new SandboxFileError("Escolha um destino válido.");
  if (bytes.byteLength > maxBytes) throw tooLarge();
  const parent = path.dirname(selected);
  const canonical = await realpath(parent);
  const directory = await open(canonical, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const identity = await directory.stat();
    const intended = path.join(canonical, path.basename(selected));
    const file = await open(intended, "wx", 0o600).catch(error => {
      if (error.code === "EEXIST") throw new SandboxFileError("Já existe um arquivo nesse destino. Escolha outro nome.");
      throw error;
    });
    try {
      // Verify the newly created descriptor before writing any exported content.
      const [parentNow, targetNow, opened] = await Promise.all([realpath(parent), lstat(intended), file.stat()]);
      if (parentNow !== canonical || !sameFile(identity, await lstat(canonical)) ||
          !targetNow.isFile() || !sameFile(targetNow, opened)) throw new SandboxFileError("O destino selecionado mudou.");
      await file.writeFile(bytes);
      await file.sync();
    } catch (error) {
      await file.truncate(0).catch(() => undefined);
      throw error;
    } finally {
      await file.close();
    }
  } finally {
    await directory.close();
  }
}
