import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";

import { chunkSegments } from "./chunk.js";
import { normalizeRagConfig, modelSignature, ragConfigPath, ragDatabasePath } from "./config.js";
import { extractSource } from "./extract.js";
import { ensureLocalModelCacheIntegrity, normalizeVector, OpenAiEmbedder, openAiEmbeddingsEndpoint, resolveLocalModelCacheDir, type RagEmbedder } from "./embeddings.js";
import { RagStore } from "./store.js";
import { WorkspaceRagService, waitForRagIdle } from "./service.js";
import { LOCAL_E5_SMALL } from "./types.js";

const roots: string[] = [];

afterEach(async () => {
  while (roots.length) await rm(roots.pop()!, { recursive: true, force: true });
});

async function tempRoot(prefix = "rocket-rag-") {
  const root = await mkdtemp(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function fakeEmbedder(): RagEmbedder {
  const vocabulary = ["relatório", "prazo", "contrato", "orçamento", "processo", "parecer", "planilha", "nota"];
  return {
    provider: LOCAL_E5_SMALL,
    async embed(texts, kind) {
      return texts.map((text) => {
        const lower = text.toLowerCase();
        const vector = new Float32Array(vocabulary.length);
        vocabulary.forEach((word, index) => {
          const count = lower.split(word).length - 1;
          if (count > 0) vector[index] = count + (kind === "query" ? 0.5 : 0);
        });
        if (vector.every((value) => value === 0)) vector[vocabulary.length - 1] = 0.01;
        return normalizeVector(vector);
      });
    },
  };
}

describe("rag chunking", () => {
  test("splits long text with overlap and keeps locator", () => {
    const text = "parágrafo de teste ".repeat(120);
    const chunks = chunkSegments([{ text, locator: { page: 3 } }], { targetTokens: 100, overlapTokens: 20 });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]?.locator?.page).toBe(3);
    expect(chunks.map((chunk) => chunk.ordinal)).toEqual(chunks.map((_, index) => index));
    expect(chunks[0]!.text.length).toBeLessThanOrEqual(400);
  });
});

describe("rag extraction", () => {
  test("extracts text and skips secrets", async () => {
    const text = await extractSource("notas.md", Buffer.from("# Título\n\nConteúdo relevante sobre o processo."));
    expect(text.parts[0]?.segments[0]?.text).toContain("Conteúdo relevante");
    expect(text.parts[0]?.path).toBe("notas.md");
  });

  test("extracts supported members from ZIP with virtual paths and ignores metadata", async () => {
    const zip = new JSZip();
    zip.file("documentos/parecer.md", "# Parecer\n\nPrazo do contrato é de 30 dias.");
    zip.file("documentos/.env", "SECRET=1");
    zip.file("__MACOSX/._parecer.md", "lixo");
    zip.file("imagem.png", "binary");
    zip.file("nested.zip", "not a real zip");
    const bytes = await zip.generateAsync({ type: "uint8array" });
    const extracted = await extractSource("processo-sei.zip", bytes);
    const paths = extracted.parts.map((part) => part.path);
    expect(paths).toContain("processo-sei.zip!documentos/parecer.md");
    expect(paths.some((path) => path.includes(".env"))).toBe(false);
    expect(paths.some((path) => path.includes("__MACOSX"))).toBe(false);
    expect(paths.some((path) => path.includes("nested.zip"))).toBe(true);
    const nested = extracted.parts.find((part) => part.path.includes("nested.zip"));
    expect(nested?.skippedReason).toContain("aninhados");
    expect(extracted.parts.find((part) => part.path.includes("parecer"))?.segments[0]?.text).toContain("Prazo");
  });

  test("rejects oversized ZIP decompression", async () => {
    const zip = new JSZip();
    zip.file("big.txt", "x".repeat(100_000));
    const bytes = await zip.generateAsync({ type: "uint8array" });
    const extracted = await extractSource("bomb.zip", bytes, { maxZipUncompressedBytes: 1000, maxZipMemberBytes: 200_000 });
    expect(extracted.parts.length).toBe(0);
    expect(extracted.skippedReason).toContain("descompressão");
  });
});

