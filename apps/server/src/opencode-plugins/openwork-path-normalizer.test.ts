import { describe, expect, test } from "bun:test";

import { OpenWorkPathNormalizer } from "./openwork-path-normalizer.js";

type Before = (
  input: { tool: string; sessionID?: string; callID?: string },
  output: { args?: unknown },
) => Promise<void>;

async function beforeHook(input: { directory?: string; worktree?: string }) {
  const hooks = await OpenWorkPathNormalizer(input);
  const before = hooks["tool.execute.before"] as Before | undefined;
  if (!before) throw new Error("missing hook");
  return before;
}

const NFC_ROOT = "/Users/example/Relatório Mensal";
const NFD_ROOT = NFC_ROOT.normalize("NFD");

describe("openwork path normalizer", () => {
  test("aligns an NFC target to the NFD instance directory", async () => {
    const before = await beforeHook({ directory: NFD_ROOT });
    const args = { filePath: `${NFC_ROOT}/README.md` };
    await before({ tool: "read" }, { args });
    expect(args.filePath).toBe(`${NFD_ROOT}/README.md`);
    expect(args.filePath.startsWith(`${NFD_ROOT}/`)).toBe(true);
  });

  test("aligns an NFD target to the NFC instance directory", async () => {
    const before = await beforeHook({ directory: NFC_ROOT });
    const args = { filePath: `${NFD_ROOT}/README.md` };
    await before({ tool: "edit" }, { args });
    expect(args.filePath).toBe(`${NFC_ROOT}/README.md`);
  });

  test("keeps the instance directory form when the path is the root itself", async () => {
    const before = await beforeHook({ directory: NFD_ROOT });
    const args = { path: NFC_ROOT };
    await before({ tool: "glob" }, { args });
    expect(args.path).toBe(NFD_ROOT);
  });

  test("leaves genuinely external paths untouched", async () => {
    const before = await beforeHook({ directory: NFD_ROOT });
    const args = { filePath: "/Users/example/Other/README.md" };
    await before({ tool: "read" }, { args });
    expect(args.filePath).toBe("/Users/example/Other/README.md");
  });

  test("leaves relative paths and file URLs untouched", async () => {
    const before = await beforeHook({ directory: NFD_ROOT });
    const relative = { filePath: "README.md" };
    const fileUrl = { filePath: `file://${encodeURI(NFC_ROOT)}/README.md` };
    await before({ tool: "read" }, { args: relative });
    await before({ tool: "read" }, { args: fileUrl });
    expect(relative.filePath).toBe("README.md");
    expect(fileUrl.filePath).toBe(`file://${encodeURI(NFC_ROOT)}/README.md`);
  });

  test("preserves the target's own normalization after the root prefix", async () => {
    const before = await beforeHook({ directory: NFD_ROOT });
    const nestedNfc = NFC_ROOT.normalize("NFC");
    const args = { filePath: `${nestedNfc}/Relatório.pdf` };
    await before({ tool: "read" }, { args });
    expect(args.filePath).toBe(`${NFD_ROOT}/Relatório.pdf`);
  });

  test("falls back to the worktree root", async () => {
    const before = await beforeHook({ directory: "/Users/example/sub", worktree: NFD_ROOT });
    const args = { filePath: `${NFC_ROOT}/README.md` };
    await before({ tool: "read" }, { args });
    expect(args.filePath).toBe(`${NFD_ROOT}/README.md`);
  });

  test("aligns the bash workdir", async () => {
    const before = await beforeHook({ directory: NFD_ROOT });
    const args = { command: "ls", workdir: NFC_ROOT };
    await before({ tool: "bash" }, { args });
    expect(args.workdir).toBe(NFD_ROOT);
  });

  test("aligns the workspace root inside a bash command", async () => {
    const before = await beforeHook({ directory: NFD_ROOT });
    const args = { command: `cd "${NFC_ROOT}" && node gerar-relatorio.mjs` };
    await before({ tool: "bash" }, { args });
    expect(args.command).toBe(`cd "${NFD_ROOT}" && node gerar-relatorio.mjs`);
  });

  test("ignores unknown tools and non-path arguments", async () => {
    const before = await beforeHook({ directory: NFD_ROOT });
    const args = { filePath: `${NFC_ROOT}/README.md`, description: `${NFC_ROOT}/README.md` };
    await before({ tool: "webfetch" }, { args });
    expect(args.filePath).toBe(`${NFC_ROOT}/README.md`);
    const read = { filePath: `${NFC_ROOT}/README.md`, description: `${NFC_ROOT}/README.md` };
    await before({ tool: "read" }, { args: read });
    expect(read.description).toBe(`${NFC_ROOT}/README.md`);
  });
});
