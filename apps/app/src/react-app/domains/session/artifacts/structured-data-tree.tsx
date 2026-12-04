/** @jsxImportSource react */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ClipboardCopy,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  Copy,
  Search,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

import {
  jsonPathForIndex,
  jsonPathForKey,
  MAX_STRUCTURED_DATA_CHARS,
  parseStructuredJson,
  parseStructuredXml,
  xmlPathForAttribute,
  xmlPathForChild,
  type StructuredDataKind,
  type XmlElement,
} from "./structured-data";

type TreeExpansionSignal = {
  id: number;
  mode: "expand" | "collapse";
};

type StructuredDataTreeProps = {
  content: string;
  kind: StructuredDataKind;
  onShowCode: () => void;
};

function isContainer(value: unknown): value is Record<string, unknown> | unknown[] {
  return typeof value === "object" && value !== null;
}

function jsonEntries(value: Record<string, unknown> | unknown[]): Array<[string, unknown]> {
  if (Array.isArray(value)) {
    return value.map((entry, index) => [String(index), entry]);
  }
  return Object.entries(value);
}

function jsonValueText(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (value === null) return "null";
  return String(value);
}

function jsonValueClass(value: unknown): string {
  if (typeof value === "string") return "text-emerald-11";
  if (typeof value === "number") return "text-sky-11";
  if (typeof value === "boolean") return "text-amber-11";
  if (value === null) return "text-gray-9";
  return "text-gray-10";
}

function copyValueText(value: unknown): string {
  if (typeof value === "string") return value;
  if (isContainer(value)) return JSON.stringify(value, null, 2);
  return jsonValueText(value);
}

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(t("tree.copied"));
  } catch {
    // Ignore clipboard failures.
  }
}

function collectJsonMatches(
  value: unknown,
  label: string,
  path: string,
  query: string,
  matches: Set<string>,
): boolean {
  let matched = label.toLowerCase().includes(query);

  if (isContainer(value)) {
    for (const [key, child] of jsonEntries(value)) {
      const childPath = Array.isArray(value)
        ? jsonPathForIndex(path, Number(key))
        : jsonPathForKey(path, key);
      if (collectJsonMatches(child, key, childPath, query, matches)) {
        matched = true;
      }
    }
  } else {
    matched ||= jsonValueText(value).toLowerCase().includes(query);
  }

  if (matched) matches.add(path);
  return matched;
}

