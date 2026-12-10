# @openwork/document-templates

Pure TypeScript primitives for Rocket document templates. The package runs in
Bun, Node, and the browser and has no runtime dependency on React or the app.

## Responsibilities

- Parse and validate `template.json`.
- Validate content data against the manifest slots.
- Generate generic sample data.
- Render the small template language (`{{slot}}`, `{{#each}}`, `{{#if}}`).
- Render Markdown slots and table slots.
- Inline CSS, fonts, and images as data URIs.
- Sanitize rendered HTML and CSS for sandboxed previews.
- Normalize template package paths.

## Not in this package

- File-system inventory, drafts, publishing, and HTTP routes. Those live in
  `apps/server/src/templates.ts` and `apps/server/src/routes/templates.ts`.
- The Studio UI and AI editing loop. Those belong to a later phase.

## Test

```bash
pnpm --filter @openwork/document-templates test
pnpm --filter @openwork/document-templates typecheck
```
