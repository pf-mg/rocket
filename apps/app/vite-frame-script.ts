import { build, type Plugin } from "vite";

const SUFFIX = "?frame-script";

/**
 * `import source from "./frame?frame-script"` bundles the module and its
 * dependencies into one classic script and returns it as a string.
 *
 * Sandboxed previews run in an opaque origin, which cannot load the app's own
 * modules over file:// in the packaged build, so their code has to be inlined
 * into the frame document.
 */
export function frameScriptPlugin(): Plugin {
  return {
    name: "rocket-frame-script",
    enforce: "pre",
    async resolveId(source, importer) {
      if (!source.endsWith(SUFFIX)) return null;
      const resolved = await this.resolve(source.slice(0, -SUFFIX.length), importer, { skipSelf: true });
      return resolved ? `${resolved.id}${SUFFIX}` : null;
    },
    async load(id) {
      if (!id.endsWith(SUFFIX)) return null;
      const entry = id.slice(0, -SUFFIX.length);
      const result = await build({
        configFile: false,
        publicDir: false,
        logLevel: "warn",
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        build: {
          write: false,
          target: "esnext",
          minify: "esbuild",
          lib: { entry, formats: ["iife"], name: "RocketFrame" },
        },
      });
      const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) => ("output" in item ? item.output : []));
      const chunks = outputs.filter((item) => item.type === "chunk");
      if (chunks.length !== 1) throw new Error(`Expected one script for ${entry}, got ${chunks.length}.`);
      for (const moduleId of chunks[0].moduleIds) {
        if (!moduleId.includes("node_modules") && !moduleId.startsWith("\0")) this.addWatchFile(moduleId);
      }
      return `export default ${JSON.stringify(chunks[0].code)};`;
    },
  };
}
