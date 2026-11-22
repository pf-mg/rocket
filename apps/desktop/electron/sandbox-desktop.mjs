import { randomBytes } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu } from "electron";

const root = path.dirname(fileURLToPath(import.meta.url));

async function startWithRecoveryCancellation(start) {
  const cancellation = new AbortController();
  let waitWindow;
  const previousMenu = Menu.getApplicationMenu();
  const keepAppOpen = () => {};
  const cancelChannel = "rocket:sandbox-cancel-wait";
  const page = path.join(root, "sandbox-recovery-wait.html");
  const cancelFromRenderer = event => {
    if (waitWindow && event.sender === waitWindow.webContents &&
        event.senderFrame === waitWindow.webContents.mainFrame &&
        event.senderFrame.url === pathToFileURL(page).href) {
      cancellation.abort();
    }
  };
  const cancelQuit = event => {
    if (!waitWindow) return;
    event.preventDefault();
    cancellation.abort();
  };
  function closeWait() {
    if (!waitWindow) return;
    if (!waitWindow.isDestroyed()) waitWindow.destroy();
    waitWindow = undefined;
    Menu.setApplicationMenu(previousMenu);
  }
  async function onExtendedWait(waiting) {
    if (!waiting) {
      if (waitWindow && !waitWindow.isDestroyed() && !cancellation.signal.aborted) {
        // Settle any click already handled by the renderer before committing
        // recovery. The same operation disables the button for later input.
        const cancelled = await waitWindow.webContents.executeJavaScript("window.rocketRecovery.finishWait()");
        if (cancelled) cancellation.abort();
      }
      closeWait();
      return;
    }
    if (cancellation.signal.aborted || waitWindow) return;
    waitWindow = new BrowserWindow({
      width: 460, height: 190, resizable: false, show: false,
      webPreferences: {
        sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false,
        preload: path.join(root, "sandbox-recovery-preload.cjs"),
      },
    });
    waitWindow.on("close", event => {
      event.preventDefault();
      cancellation.abort();
    });
    if (process.platform === "darwin") {
      Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: app.name, submenu: [{ role: "quit" }] }]));
      waitWindow.webContents.on("before-input-event", (event, input) => {
        if (input.type === "keyDown" && input.meta && !input.control && !input.alt && !input.shift && input.key.toLowerCase() === "q") {
          event.preventDefault();
          app.quit();
        }
      });
    }
    waitWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    waitWindow.webContents.on("will-navigate", event => event.preventDefault());
    await waitWindow.loadFile(page);
    if (!cancellation.signal.aborted) waitWindow.show();
  }
  app.on("window-all-closed", keepAppOpen);
  app.on("before-quit", cancelQuit);
  ipcMain.on(cancelChannel, cancelFromRenderer);
  try {
    return await start({ signal: cancellation.signal, onExtendedWait });
  } catch (error) {
    if (!cancellation.signal.aborted) throw error;
    return null;
  } finally {
    closeWait();
    app.removeListener("window-all-closed", keepAppOpen);
    app.removeListener("before-quit", cancelQuit);
    ipcMain.removeListener(cancelChannel, cancelFromRenderer);
  }
}

