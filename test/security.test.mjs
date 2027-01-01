import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { test } from "node:test";

import {
  validateBindHost,
  listCandidateInterfaces,
  generateSelfSignedCert,
  computeCertFingerprintSha256,
  sha256Hex,
  timingSafeEqualHex,
  createPairingString,
  parsePairingString,
  PairingAndRevocationStore,
  AtomicKillSwitch,
} from "../src/security.js";

test("validateBindHost rejects wildcards/non-IPs and accepts concrete IPv4/IPv6/LAN/Tailscale literals", () => {
  for (const bad of ["", "   ", "0.0.0.0", "::", "::0", "0:0:0:0:0:0:0:0", "::ffff:0.0.0.0", "*", "localhost", "example.com", "999.1.1.1"]) {
    assert.throws(() => validateBindHost(bad), `Expected validateBindHost(${JSON.stringify(bad)}) to throw`);
  }

  for (const good of ["127.0.0.1", "::1", "192.168.1.80", "10.0.0.5", "172.16.0.10", "100.64.0.1", "100.100.42.9", "100.127.255.254", "fd7a:115c:a1e0::1"]) {
    assert.equal(validateBindHost(good), good);
  }
});

test("listCandidateInterfaces classifies Tailscale, LAN, loopback, and excludes APIPA 169.254.x.x from LAN/Tailscale", () => {
  const synthetic = {
    TailscaleActive: [{ address: "100.88.12.34", family: "IPv4", internal: false }],
    TailscaleInactiveApipa: [{ address: "169.254.83.107", family: "IPv4", internal: false }],
    Ethernet: [{ address: "192.168.1.80", family: "IPv4", internal: false }],
    Loopback: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
  };
  const classified = listCandidateInterfaces(synthetic);
  const byAddr = new Map(classified.map((c) => [c.address, c.kind]));

  assert.equal(byAddr.get("100.88.12.34"), "tailscale");
  assert.equal(byAddr.get("192.168.1.80"), "lan");
  assert.equal(byAddr.get("169.254.83.107"), "other");
  assert.equal(byAddr.get("127.0.0.1"), "loopback");
  // Sorted priority: tailscale -> lan -> other -> loopback
  assert.deepEqual(
    classified.map((c) => c.kind),
    ["tailscale", "lan", "other", "loopback"]
  );

  // Also test real os.networkInterfaces()
  const live = listCandidateInterfaces();
  assert.ok(Array.isArray(live) && live.length > 0);
  assert.ok(live.every((x) => ["tailscale", "lan", "loopback", "other"].includes(x.kind)));
});

