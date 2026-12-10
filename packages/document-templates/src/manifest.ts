import {
  TEMPLATE_LAYOUT_FILE,
  TEMPLATE_MANIFEST_FILE,
  isTemplateSlug,
  normalizeTemplateRelativePath,
} from "./paths.js";
import type {
  TemplateManifest,
  TemplateSlot,
  TemplateSlotType,
  TemplateValidationIssue,
} from "./types.js";

export const TEMPLATE_SCHEMA_VERSION = 1;
export const TEMPLATE_MAX_SLOTS = 64;
export const TEMPLATE_MAX_TAGS = 20;
export const TEMPLATE_MAX_PAGES = 100;
export const TEMPLATE_MAX_NAME_LENGTH = 80;
export const TEMPLATE_MAX_DESCRIPTION_LENGTH = 500;

const SLOT_TYPES: ReadonlySet<TemplateSlotType> = new Set([
  "text",
  "markdown",
  "html",
  "number",
  "date",
  "image",
  "table",
  "list",
  "object",
  "boolean",
]);

const DEFAULT_MARGIN = { top: "18mm", right: "18mm", bottom: "18mm", left: "18mm" };
const DEFAULT_PAGE: NonNullable<TemplateManifest["page"]> = {
  size: "A4",
  orientation: "portrait",
  margin: DEFAULT_MARGIN,
};

const DEFAULT_SLIDE = { width: 1280, height: 720 };

type ParseManifestResult = {
  manifest: TemplateManifest | null;
  issues: TemplateValidationIssue[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === "string" ? value.trim() : null;
}

function readOptionalString(value: unknown): string | undefined {
  const text = readString(value);
  return text ? text : undefined;
}

function readStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((entry) => {
    const text = readString(entry);
    return text ? [text] : [];
  });
}

function issue(
  issues: TemplateValidationIssue[],
  severity: TemplateValidationIssue["severity"],
  code: string,
  message: string,
  extra?: { path?: string; slot?: string },
): void {
  issues.push({ severity, code, message, ...extra });
}

function validatePath(
  issues: TemplateValidationIssue[],
  value: unknown,
  field: string,
  required: boolean,
): string | null {
  if (value === undefined || value === null || value === "") {
    if (required) issue(issues, "error", "missing_path", `${field} is required`, { path: field });
    return null;
  }
  if (typeof value !== "string") {
    issue(issues, "error", "invalid_path", `${field} must be a string`, { path: field });
    return null;
  }
  try {
    return normalizeTemplateRelativePath(value);
  } catch (error) {
    issue(issues, "error", "invalid_path", error instanceof Error ? error.message : String(error), { path: field });
    return null;
  }
}

