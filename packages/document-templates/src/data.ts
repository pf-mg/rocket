import type { TemplateManifest, TemplateSlot, TemplateValidationIssue } from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function issue(
  issues: TemplateValidationIssue[],
  severity: TemplateValidationIssue["severity"],
  code: string,
  message: string,
  extra?: { slot?: string },
): void {
  issues.push({ severity, code, message, ...extra });
}

function validateValue(
  issues: TemplateValidationIssue[],
  slot: TemplateSlot,
  value: unknown,
  path: string,
): void {
  if (value === undefined || value === null) {
    if (slot.required) issue(issues, "error", "missing_required_slot", `Required slot is missing: ${path}`, { slot: path });
    return;
  }

  switch (slot.type) {
    case "text":
    case "markdown":
    case "html":
    case "date": {
      if (typeof value !== "string") {
        issue(issues, "error", "invalid_slot_value", `${path} must be a string`, { slot: path });
        return;
      }
      if (slot.maxLength && value.length > slot.maxLength) {
        issue(issues, "error", "slot_too_long", `${path} must be at most ${slot.maxLength} characters`, { slot: path });
      }
      if (slot.enum && !slot.enum.includes(value)) {
        issue(issues, "warning", "slot_not_in_enum", `${path} is not one of the declared enum values`, { slot: path });
      }
      return;
    }
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        issue(issues, "error", "invalid_slot_value", `${path} must be a finite number`, { slot: path });
      }
      return;
    }
    case "boolean": {
      if (typeof value !== "boolean") {
        issue(issues, "error", "invalid_slot_value", `${path} must be a boolean`, { slot: path });
      }
      return;
    }
    case "image": {
      if (typeof value !== "string") {
        issue(issues, "error", "invalid_slot_value", `${path} must be an asset path or data URI`, { slot: path });
      }
      return;
    }
    case "table": {
      if (Array.isArray(value)) {
        for (const [index, row] of value.entries()) {
          if (!Array.isArray(row) && !isRecord(row)) {
            issue(issues, "error", "invalid_table_row", `${path}[${index}] must be an array or object`, { slot: path });
          }
        }
        return;
      }
      if (!isRecord(value) || !Array.isArray(value.rows)) {
        issue(issues, "error", "invalid_table", `${path} must contain a rows array`, { slot: path });
        return;
      }
      for (const [index, row] of value.rows.entries()) {
        if (!Array.isArray(row) && !isRecord(row)) {
          issue(issues, "error", "invalid_table_row", `${path}.rows[${index}] must be an array or object`, { slot: path });
        }
      }
      if (value.columns !== undefined && !Array.isArray(value.columns)) {
        issue(issues, "error", "invalid_table_columns", `${path}.columns must be an array`, { slot: path });
      }
      return;
    }
    case "list": {
      if (!Array.isArray(value)) {
        issue(issues, "error", "invalid_slot_value", `${path} must be an array`, { slot: path });
        return;
      }
      const item = slot.item;
      if (!item) return;
      for (const [index, entry] of value.entries()) {
        validateValue(issues, item, entry, `${path}[${index}]`);
      }
      return;
    }
    case "object": {
      if (!isRecord(value)) {
        issue(issues, "error", "invalid_slot_value", `${path} must be an object`, { slot: path });
        return;
      }
      const fields = slot.fields ?? {};
      for (const [key, field] of Object.entries(fields)) {
        validateValue(issues, field, value[key], `${path}.${key}`);
      }
      for (const key of Object.keys(value)) {
        if (!(key in fields)) {
          issue(issues, "warning", "unknown_slot_field", `${path}.${key} is not declared in the slot schema`, { slot: path });
        }
      }
      return;
    }
  }
}

export function validateTemplateData(
  manifest: TemplateManifest,
  data: unknown,
): TemplateValidationIssue[] {
  const issues: TemplateValidationIssue[] = [];
  if (!isRecord(data)) {
    return [{
      severity: "error",
      code: "invalid_data",
      message: "Template data must be an object",
    }];
  }
  for (const [key, slot] of Object.entries(manifest.slots)) {
    validateValue(issues, slot, data[key], key);
  }
  for (const key of Object.keys(data)) {
    if (!(key in manifest.slots)) {
      issue(issues, "warning", "unknown_slot", `${key} is not declared in the template manifest`, { slot: key });
    }
  }
  return issues;
}

function sampleValue(slot: TemplateSlot): unknown {
  if (slot.default !== undefined) return slot.default;
  switch (slot.type) {
    case "text":
      return slot.label ? `${slot.label} de exemplo` : "Texto de exemplo";
    case "markdown":
      return "Este é um conteúdo de exemplo em Markdown.\n\n- Primeiro item\n- Segundo item";
    case "html":
      return `<div class="ow-html-example"><p>${slot.label ? `${slot.label} de exemplo` : "Conteúdo HTML de exemplo"}</p></div>`;
    case "number":
      return 10;
    case "date":
      return "2026-01-01";
    case "image":
      return "";
    case "boolean":
      return true;
    case "table": {
      const columns = slot.columns?.length ? slot.columns : ["Coluna 1", "Coluna 2"];
      return {
        columns,
        rows: [columns.map((_column, index) => `Exemplo ${index + 1}`)],
      };
    }
    case "list":
      return slot.item ? [sampleValue(slot.item)] : [];
    case "object": {
      const result: Record<string, unknown> = {};
      for (const [key, field] of Object.entries(slot.fields ?? {})) {
        result[key] = sampleValue(field);
      }
      return result;
    }
  }
}

/** Builds generic sample data that satisfies every required slot. */
export function generateSampleData(manifest: TemplateManifest): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const [key, slot] of Object.entries(manifest.slots)) {
    data[key] = sampleValue(slot);
  }
  return data;
}
