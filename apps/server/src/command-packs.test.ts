import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, win32 } from "node:path";

import { checkCommand, commandPackInstructions, installedPrograms, type CommandContext, type CommandPack } from "./command-packs.js";

const ALL: CommandPack[] = ["consult", "organize", "convert"];

let base: string;
let root: string;

beforeAll(async () => {
  base = await realpath(await mkdtemp(join(homedir(), ".rocket-packs-test-")));
  root = join(base, "ws");
  await mkdir(join(root, "entrada", "sub"), { recursive: true });
  await mkdir(join(root, "saida"));
  await mkdir(join(base, "fora"));
  await writeFile(join(base, "fora", "segredo.txt"), "x");
  await writeFile(join(root, "entrada", "a.xml"), "<a/>");
  await writeFile(join(root, "entrada", "b c.xml"), "<b/>");
  await writeFile(join(root, "saida", "pronto.txt"), "x");
  await symlink(join(base, "fora"), join(root, "atalho"));
  await symlink(join(base, "fora", "segredo.txt"), join(root, "entrada", "link.log"));
});

afterAll(async () => { await rm(base, { recursive: true, force: true }); });

function check(line: string, change: Partial<CommandContext> = {}) {
  const inside = (folder: string) => (path: string) => path === folder || path.startsWith(`${folder}/`);
  return checkCommand(line, {
    packs: ALL, cwd: root, platform: "darwin",
    canRead: inside(root), canWrite: inside(join(root, "saida")), canCreate: inside(join(root, "saida")),
    ...change,
  });
}

const faults = (lines: string[], change?: Partial<CommandContext>) =>
  lines.map((line) => { const result = check(line, change); return [line, result.ok ? "ok" : result.fault]; });

const all = (lines: string[], fault: string) => lines.map((line) => [line, fault]);

