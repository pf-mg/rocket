import { describe, expect, test } from "bun:test";
import { externalBrowserCommand, opensExternalBrowser } from "./external-browser-command.js";

describe("external browser commands", () => {
  test.each([
    "open https://mooc41.escolavirtual.gov.br/course/view.php?id=32113",
    "open 'https://example.test/a?b=1&c=2'",
    "open -a 'Google Chrome' https://example.test",
    "open -na \"Google Chrome\" --args --new-window",
    "open -a /Applications/Safari.app",
    "open -a Google\\ Chrome",
    "open -b com.google.Chrome",
    "open relatorio.html",
    "cd curso && open https://example.test",
    "URL=https://example.test; open \"$URL\"",
    "sleep 1\nopen https://example.test",
    "echo ok | xargs open https://example.test",
    "bash -lc 'open https://example.test'",
    "nohup xdg-open https://example.test >/dev/null 2>&1 &",
    "start https://example.test",
    "cmd /c start chrome https://example.test",
    "powershell -Command \"Start-Process https://example.test\"",
    "'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' https://example.test",
    "google-chrome-stable https://example.test",
    "google-chrome --headless --dump-dom https://example.test",
    "osascript -e 'tell application \"Safari\" to activate'",
    "osascript -e 'open location \"https://example.test\"'",
    "python3 -m webbrowser https://example.test",
    "python3 -c \"import webbrowser; webbrowser.open('https://example.test')\"",
    "npx playwright open https://example.test",
    "node -e \"const {chromium}=require('playwright');chromium.launch().then(b=>b.newPage()).then(p=>p.goto('https://example.test'))\"",
  ])("recognises %s", (command) => expect(externalBrowserCommand(command)).toBe(true));

  test.each([
    "open relatorio.pdf",
    "open -a Preview imagem.png",
    "open -a 'Microsoft Word' ata.docx",
    "open .",
    "curl -L https://example.test",
    "git commit -m 'open https://example.test; open -a Safari'",
    "echo \"open https://example.test\" > notas.md",
    "grep -r 'google-chrome' .",
    "npx playwright test",
    "google-chrome --version",
    "'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' --headless --print-to-pdf=a.pdf file:///tmp/a.html",
    "node -e \"require('playwright').chromium.launch().then(b=>b.newPage()).then(p=>p.goto('http://localhost:3000'))\"",
    "npm start https://example.test",
    "python3 -c \"print('https://example.test')\"",
    "osascript -e 'display notification \"ok\"'",
    "",
  ])("leaves alone %s", (command) => expect(externalBrowserCommand(command)).toBe(false));

  test("covers browser MCP servers but not Rocket's own tools", () => {
    expect(opensExternalBrowser("playwright_browser_navigate", {})).toBe(true);
    expect(opensExternalBrowser("chrome-devtools_navigate_page", {})).toBe(true);
    expect(opensExternalBrowser("browser_open", {})).toBe(false);
    expect(opensExternalBrowser("webfetch", { url: "https://example.test" })).toBe(false);
    expect(opensExternalBrowser("bash", { command: "open https://example.test" })).toBe(true);
    expect(opensExternalBrowser("bash", undefined)).toBe(false);
  });
});
