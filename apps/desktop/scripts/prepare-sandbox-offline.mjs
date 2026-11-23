import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const output = fileURLToPath(new URL("../.electron-runtime/sandbox-offline/arm64/", import.meta.url));
// Alpine 3.22.8, Linux arm64, from Docker's official library/alpine repository.
const imageDigest = "sha256:e233f2058b0628266762f745a2c17e623b418e0090f47d223909d1f9a7d4367e";
const image = `localhost/rocket-sandbox:alpine-${imageDigest.slice(7)}`;
const registry = "https://registry-1.docker.io/v2/library/alpine";
const manifestType = "application/vnd.oci.image.manifest.v1+json";
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

async function download(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Sandbox build resource unavailable (${response.status}): ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

const temporary = await mkdtemp(join(tmpdir(), "rocket-sandbox-offline-"));
try {
  const assets = join(output, "assets");
  const metadata = join(output, "metadata");
  await mkdir(join(assets, "plugin"), { recursive: true });
  await mkdir(metadata, { recursive: true });
  const matrix = JSON.parse(await readFile(join(root, "apps/server/src/sandbox-engine-artifacts.json"), "utf8"));
  const engine = matrix.platforms["darwin-arm64"];
  const engineArchive = await download(engine.url, { redirect: "error" });
  if (`sha512-${createHash("sha512").update(engineArchive).digest("base64")}` !== engine.integrity) {
    throw new Error("Sandbox engine archive failed its pinned integrity check");
  }
  await writeFile(join(assets, "engine.tgz"), engineArchive);

  const auth = JSON.parse(await download("https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/alpine:pull"));
  const headers = { Authorization: `Bearer ${auth.token}`, Accept: manifestType };
  const manifest = await download(`${registry}/manifests/${imageDigest}`, { headers });
  if (`sha256:${sha256(manifest)}` !== imageDigest) throw new Error("Sandbox image manifest digest mismatch");
  const { config, layers } = JSON.parse(manifest);
  const blobs = join(temporary, "blobs", "sha256");
  await mkdir(blobs, { recursive: true });
  await writeFile(join(blobs, imageDigest.slice(7)), manifest);
  for (const { digest, size } of [config, ...layers]) {
    if (!/^sha256:[a-f0-9]{64}$/.test(digest)) throw new Error("Invalid sandbox image descriptor");
    const bytes = await download(`${registry}/blobs/${digest}`, { headers });
    if (bytes.length !== size || `sha256:${sha256(bytes)}` !== digest) throw new Error("Sandbox image blob digest mismatch");
    if (digest === config.digest) {
      const { architecture, os } = JSON.parse(bytes);
      if (architecture !== "arm64" || os !== "linux") throw new Error("Invalid sandbox image platform");
    }
    await writeFile(join(blobs, digest.slice(7)), bytes);
  }
  await writeFile(join(temporary, "oci-layout"), JSON.stringify({ imageLayoutVersion: "1.0.0" }));
  await writeFile(join(temporary, "index.json"), JSON.stringify({
    schemaVersion: 2,
    manifests: [{
      mediaType: manifestType, digest: imageDigest, size: manifest.length,
      platform: { architecture: "arm64", os: "linux" },
      annotations: { "org.opencontainers.image.ref.name": image },
    }],
  }));
  const imageArchive = join(assets, "image.oci.tar");
  execFileSync("tar", ["-cf", imageArchive, "-C", temporary, "oci-layout", "index.json", "blobs"]);
  await writeFile(join(assets, "plugin", "package.json"), '{"type":"module"}\n');
  execFileSync("bun", [
    "build", join(root, "apps/server/src/opencode-plugins/openwork-sandbox-v2.ts"),
    "--target", "node", "--format", "esm", "--outfile", join(assets, "plugin", "server.js"),
  ], { stdio: "inherit", cwd: root });
  const files = {};
  for (const name of ["image.oci.tar", "plugin/package.json", "plugin/server.js"]) {
    files[name] = sha256(await readFile(join(assets, name)));
  }
  await writeFile(join(metadata, "sandbox-offline.json"), JSON.stringify({ image, imageDigest, files }));
} finally {
  await rm(temporary, { recursive: true, force: true });
}
