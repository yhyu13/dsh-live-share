import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

/**
 * Parse an IPv4 literal into 4 octets, or return null if invalid.
 * @param {string} ip
 * @returns {number[] | null}
 */
function parseIpv4Bytes(ip) {
  if (!net.isIPv4(ip)) return null;
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return parts;
}

/**
 * Parse an IPv6 literal (including compressed :: and embedded IPv4) into 16 bytes, or null if invalid.
 * @param {string} rawIp
 * @returns {number[] | null}
 */
function parseIpv6Bytes(rawIp) {
  const ip = rawIp.split("%")[0];
  if (!net.isIPv6(ip)) return null;

  let working = ip.toLowerCase();
  // Convert trailing embedded IPv4 (e.g. ::ffff:192.168.1.1) into two 16-bit hex groups
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const v4 = parseIpv4Bytes(working.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = working.split("::");
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];

  let groups;
  if (halves.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array(missing).fill("0"), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }

  const bytes = [];
  for (const g of groups) {
    const val = Number.parseInt(g, 16);
    if (!Number.isInteger(val) || val < 0 || val > 0xffff) return null;
    bytes.push((val >> 8) & 0xff, val & 0xff);
  }
  return bytes;
}

/**
 * Validate a concrete bind IP address.
 * Strictly rejects wildcard bindings (0.0.0.0, ::, ::ffff:0.0.0.0, *), empty strings, and non-IP hostnames.
 * Allows concrete IPv4/IPv6 literals including 127.0.0.1, LAN IPs, and Tailscale 100.64.0.0/10.
 * @param {string} host
 * @returns {string}
 */
export function validateBindHost(host) {
  if (typeof host !== "string" || host.trim().length === 0) {
    const err = new Error("Bind host must be a non-empty concrete IP address literal (wildcard binding is forbidden)");
    err.code = "INVALID_BIND_HOST";
    throw err;
  }
  const trimmed = host.trim();
  if (trimmed === "*") {
    const err = new Error("Wildcard bind host '*' is forbidden; choose a concrete interface IP address");
    err.code = "WILDCARD_BIND_FORBIDDEN";
    throw err;
  }

  const v4 = parseIpv4Bytes(trimmed);
  if (v4) {
    if (v4[0] === 0 && v4[1] === 0 && v4[2] === 0 && v4[3] === 0) {
      const err = new Error("Wildcard bind host '0.0.0.0' is forbidden; choose a concrete interface IP address");
      err.code = "WILDCARD_BIND_FORBIDDEN";
      throw err;
    }
    return trimmed;
  }

  const v6 = parseIpv6Bytes(trimmed);
  if (v6) {
    const isAllZero = v6.every((b) => b === 0);
    const isMappedZero =
      v6.slice(0, 10).every((b) => b === 0) &&
      v6[10] === 0xff &&
      v6[11] === 0xff &&
      v6[12] === 0 &&
      v6[13] === 0 &&
      v6[14] === 0 &&
      v6[15] === 0;
    if (isAllZero || isMappedZero) {
      const err = new Error(
        `Wildcard IPv6 bind host '${trimmed}' is forbidden; choose a concrete interface IP address`
      );
      err.code = "WILDCARD_BIND_FORBIDDEN";
      throw err;
    }
    return trimmed;
  }

  const err = new Error(`Invalid bind host '${trimmed}': must be a concrete IPv4 or IPv6 literal, not a hostname`);
  err.code = "INVALID_BIND_HOST";
  throw err;
}

function classifyIpAddress(address, internal = false) {
  const v4 = parseIpv4Bytes(address);
  if (v4) {
    if (internal || v4[0] === 127) return "loopback";
    // Tailscale CGNAT 100.64.0.0/10 (100.64.0.0 - 100.127.255.255)
    if (v4[0] === 100 && v4[1] >= 64 && v4[1] <= 127) return "tailscale";
    // APIPA link-local 169.254.0.0/16 (e.g. inactive Tailscale adapter) must NOT be treated as LAN or Tailscale
    if (v4[0] === 169 && v4[1] === 254) return "other";
    // RFC 1918 LAN private addresses
    if (v4[0] === 10) return "lan";
    if (v4[0] === 172 && v4[1] >= 16 && v4[1] <= 31) return "lan";
    if (v4[0] === 192 && v4[1] === 168) return "lan";
    return "other";
  }

  const v6 = parseIpv6Bytes(address);
  if (v6) {
    const isLoopback = v6.slice(0, 15).every((b) => b === 0) && v6[15] === 1;
    if (internal || isLoopback) return "loopback";
    // Tailscale IPv6 ULA prefix fd7a:115c:a1e0::/48
    if (v6[0] === 0xfd && v6[1] === 0x7a && v6[2] === 0x11 && v6[3] === 0x5c && v6[4] === 0xa1 && v6[5] === 0xe0) {
      return "tailscale";
    }
    // Link-local fe80::/10
    if (v6[0] === 0xfe && (v6[1] & 0xc0) === 0x80) return "other";
    // RFC 4193 ULA fc00::/7
    if ((v6[0] & 0xfe) === 0xfc) return "lan";
    return "other";
  }

  return "other";
}

