import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  WorkspaceAttachmentProxy,
  sanitizeHandshakePayload,
  sanitizeSessionEvent,
} from "../src/attachment-proxy.js";

function makeValidPng() {
  const buf = Buffer.alloc(33, 0);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(16, 16);
  buf.writeUInt32BE(16, 20);
  return buf;
}

test("WorkspaceAttachmentProxy.resolveForGuest enforces strict workspace isolation (403 CROSS_WORKSPACE_FORBIDDEN)", async () => {
  const store = new Map([
    ["att-allowed-1", { workspaceId: "ws-shared", sessionId: "s-1", buffer: makeValidPng(), mimeType: "image/png" }],
    ["att-foreign-1", { workspaceId: "ws-secret", sessionId: "s-99", buffer: Buffer.from("secret"), mimeType: "text/plain" }],
  ]);

  const proxy = new WorkspaceAttachmentProxy({
    workspaceId: "ws-shared",
    getAllowedAttachmentMeta(wsId, attId) {
      const rec = store.get(attId);
      if (!rec || rec.workspaceId !== wsId) return null;
      return rec;
    },
  });

  // Allowed attachment in current workspace
  const ok = proxy.resolveForGuest({ attachmentId: "att-allowed-1" });
  assert.equal(ok.allowed, true);
  assert.equal(ok.status, 200);

  // Foreign workspace attachment rejected with 403 CROSS_WORKSPACE_FORBIDDEN
  const foreign = proxy.resolveForGuest({ attachmentId: "att-foreign-1" });
  assert.deepEqual(foreign, { allowed: false, status: 403, error: "CROSS_WORKSPACE_FORBIDDEN" });

  // Path traversal attachment ID rejected with 403
  assert.deepEqual(proxy.resolveForGuest({ attachmentId: "../att-allowed-1" }), {
    allowed: false,
    status: 403,
    error: "CROSS_WORKSPACE_FORBIDDEN",
  });

  // Defense-in-depth even if buggy callback returns a foreign workspace record!
  const buggyProxy = new WorkspaceAttachmentProxy({
    workspaceId: "ws-shared",
    async getAllowedAttachmentMeta(_wsId, attId) {
      return store.get(attId);
    },
  });
  const defense = await buggyProxy.resolveForGuest({ attachmentId: "att-foreign-1" });
  assert.deepEqual(defense, { allowed: false, status: 403, error: "CROSS_WORKSPACE_FORBIDDEN" });
});

