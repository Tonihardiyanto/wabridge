const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const QRCode = require('qrcode');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const app = express();
app.use(cors());

app.get('/', (req, res) => {
  res.send('WA Bridge Server Aktif & Siap Digunakan!');
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

let sock = null;

async function startWhatsAppBridge() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth_session');
  const { version } = await fetchLatestBaileysVersion();

  sock = makeWASocket({
    version,
    logger: pino({ level: 'silent' }),
    auth: state,
    browser: ['WA Bridge Client', 'Chrome', '120.0.0']
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      const qrDataUrl = await QRCode.toDataURL(qr);
      io.emit('qr', qrDataUrl);
    }
    if (connection === 'open') {
      io.emit('ready', {
        id: sock.user?.id,
        name: sock.user?.name || 'WhatsApp Terhubung'
      });
    }
    if (connection === 'close') {
      const shouldReconnect =
        lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      if (shouldReconnect) startWhatsAppBridge();
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      if (!msg.key.fromMe && msg.message) {
        const text =
          msg.message.conversation ||
          msg.message.extendedTextMessage?.text ||
          '[Media / Pesan Non-Teks]';
        io.emit('incoming-message', {
          from: msg.key.remoteJid,
          senderName: msg.pushName,
          text
        });
      }
    }
  });
}

io.on('connection', (clientSocket) => {
  clientSocket.on('request-pairing-code', async (phoneNumber) => {
    try {
      if (!sock) return;
      const cleanNumber = phoneNumber.replace(/\D/g, '');
      const code = await sock.requestPairingCode(cleanNumber);
      clientSocket.emit('pairing-code', code);
    } catch (err) {
      console.error(err);
    }
  });

  clientSocket.on('send-message', async ({ to, text }) => {
    try {
      if (!sock) return;
      await sock.sendMessage(to, { text });
    } catch (err) {
      console.error(err);
    }
  });
});

startWhatsAppBridge();

const PORT = process.env.PORT || 3001;
server.listen(PORT, '0.0.0.0', () => {
  console.log('WA Bridge Server berjalan di port ' + PORT);
});
