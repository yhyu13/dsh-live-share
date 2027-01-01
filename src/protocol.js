import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";

export const PROTOCOL_VERSION = 1;

export const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export const WS_OPCODE = Object.freeze({
  CONTINUATION: 0x0,
  TEXT: 0x1,
  BINARY: 0x2,
  CLOSE: 0x8,
  PING: 0x9,
  PONG: 0xa,
});

export const EMPTY_SESSION_CURSOR = -1;

/**
 * Compute RFC 6455 Sec-WebSocket-Accept header value.
 * @param {string} secWebSocketKey
 * @returns {string}
 */
export function computeAcceptKey(secWebSocketKey) {
  if (typeof secWebSocketKey !== "string" || secWebSocketKey.trim().length === 0) {
    throw new TypeError("secWebSocketKey must be a non-empty string");
  }
  return crypto
    .createHash("sha1")
    .update(secWebSocketKey.trim() + WS_GUID, "ascii")
    .digest("base64");
}

/**
 * Encode a single RFC 6455 WebSocket frame.
 * RSV1/RSV2/RSV3 are ALWAYS 0 (permessage-deflate is NEVER negotiated).
 * @param {number} opcode
 * @param {Buffer|Uint8Array|string|null|undefined} payloadBuf
 * @param {{ mask?: boolean, fin?: boolean, maskingKey?: Buffer|Uint8Array|null }} [options]
 * @returns {Buffer}
 */
export function encodeWsFrame(opcode, payloadBuf, { mask = false, fin = true, maskingKey = null } = {}) {
  if (!Number.isInteger(opcode) || opcode < 0 || opcode > 0x0f) {
    throw new RangeError(`Invalid WebSocket opcode: ${opcode}`);
  }
  const payload =
    payloadBuf == null
      ? Buffer.alloc(0)
      : Buffer.isBuffer(payloadBuf)
        ? payloadBuf
        : typeof payloadBuf === "string"
          ? Buffer.from(payloadBuf, "utf8")
          : Buffer.from(payloadBuf);

  const isControl = opcode >= 0x8;
  if (isControl && !fin) {
    throw new RangeError("RFC 6455 control frames must not be fragmented (fin must be true)");
  }
  if (isControl && payload.length > 125) {
    throw new RangeError(`RFC 6455 control frame payload exceeds 125 bytes (${payload.length})`);
  }

  const len = payload.length;
  let headerLen = 2;
  if (len > 65535) {
    headerLen += 8;
  } else if (len > 125) {
    headerLen += 2;
  }
  if (mask) {
    headerLen += 4;
  }

  const out = Buffer.allocUnsafe(headerLen + len);
  out[0] = (fin ? 0x80 : 0x00) | (opcode & 0x0f);

  const maskBit = mask ? 0x80 : 0x00;
  let offset = 2;
  if (len <= 125) {
    out[1] = maskBit | len;
  } else if (len <= 65535) {
    out[1] = maskBit | 126;
    out.writeUInt16BE(len, 2);
    offset = 4;
  } else {
    out[1] = maskBit | 127;
    out.writeBigUInt64BE(BigInt(len), 2);
    offset = 10;
  }

  if (mask) {
    let key;
    if (maskingKey != null) {
      key = Buffer.isBuffer(maskingKey) ? maskingKey : Buffer.from(maskingKey);
      if (key.length !== 4) {
        throw new RangeError("maskingKey must be exactly 4 bytes");
      }
    } else {
      key = crypto.randomBytes(4);
    }
    key.copy(out, offset, 0, 4);
    offset += 4;
    for (let i = 0; i < len; i += 1) {
      out[offset + i] = payload[i] ^ key[i & 3];
    }
  } else if (len > 0) {
    payload.copy(out, offset);
  }

  return out;
}

/**
 * Streaming incremental RFC 6455 frame parser.
 * - Handles arbitrary TCP chunk fragmentation
 * - Handles fragmented data frames (FIN=0 + CONTINUATION frames)
 * - Allows interleaved control frames mid-fragment per RFC 6455
 * - Rejects RSV bits (permessage-deflate forbidden) and oversized frames BEFORE buffering payload
 */
export class WsFrameParser extends EventEmitter {
  /**
   * @param {{ maxFrameBytes?: number, requireMasked?: boolean }} [options]
   */
  constructor({ maxFrameBytes = 4 * 1024 * 1024, requireMasked = false } = {}) {
    super();
    if (!Number.isSafeInteger(maxFrameBytes) || maxFrameBytes <= 0) {
      throw new RangeError("maxFrameBytes must be a positive safe integer");
    }
    this.maxFrameBytes = maxFrameBytes;
    this.requireMasked = Boolean(requireMasked);
    this._chunks = [];
    this._chunkIdx = 0;
    this._chunkOffset = 0;
    this._bufferedBytes = 0;
    this._fragment = null;
    this._failed = false;
    this._stopped = false;
  }

  reset() {
    this._chunks = [];
    this._chunkIdx = 0;
    this._chunkOffset = 0;
    this._bufferedBytes = 0;
    this._fragment = null;
    this._failed = false;
    this._stopped = false;
  }

  stop() {
    this._stopped = true;
    this._chunks = [];
    this._chunkIdx = 0;
    this._chunkOffset = 0;
    this._bufferedBytes = 0;
    this._fragment = null;
  }

  /**
   * Alias for push().
   * @param {Buffer|Uint8Array} chunk
   */
  feed(chunk) {
    return this.push(chunk);
  }

  _compactChunksIfNeeded() {
    if (this._chunkIdx >= this._chunks.length) {
      this._chunks = [];
      this._chunkIdx = 0;
      this._chunkOffset = 0;
      return;
    }
    if (this._chunkIdx >= 1024 && this._chunkIdx * 2 >= this._chunks.length) {
      this._chunks = this._chunks.slice(this._chunkIdx);
      this._chunkIdx = 0;
    }
  }