/**
 * Inspect local network interfaces and classify each concrete bind address.
 * @param {NodeJS.Dict<os.NetworkInterfaceInfo[]>} [ifaceMap]
 * @returns {Array<{ name: string, address: string, family: string, kind: "tailscale"|"lan"|"loopback"|"other", internal: boolean }>}
 */
export function listCandidateInterfaces(ifaceMap = os.networkInterfaces()) {
  const order = { tailscale: 0, lan: 1, other: 2, loopback: 3 };
  const results = [];
  for (const [name, entries] of Object.entries(ifaceMap || {})) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!entry || typeof entry.address !== "string") continue;
      const family = typeof entry.family === "number" ? (entry.family === 4 ? "IPv4" : "IPv6") : String(entry.family);
      // Skip link-local IPv6 fe80:: without zone usability for default bind lists unless needed; still classify cleanly
      const kind = classifyIpAddress(entry.address, Boolean(entry.internal));
      results.push({
        name,
        address: entry.address,
        family,
        kind,
        internal: Boolean(entry.internal),
      });
    }
  }
  results.sort((a, b) => {
    const ka = order[a.kind] ?? 9;
    const kb = order[b.kind] ?? 9;
    if (ka !== kb) return ka - kb;
    if (a.family !== b.family) return a.family === "IPv4" ? -1 : 1;
    return a.name.localeCompare(b.name) || a.address.localeCompare(b.address);
  });
  return results;
}

// ============================================================================
// Pure Node 22 ASN.1 DER X.509 v3 ECDSA P-256 Self-Signed Certificate Builder
// ============================================================================

function derEncodeLength(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTlv(tag, contentBuf) {
  const body = Buffer.isBuffer(contentBuf) ? contentBuf : Buffer.from(contentBuf);
  return Buffer.concat([Buffer.from([tag]), derEncodeLength(body.length), body]);
}

function derSequence(items) {
  return derTlv(0x30, Buffer.concat(items));
}

function derSet(items) {
  return derTlv(0x31, Buffer.concat(items));
}

function derExplicit(tagNumber, innerBuf) {
  return derTlv(0xa0 | (tagNumber & 0x1f), innerBuf);
}

function derInteger(bufOrNum) {
  let bytes;
  if (typeof bufOrNum === "number") {
    if (!Number.isSafeInteger(bufOrNum) || bufOrNum < 0) {
      throw new RangeError("derInteger number must be non-negative safe integer");
    }
    if (bufOrNum === 0) {
      bytes = Buffer.from([0]);
    } else {
      const arr = [];
      let n = bufOrNum;
      while (n > 0) {
        arr.unshift(n & 0xff);
        n = Math.floor(n / 256);
      }
      bytes = Buffer.from(arr);
    }
  } else {
    bytes = Buffer.from(bufOrNum);
  }
  // Strip redundant leading 0x00 bytes while preserving positive sign bit
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0x00 && (bytes[start + 1] & 0x80) === 0) {
    start += 1;
  }
  bytes = bytes.subarray(start);
  if (bytes.length === 0 || (bytes[0] & 0x80) !== 0) {
    bytes = Buffer.concat([Buffer.from([0x00]), bytes]);
  }
  return derTlv(0x02, bytes);
}

function derBoolean(val) {
  return derTlv(0x01, Buffer.from([val ? 0xff : 0x00]));
}

function derBitString(bytesBuf, unusedBits = 0) {
  return derTlv(0x03, Buffer.concat([Buffer.from([unusedBits]), bytesBuf]));
}

function derOctetString(bytesBuf) {
  return derTlv(0x04, bytesBuf);
}

function derUtf8String(str) {
  return derTlv(0x0c, Buffer.from(str, "utf8"));
}

function derOid(oidStr) {
  const parts = oidStr.split(".").map((s) => Number(s));
  if (parts.length < 2 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    throw new TypeError(`Invalid OID: ${oidStr}`);
  }
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let val = parts[i];
    if (val === 0) {
      out.push(0);
      continue;
    }
    const base128 = [];
    while (val > 0) {
      base128.unshift(val & 0x7f);
      val = Math.floor(val / 128);
    }
    for (let j = 0; j < base128.length; j += 1) {
      out.push(j < base128.length - 1 ? base128[j] | 0x80 : base128[j]);
    }
  }
  return derTlv(0x06, Buffer.from(out));
}

