import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import JSZip from "jszip";

import { extractSkillArchive, setSkillFrontmatterName } from "./skill-archive.mjs";

const roots = [];

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), "openwork-skill-archive-test-"));
  roots.push(root);
  return root;
}

async function writeZip(entries) {
  const root = await tempRoot();
  const zip = new JSZip();
  for (const [name, value] of Object.entries(entries)) {
    zip.file(name, value);
  }
  const bytes = await zip.generateAsync({ type: "nodebuffer" });
  const path = join(root, "skill.zip");
  await writeFile(path, bytes);
  return path;
}

after(async () => {
  while (roots.length) await rm(roots.pop(), { recursive: true, force: true });
});

describe("skill archive extraction", () => {
  it("extracts a skill folder and returns its folder name", async () => {
    const archivePath = await writeZip({
      "my-skill/SKILL.md": "---\nname: my-skill\n---\n",
      "my-skill/references/notes.md": "notes",
    });
    const result = await extractSkillArchive({ archivePath });
    try {
      assert.equal(result.folderName, "my-skill");
      assert.equal(await readFile(join(result.tempDir, "SKILL.md"), "utf8"), "---\nname: my-skill\n---\n");
      assert.equal(await readFile(join(result.tempDir, "references", "notes.md"), "utf8"), "notes");
    } finally {
      await rm(result.tempDir, { recursive: true, force: true });
    }
  });

  it("extracts a root-level SKILL.md and uses the archive name", async () => {
    const archivePath = await writeZip({
      "SKILL.md": "root skill",
      "assets/logo.svg": "<svg/>",
    });
    const result = await extractSkillArchive({ archivePath });
    try {
      assert.equal(result.folderName, "skill");
      assert.equal(await readFile(join(result.tempDir, "SKILL.md"), "utf8"), "root skill");
    } finally {
      await rm(result.tempDir, { recursive: true, force: true });
    }
  });

  it("rejects archives without SKILL.md", async () => {
    const archivePath = await writeZip({ "my-skill/README.md": "no skill" });
    await assert.rejects(() => extractSkillArchive({ archivePath }), /SKILL\.md/);
  });

  it("rejects unsafe paths", async () => {
    const archivePath = await writeZip({
      "../evil.txt": "x",
      "my-skill/SKILL.md": "skill",
    });
    await assert.rejects(() => extractSkillArchive({ archivePath }), /unsafe path/);
  });

  it("rejects multiple skills", async () => {
    const archivePath = await writeZip({
      "one/SKILL.md": "one",
      "two/SKILL.md": "two",
    });
    await assert.rejects(() => extractSkillArchive({ archivePath }), /more than one skill/);
  });

  it("keeps the frontmatter name aligned with the installed folder name", () => {
    const content = "---\nname: old-name\ndescription: Test\n---\n\n# Body\n";
    assert.equal(
      setSkillFrontmatterName(content, "new-name"),
      "---\nname: new-name\ndescription: Test\n---\n\n# Body\n",
    );
    assert.equal(
      setSkillFrontmatterName("---\ndescription: Test\n---\nBody\n", "new-name"),
      "---\nname: new-name\ndescription: Test\n---\nBody\n",
    );
    assert.equal(setSkillFrontmatterName("Body only\n", "new-name"), "Body only\n");
  });
});