function validateSlot(
  issues: TemplateValidationIssue[],
  value: unknown,
  slotPath: string,
  depth = 0,
): TemplateSlot | null {
  if (depth > 8) {
    issue(issues, "error", "slot_too_deep", "Slot nesting is too deep", { slot: slotPath });
    return null;
  }
  if (!isRecord(value)) {
    issue(issues, "error", "invalid_slot", "Slot must be an object", { slot: slotPath });
    return null;
  }
  const type = readString(value.type) as TemplateSlotType | null;
  if (!type || !SLOT_TYPES.has(type)) {
    issue(issues, "error", "invalid_slot_type", `Unsupported slot type: ${String(value.type)}`, { slot: slotPath });
    return null;
  }

  const slot: TemplateSlot = { type };
  const label = readOptionalString(value.label);
  if (label) slot.label = label;
  const description = readOptionalString(value.description);
  if (description) slot.description = description;
  if (typeof value.required === "boolean") slot.required = value.required;
  if (typeof value.maxLength === "number" && Number.isFinite(value.maxLength) && value.maxLength > 0) {
    slot.maxLength = Math.floor(value.maxLength);
  }
  if (value.enum !== undefined) {
    const values = readStringArray(value.enum);
    if (!values || values.length === 0) {
      issue(issues, "warning", "invalid_slot_enum", "Slot enum must be a non-empty string array", { slot: slotPath });
    } else {
      slot.enum = values;
    }
  }
  if (value.default !== undefined) slot.default = value.default;

  if (type === "table") {
    if (value.columns !== undefined) {
      const columns = readStringArray(value.columns);
      if (!columns || columns.length === 0) {
        issue(issues, "warning", "invalid_table_columns", "Table columns must be a non-empty string array", { slot: slotPath });
      } else {
        slot.columns = columns;
      }
    }
  }

  if (type === "list") {
    const item = validateSlot(issues, value.item, `${slotPath}[]`, depth + 1);
    if (!item) {
      issue(issues, "error", "missing_list_item", "List slots require an item schema", { slot: slotPath });
    } else {
      slot.item = item;
    }
  }

  if (type === "object") {
    if (!isRecord(value.fields) || Object.keys(value.fields).length === 0) {
      issue(issues, "error", "missing_object_fields", "Object slots require fields", { slot: slotPath });
    } else {
      const fields: Record<string, TemplateSlot> = {};
      for (const [key, field] of Object.entries(value.fields)) {
        if (!key.trim()) {
          issue(issues, "warning", "empty_field_name", "Object slot field names must not be empty", { slot: slotPath });
          continue;
        }
        const parsed = validateSlot(issues, field, `${slotPath}.${key}`, depth + 1);
        if (parsed) fields[key] = parsed;
      }
      slot.fields = fields;
    }
  }

  return slot;
}

function normalizePage(value: unknown, issues: TemplateValidationIssue[]): TemplateManifest["page"] {
  if (value === undefined) return { ...DEFAULT_PAGE, margin: { ...DEFAULT_MARGIN } };
  if (!isRecord(value)) {
    issue(issues, "error", "invalid_page", "page must be an object", { path: "page" });
    return undefined;
  }
  const size = readString(value.size);
  const orientation = readString(value.orientation);
  const page: NonNullable<TemplateManifest["page"]> = {
    size: size === "A4" || size === "Letter" || size === "custom" ? size : "A4",
    orientation: orientation === "landscape" ? "landscape" : "portrait",
    margin: DEFAULT_PAGE.margin,
  };
  if (size && size !== "A4" && size !== "Letter" && size !== "custom") {
    issue(issues, "warning", "invalid_page_size", "Unknown page size; using A4", { path: "page.size" });
  }
  if (value.width !== undefined) page.width = readOptionalString(value.width);
  if (value.height !== undefined) page.height = readOptionalString(value.height);
  if (isRecord(value.margin)) {
    page.margin = {
      top: readOptionalString(value.margin.top) ?? "18mm",
      right: readOptionalString(value.margin.right) ?? "18mm",
      bottom: readOptionalString(value.margin.bottom) ?? "18mm",
      left: readOptionalString(value.margin.left) ?? "18mm",
    };
  } else if (typeof value.margin === "string" && value.margin.trim()) {
    page.margin = value.margin.trim();
  }
  return page;
}

function normalizeSlide(value: unknown, issues: TemplateValidationIssue[]): TemplateManifest["slide"] {
  if (value === undefined) return { ...DEFAULT_SLIDE };
  if (!isRecord(value)) {
    issue(issues, "error", "invalid_slide", "slide must be an object", { path: "slide" });
    return undefined;
  }
  const width = typeof value.width === "number" && Number.isFinite(value.width) && value.width > 0
    ? Math.floor(value.width)
    : DEFAULT_SLIDE.width;
  const height = typeof value.height === "number" && Number.isFinite(value.height) && value.height > 0
    ? Math.floor(value.height)
    : DEFAULT_SLIDE.height;
  return { width, height };
}

