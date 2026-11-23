import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app, ipcMain } from "electron";
import { launchSandboxDesktop } from "../electron/sandbox-desktop.mjs";

void (async () => {
const root = await realpath(await mkdtemp(join(tmpdir(), "rocket-ui-")));
const workspace = join(root, "workspace");
app.setPath("userData", join(root, "profile"));
const toolCatalogs = [];
const model = createServer(async (request, response) => {
  let bytes = "";
  for await (const chunk of request) bytes += chunk;
  const body = JSON.parse(bytes);
  if (Array.isArray(body.tools)) toolCatalogs.push(body.tools.map(tool => tool.function.name).sort());
  const frame = (delta, finish_reason) => `data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(frame({ role: "assistant", content: "Sandbox fixture reply" }, null) + frame({}, "stop") + "data: [DONE]\n\n");
});
const timeout = setTimeout(() => app.exit(1), 90_000);
try {
  await mkdir(workspace);
  await new Promise(resolve => model.listen(0, "127.0.0.1", resolve));
  const settings = join(root, "config.json");
  await writeFile(settings, JSON.stringify({
    workspace, binary: process.env.ROCKET_SANDBOX_TEST_ENGINE, pluginDir: process.env.ROCKET_SANDBOX_TEST_PLUGIN,
    privateRoot: join(root, "private"), historyDir: join(root, "history"), image: "alpine:3.22",
    providers: { fixture: { name: "Fixture", package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: `http://127.0.0.1:${model.address().port}/v1`, apiKey: "fake", name: "fixture" },
      models: { "gpt-6.1-sol": { name: "Fixture model", capabilities: { tools: true, input: ["text"], output: ["text"] }, limit: { context: 128000, output: 4096 } } },
    } },
  }), { mode: 0o600 });
  const window = await launchSandboxDesktop(settings);
  const evaluate = code => window.webContents.executeJavaScript(code);
  async function wait(code) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(code)) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`Desktop did not become ready: ${await evaluate('document.querySelector("[role=status]").textContent')}`);
  }
  await wait('document.querySelector("#sandbox-model").options.length > 0');
  await evaluate('(() => { const choice = document.querySelector("#sandbox-model"); choice.value = [...choice.options].find(option => option.text.includes("Fixture")).value; choice.dispatchEvent(new Event("change", { bubbles: true })); })()');
  await evaluate('document.querySelector("#sandbox-create").click()');
  await wait('Boolean(document.querySelector("#sandbox-session").value)');
  await evaluate('document.querySelector("#sandbox-text").focus()');
  await window.webContents.insertText("Olá");
  await wait('!document.querySelector("#sandbox-prompt button").disabled');
  await evaluate('document.querySelector("#sandbox-prompt button").click()');
  try {
    await wait('document.querySelector("#sandbox-messages").textContent.includes("Sandbox fixture reply")');
  } catch (error) {
    const transcript = await evaluate('window.rocketSandbox.messages(document.querySelector("#sandbox-session").value)');
    throw new Error(`Sandbox reply missing. Catalogs: ${toolCatalogs.length}. Transcript: ${JSON.stringify(transcript)}`, { cause: error });
  }
  assert.ok(toolCatalogs.length > 0);
  for (const catalog of toolCatalogs) assert.deepEqual(catalog, ["edit", "glob", "grep", "read", "shell", "write"]);
  assert.equal(await evaluate('window.open("https://example.invalid") === null'), true);
  assert.equal(await evaluate('fetch("https://example.invalid").then(() => false, () => true)'), true);
  assert.equal(await evaluate('typeof window.require'), "undefined");
  assert.equal(await evaluate('Object.keys(window.rocketSandbox).sort().join(",")'), "create,exportFile,importFile,messages,models,prompt,sessions");
  assert.equal(ipcMain.listenerCount("openwork:desktop"), 0);
  assert.equal(app.commandLine.hasSwitch("remote-debugging-port"), false);
  console.log("Rocket sandbox desktop smoke passed");
  app.on("will-quit", () => {
    clearTimeout(timeout);
    model.closeAllConnections();
    model.close();
    void rm(root, { force: true, recursive: true });
  });
  app.quit();
} catch (error) {
  console.error(error);
  clearTimeout(timeout);
  app.once("will-quit", () => app.exit(1));
  app.quit();
}

})();