test("generateSelfSignedCert produces valid X.509 v3 ECDSA P-256 cert verified via REAL tls.createServer + tls.connect pinned fingerprint", async () => {
  const { keyPem, certPem, fingerprintSha256 } = generateSelfSignedCert({
    hostIp: "192.168.1.80",
    extraSans: ["IP:100.88.1.2", "DNS:host.tailnet.ts.net"],
    commonName: "dsh-live-share-test-host",
    validityDays: 30,
  });

  // Verify X509Certificate parsing, signature, SANs, and exact fingerprint match
  const x509 = new crypto.X509Certificate(certPem);
  assert.equal(x509.verify(x509.publicKey), true);
  assert.equal(x509.checkIP("192.168.1.80"), "192.168.1.80");
  assert.equal(x509.checkIP("127.0.0.1"), "127.0.0.1");
  assert.equal(x509.checkIP("100.88.1.2"), "100.88.1.2");
  assert.equal(x509.checkHost("localhost"), "localhost");
  assert.equal(x509.checkHost("host.tailnet.ts.net"), "host.tailnet.ts.net");
  assert.equal(x509.fingerprint256.toLowerCase(), fingerprintSha256);
  assert.equal(computeCertFingerprintSha256(certPem), fingerprintSha256);

  // REAL Node tls.createServer + tls.connect pinned TOFU-TLS handshake
  const server = tls.createServer({ key: keyPem, cert: certPem }, (socket) => {
    socket.write("TLS_PINNED_OK");
    socket.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const result = await new Promise((resolve, reject) => {
      const client = tls.connect(
        {
          host: "127.0.0.1",
          port,
          rejectUnauthorized: false,
        },
        () => {
          const peerCert = client.getPeerCertificate(true);
          const peerFp = peerCert.fingerprint256.toLowerCase();
          const matched = timingSafeEqualHex(peerFp.replaceAll(":", ""), fingerprintSha256.replaceAll(":", ""));
          if (!matched) {
            client.destroy();
            reject(new Error(`TLS_FINGERPRINT_MISMATCH: ${peerFp} !== ${fingerprintSha256}`));
            return;
          }
          const chunks = [];
          client.on("data", (d) => chunks.push(d));
          client.on("end", () => {
            resolve({ peerFp, data: Buffer.concat(chunks).toString("utf8"), protocol: client.getProtocol() });
          });
        }
      );
      client.once("error", reject);
    });

    assert.equal(result.peerFp, fingerprintSha256);
    assert.equal(result.data, "TLS_PINNED_OK");
    assert.match(result.protocol, /^TLSv1\.[23]$/);

    // Verify MITM cert with different fingerprint fails pinned comparison
    const mitmCert = generateSelfSignedCert({ hostIp: "192.168.1.80" });
    assert.equal(
      timingSafeEqualHex(mitmCert.fingerprintSha256.replaceAll(":", ""), fingerprintSha256.replaceAll(":", "")),
      false
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("sha256Hex, timingSafeEqualHex, createPairingString and parsePairingString enforce secure format (no ?token=)", () => {
  const h1 = sha256Hex("secret-material");
  const h2 = sha256Hex("secret-material");
  const h3 = sha256Hex("secret-materiam");
  assert.equal(h1.length, 64);
  assert.equal(timingSafeEqualHex(h1, h2), true);
  assert.equal(timingSafeEqualHex(h1, h3), false);
  assert.equal(timingSafeEqualHex(h1, "short"), false);
  assert.equal(timingSafeEqualHex("zzzz", "zzzz"), false);

  const fp = sha256Hex("cert-der").match(/.{2}/g).join(":");
  const ticket = crypto.randomBytes(32).toString("hex");
  const pairing = createPairingString({
    host: "192.168.1.80",
    port: 19443,
    fingerprintSha256: fp,
    ticket,
    protocolVersion: 1,
    workspaceName: "DSH_Plugin",
  });

  assert.ok(pairing.startsWith("dshls://v1/"));
  assert.equal(pairing.includes("?"), false);
  assert.equal(pairing.includes("token="), false);

  const parsed = parsePairingString(pairing);
  assert.deepEqual(parsed, {
    host: "192.168.1.80",
    port: 19443,
    fingerprintSha256: fp,
    ticket,
    protocolVersion: 1,
    workspaceName: "DSH_Plugin",
  });

  // Reject query-string ?token= anti-pattern and wildcard hosts
  assert.throws(() => parsePairingString(`${pairing}?token=abc`), (e) => e.code === "INVALID_PAIRING_STRING");
  assert.throws(
    () =>
      createPairingString({
        host: "0.0.0.0",
        port: 19443,
        fingerprintSha256: fp,
        ticket,
      }),
    (e) => e.code === "INVALID_PAIRING_HOST"
  );
});

test("PairingAndRevocationStore stores only SHA-256 hashes, enforces single-use + TTL, and persists revocations synchronously", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshls-sec-"));
  const persistPath = path.join(tmpDir, "pairing-store.json");
  try {
    const store = new PairingAndRevocationStore({ persistPath });
    const t0 = 1_700_000_000_000;

    // 256-bit random hex ticket (64 hex chars)
    const ticket = store.createTicket({ ttlMs: 120_000, workspaceId: "ws-alpha", now: t0 });
    assert.match(ticket, /^[0-9a-f]{64}$/);

    // Plaintext ticket MUST NOT exist on disk
    const rawAfterTicket = fs.readFileSync(persistPath, "utf8");
    assert.equal(rawAfterTicket.includes(ticket), false);
    assert.equal(rawAfterTicket.includes(sha256Hex(ticket)), true);

    // Redeem valid ticket
    const redeemed = store.redeemTicket(ticket, { deviceName: "Guest-MacBook", now: t0 + 1000 });
    assert.match(redeemed.deviceToken, /^[0-9a-f]{64}$/);
    assert.equal(redeemed.deviceName, "Guest-MacBook");
    assert.equal(redeemed.workspaceId, "ws-alpha");

    // Plaintext deviceToken MUST NOT exist on disk
    const rawAfterRedeem = fs.readFileSync(persistPath, "utf8");
    assert.equal(rawAfterRedeem.includes(redeemed.deviceToken), false);
    assert.equal(rawAfterRedeem.includes(sha256Hex(redeemed.deviceToken)), true);

    // Single-use: second redeem MUST fail
    assert.throws(
      () => store.redeemTicket(ticket, { deviceName: "Attacker", now: t0 + 2000 }),
      (e) => e.code === "TICKET_ALREADY_USED"
    );

    // Expired ticket MUST fail
    const expTicket = store.createTicket({ ttlMs: 1000, workspaceId: "ws-alpha", now: t0 });
    assert.throws(
      () => store.redeemTicket(expTicket, { deviceName: "Late-Guest", now: t0 + 1001 }),
      (e) => e.code === "TICKET_EXPIRED"
    );

    // Verify token works & listDevices never exposes hashes/tokens
    const verified = store.verifyDeviceToken(redeemed.deviceToken);
    assert.equal(verified.deviceId, redeemed.deviceId);
    assert.equal(verified.tokenHash, undefined);
    assert.equal(store.verifyDeviceToken("0".repeat(64)), null);

    const devices = store.listDevices();
    assert.equal(devices.length, 1);
    assert.equal(devices[0].tokenHash, undefined);
    assert.equal(devices[0].deviceToken, undefined);
    assert.equal(devices[0].active, true);

    // Revoke persists synchronously BEFORE returning
    store.revokeDevice(redeemed.deviceId);
    assert.equal(store.verifyDeviceToken(redeemed.deviceToken), null);

    // Reload from disk proves revocation persisted
    const reloaded = new PairingAndRevocationStore({ persistPath });
    assert.equal(reloaded.verifyDeviceToken(redeemed.deviceToken), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("AtomicKillSwitch executes strict 4-step atomic order (revoke -> destroy sockets/streams -> block -> audit) in << 1s", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshls-kill-"));
  const persistPath = path.join(tmpDir, "kill-store.json");

  // Create a REAL TCP socket pair to prove real OS socket destruction
  const tcpServer = net.createServer();
  let serverSideSocket;
  const accepted = new Promise((resolve) =>
    tcpServer.once("connection", (s) => {
      serverSideSocket = s;
      resolve();
    })
  );
  await new Promise((resolve) => tcpServer.listen(0, "127.0.0.1", resolve));
  const clientSideSocket = net.connect({ host: "127.0.0.1", port: tcpServer.address().port });
  await accepted;
  const clientClosed = new Promise((resolve) => clientSideSocket.once("close", resolve));

  try {
    const store = new PairingAndRevocationStore({ persistPath });
    const t1 = store.createTicket({ workspaceId: "ws-1" });
    const d1 = store.redeemTicket(t1, { deviceName: "Guest-1" });
    const t2 = store.createTicket({ workspaceId: "ws-1" });
    const d2 = store.redeemTicket(t2, { deviceName: "Guest-2" });

    const steps = [];
    const origRevokeDevice = store.revokeDevice.bind(store);
    store.revokeDevice = (id) => {
      const res = origRevokeDevice(id);
      steps.push("1:revoke_persisted");
      return res;
    };

    const auditEvents = [];
    const killSwitch = new AtomicKillSwitch({
      store,
      auditLogger: (evt) => {
        steps.push("4:audit_logged");
        auditEvents.push(evt);
      },
    });

    // Wrap real server TCP socket to record exact destroy order while calling real socket.destroy()
    const trackedConn = {
      destroy() {
        // Verify revocation was ALREADY persisted to disk BEFORE socket destruction!
        const reloaded = new PairingAndRevocationStore({ persistPath });
        assert.equal(reloaded.verifyDeviceToken(d1.deviceToken), null);
        steps.push("2:socket_destroyed");
        serverSideSocket.destroy();
      },
    };
    const trackedUpload = {
      destroyed: false,
      destroy() {
        this.destroyed = true;
        steps.push("2:stream_destroyed");
      },
    };

    killSwitch.trackConnection(d1.deviceId, trackedConn);
    killSwitch.trackUploadStream(d1.deviceId, trackedUpload);

    const kickRes = killSwitch.kickDevice(d1.deviceId, "TEST_KICK");
    assert.equal(kickRes.revokedCount, 1);
    assert.equal(kickRes.destroyedSockets, 1);
    assert.equal(kickRes.destroyedStreams, 1);
    assert.ok(kickRes.elapsedMs < 1000, `Expected kick elapsedMs < 1000, got ${kickRes.elapsedMs}`);
    assert.equal(serverSideSocket.destroyed, true);
    assert.equal(trackedUpload.destroyed, true);
    assert.equal(killSwitch.canAcceptHandshake(d1.deviceId), false);
    assert.equal(store.verifyDeviceToken(d1.deviceToken), null);
    assert.deepEqual(steps, ["1:revoke_persisted", "2:socket_destroyed", "2:stream_destroyed", "4:audit_logged"]);

    // Wait for remote TCP peer to observe disconnect
    await clientClosed;

    // Audit event contains metadata ONLY, zero tokens/secrets
    const serializedAudit = JSON.stringify(auditEvents[0]);
    assert.equal(serializedAudit.includes(d1.deviceToken), false);
    assert.equal(auditEvents[0].action, "kick_device");
    assert.equal(auditEvents[0].deviceId, d1.deviceId);

    // Device 2 is still alive until emergencyStopAll
    assert.ok(store.verifyDeviceToken(d2.deviceToken));
    const d2Sock = { destroyed: false, destroy() { this.destroyed = true; } };
    killSwitch.trackConnection(d2.deviceId, d2Sock);
    const unusedTicket = store.createTicket({ workspaceId: "ws-1" });

    const stopRes = killSwitch.emergencyStopAll("PANIC_STOP");
    assert.equal(stopRes.revokedCount, 1);
    assert.equal(stopRes.destroyedSockets, 1);
    assert.ok(stopRes.elapsedMs < 1000);
    assert.equal(d2Sock.destroyed, true);
    assert.equal(killSwitch.isEmergencyStopped(), true);
    assert.equal(killSwitch.canAcceptHandshake("any-new-device"), false);
    assert.equal(store.verifyDeviceToken(d2.deviceToken), null);
    assert.throws(() => store.redeemTicket(unusedTicket), (e) => e.code === "TICKET_ALREADY_USED");
  } finally {
    clientSideSocket.destroy();
    await new Promise((resolve) => tcpServer.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("B01 (OPUS-01): AtomicKillSwitch tracks & destroys held-body HTTP requests, invokes active-run hooks, and supports rearm()", async () => {
  const store = new PairingAndRevocationStore();
  const ticket = store.createTicket({ workspaceId: "ws-b01" });
  const dev = store.redeemTicket(ticket, { deviceName: "Held-Body-Guest" });

  const kickedCallbacks = [];
  let emergencyCallbacks = 0;
  const killSwitch = new AtomicKillSwitch({
    store,
    onKickDevice: (id, info) => kickedCallbacks.push({ id, ...info }),
    onEmergencyStop: () => {
      emergencyCallbacks += 1;
    },
  });

  // Real HTTP server receiving a held-body POST request (exact OPUS-01 exploit shape)
  let trackedReq = null;
  let resolveReq;
  const gotReq = new Promise((r) => {
    resolveReq = r;
  });
  const server = http.createServer((req, _res) => {
    trackedReq = req;
    killSwitch.trackRequest(dev.deviceId, req);
    resolveReq();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const rawClient = net.connect({ host: "127.0.0.1", port: server.address().port });
  const rawClientClosed = new Promise((resolve) => rawClient.once("close", resolve));

  try {
    // Send headers declaring Content-Length: 100 but withhold body!
    rawClient.write(
      "POST /api/sessions/s1/prompt HTTP/1.1\r\n" +
        "Host: 127.0.0.1\r\n" +
        "Content-Type: application/json\r\n" +
        "Content-Length: 100\r\n\r\n"
    );
    await gotReq;
    assert.ok(trackedReq);

    // Kick device while HTTP body is still held back
    const kickRes = killSwitch.kickDevice(dev.deviceId, "OPUS01_HELD_BODY");
    assert.equal(kickRes.revokedCount, 1);
    assert.equal(kickRes.destroyedRequests, 1);
    assert.equal(kickRes.destroyedSockets, 1);
    assert.equal(trackedReq.destroyed || trackedReq.socket.destroyed, true);
    assert.equal(killSwitch.isDeviceKilled(dev.deviceId), true);
    assert.equal(killSwitch.isKilled(dev.deviceId), true);
    assert.equal(killSwitch.isKilled(), false);
    assert.deepEqual(kickedCallbacks, [{ id: dev.deviceId, reason: "OPUS01_HELD_BODY" }]);

    await rawClientClosed;

    // Emergency stop + rearm() / resetKillState()
    killSwitch.emergencyStopAll("STOP_NOW");
    assert.equal(killSwitch.isKilled(), true);
    assert.equal(killSwitch.isEmergencyStopped(), true);
    assert.equal(emergencyCallbacks, 1);

    killSwitch.rearm();
    assert.equal(killSwitch.isKilled(), false);
    assert.equal(killSwitch.isDeviceKilled(dev.deviceId), false);
    assert.equal(killSwitch.canAcceptHandshake("new-dev"), true);
  } finally {
    rawClient.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
});
