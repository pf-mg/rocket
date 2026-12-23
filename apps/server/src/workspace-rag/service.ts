import { randomUUID } from "node:crypto";
import { watch, type FSWatcher } from "node:fs";
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve } from "node:path";
import { createEmbedder, type RagEmbedder, type RagProviderSecrets } from "./embeddings.js";
import { chunkSegments } from "./chunk.js";
import {
  effectiveMinSimilarity,
  modelSignature,
  normalizeRagConfig,
  ragDatabasePath,
  ragLockPath,
  ragStorageDir,
  readRagConfig,
  writeRagConfig,
} from "./config.js";
import { extractSource, isSecretOrInternalPath, isSupportedExtension } from "./extract.js";
import { RagStore } from "./store.js";
import type {
  RagChunkLocator,
  RagIndexStatus,
  RagQueryResult,
  RagSource,
  RagStatusState,
  RagWorkspaceConfig,
} from "./types.js";

type Logger = {
  log: (level: "info" | "warn" | "error", message: string, attributes?: Record<string, unknown>) => void;
};

export type RagWorkspaceRef = {
  id: string;
  path: string;
  workspaceType?: string;
};

type SourceTrace = {
  workspaceId: string;
  sessionId: string;
  messageId: string | null;
  at: number;
  sources: RagSource[];
  model: string;
  providerKind: string;
};

type LockPayload = {
  token: string;
  host: string;
  pid: number;
  owner: string;
  acquiredAt: number;
  expiresAt: number;
};

const LOCK_TTL_MS = 30_000;
const EMBED_BATCH_SIZE = 16;
const DEFAULT_RECONCILE_MS = 5 * 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveTimer) => setTimeout(resolveTimer, ms));
}

function ownerLabel(): string {
  const user = process.env.USER || process.env.USERNAME || "user";
  return `${user}@${process.env.HOSTNAME || "host"}`;
}

async function readLock(path: string): Promise<LockPayload | null> {
  try {
    const raw = JSON.parse(await readFile(path, "utf8")) as unknown;
    if (!isRecord(raw)) return null;
    return {
      token: String(raw.token ?? ""),
      host: String(raw.host ?? ""),
      pid: Number(raw.pid ?? 0),
      owner: String(raw.owner ?? ""),
      acquiredAt: Number(raw.acquiredAt ?? 0),
      expiresAt: Number(raw.expiresAt ?? 0),
    };
  } catch {
    return null;
  }
}

async function acquireLock(lockPath: string, token: string): Promise<boolean> {
  await mkdir(dirname(lockPath), { recursive: true });
  const payload: LockPayload = {
    token,
    host: process.env.HOSTNAME || "host",
    pid: process.pid,
    owner: ownerLabel(),
    acquiredAt: Date.now(),
    expiresAt: Date.now() + LOCK_TTL_MS,
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(lockPath, "wx");
      try {
        await handle.writeFile(JSON.stringify(payload));
      } finally {
        await handle.close();
      }
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") throw error;
      const existing = await readLock(lockPath);
      if (existing && existing.expiresAt > Date.now() && existing.token !== token) return false;
      await rm(lockPath, { force: true }).catch(() => undefined);
    }
  }
  return false;
}

async function releaseLock(lockPath: string, token: string): Promise<void> {
  const existing = await readLock(lockPath);
  if (!existing || existing.token !== token) return;
  await rm(lockPath, { force: true }).catch(() => undefined);
}

async function walkWorkspaceFiles(root: string): Promise<Array<{ relativePath: string; absolutePath: string; size: number; mtimeMs: number }>> {
  const results: Array<{ relativePath: string; absolutePath: string; size: number; mtimeMs: number }> = [];
  const walk = async (directory: string) => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === ".rocket" || entry.name === ".opencode" || entry.name === ".git" || entry.name === "node_modules") continue;
      const absolutePath = join(directory, entry.name);
      const relativePath = relative(root, absolutePath).replace(/\\/g, "/");
      if (isSecretOrInternalPath(relativePath)) continue;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        await walk(absolutePath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!isSupportedExtension(extname(entry.name))) continue;
      try {
        const info = await stat(absolutePath);
        results.push({ relativePath, absolutePath, size: info.size, mtimeMs: Math.round(info.mtimeMs) });
      } catch {
        // The file disappeared during the scan.
      }
    }
  };
  await walk(root);
  results.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  return results;
}

