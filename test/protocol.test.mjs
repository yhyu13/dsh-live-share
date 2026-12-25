import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  PROTOCOL_VERSION,
  WS_OPCODE,
  EMPTY_SESSION_CURSOR,
  computeAcceptKey,
  encodeWsFrame,
  WsFrameParser,
  LiveWebSocketConnection,
  IdempotencyLedger,
  CursorTracker,
  buildWsUpgradeResponse,
} from "../src/protocol.js";

function createTcpSocketPair() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    let serverSocket = null;
    server.once("error", reject);
    server.once("connection", (sock) => {
      serverSocket = sock;
      if (clientSocket && clientConnected) {
        server.close();
        resolve({ serverSocket, clientSocket });
      }
    });
    let clientConnected = false;
    let clientSocket = null;
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      clientSocket = net.connect({ host: "127.0.0.1", port }, () => {
        clientConnected = true;
        if (serverSocket) {
          server.close();
          resolve({ serverSocket, clientSocket });
        }
      });
      clientSocket.once("error", reject);
    });
  });
}

class ControllableBackpressureSocket extends EventEmitter {
  constructor() {
    super();
    this.writableLength = 0;
    this.writable = true;
    this.destroyed = false;
    this.written = [];
    this.pauseWrites = false;
  }

  write(chunk) {
    if (this.destroyed) throw new Error("write after destroy");
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.written.push(buf);
    if (this.pauseWrites) {
      this.writableLength += buf.length;
      return false;
    }
    return true;
  }

  flush() {
    this.writableLength = 0;
    this.pauseWrites = false;
    this.emit("drain");
  }

  end() {
    this.writable = false;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.writable = false;
    this.emit("close");
  }
}

