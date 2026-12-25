import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  WINDOWS_RESERVED_RE,
  sanitizeFilename,
  detectMagicType,
  inspectImageDimensions,
  UploadQuarantine,
} from "../src/upload-quarantine.js";

function makePngBuffer(width, height, totalBytes = 64) {
  const buf = Buffer.alloc(Math.max(33, totalBytes), 0x00);
  // PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR chunk length = 13
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = 6; // RGBA
  return buf;
}

function makeJpegBuffer(width, height, marker = 0xc0) {
  // SOI + APP0 (minimal) + SOF0/SOF2 + EOI
  const buf = Buffer.alloc(32, 0x00);
  buf[0] = 0xff;
  buf[1] = 0xd8; // SOI
  buf[2] = 0xff;
  buf[3] = 0xe0; // APP0
  buf.writeUInt16BE(6, 4);
  buf.write("JFIF", 6, "ascii");
  buf[10] = 0xff;
  buf[11] = marker; // SOF0 (0xC0) or SOF2 (0xC2)
  buf.writeUInt16BE(11, 12);
  buf[14] = 8; // precision
  buf.writeUInt16BE(height, 15);
  buf.writeUInt16BE(width, 17);
  buf[19] = 3; // components
  buf[23] = 0xff;
  buf[24] = 0xd9; // EOI
  return buf;
}

function makeGifBuffer(width, height) {
  const buf = Buffer.alloc(16, 0x00);
  buf.write("GIF89a", 0, "ascii");
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  return buf;
}

