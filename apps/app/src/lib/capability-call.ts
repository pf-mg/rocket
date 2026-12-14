import type { DynamicToolUIPart } from "ai"

import { t } from "@/i18n"

/**
 * Paper rendering rules — "Capability calls → sentences":
 * never render raw JSON. Map connection name → service ("Granola"),
 * tool name → verb ("Asking about…"), body.query → quoted plain text.
 * IDs and schema digests live under "Technical details", collapsed.
 */

export type CapabilityCallSentence = {
  /** Human service name, e.g. "Granola" or "OpenWork Cloud". */
  service: string | null
  /** Present-tense line while the call runs. */
  present: string
  /** Past-tense line once the call completed. */
  past: string
}

const PAST_TENSE_KEYS: Record<string, string> = {
  ask: "capability.verb.past.ask",
  search: "capability.verb.past.search",
  find: "capability.verb.past.find",
  get: "capability.verb.past.get",
  fetch: "capability.verb.past.fetch",
  list: "capability.verb.past.list",
  read: "capability.verb.past.read",
  check: "capability.verb.past.check",
  create: "capability.verb.past.create",
  add: "capability.verb.past.add",
  send: "capability.verb.past.send",
  update: "capability.verb.past.update",
  delete: "capability.verb.past.delete",
  remove: "capability.verb.past.remove",
  execute: "capability.verb.past.execute",
  run: "capability.verb.past.run",
  open: "capability.verb.past.open",
  query: "capability.verb.past.query",
  act: "capability.verb.past.act",
  navigate: "capability.verb.past.navigate",
  observe: "capability.verb.past.observe",
  extract: "capability.verb.past.extract",
  tabs: "capability.verb.past.tabs",
}

