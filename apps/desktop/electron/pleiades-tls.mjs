import { X509Certificate } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";

import { createSystemCaCertificateVerifyProc } from "./runtime.mjs";

/**
 * "Extra trusted root (PEM)" for the Pleiades server.
 *
 * The setting holds PEM certificates only. It is never accepted when the text
 * contains a private key. It is applied in two places:
 *   - as NODE_EXTRA_CA_CERTS for Node child processes (whole process, as Node
 *     offers no per-host scope);
 *   - in the Electron session certificate verify procedure, for the Pleiades
 *     host only.
 */

const MAX_PEM_LENGTH = 64 * 1024;
const MAX_CERTIFICATES = 16;
const PRIVATE_KEY_PATTERN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i;
const CERTIFICATE_BLOCK_PATTERN = /-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]*?-----END CERTIFICATE-----/g;
const VERIFY_OK = 0;
const VERIFY_FAIL = -2;

/**
 * @typedef {{ ok: true, pem: string, certificates: string[] } | { ok: false, code: "private_key" | "not_certificate" | "invalid_certificate" | "too_large" | "too_many" }} ExtraRootValidation
 */

/**
 * Validate the "Extra trusted root (PEM)" text. An empty value is valid and
 * means "no extra root".
 * @param {unknown} value
 * @returns {ExtraRootValidation}
 */
export function validateExtraRootPem(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return { ok: true, pem: "", certificates: [] };
  if (text.length > MAX_PEM_LENGTH) return { ok: false, code: "too_large" };
  if (PRIVATE_KEY_PATTERN.test(text)) return { ok: false, code: "private_key" };
  const blocks = text.match(CERTIFICATE_BLOCK_PATTERN) ?? [];
  if (blocks.length === 0) return { ok: false, code: "not_certificate" };
  // Anything outside certificate blocks (other PEM types, stray text) is refused.
  if (text.replace(CERTIFICATE_BLOCK_PATTERN, "").trim() !== "") return { ok: false, code: "not_certificate" };
  if (blocks.length > MAX_CERTIFICATES) return { ok: false, code: "too_many" };
  const certificates = [];
  for (const block of blocks) {
    try {
      certificates.push(new X509Certificate(block).toString().trim());
    } catch {
      return { ok: false, code: "invalid_certificate" };
    }
  }
  return { ok: true, pem: `${certificates.join("\n")}\n`, certificates };
}

/**
 * Extract the host name from a Pleiades server URL (or a bare host).
 * @param {unknown} value
 * @returns {string}
 */
export function pleiadesHostFromUrl(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "";
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    return url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return "";
  }
}

/** @typedef {{ serverUrl: string, host: string, extraRootPem: string }} PleiadesTlsSettings */

/** @returns {PleiadesTlsSettings} */
function emptySettings() {
  return { serverUrl: "", host: "", extraRootPem: "" };
}

/** @param {unknown} raw @returns {PleiadesTlsSettings} */
function normalizeStored(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptySettings();
  const serverUrl = typeof raw.serverUrl === "string" ? raw.serverUrl.trim() : "";
  const validation = validateExtraRootPem(raw.extraRootPem);
  const host = pleiadesHostFromUrl(serverUrl);
  if (!validation.ok || !host) return { serverUrl, host, extraRootPem: "" };
  return { serverUrl, host, extraRootPem: validation.pem };
}

/**
 * File-backed store for the setting, kept in the Electron userData folder.
 * @param {{ filePath: string }} options
 */
