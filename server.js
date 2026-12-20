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

  if (phoneNumber && !state.creds.registered) {
    setTimeout(async () => {
      try {
        const cleanNum = String(phoneNumber).replace(/\D/g, '');
        const code = await sock.requestPairingCode(cleanNum, 'ZAINOBOT');
        entry.pairingCode = code;
        broadcast({ type: 'pairing', sessionId, code });
      } catch (err) {
        broadcast({ type: 'error', sessionId, message: err.message });
      }
    }, 2500);
  }

  sock.ev.on('creds.update', saveCreds);

  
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
app.post('/api/pair', async (req, res) => {
  try {
    const phone = req.body?.phone || req.body?.number || req.body?.phoneNumber;
    req.url = '/api/sessions/start';
    req.body = { ...(req.body || {}), phone };
    const layer = app._router?.stack?.find(l => l.route?.path === '/api/sessions/start');
    const handler = layer?.route?.stack?.[0]?.handle;
    if (!handler) return res.status(404).json({ error: 'start handler not found' });
    await handler(req, res);
  } catch (err) {
    res.status(500).json({ error: err.message || 'pair failed' });
  }
});
app.get('/api/sessions', (req, res) => {
  const list = [...sessions.values()].map((s) => ({
    id: s.id,
    status: s.status,
    hasQr: Boolean(s.qr),
    pairingCode: s.pairingCode || null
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