describe("command packs on macOS and Linux", () => {
  test("accept what each pack promises, joined or not", () => {
    const lines = [
      "ls -la", "ls -la entrada 2>/dev/null", "ls entrada/*.xml", 'cat "entrada/b c.xml"', "cat 'entrada/b c.xml'", "cat entrada/b\\ c.xml",
      "head -n 20 entrada/a.xml", "head -20 entrada/a.xml", "sed -n '1,20p' entrada/a.xml", "wc -c entrada/*.xml | sort -n | tail -1",
      "find . -name '*.xml' -type f | head -5", "grep -rn 'a|b' entrada || true", "cd entrada && ls && pwd", "cd saida && cat ../entrada/a.xml | head -1", "du -sh . ; file entrada/a.xml",
      "/bin/ls entrada", "echo '---'; ls", "ls\npwd", "cat < entrada/a.xml", "ls entrada > saida/lista.txt", "ls >/dev/null 2>&1",
      "find entrada \\( -name '*.xml' -o -name '*.txt' \\) -size +1k",
      "mkdir -p saida/novo/mais", "cp entrada/a.xml saida/", "cp entrada/*.xml saida/", "cp -r entrada/sub saida/", "mv saida/pronto.txt saida/outro.txt",
      "textutil -convert txt -noload -output saida/a.txt entrada/a.xml", "sips -s format png entrada/a.xml --out saida/a.png",
      "sqlite3 -safe saida/dados.db \"create table a(t); insert into a values('R\\$ 10')\"", "sqlite3 -safe -readonly entrada/a.db .tables",
      "pandoc --sandbox -f docx -t markdown -o saida/a.md entrada/a.xml", "pdftotext entrada/a.xml -", "pdftotext entrada/a.xml saida/a.txt",
      "xmllint --nonet --xpath '//a/text()' entrada/a.xml", "jq -r '.a[] | .b' entrada/a.xml",
    ];
    expect(faults(lines)).toEqual(all(lines, "ok"));
  });

  test("refuse what a shell could expand or run", () => {
    const lines = [
      "ls $(whoami)", "ls `whoami`", "cat $HOME/x", 'cat "$HOME/x"', "ls & rm x", "ls &", "cat <<EOF\nx\nEOF", "cat <(ls)", "ls >& saida/x", "ls &> saida/x",
      "{ ls; }", "(ls)", "ls ~root", "ls a~b", "ls ;; ls", "ls |& cat", "!ls", "ls 'abc", "ls \"abc", "ls \\", "ls #x", "=ls", "ls entrada/[a]*",
      "ls entrada/{a,b}.xml", "ls >| saida/x", "ls entrada/\"*\"*", "ls\u0000", "ls |", "&& ls", "ls > ", "ls *(e:id:)",
    ];
    expect(faults(lines)).toEqual(all(lines, "syntax"));
  });

  test("refuse a line when a single part of it is not allowed", () => {
    const lines = [
      "ls && rm entrada/a.xml", "ls; rm -rf .", "ls | xargs rm", "ls || curl example.com", "ls\nrm x", "rm entrada/a.xml", "sudo ls", "rmdir saida", "unlink x",
      "sh -c ls", "bash x.sh", "env ls", "A=1 ls", "awk '{print}' entrada/a.xml", "ln -s /etc saida/x", "chmod +x a", "tee saida/x", "./ls", "saida/ls", "/tmp/ls",
      "eval ls", "command ls", "time ls", "exec ls", "osascript -e x", "unzip a.zip", "tar xf a", "open .", "dd if=a", "curl x", "git status", "soffice --headless",
    ];
    expect(faults(lines)).toEqual(all(lines, "unknown"));
  });

  test("keep every path inside the authorized folders", () => {
    const lines = [
      "cat /etc/hosts", "cat ../fora/segredo.txt", "cat entrada/../../fora/segredo.txt", "cat ~/.ssh/id_rsa", "ls ~", "cat atalho/segredo.txt",
      "ls atalho/..", "cat atalho/../ws/entrada/a.xml/../../../fora/segredo.txt", "cat entrada/link.log", "cat entrada/*.log", "cat entrada/*", "ls /", "find / -name x",
      "find . -newer /etc/hosts", "cd .. && ls", "cd /etc; cat hosts", "cd entrada; cat ../saida/pronto.txt", "ls || cd entrada && cat ../saida/pronto.txt", "ls | cd entrada && cat ../saida/pronto.txt", "cd entrada && ls || cat ../saida/pronto.txt", "cat < /etc/hosts", "ls > ../x", "ls > /tmp/x", "grep -r x ../fora", "sort entrada/a.xml /etc/hosts",
      "cp /etc/hosts saida/", "cp entrada/link.log saida/", "cp -r . saida/tudo", "sqlite3 -safe ../x.db 'select 1'", "sqlite3 -safe file:x.db 'select 1'", "pandoc --sandbox http://a.b/c",
      "pdftotext /etc/hosts -", "diff entrada/a.xml /etc/hosts",
    ];
    expect(faults(lines)).toEqual(all(lines, "outside"));
  });

  test("never change the originals nor replace a file", () => {
    const kept = [
      "mv entrada/a.xml saida/", "mkdir entrada/x", "cp entrada/a.xml entrada/c.xml", "cp saida/pronto.txt .", "ls > entrada/a.xml", "ls > lista.txt",
      "sqlite3 -safe entrada/a.db 'create table a(t)'", "pandoc --sandbox -o entrada/a.xml saida/pronto.txt", "textutil -convert txt -noload -output entrada/a.xml saida/pronto.txt",
      "pdftotext entrada/a.xml entrada/a.xml", "sips -Z 10 entrada/a.xml --out entrada/a.xml", "xmllint --nonet --output entrada/a.xml entrada/a.xml", "cd saida && mv ../entrada/a.xml .",
    ];
    expect(faults(kept)).toEqual(all(kept, "protected"));
    const replaced = ["cp entrada/a.xml saida/pronto.txt", "mv saida/pronto.txt saida/pronto.txt", "cp entrada/a.xml entrada/sub/../a.xml saida/"];
    expect(faults(replaced)).toEqual(all(replaced, "exists"));
  });

  test("refuse the options that run programs or write files", () => {
    const lines = [
      "find . -exec rm {} +".replace("{}", "x"), "find . -delete", "find . -fprint saida/x", "find . -execdir id ';'", "find -L .", "sort -o entrada/a.xml entrada/a.xml",
      "sort --compress-program=id entrada/a.xml", "uniq entrada/a.xml saida/x", "sed -i '' entrada/a.xml", "sed 's/a/b/w saida/x' entrada/a.xml", "sed -n '1e id' entrada/a.xml",
      "tail -f entrada/a.xml", "file -C -m x", "grep -f /etc/hosts x", "grep --file=/etc/hosts x", "grep -R x .", "tree -o saida/x", "date 010100002030", "diff -r . entrada",
      "sqlite3 saida/x.db 'select 1'", "sqlite3 -safe saida/x.db", "sqlite3 -safe -init x saida/x.db 'select 1'", "sqlite3 -safe saida/x.db '.shell id'", "sqlite3 -safe saida/x.db ' .shell id'",
      "sqlite3 -safe saida/x.db '.output x'", "sqlite3 -safe saida/x.db '.import |id a'", "sqlite3 -safe saida/x.db \"attach '/etc/x' as y\"", "sqlite3 -safe saida/x.db \"select * from fsdir('/etc')\"",
      "sqlite3 -safe saida/x.db \"vacuum into 'x'\"", "sqlite3 -safe saida/x.db \"select load_extension('x')\"", "cat entrada/a.xml | sqlite3 -safe saida/x.db 'select 1'",
      "sqlite3 -safe saida/x.db 'select 1' < entrada/a.xml", "pandoc -o saida/x entrada/a.xml", "pandoc --sandbox -F id entrada/a.xml", "pandoc --sandbox --lua-filter=x entrada/a.xml",
      "pandoc --sandbox -t saida/x.lua entrada/a.xml", "pandoc --sandbox -o saida/x.pdf entrada/a.xml", "pandoc --sandbox --pdf-engine=id entrada/a.xml", "textutil -convert txt entrada/a.xml",
      "textutil -convert txt -output saida/x entrada/a.xml", "sips -Z 10 entrada/a.xml", "sips -j entrada/a.xml", "xmllint --shell entrada/a.xml", "xmllint --format entrada/a.xml", "xmllint --nonet --noent entrada/a.xml",
      "jq -n env", "jq '$ENV'", "jq 'import \"a\" as a; .'", "jq --rawfile a /etc/hosts .", "jq -f x", "pdftotext entrada/a.xml", "cp -l entrada/a.xml saida/x", "cp -f entrada/a.xml saida/x",
      "mv -f saida/pronto.txt saida/x", "cp entrada/a.xml -R saida/x", "cp -t saida entrada/a.xml", "cp entrada/a.xml", "mkdir",
    ];
    expect(faults(lines)).toEqual(all(lines, "option"));
  });

  test("name the missing pack only when it would be enough", () => {
    const change = { packs: [] as CommandPack[] };
    expect(check("ls -la && cat entrada/a.xml", change)).toMatchObject({ fault: "pack", packs: ["consult"], action: "list" });
    expect(check("ls | mkdir saida/x", { packs: ["consult"] })).toMatchObject({ fault: "pack", packs: ["organize"], action: "create_folder" });
    expect(check("python3 -c 'print(1)' | sort", change)).toMatchObject({ fault: "pack", packs: ["consult", "scripts"], action: "run_script" });
    expect(check("cat /etc/hosts", change)).toMatchObject({ fault: "outside", packs: [] });
    expect(check("node saida/x.js", { packs: ["scripts"] })).toEqual({ ok: true });
    expect(check("node saida/x.js && rm x", { packs: ["scripts"] })).toMatchObject({ fault: "unknown" });
  });

  test("tell the model only about the programs that exist", () => {
    const installed = { consult: ["ls"], organize: [], convert: ["sqlite3"], scripts: ["node"] };
    const text = commandPackInstructions(["consult", "organize", "convert"], installed, "darwin").join("\n");
    expect(text).toContain("sqlite3 -safe");
    expect(text).not.toContain("Organize");
    expect(text).not.toContain("node");
    expect(commandPackInstructions([], installed)).toEqual([]);
    expect(installedPrograms("/bin:/usr/bin").consult).toContain("ls");
  });
});

