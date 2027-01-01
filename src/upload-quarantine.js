import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;
const DRIVE_PREFIX_RE = /^[a-zA-Z]:/;
const SAFE_SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

const FORBIDDEN_EXECUTABLE_EXTS = new Set([
  ".exe",
  ".dll",
  ".bat",
  ".cmd",
  ".ps1",
  ".vbs",
  ".vbe",
  ".msi",
  ".msp",
  ".lnk",
  ".scr",
  ".com",
  ".pif",
  ".hta",
  ".cpl",
  ".jar",
  ".app",
  ".sh",
  ".bash",
  ".zsh",
  ".docm",
  ".xlsm",
  ".pptm",
]);

const FORBIDDEN_ACTIVE_EXTS = new Set([".svg", ".svgz", ".html", ".htm", ".xhtml", ".mhtml", ".shtml"]);

const IMAGE_EXT_TO_KIND = Object.freeze({
  ".png": "png",
  ".jpg": "jpeg",
  ".jpeg": "jpeg",
  ".gif": "gif",
  ".webp": "webp",
});

const ALLOWED_TEXT_EXTS = new Set([
  "",
  ".txt",
  ".md",
  ".markdown",
  ".json",
  ".jsonl",
  ".csv",
  ".tsv",
  ".log",
  ".yml",
  ".yaml",
  ".toml",
  ".ini",
  ".cfg",
  ".conf",
  ".env",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".mts",
  ".cts",
  ".tsx",
  ".jsx",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".c",
  ".cc",
  ".cpp",
  ".h",
  ".hpp",
  ".cs",
  ".rb",
  ".php",
  ".swift",
  ".css",
  ".scss",
  ".less",
  ".sql",
  ".graphql",
  ".diff",
  ".patch",
  ".xml",
]);

const ZIP_COMPAT_EXTS = new Set([".zip", ".docx", ".xlsx", ".pptx", ".odt", ".ods", ".odp"]);

