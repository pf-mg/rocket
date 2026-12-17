#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const outputDir = resolve(repoRoot, "docs", "usuario", "imagens");
const appPort = 4191;
const sitePort = 4192;
const appUrl = `http://127.0.0.1:${appPort}`;
const siteUrl = `http://127.0.0.1:${sitePort}`;
const rebuild = !process.argv.includes("--skip-build");
const skipApp = process.argv.includes("--site-only");

function run(command, args, env = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: repoRoot,
      stdio: "inherit",
      env: { ...process.env, ...env },
    });
    child.on("exit", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`${command} ${args.join(" ")} saiu com código ${code}`));
    });
    child.on("error", reject);
  });
}

async function waitForUrl(url, timeoutMs = 30_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // server still starting
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
  }
  throw new Error(`Servidor não respondeu em ${url}`);
}

function startPreviewServer() {
  const child = spawn("pnpm", ["--filter", "@openwork/app", "preview", "--host", "127.0.0.1", "--port", String(appPort)], {
    cwd: repoRoot,
    stdio: "ignore",
    env: { ...process.env },
  });
  return child;
}

const MIME = {
  ".html": "text/html;charset=utf-8",
  ".css": "text/css;charset=utf-8",
  ".js": "text/javascript;charset=utf-8",
  ".json": "application/json;charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function startSiteServer() {
  const siteDist = resolve(repoRoot, "apps", "site", "dist");
  const server = createServer((request, response) => {
    const urlPath = decodeURIComponent((request.url || "/").split("?")[0]);
    let filePath = resolve(siteDist, `.${urlPath}`);
    if (!filePath.startsWith(siteDist)) {
      response.writeHead(403);
      response.end();
      return;
    }
    if (existsSync(filePath) && statSync(filePath).isDirectory()) {
      filePath = join(filePath, "index.html");
    } else if (!existsSync(filePath)) {
      filePath = join(siteDist, "index.html");
    }
    if (!existsSync(filePath)) {
      response.writeHead(404);
      response.end("not found");
      return;
    }
    response.writeHead(200, { "content-type": MIME[extname(filePath)] || "application/octet-stream" });
    response.end(readFileSync(filePath));
  });
  return new Promise((resolvePromise) => server.listen(sitePort, "127.0.0.1", () => resolvePromise(server)));
}

async function main() {
  mkdirSync(outputDir, { recursive: true });

  if (rebuild) {
    await run("node", ["scripts/user-docs/build.mjs"]);
    await run("node", ["scripts/user-docs/build-site.mjs"], {
      SITE_BASE_PATH: "/",
      SITE_SKIP_CONTRIBUTORS: "1",
    });
    if (!skipApp) {
      await run("pnpm", ["--filter", "@openwork/app", "build"]);
    }
  }

  const siteServer = await startSiteServer();
  let appPreview = null;
  let browser = null;

  try {
    if (!skipApp) appPreview = startPreviewServer();

    browser = await chromium.launch();
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      colorScheme: "light",
      locale: "pt-BR",
    });
    const page = await context.newPage();

    await page.goto(siteUrl, { waitUntil: "networkidle" });
    await page.screenshot({ path: resolve(outputDir, "site-inicial.png") });

    await page.goto(`${siteUrl}/configurar/pleiades/`, { waitUntil: "networkidle" });
    await page.screenshot({ path: resolve(outputDir, "site-documentacao.png") });

    await page.goto(`${siteUrl}/en/`, { waitUntil: "networkidle" });
    await page.screenshot({ path: resolve(outputDir, "site-initial-en.png") });

    if (!skipApp) {
      await waitForUrl(`${appUrl}/help`);
      await page.goto(`${appUrl}/help`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: "Como podemos ajudar no Rocket?" }).waitFor({ timeout: 30_000 });
      await page.waitForTimeout(400);
      await page.screenshot({ path: resolve(outputDir, "ajuda-central.png") });

      await page.getByRole("button", { name: "Enviar feedback" }).first().click();
      await page.getByText("Tipo", { exact: true }).waitFor({ timeout: 10_000 });
      await page.waitForTimeout(200);
      await page.screenshot({ path: resolve(outputDir, "ajuda-feedback.png") });
      await page.keyboard.press("Escape");

      const englishContext = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        colorScheme: "light",
        locale: "en-US",
      });
      await englishContext.addInitScript(() => {
        try {
          window.localStorage.setItem("openwork.language", "en");
        } catch {
          // ignore
        }
      });
      const englishPage = await englishContext.newPage();
      await englishPage.goto(`${appUrl}/help`, { waitUntil: "networkidle" });
      await englishPage.getByRole("heading", { name: "How can we help with Rocket?" }).waitFor({ timeout: 30_000 });
      await englishPage.waitForTimeout(400);
      await englishPage.screenshot({ path: resolve(outputDir, "help-center-en.png") });
      await englishContext.close();
    }

    console.log(`docs-screenshots: capturas salvas em ${outputDir}`);
  } finally {
    await browser?.close();
    if (appPreview) appPreview.kill("SIGTERM");
    siteServer.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
