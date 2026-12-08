export type TemplateKind = "document" | "presentation";

export type TemplateScope = "workspace" | "global";

export type TemplateSlotType =
  | "text"
  | "markdown"
  | "html"
  | "number"
  | "date"
  | "image"
  | "table"
  | "list"
  | "object"
  | "boolean";

export type TemplateSlot = {
  type: TemplateSlotType;
  label?: string;
  description?: string;
  required?: boolean;
  maxLength?: number;
  columns?: string[];
  item?: TemplateSlot;
  fields?: Record<string, TemplateSlot>;
  enum?: string[];
  default?: unknown;
};

export type TemplateManifest = {
  schemaVersion: 1;
  slug: string;
  name: string;
  description: string;
  kind: TemplateKind;
  language: string;
  tags: string[];
  page?: {
    size: "A4" | "Letter" | "custom";
    width?: string;
    height?: string;
    orientation: "portrait" | "landscape";
    margin: string | { top: string; right: string; bottom: string; left: string };
  };
  slide?: { width: number; height: number };
  render: {
    layout: string;
    styles: string[];
    assets: string[];
    sampleData: string;
    sampleVariants: Record<string, string>;
    maxPages: number;
  };
  slots: Record<string, TemplateSlot>;
  instructions: string;
  generation: {
    whenToUse: string;
    output: "html" | "pdf";
    fileName?: string;
  };
};

export type TemplateFile = {
  path: string;
  size: number;
  mime: string;
  text?: string;
};

export type TemplateInventoryItem = {
  id: string;
  slug: string;
  name: string;
  description: string;
  kind: TemplateKind;
  scope: TemplateScope;
  tags: string[];
  revision: string;
  updatedAt: number | null;
  path: string;
  managed?: boolean;
  error?: string;
};

export type TemplateValidationIssue = {
  severity: "error" | "warning";
  code: string;
  message: string;
  path?: string;
  slot?: string;
};

export type TemplateCatalogItem = {
  slug: string;
  name: string;
  kind: TemplateKind;
  description: string;
  tags: string[];
  whenToUse: string;
  revision: string;
  path: string;
};

export type TemplateAsset = {
  data: string | Uint8Array;
  mime?: string;
};

export type TemplateRenderInput = {
  manifest: TemplateManifest;
  layout: string;
  styles?: Array<{ path: string; content: string }>;
  assets?: Record<string, TemplateAsset>;
  data: unknown;
  /** Wrap rendered slot values with field markers for the Studio preview. */
  highlightSlots?: boolean;
};

export type TemplateRenderResult = {
  html: string;
  pages: number;
  warnings: TemplateValidationIssue[];
};

export type TemplateDraftModel = {
  providerID: string;
  modelID: string;
  variant?: string | null;
};

export type TemplateDraftMetadata = {
  id: string;
  scope: TemplateScope;
  kind: TemplateKind;
  title: string;
  createdAt: number;
  updatedAt: number;
  sessionId: string | null;
  model: TemplateDraftModel | null;
  base: { slug: string; revision: string } | null;
  status: "editing" | "applying" | "failed";
};

export type TemplateDraft = {
  draft: TemplateDraftMetadata;
  item: TemplateInventoryItem;
  manifest: TemplateManifest | null;
  files: TemplateFile[];
  issues: TemplateValidationIssue[];
  revision: string;
  snapshots: number;
};

export type TemplateDraftFileChange = {
  path: string;
  text?: string;
  delete?: boolean;
};

export type TemplateDraftUpload = {
  path: string;
  name: string;
  size: number;
  mime: string;
};