export function parseTemplateManifest(value: unknown): ParseManifestResult {
  const issues: TemplateValidationIssue[] = [];
  if (!isRecord(value)) {
    return {
      manifest: null,
      issues: [{ severity: "error", code: "invalid_manifest", message: "template.json must contain an object" }],
    };
  }

  if (value.schemaVersion !== TEMPLATE_SCHEMA_VERSION) {
    issue(issues, "error", "unsupported_schema", `schemaVersion must be ${TEMPLATE_SCHEMA_VERSION}`);
  }

  const slug = readString(value.slug);
  if (!slug || !isTemplateSlug(slug)) {
    issue(issues, "error", "invalid_slug", "slug must be lowercase kebab-case (max 64 characters)");
  }

  const name = readString(value.name);
  if (!name) issue(issues, "error", "missing_name", "name is required");
  else if (name.length > TEMPLATE_MAX_NAME_LENGTH) {
    issue(issues, "error", "name_too_long", `name must be at most ${TEMPLATE_MAX_NAME_LENGTH} characters`);
  }

  const description = readString(value.description);
  if (!description) issue(issues, "error", "missing_description", "description is required");
  else if (description.length > TEMPLATE_MAX_DESCRIPTION_LENGTH) {
    issue(issues, "error", "description_too_long", `description must be at most ${TEMPLATE_MAX_DESCRIPTION_LENGTH} characters`);
  }

  const kind = readString(value.kind);
  if (kind !== "document" && kind !== "presentation") {
    issue(issues, "error", "invalid_kind", "kind must be document or presentation");
  }

  const tags = value.tags === undefined ? [] : readStringArray(value.tags);
  if (!tags) issue(issues, "error", "invalid_tags", "tags must be a string array");
  else if (tags.length > TEMPLATE_MAX_TAGS) {
    issue(issues, "error", "too_many_tags", `tags must contain at most ${TEMPLATE_MAX_TAGS} items`);
  }

  const render = isRecord(value.render) ? value.render : null;
  if (!render) issue(issues, "error", "missing_render", "render is required");

  const layout = validatePath(issues, render?.layout ?? TEMPLATE_LAYOUT_FILE, "render.layout", true);
  const styles = render?.styles === undefined ? [] : readStringArray(render.styles);
  if (styles === null) issue(issues, "error", "invalid_styles", "render.styles must be a string array");
  const assets = render?.assets === undefined ? [] : readStringArray(render.assets);
  if (assets === null) issue(issues, "error", "invalid_assets", "render.assets must be a string array");
  const sampleData = validatePath(issues, render?.sampleData, "render.sampleData", true);
  const sampleVariants: Record<string, string> = {};
  if (render?.sampleVariants !== undefined) {
    if (!isRecord(render.sampleVariants)) {
      issue(issues, "error", "invalid_sample_variants", "render.sampleVariants must be an object");
    } else {
      for (const [key, path] of Object.entries(render.sampleVariants)) {
        const normalized = validatePath(issues, path, `render.sampleVariants.${key}`, true);
        if (normalized) sampleVariants[key] = normalized;
      }
    }
  }
  const maxPages = typeof render?.maxPages === "number" && Number.isFinite(render.maxPages) && render.maxPages > 0
    ? Math.min(Math.floor(render.maxPages), TEMPLATE_MAX_PAGES)
    : 30;

  const slotsValue = isRecord(value.slots) ? value.slots : null;
  const slots: Record<string, TemplateSlot> = {};
  if (!slotsValue) {
    issue(issues, "error", "missing_slots", "slots must be a non-empty object");
  } else if (Object.keys(slotsValue).length > TEMPLATE_MAX_SLOTS) {
    issue(issues, "error", "too_many_slots", `slots must contain at most ${TEMPLATE_MAX_SLOTS} entries`);
  } else {
    for (const [key, slot] of Object.entries(slotsValue)) {
      if (!key.trim()) {
        issue(issues, "warning", "empty_slot_name", "Slot names must not be empty");
        continue;
      }
      const parsed = validateSlot(issues, slot, key);
      if (parsed) slots[key] = parsed;
    }
    if (Object.keys(slots).length === 0) {
      issue(issues, "error", "missing_slots", "At least one slot is required");
    }
  }

  const instructions = validatePath(issues, value.instructions, "instructions", true);
  const generation = isRecord(value.generation) ? value.generation : null;
  if (!generation) issue(issues, "error", "missing_generation", "generation is required");
  const whenToUse = readString(generation?.whenToUse);
  if (!whenToUse) issue(issues, "error", "missing_when_to_use", "generation.whenToUse is required");
  const output = readString(generation?.output);
  if (output !== "html" && output !== "pdf") {
    issue(issues, "error", "invalid_output", "generation.output must be html or pdf");
  }

  if (issues.some((entry) => entry.severity === "error")) return { manifest: null, issues };

  const manifest: TemplateManifest = {
    schemaVersion: TEMPLATE_SCHEMA_VERSION,
    slug: slug!,
    name: name!,
    description: description!,
    kind: kind as TemplateManifest["kind"],
    language: readOptionalString(value.language) ?? "pt-BR",
    tags: tags!,
    ...(kind === "presentation"
      ? { slide: normalizeSlide(value.slide, issues) }
      : { page: normalizePage(value.page, issues) }),
    render: {
      layout: layout!,
      styles: styles ?? [],
      assets: assets ?? [],
      sampleData: sampleData!,
      sampleVariants,
      maxPages,
    },
    slots,
    instructions: instructions!,
    generation: {
      whenToUse: whenToUse!,
      output: output as "html" | "pdf",
      ...(readOptionalString(generation?.fileName)
        ? { fileName: readOptionalString(generation?.fileName) }
        : {}),
    },
  };
  const shapeIssues = validateTemplatePackageShape(manifest);
  issues.push(...shapeIssues);
  if (shapeIssues.some((entry) => entry.severity === "error")) return { manifest: null, issues };
  return { manifest, issues };
}