class WorkspaceRagIndex {
  config: RagWorkspaceConfig;
  private store: RagStore | null = null;
  private embedder: RagEmbedder | null = null;
  private embedderSignature = "";
  private readonly queue: string[] = [];
  private readonly queued = new Set<string>();
  private processing = false;
  private processingPromise: Promise<void> | null = null;
  private activeFileStage: { path: string; totalChunks: number; completedChunks: number } | null = null;
  private scanRunning = false;
  private rescanRequested = false;
  private disposed = false;
  private readonly abortController = new AbortController();
  private paused = false;
  private watcher: FSWatcher | null = null;
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lockToken: string | null = null;
  private lockHeld = false;
  private lockOwner: string | null = null;
  private currentStage: string | null = null;
  private lastIndexedAt: number | null = null;
  private lastError: string | null = null;
  private initialized: Promise<void>;
  private readonly secrets: RagProviderSecrets;
  private readonly secretPath?: string;
  private readonly reconcileMs: number;
  private readonly embedderFactory: (provider: RagWorkspaceConfig["provider"], secrets: RagProviderSecrets) => RagEmbedder;
  private readonly modelCacheDir?: string;

  constructor(
    readonly workspaceId: string,
    readonly root: string,
    private readonly logger: Logger | null,
    options: {
      secretPath?: string;
      reconcileMs?: number;
      embedderFactory?: (provider: RagWorkspaceConfig["provider"], secrets: RagProviderSecrets) => RagEmbedder;
      modelCacheDir?: string;
    } = {},
  ) {
    this.config = normalizeRagConfig(undefined);
    this.secretPath = options.secretPath;
    this.reconcileMs = options.reconcileMs ?? DEFAULT_RECONCILE_MS;
    this.embedderFactory = options.embedderFactory ?? createEmbedder;
    this.modelCacheDir = options.modelCacheDir;
    this.secrets = {};
    this.initialized = this.init();
  }

  private async init(): Promise<void> {
    this.config = await readRagConfig(this.root);
    await this.loadSecret();
    if (this.config.enabled && !this.disposed) {
      await this.startBackground();
    }
  }

  private async loadSecret(): Promise<void> {
    if (!this.secretPath) return;
    try {
      const raw = JSON.parse(await readFile(this.secretPath, "utf8")) as unknown;
      if (!isRecord(raw)) return;
      const entry = raw[this.workspaceId];
      if (isRecord(entry) && typeof entry.apiKey === "string" && entry.apiKey.trim()) {
        this.secrets.apiKey = entry.apiKey.trim();
      }
    } catch {
      // No local secret yet.
    }
  }

