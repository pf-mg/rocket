export const RAG_SCHEMA_VERSION = 1;
export const RAG_CHUNKER_VERSION = 1;

export type RagLocalProviderConfig = {
  kind: "local";
  id: string;
  model: string;
  dimensions: number;
  maxInputTokens: number;
  cacheDir?: string;
};

export type RagOpenAiProviderConfig = {
  kind: "openai";
  id: string;
  baseUrl: string;
  model: string;
  dimensions?: number;
  apiKeyEnv?: string;
};

export type RagProviderConfig = RagLocalProviderConfig | RagOpenAiProviderConfig;

export type RagRetrievalConfig = {
  candidateK: number;
  topK: number;
  minSimilarity: number | null;
  maxChunksPerFile: number;
  timeoutMs: number;
};

export type RagChunkingConfig = {
  targetTokens: number;
  overlapTokens: number;
};

export type RagWorkspaceConfig = {
  version: 1;
  enabled: boolean;
  provider: RagProviderConfig;
  retrieval: RagRetrievalConfig;
  chunking: RagChunkingConfig;
};

export type RagStatusState =
  | "disabled"
  | "idle"
  | "syncing"
  | "up_to_date"
  | "paused"
  | "error";

export type RagIndexStatus = {
  workspaceId: string;
  enabled: boolean;
  state: RagStatusState;
  percent: number | null;
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  skippedFiles: number;
  queuedFiles: number;
  chunks: number;
  stage: string | null;
  model: string;
  providerKind: string;
  signature: string;
  lastIndexedAt: number | null;
  lastError: string | null;
  paused: boolean;
  lockOwner: string | null;
};

export type RagChunkLocator = {
  page?: number;
  sheet?: string;
  slide?: number;
  heading?: string;
  startLine?: number;
  startChar?: number;
  member?: string;
};

export type RagStoredChunk = {
  id?: number;
  path: string;
  ordinal: number;
  text: string;
  locator: string | null;
  embedding?: Uint8Array;
};

export type RagSearchHit = {
  path: string;
  ordinal: number;
  text: string;
  locator: RagChunkLocator | null;
  score: number;
};

export type RagSource = {
  path: string;
  ordinal: number;
  score: number;
  locator: RagChunkLocator | null;
  snippet: string;
};

export type RagQueryResult = {
  hits: RagSearchHit[];
  sources: RagSource[];
  model: string;
  providerKind: string;
  signature: string;
  error?: string;
};

export const LOCAL_E5_SMALL: RagLocalProviderConfig = {
  kind: "local",
  id: "multilingual-e5-small",
  model: "Xenova/multilingual-e5-small",
  dimensions: 384,
  maxInputTokens: 512,
};

export const DEFAULT_RAG_CONFIG: RagWorkspaceConfig = {
  version: 1,
  enabled: false,
  provider: LOCAL_E5_SMALL,
  retrieval: {
    candidateK: 20,
    topK: 5,
    minSimilarity: null,
    maxChunksPerFile: 2,
    timeoutMs: 5000,
  },
  chunking: {
    targetTokens: 400,
    overlapTokens: 64,
  },
};

export const DEFAULT_SIMILARITY_PRESETS: Record<string, number> = {
  "multilingual-e5-small": 0.72,
  "granite-embedding-97m-multilingual-r2": 0.7,
  "embeddinggemma-300m": 0.68,
};

export const SUPPORTED_TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".markdown", ".rst", ".csv", ".tsv", ".log", ".json", ".jsonc", ".xml", ".yaml", ".yml",
  ".toml", ".ini", ".cfg", ".conf", ".html", ".htm", ".css", ".scss", ".less", ".sql",
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".rb", ".go", ".rs", ".java", ".kt", ".swift",
  ".c", ".h", ".cpp", ".hpp", ".cs", ".php", ".sh", ".bash", ".zsh", ".ps1", ".bat", ".cmd",
  ".dockerfile", ".vue", ".svelte",
]);

export const SUPPORTED_OFFICE_EXTENSIONS = new Set([".pdf", ".docx", ".xlsx", ".pptx"]);
export const SUPPORTED_ARCHIVE_EXTENSIONS = new Set([".zip"]);