describe("rag store", () => {
  test("stores, replaces, deletes archive members and searches cosine", async () => {
    const root = await tempRoot();
    const store = await RagStore.open(join(root, "rag.sqlite"));
    const vectorA = normalizeVector([1, 0, 0]);
    const vectorB = normalizeVector([0, 1, 0]);
    store.replacePart({
      path: "a.md",
      parentPath: null,
      size: 10,
      mtimeMs: 1,
      sha256: "aa",
      chunks: [{ path: "a.md", ordinal: 0, text: "sobre contrato", locator: { heading: "x" }, embedding: vectorA }],
    });
    store.replacePart({
      path: "p.zip!b.md",
      parentPath: "p.zip",
      size: 10,
      mtimeMs: 1,
      sha256: "bb",
      chunks: [{ path: "p.zip!b.md", ordinal: 0, text: "sobre orçamento", locator: null, embedding: vectorB }],
    });
    store.markFile({ path: "p.zip", size: 100, mtimeMs: 1, sha256: "zip", status: "indexed" });
    expect(store.search(vectorA, 5)[0]?.path).toBe("a.md");
    expect(store.search(vectorB, 5)[0]?.path).toBe("p.zip!b.md");
    store.deleteSource("p.zip");
    expect(store.listFiles().map((file) => file.path)).toEqual(["a.md"]);
    expect(store.counts().chunks).toBe(1);
    store.close();
  });
});

describe("rag config and embeddings", () => {
  test("normalizes config and computes stable model signature", () => {
    const config = normalizeRagConfig({
      enabled: true,
      provider: { kind: "local", id: "multilingual-e5-small", model: "Xenova/multilingual-e5-small", dimensions: 384, maxInputTokens: 512 },
      retrieval: { topK: 3, candidateK: 2 },
      chunking: { targetTokens: 400, overlapTokens: 64 },
    });
    expect(config.retrieval.topK).toBe(3);
    expect(config.retrieval.candidateK).toBe(3);
    expect(modelSignature(config.provider)).toBe(modelSignature(config.provider));
    expect(modelSignature(config.provider)).not.toBe(modelSignature({ ...config.provider, dimensions: 768 }));
  });

  test("openai embedder calls /v1/embeddings and parses vectors", async () => {
    expect(openAiEmbeddingsEndpoint("https://pleiades.instituicao")).toBe("https://pleiades.instituicao/v1/embeddings");
    expect(openAiEmbeddingsEndpoint("https://ample.example/v1/")).toBe("https://ample.example/v1/embeddings");
    let seenUrl = "";
    let seenBody: unknown;
    const embedder = new OpenAiEmbedder(
      { kind: "openai", id: "pleiades", baseUrl: "https://pleiades.instituicao", model: "e5-small" },
      { apiKey: "secret" },
      async (url, init) => {
        seenUrl = url;
        seenBody = JSON.parse(String(init?.body));
        return Response.json({ data: [{ index: 0, embedding: [3, 4] }] });
      },
    );
    const [vector] = await embedder.embed(["olá"], "query");
    expect(seenUrl).toBe("https://pleiades.instituicao/v1/embeddings");
    expect(seenBody).toEqual({ model: "e5-small", input: ["olá"] });
    expect(vector[0]).toBeCloseTo(0.6, 5);
    expect(vector[1]).toBeCloseTo(0.8, 5);
  });
});

describe("local embedding model cache", () => {
  test("removes truncated ONNX cache before loading", async () => {
    const root = await tempRoot("rocket-rag-cache-");
    const modelRoot = join(root, "Xenova", "multilingual-e5-small");
    const modelDir = join(modelRoot, "onnx");
    const { mkdir, stat } = await import("node:fs/promises");
    await mkdir(modelDir, { recursive: true });
    await writeFile(join(modelDir, "model_quantized.onnx"), Buffer.alloc(1024, 1));
    const result = await ensureLocalModelCacheIntegrity("Xenova/multilingual-e5-small", root);
    expect(result.reset).toBe(true);
    expect(await stat(modelRoot).catch(() => null)).toBeNull();
    const missing = await ensureLocalModelCacheIntegrity("Xenova/multilingual-e5-small", root);
    expect(missing.reset).toBe(false);
  });

  test("uses explicit cache dir or user cache fallback", () => {
    expect(resolveLocalModelCacheDir("/tmp/custom-cache")).toBe("/tmp/custom-cache");
    expect(resolveLocalModelCacheDir()).toContain("rag-models");
  });
});