test("PROTOCOL_VERSION and RFC 6455 computeAcceptKey test vector", () => {
  assert.equal(PROTOCOL_VERSION, 1);
  // RFC 6455 Section 1.3 official test vector
  assert.equal(computeAcceptKey("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
  assert.throws(() => computeAcceptKey(""), TypeError);

  const upgradeResp = buildWsUpgradeResponse("dGhlIHNhbXBsZSBub25jZQ==", {
    "Sec-WebSocket-Extensions": "permessage-deflate",
    "X-Custom": "ok",
  });
  assert.match(upgradeResp, /Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/);
  assert.doesNotMatch(upgradeResp.toLowerCase(), /permessage-deflate/);
  assert.match(upgradeResp, /X-Custom: ok/);
});

test("encodeWsFrame + WsFrameParser support 7-bit, 16-bit, 64-bit lengths, masking, fragmentation, and interleaved control frames", () => {
  const parser = new WsFrameParser({ maxFrameBytes: 256 * 1024 });

  // 7-bit masked text frame
  const smallText = Buffer.from("hello live-share", "utf8");
  const f7 = encodeWsFrame(WS_OPCODE.TEXT, smallText, { mask: true });
  assert.equal((f7[1] & 0x80) !== 0, true);
  assert.equal(f7[1] & 0x7f, smallText.length);

  // 16-bit unmasked binary frame (1024 bytes)
  const medBuf = Buffer.alloc(1024, 0xab);
  const f16 = encodeWsFrame(WS_OPCODE.BINARY, medBuf, { mask: false });
  assert.equal(f16[1] & 0x7f, 126);

  // 64-bit masked binary frame (70,000 bytes > 65535)
  const bigBuf = Buffer.alloc(70_000, 0x5c);
  const f64 = encodeWsFrame(WS_OPCODE.BINARY, bigBuf, { mask: true });
  assert.equal(f64[1] & 0x7f, 127);

  // Fragmented text message with interleaved PING control frame
  const frag1 = encodeWsFrame(WS_OPCODE.TEXT, Buffer.from("part-1-"), { fin: false, mask: true });
  const ping = encodeWsFrame(WS_OPCODE.PING, Buffer.from("hb"), { fin: true, mask: true });
  const frag2 = encodeWsFrame(WS_OPCODE.CONTINUATION, Buffer.from("part-2-"), { fin: false, mask: true });
  const frag3 = encodeWsFrame(WS_OPCODE.CONTINUATION, Buffer.from("part-3"), { fin: true, mask: true });

  const combined = Buffer.concat([f7, f16, f64, frag1, ping, frag2, frag3]);
  const frames = [];

  // Feed in awkward small chunks (17 bytes each) to test incremental reassembly
  for (let i = 0; i < combined.length; i += 17) {
    const out = parser.push(combined.subarray(i, i + 17));
    frames.push(...out);
  }

  assert.equal(frames.length, 5);
  assert.equal(frames[0].opcode, WS_OPCODE.TEXT);
  assert.equal(frames[0].payload.toString("utf8"), "hello live-share");
  assert.equal(frames[1].opcode, WS_OPCODE.BINARY);
  assert.deepEqual(frames[1].payload, medBuf);
  assert.equal(frames[2].opcode, WS_OPCODE.BINARY);
  assert.deepEqual(frames[2].payload, bigBuf);
  // Interleaved PING arrives BEFORE the fragmented text completes
  assert.equal(frames[3].opcode, WS_OPCODE.PING);
  assert.equal(frames[3].payload.toString("utf8"), "hb");
  assert.equal(frames[4].opcode, WS_OPCODE.TEXT);
  assert.equal(frames[4].payload.toString("utf8"), "part-1-part-2-part-3");
});

test("WsFrameParser rejects RSV1 (permessage-deflate) and oversized frames before buffering full payload", () => {
  // Non-zero RSV1 bit
  const rsvParser = new WsFrameParser({ maxFrameBytes: 4096 });
  const badRsv = encodeWsFrame(WS_OPCODE.TEXT, Buffer.from("hi"));
  badRsv[0] |= 0x40; // RSV1 = 1
  assert.throws(() => rsvParser.push(badRsv), (err) => err.code === "WS_PROTOCOL_ERROR");

  // Header declares 10 MB frame when maxFrameBytes is 1024 — rejected immediately on 10-byte header alone!
  const sizeParser = new WsFrameParser({ maxFrameBytes: 1024 });
  const oversizedHeaderOnly = Buffer.alloc(10);
  oversizedHeaderOnly[0] = 0x82; // FIN + BINARY
  oversizedHeaderOnly[1] = 127; // 64-bit length
  oversizedHeaderOnly.writeBigUInt64BE(10n * 1024n * 1024n, 2);
  assert.throws(() => sizeParser.push(oversizedHeaderOnly), (err) => err.code === "WS_FRAME_TOO_LARGE");
});

test("LiveWebSocketConnection over real TCP sockets: JSON, ackSeq, Ping/Pong, and missed-pong heartbeat eviction", async () => {
  const { serverSocket, clientSocket } = await createTcpSocketPair();
  const serverConn = new LiveWebSocketConnection(serverSocket, {
    isClient: false,
    heartbeatMs: 0,
  });
  const clientConn = new LiveWebSocketConnection(clientSocket, {
    isClient: true,
    heartbeatMs: 0,
  });

  assert.equal(serverConn.getStats().permessageDeflate, false);
  assert.equal(clientConn.getStats().permessageDeflate, false);

  const receivedOnClient = new Promise((resolve) => clientConn.once("message", resolve));
  const ackOnServer = new Promise((resolve) => serverConn.once("ack", resolve));
  const pongOnServer = new Promise((resolve) => serverConn.once("pong", resolve));

  serverConn.sendJson({ type: "session/event", seq: 7, text: "hello" });
  const msg = await receivedOnClient;
  assert.deepEqual(msg, { type: "session/event", seq: 7, text: "hello" });

  clientConn.sendAck(7);
  const ackEvt = await ackOnServer;
  assert.equal(ackEvt.ackSeq, 7);
  assert.equal(serverConn.getStats().ackSeq, 7);

  serverConn.sendPing(Buffer.from("ping-1"));
  const pongBuf = await pongOnServer;
  assert.equal(pongBuf.toString("utf8"), "ping-1");

  serverConn.destroy();
  clientConn.destroy();

  // Heartbeat missed-pong eviction test (silent peer)
  const silentSock = new ControllableBackpressureSocket();
  const hbConn = new LiveWebSocketConnection(silentSock, {
    isClient: false,
    heartbeatMs: 25,
    maxMissedPongs: 2,
  });
  const evictedInfo = await new Promise((resolve) => hbConn.once("evicted", resolve));
  assert.equal(evictedInfo.reason, "HEARTBEAT_TIMEOUT");
  assert.equal(silentSock.destroyed, true);
  assert.equal(hbConn.getStats().evicted, true);
});

test("LiveWebSocketConnection independent per-connection backpressure: 256 KiB soft drop + 1 MiB hard eviction + timeout eviction", async () => {
  const slowSock = new ControllableBackpressureSocket();
  const fastSock = new ControllableBackpressureSocket();

  const slowConn = new LiveWebSocketConnection(slowSock, {
    isClient: false,
    heartbeatMs: 0,
    softLimitBytes: 256 * 1024,
    hardLimitBytes: 1024 * 1024,
    backpressureTimeoutMs: 5000,
  });
  const fastConn = new LiveWebSocketConnection(fastSock, {
    isClient: false,
    heartbeatMs: 0,
    softLimitBytes: 256 * 1024,
    hardLimitBytes: 1024 * 1024,
    backpressureTimeoutMs: 5000,
  });

  // Stall ONLY the slow socket
  slowSock.pauseWrites = true;

  // Fill slow socket past 256 KiB soft limit with durable events (300 KiB total)
  const durablePayload = "D".repeat(100 * 1024);
  for (let i = 1; i <= 3; i += 1) {
    const rSlow = slowConn.sendJson({ type: "session/event", seq: i, data: durablePayload });
    const rFast = fastConn.sendJson({ type: "session/event", seq: i, data: durablePayload });
    assert.equal(rSlow.sent, true);
    assert.equal(rFast.sent, true);
  }
  assert.ok(slowConn.getBufferedBytes() >= 256 * 1024);
  assert.equal(slowConn.evicted, false);

  // Now send ephemeral live-chunk frames: slowConn MUST drop them, fastConn MUST send them!
  const chunkPayload = "C".repeat(16 * 1024);
  for (let i = 0; i < 5; i += 1) {
    const resSlow1 = slowConn.sendJson({ type: "live-chunk", idx: i, delta: chunkPayload });
    const resSlow2 = slowConn.sendJson({ type: "assistant/live-chunk", idx: i, delta: chunkPayload });
    const resFast = fastConn.sendJson({ type: "live-chunk", idx: i, delta: chunkPayload });
    assert.equal(resSlow1.dropped, true);
    assert.equal(resSlow1.sent, false);
    assert.equal(resSlow2.dropped, true);
    assert.equal(resFast.sent, true);
    assert.equal(resFast.dropped, false);
  }
  assert.equal(slowConn.getStats().droppedEphemeralFrames, 10);
  assert.equal(fastConn.getStats().droppedEphemeralFrames, 0);

  // Durable event still accepted while between 256 KiB and 1 MiB
  const durableMid = slowConn.sendJson({ type: "session/event", seq: 4, data: "important-durable" });
  assert.equal(durableMid.sent, true);
  assert.equal(durableMid.dropped, false);

  // Push slow socket past 1 MiB hard limit -> MUST emit "evicted" and destroy socket!
  const evictedEvents = [];
  slowConn.on("evicted", (info) => evictedEvents.push(info));

  const bigDurable = "X".repeat(800 * 1024);
  const hardRes = slowConn.sendJson({ type: "session/event", seq: 5, data: bigDurable });
  assert.equal(hardRes.evicted, true);
  assert.equal(hardRes.reason, "BACKPRESSURE_HARD_LIMIT");
  assert.equal(evictedEvents.length, 1);
  assert.equal(evictedEvents[0].reason, "BACKPRESSURE_HARD_LIMIT");
  assert.equal(slowSock.destroyed, true);

  // Fast connection remains completely unaffected!
  assert.equal(fastSock.destroyed, false);
  assert.equal(fastConn.evicted, false);
  assert.equal(fastConn.sendJson({ type: "session/event", seq: 5, data: "still-healthy" }).sent, true);
  fastConn.destroy();

  // Stalled backpressure timeout eviction test (stalled below 1 MiB for > backpressureTimeoutMs)
  const stalledSock = new ControllableBackpressureSocket();
  stalledSock.pauseWrites = true;
  const stalledConn = new LiveWebSocketConnection(stalledSock, {
    isClient: false,
    heartbeatMs: 0,
    softLimitBytes: 1024,
    hardLimitBytes: 1024 * 1024,
    backpressureTimeoutMs: 60,
  });
  const timeoutEvict = new Promise((resolve) => stalledConn.once("evicted", resolve));
  stalledConn.sendJson({ type: "session/event", seq: 1, data: "S".repeat(2048) });
  const info = await timeoutEvict;
  assert.equal(info.reason, "BACKPRESSURE_TIMEOUT");
  assert.equal(stalledSock.destroyed, true);
});

test("IdempotencyLedger persists across dequeue and blocks duplicate races via confirmAfterPrep", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshls-idem-"));
  const persistPath = path.join(tmpDir, "idempotency.json");
  try {
    const ledger = new IdempotencyLedger({ persistPath });

    // Initial entry
    const first = ledger.begin("msg-uuid-1", { sessionId: "s1", origin: "guest" });
    assert.equal(first.duplicate, false);
    assert.equal(first.record.status, "preparing");
    assert.equal(ledger.has("msg-uuid-1"), true);

    // Concurrent retry during async upload prep
    const retryDuringPrep = ledger.begin("msg-uuid-1", { sessionId: "s1" });
    assert.equal(retryDuringPrep.duplicate, true);

    // Simulate async upload prep completing, then mandatory second check
    await new Promise((r) => setTimeout(r, 10));
    const check1 = ledger.confirmAfterPrep("msg-uuid-1");
    assert.equal(check1.duplicate, false);
    assert.equal(check1.allowed, true);

    // Second concurrent confirmAfterPrep MUST fail-closed
    const check2 = ledger.confirmAfterPrep("msg-uuid-1");
    assert.equal(check2.duplicate, true);
    assert.equal(check2.allowed, false);

    // Unknown ID confirmAfterPrep MUST fail-closed
    const checkMissing = ledger.confirmAfterPrep("never-seen");
    assert.equal(checkMissing.allowed, false);
    assert.equal(checkMissing.missing, true);

    // Mark completed (simulating execution + queue dequeue)
    const doneRec = ledger.complete("msg-uuid-1", { seq: 11, accepted: true });
    assert.equal(doneRec.status, "completed");
    assert.deepEqual(doneRec.result, { seq: 11, accepted: true });

    // Reload fresh ledger instance from disk (survives dequeue and restart)
    const reloaded = new IdempotencyLedger({ persistPath });
    assert.equal(reloaded.has("msg-uuid-1"), true);
    const lateRetry = reloaded.begin("msg-uuid-1", { sessionId: "s1" });
    assert.equal(lateRetry.duplicate, true);
    assert.deepEqual(lateRetry.record.result, { seq: 11, accepted: true });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CursorTracker strictly separates SessionSeq, SessionLogOffset, SessionSeqCursor (-1 empty) and reconciles follow+tail", () => {
  // Type boundaries
  assert.equal(EMPTY_SESSION_CURSOR, -1);
  assert.equal(CursorTracker.assertSessionSeq(1), 1);
  assert.throws(() => CursorTracker.assertSessionSeq(0), (e) => e.code === "INVALID_SESSION_SEQ");
  assert.throws(() => CursorTracker.assertSessionSeq(-1), (e) => e.code === "INVALID_SESSION_SEQ");

  assert.equal(CursorTracker.assertSessionLogOffset(0), 0);
  assert.equal(CursorTracker.assertSessionLogOffset(5), 5);
  assert.throws(() => CursorTracker.assertSessionLogOffset(-1), (e) => e.code === "INVALID_SESSION_LOG_OFFSET");

  assert.equal(CursorTracker.assertSessionSeqCursor(-1), -1);
  assert.equal(CursorTracker.assertSessionSeqCursor(1), 1);
  // Explicitly blocks the FC-08 bug: 0 is NOT a valid SessionSeqCursor!
  assert.throws(() => CursorTracker.assertSessionSeqCursor(0), (e) => e.code === "INVALID_SESSION_SEQ_CURSOR");

  // Empty session (0 events) -> cursor = -1, logOffset = 0, nextExpectedSeq = 1
  const tracker = new CursorTracker();
  assert.equal(tracker.cursor, -1);
  assert.equal(tracker.logOffset, 0);
  assert.equal(tracker.nextExpectedSeq, 1);

  // Reconcile 0-event empty session with 0 events
  assert.deepEqual(
    tracker.reconcileFollowAndTail({ lastDurableSeq: -1, tailEvents: [], bufferedFollowEvents: [] }),
    []
  );
  assert.equal(tracker.cursor, -1);

  // Reconcile 0 -> 1 event boundary with overlap between tail and buffered follow
  const firstBatch = tracker.reconcileFollowAndTail({
    lastDurableSeq: -1,
    tailEvents: [{ seq: 1, body: "first-tail" }],
    bufferedFollowEvents: [
      { seq: 1, body: "first-follow-dup" },
      { seq: 2, body: "second-follow" },
    ],
  });
  assert.deepEqual(
    firstBatch.map((e) => e.seq),
    [1, 2]
  );
  assert.equal(firstBatch[0].body, "first-tail");
  assert.equal(tracker.cursor, 2);
  assert.equal(tracker.logOffset, 2);
  assert.equal(tracker.nextExpectedSeq, 3);

  // Reconcile after disconnect with already-seen events + overlapping follow events
  const secondBatch = tracker.reconcileFollowAndTail({
    lastDurableSeq: 2,
    tailEvents: [
      { seq: 2, body: "already-seen" },
      { seq: 3, body: "gap-3" },
      { seq: 4, body: "gap-4" },
    ],
    bufferedFollowEvents: [
      { seq: 4, body: "dup-4" },
      { seq: 5, body: "live-5" },
    ],
  });
  assert.deepEqual(
    secondBatch.map((e) => e.seq),
    [3, 4, 5]
  );
  assert.equal(tracker.cursor, 5);

  // Gap detection: missing seq 6 -> throws CURSOR_GAP_DETECTED
  assert.throws(
    () =>
      CursorTracker.reconcileFollowAndTail({
        lastDurableSeq: 5,
        tailEvents: [],
        bufferedFollowEvents: [{ seq: 7, body: "skipped-6" }],
      }),
    (err) => err.code === "CURSOR_GAP_DETECTED" && err.expectedSeq === 6 && err.actualSeq === 7
  );

  // Empty session missing seq 1 -> throws CURSOR_GAP_DETECTED
  assert.throws(
    () =>
      CursorTracker.reconcileFollowAndTail({
        lastDurableSeq: -1,
        tailEvents: [],
        bufferedFollowEvents: [{ seq: 2, body: "missed-1" }],
      }),
    (err) => err.code === "CURSOR_GAP_DETECTED" && err.expectedSeq === 1 && err.actualSeq === 2
  );
});

test("B04 (SONNET-02 / SONNET-10): IdempotencyLedger abort() rollback, inProgress flag, active-entry eviction protection, and corrupt file guard", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshls-idem-b04-"));
  const persistPath = path.join(tmpDir, "idem-b04.json");
  try {
    // Corrupt JSON on disk must NOT crash constructor
    fs.writeFileSync(persistPath, "{corrupt json!!!", "utf8");
    const ledger = new IdempotencyLedger({ persistPath, maxEntries: 2 });
    assert.ok(ledger.loadError instanceof Error);
    assert.equal(ledger.size, 0);

    // begin -> duplicate while preparing returns inProgress: true
    const b1 = ledger.begin("k-prep");
    assert.equal(b1.duplicate, false);
    assert.equal(b1.inProgress, false);

    const dupWhilePrep = ledger.begin("k-prep");
    assert.equal(dupWhilePrep.duplicate, true);
    assert.equal(dupWhilePrep.inProgress, true);

    // abort() rolls back preparing entry so retry succeeds
    const ab1 = ledger.abort("k-prep");
    assert.equal(ab1.aborted, true);
    assert.equal(ab1.previousStatus, "preparing");
    assert.equal(ledger.has("k-prep"), false);

    const retryAfterAbort = ledger.begin("k-prep");
    assert.equal(retryAfterAbort.duplicate, false);
    assert.equal(ledger.confirmAfterPrep("k-prep").allowed, true);

    // Duplicate while confirmed also reports inProgress: true
    const dupWhileConfirmed = ledger.begin("k-prep");
    assert.equal(dupWhileConfirmed.duplicate, true);
    assert.equal(dupWhileConfirmed.inProgress, true);

    // abort() rolls back confirmed entry too (e.g. submitPrompt throws)
    const ab2 = ledger.abort("k-prep");
    assert.equal(ab2.aborted, true);
    assert.equal(ab2.previousStatus, "confirmed");

    // Completed entry cannot be aborted and reports inProgress: false on duplicate
    ledger.begin("k-done-1");
    ledger.complete("k-done-1", { seq: 1 });
    assert.equal(ledger.abort("k-done-1").aborted, false);
    const dupCompleted = ledger.begin("k-done-1");
    assert.equal(dupCompleted.duplicate, true);
    assert.equal(dupCompleted.inProgress, false);

    // Active 'preparing' entry is NEVER evicted when hitting maxEntries (only oldest completed is evicted)
    ledger.begin("k-inflight"); // size = 2 (k-done-1 completed, k-inflight preparing)
    ledger.begin("k-new"); // hits maxEntries=2 -> must evict k-done-1, NOT k-inflight!
    assert.equal(ledger.has("k-inflight"), true);
    assert.equal(ledger.has("k-new"), true);
    assert.equal(ledger.has("k-done-1"), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("B05 (SONNET-03/06/07): O(n) 1460B trickle perf, zero-backlog oversize non-eviction, requireMasked 1002, post-Close guard, no wire 1005, and close fallback destroy", async () => {
  // 1. O(n) chunked trickle performance (2 MiB frame fed in 1460-byte TCP segments)
  const payload2M = Buffer.alloc(2 * 1024 * 1024, 0x37);
  const frame2M = encodeWsFrame(WS_OPCODE.BINARY, payload2M, { mask: true });
  const trickleParser = new WsFrameParser({ maxFrameBytes: 4 * 1024 * 1024, requireMasked: true });
  const tStart = performance.now();
  const parsedFrames = [];
  for (let off = 0; off < frame2M.length; off += 1460) {
    parsedFrames.push(...trickleParser.push(frame2M.subarray(off, off + 1460)));
  }
  const trickleMs = performance.now() - tStart;
  assert.equal(parsedFrames.length, 1);
  assert.equal(parsedFrames[0].payload.length, payload2M.length);
  assert.equal(parsedFrames[0].payload[0], 0x37);
  assert.equal(parsedFrames[0].payload[payload2M.length - 1], 0x37);
  assert.ok(trickleMs < 1000, `Expected O(n) 2MiB trickle < 1000ms, took ${trickleMs.toFixed(1)}ms`);

  // 2. Healthy zero-backlog connection MUST NOT be evicted by a single > 1 MiB durable frame
  const healthySock = new ControllableBackpressureSocket();
  const healthyConn = new LiveWebSocketConnection(healthySock, {
    isClient: false,
    heartbeatMs: 0,
    softLimitBytes: 256 * 1024,
    hardLimitBytes: 1024 * 1024,
  });
  let healthyEvicted = false;
  healthyConn.on("evicted", () => {
    healthyEvicted = true;
  });
  const bigRes = healthyConn.sendJson({ type: "session/event", seq: 1, data: "B".repeat(1200 * 1024) });
  assert.equal(bigRes.sent, true);
  assert.equal(bigRes.evicted, false);
  assert.equal(healthyEvicted, false);
  assert.equal(healthySock.destroyed, false);
  healthyConn.destroy();

  // 3. requireMasked: true rejects unmasked client frame with wire close code 1002
  const { serverSocket, clientSocket } = await createTcpSocketPair();
  const maskedServer = new LiveWebSocketConnection(serverSocket, {
    isClient: false,
    heartbeatMs: 0,
    requireMasked: true,
    closeTimeoutMs: 50,
  });
  const serverErrs = [];
  maskedServer.on("error", (e) => serverErrs.push(e));
  const clientRawChunks = [];
  const clientSawClose = new Promise((resolve) => {
    clientSocket.on("data", (d) => clientRawChunks.push(d));
    clientSocket.once("close", resolve);
  });
  // Client illegally sends UNMASKED text frame
  clientSocket.write(encodeWsFrame(WS_OPCODE.TEXT, Buffer.from('{"bad":true}'), { mask: false }));
  await clientSawClose;
  assert.equal(serverErrs.length, 1);
  assert.equal(serverErrs[0].code, "WS_PROTOCOL_ERROR");
  const respParser = new WsFrameParser();
  const respFrames = respParser.push(Buffer.concat(clientRawChunks));
  assert.equal(respFrames.length >= 1, true);
  assert.equal(respFrames[0].opcode, WS_OPCODE.CLOSE);
  assert.equal(respFrames[0].payload.readUInt16BE(0), 1002);
  maskedServer.destroy();
  clientSocket.destroy();

  // 4. Post-Close same-chunk guard + NEVER send reserved 1005 on wire + close() fallback destroy timer
  const peerNeverFins = new ControllableBackpressureSocket();
  const guardConn = new LiveWebSocketConnection(peerNeverFins, {
    isClient: false,
    heartbeatMs: 0,
    closeTimeoutMs: 40,
  });
  const emittedMsgs = [];
  guardConn.on("message", (m) => emittedMsgs.push(m));
  guardConn.on("json", (m) => emittedMsgs.push(m));

  // Empty close frame (0-byte payload) + trailing text frame in the EXACT SAME TCP chunk
  const emptyClose = encodeWsFrame(WS_OPCODE.CLOSE, Buffer.alloc(0), { mask: true });
  const trailingText = encodeWsFrame(WS_OPCODE.TEXT, Buffer.from('{"type":"after-close"}'), { mask: true });
  peerNeverFins.emit("data", Buffer.concat([emptyClose, trailingText]));

  // Trailing frame after Close MUST NOT emit
  assert.equal(emittedMsgs.length, 0);
  // Echoed close frame on wire MUST be empty (NEVER code 1005!)
  const wireParser = new WsFrameParser();
  const echoedFrames = wireParser.push(Buffer.concat(peerNeverFins.written));
  assert.equal(echoedFrames.length, 1);
  assert.equal(echoedFrames[0].opcode, WS_OPCODE.CLOSE);
  assert.equal(echoedFrames[0].payload.length, 0);

  // Even though peer never FINs, closeTimeoutMs (40 ms) destroys the socket automatically
  await new Promise((resolve) => setTimeout(resolve, 90));
  assert.equal(peerNeverFins.destroyed, true);
});

test("B05 (SONNET-R2): 64 KiB masked frame fed in 1-byte chunks parses in O(n) < 200 ms, and IdempotencyLedger reaps stale in-flight entries on reload", () => {
  // 1. 64 KiB masked frame delivered 1 byte at a time (65,536+ individual pushes)
  const payload64k = Buffer.alloc(65536);
  for (let i = 0; i < payload64k.length; i += 1) {
    payload64k[i] = i & 0xff;
  }
  const masked64k = encodeWsFrame(WS_OPCODE.BINARY, payload64k, { mask: true });
  const parser = new WsFrameParser({ maxFrameBytes: 64 * 1024, requireMasked: true });

  const start = performance.now();
  const out = [];
  for (let i = 0; i < masked64k.length; i += 1) {
    out.push(...parser.push(masked64k.subarray(i, i + 1)));
  }
  const elapsedMs = performance.now() - start;

  assert.equal(out.length, 1);
  assert.equal(out[0].opcode, WS_OPCODE.BINARY);
  assert.equal(Buffer.compare(out[0].payload, payload64k), 0);
  assert.ok(elapsedMs < 200, `Expected 64 KiB @ 1-byte chunks < 200 ms, got ${elapsedMs.toFixed(2)} ms`);

  // 2. IdempotencyLedger crash-recovery: stale 'preparing'/'confirmed' entries are reaped on reload
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshls-idem-reap-"));
  const persistPath = path.join(tmpDir, "idem-reap.json");
  try {
    const ledger1 = new IdempotencyLedger({ persistPath });
    ledger1.begin("crashed-prep");
    ledger1.begin("crashed-confirmed");
    ledger1.confirmAfterPrep("crashed-confirmed");
    ledger1.begin("durable-done");
    ledger1.complete("durable-done", { seq: 99 });

    // Simulate Host crash + restart reloading from disk
    const ledger2 = new IdempotencyLedger({ persistPath });
    assert.equal(ledger2.reapedInFlightCount, 2);
    assert.equal(ledger2.has("crashed-prep"), false);
    assert.equal(ledger2.has("crashed-confirmed"), false);
    assert.equal(ledger2.has("durable-done"), true);
    // Retries for crashed IDs succeed cleanly instead of returning 409 forever
    const retry = ledger2.begin("crashed-confirmed");
    assert.equal(retry.duplicate, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