  async setSecret(secret: RagProviderSecrets): Promise<void> {
    this.secrets.apiKey = secret.apiKey?.trim() || undefined;
    this.embedder = null;
    if (!this.secretPath) return;
    let raw: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(await readFile(this.secretPath, "utf8")) as unknown;
      if (isRecord(parsed)) raw = parsed;
    } catch {
      // start fresh
    }
    raw[this.workspaceId] = secret.apiKey?.trim() ? { apiKey: secret.apiKey.trim() } : {};
    await mkdir(dirname(this.secretPath), { recursive: true });
    const tmp = `${this.secretPath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, `${JSON.stringify(raw, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await rename(tmp, this.secretPath);
  }

  async ready(): Promise<void> {
    await this.initialized;
  }

  private signature(): string {
    return modelSignature(this.config.provider);
  }

  private getEmbedder(): RagEmbedder {
    const signature = this.signature();
    if (!this.embedder || this.embedderSignature !== signature) {
      const provider = this.config.provider.kind === "local"
        && !this.config.provider.cacheDir
        && this.modelCacheDir
        ? { ...this.config.provider, cacheDir: this.modelCacheDir }
        : this.config.provider;
      const previous = this.embedder;
      this.embedder = this.embedderFactory(provider, this.secrets);
      this.embedderSignature = signature;
      if (previous) void previous.dispose?.();
    }
    return this.embedder;
  }

  private async getStore(): Promise<RagStore> {
    if (!this.store) {
      this.store = await RagStore.open(ragDatabasePath(this.root, this.signature()));
      if (!this.store.getMeta("signature")) {
        this.store.setMeta("signature", this.signature());
        this.store.setMeta("schema_version", "1");
      }
      this.store.setMeta("model", this.config.provider.model);
      const last = this.store.getMeta("last_indexed_at");
      this.lastIndexedAt = last ? Number(last) : null;
    }
    return this.store;
  }

  private async closeStore(): Promise<void> {
    this.store?.close();
    this.store = null;
  }

  async applyConfig(input: unknown, explicitSecret?: RagProviderSecrets): Promise<RagWorkspaceConfig> {
    await this.ready();
    const previousSignature = this.signature();
    const previousEnabled = this.config.enabled;
    const next = normalizeRagConfig(input);
    if (explicitSecret) await this.setSecret(explicitSecret);
    this.config = await writeRagConfig(this.root, next);
    if (this.signature() !== previousSignature) {
      await this.stopBackground();
      await this.processingPromise?.catch(() => undefined);
      await this.closeStore();
      this.queue.length = 0;
      this.queued.clear();
      const previousEmbedder = this.embedder;
      this.embedder = null;
      await previousEmbedder?.dispose?.();
      this.lastIndexedAt = null;
      this.lastError = null;
      this.paused = false;
    }
    if (this.config.enabled) {
      const wasStarted = previousEnabled && this.watcher !== null;
      if (!wasStarted || this.signature() !== previousSignature) {
        await this.startBackground();
      }
      void this.syncNow();
    } else {
      await this.stopBackground();
      this.queue.length = 0;
      this.queued.clear();
      this.paused = false;
    }
    return this.config;
  }

  private async startBackground(): Promise<void> {
    if (this.watcher || this.disposed || !this.config.enabled) return;
    // Prime the database and reconcile on startup.
    await this.getStore().catch((error) => {
      this.lastError = errorMessage(error);
    });
    try {
      if (process.env.ROCKET_RAG_DISABLE_WATCH === "1") throw new Error("watch disabled");
      this.watcher = watch(this.root, { recursive: true }, (_event, filename) => {
        const name = typeof filename === "string" ? filename.replace(/\\/g, "/") : "";
        if (name.startsWith(".rocket") || name.startsWith(".opencode") || name.startsWith(".git")) return;
        if (this.debounceTimer) clearTimeout(this.debounceTimer);
        this.debounceTimer = setTimeout(() => {
          this.debounceTimer = null;
          void this.syncNow();
        }, 600);
        this.debounceTimer.unref?.();
      });
      this.watcher.on("error", () => undefined);
    } catch {
      this.watcher = null;
    }
    if (this.reconcileMs > 0) {
      this.reconcileTimer = setInterval(() => {
        if (!this.paused && !this.disposed) void this.syncNow();
      }, this.reconcileMs);
      this.reconcileTimer.unref?.();
    }
  }

  private async stopBackground(): Promise<void> {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = null;
    if (this.reconcileTimer) clearInterval(this.reconcileTimer);
    this.reconcileTimer = null;
    try {
      this.watcher?.close();
    } catch {
      // ignore
    }
    this.watcher = null;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.abortController.abort();
    await this.ready().catch(() => undefined);
    await this.stopBackground();
    // Let an in-flight index pass observe the abort and reject its embedding
    // task before the SQLite handle and the embedding worker are torn down.
    const active = this.processingPromise;
    if (active) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          active.catch(() => undefined),
          new Promise<void>((resolveTimer) => {
            timer = setTimeout(resolveTimer, 2_000);
            timer.unref?.();
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    await this.releaseLock();
    await this.closeStore();
    const embedder = this.embedder;
    this.embedder = null;
    await embedder?.dispose?.();
  }

  async pause(): Promise<RagIndexStatus> {
    await this.ready();
    this.paused = true;
    return this.status();
  }

  async resume(): Promise<RagIndexStatus> {
    await this.ready();
    this.paused = false;
    void this.syncNow();
    return this.status();
  }

  async reindex(): Promise<RagIndexStatus> {
    await this.ready();
    this.paused = false;
    const store = await this.getStore();
    store.clearAll();
    store.setMeta("last_indexed_at", "");
    this.lastIndexedAt = null;
    this.lastError = null;
    this.queue.length = 0;
    this.queued.clear();
    void this.syncNow();
    return this.status();
  }

  async syncNow(): Promise<void> {
    await this.ready();
    if (this.disposed || !this.config.enabled) return;
    if (this.scanRunning) {
      this.rescanRequested = true;
      return;
    }
    this.scanRunning = true;
    try {
      const store = await this.getStore();
      const discovered = await walkWorkspaceFiles(this.root);
      if (this.disposed) return;
      const onDisk = new Map(discovered.map((entry) => [entry.relativePath, entry]));
      // Remove entries whose source file vanished.
      for (const file of store.listFiles()) {
        const sourcePath = file.parentPath ?? file.path;
        if (!onDisk.has(sourcePath)) {
          store.deleteSource(sourcePath);
        }
      }
      for (const entry of discovered) {
        if (this.disposed) return;
        const existing = store.getFile(entry.relativePath);
        if (existing && existing.status === "indexed" && existing.size === entry.size && existing.mtimeMs === entry.mtimeMs) {
          continue;
        }
        if (existing && existing.status === "skipped" && existing.size === entry.size && existing.mtimeMs === entry.mtimeMs) {
          continue;
        }
        if (
          existing
          && existing.status === "error"
          && existing.size === entry.size
          && existing.mtimeMs === entry.mtimeMs
          && Date.now() - existing.updatedAt < 30_000
        ) {
          continue;
        }
        if (existing && this.queued.has(entry.relativePath)) continue;
        try {
          const bytes = await readFile(entry.absolutePath);
          if (this.disposed) return;
          const { createHash } = await import("node:crypto");
          const digest = createHash("sha256").update(bytes).digest("hex");
          if (existing && existing.sha256 === digest && existing.status === "indexed") {
            // Touch mtime without re-embedding.
            store.markFile({
              path: entry.relativePath,
              size: entry.size,
              mtimeMs: entry.mtimeMs,
              sha256: digest,
              status: existing.status,
              error: existing.error,
            });
            continue;
          }
        } catch {
          // Let processing surface the read error.
        }
        if (!this.queued.has(entry.relativePath)) {
          this.queue.push(entry.relativePath);
          this.queued.add(entry.relativePath);
        }
      }
      void this.processQueue();
    } catch (error) {
      this.lastError = errorMessage(error);
      this.logger?.log("warn", "RAG scan failed", { workspaceId: this.workspaceId, error: this.lastError });
    } finally {
      this.scanRunning = false;
      if (this.rescanRequested && !this.disposed) {
        this.rescanRequested = false;
        setTimeout(() => void this.syncNow(), 50).unref?.();
      }
    }
  }

  private async acquireWriterLock(): Promise<boolean> {
    if (this.lockHeld) {
      this.refreshLock().catch(() => undefined);
      return true;
    }
    const token = randomUUID();
    const path = ragLockPath(this.root, this.signature());
    const acquired = await acquireLock(path, token).catch(() => false);
    if (!acquired) {
      const existing = await readLock(path);
      this.lockOwner = existing?.owner ?? "outro indexador";
      return false;
    }
    this.lockToken = token;
    this.lockHeld = true;
    this.lockOwner = ownerLabel();
    return true;
  }

  private async refreshLock(): Promise<void> {
    if (!this.lockHeld || !this.lockToken) return;
    const path = ragLockPath(this.root, this.signature());
    const token = this.lockToken;
    const payload = {
      token,
      host: process.env.HOSTNAME || "host",
      pid: process.pid,
      owner: ownerLabel(),
      acquiredAt: Date.now(),
      expiresAt: Date.now() + LOCK_TTL_MS,
    };
    await writeFile(path, JSON.stringify(payload)).catch(() => undefined);
  }

  private async releaseLock(): Promise<void> {
    if (!this.lockHeld || !this.lockToken) return;
    const path = ragLockPath(this.root, this.signature());
    const token = this.lockToken;
    this.lockHeld = false;
    this.lockToken = null;
    await releaseLock(path, token);
  }

  private async processQueue(): Promise<void> {
    if (this.processing || this.paused || this.disposed) return;
    this.processing = true;
    const run = (async () => {
      try {
        while (this.queue.length > 0 && !this.paused && !this.disposed) {
          if (!(await this.acquireWriterLock())) {
            // Another indexer owns the workspace database. Try again later.
            break;
          }
          const path = this.queue.shift()!;
          try {
            await this.processFile(path);
          } finally {
            // Keep the path in `queued` while it is in flight so a watcher
            // rescan/reconcile pass cannot enqueue the same `indexing` file
            // again and loop forever re-embedding it.
            this.queued.delete(path);
          }
          await this.refreshLock();
        }
        if (this.queue.length === 0 && !this.disposed) {
          await this.releaseLock();
          if (!this.paused) {
            const store = await this.getStore();
            if (store.counts().failed === 0) this.lastError = null;
            store.setMeta("last_indexed_at", String(Date.now()));
            this.lastIndexedAt = Date.now();
            store.setMeta("last_error", this.lastError ?? "");
          }
        }
      } catch (error) {
        if (!this.disposed) {
          this.lastError = errorMessage(error);
          this.logger?.log("warn", "RAG queue failed", { workspaceId: this.workspaceId, error: this.lastError });
        }
      } finally {
        this.processing = false;
      }
      if (this.paused && this.queue.length > 0) await this.releaseLock();
    })();
    this.processingPromise = run;
    try {
      await run;
    } finally {
      if (this.processingPromise === run) this.processingPromise = null;
    }
  }

  private async processFile(relativePath: string): Promise<void> {
    this.activeFileStage = { path: relativePath, totalChunks: 0, completedChunks: 0 };
    try {
      await this.processFileContent(relativePath);
    } finally {
      this.activeFileStage = null;
    }
  }

  private async processFileContent(relativePath: string): Promise<void> {
    const absolutePath = join(this.root, relativePath);
    this.currentStage = `indexando ${relativePath}`;
    const store = await this.getStore();
    let info;
    try {
      info = await stat(absolutePath);
    } catch (error) {
      store.deleteSource(relativePath);
      this.lastError = `Não foi possível ler ${relativePath}: ${errorMessage(error)}`;
      return;
    }
    if (this.disposed) return;
    if (!info.isFile()) return;
    if (info.size > 100 * 1024 * 1024) {
      store.markFile({
        path: relativePath,
        size: info.size,
        mtimeMs: Math.round(info.mtimeMs),
        sha256: "",
        status: "skipped",
        error: `Arquivo acima do limite de ${Math.round(100)} MB`,
      });
      return;
    }
    store.markFile({
      path: relativePath,
      size: info.size,
      mtimeMs: Math.round(info.mtimeMs),
      sha256: "",
      status: "indexing",
    });
    let bytes: Buffer;
    try {
      bytes = await readFile(absolutePath);
    } catch (error) {
      if (this.disposed) return;
      store.markFile({ path: relativePath, size: info.size, mtimeMs: Math.round(info.mtimeMs), status: "error", error: errorMessage(error) });
      this.lastError = errorMessage(error);
      return;
    }
    if (this.disposed) return;
    const extracted = await extractSource(relativePath, bytes);
    if (this.disposed) return;
    if (extracted.parts.length === 0) {
      store.deleteSource(relativePath);
      store.markFile({
        path: relativePath,
        size: info.size,
        mtimeMs: Math.round(info.mtimeMs),
        status: extracted.error ? "error" : "skipped",
        error: extracted.error ?? extracted.skippedReason ?? "Sem texto útil",
      });
      if (extracted.error) this.lastError = extracted.error;
      return;
    }
    const preparedParts = extracted.parts.map((part) => ({
      part,
      drafts: part.error || part.skippedReason ? [] : chunkSegments(part.segments, this.config.chunking),
    }));
    if (this.activeFileStage) {
      this.activeFileStage.totalChunks = preparedParts.reduce((sum, entry) => sum + entry.drafts.length, 0);
    }
    const isArchive = extname(relativePath).toLowerCase() === ".zip";
    const existingMembers = isArchive
      ? new Map(store.listFiles().filter((file) => file.parentPath === relativePath).map((file) => [file.path, file]))
      : new Map();
    if (isArchive) {
      const currentPaths = new Set(extracted.parts.map((part) => part.path));
      for (const memberPath of existingMembers.keys()) {
        if (!currentPaths.has(memberPath)) store.deletePath(memberPath);
      }
    }
    for (const { part, drafts } of preparedParts) {
      if (this.disposed) return;
      const existingMember = isArchive ? existingMembers.get(part.path) : undefined;
      if (isArchive && existingMember && existingMember.sha256 === part.sha256 && existingMember.status === "indexed") {
        continue;
      }
      if (part.error) {
        store.markFile({
          path: part.path,
          parentPath: isArchive ? relativePath : null,
          size: part.size,
          mtimeMs: Math.round(info.mtimeMs),
          sha256: part.sha256,
          status: "error",
          error: part.error,
        });
        this.lastError = part.error;
        continue;
      }
      if (part.skippedReason) {
        store.markFile({
          path: part.path,
          parentPath: isArchive ? relativePath : null,
          size: part.size,
          mtimeMs: Math.round(info.mtimeMs),
          sha256: part.sha256,
          status: "skipped",
          error: part.skippedReason,
        });
        continue;
      }
      if (drafts.length === 0) {
        store.markFile({
          path: part.path,
          parentPath: isArchive ? relativePath : null,
          size: part.size,
          mtimeMs: Math.round(info.mtimeMs),
          sha256: part.sha256,
          status: "skipped",
          error: "Sem texto útil",
        });
        continue;
      }
      try {
        const embedder = this.getEmbedder();
        const signal = this.abortController.signal;
        const embeddings: Float32Array[] = [];
        for (let offset = 0; offset < drafts.length; offset += EMBED_BATCH_SIZE) {
          if (this.disposed || signal.aborted) return;
          const batch = drafts.slice(offset, offset + EMBED_BATCH_SIZE);
          const vectors = await embedder.embed(batch.map((draft) => draft.text), "passage", signal);
          if (this.disposed || signal.aborted) return;
          embeddings.push(...vectors);
          if (this.activeFileStage) this.activeFileStage.completedChunks += batch.length;
        }
        if (this.disposed || signal.aborted) return;
        store.replacePart({
          path: part.path,
          parentPath: isArchive ? relativePath : null,
          size: part.size,
          mtimeMs: Math.round(info.mtimeMs),
          sha256: part.sha256,
          chunks: drafts.map((draft, index) => ({
            path: part.path,
            ordinal: draft.ordinal,
            text: draft.text,
            locator: draft.locator,
            embedding: embeddings[index]!,
          })),
        });
      } catch (error) {
        if (this.disposed || this.abortController.signal.aborted) return;
        const message = errorMessage(error);
        store.markFile({
          path: part.path,
          parentPath: isArchive ? relativePath : null,
          size: part.size,
          mtimeMs: Math.round(info.mtimeMs),
          sha256: part.sha256,
          status: "error",
          error: message,
        });
        this.lastError = message;
      }
    }
    if (isArchive) {
      // Keep an aggregate row for the archive itself.
      const files = store.listFiles().filter((file) => file.parentPath === relativePath);
      const failed = files.filter((file) => file.status === "error").length;
      store.markFile({
        path: relativePath,
        size: info.size,
        mtimeMs: Math.round(info.mtimeMs),
        sha256: "",
        status: failed > 0 ? "error" : "indexed",
        error: failed > 0 ? `${failed} membro(s) com erro` : null,
      });
    }
  }

  async query(
    text: string,
    options: { sessionId?: string; messageId?: string; topK?: number; path?: string } = {},
  ): Promise<{ result: RagQueryResult; trace?: SourceTrace }> {
    await this.ready();
    const signature = this.signature();
    const base: RagQueryResult = {
      hits: [],
      sources: [],
      model: this.config.provider.model,
      providerKind: this.config.provider.kind,
      signature,
    };
    if (!this.config.enabled) {
      return { result: { ...base, error: "RAG desabilitado neste workspace" } };
    }
    const query = text.trim();
    if (!query) return { result: base };
    const timeoutMs = this.config.retrieval.timeoutMs;
    if (this.disposed) {
      return { result: { ...base, error: "RAG indisponível durante o encerramento" } };
    }
    try {
      const embedder = this.getEmbedder();
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const signal = typeof AbortSignal.any === "function"
        ? AbortSignal.any([timeoutSignal, this.abortController.signal])
        : timeoutSignal;
      const vectors = await Promise.race([
        embedder.embed([query], "query", signal),
        new Promise<never>((_resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("Tempo limite da consulta RAG excedido")), timeoutMs);
          timer.unref?.();
        }),
      ]);
      const queryVector = vectors[0];
      if (!queryVector) return { result: base };
      const store = await this.getStore();
      const topK = Math.max(1, Math.min(50, Math.round(options.topK ?? this.config.retrieval.topK)));
      const candidateK = Math.max(this.config.retrieval.candidateK, topK);
      const candidates = store.search(queryVector, candidateK);
      const threshold = effectiveMinSimilarity(this.config);
      const pathFilter = options.path?.trim().toLowerCase();
      const hits = [];
      const perFile = new Map<string, number>();
      for (const candidate of candidates) {
        if (candidate.score < threshold) continue;
        if (pathFilter && !candidate.path.toLowerCase().includes(pathFilter)) continue;
        const count = perFile.get(candidate.path) ?? 0;
        if (count >= this.config.retrieval.maxChunksPerFile) continue;
        perFile.set(candidate.path, count + 1);
        hits.push(candidate);
        if (hits.length >= topK) break;
      }
      const sources: RagSource[] = hits.map((hit) => ({
        path: hit.path,
        ordinal: hit.ordinal,
        score: Number(hit.score.toFixed(4)),
        locator: hit.locator,
        snippet: hit.text.length > 600 ? `${hit.text.slice(0, 600)}…` : hit.text,
      }));
      const result: RagQueryResult = { ...base, hits, sources };
      const trace = options.sessionId
        ? {
            workspaceId: this.workspaceId,
            sessionId: options.sessionId,
            messageId: options.messageId ?? null,
            at: Date.now(),
            sources,
            model: this.config.provider.model,
            providerKind: this.config.provider.kind,
          }
        : undefined;
      return { result, ...(trace ? { trace } : {}) };
    } catch (error) {
      const message = errorMessage(error);
      this.lastError = message;
      return { result: { ...base, error: message } };
    }
  }

  async status(): Promise<RagIndexStatus> {
    await this.ready();
    const signature = this.signature();
    let counts = { files: 0, chunks: 0, failed: 0, skipped: 0, indexed: 0 };
    if (this.store) {
      try {
        counts = this.store.counts();
      } catch {
        // database may be temporarily locked; status falls back to zeros
      }
    }
    const queuedFiles = this.queue.length + (this.processing ? 1 : 0);
    const completedFiles = counts.indexed + counts.skipped;
    const totalFiles = completedFiles + counts.failed + queuedFiles;
    // While a large file is being embedded, count its chunk batches so the UI
    // percent advances instead of sitting frozen at the previous file count.
    const activeFileProgress = this.processing && this.activeFileStage && this.activeFileStage.totalChunks > 0
      ? Math.min(1, this.activeFileStage.completedChunks / this.activeFileStage.totalChunks)
      : 0;
    const done = completedFiles + counts.failed + activeFileProgress;
    const state: RagStatusState = !this.config.enabled
      ? "disabled"
      : this.paused
        ? "paused"
        : this.processing || this.scanRunning || queuedFiles > 0
          ? "syncing"
          : this.lastError
            ? "error"
            : counts.files > 0
              ? "up_to_date"
              : "idle";
    return {
      workspaceId: this.workspaceId,
      enabled: this.config.enabled,
      state,
      percent: state === "syncing" && totalFiles > 0 ? Math.min(100, Math.round((done / totalFiles) * 100)) : state === "up_to_date" ? 100 : null,
      totalFiles,
      completedFiles,
      failedFiles: counts.failed,
      skippedFiles: counts.skipped,
      queuedFiles,
      chunks: counts.chunks,
      stage: this.currentStage,
      model: this.config.provider.model,
      providerKind: this.config.provider.kind,
      signature,
      lastIndexedAt: this.lastIndexedAt,
      lastError: this.lastError,
      paused: this.paused,
      lockOwner: this.lockOwner,
    };
  }
}

export class WorkspaceRagService {
  private readonly indexes = new Map<string, WorkspaceRagIndex>();
  private readonly traces = new Map<string, SourceTrace[]>();
  private traceFile: string | null = null;
  private traceWriteTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly options: {
      logger?: Logger | null;
      localSecretPath?: string;
      traceFilePath?: string;
      reconcileMs?: number;
      embedderFactory?: (provider: RagWorkspaceConfig["provider"], secrets: RagProviderSecrets) => RagEmbedder;
      modelCacheDir?: string;
    } = {},
  ) {
    this.traceFile = options.traceFilePath ?? null;
    if (this.traceFile) {
      void this.loadTraces();
    }
  }

