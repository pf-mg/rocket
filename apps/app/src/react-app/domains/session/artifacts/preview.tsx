/** @jsxImportSource react */
import type * as React from "react";
import { Loader2 } from "lucide-react";

import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { MarkdownBlock } from "../surface/markdown";

interface PreviewLoadingProps extends React.ComponentProps<"div"> {}

export function PreviewLoading({ className, ...props }: PreviewLoadingProps) {
  return (
    <div className={cn("flex h-full items-center justify-center text-muted-foreground", className)} {...props}>
      <Loader2 className="size-4 animate-spin" />
    </div>
  );
}

interface PreviewErrorProps extends React.ComponentProps<"div"> {
  message: string;
}

export function PreviewError({ message, className, ...props }: PreviewErrorProps) {
  return <div className={cn("p-4 text-sm text-muted-foreground", className)} {...props}>{message}</div>;
}

interface PlainTextProps extends React.ComponentProps<"pre"> {
  content: string;
}

export function PlainText({ content, className, ...props }: PlainTextProps) {
  return <pre className={cn("h-full overflow-auto p-4 text-xs leading-5 text-foreground whitespace-pre-wrap", className)} {...props}>{content}</pre>;
}

interface MarkdownPreviewProps extends React.ComponentProps<"div"> {
  content: string;
  diagramSource?: "mermaid" | "graphviz" | null;
}

function diagramSourceMarkdown(content: string, kind: "mermaid" | "graphviz") {
  let longestBacktickRun = 2;
  let currentBacktickRun = 0;
  for (const character of content) {
    currentBacktickRun = character === "`" ? currentBacktickRun + 1 : 0;
    if (currentBacktickRun > longestBacktickRun) longestBacktickRun = currentBacktickRun;
  }
  const fence = "`".repeat(longestBacktickRun + 1);
  const language = kind === "graphviz" ? "dot" : "mermaid";
  return `${fence}${language}\n${content}\n${fence}`;
}

export function MarkdownPreview({ content, diagramSource = null, className, ...props }: MarkdownPreviewProps) {
  return (
    <div data-openwork-markdown-preview="" data-openwork-diagram-artifact={diagramSource ?? undefined} className={cn("h-full overflow-auto p-4", className)} {...props}>
      <MarkdownBlock text={diagramSource ? diagramSourceMarkdown(content, diagramSource) : content} />
    </div>
  );
}

interface TextHTMLPreviewProps {
  type: "text";
  title: string;
  content: string;
}

interface BinaryHTMLPreviewProps {
  type: "binary";
  title: string;
  url: string;
}

type HTMLPreviewProps = { className?: string } & (TextHTMLPreviewProps | BinaryHTMLPreviewProps);

// Workspace HTML is untrusted. srcdoc and app-created blob: URLs inherit the
// app's origin, so the frame must never get allow-same-origin: its scripts
// would reach the desktop bridge. Without it they run in an opaque origin.
export const HTML_PREVIEW_SANDBOX = "allow-scripts";

export function HTMLPreview({ className, ...props }: HTMLPreviewProps) {
  if (props.type === "text") {
    return <iframe srcDoc={props.content} title={props.title} className={cn("h-full w-full border-0", className)} sandbox={HTML_PREVIEW_SANDBOX} />;
  }

  return <iframe src={props.url} title={props.title} className={cn("h-full w-full border-0", className)} sandbox={HTML_PREVIEW_SANDBOX} />;
}

export { PdfPreview } from "./pdf-preview";

interface ImagePreviewProps extends React.ComponentProps<"div"> {
  src: string;
  alt: string;
}

export function ImagePreview({ src, alt, className, ...props }: ImagePreviewProps) {
  return (
    <div className={cn("flex h-full items-center justify-center overflow-auto bg-muted/30 p-3", className)} {...props}>
      <img src={src} alt={alt} className="max-h-full max-w-full object-contain" />
    </div>
  );
}

interface PreviewUnavailableProps extends React.ComponentProps<"div"> {}

export function PreviewUnavailable({ className, ...props }: PreviewUnavailableProps) {
  return <div className={cn("p-4 text-sm text-muted-foreground", className)} {...props}>{t("panel.preview_unavailable")}</div>;
}
