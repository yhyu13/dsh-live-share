import fs from "node:fs/promises";
import { detectMagicType } from "./upload-quarantine.js";

const SAFE_ATTACHMENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/;
const ACTIVE_MIME_RE = /(?:svg|html|xhtml|javascript|ecmascript)/i;
const SENSITIVE_ENV_KEYS = new Set(["hostHome", "host_home", "homeDir", "homedir", "env", "processEnv"]);
const SENSITIVE_PATH_KEYS = new Set(["absolutePath", "filePath"]);
const FOREIGN_WORKSPACE_KEYS = new Set(["foreignWorkspaces", "foreignWorkspacePaths", "otherWorkspaces"]);

function isPlainObject(val) {
  return val !== null && typeof val === "object" && !Array.isArray(val) && !Buffer.isBuffer(val);
}

function buildSafeContentDisposition(name) {
  const asciiFallback = String(name || "attachment.bin")
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\;]/g, "_");
  const rfc5987 = encodeURIComponent(String(name || "attachment.bin")).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${rfc5987}`;
}

function stripSensitiveMetadataRecursive(
  node,
  { workspaceId = null, allowedSessionSet = null, stripForeignWorkspaces = false, stripFilePaths = true } = {}
) {
  if (Array.isArray(node)) {
    return node.map((item) =>
      stripSensitiveMetadataRecursive(item, { workspaceId, allowedSessionSet, stripForeignWorkspaces, stripFilePaths })
    );
  }
  if (!isPlainObject(node)) {
    return node;
  }

  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (SENSITIVE_ENV_KEYS.has(key)) {
      continue;
    }
    if (stripFilePaths && SENSITIVE_PATH_KEYS.has(key)) {
      continue;
    }
    if (stripForeignWorkspaces && FOREIGN_WORKSPACE_KEYS.has(key)) {
      continue;
    }

    if (key === "host" && isPlainObject(value)) {
      const sanitizedHost = stripSensitiveMetadataRecursive(value, {
        workspaceId,
        allowedSessionSet,
        stripForeignWorkspaces,
        stripFilePaths,
      });
      delete sanitizedHost.home;
      delete sanitizedHost.homeDir;
      delete sanitizedHost.homedir;
      delete sanitizedHost.env;
      if (stripForeignWorkspaces) {
        delete sanitizedHost.workspacePaths;
        delete sanitizedHost.workspaces;
        delete sanitizedHost.foreignWorkspaces;
      }
      out.host = sanitizedHost;
      continue;
    }

    if (stripForeignWorkspaces && key === "workspacePaths") {
      if (workspaceId && isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, workspaceId)) {
        out.workspacePaths = { [workspaceId]: value[workspaceId] };
      }
      continue;
    }

    if (stripForeignWorkspaces && key === "workspaces" && Array.isArray(value)) {
      if (workspaceId) {
        out.workspaces = value
          .filter((ws) => isPlainObject(ws) && (ws.id === workspaceId || ws.workspaceId === workspaceId))
          .map((ws) =>
            stripSensitiveMetadataRecursive(ws, {
              workspaceId,
              allowedSessionSet,
              stripForeignWorkspaces,
              stripFilePaths,
            })
          );
      }
      continue;
    }

    if (allowedSessionSet !== null && key === "parentSessionId") {
      if (typeof value === "string" && allowedSessionSet.has(value)) {
        out.parentSessionId = value;
      }
      continue;
    }

    out[key] = stripSensitiveMetadataRecursive(value, {
      workspaceId,
      allowedSessionSet,
      stripForeignWorkspaces,
      stripFilePaths,
    });
  }

  return out;
}

/**
 * Strip `host.home`, `hostHome`, `env`, and foreign workspace paths from handshake payloads.
 * @param {object} payload
 * @param {{ workspaceId?: string | null }} [options]
 */
export function sanitizeHandshakePayload(payload, { workspaceId = null } = {}) {
  if (!isPlainObject(payload)) return payload;
  return stripSensitiveMetadataRecursive(payload, {
    workspaceId,
    allowedSessionSet: null,
    stripForeignWorkspaces: true,
  });
}

/**
 * Strip `host.home` and strip `parentSessionId` whenever outside `allowedSessionIds`.
 * @param {object} evt
 * @param {Iterable<string>} allowedSessionIds
 */
export function sanitizeSessionEvent(evt, allowedSessionIds = []) {
  if (!isPlainObject(evt)) return evt;
  const allowedSessionSet = allowedSessionIds instanceof Set ? allowedSessionIds : new Set(allowedSessionIds || []);
  return stripSensitiveMetadataRecursive(evt, {
    workspaceId: null,
    allowedSessionSet,
    stripForeignWorkspaces: false,
  });
}

/**
 * Strictly workspace-scoped read-only attachment proxy (FR-06 / FC-02).
 * NEVER exposes Host-global `session/attachment` or `/api/file`.
 */
export class WorkspaceAttachmentProxy {
  /**
   * @param {{
   *   workspaceId: string,
   *   getAllowedAttachmentMeta: (workspaceId: string, attachmentId: string) => any,
   * }} options
   */
  constructor({ workspaceId, getAllowedAttachmentMeta } = {}) {
    if (typeof workspaceId !== "string" || workspaceId.trim().length === 0) {
      throw new TypeError("WorkspaceAttachmentProxy requires a non-empty workspaceId");
    }
    if (typeof getAllowedAttachmentMeta !== "function") {
      throw new TypeError("WorkspaceAttachmentProxy requires getAllowedAttachmentMeta(workspaceId, attachmentId)");
    }
    this.workspaceId = workspaceId;
    this.getAllowedAttachmentMeta = getAllowedAttachmentMeta;
  }

  /**
   * Strictly check whether `attachmentId` belongs to a session inside `this.workspaceId`.
   * Returns `{ allowed: false, status: 403, error: "CROSS_WORKSPACE_FORBIDDEN" }` on any mismatch.
   * Supports both synchronous and async `getAllowedAttachmentMeta` providers cleanly.
   *
   * @param {{ attachmentId: string }} params
   */
  resolveForGuest({ attachmentId } = {}) {
    if (
      typeof attachmentId !== "string" ||
      attachmentId.includes("..") ||
      attachmentId.includes("/") ||
      attachmentId.includes("\\") ||
      !SAFE_ATTACHMENT_ID_RE.test(attachmentId)
    ) {
      return { allowed: false, status: 403, error: "CROSS_WORKSPACE_FORBIDDEN" };
    }

    const maybeMeta = this.getAllowedAttachmentMeta(this.workspaceId, attachmentId);
    if (maybeMeta && typeof maybeMeta.then === "function") {
      return maybeMeta.then((meta) => this._evaluateMeta(meta));
    }
    return this._evaluateMeta(maybeMeta);
  }

  _evaluateMeta(meta) {
    if (!meta || typeof meta !== "object") {
      return { allowed: false, status: 403, error: "CROSS_WORKSPACE_FORBIDDEN" };
    }
    if (meta.allowed === false) {
      return { allowed: false, status: 403, error: "CROSS_WORKSPACE_FORBIDDEN" };
    }
    if (meta.workspaceId !== undefined && meta.workspaceId !== this.workspaceId) {
      return { allowed: false, status: 403, error: "CROSS_WORKSPACE_FORBIDDEN" };
    }
    if (typeof meta.sessionId !== "string" || meta.sessionId.trim().length === 0) {
      return { allowed: false, status: 403, error: "CROSS_WORKSPACE_FORBIDDEN" };
    }
    return { allowed: true, status: 200, meta };
  }

  /**
   * Serve attachment bytes over HTTP ONLY when allowed within `this.workspaceId`.
   * Always enforces `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`,
   * `Content-Security-Policy: default-src 'none'; sandbox`, and non-inline `Content-Disposition`.
   *
   * @param {import("node:http").IncomingMessage} req
   * @param {import("node:http").ServerResponse} res
   * @param {string} attachmentId
   */
  async serveHttp(req, res, attachmentId) {
    const baseHeaders = {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    };

    const method = (req?.method || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      res.writeHead(405, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "METHOD_NOT_ALLOWED" }));
      return { served: false, status: 405, error: "METHOD_NOT_ALLOWED" };
    }

    const verdict = await this.resolveForGuest({ attachmentId });
    if (!verdict.allowed) {
      res.writeHead(verdict.status, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: verdict.error }));
      return { served: false, status: verdict.status, error: verdict.error };
    }

    const meta = verdict.meta;
    let bodyBuf;
    try {
      if (typeof meta.fetchBuffer === "function") {
        bodyBuf = Buffer.from(await meta.fetchBuffer());
      } else if (Buffer.isBuffer(meta.buffer) || meta.buffer instanceof Uint8Array) {
        bodyBuf = Buffer.isBuffer(meta.buffer) ? meta.buffer : Buffer.from(meta.buffer);
      } else {
        const diskPath = meta.absolutePath || meta.filePath;
        if (typeof diskPath !== "string" || diskPath.length === 0) {
          res.writeHead(404, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: "ATTACHMENT_NOT_FOUND" }));
          return { served: false, status: 404, error: "ATTACHMENT_NOT_FOUND" };
        }
        const st = await fs.lstat(diskPath);
        if (st.isSymbolicLink() || !st.isFile()) {
          res.writeHead(403, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: "SYMLINK_ATTACHMENT_FORBIDDEN" }));
          return { served: false, status: 403, error: "SYMLINK_ATTACHMENT_FORBIDDEN" };
        }
        bodyBuf = await fs.readFile(diskPath);
      }
    } catch (err) {
      const status = err?.code === "ENOENT" ? 404 : 500;
      const code = status === 404 ? "ATTACHMENT_NOT_FOUND" : "ATTACHMENT_READ_FAILED";
      res.writeHead(status, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: code }));
      return { served: false, status, error: code };
    }

    const detected = detectMagicType(bodyBuf);
    let contentType = meta.mimeType || detected.mime || "application/octet-stream";
    if (detected.activeContent || ACTIVE_MIME_RE.test(String(contentType))) {
      contentType = "application/octet-stream";
    }

    const downloadName = meta.safeOriginalName || meta.fileName || meta.storedName || `${attachmentId}.bin`;
    const headers = {
      ...baseHeaders,
      "Content-Type": contentType,
      "Content-Disposition": buildSafeContentDisposition(downloadName),
      "Content-Length": String(bodyBuf.length),
    };

    res.writeHead(200, headers);
    if (method === "HEAD") {
      res.end();
    } else {
      res.end(bodyBuf);
    }

    return { served: true, status: 200, sizeBytes: bodyBuf.length, contentType };
  }

  sanitizeHandshakePayload(payload) {
    return sanitizeHandshakePayload(payload, { workspaceId: this.workspaceId });
  }

  sanitizeSessionEvent(evt, allowedSessionIds) {
    return sanitizeSessionEvent(evt, allowedSessionIds);
  }
}