  _peekByte(logicalIdx) {
    let idx = logicalIdx + this._chunkOffset;
    for (let i = this._chunkIdx; i < this._chunks.length; i += 1) {
      const c = this._chunks[i];
      if (idx < c.length) return c[idx];
      idx -= c.length;
    }
    return -1;
  }

  _peekHeaderBytes(offset, len) {
    const out = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i += 1) {
      out[i] = this._peekByte(offset + i);
    }
    return out;
  }

  _discard(len) {
    let rem = len;
    this._bufferedBytes -= len;
    while (rem > 0 && this._chunkIdx < this._chunks.length) {
      const head = this._chunks[this._chunkIdx];
      const avail = head.length - this._chunkOffset;
      if (rem < avail) {
        this._chunkOffset += rem;
        rem = 0;
      } else {
        rem -= avail;
        this._chunks[this._chunkIdx] = null;
        this._chunkIdx += 1;
        this._chunkOffset = 0;
      }
    }
    this._compactChunksIfNeeded();
  }

  _consumePayload(payloadLen, maskKey) {
    if (payloadLen === 0) return Buffer.alloc(0);
    const out = Buffer.allocUnsafe(payloadLen);
    let written = 0;
    this._bufferedBytes -= payloadLen;
    while (written < payloadLen && this._chunkIdx < this._chunks.length) {
      const head = this._chunks[this._chunkIdx];
      const avail = head.length - this._chunkOffset;
      const take = Math.min(avail, payloadLen - written);
      if (maskKey) {
        for (let i = 0; i < take; i += 1) {
          out[written + i] = head[this._chunkOffset + i] ^ maskKey[(written + i) & 3];
        }
      } else {
        head.copy(out, written, this._chunkOffset, this._chunkOffset + take);
      }
      written += take;
      if (take < avail) {
        this._chunkOffset += take;
      } else {
        this._chunks[this._chunkIdx] = null;
        this._chunkIdx += 1;
        this._chunkOffset = 0;
      }
    }
    this._compactChunksIfNeeded();
    return out;
  }

  /**
   * Feed raw bytes from socket in O(n) amortized time (zero per-chunk Buffer.concat)
   * and return any newly completed frames.
   * @param {Buffer|Uint8Array} chunk
   * @returns {Array<{ opcode: number, payload: Buffer, fin: boolean, masked: boolean }>}
   */
  push(chunk) {
    if (this._failed || this._stopped) {
      return [];
    }
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (incoming.length === 0) {
      return [];
    }
    this._chunks.push(incoming);
    this._bufferedBytes += incoming.length;

    const completed = [];
    while (!this._failed && !this._stopped && this._bufferedBytes >= 2) {
      const b0 = this._peekByte(0);
      const b1 = this._peekByte(1);
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let headerLen = 2;

      if (rsv !== 0) {
        this._fail("WS_PROTOCOL_ERROR", "Non-zero RSV bits received; extensions (permessage-deflate) are disabled");
        return completed;
      }

      const isKnownOpcode =
        opcode === WS_OPCODE.CONTINUATION ||
        opcode === WS_OPCODE.TEXT ||
        opcode === WS_OPCODE.BINARY ||
        opcode === WS_OPCODE.CLOSE ||
        opcode === WS_OPCODE.PING ||
        opcode === WS_OPCODE.PONG;
      if (!isKnownOpcode) {
        this._fail("WS_PROTOCOL_ERROR", `Unsupported WebSocket opcode: 0x${opcode.toString(16)}`);
        return completed;
      }

      if (this.requireMasked && !masked) {
        this._fail("WS_PROTOCOL_ERROR", "Unmasked client frame rejected");
        return completed;
      }

      const isControl = opcode >= 0x8;
      if (isControl && !fin) {
        this._fail("WS_PROTOCOL_ERROR", "Fragmented control frame is forbidden by RFC 6455");
        return completed;
      }

      if (payloadLen === 126) {
        if (this._bufferedBytes < 4) break;
        const ext2 = this._peekHeaderBytes(2, 2);
        payloadLen = ext2.readUInt16BE(0);
        headerLen = 4;
      } else if (payloadLen === 127) {
        if (this._bufferedBytes < 10) break;
        const ext8 = this._peekHeaderBytes(2, 8);
        if ((ext8[0] & 0x80) !== 0) {
          this._fail("WS_PROTOCOL_ERROR", "64-bit WebSocket payload length has MSB set");
          return completed;
        }
        const bigLen = ext8.readBigUInt64BE(0);
        if (bigLen > BigInt(this.maxFrameBytes)) {
          this._fail(
            "WS_FRAME_TOO_LARGE",
            `WebSocket frame length ${bigLen.toString()} exceeds maxFrameBytes ${this.maxFrameBytes}`
          );
          return completed;
        }
        payloadLen = Number(bigLen);
        headerLen = 10;
      }

      if (isControl && payloadLen > 125) {
        this._fail("WS_PROTOCOL_ERROR", `Control frame payload length ${payloadLen} exceeds 125 bytes`);
        return completed;
      }

      if (payloadLen > this.maxFrameBytes) {
        this._fail(
          "WS_FRAME_TOO_LARGE",
          `WebSocket frame length ${payloadLen} exceeds maxFrameBytes ${this.maxFrameBytes}`
        );
        return completed;
      }

      if (!isControl && this._fragment && this._fragment.totalBytes + payloadLen > this.maxFrameBytes) {
        this._fail(
          "WS_FRAME_TOO_LARGE",
          `Fragmented WebSocket message exceeds maxFrameBytes ${this.maxFrameBytes}`
        );
        return completed;
      }

      const maskLen = masked ? 4 : 0;
      const totalFrameLen = headerLen + maskLen + payloadLen;
      if (this._bufferedBytes < totalFrameLen) {
        break;
      }

      let maskKey = null;
      if (masked) {
        maskKey = this._peekHeaderBytes(headerLen, 4);
      }
      this._discard(headerLen + maskLen);
      const payload = this._consumePayload(payloadLen, maskKey);

      if (isControl) {
        const frame = { opcode, payload, fin: true, masked };
        completed.push(frame);
        this.emit("frame", frame);
        continue;
      }

      if (opcode === WS_OPCODE.CONTINUATION) {
        if (!this._fragment) {
          this._fail("WS_PROTOCOL_ERROR", "Unexpected continuation frame without active fragmented message");
          return completed;
        }
        this._fragment.chunks.push(payload);
        this._fragment.totalBytes += payload.length;
        if (fin) {
          const fullPayload = Buffer.concat(this._fragment.chunks, this._fragment.totalBytes);
          const frame = { opcode: this._fragment.opcode, payload: fullPayload, fin: true, masked };
          this._fragment = null;
          completed.push(frame);
          this.emit("frame", frame);
        }
        continue;
      }

      // Data frame (TEXT or BINARY)
      if (this._fragment) {
        this._fail("WS_PROTOCOL_ERROR", "New data frame started before previous fragmented message completed");
        return completed;
      }

      if (fin) {
        const frame = { opcode, payload, fin: true, masked };
        completed.push(frame);
        this.emit("frame", frame);
      } else {
        this._fragment = {
          opcode,
          chunks: [payload],
          totalBytes: payload.length,
        };
      }
    }

    return completed;
  }

  _fail(code, message) {
    this._failed = true;
    this._chunks = [];
    this._chunkIdx = 0;
    this._chunkOffset = 0;
    this._bufferedBytes = 0;
    this._fragment = null;
    const err = new Error(message);
    err.code = code;
    this.emit("error", err);
  }
}