function derTime(date) {
  const y = date.getUTCFullYear();
  const pad2 = (n) => String(n).padStart(2, "0");
  const mm = pad2(date.getUTCMonth() + 1);
  const dd = pad2(date.getUTCDate());
  const hh = pad2(date.getUTCHours());
  const mi = pad2(date.getUTCMinutes());
  const ss = pad2(date.getUTCSeconds());
  if (y >= 1950 && y <= 2049) {
    const yy = pad2(y % 100);
    return derTlv(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, "ascii"));
  }
  return derTlv(0x18, Buffer.from(`${String(y).padStart(4, "0")}${mm}${dd}${hh}${mi}${ss}Z`, "ascii"));
}

function derExtension(oidStr, critical, valueDer) {
  const items = [derOid(oidStr)];
  if (critical) items.push(derBoolean(true));
  items.push(derOctetString(valueDer));
  return derSequence(items);
}

function buildSanExtensionDer(entries) {
  const generalNames = [];
  const seen = new Set();

  for (const raw of entries) {
    if (typeof raw !== "string" || raw.trim().length === 0) continue;
    const trimmed = raw.trim();
    let kind;
    let value;
    if (trimmed.toUpperCase().startsWith("IP:")) {
      kind = "IP";
      value = trimmed.slice(3).trim();
    } else if (trimmed.toUpperCase().startsWith("DNS:")) {
      kind = "DNS";
      value = trimmed.slice(4).trim();
    } else if (net.isIP(trimmed)) {
      kind = "IP";
      value = trimmed;
    } else {
      kind = "DNS";
      value = trimmed;
    }

    const dedupKey = `${kind}:${value.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    if (kind === "IP") {
      const v4 = parseIpv4Bytes(value);
      if (v4) {
        generalNames.push(derTlv(0x87, Buffer.from(v4)));
      } else {
        const v6 = parseIpv6Bytes(value);
        if (!v6) {
          throw new TypeError(`Invalid IP SAN entry: ${raw}`);
        }
        generalNames.push(derTlv(0x87, Buffer.from(v6)));
      }
    } else {
      generalNames.push(derTlv(0x82, Buffer.from(value, "ascii")));
    }
  }

  return derExtension("2.5.29.17", false, derSequence(generalNames));
}

function derToPem(derBuf, label) {
  const b64 = derBuf.toString("base64");
  const lines = b64.match(/.{1,64}/g) || [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

/**
 * Format a DER buffer as lowercase colon-separated SHA-256 fingerprint (matches X509Certificate.fingerprint256.toLowerCase()).
 * @param {Buffer|string} certDerOrPem
 * @returns {string}
 */
export function computeCertFingerprintSha256(certDerOrPem) {
  let der;
  if (Buffer.isBuffer(certDerOrPem)) {
    der = certDerOrPem;
  } else if (typeof certDerOrPem === "string") {
    const x509 = new crypto.X509Certificate(certDerOrPem);
    return x509.fingerprint256.toLowerCase();
  } else {
    throw new TypeError("certDerOrPem must be a Buffer or PEM string");
  }
  const hex = crypto.createHash("sha256").update(der).digest("hex");
  return hex.match(/.{2}/g).join(":");
}

/**
 * Pure Node 22 ASN.1 DER X.509 v3 self-signed ECDSA P-256 certificate generator (zero openssl CLI dependency).
 * Always embeds SubjectAltName containing IP:<hostIp>, IP:127.0.0.1, DNS:localhost, plus any extraSans.
 *
 * @param {{ hostIp: string, extraSans?: string[], commonName?: string, validityDays?: number }} options
 * @returns {{ keyPem: string, certPem: string, fingerprintSha256: string }}
 */
export function generateSelfSignedCert({
  hostIp,
  extraSans = [],
  commonName = "dsh-live-share-host",
  validityDays = 365,
} = {}) {
  const validatedIp = validateBindHost(hostIp);
  if (!Number.isFinite(validityDays) || validityDays <= 0) {
    throw new RangeError("validityDays must be a positive number");
  }

  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });

  const keyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const spkiDer = publicKey.export({ type: "spki", format: "der" });

  // ecdsa-with-SHA256 (1.2.840.10045.4.3.2) — per RFC 5758 parameters MUST be omitted
  const sigAlgDer = derSequence([derOid("1.2.840.10045.4.3.2")]);

  // Positive 128-bit random serial number
  const serialBytes = crypto.randomBytes(16);
  serialBytes[0] = (serialBytes[0] & 0x7f) | 0x01;

  // Name: CN=<commonName>
  const nameDer = derSequence([derSet([derSequence([derOid("2.5.4.3"), derUtf8String(String(commonName))])])]);

  const nowMs = Date.now();
  const notBefore = new Date(nowMs - 5 * 60 * 1000);
  const notAfter = new Date(nowMs + validityDays * 24 * 60 * 60 * 1000);
  const validityDer = derSequence([derTime(notBefore), derTime(notAfter)]);

  // Extensions: BasicConstraints (CA=FALSE), KeyUsage (digitalSignature), ExtendedKeyUsage (serverAuth), SAN
  const basicConstraintsExt = derExtension("2.5.29.19", true, derSequence([]));
  const keyUsageExt = derExtension("2.5.29.15", true, derBitString(Buffer.from([0x80]), 7));
  const extKeyUsageExt = derExtension("2.5.29.37", false, derSequence([derOid("1.3.6.1.5.5.7.3.1")]));
  const sanExt = buildSanExtensionDer([`IP:${validatedIp}`, "IP:127.0.0.1", "DNS:localhost", ...extraSans]);

  const extensionsDer = derExplicit(
    3,
    derSequence([basicConstraintsExt, keyUsageExt, extKeyUsageExt, sanExt])
  );

  const tbsDer = derSequence([
    derExplicit(0, derInteger(2)), // X.509 v3
    derInteger(serialBytes),
    sigAlgDer,
    nameDer,
    validityDer,
    nameDer,
    spkiDer,
    extensionsDer,
  ]);

  const signatureDer = crypto.sign("sha256", tbsDer, privateKey);
  const certDer = derSequence([tbsDer, sigAlgDer, derBitString(signatureDer, 0)]);
  const certPem = derToPem(certDer, "CERTIFICATE");
  const fingerprintSha256 = computeCertFingerprintSha256(certDer);

  return { keyPem, certPem, fingerprintSha256 };
}

/**
 * Compute lowercase SHA-256 hex digest.
 * @param {string|Buffer|Uint8Array} input
 * @returns {string}
 */
export function sha256Hex(input) {
  return crypto.createHash("sha256").update(input).digest("hex");
}

/**
 * Constant-time equality comparison for two hexadecimal strings.
 * Returns false (never throws) on mismatched length, non-string, or invalid hex.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const na = a.trim().toLowerCase();
  const nb = b.trim().toLowerCase();
  if (na.length === 0 || na.length !== nb.length || na.length % 2 !== 0) return false;
  if (!/^[0-9a-f]+$/.test(na) || !/^[0-9a-f]+$/.test(nb)) return false;
  const bufA = Buffer.from(na, "hex");
  const bufB = Buffer.from(nb, "hex");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function normalizeFingerprintSha256(fp) {
  if (typeof fp !== "string") {
    throw new TypeError("fingerprintSha256 must be a string");
  }
  const cleanHex = fp.trim().toLowerCase().replaceAll(":", "");
  if (!/^[0-9a-f]{64}$/.test(cleanHex)) {
    throw new TypeError("fingerprintSha256 must be a 64-hex-char (32-byte) SHA-256 digest");
  }
  return cleanHex.match(/.{2}/g).join(":");
}

function validatePairingHost(host) {
  if (typeof host !== "string" || host.trim().length === 0) {
    throw new TypeError("Pairing host must be a non-empty string");
  }
  const trimmed = host.trim();
  if (trimmed === "*" || trimmed === "0.0.0.0" || trimmed === "::" || trimmed.includes("?") || /\s/.test(trimmed)) {
    const err = new Error(`Unsafe or wildcard pairing host '${trimmed}' is forbidden`);
    err.code = "INVALID_PAIRING_HOST";
    throw err;
  }
  if (net.isIP(trimmed)) {
    return validateBindHost(trimmed);
  }
  // Allow clean DNS/MagicDNS hostnames for user-supplied tunnel/Tailscale entrypoints (no scheme/path/query)
  if (!/^[a-zA-Z0-9.-]{1,253}$/.test(trimmed) || trimmed.includes("..")) {
    const err = new Error(`Invalid pairing host '${trimmed}'`);
    err.code = "INVALID_PAIRING_HOST";
    throw err;
  }
  return trimmed;
}

/**
 * Create a compact pairing string (`dshls://v1/<base64url-json>`). Never places credentials in `?token=`.
 * @param {{ host: string, port: number, fingerprintSha256: string, ticket: string, protocolVersion?: number, workspaceName?: string }} params
 * @returns {string}
 */
export function createPairingString({
  host,
  port,
  fingerprintSha256,
  ticket,
  protocolVersion = 1,
  workspaceName = "",
} = {}) {
  const cleanHost = validatePairingHost(host);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError(`Invalid pairing port: ${port}`);
  }
  const cleanFp = normalizeFingerprintSha256(fingerprintSha256);
  if (typeof ticket !== "string" || ticket.trim().length < 32) {
    throw new TypeError("Pairing ticket must be a high-entropy string (>= 32 chars)");
  }
  if (!Number.isInteger(protocolVersion) || protocolVersion < 1) {
    throw new RangeError(`Invalid protocolVersion: ${protocolVersion}`);
  }

  const payload = {
    v: protocolVersion,
    h: cleanHost,
    p: port,
    fp: cleanFp,
    t: ticket.trim(),
    w: typeof workspaceName === "string" ? workspaceName : "",
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `dshls://v${protocolVersion}/${encoded}`;
}

/**
 * Parse and validate a `dshls://v1/<base64url-json>` pairing string.
 * Rejects `?token=` or any URL query string anti-pattern.
 * @param {string} str
 * @returns {{ host: string, port: number, fingerprintSha256: string, ticket: string, protocolVersion: number, workspaceName: string }}
 */
export function parsePairingString(str) {
  if (typeof str !== "string" || str.trim().length === 0) {
    const err = new Error("Pairing string must be non-empty");
    err.code = "INVALID_PAIRING_STRING";
    throw err;
  }
  const trimmed = str.trim();
  if (trimmed.includes("?")) {
    const err = new Error("Pairing string must not contain URL query parameters (?token= is forbidden)");
    err.code = "INVALID_PAIRING_STRING";
    throw err;
  }
  const match = /^dshls:\/\/v(\d+)\/([A-Za-z0-9_-]+)$/.exec(trimmed);
  if (!match) {
    const err = new Error("Invalid pairing string format; expected dshls://v1/<base64url>");
    err.code = "INVALID_PAIRING_STRING";
    throw err;
  }
  const urlVersion = Number(match[1]);
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(match[2], "base64url").toString("utf8"));
  } catch {
    const err = new Error("Malformed base64url JSON inside pairing string");
    err.code = "INVALID_PAIRING_STRING";
    throw err;
  }

  if (!parsed || typeof parsed !== "object") {
    const err = new Error("Pairing payload must be a JSON object");
    err.code = "INVALID_PAIRING_STRING";
    throw err;
  }

  const protocolVersion = Number(parsed.v ?? urlVersion);
  if (!Number.isInteger(protocolVersion) || protocolVersion !== urlVersion) {
    const err = new Error("Pairing protocolVersion header/payload mismatch");
    err.code = "INVALID_PAIRING_STRING";
    throw err;
  }

  const host = validatePairingHost(parsed.h);
  const port = Number(parsed.p);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    const err = new Error(`Invalid port inside pairing string: ${parsed.p}`);
    err.code = "INVALID_PAIRING_STRING";
    throw err;
  }
  const fingerprintSha256 = normalizeFingerprintSha256(parsed.fp);
  if (typeof parsed.t !== "string" || parsed.t.trim().length < 32) {
    const err = new Error("Invalid ticket inside pairing string");
    err.code = "INVALID_PAIRING_STRING";
    throw err;
  }

  return {
    host,
    port,
    fingerprintSha256,
    ticket: parsed.t.trim(),
    protocolVersion,
    workspaceName: typeof parsed.w === "string" ? parsed.w : "",
  };
}

