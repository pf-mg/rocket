import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_ENGINE_CONFIG,
  diagnoseEngineConfigError,
  parseEngineConfigError,
  restoreDefaultEngineConfig,
} from "./engine-config-error.mjs";

const SAMPLE = "Configuration is invalid at C:\\Users\\Ana Maria\\opencode.json\n↳ Unrecognized key: \"mcp.servers\"\n↳ linha 2\n";

describe("parseEngineConfigError", () => {
  it("extrai o arquivo e as linhas de detalhe", () => {
    assert.deepEqual(parseEngineConfigError(SAMPLE), {
      file: "C:\\Users\\Ana Maria\\opencode.json",
      details: ["Unrecognized key: \"mcp.servers\"", "linha 2"],
    });
  });
  it("aceita códigos ANSI", () => {
    const ansi = "\u001b[31mConfiguration is invalid at /tmp/a b/opencode.json\u001b[0m\n\u001b[2m↳ erro\u001b[0m\n";
    assert.deepEqual(parseEngineConfigError(ansi), { file: "/tmp/a b/opencode.json", details: ["erro"] });
  });
  it("devolve null fora do formato", () => {
    assert.equal(parseEngineConfigError("outro erro"), null);
    assert.equal(parseEngineConfigError(undefined), null);
  });
});

describe("restauração da configuração", () => {
  it("renomeia para .bak e recria o padrão só dentro do Rocket", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "rocket-cfg-"));
    const userData = path.join(root, "userData");
    const file = path.join(userData, "engine", "config", "opencode", "opencode.json");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "{ ruim");
    const options = { userDataPath: userData, homeDir: root };
    const out = `Configuration is invalid at ${file}\n↳ x\n`;
    assert.equal(diagnoseEngineConfigError(out, options).owned, true);
    const result = await restoreDefaultEngineConfig(file, options, new Date("2025-01-02T03:04:05Z"));
    assert.equal(result.ok, true);
    assert.equal(await readFile(file, "utf8"), DEFAULT_ENGINE_CONFIG);
    assert.equal(await readFile(result.backup, "utf8"), "{ ruim");
    assert.ok((await readdir(path.dirname(file))).includes("opencode.json.bak-20250102T030405Z"));

    const external = path.join(root, ".config", "opencode", "opencode.json");
    assert.equal(diagnoseEngineConfigError(`Configuration is invalid at ${external}\n`, options).owned, false);
    assert.equal((await restoreDefaultEngineConfig(external, options)).ok, false);
  });
});