const PRESENT_TENSE_KEYS: Record<string, string> = {
  ask: "capability.verb.present.ask",
  search: "capability.verb.present.search",
  find: "capability.verb.present.find",
  get: "capability.verb.present.get",
  fetch: "capability.verb.present.fetch",
  list: "capability.verb.present.list",
  read: "capability.verb.present.read",
  check: "capability.verb.present.check",
  create: "capability.verb.present.create",
  add: "capability.verb.present.add",
  send: "capability.verb.present.send",
  update: "capability.verb.present.update",
  delete: "capability.verb.present.delete",
  remove: "capability.verb.present.remove",
  execute: "capability.verb.present.execute",
  run: "capability.verb.present.run",
  open: "capability.verb.present.open",
  query: "capability.verb.present.query",
  act: "capability.verb.present.act",
  navigate: "capability.verb.present.navigate",
  observe: "capability.verb.present.observe",
  extract: "capability.verb.present.extract",
  tabs: "capability.verb.present.tabs",
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Tool outputs arrive as objects or JSON strings depending on transport. */
export function parseRecord(value: unknown): Record<string, unknown> | null {
  if (isRecord(value)) return value
  if (typeof value !== "string") return null
  try {
    const parsed: unknown = JSON.parse(value)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function titleCase(slug: string): string {
  return slug
    .split(/[-_.\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ")
}

/** Human service name; translatable service names fall back to the raw name. */
function serviceName(slug: string): string {
  const key = `capability.service.${slug.toLowerCase()}`
  const translated = t(key)
  return translated === key ? titleCase(slug) : translated
}

function humanize(slug: string): string {
  return slug.split(/[-_.\s]+/).filter(Boolean).join(" ")
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** Pull a short human query out of a capability call input, if one exists. */
function extractQuery(input: unknown, max = 80): string | null {
  if (!isRecord(input)) return null
  const direct = input.query ?? input.q ?? input.search ?? input.prompt
  if (typeof direct === "string" && direct.trim()) return truncate(direct.trim(), max)
  // Bodies arrive as objects or as a JSON string, depending on how the
  // capability was invoked.
  const body = parseRecord(input.body)
  if (body) {
    const nested = body.query ?? body.q ?? body.search ?? body.prompt ?? body.question ?? body.message ?? body.text
    if (typeof nested === "string" && nested.trim()) return truncate(nested.trim(), max)
  }
  return null
}

/**
 * Full natural-language ask behind a capability call, for the failed-call
 * card's quote block (Paper "Failed Call Card" · Query Quote).
 */
export function getCapabilityCallQuote(part: DynamicToolUIPart): string | null {
  return extractQuery(part.input, 280)
}

/** "granola.ask-about-meetings" or "granola/ask_about_meetings" → parts. */
function splitCapabilityName(name: string): { service: string; action: string } | null {
  const separator = name.includes(".") ? "." : name.includes("/") ? "/" : null
  if (!separator) return null
  const index = name.indexOf(separator)
  const service = name.slice(0, index)
  const action = name.slice(index + 1)
  if (!service || !action) return null
  return { service, action }
}

function verbPhrase(action: string, tense: "present" | "past"): string {
  const words = action.split(/[-_.\s]+/).filter(Boolean)
  const first = words[0]?.toLowerCase()
  const key = first ? (tense === "past" ? PAST_TENSE_KEYS[first] : PRESENT_TENSE_KEYS[first]) : undefined
  if (key) {
    const mapped = t(key)
    return [mapped, ...words.slice(1)].join(" ")
  }
  return t(
    tense === "past" ? "capability.verb.past.generic" : "capability.verb.present.generic",
    { action: humanize(action) },
  )
}

/**
 * Build the human sentence for a dynamic (MCP / capability) tool call.
 * Tool names follow "{connection}_{tool}", e.g.
 * "openwork-cloud_search_capabilities".
 */
export function getCapabilityCallSentence(
  part: DynamicToolUIPart,
  options?: { includeQuery?: boolean },
): CapabilityCallSentence {
  const toolName = part.toolName
  const query = options?.includeQuery === false ? null : extractQuery(part.input)
  const quoted = query ? ` “${query}”` : ""

  if (toolName.endsWith("search_capabilities")) {
    return {
      service: null,
      present: query
        ? t("capability.searching_connections_for", { query })
        : t("capability.searching_connections"),
      past: query
        ? t("capability.searched_connections_for", { query })
        : t("capability.searched_connections"),
    }
  }

  if (toolName.endsWith("execute_capability")) {
    const name = isRecord(part.input) && typeof part.input.name === "string" ? part.input.name : null
    const split = name ? splitCapabilityName(name) : null
    if (split) {
      const service = serviceName(split.service)
      const suffix = quoted ? ` —${quoted}` : ""
      return {
        service,
        present: `${verbPhrase(split.action, "present")} · ${service}${suffix}`,
        past: `${verbPhrase(split.action, "past")} · ${service}${suffix}`,
      }
    }

    // Org MCP capabilities arrive as "mcp:<connection-id>:<tool_name>". The
    // connection id is opaque, so the trailing tool name carries the meaning
    // ("query_granola_meetings" → "Queried granola meetings").
    if (name?.startsWith("mcp:")) {
      const action = name.split(":").filter(Boolean).at(-1)
      if (action) {
        const suffix = quoted ? ` —${quoted}` : ""
        return {
          service: null,
          present: `${verbPhrase(action, "present")}${suffix}`,
          past: `${verbPhrase(action, "past")}${suffix}`,
        }
      }
    }

    // "plugin:plg_…:cob_…" refs are opaque; the human name only exists in
    // the output ({ kind: "skill", plugin: "Plan My Day", … }).
    if (name?.startsWith("plugin:")) {
      const output = parseRecord("output" in part ? part.output : undefined)
      const kind = typeof output?.kind === "string" ? output.kind : "plugin"
      const pluginName = typeof output?.plugin === "string"
        ? output.plugin
        : typeof output?.name === "string"
          ? humanize(output.name)
          : null
      return {
        service: pluginName,
        present: pluginName
          ? t("capability.plugin.using_named", { kind, name: pluginName })
          : t("capability.plugin.using_generic", { kind }),
        past: pluginName
          ? t("capability.plugin.used_named", { kind, name: pluginName })
          : t("capability.plugin.used_generic", { kind }),
      }
    }

    // Native camelCase capabilities, e.g.
    // "getCapabilitiesGoogleWorkspaceCalendarEvents".
    if (name) {
      const words = name.split(/(?=[A-Z])|[-_.\s]+/).filter(Boolean)
      const first = words[0]?.toLowerCase()
      const pastKey = first ? PAST_TENSE_KEYS[first] : undefined
      const presentKey = first ? PRESENT_TENSE_KEYS[first] : undefined
      let rest = words.slice(1)
      if (/^capabilit(y|ies)$/i.test(rest[0] ?? "")) rest = rest.slice(1)
      if (pastKey && presentKey && rest.length > 0) {
        const phrase = rest.join(" ")
        return {
          service: null,
          present: `${t(presentKey)} ${phrase}`,
          past: `${t(pastKey)} ${phrase}`,
        }
      }
    }

    return {
      service: null,
      present: query
        ? t("capability.running_for", { query })
        : t("capability.running"),
      past: query
        ? t("capability.ran_for", { query })
        : t("capability.ran"),
    }
  }

  // Generic "{connection}_{tool}" MCP tools.
  const underscore = toolName.indexOf("_")
  if (underscore > 0) {
    const service = serviceName(toolName.slice(0, underscore))
    const action = toolName.slice(underscore + 1)
    const suffix = quoted ? ` —${quoted}` : ""
    return {
      service,
      present: `${verbPhrase(action, "present")} · ${service}${suffix}`,
      past: `${verbPhrase(action, "past")} · ${service}${suffix}`,
    }
  }

  const suffix = quoted ? ` —${quoted}` : ""
  return {
    service: null,
    present: `${verbPhrase(toolName, "present")}${suffix}`,
    past: `${verbPhrase(toolName, "past")}${suffix}`,
  }
}