  private async loadTraces(): Promise<void> {
    if (!this.traceFile) return;
    try {
      const raw = JSON.parse(await readFile(this.traceFile, "utf8")) as unknown;
      if (!Array.isArray(raw)) return;
      for (const entry of raw) {
        if (!isRecord(entry)) continue;
        const workspaceId = String(entry.workspaceId ?? "");
        const sessionId = String(entry.sessionId ?? "");
        if (!workspaceId || !sessionId || !Array.isArray(entry.sources)) continue;
        const key = `${workspaceId}\0${sessionId}`;
        const list = this.traces.get(key) ?? [];
        list.push({
          workspaceId,
          sessionId,
          messageId: typeof entry.messageId === "string" ? entry.messageId : null,
          at: Number(entry.at ?? 0),
          sources: entry.sources as RagSource[],
          model: String(entry.model ?? ""),
          providerKind: String(entry.providerKind ?? ""),
        });
        this.traces.set(key, list);
      }
    } catch {
      // Ignore missing/corrupt trace file.
    }
  }

  private scheduleTraceWrite(): void {
    if (!this.traceFile) return;
    if (this.traceWriteTimer) clearTimeout(this.traceWriteTimer);
    this.traceWriteTimer = setTimeout(() => {
      this.traceWriteTimer = null;
      const flattened = [...this.traces.values()].flat().slice(-1000);
      void (async () => {
        if (!this.traceFile) return;
        await mkdir(dirname(this.traceFile), { recursive: true });
        const tmp = `${this.traceFile}.${process.pid}.${Date.now()}.tmp`;
        await writeFile(tmp, JSON.stringify(flattened), "utf8");
        await rename(tmp, this.traceFile);
      })().catch(() => undefined);
    }, 200);
    this.traceWriteTimer.unref?.();
  }