function makeError(code, message, extra = {}) {
  const err = new Error(message);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

/**
 * Sanitize an untrusted client filename.
 * - Rejects `..`, `/`, `\`, null bytes, control chars, drive prefixes, and empty names.
 * - Strips trailing dots/spaces (Windows silent truncation hazard).
 * - Neutralizes Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1..9`, `LPT1..9`)
 *   by prefixing `_`, or throws `WINDOWS_RESERVED_NAME` when `{ rejectReserved: true }`.
 *
 * @param {string} rawName
 * @param {{ rejectReserved?: boolean, maxLength?: number }} [options]
 * @returns {string}
 */
export function sanitizeFilename(rawName, { rejectReserved = false, maxLength = 180 } = {}) {
  if (typeof rawName !== "string" || rawName.length === 0) {
    throw makeError("INVALID_FILENAME", "Filename must be a non-empty string");
  }
  if (CONTROL_CHARS_RE.test(rawName)) {
    throw makeError("INVALID_FILENAME", "Filename contains null byte or control characters");
  }
  if (rawName.includes("/") || rawName.includes("\\")) {
    throw makeError("PATH_TRAVERSAL_FORBIDDEN", "Filename must not contain path separators (/ or \\)");
  }
  if (rawName.includes("..")) {
    throw makeError("PATH_TRAVERSAL_FORBIDDEN", "Filename must not contain parent-directory traversal ('..')");
  }
  if (DRIVE_PREFIX_RE.test(rawName)) {
    throw makeError("PATH_TRAVERSAL_FORBIDDEN", "Filename must not contain Windows drive prefix");
  }

  // Strip leading whitespace and Windows-hazardous trailing dots/spaces
  let cleaned = rawName.replace(/^\s+/, "").replace(/[. ]+$/g, "");
  if (cleaned.length === 0 || cleaned === ".") {
    throw makeError("INVALID_FILENAME", "Filename is empty after stripping trailing dots/spaces");
  }

  // Replace Windows-illegal characters (< > : " | ? *) for display safety
  cleaned = cleaned.replace(/[<>:"|?*]/g, "_");

  if (WINDOWS_RESERVED_RE.test(cleaned)) {
    if (rejectReserved) {
      throw makeError("WINDOWS_RESERVED_NAME", `Windows reserved device filename is forbidden: ${rawName}`);
    }
    cleaned = `_${cleaned}`;
  }

  if (cleaned.length > maxLength) {
    const ext = path.extname(cleaned);
    const stemMax = Math.max(1, maxLength - ext.length);
    cleaned = cleaned.slice(0, stemMax) + ext;
  }

  return cleaned;
}

/**
 * Inspect raw binary magic signatures (NEVER trusting client extension or Content-Type).
 * Detects PNG, JPEG, GIF, WebP, PDF, ZIP/Office, active SVG/HTML content, executable headers, or strict UTF-8 text.
 *
 * @param {Buffer|Uint8Array} inputBuf
 * @returns {{
 *   kind: "png"|"jpeg"|"gif"|"webp"|"pdf"|"zip"|"svg"|"html"|"text"|"executable"|"unknown",
 *   mime: string,
 *   ext: string,
 *   isImage: boolean,
 *   activeContent: boolean,
 * }}
 */
export function detectMagicType(inputBuf) {
  const buf = Buffer.isBuffer(inputBuf) ? inputBuf : Buffer.from(inputBuf);
  const len = buf.length;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    len >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { kind: "png", mime: "image/png", ext: ".png", isImage: true, activeContent: false };
  }

  // JPEG: FF D8 FF
  if (len >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { kind: "jpeg", mime: "image/jpeg", ext: ".jpg", isImage: true, activeContent: false };
  }

  // GIF: GIF87a or GIF89a
  if (len >= 6) {
    const hdr6 = buf.subarray(0, 6).toString("ascii");
    if (hdr6 === "GIF87a" || hdr6 === "GIF89a") {
      return { kind: "gif", mime: "image/gif", ext: ".gif", isImage: true, activeContent: false };
    }
  }

  // WebP: RIFF....WEBP
  if (
    len >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { kind: "webp", mime: "image/webp", ext: ".webp", isImage: true, activeContent: false };
  }

  // PDF: %PDF-
  if (len >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-") {
    return { kind: "pdf", mime: "application/pdf", ext: ".pdf", isImage: false, activeContent: false };
  }

  // ZIP / OOXML: PK\x03\x04, PK\x05\x06, PK\x07\x08
  if (
    len >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    ((buf[2] === 0x03 && buf[3] === 0x04) ||
      (buf[2] === 0x05 && buf[3] === 0x06) ||
      (buf[2] === 0x07 && buf[3] === 0x08))
  ) {
    return { kind: "zip", mime: "application/zip", ext: ".zip", isImage: false, activeContent: false };
  }

  // Native binary executables: MZ (PE), ELF, Mach-O
  if (
    (len >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) ||
    (len >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) ||
    (len >= 4 &&
      ((buf[0] === 0xfe && buf[1] === 0xed && buf[2] === 0xfa && (buf[3] === 0xce || buf[3] === 0xcf)) ||
        ((buf[0] === 0xce || buf[0] === 0xcf) && buf[1] === 0xfa && buf[2] === 0xed && buf[3] === 0xfe)))
  ) {
    return { kind: "executable", mime: "application/octet-stream", ext: ".bin", isImage: false, activeContent: true };
  }

  // NUL bytes indicate binary data, not valid text
  if (buf.includes(0x00)) {
    return { kind: "unknown", mime: "application/octet-stream", ext: ".bin", isImage: false, activeContent: false };
  }

  // Strict UTF-8 check
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return { kind: "unknown", mime: "application/octet-stream", ext: ".bin", isImage: false, activeContent: false };
  }

  // Inspect leading text for active SVG or HTML content (Stored XSS hazard)
  const head = text.replace(/^\uFEFF/, "").slice(0, 8192);
  const headStripped = head.replace(/<!--[\s\S]*?-->/g, "").trimStart();

  if (
    /<svg[\s>/]/i.test(headStripped) ||
    /<!doctype\s+svg\b/i.test(headStripped) ||
    /xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i.test(headStripped)
  ) {
    return { kind: "svg", mime: "image/svg+xml", ext: ".svg", isImage: false, activeContent: true };
  }

  if (
    /^<!doctype\s+html\b/i.test(headStripped) ||
    /^<html[\s>]/i.test(headStripped) ||
    /<(?:html|head|body|script|iframe)\b[^>]*>/i.test(headStripped)
  ) {
    return { kind: "html", mime: "text/html", ext: ".html", isImage: false, activeContent: true };
  }

  return { kind: "text", mime: "text/plain; charset=utf-8", ext: ".txt", isImage: false, activeContent: false };
}

/**
 * Parse raw binary image headers BEFORE full decoding to block pixel-flood OOM bombs.
 * Supports PNG (IHDR), JPEG (SOF0..SOF15), GIF, and WebP (VP8 / VP8L / VP8X).
 *
 * @param {Buffer|Uint8Array} inputBuf
 * @param {"png"|"jpeg"|"gif"|"webp"} kind
 * @param {{ maxDim?: number, maxPixels?: number }} [limits]
 * @returns {{ width: number, height: number, pixels: number }}
 */
export function inspectImageDimensions(inputBuf, kind, { maxDim = 8192, maxPixels = 25_000_000 } = {}) {
  const buf = Buffer.isBuffer(inputBuf) ? inputBuf : Buffer.from(inputBuf);
  let width = 0;
  let height = 0;

  if (kind === "png") {
    if (buf.length < 24 || buf.subarray(12, 16).toString("ascii") !== "IHDR") {
      throw makeError("INVALID_IMAGE_HEADER", "Malformed PNG: missing IHDR chunk");
    }
    width = buf.readUInt32BE(16);
    height = buf.readUInt32BE(20);
  } else if (kind === "gif") {
    if (buf.length < 10) {
      throw makeError("INVALID_IMAGE_HEADER", "Malformed GIF: header shorter than 10 bytes");
    }
    width = buf.readUInt16LE(6);
    height = buf.readUInt16LE(8);
  } else if (kind === "jpeg") {
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
      throw makeError("INVALID_IMAGE_HEADER", "Malformed JPEG: missing SOI marker");
    }
    let offset = 2;
    let found = false;
    while (offset < buf.length) {
      while (offset < buf.length && buf[offset] === 0xff) {
        offset += 1;
      }
      if (offset >= buf.length) break;
      const marker = buf[offset];
      offset += 1;

      if (marker === 0xd9 || marker === 0xda) {
        break; // EOI or SOS before SOF
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        continue; // Standalone marker
      }
      if (offset + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > buf.length) {
        throw makeError("INVALID_IMAGE_HEADER", "Malformed JPEG: truncated segment");
      }

      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof) {
        if (segLen < 7) {
          throw makeError("INVALID_IMAGE_HEADER", "Malformed JPEG: SOF segment too short");
        }
        height = buf.readUInt16BE(offset + 3);
        width = buf.readUInt16BE(offset + 5);
        found = true;
        break;
      }
      offset += segLen;
    }
    if (!found) {
      throw makeError("INVALID_IMAGE_HEADER", "Malformed JPEG: missing SOF dimension header");
    }
  } else if (kind === "webp") {
    if (buf.length < 21 || buf.subarray(0, 4).toString("ascii") !== "RIFF" || buf.subarray(8, 12).toString("ascii") !== "WEBP") {
      throw makeError("INVALID_IMAGE_HEADER", "Malformed WebP header");
    }
    const chunkTag = buf.subarray(12, 16).toString("ascii");
    if (chunkTag === "VP8 ") {
      if (buf.length < 30 || buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) {
        throw makeError("INVALID_IMAGE_HEADER", "Malformed WebP VP8 keyframe header");
      }
      width = buf.readUInt16LE(26) & 0x3fff;
      height = buf.readUInt16LE(28) & 0x3fff;
    } else if (chunkTag === "VP8L") {
      if (buf.length < 25 || buf[20] !== 0x2f) {
        throw makeError("INVALID_IMAGE_HEADER", "Malformed WebP VP8L header");
      }
      const bits = buf.readUInt32LE(21);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
    } else if (chunkTag === "VP8X") {
      if (buf.length < 30) {
        throw makeError("INVALID_IMAGE_HEADER", "Malformed WebP VP8X header");
      }
      width = (buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1;
      height = (buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1;
    } else {
      throw makeError("INVALID_IMAGE_HEADER", `Unsupported WebP chunk type: ${chunkTag}`);
    }
  } else {
    throw makeError("INVALID_IMAGE_HEADER", `Unsupported image kind for dimension inspection: ${kind}`);
  }

  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw makeError("INVALID_IMAGE_HEADER", `Invalid decoded image dimensions: ${width}x${height}`);
  }

  const pixels = width * height;
  if (width > maxDim || height > maxDim || pixels > maxPixels) {
    throw makeError(
      "IMAGE_PIXEL_BOMB",
      `Image dimensions ${width}x${height} (${pixels} px) exceed safety limits (maxDim=${maxDim}, maxPixels=${maxPixels})`,
      { width, height, pixels, maxDim, maxPixels }
    );
  }

  return { width, height, pixels };
}

