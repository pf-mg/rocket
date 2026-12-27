import { defineConfig } from "tsup"

/**
 * The desktop server imports this entry under plain Node, and
 * `@openwork/types` only publishes TypeScript sources: bundle its schemas.
 */
export default defineConfig({
  clean: false,
  entry: { schedule: "src/schedule-entry.ts" },
  external: ["zod"],
  noExternal: ["@openwork/types"],
  format: ["esm"],
  target: "es2022",
})
