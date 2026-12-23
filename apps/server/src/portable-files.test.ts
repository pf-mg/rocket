import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { listPortableFiles, planPortableFiles, writePortableFiles } from "./portable-files.js";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeWorkspace(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openwork-portable-files-"));
  tempDirs.push(dir);
  await mkdir(join(dir, ".rocket"), { recursive: true });
  return dir;
}

describe("portable files", () => {
  test("lists only extra shareable .rocket files", async () => {
    const workspaceRoot = await makeWorkspace();
    await mkdir(join(workspaceRoot, ".rocket", "agents"), { recursive: true });
    await mkdir(join(workspaceRoot, ".rocket", "plugins"), { recursive: true });
    await mkdir(join(workspaceRoot, ".rocket", "tools"), { recursive: true });
    await mkdir(join(workspaceRoot, ".rocket", "node_modules", "demo"), { recursive: true });
    await mkdir(join(workspaceRoot, ".rocket", "skills", "demo"), { recursive: true });
    await mkdir(join(workspaceRoot, ".rocket", "commands"), { recursive: true });

    await writeFile(join(workspaceRoot, ".rocket", "agents", "openwork.md"), "# agent\n", "utf8");
    await writeFile(join(workspaceRoot, ".rocket", "plugins", "router.json"), '{"enabled":true}\n', "utf8");
    await writeFile(join(workspaceRoot, ".rocket", "tools", "database.ts"), "export default {};\n", "utf8");
    await writeFile(join(workspaceRoot, ".rocket", "node_modules", "demo", "index.js"), "export default 1;\n", "utf8");
    await writeFile(join(workspaceRoot, ".rocket", "skills", "demo", "SKILL.md"), "# skill\n", "utf8");
    await writeFile(join(workspaceRoot, ".rocket", "commands", "demo.md"), "# command\n", "utf8");
    await writeFile(join(workspaceRoot, ".rocket", "config.json"), '{"version":1}\n', "utf8");
    await writeFile(join(workspaceRoot, ".rocket", "opencode.db"), "sqlite-bytes", "utf8");
    await writeFile(join(workspaceRoot, ".rocket", ".env"), "SECRET=value\n", "utf8");

    const files = await listPortableFiles(workspaceRoot);

    expect(files).toEqual([
      { path: ".rocket/agents/openwork.md", content: "# agent\n" },
      { path: ".rocket/plugins/router.json", content: '{"enabled":true}\n' },
      { path: ".rocket/tools/database.ts", content: "export default {};\n" },
    ]);
  });

  test("plans and writes validated portable files", async () => {
    const workspaceRoot = await makeWorkspace();
    const planned = planPortableFiles(workspaceRoot, [
      { path: ".rocket/agents/demo.md", content: "hello\n" },
      { path: ".rocket/tools/demo.ts", content: "export default {};\n" },
    ]);

    expect(planned[0]?.absolutePath.endsWith("/.rocket/agents/demo.md")).toBe(true);
    expect(planned[1]?.absolutePath.endsWith("/.rocket/tools/demo.ts")).toBe(true);

    await writePortableFiles(workspaceRoot, [
      { path: ".rocket/agents/demo.md", content: "hello\n" },
      { path: ".rocket/tools/demo.ts", content: "export default {};\n" },
    ]);

    const contents = await readFile(join(workspaceRoot, ".rocket", "agents", "demo.md"), "utf8");
    const toolContents = await readFile(join(workspaceRoot, ".rocket", "tools", "demo.ts"), "utf8");
    expect(contents).toBe("hello\n");
    expect(toolContents).toBe("export default {};\n");
  });

  test("rejects non-allowlisted portable files and path traversal", async () => {
    const workspaceRoot = await makeWorkspace();

    expect(() =>
      planPortableFiles(workspaceRoot, [{ path: ".rocket/.env", content: "SECRET=value" }]),
    ).toThrow(/not allowed/i);

    expect(() =>
      planPortableFiles(workspaceRoot, [{ path: ".rocket/package.json", content: "{}" }]),
    ).toThrow(/not allowed/i);

    expect(() =>
      planPortableFiles(workspaceRoot, [{ path: ".rocket/config.json", content: "{}" }]),
    ).toThrow(/not allowed/i);

    expect(() =>
      planPortableFiles(workspaceRoot, [{ path: "../outside.md", content: "oops" }]),
    ).toThrow(/invalid/i);

    expect(() =>
      planPortableFiles(workspaceRoot, [{ path: ".rocket/node_modules/demo/index.js", content: "oops" }]),
    ).toThrow(/not allowed/i);
  });
});