/**
 * Persistent pairing ticket, device token (SHA-256 hash-only), and revocation store.
 * NEVER writes plaintext tickets or plaintext device tokens to disk or memory records.
 */
export class PairingAndRevocationStore {
  /**
   * @param {{ persistPath?: string | null }} [options]
   */
  constructor({ persistPath = null } = {}) {
    this.persistPath = persistPath ? path.resolve(persistPath) : null;
    this._state = {
      version: 1,
      tickets: {},
      devices: {},
      revokedTokenHashes: [],
    };
    if (this.persistPath && fs.existsSync(this.persistPath)) {
      const loaded = JSON.parse(fs.readFileSync(this.persistPath, "utf8"));
      if (loaded && typeof loaded === "object") {
        this._state = {
          version: 1,
          tickets: loaded.tickets && typeof loaded.tickets === "object" ? loaded.tickets : {},
          devices: loaded.devices && typeof loaded.devices === "object" ? loaded.devices : {},
          revokedTokenHashes: Array.isArray(loaded.revokedTokenHashes) ? loaded.revokedTokenHashes : [],
        };
      }
    }
  }

  /**
   * Create a single-use 256-bit random hex ticket (default TTL 120s).
   * Stores ONLY its SHA-256 hash and expiry.
   * @param {{ ttlMs?: number, workspaceId?: string, now?: number }} [options]
   * @returns {string} 64-character hex ticket
   */
  createTicket({ ttlMs = 120_000, workspaceId = "default", now = Date.now() } = {}) {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new RangeError("ttlMs must be a positive number");
    }
    const ticket = crypto.randomBytes(32).toString("hex");
    const ticketHash = sha256Hex(ticket);
    this._state.tickets[ticketHash] = {
      workspaceId: String(workspaceId),
      createdAt: now,
      expiresAt: now + ttlMs,
      used: false,
      usedAt: null,
    };
    this._persistSync();
    return ticket;
  }

  /**
   * Validate TTL & single-use ticket, burn immediately, and issue a 256-bit deviceToken.
   * Stores ONLY SHA-256 hash of deviceToken.
   * @param {string} ticket
   * @param {{ deviceName?: string, now?: number }} [options]
   * @returns {{ deviceId: string, deviceToken: string, deviceName: string, workspaceId: string }}
   */
  redeemTicket(ticket, { deviceName = "Guest Device", now = Date.now() } = {}) {
    if (typeof ticket !== "string" || ticket.trim().length === 0) {
      const err = new Error("Ticket is required");
      err.code = "INVALID_TICKET";
      throw err;
    }
    const candidateHash = sha256Hex(ticket.trim());

    let matchedKey = null;
    for (const storedHash of Object.keys(this._state.tickets)) {
      if (timingSafeEqualHex(storedHash, candidateHash)) {
        matchedKey = storedHash;
      }
    }

    if (!matchedKey) {
      const err = new Error("Pairing ticket is invalid or unknown");
      err.code = "INVALID_TICKET";
      throw err;
    }

    const entry = this._state.tickets[matchedKey];
    if (entry.used) {
      const err = new Error("Pairing ticket has already been redeemed (single-use)");
      err.code = "TICKET_ALREADY_USED";
      throw err;
    }

    if (now > entry.expiresAt) {
      entry.used = true;
      entry.usedAt = now;
      this._persistSync();
      const err = new Error("Pairing ticket has expired");
      err.code = "TICKET_EXPIRED";
      throw err;
    }

    // Burn ticket immediately (single-use)
    entry.used = true;
    entry.usedAt = now;

    const deviceId = `dev_${crypto.randomBytes(12).toString("hex")}`;
    const deviceToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = sha256Hex(deviceToken);
    const cleanName = String(deviceName || "Guest Device").slice(0, 128);

    this._state.devices[deviceId] = {
      deviceId,
      deviceName: cleanName,
      workspaceId: entry.workspaceId,
      tokenHash,
      createdAt: now,
      revokedAt: null,
    };

    this._persistSync();
    return {
      deviceId,
      deviceToken,
      deviceName: cleanName,
      workspaceId: entry.workspaceId,
    };
  }

  /**
   * Timing-safe hash lookup rejecting revoked or unknown tokens.
   * Returns safe device metadata (never exposing tokenHash) or null if invalid/revoked.
   * @param {string} token
   * @returns {{ deviceId: string, deviceName: string, workspaceId: string, createdAt: number } | null}
   */
  verifyDeviceToken(token) {
    if (typeof token !== "string" || token.trim().length === 0) {
      return null;
    }
    const candidateHash = sha256Hex(token.trim());

    let isExplicitlyRevoked = false;
    for (const revHash of this._state.revokedTokenHashes) {
      if (timingSafeEqualHex(revHash, candidateHash)) {
        isExplicitlyRevoked = true;
      }
    }

    let matchedDevice = null;
    for (const dev of Object.values(this._state.devices)) {
      if (timingSafeEqualHex(dev.tokenHash, candidateHash)) {
        matchedDevice = dev;
      }
    }

    if (isExplicitlyRevoked || !matchedDevice || matchedDevice.revokedAt !== null) {
      return null;
    }

    return {
      deviceId: matchedDevice.deviceId,
      deviceName: matchedDevice.deviceName,
      workspaceId: matchedDevice.workspaceId,
      createdAt: matchedDevice.createdAt,
    };
  }

  /**
   * Revoke a single device and persist synchronously BEFORE returning.
   * @param {string} deviceId
   * @returns {{ revoked: boolean, deviceId: string }}
   */
  revokeDevice(deviceId) {
    const dev = this._state.devices[deviceId];
    if (!dev || dev.revokedAt !== null) {
      this._persistSync();
      return { revoked: false, deviceId };
    }
    dev.revokedAt = Date.now();
    if (!this._state.revokedTokenHashes.includes(dev.tokenHash)) {
      this._state.revokedTokenHashes.push(dev.tokenHash);
    }
    this._persistSync();
    return { revoked: true, deviceId };
  }

  /**
   * Revoke all devices and burn all outstanding tickets synchronously BEFORE returning.
   * @returns {{ revokedCount: number }}
   */
  revokeAll() {
    const now = Date.now();
    let revokedCount = 0;
    for (const dev of Object.values(this._state.devices)) {
      if (dev.revokedAt === null) {
        dev.revokedAt = now;
        revokedCount += 1;
      }
      if (!this._state.revokedTokenHashes.includes(dev.tokenHash)) {
        this._state.revokedTokenHashes.push(dev.tokenHash);
      }
    }
    for (const ticketEntry of Object.values(this._state.tickets)) {
      if (!ticketEntry.used) {
        ticketEntry.used = true;
        ticketEntry.usedAt = now;
      }
    }
    this._persistSync();
    return { revokedCount };
  }

  /**
   * List devices without ever exposing token hashes or raw tokens.
   */
  listDevices() {
    return Object.values(this._state.devices).map((dev) => ({
      deviceId: dev.deviceId,
      deviceName: dev.deviceName,
      workspaceId: dev.workspaceId,
      createdAt: dev.createdAt,
      revokedAt: dev.revokedAt,
      active: dev.revokedAt === null,
    }));
  }

  _persistSync() {
    if (!this.persistPath) return;
    const dir = path.dirname(this.persistPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.persistPath}.tmp.${process.pid}.${crypto.randomBytes(6).toString("hex")}`;
    fs.writeFileSync(tmp, JSON.stringify(this._state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.persistPath);
  }
}

/**
 * 4-step Atomic Kill-Switch (FR-09 / FC-06):
 * 1. Persist revocation in store FIRST
 * 2. Synchronously .destroy() every tracked socket/WS and upload stream
 * 3. Mark killed so new handshakes immediately reject
 * 4. Record metadata-only audit event (zero secrets or chat bodies)
 */
export class AtomicKillSwitch {
  /**
   * @param {{
   *   store: PairingAndRevocationStore,
   *   auditLogger?: (event: object) => void,
   *   onKickDevice?: (deviceId: string, info: { reason: string }) => void,
   *   onEmergencyStop?: (info: { reason: string }) => void,
   * }} options
   */
  constructor({ store, auditLogger = null, onKickDevice = null, onEmergencyStop = null } = {}) {
    if (!store) {
      throw new TypeError("AtomicKillSwitch requires a PairingAndRevocationStore");
    }
    this.store = store;
    this.auditLogger = typeof auditLogger === "function" ? auditLogger : null;
    this.onKickDevice = typeof onKickDevice === "function" ? onKickDevice : null;
    this.onEmergencyStop = typeof onEmergencyStop === "function" ? onEmergencyStop : null;
    this._connections = new Map(); // deviceId -> Set<conn>
    this._uploadStreams = new Map(); // deviceId -> Set<stream>
    this._requests = new Map(); // deviceId -> Set<req|socket>
    this._killedDevices = new Set();
    this._emergencyStopped = false;
  }

  trackConnection(deviceId, conn) {
    if (!deviceId || !conn) return;
    if (this._emergencyStopped || this._killedDevices.has(deviceId)) {
      this._destroyHandle(conn);
      return;
    }
    let set = this._connections.get(deviceId);
    if (!set) {
      set = new Set();
      this._connections.set(deviceId, set);
    }
    set.add(conn);
  }

  untrackConnection(deviceId, conn) {
    const set = this._connections.get(deviceId);
    if (!set) return;
    set.delete(conn);
    if (set.size === 0) {
      this._connections.delete(deviceId);
    }
  }

  trackUploadStream(deviceId, stream) {
    if (!deviceId || !stream) return;
    if (this._emergencyStopped || this._killedDevices.has(deviceId)) {
      this._destroyHandle(stream);
      return;
    }
    let set = this._uploadStreams.get(deviceId);
    if (!set) {
      set = new Set();
      this._uploadStreams.set(deviceId, set);
    }
    set.add(stream);
  }

  untrackUploadStream(deviceId, stream) {
    const set = this._uploadStreams.get(deviceId);
    if (!set) return;
    set.delete(stream);
    if (set.size === 0) {
      this._uploadStreams.delete(deviceId);
    }
  }

  /**
   * Track an authenticated in-flight HTTP request / socket per device (closes OPUS-01 held-body race).
   * @param {string} deviceId
   * @param {import("node:http").IncomingMessage | { destroy?: Function, socket?: { destroy?: Function } }} req
   */
  trackRequest(deviceId, req) {
    if (!deviceId || !req) return;
    if (this._emergencyStopped || this._killedDevices.has(deviceId)) {
      this._destroyHandle(req);
      return;
    }
    let set = this._requests.get(deviceId);
    if (!set) {
      set = new Set();
      this._requests.set(deviceId, set);
    }
    set.add(req);
  }

  untrackRequest(deviceId, req) {
    const set = this._requests.get(deviceId);
    if (!set) return;
    set.delete(req);
    if (set.size === 0) {
      this._requests.delete(deviceId);
    }
  }

  isKilled(deviceId = null) {
    if (this._emergencyStopped) return true;
    if (deviceId) return this._killedDevices.has(deviceId);
    return false;
  }

  isDeviceKilled(deviceId) {
    return this._emergencyStopped || (Boolean(deviceId) && this._killedDevices.has(deviceId));
  }

  isEmergencyStopped() {
    return this._emergencyStopped;
  }

  canAcceptHandshake(deviceId) {
    if (this._emergencyStopped) return false;
    if (deviceId && this._killedDevices.has(deviceId)) return false;
    return true;
  }

  resetKillState() {
    this._emergencyStopped = false;
    this._killedDevices.clear();
  }

  rearm() {
    this.resetKillState();
  }

  resetForNewShare() {
    this.resetKillState();
  }

  /**
   * Kick a single Guest device in strict 4-step atomic order.
   * @param {string} deviceId
   * @param {string} [reason]
   */
  kickDevice(deviceId, reason = "HOST_KICK") {
    const startNs = process.hrtime.bigint();

    // Step 1: Persist revocation in store FIRST
    const { revoked } = this.store.revokeDevice(deviceId);
    const revokedCount = revoked ? 1 : 0;

    // Step 2: Synchronously .destroy() every tracked WS socket, REST request socket, and upload stream
    let destroyedSockets = 0;
    const conns = this._connections.get(deviceId);
    if (conns) {
      for (const conn of [...conns]) {
        if (this._destroyHandle(conn)) destroyedSockets += 1;
      }
      this._connections.delete(deviceId);
    }

    let destroyedRequests = 0;
    const reqs = this._requests.get(deviceId);
    if (reqs) {
      for (const req of [...reqs]) {
        if (this._destroyHandle(req)) {
          destroyedRequests += 1;
          destroyedSockets += 1;
        }
      }
      this._requests.delete(deviceId);
    }

    let destroyedStreams = 0;
    const streams = this._uploadStreams.get(deviceId);
    if (streams) {
      for (const stream of [...streams]) {
        if (this._destroyHandle(stream)) destroyedStreams += 1;
      }
      this._uploadStreams.delete(deviceId);
    }

    // Step 3: Mark killed so new handshakes & in-flight guards immediately reject, and notify active-run hook
    this._killedDevices.add(deviceId);
    if (this.onKickDevice) {
      try {
        this.onKickDevice(deviceId, { reason: String(reason) });
      } catch {
        // Hook failure must never undo kill-switch atomicity
      }
    }

    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;

    // Step 4: Record metadata-only audit event (zero secrets or chat bodies)
    const auditEvent = {
      timestamp: new Date().toISOString(),
      action: "kick_device",
      deviceId,
      reason: String(reason),
      revokedCount,
      destroyedSockets,
      destroyedRequests,
      destroyedStreams,
      elapsedMs,
    };
    this._emitAudit(auditEvent);

    return { revokedCount, destroyedSockets, destroyedRequests, destroyedStreams, elapsedMs };
  }

  /**
   * Emergency stop all Guest sharing in strict 4-step atomic order.
   * @param {string} [reason]
   */
  emergencyStopAll(reason = "HOST_EMERGENCY_STOP") {
    const startNs = process.hrtime.bigint();

    // Step 1: Persist revocation of all devices & tickets FIRST
    const { revokedCount } = this.store.revokeAll();

    // Step 2: Synchronously .destroy() every tracked WS socket, REST request socket, and upload stream
    let destroyedSockets = 0;
    for (const [devId, conns] of [...this._connections.entries()]) {
      this._killedDevices.add(devId);
      for (const conn of [...conns]) {
        if (this._destroyHandle(conn)) destroyedSockets += 1;
      }
    }
    this._connections.clear();

    let destroyedRequests = 0;
    for (const [devId, reqs] of [...this._requests.entries()]) {
      this._killedDevices.add(devId);
      for (const req of [...reqs]) {
        if (this._destroyHandle(req)) {
          destroyedRequests += 1;
          destroyedSockets += 1;
        }
      }
    }
    this._requests.clear();

    let destroyedStreams = 0;
    for (const [devId, streams] of [...this._uploadStreams.entries()]) {
      this._killedDevices.add(devId);
      for (const stream of [...streams]) {
        if (this._destroyHandle(stream)) destroyedStreams += 1;
      }
    }
    this._uploadStreams.clear();

    // Step 3: Mark emergency stopped so all new handshakes & in-flight guards immediately reject
    this._emergencyStopped = true;
    if (this.onEmergencyStop) {
      try {
        this.onEmergencyStop({ reason: String(reason) });
      } catch {
        // Hook failure must never undo kill-switch atomicity
      }
    }

    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;

    // Step 4: Record metadata-only audit event
    const auditEvent = {
      timestamp: new Date().toISOString(),
      action: "emergency_stop_all",
      reason: String(reason),
      revokedCount,
      destroyedSockets,
      destroyedRequests,
      destroyedStreams,
      elapsedMs,
    };
    this._emitAudit(auditEvent);

    return { revokedCount, destroyedSockets, destroyedRequests, destroyedStreams, elapsedMs };
  }

  _destroyHandle(handle) {
    if (!handle) return false;
    let destroyed = false;
    try {
      if (typeof handle.destroy === "function") {
        handle.destroy();
        destroyed = true;
      }
    } catch {
      destroyed = true;
    }
    try {
      if (handle.socket && typeof handle.socket.destroy === "function" && !handle.socket.destroyed) {
        handle.socket.destroy();
        destroyed = true;
      }
    } catch {
      destroyed = true;
    }
    return destroyed;
  }

  _emitAudit(event) {
    if (!this.auditLogger) return;
    try {
      this.auditLogger(event);
    } catch {
      // Audit logger failure must never undo kill-switch destruction
    }
  }
}
