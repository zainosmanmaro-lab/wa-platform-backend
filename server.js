const { attachGroupPack } = require("./group_commands");
const { handleCommand } = require('./commands');
const express = require('express');
const path = require('path');
const fs = require('fs');
const http = require('http');
const WebSocket = require('ws');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(express.json());
const publicDir = process.env.PUBLIC_DIR || path.join(__dirname, 'public');
if (fs.existsSync(publicDir)) app.use(express.static(publicDir));

const authRoot = process.env.AUTH_DIR || path.join(__dirname, 'wa-platform-auth');
fs.mkdirSync(authRoot, { recursive: true });

const sessions = new Map();
const logger = pino({ level: 'silent' });

function broadcast(payload) {
  const data = JSON.stringify(payload);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) client.send(data);
  });
}

async function startSession(sessionId, phoneNumber = null) {
  if (sessions.has(sessionId) && sessions.get(sessionId).sock) {
    return sessions.get(sessionId);
  }

  const sessionDir = path.join(authRoot, sessionId);
  fs.mkdirSync(sessionDir, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger,
    printQRInTerminal: false,
    browser: ['WA-Platform', 'Chrome', '1.0.0']
  });

  const entry = { id: sessionId, sock, status: 'connecting', qr: null, pairingCode: null };
  sessions.set(sessionId, entry);
  broadcast({ type: 'session', sessionId, status: 'connecting' });

  const cleanNum = String(phoneNumber || '').replace(/\D/g, '');
    if (cleanNum && !state.creds.registered) {
      const tryRequestCode = async (attempt = 1) => {
        try {
          if (typeof sock.requestPairingCode !== 'function') {
            entry.pairingError = 'requestPairingCode not supported on socket';
            console.error('PAIRING_ERR', sessionId, entry.pairingError);
            return;
          }
          const code = await sock.requestPairingCode(cleanNum);
          entry.pairingCode = code;
          entry.pairingError = null;
          entry.qr = null;
          entry.status = 'pairing';
          console.log('PAIRING_OK', sessionId, code);
          broadcast({ type: 'pairing', sessionId, code });
        } catch (err) {
          entry.pairingError = err?.message || String(err);
          console.error('PAIRING_ERR', sessionId, attempt, entry.pairingError);
          if (attempt < 4) {
            setTimeout(() => tryRequestCode(attempt + 1), 2500 * attempt);
          } else {
            broadcast({ type: 'error', sessionId, message: entry.pairingError });
          }
        }
      };
      setTimeout(() => tryRequestCode(1), 2000);
    }

  sock.ev.on('creds.update', saveCreds);
  attachCommands(sock, sessionId, sessions);
    if (typeof attachGroupPack === "function") attachGroupPack(sock, OWNER_NUMBERS);

  
sock.ev.on('messages.upsert', async ({ messages, type }) => {
  if (type !== 'notify') return;
  await handleCommand(sock, sessionId, messages[0]);
});
sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      entry.qr = qr;
      entry.status = 'qr';
      broadcast({ type: 'qr', sessionId, qr });
    }
    if (connection === 'open') {
      entry.qr = null;
      entry.pairingCode = null;
      entry.status = 'open';
      broadcast({ type: 'session', sessionId, status: 'open' });
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = code === DisconnectReason.loggedOut;
      entry.status = loggedOut ? 'logged_out' : 'reconnecting';
      broadcast({ type: 'session', sessionId, status: entry.status, code });
      sessions.delete(sessionId);
      if (!loggedOut) setTimeout(() => startSession(sessionId), 3000);
    }
  });

  return entry;
}

app.get('/health', (req, res) => {
  res.json({ ok: true, sessions: [...sessions.keys()] });
});

