"use client"

import { Tool } from "@/components/ui/tool"
import type { LspInput, LspToolPart } from "@/lib/build-in-tools"
import { parseFilename, toolDisplayTitle } from "@/components/tools/path"
import { t } from "@/i18n"

interface LspToolProps {
  part: LspToolPart
}

const LSP_OPERATION_KEYS: Record<LspInput["operation"], string> = {
  goToDefinition: "tool.lsp.go_to_definition",
  findReferences: "tool.lsp.find_references",
  hover: "tool.lsp.hover",
  documentSymbol: "tool.lsp.document_symbol",
  workspaceSymbol: "tool.lsp.workspace_symbol",
  goToImplementation: "tool.lsp.go_to_implementation",
  prepareCallHierarchy: "tool.lsp.prepare_call_hierarchy",
  incomingCalls: "tool.lsp.incoming_calls",
  outgoingCalls: "tool.lsp.outgoing_calls",
}

function getLspToolTitle(part: LspToolPart): string | null {
  const filename = parseFilename(part.input.filePath)
  const operation = t(LSP_OPERATION_KEYS[part.input.operation])

  if (part.state === "output-error") {
    return t("tool.lsp.attempted_in", { operation, filename })
  }

  if (part.state !== "output-available") {
    return null
  }

  return t("tool.lsp.in", { operation, filename })
}

function getLspToolDetail(part: LspToolPart): string | undefined {
  const line = part.input.line
  const character = part.input.character
  const query = part.input.query?.trim()

  const location = `L${line}:${character}`
  if (query) {
    return `${location} · ${query}`
  }

  return location
}

export function LspTool({ part }: LspToolProps) {
  return (
    <Tool
      toolPart={part}
      title={toolDisplayTitle(getLspToolTitle(part), getLspToolDetail(part))}
    />
  )
}
