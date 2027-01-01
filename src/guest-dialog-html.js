/**
 * Self-contained offline HTML/CSS/JS renderers for:
 *  1. Guest Pure Chat Dialog (`renderGuestDialogHtml`)
 *  2. Host Control Panel (`renderHostControlHtml`)
 *
 * Design rules:
 *  - Zero external CDNs, zero third-party scripts/fonts, 100% offline.
 *  - Warm ivory editorial aesthetic (#FAF9F5 paper, #1F1D1A ink, #C96442 terracotta).
 *  - Strict DOM construction via textContent (never innerHTML on user/session data).
 *  - Guest UI never invokes any Guest DSH agent/session/plugin API; talks solely
 *    to the local 127.0.0.1 LiveShareClientBridge.
 */

function escapeHtmlAttr(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function safeJsonForScript(value) {
  return JSON.stringify(value ?? '')
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029')
}

const SHARED_BASE_CSS = `
:root {
  --bg: #FAF9F5;
  --bg-subtle: #F2EFE7;
  --surface: #FFFFFF;
  --ink: #1F1D1A;
  --ink-muted: #665F55;
  --line: #E3DDD1;
  --accent: #C96442;
  --accent-hover: #B15334;
  --accent-soft: #F9EAE4;
  --ok: #256B49;
  --ok-soft: #E6F4EC;
  --warn: #9A5B13;
  --warn-soft: #FDF1DF;
  --danger: #B9382C;
  --danger-hover: #962A20;
  --danger-soft: #FCEAE8;
  --host-badge: #374A60;
  --host-soft: #EAF0F6;
  --radius: 12px;
  --shadow: 0 1px 2px rgba(31, 29, 26, 0.05), 0 8px 24px rgba(31, 29, 26, 0.04);
  --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  --font-serif: Georgia, "Songti SC", "Noto Serif SC", serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  height: 100%;
  background: var(--bg);
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 14px;
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
}
button, input, textarea, select {
  font: inherit;
  color: inherit;
}
button {
  cursor: pointer;
  border: 1px solid var(--line);
  background: var(--surface);
  border-radius: 9px;
  padding: 7px 13px;
  transition: background 120ms ease, border-color 120ms ease, opacity 120ms ease;
}
button:hover:not(:disabled) {
  background: var(--bg-subtle);
}
button:disabled {
  opacity: 0.52;
  cursor: not-allowed;
}
.btn-primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #FFFFFF;
  font-weight: 600;
}
.btn-primary:hover:not(:disabled) {
  background: var(--accent-hover);
  border-color: var(--accent-hover);
}
.btn-danger {
  background: var(--danger);
  border-color: var(--danger);
  color: #FFFFFF;
  font-weight: 600;
}
.btn-danger:hover:not(:disabled) {
  background: var(--danger-hover);
  border-color: var(--danger-hover);
}
.pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--ink-muted);
}
.pill-ok { background: var(--ok-soft); border-color: #B7DFC8; color: var(--ok); }
.pill-warn { background: var(--warn-soft); border-color: #EBD1A7; color: var(--warn); }
.pill-danger { background: var(--danger-soft); border-color: #EEBCB6; color: var(--danger); }
.pill-host { background: var(--host-soft); border-color: #C7D7E7; color: var(--host-badge); }
.pill-guest { background: var(--accent-soft); border-color: #EBC3B4; color: var(--accent-hover); }
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
}
.mono { font-family: var(--font-mono); }
.muted { color: var(--ink-muted); }
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
}
`

/**
 * Renders the self-contained Guest Pure Chat Dialog UI HTML.
 * @param {{ bridgeBaseUrl?: string }} [options]
 * @returns {string}
 */
export function renderGuestDialogHtml({ bridgeBaseUrl = '' } = {}) {
  const cleanBase = String(bridgeBaseUrl || '').replace(/\/+$/, '')
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>dsh-live-share · 远端纯对话框 (Guest)</title>
  <style>
${SHARED_BASE_CSS}
.app-shell {
  display: flex;
  flex-direction: column;
  height: 100vh;
  min-height: 0;
}
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 16px;
  background: var(--surface);
  border-bottom: 1px solid var(--line);
  flex-wrap: wrap;
}
.brand-group {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}
.brand-title {
  font-family: var(--font-serif);
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.isolation-note {
  font-size: 11px;
  color: var(--ink-muted);
  background: var(--bg-subtle);
  padding: 2px 8px;
  border-radius: 999px;
}
.topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.pair-drawer {
  background: var(--bg-subtle);
  border-bottom: 1px solid var(--line);
  padding: 12px 16px;
}
.pair-drawer.hidden { display: none; }
.pair-form {
  display: grid;
  grid-template-columns: 1fr 160px auto;
  gap: 8px;
  max-width: 980px;
}
@media (max-width: 680px) {
  .pair-form { grid-template-columns: 1fr; }
}
.pair-form input {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 9px;
  padding: 8px 11px;
  outline: none;
}
.pair-form input:focus {
  border-color: var(--accent);
}
.pair-feedback {
  margin-top: 8px;
  font-size: 12px;
  min-height: 18px;
}
.pair-feedback.error { color: var(--danger); }
.pair-feedback.ok { color: var(--ok); }
.workspace-body {
  display: grid;
  grid-template-columns: 248px 1fr;
  flex: 1 1 auto;
  min-height: 0;
}
@media (max-width: 720px) {
  .workspace-body {
    grid-template-columns: 1fr;
    grid-template-rows: 160px 1fr;
  }
}
.sessions-rail {
  border-right: 1px solid var(--line);
  background: var(--bg-subtle);
  display: flex;
  flex-direction: column;
  min-height: 0;
}
@media (max-width: 720px) {
  .sessions-rail {
    border-right: 0;
    border-bottom: 1px solid var(--line);
  }
}
.rail-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--line);
}
.rail-title {
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--ink-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.session-list {
  list-style: none;
  margin: 0;
  padding: 8px;
  overflow-y: auto;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.session-item {
  width: 100%;
  text-align: left;
  padding: 9px 10px;
  border-radius: 10px;
  border: 1px solid transparent;
  background: transparent;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.session-item:hover {
  background: rgba(255, 255, 255, 0.7);
  border-color: var(--line);
}
.session-item.active {
  background: var(--surface);
  border-color: var(--accent);
  box-shadow: var(--shadow);
}
.session-item-title {
  font-weight: 600;
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.session-item-meta {
  font-size: 11px;
  color: var(--ink-muted);
  display: flex;
  justify-content: space-between;
  gap: 6px;
}
.chat-pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--bg);
}
.chat-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 18px;
  border-bottom: 1px solid var(--line);
  background: rgba(255, 255, 255, 0.72);
}
.chat-header-title {
  font-family: var(--font-serif);
  font-size: 15px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-header-meta {
  font-size: 12px;
  color: var(--ink-muted);
  display: flex;
  align-items: center;
  gap: 8px;
}
.message-feed {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.empty-state {
  margin: auto;
  max-width: 440px;
  text-align: center;
  padding: 28px 22px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}
.empty-state h2 {
  margin: 0 0 8px;
  font-family: var(--font-serif);
  font-size: 17px;
}
.empty-state p {
  margin: 0;
  color: var(--ink-muted);
  font-size: 13px;
}
.msg-card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 12px 14px;
  box-shadow: var(--shadow);
  max-width: 860px;
  width: 100%;
}
.msg-card.from-guest {
  border-left: 3px solid var(--accent);
}
.msg-card.from-host {
  border-left: 3px solid var(--host-badge);
}
.msg-card.is-live {
  border-style: dashed;
  border-color: var(--accent);
  background: #FFFCFA;
}
.msg-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
  flex-wrap: wrap;
}
.msg-head-left {
  display: flex;
  align-items: center;
  gap: 7px;
}
.msg-body {
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 14px;
}
.msg-attachments {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px;
}
.att-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--bg-subtle);
  font-size: 12px;
  text-decoration: none;
  color: var(--ink);
}
.att-chip:hover {
  border-color: var(--accent);
}
.att-preview-img {
  display: block;
  max-width: 280px;
  max-height: 200px;
  border-radius: 8px;
  border: 1px solid var(--line);
  margin-top: 6px;
  object-fit: contain;
  background: var(--bg-subtle);
}
.composer-wrap {
  padding: 12px 16px 14px;
  border-top: 1px solid var(--line);
  background: var(--surface);
}
.pending-uploads {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}
.pending-uploads:empty { display: none; }
.composer-box {
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--bg);
  padding: 8px 10px;
  transition: border-color 120ms ease;
}
.composer-box.drag-over {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.composer-box textarea {
  width: 100%;
  min-height: 58px;
  max-height: 180px;
  border: 0;
  outline: none;
  resize: vertical;
  background: transparent;
}
.composer-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 8px;
  flex-wrap: wrap;
}
.composer-left, .composer-right {
  display: flex;
  align-items: center;
  gap: 8px;
}
.upload-status {
  font-size: 12px;
  color: var(--ink-muted);
}
  </style>