test("WorkspaceAttachmentProxy.serveHttp serves allowed bytes with private no-store + nosniff and blocks foreign/inline SVG/HTML", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshls-proxy-"));
  const pngPath = path.join(tmpDir, "pic.png");
  const pngBytes = makeValidPng();
  fs.writeFileSync(pngPath, pngBytes);

  const records = new Map([
    [
      "att-png",
      {
        workspaceId: "ws-shared",
        sessionId: "s-1",
        absolutePath: pngPath,
        safeOriginalName: "pic.png",
        mimeType: "image/png",
      },
    ],
    [
      "att-svg",
      {
        workspaceId: "ws-shared",
        sessionId: "s-1",
        buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
        safeOriginalName: "xss.svg",
        mimeType: "image/svg+xml",
      },
    ],
  ]);

  const proxy = new WorkspaceAttachmentProxy({
    workspaceId: "ws-shared",
    getAllowedAttachmentMeta(wsId, attId) {
      const rec = records.get(attId);
      return rec && rec.workspaceId === wsId ? rec : null;
    },
  });

  const server = http.createServer((req, res) => {
    const id = decodeURIComponent(req.url.replace(/^\/api\/attachments\//, ""));
    proxy.serveHttp(req, res, id);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Valid PNG attachment
    const rOk = await fetch(`${baseUrl}/api/attachments/att-png`);
    assert.equal(rOk.status, 200);
    assert.equal(rOk.headers.get("cache-control"), "private, no-store");
    assert.equal(rOk.headers.get("x-content-type-options"), "nosniff");
    assert.match(rOk.headers.get("content-disposition"), /^attachment;/);
    assert.equal(rOk.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await rOk.arrayBuffer()), pngBytes);

    // 2. Foreign/unknown attachment returns 403 CROSS_WORKSPACE_FORBIDDEN with no-store + nosniff
    const rForbidden = await fetch(`${baseUrl}/api/attachments/att-other-workspace`);
    assert.equal(rForbidden.status, 403);
    assert.equal(rForbidden.headers.get("cache-control"), "private, no-store");
    assert.equal(rForbidden.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(await rForbidden.json(), { error: "CROSS_WORKSPACE_FORBIDDEN" });

    // 3. Active SVG is NEVER served inline or as image/svg+xml
    const rSvg = await fetch(`${baseUrl}/api/attachments/att-svg`);
    assert.equal(rSvg.status, 200);
    assert.equal(rSvg.headers.get("content-type"), "application/octet-stream");
    assert.match(rSvg.headers.get("content-disposition"), /^attachment;/);
    assert.equal(rSvg.headers.get("x-content-type-options"), "nosniff");
    assert.equal(rSvg.headers.get("cache-control"), "private, no-store");
    assert.match(rSvg.headers.get("content-security-policy"), /sandbox/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test("sanitizeHandshakePayload and sanitizeSessionEvent strip host.home, hostHome, env, foreign workspaces, and foreign parentSessionId", () => {
  const proxy = new WorkspaceAttachmentProxy({
    workspaceId: "ws-shared",
    getAllowedAttachmentMeta: () => null,
  });

  const rawHandshake = {
    type: "ready",
    protocolVersion: 1,
    workspaceId: "ws-shared",
    workspaceName: "DSH_Plugin",
    hostHome: "C:\\Users\\secret-user",
    env: { OPENAI_API_KEY: "sk-secret" },
    foreignWorkspaces: ["C:\\Private\\Taxes"],
    workspacePaths: {
      "ws-shared": "DSH_Plugin",
      "ws-other": "C:\\Secret\\OtherRepo",
    },
    workspaces: [
      { id: "ws-shared", name: "DSH_Plugin" },
      { id: "ws-other", name: "SecretRepo" },
    ],
    host: {
      name: "Host-PC",
      home: "C:\\Users\\secret-user",
      env: { SECRET: "123" },
      platform: "win32",
    },
  };

  const cleanHandshake = proxy.sanitizeHandshakePayload(rawHandshake);
  // Original untouched
  assert.equal(rawHandshake.host.home, "C:\\Users\\secret-user");
  // Sensitive fields stripped
  assert.equal(cleanHandshake.hostHome, undefined);
  assert.equal(cleanHandshake.env, undefined);
  assert.equal(cleanHandshake.foreignWorkspaces, undefined);
  assert.equal(cleanHandshake.host.home, undefined);
  assert.equal(cleanHandshake.host.env, undefined);
  assert.equal(cleanHandshake.host.name, "Host-PC");
  assert.deepEqual(cleanHandshake.workspacePaths, { "ws-shared": "DSH_Plugin" });
  assert.deepEqual(cleanHandshake.workspaces, [{ id: "ws-shared", name: "DSH_Plugin" }]);

  // Standalone function export works too
  const clean2 = sanitizeHandshakePayload({ host: { home: "/root", id: "h1" }, env: { A: "1" } });
  assert.deepEqual(clean2, { host: { id: "h1" } });

  // sanitizeSessionEvent: strips host.home and foreign parentSessionId, keeps in-workspace parentSessionId
  const allowedSessions = new Set(["s-1", "s-2"]);
  const foreignParentEvt = proxy.sanitizeSessionEvent(
    {
      seq: 3,
      type: "session/added",
      sessionId: "s-2",
      parentSessionId: "s-foreign-999",
      host: { home: "/Users/alice", version: "1.0" },
      payload: {
        parentSessionId: "s-foreign-888",
        text: "hello",
      },
    },
    allowedSessions
  );
  assert.equal(foreignParentEvt.parentSessionId, undefined);
  assert.equal(foreignParentEvt.payload.parentSessionId, undefined);
  assert.equal(foreignParentEvt.host.home, undefined);
  assert.equal(foreignParentEvt.host.version, "1.0");
  assert.equal(foreignParentEvt.payload.text, "hello");

  const allowedParentEvt = sanitizeSessionEvent(
    {
      seq: 4,
      type: "session/added",
      sessionId: "s-2",
      parentSessionId: "s-1",
      host: { home: "/Users/alice" },
    },
    allowedSessions
  );
  assert.equal(allowedParentEvt.parentSessionId, "s-1");
  assert.equal(allowedParentEvt.host.home, undefined);
});

test("B02 (OPUS-02): sanitizeSessionEvent recursively strips absolutePath and filePath from attachments and nested metadata", () => {
  const proxy = new WorkspaceAttachmentProxy({
    workspaceId: "ws-shared",
    getAllowedAttachmentMeta: () => null,
  });

  const rawEvt = {
    seq: 9,
    type: "user/message",
    sessionId: "s-1",
    absolutePath: "C:\\Users\\victim\\.ssh\\id_rsa",
    attachments: [
      {
        id: "att-1",
        safeOriginalName: "shot.png",
        mimeType: "image/png",
        sizeBytes: 1234,
        absolutePath: "C:\\Users\\victim\\workspace\\.dsh-live-inbox\\s-1\\uuid.png",
        filePath: "C:\\Users\\victim\\workspace\\.dsh-live-inbox\\s-1\\uuid.png",
      },
    ],
    payload: {
      text: "check attachment",
      attachments: [
        {
          id: "att-2",
          name: "doc.pdf",
          filePath: "/home/victim/secret.pdf",
          nested: { absolutePath: "/etc/passwd" },
        },
      ],
    },
  };

  const clean = proxy.sanitizeSessionEvent(rawEvt, new Set(["s-1"]));
  // Original untouched
  assert.equal(rawEvt.attachments[0].absolutePath, "C:\\Users\\victim\\workspace\\.dsh-live-inbox\\s-1\\uuid.png");
  // All absolutePath and filePath fields stripped at every level
  assert.equal(clean.absolutePath, undefined);
  assert.equal(clean.attachments[0].absolutePath, undefined);
  assert.equal(clean.attachments[0].filePath, undefined);
  assert.equal(clean.attachments[0].id, "att-1");
  assert.equal(clean.attachments[0].safeOriginalName, "shot.png");
  assert.equal(clean.payload.attachments[0].filePath, undefined);
  assert.equal(clean.payload.attachments[0].nested.absolutePath, undefined);
  assert.equal(clean.payload.attachments[0].id, "att-2");
});