describe("rag service lifecycle", () => {
  test("indexes incrementally, supports query, pause/resume, reindex and deletes removed files", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "contrato.md"), "# Contrato\n\nO prazo do contrato é de 30 dias.", "utf8");
    await writeFile(join(root, "outro.txt"), "Notas sobre orçamento e planilha.", "utf8");
    const service = new WorkspaceRagService({
      localSecretPath: join(root, ".secrets.json"),
      traceFilePath: join(root, ".traces.json"),
      reconcileMs: 0,
      embedderFactory: () => fakeEmbedder(),
    });
    const workspace = { id: "ws_rag", path: root, workspaceType: "local" as const };
    try {
      const config = await service.getConfig(workspace);
      expect(config.enabled).toBe(false);
      expect(await service.status(workspace)).toMatchObject({ state: "disabled", enabled: false });

      const enabled = await service.updateConfig(workspace, { ...config, enabled: true });
      expect(enabled.enabled).toBe(true);
      await service.syncNow(workspace);
      await waitForRagIdle(service, workspace);
      const indexed = await service.status(workspace);
      expect(indexed.state).toBe("up_to_date");
      expect(indexed.completedFiles).toBe(2);
      expect(indexed.chunks).toBeGreaterThan(0);
      expect(indexed.percent).toBe(100);

      const result = await service.query(workspace, "prazo do contrato", { sessionId: "ses_1", messageId: "msg_1" });
      expect(result.hits.length).toBeGreaterThan(0);
      expect(result.hits[0]?.path).toBe("contrato.md");
      expect(result.sources[0]?.snippet).toContain("prazo");
      const traces = service.listSources("ws_rag", "ses_1", "msg_1");
      expect(traces.length).toBe(1);
      expect(traces[0]?.sources[0]?.path).toBe("contrato.md");

      // Pause stops processing new files; resume finishes them.
      await service.pause(workspace);
      expect((await service.status(workspace)).state).toBe("paused");
      await writeFile(join(root, "novo.md"), "Parecer sobre processo administrativo.", "utf8");
      await service.syncNow(workspace);
      expect((await service.status(workspace)).paused).toBe(true);
      await service.resume(workspace);
      await waitForRagIdle(service, workspace);
      expect((await service.status(workspace)).completedFiles).toBe(3);

      // Removing a file removes its chunks.
      await rm(join(root, "outro.txt"));
      await service.syncNow(workspace);
      await waitForRagIdle(service, workspace);
      expect((await service.query(workspace, "orçamento planilha")).hits.every((hit) => hit.path !== "outro.txt")).toBe(true);
      expect(await service.status(workspace)).toMatchObject({ completedFiles: 2, failedFiles: 0 });

      // Reindex rebuilds from scratch.
      await service.reindex(workspace);
      await waitForRagIdle(service, workspace);
      const reindexed = await service.status(workspace);
      expect(reindexed.completedFiles).toBe(2);
      expect(reindexed.chunks).toBeGreaterThan(0);

      // Config is persisted in .rocket/rag/config.json and DB in .rocket/rag/*.sqlite.
      const saved = JSON.parse(await readFile(ragConfigPath(root), "utf8")) as { enabled: boolean };
      expect(saved.enabled).toBe(true);
      expect(ragDatabasePath(root, reindexed.signature)).toContain(".rocket/rag/");
      expect(await readFile(join(root, ".rocket", ".gitignore"), "utf8")).toBe("*\n");
    } finally {
      await service.dispose();
    }
  });

  test("does not enqueue an in-flight file again when a rescan runs", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "contrato.md"), "# Contrato\n\nO prazo do contrato é de 30 dias.\n", "utf8");
    let startedResolve = () => {};
    const started = new Promise<void>((resolve) => {
      startedResolve = resolve;
    });
    let releaseResolve = () => {};
    const release = new Promise<void>((resolve) => {
      releaseResolve = resolve;
    });
    let embeddedTexts = 0;
    let firstBatch = true;
    const service = new WorkspaceRagService({
      reconcileMs: 0,
      embedderFactory: () => ({
        provider: LOCAL_E5_SMALL,
        async embed(texts) {
          embeddedTexts += texts.length;
          if (firstBatch) {
            firstBatch = false;
            startedResolve();
            await release;
          }
          return texts.map(() => normalizeVector([1, 0, 0]));
        },
      }),
    });
    const workspace = { id: "ws_rag_dedupe", path: root, workspaceType: "local" as const };
    try {
      const config = await service.getConfig(workspace);
      await service.updateConfig(workspace, { ...config, enabled: true });
      await Promise.race([
        started,
        new Promise<never>((_resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("embedding did not start")), 2_000);
          timer.unref?.();
        }),
      ]);
      await service.syncNow(workspace);
      releaseResolve();
      await waitForRagIdle(service, workspace);
      const status = await service.status(workspace);
      expect(status.state).toBe("up_to_date");
      expect(embeddedTexts).toBe(status.chunks);
    } finally {
      releaseResolve();
      await service.dispose();
    }
  });

  test("reports chunk progress while a large file is still being embedded", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "grande.md"), "contrato prazo orçamento ".repeat(10_000), "utf8");
    let secondBatchResolve = () => {};
    const secondBatch = new Promise<void>((resolve) => {
      secondBatchResolve = resolve;
    });
    let releaseResolve = () => {};
    const release = new Promise<void>((resolve) => {
      releaseResolve = resolve;
    });
    let batches = 0;
    const service = new WorkspaceRagService({
      reconcileMs: 0,
      embedderFactory: () => ({
        provider: LOCAL_E5_SMALL,
        async embed(texts) {
          batches += 1;
          if (batches === 2) {
            secondBatchResolve();
            await release;
          }
          return texts.map(() => normalizeVector([1, 0, 0]));
        },
      }),
    });
    const workspace = { id: "ws_rag_progress", path: root, workspaceType: "local" as const };
    try {
      const config = await service.getConfig(workspace);
      await service.updateConfig(workspace, { ...config, enabled: true });
      await Promise.race([
        secondBatch,
        new Promise<never>((_resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("second embedding batch did not start")), 2_000);
          timer.unref?.();
        }),
      ]);
      const status = await service.status(workspace);
      expect(status.state).toBe("syncing");
      expect(status.percent).toBeGreaterThan(0);
      expect(status.percent).toBeLessThan(100);
      releaseResolve();
      await waitForRagIdle(service, workspace);
      expect(await service.status(workspace)).toMatchObject({ state: "up_to_date", percent: 100 });
    } finally {
      releaseResolve();
      await service.dispose();
    }
  });

  test("dispose aborts in-flight indexing before closing the RAG store", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "contrato.md"), "# Contrato\n\nO prazo do contrato é de 30 dias.", "utf8");
    let startedResolve = () => {};
    const started = new Promise<void>((resolve) => {
      startedResolve = resolve;
    });
    let aborted = false;
    const service = new WorkspaceRagService({
      reconcileMs: 0,
      embedderFactory: () => ({
        provider: LOCAL_E5_SMALL,
        async embed(_texts, _kind, signal) {
          startedResolve();
          if (signal?.aborted) {
            aborted = true;
            throw new Error("aborted");
          }
          return await new Promise<Float32Array[]>((_resolve, reject) => {
            signal?.addEventListener("abort", () => {
              aborted = true;
              reject(new Error("aborted"));
            }, { once: true });
          });
        },
      }),
    });
    const workspace = { id: "ws_rag_dispose", path: root, workspaceType: "local" as const };
    const config = await service.getConfig(workspace);
    await service.updateConfig(workspace, { ...config, enabled: true });
    await Promise.race([
      started,
      new Promise<never>((_resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("embedding did not start")), 2_000);
        timer.unref?.();
      }),
    ]);
    const disposeStartedAt = Date.now();
    await service.dispose();
    expect(aborted).toBe(true);
    expect(Date.now() - disposeStartedAt).toBeLessThan(1_500);
  });

  test("provider failure leaves the query without hits and records the error", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "a.md"), "Texto qualquer sobre contrato.", "utf8");
    const service = new WorkspaceRagService({
      reconcileMs: 0,
      embedderFactory: () => ({
        provider: LOCAL_E5_SMALL,
        async embed() {
          throw new Error("provider offline");
        },
      }),
    });
    const workspace = { id: "ws_err", path: root, workspaceType: "local" as const };
    try {
      const config = await service.getConfig(workspace);
      await service.updateConfig(workspace, { ...config, enabled: true });
      await service.syncNow(workspace);
      await waitForRagIdle(service, workspace);
      expect((await service.status(workspace)).failedFiles).toBe(1);
      const result = await service.query(workspace, "contrato");
      expect(result.hits.length).toBe(0);
      expect(result.error).toContain("provider offline");
    } finally {
      await service.dispose();
    }
  });
});