function JsonNode(props: {
  label: string;
  value: unknown;
  path: string;
  depth: number;
  queryMatches: Set<string> | null;
  expansion: TreeExpansionSignal | null;
  defaultOpen?: boolean;
}) {
  const containerValue = isContainer(props.value) ? props.value : null;
  const container = containerValue !== null;
  const [open, setOpen] = useState(Boolean(props.defaultOpen));

  useEffect(() => {
    if (!props.expansion) return;
    setOpen(props.expansion.mode === "expand");
  }, [props.expansion]);

  useEffect(() => {
    if (props.queryMatches && container && props.queryMatches.has(props.path)) {
      setOpen(true);
    }
  }, [container, props.path, props.queryMatches]);

  if (props.queryMatches && !props.queryMatches.has(props.path)) {
    return null;
  }

  const valueText = containerValue
    ? Array.isArray(containerValue)
      ? `[${containerValue.length}]`
      : `{${Object.keys(containerValue).length}}`
    : jsonValueText(props.value);

  return (
    <div role="treeitem" aria-expanded={container ? open : undefined}>
      <div
        className="group/node flex min-w-0 items-start gap-1 rounded-md py-0.5 hover:bg-muted/50"
        style={{ paddingLeft: props.depth * 14 }}
      >
        {container ? (
          <button
            type="button"
            className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={open ? t("tree.collapse_node") : t("tree.expand_node")}
            aria-expanded={open}
            onClick={() => setOpen((current) => !current)}
          >
            <ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
          </button>
        ) : (
          <span className="size-4 shrink-0" />
        )}

        <span className="shrink-0 text-violet-11">{props.label}</span>
        <span className="shrink-0 text-muted-foreground">:</span>
        <span className={cn("min-w-0 truncate", jsonValueClass(props.value))} title={valueText}>
          {valueText}
        </span>

        <span className="ms-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/node:opacity-100 group-focus-within/node:opacity-100">
          <button
            type="button"
            className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={t("tree.copy_path")}
            title={t("tree.copy_path")}
            onClick={() => void copyText(props.path)}
          >
            <Copy className="size-3" />
          </button>
          <button
            type="button"
            className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={t("tree.copy_value")}
            title={t("tree.copy_value")}
            onClick={() => void copyText(copyValueText(props.value))}
          >
            <ClipboardCopy className="size-3" />
          </button>
        </span>
      </div>

      {containerValue && open ? (
        <div role="group">
          {jsonEntries(containerValue).map(([key, child]) => (
            <JsonNode
              key={`${props.path}:${key}`}
              label={key}
              value={child}
              path={Array.isArray(containerValue)
                ? jsonPathForIndex(props.path, Number(key))
                : jsonPathForKey(props.path, key)}
              depth={props.depth + 1}
              queryMatches={props.queryMatches}
              expansion={props.expansion}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function collectXmlMatches(
  element: XmlElement,
  path: string,
  query: string,
  matches: Set<string>,
): boolean {
  let matched = element.name.toLowerCase().includes(query);
  for (const attribute of element.attributes) {
    if (
      attribute.name.toLowerCase().includes(query)
      || attribute.value.toLowerCase().includes(query)
    ) {
      matched = true;
      matches.add(xmlPathForAttribute(path, attribute.name));
    }
  }
  if (element.text?.toLowerCase().includes(query)) {
    matched = true;
    matches.add(`${path}/#text`);
  }

  const counts = new Map<string, number>();
  for (const child of element.children) {
    const index = (counts.get(child.name) ?? 0) + 1;
    counts.set(child.name, index);
    if (collectXmlMatches(child, xmlPathForChild(path, child.name, index), query, matches)) {
      matched = true;
    }
  }

  if (matched) matches.add(path);
  return matched;
}

function XmlNode(props: {
  element: XmlElement;
  path: string;
  depth: number;
  queryMatches: Set<string> | null;
  expansion: TreeExpansionSignal | null;
  defaultOpen?: boolean;
}) {
  const hasContent = props.element.attributes.length > 0
    || props.element.children.length > 0
    || Boolean(props.element.text);
  const [open, setOpen] = useState(Boolean(props.defaultOpen));

  useEffect(() => {
    if (!props.expansion) return;
    setOpen(props.expansion.mode === "expand");
  }, [props.expansion]);

  useEffect(() => {
    if (props.queryMatches && props.queryMatches.has(props.path)) {
      setOpen(true);
    }
  }, [props.path, props.queryMatches]);

  if (props.queryMatches && !props.queryMatches.has(props.path)) {
    return null;
  }

  const childCounts = new Map<string, number>();
  const children = props.element.children.map((child) => {
    const index = (childCounts.get(child.name) ?? 0) + 1;
    childCounts.set(child.name, index);
    return {
      child,
      path: xmlPathForChild(props.path, child.name, index),
    };
  });

  return (
    <div role="treeitem" aria-expanded={hasContent ? open : undefined}>
      <div
        className="group/node flex min-w-0 items-start gap-1 rounded-md py-0.5 hover:bg-muted/50"
        style={{ paddingLeft: props.depth * 14 }}
      >
        {hasContent ? (
          <button
            type="button"
            className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={open ? t("tree.collapse_node") : t("tree.expand_node")}
            aria-expanded={open}
            onClick={() => setOpen((current) => !current)}
          >
            <ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
          </button>
        ) : (
          <span className="size-4 shrink-0" />
        )}

        <span className="shrink-0 text-sky-11">&lt;{props.element.name}</span>
        <span className="shrink-0 text-muted-foreground">
          {props.element.attributes.length > 0
            ? ` ${t("tree.attribute_count", { count: props.element.attributes.length })}`
            : ""}
          {props.element.children.length > 0
            ? ` ${t("tree.child_count", { count: props.element.children.length })}`
            : ""}
          {hasContent ? ">" : " />"}
        </span>

        <span className="ms-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/node:opacity-100 group-focus-within/node:opacity-100">
          <button
            type="button"
            className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={t("tree.copy_path")}
            title={t("tree.copy_path")}
            onClick={() => void copyText(props.path)}
          >
            <Copy className="size-3" />
          </button>
        </span>
      </div>

      {hasContent && open ? (
        <div role="group">
          {props.element.attributes.map((attribute) => {
            const attributePath = xmlPathForAttribute(props.path, attribute.name);
            if (props.queryMatches && !props.queryMatches.has(attributePath)) return null;
            return (
              <div
                key={attribute.name}
                className="group/node flex min-w-0 items-start gap-1 rounded-md py-0.5 hover:bg-muted/50"
                style={{ paddingLeft: (props.depth + 1) * 14 }}
              >
                <span className="size-4 shrink-0" />
                <span className="shrink-0 text-amber-11">@{attribute.name}</span>
                <span className="shrink-0 text-muted-foreground">=</span>
                <span className="min-w-0 truncate text-emerald-11" title={attribute.value}>
                  {JSON.stringify(attribute.value)}
                </span>
                <span className="ms-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/node:opacity-100 group-focus-within/node:opacity-100">
                  <button
                    type="button"
                    className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label={t("tree.copy_path")}
                    title={t("tree.copy_path")}
                    onClick={() => void copyText(attributePath)}
                  >
                    <Copy className="size-3" />
                  </button>
                  <button
                    type="button"
                    className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label={t("tree.copy_value")}
                    title={t("tree.copy_value")}
                    onClick={() => void copyText(attribute.value)}
                  >
                    <ClipboardCopy className="size-3" />
                  </button>
                </span>
              </div>
            );
          })}

          {props.element.text ? (
            (() => {
              const textPath = `${props.path}/#text`;
              if (props.queryMatches && !props.queryMatches.has(textPath)) return null;
              return (
                <div
                  className="group/node flex min-w-0 items-start gap-1 rounded-md py-0.5 hover:bg-muted/50"
                  style={{ paddingLeft: (props.depth + 1) * 14 }}
                >
                  <span className="size-4 shrink-0" />
                  <span className="shrink-0 text-gray-9">#text</span>
                  <span className="min-w-0 truncate text-emerald-11" title={props.element.text}>
                    {JSON.stringify(props.element.text)}
                  </span>
                  <span className="ms-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/node:opacity-100 group-focus-within/node:opacity-100">
                    <button
                      type="button"
                      className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label={t("tree.copy_value")}
                      title={t("tree.copy_value")}
                      onClick={() => void copyText(props.element.text ?? "")}
                    >
                      <ClipboardCopy className="size-3" />
                    </button>
                  </span>
                </div>
              );
            })()
          ) : null}

          {children.map(({ child, path }) => (
            <XmlNode
              key={path}
              element={child}
              path={path}
              depth={props.depth + 1}
              queryMatches={props.queryMatches}
              expansion={props.expansion}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function StructuredDataTree({ content, kind, onShowCode }: StructuredDataTreeProps) {
  const [query, setQuery] = useState("");
  const [expansion, setExpansion] = useState<TreeExpansionSignal | null>(null);
  const expansionId = useRef(0);
  const tooLarge = content.length > MAX_STRUCTURED_DATA_CHARS;
  const parsed = useMemo(() => {
    if (tooLarge) {
      return {
        ok: false as const,
        error: t("tree.too_large_desc"),
      };
    }
    return kind === "xml" ? parseStructuredXml(content) : parseStructuredJson(content);
  }, [content, kind, tooLarge]);

  const normalizedQuery = query.trim().toLowerCase();
  const matchPaths = useMemo(() => {
    if (!normalizedQuery || !parsed.ok) return null;
    const matches = new Set<string>();
    if (kind === "xml") {
      collectXmlMatches(parsed.value as XmlElement, `/${(parsed.value as XmlElement).name}`, normalizedQuery, matches);
    } else {
      collectJsonMatches(parsed.value, "$", "$", normalizedQuery, matches);
    }
    return matches;
  }, [kind, normalizedQuery, parsed]);

  const setExpansionMode = (mode: TreeExpansionSignal["mode"]) => {
    expansionId.current += 1;
    setExpansion({ id: expansionId.current, mode });
  };

  if (!parsed.ok) {
    return (
      <div className="flex h-full flex-col items-start gap-2 p-4 text-sm">
        <div className="font-medium text-foreground">
          {tooLarge ? t("tree.too_large") : t("tree.parse_error")}
        </div>
        <div className="max-h-24 overflow-auto text-xs text-muted-foreground">{parsed.error}</div>
        <Button type="button" size="sm" variant="outline" onClick={onShowCode}>
          {t("tree.show_code")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <div className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute inset-s-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("tree.search_placeholder")}
            aria-label={t("tree.search_placeholder")}
            className="h-8 ps-7 text-xs"
          />
        </div>
        <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-[11px]" onClick={() => setExpansionMode("expand")}>
          <ChevronsDown className="size-3" />
          {t("tree.expand_all")}
        </Button>
        <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-[11px]" onClick={() => setExpansionMode("collapse")}>
          <ChevronsUp className="size-3" />
          {t("tree.collapse_all")}
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-5">
        {matchPaths && matchPaths.size === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-center text-muted-foreground">
            <div className="font-medium text-foreground">{t("tree.no_results")}</div>
            <div className="text-xs">{t("tree.no_results_desc")}</div>
          </div>
        ) : kind === "xml" ? (
          <div role="tree">
            <XmlNode
              element={parsed.value as XmlElement}
              path={`/${(parsed.value as XmlElement).name}`}
              depth={0}
              queryMatches={matchPaths}
              expansion={expansion}
              defaultOpen
            />
          </div>
        ) : (
          <div role="tree">
            <JsonNode
              label="$"
              value={parsed.value}
              path="$"
              depth={0}
              queryMatches={matchPaths}
              expansion={expansion}
              defaultOpen
            />
          </div>
        )}
      </div>
    </div>
  );
}