export const WebSocketFrameCodec = Object.freeze({
  PROTOCOL_VERSION,
  WS_GUID,
  WS_OPCODE,
  computeAcceptKey,
  encodeWsFrame,
  encodeFrame: encodeWsFrame,
  WsFrameParser,
});

/**
 * Build RFC 6455 HTTP 101 Switching Protocols response string with permessage-deflate strictly omitted.
 * @param {string} secWebSocketKey
 * @param {Record<string, string>} [extraHeaders]
 * @returns {string}
 */
export function buildWsUpgradeResponse(secWebSocketKey, extraHeaders = {}) {
  const accept = computeAcceptKey(secWebSocketKey);
  const lines = [
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${accept}`,
  ];
  for (const [key, val] of Object.entries(extraHeaders)) {
    if (key.toLowerCase() === "sec-websocket-extensions") continue;
    lines.push(`${key}: ${val}`);
  }
  lines.push("", "");
  return lines.join("\r\n");
}

/**
 * Managed RFC 6455 WebSocket connection over raw net.Socket or tls.TLSSocket.
 * Enforces:
 * - Zero permessage-deflate (prevents compressed write-completion illusion)
 * - Periodic Ping/Pong heartbeat with missed-pong eviction
 * - Application-level ackSeq tracking
 * - Independent per-connection backpressure:
 *   - softLimitBytes (default 256 KiB): drop ephemeral live-chunk frames while preserving durable events
 *   - hardLimitBytes (default 1 MiB) or stalled > backpressureTimeoutMs (default 5000 ms): emit "evicted" and destroy socket
 */
export class LiveWebSocketConnection extends EventEmitter {
  /**
   * @param {import("node:net").Socket | import("node:tls").TLSSocket} socket
   * @param {{
   *   isClient?: boolean,
   *   heartbeatMs?: number,
   *   maxMissedPongs?: number,
   *   softLimitBytes?: number,
   *   hardLimitBytes?: number,
   *   backpressureTimeoutMs?: number,
   *   maxFrameBytes?: number,
   *   requireMasked?: boolean,
   *   head?: Buffer|Uint8Array|null,
   *   initialBuffer?: Buffer|Uint8Array|null,
   * }} [options]
   */
  constructor(
    socket,
    {
      isClient = false,
      heartbeatMs = 2000,
      maxMissedPongs = 2,
      softLimitBytes = 256 * 1024,
      hardLimitBytes = 1024 * 1024,
      backpressureTimeoutMs = 5000,
      maxFrameBytes = 4 * 1024 * 1024,
      requireMasked = false,
      head = null,
      initialBuffer = null,
      unrefTimers = false,
      closeTimeoutMs = 3000,
    } = {}
  ) {
    super();
    if (!socket || typeof socket.write !== "function" || typeof socket.destroy !== "function") {
      throw new TypeError("LiveWebSocketConnection requires a valid socket");
    }
    this.socket = socket;
    this.isClient = Boolean(isClient);
    this.permessageDeflate = false;
    this.heartbeatMs = heartbeatMs;
    this.maxMissedPongs = maxMissedPongs;
    this.softLimitBytes = softLimitBytes;
    this.hardLimitBytes = hardLimitBytes;
    this.backpressureTimeoutMs = backpressureTimeoutMs;
    this.unrefTimers = Boolean(unrefTimers);
    this.closeTimeoutMs = closeTimeoutMs;

    this.closed = false;
    this.evicted = false;
    this.evictReason = null;
    this.ackSeq = EMPTY_SESSION_CURSOR;
    this.sentAckSeq = EMPTY_SESSION_CURSOR;

    this._closeFrameSent = false;
    this._closeEmitted = false;
    this._missedPongs = 0;
    this._lastPongAt = null;
    this._isWritePaused = false;
    this._backpressuredSince = null;
    this._backpressureTimer = null;
    this._heartbeatTimer = null;
    this._closeTimer = null;

    this._stats = {
      sentFrames: 0,
      sentBytes: 0,
      receivedFrames: 0,
      receivedBytes: 0,
      droppedEphemeralFrames: 0,
      droppedEphemeralBytes: 0,
      pingsSent: 0,
      pongsReceived: 0,
    };

    this._parser = new WsFrameParser({ maxFrameBytes, requireMasked });
    this._parser.on("frame", (frame) => this._handleFrame(frame));
    this._parser.on("error", (err) => {
      this._parser.stop();
      if (this.listenerCount("error") > 0) {
        this.emit("error", err);
      }
      const closeCode = err.code === "WS_FRAME_TOO_LARGE" ? 1009 : 1002;
      this.close(closeCode, err.message.slice(0, 100), { fallbackDestroyMs: Math.min(this.closeTimeoutMs, 50) });
    });

    this._onDataBound = (chunk) => this._onSocketData(chunk);
    this._onDrainBound = () => this._onSocketDrain();
    this._onErrorBound = (err) => this._onSocketError(err);
    this._onCloseBound = () => this._onSocketClose();
    this._onEndBound = () => this._onSocketEnd();

    this.socket.on("data", this._onDataBound);
    this.socket.on("drain", this._onDrainBound);
    this.socket.on("error", this._onErrorBound);
    this.socket.on("close", this._onCloseBound);
    this.socket.on("end", this._onEndBound);

    if (typeof this.heartbeatMs === "number" && this.heartbeatMs > 0) {
      this._heartbeatTimer = setInterval(() => this._onHeartbeatTick(), this.heartbeatMs);
      if (this.unrefTimers) this._heartbeatTimer.unref?.();
    }

    const seed = initialBuffer ?? head;
    if (seed && seed.length > 0) {
      const copy = Buffer.from(seed);
      queueMicrotask(() => {
        if (!this.closed && !this.evicted) {
          this._onSocketData(copy);
        }
      });
    }
  }

  /**
   * Total user-space bytes currently buffered for this single connection only.
   * @returns {number}
   */
  getBufferedBytes() {
    const sockLen = Number(this.socket?.writableLength ?? 0);
    const parentLen = Number(this.socket?._parent?.writableLength ?? 0);
    return sockLen + parentLen;
  }

  /**
   * Send a JSON object as a text frame.
   * Ephemeral frames (`ephemeral: true` or `type === "live-chunk"` / `"assistant/live-chunk"`)
   * are dropped once outbound buffer crosses `softLimitBytes`.
   * @param {any} obj
   * @param {{ ephemeral?: boolean }} [options]
   */
  sendJson(obj, { ephemeral = false } = {}) {
    const isEphemeral = Boolean(
      ephemeral ||
        (obj &&
          typeof obj === "object" &&
          (obj.type === "live-chunk" || obj.type === "assistant/live-chunk"))
    );
    const payload = Buffer.from(JSON.stringify(obj), "utf8");
    const frame = encodeWsFrame(WS_OPCODE.TEXT, payload, { mask: this.isClient });
    return this._writeFrame(frame, { isEphemeral, isControl: false });
  }

  sendText(text, { ephemeral = false } = {}) {
    const payload = Buffer.from(String(text), "utf8");
    const frame = encodeWsFrame(WS_OPCODE.TEXT, payload, { mask: this.isClient });
    return this._writeFrame(frame, { isEphemeral: Boolean(ephemeral), isControl: false });
  }

  sendBinary(buf) {
    const payload = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    const frame = encodeWsFrame(WS_OPCODE.BINARY, payload, { mask: this.isClient });
    return this._writeFrame(frame, { isEphemeral: false, isControl: false });
  }

  sendAck(seq) {
    CursorTracker.assertSessionSeq(seq);
    this.sentAckSeq = Math.max(this.sentAckSeq, seq);
    return this.sendJson({ type: "ack", ackSeq: seq }, { ephemeral: false });
  }

  sendPing(buf = Buffer.alloc(0)) {
    const payload = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    const frame = encodeWsFrame(WS_OPCODE.PING, payload.subarray(0, 125), { mask: this.isClient });
    const res = this._writeFrame(frame, { isEphemeral: false, isControl: true });
    if (res.sent) {
      this._stats.pingsSent += 1;
    }
    return res;
  }

  sendPong(buf = Buffer.alloc(0)) {
    const payload = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    const frame = encodeWsFrame(WS_OPCODE.PONG, payload.subarray(0, 125), { mask: this.isClient });
    return this._writeFrame(frame, { isEphemeral: false, isControl: true });
  }

  static isValidWireCloseCode(code) {
    if (!Number.isInteger(code)) return false;
    if (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) return true;
    if (code >= 3000 && code <= 4999) return true;
    return false;
  }

  close(code = 1000, reason = "", { fallbackDestroyMs = this.closeTimeoutMs } = {}) {
    if (this.closed) return;
    this.closed = true;
    this._parser.stop();
    this._clearTimers();

    const localCode = code == null ? 1005 : code;
    if (!this._closeFrameSent && !this.socket.destroyed && this.socket.writable) {
      this._closeFrameSent = true;
      let payload;
      if (code == null || code === 1005) {
        // RFC 6455 §7.4.1: 1005 MUST NEVER be sent on the wire; send empty close frame instead
        payload = Buffer.alloc(0);
      } else {
        const wireCode = LiveWebSocketConnection.isValidWireCloseCode(code) ? code : 1000;
        const reasonBuf = Buffer.from(String(reason), "utf8").subarray(0, 123);
        payload = Buffer.allocUnsafe(2 + reasonBuf.length);
        payload.writeUInt16BE(wireCode & 0xffff, 0);
        reasonBuf.copy(payload, 2);
      }
      try {
        const frame = encodeWsFrame(WS_OPCODE.CLOSE, payload, { mask: this.isClient });
        this.socket.write(frame);
        this.socket.end();
      } catch {
        // Ignore write failures during close
      }
    }

    if (!this.socket.destroyed && typeof fallbackDestroyMs === "number" && fallbackDestroyMs > 0) {
      this._closeTimer = setTimeout(() => {
        this._closeTimer = null;
        if (!this.socket.destroyed) {
          try {
            this.socket.destroy();
          } catch {
            // ignore
          }
        }
      }, fallbackDestroyMs);
      if (this.unrefTimers) this._closeTimer.unref?.();
    }

    this._emitCloseOnce(localCode, reason);
  }

  destroy() {
    this.closed = true;
    this._parser.stop();
    this._clearTimers();
    try {
      if (!this.socket.destroyed) {
        this.socket.destroy();
      }
    } catch {
      // Best-effort synchronous socket destruction
    }
    this._emitCloseOnce(1006, this.evictReason || "DESTROYED");
  }

  getStats() {
    return {
      isClient: this.isClient,
      permessageDeflate: false,
      closed: this.closed,
      evicted: this.evicted,
      evictReason: this.evictReason,
      bufferedBytes: this.getBufferedBytes(),
      softLimitBytes: this.softLimitBytes,
      hardLimitBytes: this.hardLimitBytes,
      backpressureTimeoutMs: this.backpressureTimeoutMs,
      ackSeq: this.ackSeq,
      sentAckSeq: this.sentAckSeq,
      missedPongs: this._missedPongs,
      lastPongAt: this._lastPongAt,
      backpressuredSince: this._backpressuredSince,
      ...this._stats,
    };
  }

  _writeFrame(frame, { isEphemeral = false, isControl = false } = {}) {
    if (this.closed || this.evicted || this.socket.destroyed) {
      return { sent: false, dropped: false, evicted: this.evicted, reason: "CLOSED" };
    }

    const bufferedBefore = this.getBufferedBytes();

    if (bufferedBefore >= this.hardLimitBytes) {
      this._evict("BACKPRESSURE_HARD_LIMIT", {
        bufferedBytes: bufferedBefore,
        hardLimitBytes: this.hardLimitBytes,
      });
      return { sent: false, dropped: false, evicted: true, reason: "BACKPRESSURE_HARD_LIMIT" };
    }

    if (isEphemeral && (bufferedBefore >= this.softLimitBytes || bufferedBefore + frame.length > this.softLimitBytes)) {
      this._stats.droppedEphemeralFrames += 1;
      this._stats.droppedEphemeralBytes += frame.length;
      this._armBackpressureTimerIfNeeded();
      this.emit("ephemeral-dropped", {
        bufferedBytes: bufferedBefore,
        frameBytes: frame.length,
        droppedEphemeralFrames: this._stats.droppedEphemeralFrames,
      });
      return { sent: false, dropped: true, evicted: false, reason: "BACKPRESSURE_SOFT_LIMIT" };
    }

    // Evict on BACKLOG only: never evict a healthy zero-backlog connection solely due to a single large durable frame
    if (!isControl && bufferedBefore > 0 && bufferedBefore + frame.length > this.hardLimitBytes) {
      this._evict("BACKPRESSURE_HARD_LIMIT", {
        bufferedBytes: bufferedBefore + frame.length,
        hardLimitBytes: this.hardLimitBytes,
      });
      return { sent: false, dropped: false, evicted: true, reason: "BACKPRESSURE_HARD_LIMIT" };
    }

    let ok = true;
    try {
      ok = this.socket.write(frame);
    } catch (err) {
      this._onSocketError(err);
      return { sent: false, dropped: false, evicted: this.evicted, reason: "WRITE_ERROR" };
    }

    this._stats.sentFrames += 1;
    this._stats.sentBytes += frame.length;

    const bufferedAfter = this.getBufferedBytes();
    if (!ok) {
      this._isWritePaused = true;
    }

    if (bufferedBefore > 0 && bufferedAfter >= this.hardLimitBytes) {
      this._evict("BACKPRESSURE_HARD_LIMIT", {
        bufferedBytes: bufferedAfter,
        hardLimitBytes: this.hardLimitBytes,
      });
      return { sent: false, dropped: false, evicted: true, reason: "BACKPRESSURE_HARD_LIMIT" };
    }

    if (!ok || bufferedAfter >= this.softLimitBytes) {
      this._armBackpressureTimerIfNeeded();
    }

    return { sent: true, dropped: false, evicted: false, bufferedBytes: bufferedAfter };
  }

  _armBackpressureTimerIfNeeded() {
    if (this._backpressureTimer || !(this.backpressureTimeoutMs > 0)) return;
    this._backpressuredSince = Date.now();
    this._backpressureTimer = setTimeout(() => {
      this._backpressureTimer = null;
      if (this.closed || this.evicted) return;
      const current = this.getBufferedBytes();
      if (this._isWritePaused || current >= this.softLimitBytes) {
        this._evict("BACKPRESSURE_TIMEOUT", {
          bufferedBytes: current,
          stalledMs: Date.now() - (this._backpressuredSince ?? Date.now()),
          backpressureTimeoutMs: this.backpressureTimeoutMs,
        });
      }
    }, this.backpressureTimeoutMs);
    if (this.unrefTimers) this._backpressureTimer.unref?.();
  }

  _evict(reason, details = {}) {
    if (this.evicted) return;
    this.evicted = true;
    this.evictReason = reason;
    this._parser.stop();
    this._clearTimers();
    this.emit("evicted", { reason, ...details, stats: this.getStats() });
    this.destroy();
  }

  _onHeartbeatTick() {
    if (this.closed || this.evicted) {
      this._clearTimers();
      return;
    }
    if (this._missedPongs >= this.maxMissedPongs) {
      this._evict("HEARTBEAT_TIMEOUT", {
        missedPongs: this._missedPongs,
        maxMissedPongs: this.maxMissedPongs,
      });
      return;
    }
    this._missedPongs += 1;
    this.sendPing();
  }

  _onSocketData(chunk) {
    if (this.closed || this.evicted) return;
    this._parser.push(chunk);
  }

  _onSocketDrain() {
    this._isWritePaused = false;
    if (this.getBufferedBytes() < this.softLimitBytes) {
      if (this._backpressureTimer) {
        clearTimeout(this._backpressureTimer);
        this._backpressureTimer = null;
      }
      this._backpressuredSince = null;
    }
    this.emit("drain");
  }

  _onSocketError(err) {
    if (this.listenerCount("error") > 0) {
      this.emit("error", err);
    }
    this.destroy();
  }

  _onSocketEnd() {
    this.closed = true;
    this._clearTimers();
    this._emitCloseOnce(1000, "EOF");
  }

  _onSocketClose() {
    this.closed = true;
    this._clearTimers();
    this._emitCloseOnce(1006, this.evictReason || "CLOSED");
  }

  _handleFrame(frame) {
    if (this.closed || this.evicted) return;
    this._stats.receivedFrames += 1;
    this._stats.receivedBytes += frame.payload.length;

    if (frame.opcode === WS_OPCODE.PING) {
      this.sendPong(frame.payload);
      this.emit("ping", frame.payload);
      return;
    }

    if (frame.opcode === WS_OPCODE.PONG) {
      this._missedPongs = 0;
      this._lastPongAt = Date.now();
      this._stats.pongsReceived += 1;
      this.emit("pong", frame.payload);
      return;
    }

    if (frame.opcode === WS_OPCODE.CLOSE) {
      this._parser.stop();
      if (frame.payload.length === 0) {
        this.close(null, "");
        return;
      }
      if (frame.payload.length === 1) {
        this.close(1002, "Invalid 1-byte close frame");
        return;
      }
      const peerCode = frame.payload.readUInt16BE(0);
      if (!LiveWebSocketConnection.isValidWireCloseCode(peerCode)) {
        this.close(1002, `Invalid close status code ${peerCode}`);
        return;
      }
      let reason = "";
      if (frame.payload.length > 2) {
        try {
          reason = new TextDecoder("utf-8", { fatal: true }).decode(frame.payload.subarray(2));
        } catch {
          this.close(1007, "Invalid UTF-8 in close reason");
          return;
        }
      }
      this.close(peerCode, reason);
      return;
    }

    this.emit("frame", frame);

    if (frame.opcode === WS_OPCODE.TEXT) {
      const text = frame.payload.toString("utf8");
      let parsed = null;
      let isJson = false;
      try {
        parsed = JSON.parse(text);
        isJson = true;
      } catch {
        isJson = false;
      }
      if (isJson) {
        if (parsed && typeof parsed === "object" && Number.isSafeInteger(parsed.ackSeq) && parsed.ackSeq >= 1) {
          if (parsed.ackSeq > this.ackSeq) {
            this.ackSeq = parsed.ackSeq;
          }
          if (parsed.type === "ack") {
            this.emit("ack", { ackSeq: this.ackSeq, message: parsed });
          }
        }
        this.emit("json", parsed);
        this.emit("message", parsed, frame);
      } else {
        this.emit("text", text);
        this.emit("message", text, frame);
      }
      return;
    }

    if (frame.opcode === WS_OPCODE.BINARY) {
      this.emit("binary", frame.payload);
      this.emit("message", frame.payload, frame);
    }
  }

  _clearTimers() {
    if (this._heartbeatTimer) {
      clearInterval(this._heartbeatTimer);
      this._heartbeatTimer = null;
    }
    if (this._backpressureTimer) {
      clearTimeout(this._backpressureTimer);
      this._backpressureTimer = null;
    }
    if (this._closeTimer) {
      clearTimeout(this._closeTimer);
      this._closeTimer = null;
    }
  }

  _emitCloseOnce(code, reason) {
    if (this._closeEmitted) return;
    this._closeEmitted = true;
    this.emit("close", { code, reason, evicted: this.evicted });
  }
}

/**
 * Durable clientMsgId idempotency ledger that survives queue dequeue and supports
 * a mandatory second check (`confirmAfterPrep`) after async upload preparation.
 */
export class IdempotencyLedger {
  /**
   * @param {{ persistPath?: string | null, maxEntries?: number }} [options]
   */
  constructor({ persistPath = null, maxEntries = 50_000 } = {}) {
    this.persistPath = persistPath ? path.resolve(persistPath) : null;
    this.maxEntries = maxEntries;
    this.loadError = null;
    this.reapedInFlightCount = 0;
    this._entries = new Map();
    if (this.persistPath && fs.existsSync(this.persistPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.persistPath, "utf8"));
        if (raw && Array.isArray(raw.entries)) {
          for (const rec of raw.entries) {
            if (!rec || typeof rec.clientMsgId !== "string") continue;
            // Reap stale in-flight ('preparing'|'confirmed') entries left by a mid-dispatch Host crash
            // so retries are never stuck at 409 PROMPT_IN_PROGRESS after restart
            if (rec.status !== "completed") {
              this.reapedInFlightCount += 1;
              continue;
            }
            this._entries.set(rec.clientMsgId, rec);
          }
          if (this.reapedInFlightCount > 0) {
            this._persist();
          }
        }
      } catch (err) {
        // Guard corrupt persistence file so Host startup never crashes
        this.loadError = err;
        this._entries.clear();
      }
    }
  }

  get size() {
    return this._entries.size;
  }

  /**
   * First idempotency check when a request enters Host.
   * Returns `inProgress: true` when a duplicate hits an unfinished ('preparing'|'confirmed') entry.
   * @param {string} clientMsgId
   * @param {Record<string, any>} [meta]
   * @returns {{ duplicate: boolean, inProgress: boolean, record: object }}
   */
  begin(clientMsgId, meta = {}) {
    if (typeof clientMsgId !== "string" || clientMsgId.trim().length === 0) {
      throw new TypeError("clientMsgId must be a non-empty string");
    }
    const existing = this._entries.get(clientMsgId);
    if (existing) {
      existing.duplicateHits += 1;
      existing.lastDuplicateAt = Date.now();
      this._persist();
      return {
        duplicate: true,
        inProgress: existing.status !== "completed",
        record: structuredClone(existing),
      };
    }

    if (this._entries.size >= this.maxEntries) {
      // Never evict active 'preparing' or 'confirmed' entries; evict oldest completed entry only
      for (const [k, rec] of this._entries.entries()) {
        if (rec.status === "completed") {
          this._entries.delete(k);
          break;
        }
      }
    }

    const record = {
      clientMsgId,
      status: "preparing",
      meta: structuredClone(meta ?? {}),
      createdAt: Date.now(),
      confirmedAt: null,
      completedAt: null,
      result: undefined,
      duplicateHits: 0,
      lastDuplicateAt: null,
    };
    this._entries.set(clientMsgId, record);
    this._persist();
    return { duplicate: false, inProgress: false, record: structuredClone(record) };
  }

  /**
   * Roll back an in-flight ('preparing' or 'confirmed') entry when downstream prep/dispatch throws,
   * allowing client retries to succeed instead of silently losing messages.
   * Completed entries are never deleted.
   * @param {string} clientMsgId
   * @returns {{ aborted: boolean, previousStatus?: string, reason?: string }}
   */
  abort(clientMsgId) {
    if (typeof clientMsgId !== "string" || clientMsgId.trim().length === 0) {
      throw new TypeError("clientMsgId must be a non-empty string");
    }
    const existing = this._entries.get(clientMsgId);
    if (!existing) {
      return { aborted: false, reason: "MISSING" };
    }
    if (existing.status === "completed") {
      return { aborted: false, previousStatus: "completed", reason: "ALREADY_COMPLETED" };
    }
    const previousStatus = existing.status;
    this._entries.delete(clientMsgId);
    this._persist();
    return { aborted: true, previousStatus };
  }

  /**
   * Mandatory second check AFTER async upload/attachment preparation and BEFORE final append/dispatch.
   * Transitions "preparing" -> "confirmed" exactly once; any concurrent/subsequent call is blocked.
   * @param {string} clientMsgId
   * @returns {{ duplicate: boolean, allowed: boolean, missing?: boolean, record: object | null }}
   */
  confirmAfterPrep(clientMsgId) {
    if (typeof clientMsgId !== "string" || clientMsgId.trim().length === 0) {
      throw new TypeError("clientMsgId must be a non-empty string");
    }
    const existing = this._entries.get(clientMsgId);
    if (!existing) {
      return { duplicate: false, allowed: false, missing: true, record: null };
    }
    if (existing.status === "preparing") {
      existing.status = "confirmed";
      existing.confirmedAt = Date.now();
      this._persist();
      return { duplicate: false, allowed: true, record: structuredClone(existing) };
    }
    existing.duplicateHits += 1;
    existing.lastDuplicateAt = Date.now();
    this._persist();
    return { duplicate: true, allowed: false, record: structuredClone(existing) };
  }

  /**
   * Record durable completion result (retained even after request leaves execution queue).
   * @param {string} clientMsgId
   * @param {any} result
   * @returns {object}
   */
  complete(clientMsgId, result) {
    if (typeof clientMsgId !== "string" || clientMsgId.trim().length === 0) {
      throw new TypeError("clientMsgId must be a non-empty string");
    }
    let existing = this._entries.get(clientMsgId);
    if (!existing) {
      existing = {
        clientMsgId,
        status: "completed",
        meta: {},
        createdAt: Date.now(),
        confirmedAt: Date.now(),
        completedAt: Date.now(),
        result: structuredClone(result),
        duplicateHits: 0,
        lastDuplicateAt: null,
      };
      this._entries.set(clientMsgId, existing);
    } else {
      existing.status = "completed";
      existing.completedAt = Date.now();
      if (existing.confirmedAt === null) {
        existing.confirmedAt = existing.completedAt;
      }
      existing.result = structuredClone(result);
    }
    this._persist();
    return structuredClone(existing);
  }

  has(clientMsgId) {
    return this._entries.has(clientMsgId);
  }

  get(clientMsgId) {
    const rec = this._entries.get(clientMsgId);
    return rec ? structuredClone(rec) : null;
  }

  _persist() {
    if (!this.persistPath) return;
    const dir = path.dirname(this.persistPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.persistPath}.tmp.${process.pid}.${crypto.randomBytes(6).toString("hex")}`;
    const payload = JSON.stringify({ version: 1, entries: [...this._entries.values()] }, null, 2);
    const fd = fs.openSync(tmp, "w", 0o600);
    try {
      fs.writeFileSync(fd, payload, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.persistPath);
  }
}

/**
 * Strictly separates three session coordinate types:
 * - SessionSeq: closed interval >= 1 (existing durable event seq)
 * - SessionLogOffset: half-open >= 0 (prefix length / fetch offset; 0 for empty session)
 * - SessionSeqCursor: -1 for empty session, or a valid SessionSeq >= 1 (NEVER 0)
 */
export class CursorTracker {
  /**
   * @param {{ initialCursor?: number }} [options]
   */
  constructor({ initialCursor = EMPTY_SESSION_CURSOR } = {}) {
    CursorTracker.assertSessionSeqCursor(initialCursor);
    this._cursor = initialCursor;
    this._following = false;
    this._followBuffer = [];
  }

  static assertSessionSeq(value) {
    if (!Number.isSafeInteger(value) || value < 1) {
      const err = new RangeError(`Invalid SessionSeq (${value}): must be an integer >= 1 (closed interval)`);
      err.code = "INVALID_SESSION_SEQ";
      throw err;
    }
    return value;
  }

  static assertSessionLogOffset(value) {
    if (!Number.isSafeInteger(value) || value < 0) {
      const err = new RangeError(`Invalid SessionLogOffset (${value}): must be an integer >= 0 (half-open)`);
      err.code = "INVALID_SESSION_LOG_OFFSET";
      throw err;
    }
    return value;
  }

  static assertSessionSeqCursor(value) {
    if (!Number.isSafeInteger(value) || (value !== EMPTY_SESSION_CURSOR && value < 1)) {
      const err = new RangeError(
        `Invalid SessionSeqCursor (${value}): must be -1 (empty session) or integer >= 1 (SessionSeq)`
      );
      err.code = "INVALID_SESSION_SEQ_CURSOR";
      throw err;
    }
    return value;
  }

  static cursorToLogOffset(cursor) {
    CursorTracker.assertSessionSeqCursor(cursor);
    return cursor === EMPTY_SESSION_CURSOR ? 0 : cursor;
  }

  static logOffsetToCursor(offset) {
    CursorTracker.assertSessionLogOffset(offset);
    return offset === 0 ? EMPTY_SESSION_CURSOR : offset;
  }

  static nextExpectedSeq(cursor) {
    CursorTracker.assertSessionSeqCursor(cursor);
    return cursor === EMPTY_SESSION_CURSOR ? 1 : cursor + 1;
  }

  /**
   * Pure reconciliation of tail-page events and buffered real-time follow events.
   * Deduplicates overlaps, discards already-applied events (<= lastDurableSeq),
   * sorts ascending, and strictly asserts `seq === expectedSeq` with zero gaps.
   *
   * @param {{ lastDurableSeq?: number, tailEvents?: Array<{ seq: number }>, bufferedFollowEvents?: Array<{ seq: number }> }} params
   * @returns {Array<{ seq: number }>}
   */
  static reconcileFollowAndTail({
    lastDurableSeq = EMPTY_SESSION_CURSOR,
    tailEvents = [],
    bufferedFollowEvents = [],
  } = {}) {
    CursorTracker.assertSessionSeqCursor(lastDurableSeq);
    if (!Array.isArray(tailEvents) || !Array.isArray(bufferedFollowEvents)) {
      throw new TypeError("tailEvents and bufferedFollowEvents must be arrays");
    }

    let expectedSeq = CursorTracker.nextExpectedSeq(lastDurableSeq);
    const bySeq = new Map();

    // Tail page takes precedence on duplicate seq since it comes from durable log
    for (const evt of tailEvents) {
      if (!evt || typeof evt !== "object") {
        throw new TypeError("Every event must be an object with a valid SessionSeq");
      }
      const seq = CursorTracker.assertSessionSeq(evt.seq);
      if (seq < expectedSeq) continue;
      if (!bySeq.has(seq)) {
        bySeq.set(seq, evt);
      }
    }

    for (const evt of bufferedFollowEvents) {
      if (!evt || typeof evt !== "object") {
        throw new TypeError("Every event must be an object with a valid SessionSeq");
      }
      const seq = CursorTracker.assertSessionSeq(evt.seq);
      if (seq < expectedSeq) continue;
      if (!bySeq.has(seq)) {
        bySeq.set(seq, evt);
      }
    }

    const sortedSeqs = [...bySeq.keys()].sort((a, b) => a - b);
    const reconciled = [];
    for (const seq of sortedSeqs) {
      if (seq !== expectedSeq) {
        const err = new Error(
          `Cursor gap detected: expected SessionSeq ${expectedSeq}, received ${seq} (lastDurableSeq=${lastDurableSeq})`
        );
        err.code = "CURSOR_GAP_DETECTED";
        err.expectedSeq = expectedSeq;
        err.actualSeq = seq;
        err.lastDurableSeq = lastDurableSeq;
        throw err;
      }
      reconciled.push(bySeq.get(seq));
      expectedSeq += 1;
    }

    return reconciled;
  }

  get cursor() {
    return this._cursor;
  }

  get lastDurableSeq() {
    return this._cursor;
  }

  get logOffset() {
    return CursorTracker.cursorToLogOffset(this._cursor);
  }

  get fromOffset() {
    return this.logOffset;
  }

  get nextExpectedSeq() {
    return CursorTracker.nextExpectedSeq(this._cursor);
  }

  beginFollow() {
    this._following = true;
    this._followBuffer = [];
  }

  bufferFollowEvent(evt) {
    if (!evt || typeof evt !== "object") {
      throw new TypeError("Follow event must be an object");
    }
    CursorTracker.assertSessionSeq(evt.seq);
    this._followBuffer.push(evt);
  }

  applyDurableEvent(evt) {
    if (!evt || typeof evt !== "object") {
      throw new TypeError("Durable event must be an object");
    }
    const seq = CursorTracker.assertSessionSeq(evt.seq);
    const expected = this.nextExpectedSeq;
    if (seq < expected) {
      return { applied: false, duplicate: true, cursor: this._cursor, logOffset: this.logOffset };
    }
    if (seq > expected) {
      const err = new Error(`Cursor gap detected: expected SessionSeq ${expected}, received ${seq}`);
      err.code = "CURSOR_GAP_DETECTED";
      err.expectedSeq = expected;
      err.actualSeq = seq;
      throw err;
    }
    this._cursor = seq;
    return { applied: true, duplicate: false, cursor: this._cursor, logOffset: this.logOffset };
  }

  /**
   * Reconcile tail events + buffered follow events against this tracker's cursor (or explicit override),
   * advancing the tracker's cursor to the highest contiguous reconciled seq.
   */
  reconcileFollowAndTail({
    lastDurableSeq = this._cursor,
    tailEvents = [],
    bufferedFollowEvents = this._followBuffer,
  } = {}) {
    const reconciled = CursorTracker.reconcileFollowAndTail({
      lastDurableSeq,
      tailEvents,
      bufferedFollowEvents,
    });
    if (reconciled.length > 0) {
      this._cursor = reconciled[reconciled.length - 1].seq;
    } else {
      this._cursor = lastDurableSeq;
    }
    this._following = false;
    this._followBuffer = [];
    return reconciled;
  }
}
