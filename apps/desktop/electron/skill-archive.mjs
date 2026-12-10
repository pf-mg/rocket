import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";

const MAX_ARCHIVE_BYTES = 50_000_000;
const MAX_TOTAL_BYTES = 100_000_000;
const MAX_FILE_BYTES = 50_000_000;
const MAX_FILES = 200;

function invalidArchive(message, details) {
  return Object.assign(new Error(message), {
    code: "invalid-skill-archive",
    ...(details ? { details } : {}),
  });
}

function isIgnoredArchiveFile(name) {
  const normalized = name.replace(/\\/g, "/");
  if (normalized === "__MACOSX" || normalized.startsWith("__MACOSX/")) return true;
  if (normalized.startsWith(".git/") || normalized.startsWith("node_modules/")) return true;
  const base = normalized.split("/").pop() ?? "";
  return base === ".DS_Store" || base === "Thumbs.db" || base === "desktop.ini";
}

function entryIsSymlink(entry) {
  const raw = entry.unixPermissions;
  const mode = typeof raw === "string" ? Number.parseInt(raw, 8) : raw;
  return typeof mode === "number" && Number.isFinite(mode) && (mode & 0o170000) === 0o120000;
}

function safeRelativePath(input) {
  const normalized = String(input ?? "").replace(/\\/g, "/");
  if (!normalized || normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw invalidArchive("Skill archive contains an unsafe path", { path: input });
  }
  const parts = normalized.split("/").filter(Boolean);
  if (parts.some((part) => part === "." || part === "..")) {
    throw invalidArchive("Skill archive contains an unsafe path", { path: input });
  }
  return parts.join("/");
}

function declaredSize(entry) {
  const data = entry?._data;
  const size = data?.uncompressedSize;
  return typeof size === "number" && Number.isFinite(size) ? size : null;
}

/**
 * Keep the frontmatter name aligned with the installed folder name. The skill
 * loader ignores a skill when the two differ.
 */
export function setSkillFrontmatterName(content, name) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return content;
  const lines = (match[1] ?? "").split(/\r?\n/);
  let replaced = false;
  const next = lines.map((line) => {
    if (/^name\s*:/.test(line)) {
      replaced = true;
      return `name: ${name}`;
    }
    return line;
  });
  if (!replaced) next.unshift(`name: ${name}`);
  return `---\n${next.join("\n")}\n---\n${content.slice(match[0].length)}`;
}

/**
 * Extract a local skill ZIP into a temporary directory and return the folder
 * name inferred from the archive. The caller owns the temporary directory.
 */
export async function extractSkillArchive({ archivePath }) {
  const info = await stat(archivePath).catch(() => null);
  if (!info?.isFile()) {
    throw invalidArchive("Skill archive is not a file");
  }
  if (info.size > MAX_ARCHIVE_BYTES) {
    throw invalidArchive(`Skill archive is larger than ${MAX_ARCHIVE_BYTES} bytes`);
  }

  const bytes = new Uint8Array(await readFile(archivePath));
  let archive;
  try {
    archive = await JSZip.loadAsync(bytes);
  } catch (error) {
    throw invalidArchive("Skill archive is not a valid ZIP file", {
      message: error instanceof Error ? error.message : String(error),
    });
  }

  const entries = Object.values(archive.files).filter(
    (entry) => !entry.dir && !isIgnoredArchiveFile(entry.name),
  );
  for (const entry of entries) {
    const unsafe = entry.unsafeOriginalName ?? entry.name;
    if (unsafe !== entry.name) {
      throw invalidArchive("Skill archive contains an unsafe path", { path: unsafe });
    }
    if (entryIsSymlink(entry)) {
      throw invalidArchive("Skill archive contains a symbolic link", { path: entry.name });
    }
  }

  const skillEntries = entries.filter(
    (entry) => entry.name === "SKILL.md" || /^[^/]+\/SKILL\.md$/.test(entry.name),
  );
  if (skillEntries.length === 0) {
    throw invalidArchive("Skill archive does not contain SKILL.md");
  }
  if (skillEntries.length > 1) {
    throw invalidArchive("Skill archive contains more than one skill");
  }
  const skillEntry = skillEntries[0];
  const prefix = skillEntry.name === "SKILL.md"
    ? ""
    : `${skillEntry.name.split("/")[0]}/`;

  const files = [];
  const seen = new Set();
  for (const entry of entries) {
    if (!entry.name.startsWith(prefix)) {
      throw invalidArchive("Skill archive contains files outside the skill folder", {
        path: entry.name,
      });
    }
    const relativePath = safeRelativePath(prefix ? entry.name.slice(prefix.length) : entry.name);
    const key = relativePath.toLowerCase();
    if (seen.has(key)) {
      throw invalidArchive("Skill archive contains a duplicate path", { path: relativePath });
    }
    seen.add(key);
    files.push({ entry, path: relativePath });
  }
  if (files.length > MAX_FILES) {
    throw invalidArchive(`Skill archive contains more than ${MAX_FILES} files`);
  }
  if (!files.some((file) => file.path === "SKILL.md")) {
    throw invalidArchive("Skill archive does not contain SKILL.md");
  }

  let declaredTotal = 0;
  for (const file of files) {
    const size = declaredSize(file.entry);
    if (size !== null && size > MAX_FILE_BYTES) {
      throw invalidArchive("Skill archive contains a file that is too large", { path: file.path });
    }
    declaredTotal += size ?? 0;
  }
  if (declaredTotal > MAX_TOTAL_BYTES) {
    throw invalidArchive("Skill archive expands to too many bytes");
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "openwork-skill-"));
  try {
    let actualTotal = 0;
    for (const file of files) {
      let data;
      try {
        data = await file.entry.async("uint8array");
      } catch (error) {
        throw invalidArchive("Skill archive could not be read", {
          path: file.path,
          message: error instanceof Error ? error.message : String(error),
        });
      }
      if (data.byteLength > MAX_FILE_BYTES) {
        throw invalidArchive("Skill archive contains a file that is too large", { path: file.path });
      }
      actualTotal += data.byteLength;
      if (actualTotal > MAX_TOTAL_BYTES) {
        throw invalidArchive("Skill archive expands to too many bytes");
      }
      const targetPath = path.join(tempDir, file.path);
      const resolved = path.resolve(targetPath);
      if (resolved !== tempDir && !resolved.startsWith(`${tempDir}${path.sep}`)) {
        throw invalidArchive("Skill archive contains an unsafe path", { path: file.path });
      }
      await mkdir(path.dirname(resolved), { recursive: true });
      await writeFile(resolved, data);
    }
    return {
      tempDir,
      folderName: prefix
        ? prefix.slice(0, -1)
        : path.basename(archivePath, path.extname(archivePath)),
    };
  } catch (error) {
    await rm(tempDir, { recursive: true, force: true });
    throw error;
  }
}