describe("command packs on Windows", () => {
  const ws = "C:\\ws";
  const inside = (folder: string) => (path: string) => win32.relative(folder, path) === "" || !/^(?:\.\.|[A-Za-z]:)/.test(win32.relative(folder, path));
  const change: Partial<CommandContext> = {
    platform: "win32", cwd: ws, canRead: inside(ws), canWrite: inside("C:\\ws\\saida"), canCreate: inside("C:\\ws\\saida"),
  };

  test("accept the names of cmd and of PowerShell", () => {
    const lines = [
      "dir", "dir /b /s entrada", 'dir "C:\\ws\\entrada"', "Get-ChildItem -Path entrada -Recurse -Filter *.xml | Select-Object -First 5", "type entrada\\a.xml", 'Get-Content -Path "C:\\ws\\a b.txt" -TotalCount 5',
      'findstr /s /i "abc" entrada\\a.xml', 'Select-String -Pattern "abc" -Path entrada\\a.xml', "cd entrada && dir", "dir; Get-Location", "dir 2>nul", "Get-ChildItem 2>$null | Measure-Object",
      "mkdir saida\\novo", "New-Item -ItemType Directory -Path saida\\novo", "copy entrada\\a.xml saida\\b.xml", "Copy-Item -Path entrada\\a.xml -Destination saida\\b.xml",
      "move saida\\a.txt saida\\b.txt", "ren saida\\a.txt b.txt", 'Import-Csv -Path "a.csv" | ConvertTo-Json | Set-Content -Path saida\\a.json', "sqlite3.exe -safe saida\\a.db \"select 1\"",
    ];
    expect(faults(lines, change)).toEqual(all(lines, "ok"));
  });

  test("refuse what cmd or PowerShell would read differently", () => {
    const lines = [
      "dir %USERPROFILE%", "dir $env:USERPROFILE", "dir $(whoami)", "dir `\"x`\"", "dir 'a b'", "dir a^&b", "dir & del x", "& \"x.exe\"", "dir > lista.txt", "type < a.txt", "dir @args",
      "dir {x}", "copy a+..\\..\\x saida\\y", "dir a,b", "dir \"a\\\" /x\"", "dir \u201cx\u201d", "dir \u2013Path C:\\x", "Get-Content 2>$nullx", "dir !x!", "dir ~",
    ];
    expect(faults(lines, change)).toEqual(all(lines, "syntax"));
  });

  test("keep every path inside the authorized folders", () => {
    const lines = [
      "type C:\\Windows\\win.ini", "type ..\\x", "type entrada\\..\\..\\x", "type \\Windows\\x", "type \\\\server\\share\\x", "Get-ChildItem Env:", "Get-Content Env:\\PATH", "Get-ChildItem HKLM:\\SOFTWARE",
      "type a.txt:oculto", "Get-Content -Path ..\\*.txt", "type C:x", "type FileSystem::C:\\x", "dir D:\\", "cd .. && dir", "copy C:\\x saida\\", "type \"entrada\\.. \\..\\x\"", "Get-Content -Path C:\\x",
    ];
    expect(faults(lines, change)).toEqual(all(lines, "outside"));
  });

  test("refuse other programs, links, names from the pipe and unknown options", () => {
    const unknown = ["del a.xml", "Remove-Item a.xml", "erase x", "rd saida", "Get-ChildItem | Remove-Item", "dir | ForEach-Object", "Invoke-Expression x", "iex x", "Start-Process x", "cmd /c dir", "runas x", "Invoke-WebRequest x", "Add-Content x", "gci | % x".replace("% ", "foreach ")];
    expect(faults(unknown, change)).toEqual(all(unknown, "unknown"));
    const option = [
      "New-Item -ItemType SymbolicLink -Path saida\\x", "New-Item -Path saida\\x", "Get-Content lista.txt | Get-Content", "type lista.txt | type", "Copy-Item -Rec entrada saida", "findstr /g:x a", "findstr /f:x a",
      "copy /y a saida\\x", "ConvertTo-Json | Set-Content", "Get-ChildItem -Pa C:\\x", "Get-ChildItem -Path:C:\\x", "ren saida\\a.txt ..\\b.txt",
    ];
    expect(faults(option, change)).toEqual(all(option, "option"));
    const kept = ["move entrada\\a.xml saida\\", "mkdir entrada\\x", "ren entrada\\a.xml b.xml", "copy entrada\\a.xml entrada\\b.xml", "Set-Content -Path entrada\\a.xml"];
    expect(faults(kept, change)).toEqual(all(kept, "protected"));
  });

  test("follows Unix rules when the engine uses a Unix shell", () => {
    expect(faults(["ls -la 'entrada'", "cat C:/Windows/win.ini", "ls $HOME"], { ...change, unixShell: true }).map(([, fault]) => fault)).toEqual(["ok", "outside", "syntax"]);
  });
});