</head>
<body data-bridge-base="${escapeHtmlAttr(cleanBase)}">
  <div class="app-shell">
    <header class="topbar">
      <div class="brand-group">
        <span class="brand-title">dsh-live-share</span>
        <span class="isolation-note">独立纯对话框 · 零本机 Agent/插件触发</span>
      </div>
      <div class="topbar-right">
        <span id="conn-pill" class="pill"><span class="dot"></span><span id="conn-label">初始化中…</span></span>
        <button id="toggle-pair-btn" type="button">配对设置</button>
      </div>
    </header>

    <section id="pair-drawer" class="pair-drawer">
      <form id="pair-form" class="pair-form" autocomplete="off">
        <input id="pair-input" type="text" placeholder="粘贴 Host 一次性配对串 dshls://v1/..." aria-label="配对串" />
        <input id="device-name-input" type="text" value="Guest-PC" placeholder="本机设备名" aria-label="设备名" />
        <button id="pair-submit-btn" class="btn-primary" type="submit">配对并连接</button>
      </form>
      <div id="pair-feedback" class="pair-feedback" role="status"></div>
    </section>

    <main class="workspace-body">
      <aside class="sessions-rail" aria-label="共享工作区会话列表">
        <div class="rail-header">
          <span id="workspace-title" class="rail-title">未连接工作区</span>
          <button id="new-session-btn" type="button" disabled>+ 新建会话</button>
        </div>
        <ul id="session-list" class="session-list"></ul>
      </aside>

      <section class="chat-pane" aria-label="实时对话区">
        <div class="chat-header">
          <div id="active-session-title" class="chat-header-title">请选择或新建会话</div>
          <div class="chat-header-meta">
            <span id="active-session-seq" class="mono">seq -</span>
            <span id="active-session-status" class="pill">idle</span>
          </div>
        </div>

        <div id="message-feed" class="message-feed">
          <div class="empty-state">
            <h2>欢迎进入远端实时共享对话框</h2>
            <p>粘贴 Host 电脑生成的 256-bit 一次性配对串后，该工作区下的全部历史与新建会话将自动实时同步至此。本面板不触碰您的本地工作区、本地 Agent 或其他已装插件。</p>
          </div>
        </div>

        <div class="composer-wrap">
          <div id="pending-uploads" class="pending-uploads"></div>
          <div id="composer-box" class="composer-box">
            <textarea id="prompt-input" placeholder="输入消息、粘贴截图 (Ctrl+V)，或拖拽文件到此处（全部落盘保留在 Host 收件箱）…" disabled></textarea>
            <div class="composer-actions">
              <div class="composer-left">
                <label class="sr-only" for="file-input">上传图片或文件</label>
                <input id="file-input" type="file" multiple hidden />
                <button id="pick-file-btn" type="button" disabled>上传图片/文件</button>
                <span id="upload-status" class="upload-status"></span>
              </div>
              <div class="composer-right">
                <button id="disconnect-btn" type="button" disabled>断开</button>
                <button id="reconnect-btn" type="button" disabled>重连</button>
                <button id="unpair-btn" type="button" disabled>解绑</button>
                <button id="cancel-btn" type="button" disabled>打断 / 停止</button>
                <button id="send-btn" class="btn-primary" type="button" disabled>发送</button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  </div>

  <script>