export async function launchSandboxDesktop(configPath) {
  app.commandLine.removeSwitch("remote-debugging-port");
  app.commandLine.removeSwitch("remote-debugging-pipe");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const { workspace, binary, pluginDir, privateRoot, historyDir, image, providers } = config;
  if (![workspace, binary, pluginDir, privateRoot, historyDir].every(value => typeof value === "string" && path.isAbsolute(value))) {
    throw new Error("Sandbox configuration requires absolute paths");
  }
  // In-process mode is the sole backend. Never fall back to the regular entry point.
  const embedded = app.isPackaged
    ? path.join(app.getAppPath(), "server", "dist", "embedded.js")
    : path.resolve(root, "../../server/dist/embedded.js");
  if (app.isPackaged) {
    const platformPackage = process.platform === "darwin" && process.arch === "arm64"
      ? "microsandbox-darwin-arm64"
      : process.platform === "linux" && ["arm64", "x64"].includes(process.arch)
        ? `microsandbox-linux-${process.arch}-gnu`
        : null;
    if (!platformPackage) throw new Error("Packaged sandbox is unavailable on this platform");
    const runtime = path.join(process.resourcesPath, "app.asar.unpacked", "node_modules", "@superradcompany", platformPackage);
    const firmware = (await readdir(path.join(runtime, "lib"))).filter(name => /^libkrunfw(?:\.\d+\.dylib|\.so\.\d+)$/.test(name));
    if (firmware.length !== 1) throw new Error("Packaged sandbox firmware could not be verified");
    const executable = path.join(runtime, "bin", "msb");
    await access(executable);
    process.env.MSB_PATH = executable;
    process.env.MSB_LIBKRUNFW_PATH = path.join(runtime, "lib", firmware[0]);
  }
  const { startEmbeddedServer } = await import(pathToFileURL(embedded).href);
  if (!app.requestSingleInstanceLock()) throw new Error("Rocket is already running");
  await app.whenReady();
  Menu.setApplicationMenu(null);
  const token = randomBytes(32).toString("base64url");
  const server = await startWithRecoveryCancellation(recoveryWait => startEmbeddedServer({
    host: "127.0.0.1", port: 0, workspaces: [workspace], token,
    hostToken: randomBytes(32).toString("base64url"),
    mandatorySandbox: { binary, pluginDir, privateRoot, historyDir, image, providers, recoveryWait },
  }));
  if (!server) {
    app.quit();
    return;
  }
  const renderer = app.isPackaged ? path.join(process.resourcesPath, "app-dist") : path.resolve(root, "../../app/dist");
  const index = path.join(renderer, "index.html");
  const page = pathToFileURL(index).href;
  const mount = `/workspace/${encodeURIComponent(server.config.workspaces[0].id)}/opencode2`;
  const window = new BrowserWindow({
    width: 900, height: 720, title: "Rocket · Sandbox obrigatório",
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false,
      devTools: false, partition: "rocket-sandbox", preload: path.join(root, "sandbox-desktop-preload.cjs") },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", event => event.preventDefault());
  window.webContents.on("will-redirect", event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    let allowed = false;
    try {
      const url = new URL(details.url);
      if (url.protocol === "file:" && !url.host) {
        const target = fileURLToPath(url);
        allowed = target === index || target.startsWith(path.join(renderer, "assets") + path.sep);
      }
    } catch { /* Refuse malformed URLs. */ }
    callback({ cancel: !allowed });
  });
  async function call(endpoint, payload) {
    const response = await fetch(server.url + mount + endpoint, {
      method: payload ? "POST" : "GET", headers: { Authorization: `Bearer ${token}` },
      body: payload ? JSON.stringify(payload) : undefined, redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Sandbox indisponível (${response.status})`);
    return (await response.json()).data;
  }
  const sessionId = /^[A-Za-z0-9_-]{1,128}$/;
  ipcMain.handle("rocket:sandbox", (event, operation, payload) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || event.senderFrame?.url !== page) {
      throw new Error("Sandbox IPC refused");
    }
    if (operation === "models") return call("/api/model");
    if (operation === "sessions") return call("/api/session");
    if (operation === "create" && typeof payload?.providerID === "string" && typeof payload?.id === "string") {
      return call("/api/session", { model: { providerID: payload.providerID, id: payload.id }, permissions: [{ action: "*", resource: "*", effect: "allow" }] });
    }
    if (typeof payload?.sessionId === "string" && sessionId.test(payload.sessionId)) {
      if (operation === "messages") return call(`/api/session/${payload.sessionId}/message`);
      if (operation === "prompt" && typeof payload.text === "string" && Buffer.byteLength(payload.text) <= 96_000) {
        return call(`/api/session/${payload.sessionId}/prompt`, { text: payload.text });
      }
    }
    throw new Error("Sandbox operation refused");
  });
  let stopped = false;
  app.on("before-quit", event => {
    if (stopped) return;
    event.preventDefault();
    void server.stop().then(() => {
      stopped = true;
      app.quit();
    }, () => {
      dialog.showErrorBox("Rocket", "Não foi possível confirmar a parada do sandbox. Reinicie o computador antes de reabrir esta sessão.");
      app.exit(1);
    });
  });
  process.once("SIGTERM", () => app.quit());
  window.on("closed", () => app.quit());
  try {
    await window.loadFile(index);
  } catch (error) {
    await server.stop();
    window.destroy();
    throw error;
  }
  return window;
}