/** Returns the set of paths the manifest promises to use. */
export function manifestDeclaredPaths(manifest: TemplateManifest): string[] {
  return [
    manifest.render.layout,
    manifest.instructions,
    manifest.render.sampleData,
    ...manifest.render.styles,
    ...manifest.render.assets,
    ...Object.values(manifest.render.sampleVariants),
  ];
}

/**
 * Checks that every file the manifest declares exists in the package. The
 * caller supplies package-relative paths (already normalized).
 */
export function validateTemplateFiles(
  manifest: TemplateManifest,
  files: Iterable<string>,
): TemplateValidationIssue[] {
  const issues: TemplateValidationIssue[] = [];
  const present = new Set(files);
  for (const path of new Set(manifestDeclaredPaths(manifest))) {
    if (!present.has(path)) {
      issue(issues, "error", "missing_file", `Declared file is missing: ${path}`, { path });
    }
  }
  return issues;
}

/** Ensures the manifest itself points at the canonical package files. */
export function validateTemplatePackageShape(manifest: TemplateManifest): TemplateValidationIssue[] {
  const issues: TemplateValidationIssue[] = [];
  if (manifest.render.layout !== TEMPLATE_LAYOUT_FILE) {
    issue(issues, "warning", "nonstandard_layout", `layout is usually ${TEMPLATE_LAYOUT_FILE}`, {
      path: manifest.render.layout,
    });
  }
  if (!manifest.render.sampleData.startsWith("examples/")) {
    issue(issues, "warning", "nonstandard_sample_data", "sampleData is usually under examples/", {
      path: manifest.render.sampleData,
    });
  }
  if (!manifest.instructions.startsWith("instructions")) {
    issue(issues, "warning", "nonstandard_instructions", "instructions is usually instructions.md", {
      path: manifest.instructions,
    });
  }
  if (manifest.schemaVersion !== TEMPLATE_SCHEMA_VERSION) {
    issue(issues, "error", "unsupported_schema", `schemaVersion must be ${TEMPLATE_SCHEMA_VERSION}`);
  }
  if (manifest.render.layout === TEMPLATE_MANIFEST_FILE) {
    issue(issues, "error", "layout_is_manifest", "layout must not be template.json", {
      path: manifest.render.layout,
    });
  }
  return issues;
}
