// Generates the TLS chain-repair test chain (root -> intermediate -> leaf) at run
// time, in pure Node (no openssl, no dependencies). Nothing generated here is
// ever committed: runtime-chain-repair.test.mjs writes the output to a temp dir.
//
// The leaf intentionally carries an AIA caIssuers URL that points at an
// unroutable local test port; the tests inject the fetched intermediate bytes
// rather than doing network I/O.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

// --- minimal DER encoder ---------------------------------------------------
function tlv(tag, content) {
  const body = Buffer.isBuffer(content) ? content : Buffer.from(content);
  let header;
  if (body.length < 0x80) {
    header = Buffer.from([tag, body.length]);
  } else {
    const lengthBytes = [];
    for (let n = body.length; n > 0; n = Math.floor(n / 256)) lengthBytes.unshift(n % 256);
    header = Buffer.from([tag, 0x80 | lengthBytes.length, ...lengthBytes]);
  }
  return Buffer.concat([header, body]);
}
const seq = (...items) => tlv(0x30, Buffer.concat(items));
const set = (...items) => tlv(0x31, Buffer.concat(items));
const octets = (buffer) => tlv(0x04, buffer);
const bool = (value) => tlv(0x01, Buffer.from([value ? 0xff : 0x00]));
const utf8 = (text) => tlv(0x0c, Buffer.from(text, "utf8"));
const nul = () => Buffer.from([0x05, 0x00]);
const explicit = (n, content) => tlv(0xa0 | n, content);
const bitString = (buffer, unused = 0) => tlv(0x03, Buffer.concat([Buffer.from([unused]), buffer]));

function integer(value) {
  let bytes = Buffer.isBuffer(value) ? value : Buffer.from([value]);
  if (bytes[0] & 0x80) bytes = Buffer.concat([Buffer.from([0]), bytes]);
  return tlv(0x02, bytes);
}

function oid(dotted) {
  const parts = dotted.split(".").map(Number);
  const bytes = [parts[0] * 40 + parts[1]];
  for (const part of parts.slice(2)) {
    const chunk = [part & 0x7f];
    for (let n = part >> 7; n > 0; n >>= 7) chunk.unshift((n & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

function utcTime(date) {
  const pad = (n) => String(n).padStart(2, "0");
  const text =
    `${pad(date.getUTCFullYear() % 100)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  return tlv(0x17, Buffer.from(text, "ascii"));
}

const SHA256_RSA = seq(oid("1.2.840.113549.1.1.11"), nul());
const name = (commonName) => seq(set(seq(oid("2.5.4.3"), utf8(commonName))));
const extension = (id, critical, value) =>
  seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));

function pem(label, der) {
  const lines = der.toString("base64").match(/.{1,64}/g).join("\n");
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----\n`;
}

// --- certificate builder -----------------------------------------------------
function issueCertificate({ subject, issuer, publicKey, signerKey, extensions, notBefore, notAfter }) {
  const serial = randomBytes(16);
  serial[0] &= 0x7f;
  serial[0] |= 0x01;
  const tbs = seq(
    explicit(0, integer(2)),
    integer(serial),
    SHA256_RSA,
    name(issuer),
    seq(utcTime(notBefore), utcTime(notAfter)),
    name(subject),
    publicKey.export({ type: "spki", format: "der" }),
    explicit(3, seq(...extensions)),
  );
  const signature = sign("sha256", tbs, signerKey);
  return seq(tbs, SHA256_RSA, bitString(signature));
}

const keyIdOf = (publicKey) =>
  createHash("sha1").update(publicKey.export({ type: "spki", format: "der" })).digest();

const subjectKeyId = (publicKey) => extension("2.5.29.14", false, octets(keyIdOf(publicKey)));
const authorityKeyId = (issuerPublicKey) =>
  extension("2.5.29.35", false, seq(tlv(0x80, keyIdOf(issuerPublicKey))));
const caBasicConstraints = (pathLen) =>
  extension("2.5.29.19", true, seq(bool(true), integer(pathLen)));
const caKeyUsage = () => extension("2.5.29.15", true, bitString(Buffer.from([0x06]), 1)); // keyCertSign, cRLSign

function newKeyPair() {
  return generateKeyPairSync("rsa", { modulusLength: 2048 });
}

// Returns { rootPem, intermediatePem, intermediateDer, leafPem, leafKey }.
export function generateChain() {
  const notBefore = new Date(Date.now() - 24 * 3600 * 1000);
  const notAfter = new Date(Date.now() + 3650 * 24 * 3600 * 1000);
  const root = newKeyPair();
  const intermediate = newKeyPair();
  const leaf = newKeyPair();

  const rootCert = issueCertificate({
    subject: "OpenWork Test Chain Root",
    issuer: "OpenWork Test Chain Root",
    publicKey: root.publicKey,
    signerKey: root.privateKey,
    extensions: [caBasicConstraints(1), caKeyUsage(), subjectKeyId(root.publicKey)],
    notBefore,
    notAfter,
  });
  const intermediateCert = issueCertificate({
    subject: "OpenWork Test Chain Intermediate",
    issuer: "OpenWork Test Chain Root",
    publicKey: intermediate.publicKey,
    signerKey: root.privateKey,
    extensions: [
      caBasicConstraints(0),
      caKeyUsage(),
      subjectKeyId(intermediate.publicKey),
      authorityKeyId(root.publicKey),
    ],
    notBefore,
    notAfter,
  });
  const leafCert = issueCertificate({
    subject: "localhost",
    issuer: "OpenWork Test Chain Intermediate",
    publicKey: leaf.publicKey,
    signerKey: intermediate.privateKey,
    extensions: [
      extension("2.5.29.19", true, seq()), // CA:FALSE
      extension("2.5.29.15", true, bitString(Buffer.from([0xa0]), 5)), // digitalSignature, keyEncipherment
      extension("2.5.29.37", false, seq(oid("1.3.6.1.5.5.7.3.1"))), // serverAuth
      extension(
        "2.5.29.17",
        false,
        seq(tlv(0x82, Buffer.from("localhost")), tlv(0x87, Buffer.from([127, 0, 0, 1]))),
      ),
      extension(
        "1.3.6.1.5.5.7.1.1",
        false,
        seq(seq(oid("1.3.6.1.5.5.7.48.2"), tlv(0x86, Buffer.from("http://127.0.0.1:1/int.der")))),
      ),
      subjectKeyId(leaf.publicKey),
      authorityKeyId(intermediate.publicKey),
    ],
    notBefore,
    notAfter,
  });

  return {
    rootPem: pem("CERTIFICATE", rootCert),
    intermediatePem: pem("CERTIFICATE", intermediateCert),
    intermediateDer: intermediateCert,
    leafPem: pem("CERTIFICATE", leafCert),
    leafKey: leaf.privateKey.export({ type: "pkcs8", format: "pem" }),
  };
}

// Writes root.pem, intermediate.pem, intermediate.der, leaf.pem and leaf.key.pem to `dir`.
export async function writeChain(dir) {
  const chain = generateChain();
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "root.pem"), chain.rootPem);
  await writeFile(path.join(dir, "intermediate.pem"), chain.intermediatePem);
  await writeFile(path.join(dir, "intermediate.der"), chain.intermediateDer);
  await writeFile(path.join(dir, "leaf.pem"), chain.leafPem);
  await writeFile(path.join(dir, "leaf.key.pem"), chain.leafKey, { mode: 0o600 });
  return chain;
}
