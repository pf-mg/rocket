/**
 * Office files are untrusted. They are parsed and rendered only inside a frame
 * that has an opaque origin (no allow-same-origin), so nothing in them can
 * reach the desktop bridge, storage, or the local server. Inside the frame, the
 * policy below runs only our nonce-bearing script and blocks every network
 * request, so a document can neither run inline handlers nor report that it was
 * opened by loading a remote image.
 */
export const OFFICE_PREVIEW_SANDBOX = "allow-scripts";

export function officeFramePolicy(nonce: string) {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data: blob:",
    "media-src data: blob:",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}

/** Keep the HTML parser from ending the inline script early. */
function inlineScript(source: string) {
  return source.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "\\x3C!--");
}

export function officeFrameDocument(input: { script: string; nonce: string; colorScheme: "light" | "dark" }) {
  return `<!doctype html>
<html style="color-scheme:${input.colorScheme}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${officeFramePolicy(input.nonce)}">
<style>
html,body{margin:0;height:100%;background:transparent}
#scroll{height:100%;overflow:auto;box-sizing:border-box}
#root{color-scheme:light;color:#000}
</style>
</head>
<body><div id="scroll"><div id="root"></div></div><script nonce="${input.nonce}">${inlineScript(input.script)}</script></body>
</html>`;
}