  private indexFor(workspace: RagWorkspaceRef): WorkspaceRagIndex {
    const existing = this.indexes.get(workspace.id);
    if (existing) return existing;
    const index = new WorkspaceRagIndex(workspace.id, resolve(workspace.path), this.options.logger ?? null, {
      secretPath: this.options.localSecretPath,
      reconcileMs: this.options.reconcileMs,
      embedderFactory: this.options.embedderFactory,
      modelCacheDir: this.options.modelCacheDir,
    });
    this.indexes.set(workspace.id, index);
    return index;
  }

  async readyFor(workspace: RagWorkspaceRef): Promise<WorkspaceRagIndex> {
    const index = this.indexFor(workspace);
    await index.ready();
    return index;
  }

  async getConfig(workspace: RagWorkspaceRef): Promise<RagWorkspaceConfig> {
    const index = await this.readyFor(workspace);
    return index.config;
  }

  async updateConfig(workspace: RagWorkspaceRef, input: unknown, explicitSecret?: RagProviderSecrets): Promise<RagWorkspaceConfig> {
    const index = await this.readyFor(workspace);
    return await index.applyConfig(input, explicitSecret);
  }

  async status(workspace: RagWorkspaceRef): Promise<RagIndexStatus> {
    const index = await this.readyFor(workspace);
    return await index.status();
  }