function isWithinDirectory(parentDir, childPath) {
  const rel = path.relative(parentDir, childPath);
  if (rel === "") return true;
  if (rel.startsWith("..") || path.isAbsolute(rel)) return false;
  return true;
}

function normalizePathCompare(p) {
  const resolved = path.resolve(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

async function ensureNoSymlinkDir(baseReal, targetPath) {
  const rel = path.relative(baseReal, targetPath);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw makeError("SYMLINK_ESCAPE_FORBIDDEN", `Target directory escapes quarantine root: ${targetPath}`);
  }
  const segments = rel ? rel.split(path.sep).filter(Boolean) : [];
  let cursor = baseReal;
  for (const seg of segments) {
    cursor = path.join(cursor, seg);
    let st = null;
    try {
      st = await fs.lstat(cursor);
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
    if (st) {
      if (st.isSymbolicLink()) {
        throw makeError("SYMLINK_ESCAPE_FORBIDDEN", `Symbolic link directory is forbidden: ${cursor}`);
      }
      if (!st.isDirectory()) {
        throw makeError("SYMLINK_ESCAPE_FORBIDDEN", `Expected directory but found non-directory: ${cursor}`);
      }
    } else {
      try {
        await fs.mkdir(cursor);
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
        const recheck = await fs.lstat(cursor);
        if (recheck.isSymbolicLink() || !recheck.isDirectory()) {
          throw makeError("SYMLINK_ESCAPE_FORBIDDEN", `Symbolic link race detected at: ${cursor}`);
        }
      }
    }
  }

  const finalReal = await fs.realpath(cursor);
  if (!isWithinDirectory(baseReal, finalReal) || normalizePathCompare(finalReal) !== normalizePathCompare(cursor)) {
    throw makeError("SYMLINK_ESCAPE_FORBIDDEN", `Resolved realpath escapes expected quarantine directory: ${finalReal}`);
  }
  return finalReal;
}

function validateExtensionAndMime({ ext, detected, declaredMime }) {
  if (FORBIDDEN_ACTIVE_EXTS.has(ext) || detected.kind === "svg" || detected.kind === "html") {
    throw makeError(
      "ACTIVE_CONTENT_FORBIDDEN",
      `Active executable web content (${detected.kind}/${ext || "none"}) is forbidden`
    );
  }
  if (FORBIDDEN_EXECUTABLE_EXTS.has(ext) || detected.kind === "executable") {
    throw makeError(
      "EXECUTABLE_FORBIDDEN",
      `Executable upload (${detected.kind}/${ext || "none"}) is forbidden`
    );
  }
  if (detected.kind === "unknown") {
    throw makeError("UNSUPPORTED_FILE_TYPE", "Unsupported or unrecognizable binary file content");
  }

  // Block extension spoofing (e.g. shell script renamed .png)
  if (Object.prototype.hasOwnProperty.call(IMAGE_EXT_TO_KIND, ext)) {
    const expectedKind = IMAGE_EXT_TO_KIND[ext];
    if (detected.kind !== expectedKind) {
      throw makeError(
        "MAGIC_TYPE_MISMATCH",
        `File extension '${ext}' expects '${expectedKind}', but binary magic bytes detected '${detected.kind}'`
      );
    }
  } else if (ext === ".pdf") {
    if (detected.kind !== "pdf") {
      throw makeError("MAGIC_TYPE_MISMATCH", `File extension '.pdf' does not match detected magic '${detected.kind}'`);
    }
  } else if (ZIP_COMPAT_EXTS.has(ext)) {
    if (detected.kind !== "zip") {
      throw makeError("MAGIC_TYPE_MISMATCH", `File extension '${ext}' does not match detected magic '${detected.kind}'`);
    }
  } else if (ALLOWED_TEXT_EXTS.has(ext)) {
    if (detected.kind !== "text") {
      throw makeError("MAGIC_TYPE_MISMATCH", `Text extension '${ext}' does not match binary magic '${detected.kind}'`);
    }
  } else {
    throw makeError("UNSUPPORTED_FILE_TYPE", `File extension '${ext}' is not in the upload allowlist`);
  }

  // Also check declaredMime if provided and claiming an image/active type
  if (typeof declaredMime === "string" && declaredMime.trim().length > 0) {
    const normMime = declaredMime.split(";")[0].trim().toLowerCase();
    if (normMime === "image/svg+xml" || normMime === "text/html" || normMime === "application/xhtml+xml") {
      throw makeError("ACTIVE_CONTENT_FORBIDDEN", `Declared MIME type '${normMime}' is forbidden active content`);
    }
    if (normMime.startsWith("image/") && !detected.isImage) {
      throw makeError(
        "MAGIC_TYPE_MISMATCH",
        `Declared MIME '${normMime}' claims image, but magic bytes detected '${detected.kind}'`
      );
    }
    if (normMime === "image/png" && detected.kind !== "png") {
      throw makeError("MAGIC_TYPE_MISMATCH", `Declared MIME 'image/png' mismatches detected '${detected.kind}'`);
    }
    if ((normMime === "image/jpeg" || normMime === "image/jpg") && detected.kind !== "jpeg") {
      throw makeError("MAGIC_TYPE_MISMATCH", `Declared MIME '${normMime}' mismatches detected '${detected.kind}'`);
    }
    if (normMime === "image/gif" && detected.kind !== "gif") {
      throw makeError("MAGIC_TYPE_MISMATCH", `Declared MIME 'image/gif' mismatches detected '${detected.kind}'`);
    }
    if (normMime === "image/webp" && detected.kind !== "webp") {
      throw makeError("MAGIC_TYPE_MISMATCH", `Declared MIME 'image/webp' mismatches detected '${detected.kind}'`);
    }
    if (normMime === "application/pdf" && detected.kind !== "pdf") {
      throw makeError("MAGIC_TYPE_MISMATCH", `Declared MIME 'application/pdf' mismatches detected '${detected.kind}'`);
    }
  }
}

function encodeContentDispositionFilename(name) {
  const asciiFallback = String(name || "download.bin")
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\;]/g, "_");
  const rfc5987 = encodeURIComponent(String(name || "download.bin")).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${rfc5987}`;
}

/**
 * Host-side quarantined upload store (`<workspaceDir>/.dsh-live-inbox/<sessionId>/`).
 * Persists validated multimodal/file inputs on Host (`G6=C`) with:
 * - Strict path traversal, Windows reserved name, symlink escape, magic-byte, active-content, and pixel-bomb defenses
 * - Atomic `.part` + `rename` writes with mode `0o600`
 */
export class UploadQuarantine {
  /**
   * @param {{
   *   workspaceDir: string,
   *   inboxSubdir?: string,
   *   maxFileBytes?: number,
   *   maxDim?: number,
   *   maxPixels?: number,
   * }} options
   */
  constructor({
    workspaceDir,
    inboxSubdir = ".dsh-live-inbox",
    maxFileBytes = 20 * 1024 * 1024,
    maxDim = 8192,
    maxPixels = 25_000_000,
  } = {}) {
    if (typeof workspaceDir !== "string" || workspaceDir.trim().length === 0) {
      throw new TypeError("UploadQuarantine requires a valid workspaceDir");
    }
    if (typeof inboxSubdir !== "string" || inboxSubdir.trim().length === 0 || inboxSubdir.includes("..")) {
      throw new TypeError("inboxSubdir must be a safe relative directory name without '..'");
    }
    this.workspaceDir = path.resolve(workspaceDir);
    this.inboxSubdir = inboxSubdir;
    this.maxFileBytes = maxFileBytes;
    this.maxDim = maxDim;
    this.maxPixels = maxPixels;
  }

  /**
   * Validate and atomically persist an uploaded buffer into the Host session quarantine inbox.
   * @param {{ sessionId: string, originalName: string, declaredMime?: string, buffer: Buffer|Uint8Array }} params
   */
  async saveBuffer({ sessionId, originalName, declaredMime = "", buffer } = {}) {
    if (typeof sessionId !== "string" || !SAFE_SESSION_ID_RE.test(sessionId) || WINDOWS_RESERVED_RE.test(sessionId)) {
      throw makeError("INVALID_SESSION_ID", `Unsafe or invalid sessionId: ${sessionId}`);
    }
    if (!buffer || !(Buffer.isBuffer(buffer) || buffer instanceof Uint8Array)) {
      throw makeError("INVALID_UPLOAD_BUFFER", "Upload buffer must be a Buffer or Uint8Array");
    }
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    if (buf.length > this.maxFileBytes) {
      throw makeError(
        "FILE_TOO_LARGE",
        `Upload size ${buf.length} bytes exceeds limit ${this.maxFileBytes} bytes`,
        { sizeBytes: buf.length, maxFileBytes: this.maxFileBytes }
      );
    }

    const safeOriginalName = sanitizeFilename(originalName, { rejectReserved: true });
    const ext = path.extname(safeOriginalName).toLowerCase();

    const detected = detectMagicType(buf);
    validateExtensionAndMime({ ext, detected, declaredMime });

    let dimensions = null;
    if (detected.isImage) {
      dimensions = inspectImageDimensions(buf, detected.kind, {
        maxDim: this.maxDim,
        maxPixels: this.maxPixels,
      });
    }

    // Verify workspaceDir and quarantine subdirectories are not symlinks
    const workspaceReal = await fs.realpath(this.workspaceDir);
    const inboxTarget = path.resolve(workspaceReal, this.inboxSubdir);
    const inboxReal = await ensureNoSymlinkDir(workspaceReal, inboxTarget);
    const sessionTarget = path.join(inboxReal, sessionId);
    const sessionReal = await ensureNoSymlinkDir(inboxReal, sessionTarget);

    const id = crypto.randomUUID();
    const safeStorageExt =
      detected.kind === "text"
        ? ext && ALLOWED_TEXT_EXTS.has(ext)
          ? ext
          : ".txt"
        : detected.kind === "zip" && ZIP_COMPAT_EXTS.has(ext)
          ? ext
          : detected.ext;

    const storedName = `${id}${safeStorageExt}`;
    const partPath = path.join(sessionReal, `.${id}.part`);
    const finalPath = path.join(sessionReal, storedName);

    if (!isWithinDirectory(sessionReal, finalPath) || path.basename(finalPath) !== storedName) {
      throw makeError("PATH_TRAVERSAL_FORBIDDEN", "Computed storage path escaped session inbox");
    }

    // Atomic write via O_EXCL .part file with mode 0o600 + rename
    let fh = null;
    try {
      fh = await fs.open(partPath, "wx", 0o600);
      await fh.writeFile(buf);
      await fh.close();
      fh = null;
      await fs.rename(partPath, finalPath);
      try {
        await fs.chmod(finalPath, 0o600);
      } catch {
        // Windows ignores POSIX mode bits
      }
    } catch (err) {
      if (fh) {
        try {
          await fh.close();
        } catch {
          // ignore
        }
      }
      try {
        await fs.unlink(partPath);
      } catch {
        // ignore cleanup errors
      }
      throw err;
    }

    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const relativePath = path.relative(workspaceReal, finalPath).split(path.sep).join("/");

    return {
      id,
      storedName,
      safeOriginalName,
      relativePath,
      absolutePath: finalPath,
      sizeBytes: buf.length,
      detectedKind: detected.kind,
      mimeType: detected.mime,
      sha256,
      dimensions,
      persistedOnHost: true,
    };
  }

  /**
   * Build safe non-executable, no-cache HTTP download headers for a quarantined record.
   * @param {{ safeOriginalName?: string, storedName?: string, detectedKind?: string, mimeType?: string }} record
   */
  getSafeDownloadHeaders(record = {}) {
    const kind = record.detectedKind || "";
    const rawMime = String(record.mimeType || "").toLowerCase();
    let safeMime = "application/octet-stream";

    if (kind === "png" || rawMime === "image/png") safeMime = "image/png";
    else if (kind === "jpeg" || rawMime === "image/jpeg") safeMime = "image/jpeg";
    else if (kind === "gif" || rawMime === "image/gif") safeMime = "image/gif";
    else if (kind === "webp" || rawMime === "image/webp") safeMime = "image/webp";
    else if (kind === "pdf" || rawMime === "application/pdf") safeMime = "application/pdf";
    else if (kind === "zip" || rawMime === "application/zip") safeMime = "application/zip";
    else if (kind === "text" || rawMime.startsWith("text/plain")) safeMime = "text/plain; charset=utf-8";

    // Never allow active content MIME types
    if (safeMime.includes("svg") || safeMime.includes("html") || safeMime.includes("javascript")) {
      safeMime = "application/octet-stream";
    }

    const downloadName = record.safeOriginalName || record.storedName || "attachment.bin";
    return {
      "Content-Type": safeMime,
      "Content-Disposition": encodeContentDispositionFilename(downloadName),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    };
  }
}