export function createPleiadesTlsStore({ filePath }) {
  /** @type {PleiadesTlsSettings} */
  let current = emptySettings();
  try {
    current = normalizeStored(JSON.parse(readFileSync(filePath, "utf8")));
  } catch {
    current = emptySettings();
  }

  return {
    /** @returns {PleiadesTlsSettings} */
    get: () => ({ ...current }),
    /**
     * @param {{ serverUrl?: unknown, extraRootPem?: unknown }} input
     * @returns {Promise<PleiadesTlsSettings>}
     */
    async set(input) {
      const validation = validateExtraRootPem(input?.extraRootPem);
      if (!validation.ok) throw new Error(`pleiades_tls_${validation.code}`);
      const serverUrl = typeof input?.serverUrl === "string" ? input.serverUrl.trim() : current.serverUrl;
      const host = pleiadesHostFromUrl(serverUrl);
      if (validation.pem && !host) throw new Error("pleiades_tls_server_required");
      const next = { serverUrl, host, extraRootPem: validation.pem };
      await mkdir(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp`;
      await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
      await rename(tmp, filePath);
      current = next;
      return { ...current };
    },
    /**
     * Child process env: NODE_EXTRA_CA_CERTS pointing at the system bundle
     * (when there is one) plus the extra root. Empty when no extra root is set.
     * @param {{ userDataDir: string, systemBundlePath?: string }} options
     * @returns {Promise<NodeJS.ProcessEnv>}
     */
    async childEnv({ userDataDir, systemBundlePath }) {
      if (!current.extraRootPem) return {};
      let system = "";
      if (systemBundlePath) {
        try {
          system = (await readFile(systemBundlePath, "utf8")).trim();
        } catch {
          system = "";
        }
      }
      const bundlePath = path.join(userDataDir, "pleiades-extra-ca-bundle.pem");
      await mkdir(userDataDir, { recursive: true });
      await writeFile(bundlePath, `${system ? `${system}\n` : ""}${current.extraRootPem}`, "utf8");
      return { NODE_EXTRA_CA_CERTS: bundlePath };
    },
  };
}

/**
 * @typedef {{ host: string, reason: string }} PleiadesCertificateError
 */

/** @param {any} request */
function chromiumAcceptsCertificate(request) {
  if (typeof request?.verificationResult === "string") return request.verificationResult === "OK";
  return request?.errorCode === 0;
}

/** @param {any} request */
function certificateFailureReason(request) {
  const raw = typeof request?.verificationResult === "string" && request.verificationResult !== "OK"
    ? request.verificationResult
    : "";
  return raw.replace(/^net::/, "") || "ERR_CERT_INVALID";
}

/**
 * Wrap a certificate verify procedure so the extra root is trusted for the
 * Pleiades host only. Other hosts go to `fallback` untouched.
 *
 * For the Pleiades host the certificate error is final:
 * when neither the extra root nor `fallback` accepts the chain and Chromium
 * did not accept it either, the connection fails with no "continue anyway"
 * path, and `onFinalError` receives the host and the reason.
 * @param {{
 *   getSettings: () => PleiadesTlsSettings,
 *   fallback: (request: any, callback: (result: number) => void) => void,
 *   onFinalError?: (error: PleiadesCertificateError) => void,
 * }} options
 */
export function createPleiadesVerifyProc({ getSettings, fallback, onFinalError }) {
  let cachedPem = "";
  /** @type {ReturnType<typeof createSystemCaCertificateVerifyProc> | null} */
  let cachedProc = null;
  return (request, callback) => {
    const { host, extraRootPem } = getSettings();
    const requested = typeof request?.hostname === "string" ? request.hostname.toLowerCase() : "";
    if (!host || requested !== host) {
      fallback(request, callback);
      return;
    }
    /** @param {number} result */
    const finish = (result) => {
      if (result === VERIFY_OK || chromiumAcceptsCertificate(request)) {
        callback(result);
        return;
      }
      try {
        onFinalError?.({ host, reason: certificateFailureReason(request) });
      } catch {
        // Reporting must never change the verification outcome.
      }
      callback(VERIFY_FAIL);
    };
    if (!extraRootPem) {
      fallback(request, finish);
      return;
    }
    if (cachedPem !== extraRootPem || !cachedProc) {
      const validation = validateExtraRootPem(extraRootPem);
      cachedProc = createSystemCaCertificateVerifyProc(validation.ok ? validation.certificates : []);
      cachedPem = extraRootPem;
    }
    cachedProc(request, (result) => {
      if (result === VERIFY_OK) callback(VERIFY_OK);
      else fallback(request, finish);
    });
  };
}