  async pause(workspace: RagWorkspaceRef): Promise<RagIndexStatus> {
    return await (await this.readyFor(workspace)).pause();
  }

  async resume(workspace: RagWorkspaceRef): Promise<RagIndexStatus> {
    return await (await this.readyFor(workspace)).resume();
  }

  async reindex(workspace: RagWorkspaceRef): Promise<RagIndexStatus> {
    return await (await this.readyFor(workspace)).reindex();
  }

  async syncNow(workspace: RagWorkspaceRef): Promise<void> {
    await (await this.readyFor(workspace)).syncNow();
  }

  async query(
    workspace: RagWorkspaceRef,
    text: string,
    options: { sessionId?: string; messageId?: string; topK?: number; path?: string } = {},
  ): Promise<RagQueryResult> {
    const index = await this.readyFor(workspace);
    const { result, trace } = await index.query(text, options);
    if (trace) {
      const key = `${workspace.id}\0${trace.sessionId}`;
      const list = this.traces.get(key) ?? [];
      list.push(trace);
      while (list.length > 100) list.shift();
      this.traces.set(key, list);
      this.scheduleTraceWrite();
    }
    return result;
  }

  listSources(workspaceId: string, sessionId: string, messageId?: string | null): SourceTrace[] {
    const list = this.traces.get(`${workspaceId}\0${sessionId}`) ?? [];
    if (messageId) return list.filter((entry) => entry.messageId === messageId);
    return list;
  }

  async refreshWorkspaces(workspaces: RagWorkspaceRef[]): Promise<void> {
    for (const workspace of workspaces) {
      if (workspace.workspaceType === "remote" || !workspace.path?.trim()) continue;
      const index = this.indexFor(workspace);
      await index.ready();
      if (index.config.enabled) await index.syncNow();
    }
  }

  async dispose(): Promise<void> {
    if (this.traceWriteTimer) clearTimeout(this.traceWriteTimer);
    this.traceWriteTimer = null;
    await Promise.all([...this.indexes.values()].map((index) => index.dispose()));
    this.indexes.clear();
  }
}

export async function waitForRagIdle(service: WorkspaceRagService, workspace: RagWorkspaceRef, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await service.status(workspace);
    if (status.state !== "syncing" && status.queuedFiles === 0) return;
    await sleep(25);
  }
}