(() => {
  'use strict';
  const BASE = ${safeJsonForScript(cleanBase)};
  const state = {
    status: null,
    sessions: [],
    activeSessionId: '',
    eventsBySession: new Map(),
    liveChunkBySession: new Map(),
    pendingAttachments: [],
    sse: null,
  };

  const el = {
    connPill: document.getElementById('conn-pill'),
    connLabel: document.getElementById('conn-label'),
    togglePairBtn: document.getElementById('toggle-pair-btn'),
    pairDrawer: document.getElementById('pair-drawer'),
    pairForm: document.getElementById('pair-form'),
    pairInput: document.getElementById('pair-input'),
    deviceNameInput: document.getElementById('device-name-input'),
    pairSubmitBtn: document.getElementById('pair-submit-btn'),
    pairFeedback: document.getElementById('pair-feedback'),
    workspaceTitle: document.getElementById('workspace-title'),
    newSessionBtn: document.getElementById('new-session-btn'),
    sessionList: document.getElementById('session-list'),
    activeSessionTitle: document.getElementById('active-session-title'),
    activeSessionSeq: document.getElementById('active-session-seq'),
    activeSessionStatus: document.getElementById('active-session-status'),
    messageFeed: document.getElementById('message-feed'),
    pendingUploads: document.getElementById('pending-uploads'),
    composerBox: document.getElementById('composer-box'),
    promptInput: document.getElementById('prompt-input'),
    fileInput: document.getElementById('file-input'),
    pickFileBtn: document.getElementById('pick-file-btn'),
    uploadStatus: document.getElementById('upload-status'),
    cancelBtn: document.getElementById('cancel-btn'),
    disconnectBtn: document.getElementById('disconnect-btn'),
    reconnectBtn: document.getElementById('reconnect-btn'),
    unpairBtn: document.getElementById('unpair-btn'),
    sendBtn: document.getElementById('send-btn'),
  };

  function makeClientMsgId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return 'gm_' + window.crypto.randomUUID();
    }
    return 'gm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
  }

  async function apiJson(path, options = {}) {
    const res = await fetch(BASE + path, {
      cache: 'no-store',
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    const text = await res.text();
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch { body = { error: text }; }
    if (!res.ok) {
      const err = new Error(body.message || body.error || ('HTTP ' + res.status));
      err.code = body.code || body.error || 'HTTP_ERROR';
      err.status = res.status;
      throw err;
    }
    return body;
  }

  function setConnPill(kind, text) {
    el.connPill.className = 'pill' + (kind ? ' pill-' + kind : '');
    el.connLabel.textContent = text;
  }

  function updateControlsEnabled() {
    const connected = Boolean(state.status && state.status.connected);
    const hasSession = Boolean(connected && state.activeSessionId);
    el.newSessionBtn.disabled = !connected;
    el.promptInput.disabled = !hasSession;
    el.pickFileBtn.disabled = !hasSession;
    el.sendBtn.disabled = !hasSession;
    el.cancelBtn.disabled = !hasSession;
    const paired = Boolean(state.status && state.status.paired);
    el.disconnectBtn.disabled = !connected;
    el.reconnectBtn.disabled = !paired || connected;
    el.unpairBtn.disabled = !paired;
  }

  function renderStatus(st) {
    state.status = st;
    if (st && st.connected) {
      setConnPill('ok', '已连接 · ' + (st.workspaceName || st.workspaceId || 'Workspace') + ' (TOFU-TLS)');
      el.workspaceTitle.textContent = (st.workspaceName || st.workspaceId || '共享工作区');
      el.pairDrawer.classList.add('hidden');
    } else if (st && st.reconnecting) {
      setConnPill('warn', '断线重连中 · 自动按 seq 补洞…');
    } else if (st && st.revoked) {
      setConnPill('danger', '连接已停止（被 Host 急停或踢出）');
      el.pairDrawer.classList.remove('hidden');
    } else if (st && st.paired) {
      setConnPill('warn', '已配对 · 正在连接 Host…');
    } else {
      setConnPill('', '未配对');
      el.pairDrawer.classList.remove('hidden');
    }
    updateControlsEnabled();
  }

  function renderSessions() {
    el.sessionList.textContent = '';
    if (!state.sessions.length) {
      const li = document.createElement('li');
      li.className = 'muted';
      li.style.padding = '12px 8px';
      li.style.fontSize = '12px';
      li.textContent = state.status && state.status.connected ? '当前工作区暂无会话，点击上方新建。' : '配对后将自动同步工作区全部会话。';
      el.sessionList.appendChild(li);
      return;
    }
    for (const s of state.sessions) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'session-item' + (s.sessionId === state.activeSessionId ? ' active' : '');
      btn.dataset.sessionId = s.sessionId;
      const title = document.createElement('div');
      title.className = 'session-item-title';
      title.textContent = s.title || s.sessionId;
      const meta = document.createElement('div');
      meta.className = 'session-item-meta';
      const stSpan = document.createElement('span');
      stSpan.textContent = s.status || 'idle';
      const seqSpan = document.createElement('span');
      seqSpan.className = 'mono';
      seqSpan.textContent = 'seq ' + (s.lastSeq ?? 0);
      meta.appendChild(stSpan);
      meta.appendChild(seqSpan);
      btn.appendChild(title);
      btn.appendChild(meta);
      btn.addEventListener('click', () => selectSession(s.sessionId));
      li.appendChild(btn);
      el.sessionList.appendChild(li);
    }
  }

  function renderAttachmentNodes(container, attachments) {
    if (!Array.isArray(attachments) || !attachments.length) return;
    const wrap = document.createElement('div');
    wrap.className = 'msg-attachments';
    for (const att of attachments) {
      const a = document.createElement('a');
      a.className = 'att-chip';
      a.href = BASE + '/local/attachments/' + encodeURIComponent(att.id);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = (att.safeOriginalName || att.name || att.id) + (att.relativePath ? ' (' + att.relativePath + ')' : '');
      wrap.appendChild(a);
      const kind = String(att.detectedKind || att.mime || '').toLowerCase();
      if (kind === 'png' || kind === 'jpeg' || kind === 'gif' || kind === 'webp' || kind.startsWith('image/png') || kind.startsWith('image/jpeg') || kind.startsWith('image/gif') || kind.startsWith('image/webp')) {
        const img = document.createElement('img');
        img.className = 'att-preview-img';
        img.alt = att.safeOriginalName || att.name || 'image';
        img.src = BASE + '/local/attachments/' + encodeURIComponent(att.id);
        wrap.appendChild(img);
      }
    }
    container.appendChild(wrap);
  }

  function renderMessages() {
    const sid = state.activeSessionId;
    const session = state.sessions.find((s) => s.sessionId === sid);
    if (!session) {
      el.activeSessionTitle.textContent = '请选择或新建会话';
      el.activeSessionSeq.textContent = 'seq -';
      el.activeSessionStatus.textContent = 'idle';
      el.activeSessionStatus.className = 'pill';
      return;
    }
    el.activeSessionTitle.textContent = session.title || session.sessionId;
    const events = state.eventsBySession.get(sid) || [];
    const lastSeq = events.length ? events[events.length - 1].seq : (session.lastSeq || 0);
    el.activeSessionSeq.textContent = 'seq ' + lastSeq;
    el.activeSessionStatus.textContent = session.status || 'idle';
    el.activeSessionStatus.className = 'pill' + (session.status === 'running' ? ' pill-warn' : '');

    el.messageFeed.textContent = '';
    if (!events.length && !state.liveChunkBySession.get(sid)) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const h2 = document.createElement('h2');
      h2.textContent = '会话已同步，暂无消息';
      const p = document.createElement('p');
      p.textContent = '直接发送文本、粘贴截图或上传文件；指令将在 Host 侧以同等权限执行。';
      empty.appendChild(h2);
      empty.appendChild(p);
      el.messageFeed.appendChild(empty);
      return;
    }

    for (const evt of events) {
      const card = document.createElement('article');
      const origin = evt.provenance || (evt.role === 'user' ? 'Host' : 'Host');
      card.className = 'msg-card ' + (origin === 'Guest' ? 'from-guest' : 'from-host');
      const head = document.createElement('div');
      head.className = 'msg-head';
      const left = document.createElement('div');
      left.className = 'msg-head-left';

      const prov = document.createElement('span');
      prov.className = 'pill ' + (origin === 'Guest' ? 'pill-guest' : 'pill-host');
      prov.textContent = origin === 'Guest'
        ? ('[Guest]' + (evt.deviceName ? ' ' + evt.deviceName : ''))
        : '[Host]';
      left.appendChild(prov);

      const roleTag = document.createElement('span');
      roleTag.className = 'pill';
      roleTag.textContent = evt.kind || evt.role || 'event';
      left.appendChild(roleTag);

      if (evt.outcome === 'TOOL_OUTCOME_UNKNOWN') {
        const warn = document.createElement('span');
        warn.className = 'pill pill-warn';
        warn.textContent = 'TOOL_OUTCOME_UNKNOWN';
        left.appendChild(warn);
      }

      const seqSpan = document.createElement('span');
      seqSpan.className = 'mono muted';
      seqSpan.style.fontSize = '11px';
      seqSpan.textContent = '#' + evt.seq;
      head.appendChild(left);
      head.appendChild(seqSpan);

      const body = document.createElement('div');
      body.className = 'msg-body';
      body.textContent = evt.text || (evt.toolResult ? JSON.stringify(evt.toolResult, null, 2) : '');
      card.appendChild(head);
      card.appendChild(body);
      renderAttachmentNodes(card, evt.attachments);
      el.messageFeed.appendChild(card);
    }

    const liveText = state.liveChunkBySession.get(sid);
    if (liveText) {
      const card = document.createElement('article');
      card.className = 'msg-card from-host is-live';
      const head = document.createElement('div');
      head.className = 'msg-head';
      const badge = document.createElement('span');
      badge.className = 'pill pill-warn';
      badge.textContent = 'Host 流式输出中…';
      head.appendChild(badge);
      const body = document.createElement('div');
      body.className = 'msg-body';
      body.textContent = liveText;
      card.appendChild(head);
      card.appendChild(body);
      el.messageFeed.appendChild(card);
    }

    el.messageFeed.scrollTop = el.messageFeed.scrollHeight;
  }

  function renderPendingAttachments() {
    el.pendingUploads.textContent = '';
    state.pendingAttachments.forEach((att, idx) => {
      const chip = document.createElement('span');
      chip.className = 'att-chip';
      const label = document.createElement('span');
      label.textContent = (att.safeOriginalName || att.id) + ' · Host已落盘';
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '×';
      rm.style.padding = '0 6px';
      rm.addEventListener('click', () => {
        state.pendingAttachments.splice(idx, 1);
        renderPendingAttachments();
      });
      chip.appendChild(label);
      chip.appendChild(rm);
      el.pendingUploads.appendChild(chip);
    });
  }

  function mergeDurableEvent(sid, evt) {
    if (!sid || !evt || typeof evt.seq !== 'number') return;
    const list = state.eventsBySession.get(sid) || [];
    if (list.some((x) => x.seq === evt.seq)) return;
    list.push(evt);
    list.sort((a, b) => a.seq - b.seq);
    state.eventsBySession.set(sid, list);
    if (evt.role === 'assistant' || evt.kind === 'assistant_message' || evt.kind === 'cancelled') {
      state.liveChunkBySession.delete(sid);
    }
    const sess = state.sessions.find((s) => s.sessionId === sid);
    if (sess) {
      sess.lastSeq = Math.max(sess.lastSeq || 0, evt.seq);
      if (evt.sessionStatus) sess.status = evt.sessionStatus;
    }
  }

  async function loadSessions() {
    const data = await apiJson('/local/sessions');
    state.sessions = Array.isArray(data.sessions) ? data.sessions : [];
    if (!state.activeSessionId && state.sessions.length) {
      state.activeSessionId = state.sessions[0].sessionId;
    }
    renderSessions();
    updateControlsEnabled();
    if (state.activeSessionId) {
      await loadSessionEvents(state.activeSessionId);
    }
  }

  async function loadSessionEvents(sid) {
    const data = await apiJson('/local/sessions/' + encodeURIComponent(sid) + '/events?afterSeq=0&limit=500');
    const events = Array.isArray(data.events) ? data.events : [];
    state.eventsBySession.set(sid, events);
    renderMessages();
  }

  async function selectSession(sid) {
    state.activeSessionId = sid;
    renderSessions();
    updateControlsEnabled();
    await loadSessionEvents(sid);
  }

  async function uploadFile(file) {
    if (!state.activeSessionId || !file) return;
    el.uploadStatus.textContent = '正在安全上传至 Host：' + file.name + '…';
    try {
      const buf = await file.arrayBuffer();
      const res = await fetch(BASE + '/local/sessions/' + encodeURIComponent(state.activeSessionId) + '/upload', {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'x-dshls-filename': encodeURIComponent(file.name || 'upload.bin'),
          'x-file-name': encodeURIComponent(file.name || 'upload.bin'),
        },
        body: buf,
      });
      const receipt = await res.json();
      if (!res.ok) {
        throw new Error(receipt.message || receipt.error || ('HTTP ' + res.status));
      }
      state.pendingAttachments.push(receipt);
      renderPendingAttachments();
      el.uploadStatus.textContent = '已落盘 Host：' + (receipt.relativePath || receipt.safeOriginalName);
    } catch (err) {
      el.uploadStatus.textContent = '上传被拒绝：' + err.message;
    }
  }

  async function sendCurrentPrompt() {
    const sid = state.activeSessionId;
    if (!sid) return;
    const text = el.promptInput.value.trim();
    if (!text && !state.pendingAttachments.length) return;
    const clientMsgId = makeClientMsgId();
    const attachments = state.pendingAttachments.map((a) => ({ id: a.id }));
    try {
      await apiJson('/local/sessions/' + encodeURIComponent(sid) + '/prompt', {
        method: 'POST',
        body: JSON.stringify({ text, clientMsgId, attachments }),
      });
      // P1-3: clear input only after the host accepted the prompt, so failures never lose user text.
      el.promptInput.value = '';
      state.pendingAttachments = [];
      renderPendingAttachments();
      el.uploadStatus.textContent = '';
    } catch (err) {
      el.uploadStatus.textContent = '发送失败：' + err.message;
    }
  }

  function connectSse() {
    if (state.sse) state.sse.close();
    const es = new EventSource(BASE + '/local/stream');
    state.sse = es;
    es.addEventListener('status', (ev) => {
      try {
        const st = JSON.parse(ev.data);
        const wasConnected = Boolean(state.status && state.status.connected);
        renderStatus(st);
        if (st.connected && !wasConnected) {
          loadSessions().catch(() => {});
        }
      } catch {}
    });
    es.addEventListener('session/added', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        const s = msg.session || msg;
        if (!s || !s.sessionId) return;
        const idx = state.sessions.findIndex((x) => x.sessionId === s.sessionId);
        if (idx >= 0) state.sessions[idx] = { ...state.sessions[idx], ...s };
        else state.sessions.push(s);
        if (!state.activeSessionId) state.activeSessionId = s.sessionId;
        renderSessions();
        updateControlsEnabled();
      } catch {}
    });
    es.addEventListener('session/event', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        const sid = msg.sessionId || (msg.event && msg.event.sessionId);
        const evt = msg.event || msg;
        mergeDurableEvent(sid, evt);
        renderSessions();
        if (sid === state.activeSessionId) renderMessages();
      } catch {}
    });
    es.addEventListener('assistant/live-chunk', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        const sid = msg.sessionId;
        if (!sid) return;
        const prev = state.liveChunkBySession.get(sid) || '';
        state.liveChunkBySession.set(sid, msg.reset ? (msg.delta || '') : (prev + (msg.delta || '')));
        if (sid === state.activeSessionId) renderMessages();
      } catch {}
    });
    es.addEventListener('revoked', () => {
      renderStatus({ ...(state.status || {}), connected: false, revoked: true });
    });
  }

  el.togglePairBtn.addEventListener('click', () => {
    el.pairDrawer.classList.toggle('hidden');
  });

  el.pairForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const pairingString = el.pairInput.value.trim();
    const deviceName = el.deviceNameInput.value.trim() || 'Guest-PC';
    if (!pairingString) {
      el.pairFeedback.className = 'pair-feedback error';
      el.pairFeedback.textContent = '请先粘贴 Host 生成的 dshls://v1/... 配对串。';
      return;
    }
    el.pairSubmitBtn.disabled = true;
    el.pairFeedback.className = 'pair-feedback';
    el.pairFeedback.textContent = '正在通过 TOFU-TLS 校验指纹并兑换一次性票据…';
    try {
      const res = await apiJson('/local/pair', {
        method: 'POST',
        body: JSON.stringify({ pairingString, deviceName }),
      });
      el.pairInput.value = '';
      el.pairFeedback.className = 'pair-feedback ok';
      el.pairFeedback.textContent = '配对成功：已绑定设备 ' + res.deviceId + '（后续将自动无感续连）。';
      const st = await apiJson('/local/status');
      renderStatus(st);
      await loadSessions();
    } catch (err) {
      el.pairFeedback.className = 'pair-feedback error';
      el.pairFeedback.textContent = '配对失败（' + (err.code || 'ERROR') + '）：' + err.message;
    } finally {
      el.pairSubmitBtn.disabled = false;
    }
  });

  el.newSessionBtn.addEventListener('click', async () => {
    const title = '远端协作会话 ' + (state.sessions.length + 1);
    try {
      const created = await apiJson('/local/sessions', {
        method: 'POST',
        body: JSON.stringify({ title }),
      });
      const s = created.session || created;
      if (s && s.sessionId) {
        if (!state.sessions.some((x) => x.sessionId === s.sessionId)) {
          state.sessions.push(s);
        }
        await selectSession(s.sessionId);
      }
    } catch (err) {
      el.uploadStatus.textContent = '新建会话失败：' + err.message;
    }
  });

  el.disconnectBtn.addEventListener('click', async () => {
    try { await apiJson('/local/disconnect', { method: 'POST', body: '{}' }) } catch (err) { el.uploadStatus.textContent = '断开失败：' + err.message; }
  });
  el.reconnectBtn.addEventListener('click', async () => {
    try { await apiJson('/local/reconnect', { method: 'POST', body: '{}' }) } catch (err) { el.uploadStatus.textContent = '重连失败：' + err.message; }
  });
  el.unpairBtn.addEventListener('click', async () => {
    try {
      await apiJson('/local/unpair', { method: 'POST', body: '{}' });
      state.sessions = [];
      state.activeSessionId = null;
      state.messagesBySession = {};
      renderSessions();
      renderMessages();
      updateControlsEnabled();
    } catch (err) { el.uploadStatus.textContent = '解绑失败：' + err.message; }
  });

  el.sendBtn.addEventListener('click', sendCurrentPrompt);
  el.promptInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      sendCurrentPrompt();
    }
  });

  el.cancelBtn.addEventListener('click', async () => {
    if (!state.activeSessionId) return;
    try {
      await apiJson('/local/sessions/' + encodeURIComponent(state.activeSessionId) + '/cancel', {
        method: 'POST',
        body: JSON.stringify({}),
      });
    } catch (err) {
      el.uploadStatus.textContent = '打断失败：' + err.message;
    }
  });

  el.pickFileBtn.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', async () => {
    const files = Array.from(el.fileInput.files || []);
    el.fileInput.value = '';
    for (const f of files) await uploadFile(f);
  });

  el.promptInput.addEventListener('paste', async (ev) => {
    const items = ev.clipboardData && ev.clipboardData.items ? Array.from(ev.clipboardData.items) : [];
    for (const item of items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) await uploadFile(f);
      }
    }
  });

  el.composerBox.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    el.composerBox.classList.add('drag-over');
  });
  el.composerBox.addEventListener('dragleave', () => {
    el.composerBox.classList.remove('drag-over');
  });
  el.composerBox.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    el.composerBox.classList.remove('drag-over');
    const files = ev.dataTransfer && ev.dataTransfer.files ? Array.from(ev.dataTransfer.files) : [];
    for (const f of files) await uploadFile(f);
  });

  (async function init() {
    connectSse();
    try {
      const st = await apiJson('/local/status');
      renderStatus(st);
      if (st.connected) {
        await loadSessions();
      }
    } catch {
      setConnPill('danger', '本地回环桥未响应');
    }
  })();
})();
  </script>