function makeWebpVp8xBuffer(width, height) {
  const buf = Buffer.alloc(32, 0x00);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(24, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8X", 12, "ascii");
  buf.writeUInt32LE(10, 16);
  const wm1 = width - 1;
  const hm1 = height - 1;
  buf[24] = wm1 & 0xff;
  buf[25] = (wm1 >> 8) & 0xff;
  buf[26] = (wm1 >> 16) & 0xff;
  buf[27] = hm1 & 0xff;
  buf[28] = (hm1 >> 8) & 0xff;
  buf[29] = (hm1 >> 16) & 0xff;
  return buf;
}

function makeWebpVp8lBuffer(width, height) {
  const buf = Buffer.alloc(28, 0x00);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(20, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8L", 12, "ascii");
  buf.writeUInt32LE(8, 16);
  buf[20] = 0x2f;
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  buf.writeUInt32LE(bits >>> 0, 21);
  return buf;
}

test("WINDOWS_RESERVED_RE and sanitizeFilename reject traversal/control chars and neutralize Windows reserved names + trailing dots/spaces", () => {
  assert.equal(WINDOWS_RESERVED_RE.test("CON"), true);
  assert.equal(WINDOWS_RESERVED_RE.test("CON.txt"), true);
  assert.equal(WINDOWS_RESERVED_RE.test("nul.png"), true);
  assert.equal(WINDOWS_RESERVED_RE.test("COM9.log"), true);
  assert.equal(WINDOWS_RESERVED_RE.test("lpt1"), true);
  assert.equal(WINDOWS_RESERVED_RE.test("console.txt"), false);

  // Neutralization in standalone sanitizeFilename
  assert.equal(sanitizeFilename("CON.txt"), "_CON.txt");
  assert.equal(sanitizeFilename("NUL"), "_NUL");
  assert.equal(sanitizeFilename("aux.md"), "_aux.md");
  assert.equal(sanitizeFilename("report.txt. . "), "report.txt");

  // Strict rejection of traversal, separators, null bytes, control chars, drive prefixes
  for (const bad of ["../.git/config", "..\\evil.txt", "a/b.png", "a\\b.png", "foo\0.png", "a\nb.txt", "C:evil.txt", "..."]) {
    assert.throws(() => sanitizeFilename(bad), `Expected sanitizeFilename(${JSON.stringify(bad)}) to throw`);
  }
});

test("detectMagicType identifies PNG/JPEG/GIF/WebP/PDF/ZIP/UTF-8 text and flags active SVG/HTML", () => {
  assert.equal(detectMagicType(makePngBuffer(32, 32)).kind, "png");
  assert.equal(detectMagicType(makeJpegBuffer(64, 48)).kind, "jpeg");
  assert.equal(detectMagicType(makeGifBuffer(16, 16)).kind, "gif");
  assert.equal(detectMagicType(makeWebpVp8xBuffer(120, 80)).kind, "webp");
  assert.equal(detectMagicType(Buffer.from("%PDF-1.7\n1 0 obj\n")).kind, "pdf");
  assert.equal(detectMagicType(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])).kind, "zip");
  assert.equal(detectMagicType(Buffer.from("hello world 中文", "utf8")).kind, "text");

  const svg = detectMagicType(Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
  assert.equal(svg.kind, "svg");
  assert.equal(svg.activeContent, true);

  const html = detectMagicType(Buffer.from("<!DOCTYPE html><html><body><script>alert(1)</script></body></html>"));
  assert.equal(html.kind, "html");
  assert.equal(html.activeContent, true);

  // Invalid UTF-8 bytes -> unknown
  assert.equal(detectMagicType(Buffer.from([0xff, 0xfe, 0x80, 0x90])).kind, "unknown");
  // NUL embedded -> unknown
  assert.equal(detectMagicType(Buffer.from("abc\0def")).kind, "unknown");
});

test("inspectImageDimensions parses PNG/JPEG/GIF/WebP headers and catches REAL 50 KB PNG pixel bomb with zero decoding", () => {
  assert.deepEqual(inspectImageDimensions(makePngBuffer(1920, 1080), "png"), {
    width: 1920,
    height: 1080,
    pixels: 1920 * 1080,
  });
  assert.deepEqual(inspectImageDimensions(makeJpegBuffer(800, 600, 0xc0), "jpeg"), {
    width: 800,
    height: 600,
    pixels: 480_000,
  });
  assert.deepEqual(inspectImageDimensions(makeJpegBuffer(1024, 768, 0xc2), "jpeg"), {
    width: 1024,
    height: 768,
    pixels: 786_432,
  });
  assert.deepEqual(inspectImageDimensions(makeGifBuffer(320, 240), "gif"), {
    width: 320,
    height: 240,
    pixels: 76_800,
  });
  assert.deepEqual(inspectImageDimensions(makeWebpVp8xBuffer(640, 480), "webp"), {
    width: 640,
    height: 480,
    pixels: 307_200,
  });
  assert.deepEqual(inspectImageDimensions(makeWebpVp8lBuffer(512, 256), "webp"), {
    width: 512,
    height: 256,
    pixels: 131_072,
  });

  // REAL 50 KB PNG claiming 100,000 x 100,000 pixels (40 GB RGBA flood!)
  const bomb50kb = makePngBuffer(100_000, 100_000, 50 * 1024);
  assert.equal(bomb50kb.length, 50 * 1024);
  assert.throws(
    () => inspectImageDimensions(bomb50kb, "png"),
    (err) => err.code === "IMAGE_PIXEL_BOMB" && err.width === 100_000 && err.height === 100_000
  );

  // Dimensions <= 8192 each, but total pixels 6000 * 6000 = 36M > 25M limit!
  assert.throws(
    () => inspectImageDimensions(makePngBuffer(6000, 6000), "png"),
    (err) => err.code === "IMAGE_PIXEL_BOMB"
  );

  // Oversized JPEG SOF0
  assert.throws(
    () => inspectImageDimensions(makeJpegBuffer(9000, 100), "jpeg"),
    (err) => err.code === "IMAGE_PIXEL_BOMB"
  );
});

test("UploadQuarantine persists valid uploads on Host (G6=C), blocks all malicious vectors, and blocks REAL symlink escape", async () => {
  const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshls-ws-"));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshls-outside-"));
  try {
    const q = new UploadQuarantine({ workspaceDir, maxFileBytes: 256 * 1024 });

    // 1. Legitimate PNG, PDF, and UTF-8 Markdown persist atomically in .dsh-live-inbox/<sid>/
    const pngBuf = makePngBuffer(640, 480, 128);
    const pngRec = await q.saveBuffer({
      sessionId: "sess-001",
      originalName: "screenshot.png",
      declaredMime: "image/png",
      buffer: pngBuf,
    });
    assert.equal(pngRec.persistedOnHost, true);
    assert.equal(pngRec.detectedKind, "png");
    assert.deepEqual(pngRec.dimensions, { width: 640, height: 480, pixels: 307_200 });
    assert.ok(pngRec.relativePath.startsWith(".dsh-live-inbox/sess-001/"));
    assert.equal(fs.existsSync(pngRec.absolutePath), true);
    assert.deepEqual(fs.readFileSync(pngRec.absolutePath), pngBuf);

    // Zero leftover .part files
    const sessionFiles = fs.readdirSync(path.dirname(pngRec.absolutePath));
    assert.equal(sessionFiles.some((f) => f.endsWith(".part")), false);

    // Safe download headers
    const headers = q.getSafeDownloadHeaders(pngRec);
    assert.equal(headers["Content-Type"], "image/png");
    assert.match(headers["Content-Disposition"], /^attachment;/);
    assert.equal(headers["X-Content-Type-Options"], "nosniff");
    assert.equal(headers["Cache-Control"], "private, no-store");

    // Legitimate PDF & text
    const pdfRec = await q.saveBuffer({
      sessionId: "sess-001",
      originalName: "spec.pdf",
      declaredMime: "application/pdf",
      buffer: Buffer.from("%PDF-1.7\n%%EOF\n"),
    });
    assert.equal(pdfRec.detectedKind, "pdf");

    const mdRec = await q.saveBuffer({
      sessionId: "sess-001",
      originalName: "notes.md",
      declaredMime: "text/markdown",
      buffer: Buffer.from("# Notes\nAll good.\n", "utf8"),
    });
    assert.equal(mdRec.detectedKind, "text");

    // 2. Reject path traversal
    await assert.rejects(
      () =>
        q.saveBuffer({
          sessionId: "sess-001",
          originalName: "../../.git/hooks/pre-commit",
          buffer: Buffer.from("echo evil"),
        }),
      (e) => e.code === "PATH_TRAVERSAL_FORBIDDEN"
    );

    // 3. Reject Windows reserved name CON.txt
    await assert.rejects(
      () =>
        q.saveBuffer({
          sessionId: "sess-001",
          originalName: "CON.txt",
          buffer: Buffer.from("reserved"),
        }),
      (e) => e.code === "WINDOWS_RESERVED_NAME"
    );

    // 4. Reject magic-byte spoofing (shell script renamed .png)
    await assert.rejects(
      () =>
        q.saveBuffer({
          sessionId: "sess-001",
          originalName: "fake.png",
          declaredMime: "image/png",
          buffer: Buffer.from("#!/bin/sh\nrm -rf /\n", "utf8"),
        }),
      (e) => e.code === "MAGIC_TYPE_MISMATCH"
    );

    // 5. Reject SVG/HTML active script content
    await assert.rejects(
      () =>
        q.saveBuffer({
          sessionId: "sess-001",
          originalName: "diagram.svg",
          declaredMime: "image/svg+xml",
          buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
        }),
      (e) => e.code === "ACTIVE_CONTENT_FORBIDDEN"
    );
    await assert.rejects(
      () =>
        q.saveBuffer({
          sessionId: "sess-001",
          originalName: "disguised.txt",
          buffer: Buffer.from("<svg onload='alert(1)'></svg>"),
        }),
      (e) => e.code === "ACTIVE_CONTENT_FORBIDDEN"
    );

    // 6. Reject REAL 50 KB PNG pixel bomb
    await assert.rejects(
      () =>
        q.saveBuffer({
          sessionId: "sess-001",
          originalName: "bomb.png",
          declaredMime: "image/png",
          buffer: makePngBuffer(100_000, 100_000, 50 * 1024),
        }),
      (e) => e.code === "IMAGE_PIXEL_BOMB"
    );

    // 7. Reject oversized file (> maxFileBytes)
    await assert.rejects(
      () =>
        q.saveBuffer({
          sessionId: "sess-001",
          originalName: "huge.txt",
          buffer: Buffer.alloc(256 * 1024 + 1, 0x41),
        }),
      (e) => e.code === "FILE_TOO_LARGE"
    );

    // 8. REAL OS symlink / directory junction escape test!
    const inboxRoot = path.join(workspaceDir, ".dsh-live-inbox");
    const symlinkSessionPath = path.join(inboxRoot, "sess-symlink");
    try {
      await fsp.symlink(outsideDir, symlinkSessionPath, process.platform === "win32" ? "junction" : "dir");
    } catch {
      await fsp.symlink(outsideDir, symlinkSessionPath, "junction");
    }

    await assert.rejects(
      () =>
        q.saveBuffer({
          sessionId: "sess-symlink",
          originalName: "escape.txt",
          buffer: Buffer.from("should-never-escape"),
        }),
      (e) => e.code === "SYMLINK_ESCAPE_FORBIDDEN"
    );
    // Confirm ZERO files leaked into outsideDir!
    assert.deepEqual(fs.readdirSync(outsideDir), []);

    // Confirm ZERO files written outside .dsh-live-inbox in workspaceDir
    assert.deepEqual(fs.readdirSync(workspaceDir), [".dsh-live-inbox"]);
  } finally {
    fs.rmSync(workspaceDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});