app.get('/api/status', (req, res) => {
  res.json({ ok: true, service: 'wa-platform-backend' });
});
app.post('/api/pair', (req, res, next) => {
  const b = req.body || {};
  const rawPhone = String(b.phone || b.number || b.phoneNumber || b.sessionId || "").replace(/\D/g, "");
  const phone = rawPhone.startsWith("01") && rawPhone.length === 11 ? "20" + rawPhone.slice(1) : rawPhone;
  const sessionId = b.sessionId || (phone ? "wa_" + phone : "default");
  req.url = "/api/sessions/start";
  req.body = { ...b, sessionId, phone, phoneNumber: phone, number: phone };
  next();
});
app.get('/api/sessions', (req, res) => {
  const list = [...sessions.values()].map((s) => ({
    id: s.id,
    status: s.status,
    hasQr: Boolean(s.qr),
    pairingCode: s.pairingCode || null,
        pairingError: s.pairingError || null
  }));
  res.json({ sessions: list });
});

app.post('/api/sessions/start', async (req, res) => {
  try {
    const { sessionId, phoneNumber } = req.body || {};
    if (!sessionId) return res.status(400).json({ error: 'sessionId is required' });
    const entry = await startSession(String(sessionId).trim(), phoneNumber);
    res.json({ ok: true, sessionId: entry.id, status: entry.status });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/send', async (req, res) => {
  try {
    const { sessionId, to, text } = req.body || {};
    const entry = sessions.get(sessionId);
    if (!entry || entry.status !== 'open') {
      return res.status(400).json({ error: 'Session is not connected' });
    }
    const digits = String(to || '').replace(/\D/g, '');
    if (!digits || !text) return res.status(400).json({ error: 'to and text are required' });
    const sent = await entry.sock.sendMessage(`${digits}@s.whatsapp.net`, { text });
    res.json({ ok: true, id: sent.key.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

wss.on('connection', (ws) => {
  const current = [...sessions.values()].map((s) => ({
    id: s.id,
    status: s.status,
    qr: s.qr,
    pairingCode: s.pairingCode || null
  }));
  ws.send(JSON.stringify({ type: 'init', sessions: current }));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`WA Platform running on http://localhost:${PORT}`);
});




const BOT_STARTED_AT = Date.now();
const DEFAULT_OWNERS = ["201282655010","201096593329","201273256638"];
const OWNER_NUMBERS = new Set([...(process.env.OWNER_NUMBERS || "").split(","), ...DEFAULT_OWNERS].map((n) => String(n).replace(/\D/g, "")).filter(Boolean));
function attachCommands(sock, sessionId, sessionsMap) {
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    const msg = messages && messages[0];
    if (!msg || !msg.message) return;
    const jid = msg.key && msg.key.remoteJid;
    if (!jid || jid === "status@broadcast") return;
    const rawText =
      msg.message.conversation ||
      (msg.message.extendedTextMessage && msg.message.extendedTextMessage.text) ||
      (msg.message.imageMessage && msg.message.imageMessage.caption) ||
      (msg.message.videoMessage && msg.message.videoMessage.caption) ||
      "";
    const text = String(rawText).trim();
    if (!text.startsWith("!")) return;
    const cmd = text.slice(1).trim().toLowerCase().split(/\s+/)[0] || "";
    try {
      if (cmd === "ping") {
        const ts = Number(msg.messageTimestamp || 0) * 1000;
        const ms = ts ? Math.max(0, Date.now() - ts) : 0;
        await sock.sendMessage(jid, { text: "Pong! 🟢\nالجلسة: " + sessionId + "\nالتأخير: " + ms + "ms" }, { quoted: msg });
      } else if (cmd === "menu" || cmd === "help") {
        await sock.sendMessage(jid, { text: "📋 *أوامر البوت:*\n• !ping\n• !status\n• !id\n• !menu" }, { quoted: msg });
      } else if (cmd === "status") {
        const count = sessionsMap && typeof sessionsMap.size === "number" ? sessionsMap.size : 1;
        const up = Math.floor((Date.now() - BOT_STARTED_AT) / 1000);
        await sock.sendMessage(jid, { text: "الجلسة: " + sessionId + "\nالحالة: open\nالجلسات: " + count + "\nالتشغيل: " + up + "s" }, { quoted: msg });
      } else if (cmd === "id") {
        await sock.sendMessage(jid, { text: "ID: " + jid }, { quoted: msg });
      }
    } catch (err) {
      console.error("[" + sessionId + "] cmd error:", err && err.message ? err.message : err);
    }
  });
}