</body>
</html>
`
}

/**
 * Renders the self-contained Host Control Panel UI HTML.
 * @param {{ hostControlBaseUrl?: string }} [options]
 * @returns {string}
 */
export function renderHostControlHtml({ hostControlBaseUrl = '' } = {}) {
  const cleanBase = String(hostControlBaseUrl || '').replace(/\/+$/, '')
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>dsh-live-share · Host 共享控制台</title>
  <style>
${SHARED_BASE_CSS}
.host-page {
  max-width: 920px;
  width: 100%;
  margin: 0 auto;
  padding: 20px 18px 36px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  overflow-x: hidden;
}
.hero-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.hero-title {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 20px;
}
.warning-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 16px;
  border-radius: var(--radius);
  border: 1px solid #E8C38E;
  background: var(--warn-soft);
  color: var(--warn);
}
.warning-banner strong {
  font-size: 14px;
}
.card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 16px;
  box-shadow: var(--shadow);
  min-width: 0;
  max-width: 100%;
}
.card h2 {
  margin: 0 0 10px;
  font-family: var(--font-serif);
  font-size: 15px;
}
.kv-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 10px;
}
.kv-box {
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: 9px;
  padding: 9px 11px;
  min-width: 0;
}
.kv-label {
  font-size: 11px;
  color: var(--ink-muted);
}
.kv-val {
  font-size: 13px;
  font-weight: 600;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
select, input[type="text"] {
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: 9px;
  padding: 7px 10px;
  max-width: 100%;
}
#advertise-host-input {
  flex: 1 1 240px;
  min-width: 240px;
}
.pairing-layout {
  margin-top: 10px;
  display: flex;
  align-items: flex-start;
  gap: 14px;
  flex-wrap: wrap;
}
.pairing-box {
  flex: 1 1 260px;
  min-width: 0;
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px dashed var(--accent);
  background: #FFFCFA;
  overflow-wrap: anywhere;
  word-break: break-all;
  font-size: 12px;
}
.pairing-qr-card {
  flex: none;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: #FFFFFF;
  text-align: center;
}
.pairing-qr-caption {
  font-size: 10px;
  color: var(--ink-muted);
  margin-top: 4px;
}
.device-list, .audit-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.device-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg);
  flex-wrap: wrap;
}
.audit-row {
  font-size: 12px;
  padding: 6px 9px;
  border-radius: 8px;
  background: var(--bg);
  border: 1px solid var(--line);
  max-width: 100%;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.kill-card {
  border-color: #EBB5AF;
  background: #FFF9F8;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
}
  </style>
</head>
<body data-control-base="${escapeHtmlAttr(cleanBase)}">
  <div class="host-page">
    <div class="hero-bar">
      <h1 class="hero-title">dsh-live-share · Host 共享控制台</h1>
      <span id="host-state-pill" class="pill"><span class="dot"></span><span id="host-state-label">加载中…</span></span>
    </div>

    <div id="equal-perm-banner" class="warning-banner" role="alert">
      <div>
        <strong id="equal-perm-badge">同等权限共享模式</strong>
        <div id="equal-perm-detail" style="font-size:12px;">已配对 Guest 设备与本机享有同等会话与工具触发权限（可读写工作区、执行命令与调用 Host 已装插件）。</div>
      </div>
      <span id="connected-count-pill" class="pill pill-warn">0 台设备在线</span>
    </div>

    <section class="card">
      <h2>当前共享状态与网卡绑定（严禁 0.0.0.0 / ::）</h2>
      <div class="kv-grid">
        <div class="kv-box"><div class="kv-label">共享工作区</div><div id="kv-workspace" class="kv-val">-</div></div>
        <div class="kv-box"><div class="kv-label">监听地址（具体网卡 IP）</div><div id="kv-endpoint" class="kv-val mono">-</div></div>
        <div class="kv-box"><div class="kv-label">TOFU-TLS 证书指纹 (SHA-256)</div><div id="kv-fingerprint" class="kv-val mono">-</div></div>
        <div class="kv-box"><div class="kv-label">上传隔离收件箱</div><div id="kv-inbox" class="kv-val mono">-</div></div>
      </div>
      <div class="row" style="margin-top:12px;">
        <label for="workspace-select" class="muted" style="font-size:12px;">共享工作区（DSH Workspace）：</label>
        <select id="workspace-select" aria-label="选择共享工作区"></select>
        <button id="workspace-apply-btn" type="button">切换到此处工作区</button>
      </div>
      <div class="row" style="margin-top:12px;">
        <label for="interface-select" class="muted" style="font-size:12px;">本机候选具体网卡：</label>
        <select id="interface-select" aria-label="本机候选具体网卡"></select>
        <button id="rebind-btn" type="button">切换绑定此网卡</button>
        <input id="advertise-host-input" type="text" placeholder="可选：覆盖为自有公网/隧道 IP 或域名" aria-label="可选入口地址" />
      </div>
    </section>

    <section class="card">
      <h2>256-bit 一次性配对串（有效期 120s · 兑换即废）</h2>
      <div class="row">
        <button id="create-pair-btn" class="btn-primary" type="button">生成一次性配对串</button>
        <button id="copy-pair-btn" type="button" disabled>一键复制配对串</button>
        <span id="pair-meta" class="muted" style="font-size:12px;"></span>
      </div>
      <div class="pairing-layout">
        <div id="pairing-output" class="pairing-box mono">尚未生成配对串</div>
        <div id="pairing-fingerprint-card" class="pairing-qr-card" hidden>
          <div class="pairing-qr-caption">在 Guest 端核对证书指纹（SHA-256）</div>
          <div id="pairing-fingerprint-value" class="mono" style="font-size:11px;overflow-wrap:anywhere;"></div>
        </div>
      </div>
    </section>

    <section class="card">
      <h2>已配对与在线 Guest 设备</h2>
      <ul id="device-list" class="device-list"></ul>
    </section>

    <section class="card kill-card">
      <div>
        <h2 style="color:var(--danger);margin-bottom:4px;">原子一键急停</h2>
        <div class="muted" style="font-size:12px;">严格按四步执行：先落盘吊销全部设备令牌 → 同步强杀所有存量 WebSocket、HTTP 请求与在途上传流 → 阻断新连入 → 写入审计日志。</div>
        <div id="kill-result" class="mono" style="font-size:12px;margin-top:6px;"></div>
      </div>
      <div class="row">
        <button id="restart-share-btn" type="button" hidden>恢复共享</button>
        <button id="emergency-stop-btn" class="btn-danger" type="button">一键急停（停止共享）</button>
      </div>
    </section>

    <section class="card">
      <h2>最近本地审计记录（仅元数据，无聊天正文）</h2>
      <ul id="audit-list" class="audit-list"></ul>
    </section>
  </div>

  <script>
(() => {
  'use strict';
  const BASE = ${safeJsonForScript(cleanBase)};
  let latestPairing = '';

  const el = {
    statePill: document.getElementById('host-state-pill'),
    stateLabel: document.getElementById('host-state-label'),
    equalBadge: document.getElementById('equal-perm-badge'),
    connectedCountPill: document.getElementById('connected-count-pill'),
    kvWorkspace: document.getElementById('kv-workspace'),
    kvEndpoint: document.getElementById('kv-endpoint'),
    kvFingerprint: document.getElementById('kv-fingerprint'),
    kvInbox: document.getElementById('kv-inbox'),
    workspaceSelect: document.getElementById('workspace-select'),
    workspaceApplyBtn: document.getElementById('workspace-apply-btn'),
    ifaceSelect: document.getElementById('interface-select'),
    rebindBtn: document.getElementById('rebind-btn'),
    advHostInput: document.getElementById('advertise-host-input'),
    createPairBtn: document.getElementById('create-pair-btn'),
    copyPairBtn: document.getElementById('copy-pair-btn'),
    pairMeta: document.getElementById('pair-meta'),
    pairOut: document.getElementById('pairing-output'),
    pairFingerprintCard: document.getElementById('pairing-fingerprint-card'),
    pairFingerprintValue: document.getElementById('pairing-fingerprint-value'),
    deviceList: document.getElementById('device-list'),
    restartShareBtn: document.getElementById('restart-share-btn'),
    emergencyStopBtn: document.getElementById('emergency-stop-btn'),
    killResult: document.getElementById('kill-result'),
    auditList: document.getElementById('audit-list'),
  };

  function formatTimestamp(ts) {
    if (ts === null || ts === undefined || ts === '') return '-';
    const d = typeof ts === 'number' ? new Date(ts) : new Date(String(ts));
    if (Number.isNaN(d.getTime())) return String(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  async function api(path, options = {}) {
    const res = await fetch(BASE + path, {
      cache: 'no-store',
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || body.error || ('HTTP ' + res.status));
    return body;
  }

  async function refresh() {
    const [st, ifaces, audit, wss] = await Promise.all([
      api('/control/status'),
      api('/control/interfaces'),
      api('/control/audit'),
      api('/control/workspaces').catch(() => ({ workspaces: [] })),
    ]);

    if (st.killed) {
      el.statePill.className = 'pill pill-danger';
      el.stateLabel.textContent = '已急停（全部令牌已吊销）';
      el.restartShareBtn.hidden = false;
      el.emergencyStopBtn.disabled = true;
    } else if (st.listening) {
      el.statePill.className = 'pill pill-ok';
      el.stateLabel.textContent = '共享运行中 · v' + st.protocolVersion;
      el.restartShareBtn.hidden = true;
      el.emergencyStopBtn.disabled = false;
    } else {
      el.statePill.className = 'pill';
      el.stateLabel.textContent = '未启动';
      el.restartShareBtn.hidden = false;
    }

    const activeCount = Number(st.activeSocketCount || 0);
    el.connectedCountPill.textContent = activeCount + ' 条活跃连接';
    el.equalBadge.textContent = activeCount > 0 ? '同等权限已连入' : '同等权限共享待命';
    el.connectedCountPill.className = activeCount > 0 ? 'pill pill-danger' : 'pill pill-warn';

    el.kvWorkspace.textContent = (st.workspaceName || st.workspaceId || '-') + ' (' + (st.sessionCount ?? 0) + ' 个会话)';
    el.kvEndpoint.textContent = st.host + ':' + st.port;
    el.kvFingerprint.textContent = st.fingerprintSha256 || '-';
    el.kvInbox.textContent = st.inboxSubdir || '.dsh-live-inbox';

    if (el.workspaceSelect) {
      const currentWs = el.workspaceSelect.value;
      el.workspaceSelect.textContent = '';
      const list = Array.isArray(wss.workspaces) ? wss.workspaces : [];
      for (const w of list) {
        const opt = document.createElement('option');
        opt.value = w.path;
        opt.textContent = (w.title || w.path) + ' — ' + w.path;
        if (w.path === (currentWs || st.workspaceDir || (list.find(x => x.active) || {}).path)) opt.selected = true;
        el.workspaceSelect.appendChild(opt);
      }
    }

    const selected = el.ifaceSelect.value;
    el.ifaceSelect.textContent = '';
    for (const item of (ifaces.interfaces || [])) {
      const opt = document.createElement('option');
      opt.value = item.address;
      opt.textContent = '[' + item.kind + '] ' + item.address + ' (' + item.name + ')';
      if (item.address === (selected || st.host)) opt.selected = true;
      el.ifaceSelect.appendChild(opt);
    }

    el.deviceList.textContent = '';
    const devices = Array.isArray(st.devices) ? st.devices : [];
    if (!devices.length) {
      const li = document.createElement('li');
      li.className = 'muted';
      li.style.fontSize = '12px';
      li.textContent = '尚无已配对 Guest 设备。';
      el.deviceList.appendChild(li);
    } else {
      for (const dev of devices) {
        const li = document.createElement('li');
        li.className = 'device-row';
        const info = document.createElement('div');
        const title = document.createElement('div');
        title.style.fontWeight = '600';
        title.textContent = (dev.deviceName || 'Guest') + ' · ' + dev.deviceId;
        const sub = document.createElement('div');
        sub.className = 'muted mono';
        sub.style.fontSize = '11px';
        sub.textContent = (dev.revoked ? '已吊销' : ('在线连接: ' + (dev.activeSockets || 0))) + ' · 配对于 ' + formatTimestamp(dev.createdAt);
        info.appendChild(title);
        info.appendChild(sub);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-danger';
        btn.textContent = dev.revoked ? '已踢出' : '踢出设备';
        btn.disabled = Boolean(dev.revoked);
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          await api('/control/devices/' + encodeURIComponent(dev.deviceId) + '/kick', { method: 'POST', body: '{}' });
          await refresh();
        });
        li.appendChild(info);
        li.appendChild(btn);
        el.deviceList.appendChild(li);
      }
    }

    el.auditList.textContent = '';
    const entries = Array.isArray(audit.entries) ? audit.entries.slice(-12).reverse() : [];
    if (!entries.length) {
      const li = document.createElement('li');
      li.className = 'muted';
      li.style.fontSize = '12px';
      li.textContent = '暂无审计事件。';
      el.auditList.appendChild(li);
    } else {
      for (const entry of entries) {
        const li = document.createElement('li');
        li.className = 'audit-row mono';
        li.textContent = (entry.ts || '') + ' | ' + (entry.action || 'event') + ' | ' + JSON.stringify(entry.detail || {});
        el.auditList.appendChild(li);
      }
    }
  }

  el.createPairBtn.addEventListener('click', async () => {
    const advertiseHost = el.advHostInput.value.trim() || el.ifaceSelect.value || '';
    try {
      const data = await api('/control/pairing', {
        method: 'POST',
        body: JSON.stringify({ advertiseHost }),
      });
      latestPairing = data.pairingString || '';
      el.pairOut.textContent = latestPairing;
      el.copyPairBtn.disabled = !latestPairing;
      el.pairMeta.textContent = '有效期 120s · 一次性兑换 · 目标 ' + (data.host || '') + ':' + (data.port || '');
      if (latestPairing) {
        el.pairFingerprintValue.textContent = data.fingerprintSha256 || '';
        el.pairFingerprintCard.hidden = false;
      }
    } catch (err) {
      el.pairMeta.textContent = '生成失败：' + err.message;
    }
  });

  if (el.workspaceApplyBtn) {
    el.workspaceApplyBtn.addEventListener('click', async () => {
      const targetPath = el.workspaceSelect && el.workspaceSelect.value;
      if (!targetPath) return;
      el.workspaceApplyBtn.disabled = true;
      try {
        await api('/control/workspace', { method: 'POST', body: JSON.stringify({ path: targetPath }) });
        await refresh();
      } catch (err) {
        alert('切换工作区失败：' + err.message);
      } finally {
        el.workspaceApplyBtn.disabled = false;
      }
    });
  }

  el.rebindBtn.addEventListener('click', async () => {
    const targetHost = el.ifaceSelect.value;
    if (!targetHost) return;
    el.rebindBtn.disabled = true;
    try {
      await api('/control/rebind', { method: 'POST', body: JSON.stringify({ host: targetHost }) });
      el.pairMeta.textContent = '已重新绑定至具体网卡 ' + targetHost + '，请重新生成配对串。';
      await refresh();
    } catch (err) {
      el.pairMeta.textContent = '切换绑定失败：' + err.message;
    } finally {
      el.rebindBtn.disabled = false;
    }
  });

  el.restartShareBtn.addEventListener('click', async () => {
    el.restartShareBtn.disabled = true;
    try {
      await api('/control/restart', { method: 'POST', body: '{}' });
      el.killResult.textContent = '共享已恢复（此前已吊销的旧设备令牌保持永久失效）。';
      await refresh();
    } catch (err) {
      el.killResult.textContent = '恢复失败：' + err.message;
    } finally {
      el.restartShareBtn.disabled = false;
    }
  });

  el.copyPairBtn.addEventListener('click', async () => {
    if (!latestPairing) return;
    try {
      await navigator.clipboard.writeText(latestPairing);
      el.pairMeta.textContent = '已复制到剪贴板，请发送给可信 Guest 设备。';
    } catch {
      el.pairMeta.textContent = '请手动选中上方配对串复制。';
    }
  });

  el.emergencyStopBtn.addEventListener('click', async () => {
    el.emergencyStopBtn.disabled = true;
    try {
      const res = await api('/control/emergency-stop', { method: 'POST', body: '{}' });
      el.killResult.textContent = '急停完成：吊销 ' + res.revokedCount + ' 台设备，强杀 ' + res.destroyedSockets + ' 条连接 / ' + res.destroyedStreams + ' 条上传流，耗时 ' + res.elapsedMs + ' ms。';
      await refresh();
    } catch (err) {
      el.killResult.textContent = '急停失败：' + err.message;
      el.emergencyStopBtn.disabled = false;
    }
  });

  refresh().catch(() => {});
  setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 2500);
})();
  </script>
</body>
</html>
`
}
