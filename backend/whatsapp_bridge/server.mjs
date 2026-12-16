import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import pino from 'pino';
import QRCode from 'qrcode';
import { MEDIA_PATH_MAP } from '@whiskeysockets/baileys/lib/Defaults/index.js';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  jidNormalizedUser,
  downloadMediaMessage,
  makeCacheableSignalKeyStore,
  proto,
} from '@whiskeysockets/baileys';

// Converte qualquer áudio (webm do navegador, mp3, m4a...) para OGG/Opus mono 48 kHz,
// o único formato que o WhatsApp do celular toca como Nota de Voz. Retorna null se falhar.
async function convertToVoiceNote(buf) {
  let ffmpegPath = '';
  try {
    ffmpegPath = (await import('ffmpeg-static')).default || '';
  } catch {
    return null;
  }
  if (!ffmpegPath) return null;
  const tmp = path.join(os.tmpdir(), `jarvis-ptt-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const inFile = `${tmp}.in`;
  const outFile = `${tmp}.ogg`;
  try {
    fs.writeFileSync(inFile, buf);
    await new Promise((resolve, reject) => {
      execFile(
        ffmpegPath,
        ['-y', '-hide_banner', '-loglevel', 'error', '-i', inFile, '-vn', '-map_metadata', '-1',
          '-fflags', '+bitexact', '-flags:a', '+bitexact', '-ac', '1', '-ar', '48000',
          '-c:a', 'libopus', '-b:a', '24k', '-application', 'voip', '-f', 'ogg', outFile],
        { timeout: 30000, windowsHide: true },
        (err) => (err ? reject(err) : resolve())
      );
    });
    const out = fs.readFileSync(outFile);
    // duração (segundos) a partir do ffmpeg não é trivial sem ffprobe; o Baileys calcula sozinho se possível
    logger.warn({ inBytes: buf.length, outBytes: out.length }, 'ptt: convertido para ogg/opus');
    return out.length ? out : null;
  } catch (err) {
    logger.warn({ err: String(err?.message || err) }, 'ptt: conversao ffmpeg falhou');
    return null;
  } finally {
    for (const f of [inFile, outFile]) { try { fs.unlinkSync(f); } catch {} }
  }
}

// Envia a nota de voz do mesmo jeito que o celular: sobe em /mms/ptt e manda o `streamingSidecar`
// (HMAC-SHA256 de cada janela de 64 KB de iv+arquivo cifrado, 10 bytes cada), que o Baileys não gera.
async function sendVoiceNoteLikePhone(jid, oggBuf) {
  const mm = await import('@whiskeysockets/baileys/lib/Utils/messages-media.js');
  const { generateWAMessageFromContent } = await import('@whiskeysockets/baileys');
  // O celular manda a duração como inteiro (uint32); com decimais o campo pode ser truncado/rejeitado.
  const seconds = Math.max(1, Math.ceil(Number(await mm.getAudioDuration(oggBuf)) || 1));
  let waveform;
  try { waveform = await mm.getAudioWaveform(oggBuf, logger); } catch {}
  const { mediaKey, encFilePath, fileEncSha256, fileSha256, fileLength } = await mm.encryptedStream(oggBuf, 'audio', { logger });
  try {
    const enc = fs.readFileSync(encFilePath);
    const { iv, macKey } = await mm.getMediaKeys(mediaKey, 'audio');
    const stream = Buffer.concat([iv, enc]);
    const parts = [];
    for (let o = 0; ; o += 65536) {
      const win = stream.subarray(o, Math.min(stream.length, o + 65536 + 16));
      parts.push(crypto.createHmac('sha256', macKey).update(win).digest().subarray(0, 10));
      if (o + 65536 + 16 >= stream.length) break;
    }
    const streamingSidecar = Buffer.concat(parts);
    const pathOriginal = MEDIA_PATH_MAP.audio;
    MEDIA_PATH_MAP.audio = '/mms/ptt';
    let up;
    try {
      up = await state.sock.waUploadToServer(encFilePath, {
        fileEncSha256B64: fileEncSha256.toString('base64'),
        mediaType: 'audio',
        timeoutMs: 60000,
      });
    } finally {
      MEDIA_PATH_MAP.audio = pathOriginal;
    }
    const content = {
      audioMessage: {
        url: up.mediaUrl,
        directPath: up.directPath,
        mediaKey,
        fileEncSha256,
        fileSha256,
        fileLength,
        mediaKeyTimestamp: Math.floor(Date.now() / 1000),
        mimetype: 'audio/ogg; codecs=opus',
        seconds,
        ptt: true,
        streamingSidecar,
        ...(waveform ? { waveform } : {}),
      },
    };
    // Espera o arquivo ficar realmente disponível no CDN antes de avisar o destinatário
    // (o celular de quem recebe tenta baixar no mesmo segundo em que a mensagem chega).
    const blobUrl = up.mediaUrl || `https://mmg.whatsapp.net${up.directPath}`;
    let disponivel = false;
    for (let i = 0; i < 10 && !disponivel; i++) {
      try {
        const r = await fetch(blobUrl, { headers: { Range: 'bytes=0-15' } });
        disponivel = r.status === 200 || r.status === 206;
      } catch {}
      if (!disponivel) await new Promise((r) => setTimeout(r, 400));
    }
    await new Promise((r) => setTimeout(r, 2000));
    logger.warn({ disponivel, seconds, bytes: enc.length }, 'ptt: arquivo no CDN, enviando mensagem');
    const full = generateWAMessageFromContent(jid, content, { userJid: state.sock.user?.id });
    await state.sock.relayMessage(jid, full.message, { messageId: full.key.id });
    return full;
  } finally {
    try { fs.unlinkSync(encFilePath); } catch {}
  }
}

// Versão do Baileys carregada por ESTE processo (o painel/backend comparam com o package.json
// para reiniciar uma ponte que ficou rodando código antigo depois de uma atualização).
let BAILEYS_VERSION = '';
try {
  BAILEYS_VERSION = JSON.parse(
    fs.readFileSync(new URL('./node_modules/@whiskeysockets/baileys/package.json', import.meta.url), 'utf8')
  ).version || '';
} catch {}

const INSTANCE = (String(process.env.JARVIS_WA_INSTANCE || 'pessoal').toLowerCase().trim().replace(/[^a-z0-9_-]/g, '') || 'pessoal');
const PORT = Number(process.env.JARVIS_WA_PORT || (INSTANCE === 'clinica' ? 3012 : 3011));
const AUTH_DIR = path.join(
  process.env.LOCALAPPDATA || os.homedir(),
  'Jarvis',
  INSTANCE === 'pessoal' ? 'whatsapp_auth' : `whatsapp_auth_${INSTANCE}`
);
const CACHE_FILE = path.join(AUTH_DIR, 'store_cache.json');
const MEDIA_CACHE_FILE = path.join(AUTH_DIR, 'media_cache.json');
const DB_FILE = path.join(AUTH_DIR, 'whatsapp_history.db');
const BOOT_TS_SEC = Math.floor(Date.now() / 1000);

fs.mkdirSync(AUTH_DIR, { recursive: true });

let db = null;
try {
  db = new DatabaseSync(DB_FILE);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      jid TEXT NOT NULL,
      from_me INTEGER DEFAULT 0,
      sender_name TEXT DEFAULT '',
      text TEXT DEFAULT '',
      timestamp INTEGER DEFAULT 0,
      media_type TEXT DEFAULT '',
      mimetype TEXT DEFAULT '',
      file_name TEXT DEFAULT '',
      has_media INTEGER DEFAULT 0,
      quoted_id TEXT DEFAULT '',
      quoted_text TEXT DEFAULT '',
      reaction TEXT DEFAULT '',
      edited INTEGER DEFAULT 0,
      deleted INTEGER DEFAULT 0,
      transcript TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_messages_jid_ts ON messages(jid, timestamp);
    CREATE INDEX IF NOT EXISTS idx_messages_ts ON messages(timestamp);
  `);
} catch (err) {
  db = null;
  console.warn('SQLite indisponivel no WhatsApp Bridge:', err?.message || err);
}

const LOG_FILE = path.join(AUTH_DIR, 'bridge.log');
let logger = pino({ level: 'silent' });
try {
  // Log detalhado: variável de ambiente OU arquivo "debug_log.flag" na pasta whatsapp_auth.
  // O conteúdo do arquivo pode trazer o nível (ex.: "trace"); vazio = debug.
  const flagFile = path.join(AUTH_DIR, 'debug_log.flag');
  let debugLevel = '';
  if (fs.existsSync(flagFile)) debugLevel = (fs.readFileSync(flagFile, 'utf8').trim() || 'debug').toLowerCase();
  logger = pino({ level: process.env.JARVIS_WA_LOG_LEVEL || debugLevel || 'warn' }, pino.destination({ dest: LOG_FILE, sync: true }));
} catch {}

const state = {
  sock: null,
  connected: false,
  qrString: '',
  qrDataUrl: '',
  selfJid: '',
  selfLid: '',
  selfName: '',
  contacts: new Map(), // jid -> { id, name, notify, lid }
  lidToJid: new Map(), // lid -> s.whatsapp.net jid
  chats: new Map(), // jid -> { id, name, subject, unreadCount, timestamp, lastMessage }
  messages: [], // { id, jid, fromMe, senderName, text, timestamp, ... }
  avatars: new Map(), // jid -> { buf: Buffer | null, contentType: string, ts: number }
  rawMediaMessages: new Map(), // msgId -> raw Baileys msg (on-demand download)
  rawMessages: new Map(), // msgId -> raw Baileys msg (reply/forward/react/edit/delete)
  downloadedMedia: new Map(), // msgId -> { buf: Buffer, contentType: string }
  incomingEvents: [], // mensagens recebidas recentes para alertas VIP
  reconnecting: false,
};
const avatarInFlight = new Map();
const _retryCounters = new Map();
const msgRetryCounterCache = {
  get(key) {
    return _retryCounters.get(key);
  },
  set(key, val) {
    _retryCounters.set(key, val);
    if (_retryCounters.size > 2000) {
      const oldest = _retryCounters.keys().next().value;
      if (oldest !== undefined) _retryCounters.delete(oldest);
    }
  },
  del(key) {
    _retryCounters.delete(key);
  },
  flushAll() {
    _retryCounters.clear();
  },
};

function cacheRawSentMessage(sent) {
  const id = sent?.key?.id;
  if (!id || !sent?.message) return;
  state.rawMessages.set(id, sent);
  if (state.rawMessages.size > 3000) {
    const oldestRaw = state.rawMessages.keys().next().value;
    if (oldestRaw) state.rawMessages.delete(oldestRaw);
  }
}

async function getMessageForRetry(key) {
  const id = key?.id;
  if (!id) return undefined;
  const raw = state.rawMessages.get(id) || state.rawMediaMessages.get(id);
  if (raw?.message) return raw.message;
  const cached = state.messages.find((m) => m.id === id) || dbGetMessageById(id);
  if (cached?.text) {
    return proto.Message.fromObject({ conversation: cached.text });
  }
  return undefined;
}

function dbUpsertMessage(m) {
  if (!db || !m?.id || !m?.jid) return;
  try {
    const stmt = db.prepare(`
      INSERT INTO messages (
        id, jid, from_me, sender_name, text, timestamp,
        media_type, mimetype, file_name, has_media,
        quoted_id, quoted_text, reaction, edited, deleted, transcript
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        sender_name = CASE WHEN excluded.sender_name != '' THEN excluded.sender_name ELSE messages.sender_name END,
        text = CASE WHEN excluded.text != '' THEN excluded.text ELSE messages.text END,
        timestamp = MAX(messages.timestamp, excluded.timestamp),
        media_type = CASE WHEN excluded.media_type != '' THEN excluded.media_type ELSE messages.media_type END,
        mimetype = CASE WHEN excluded.mimetype != '' THEN excluded.mimetype ELSE messages.mimetype END,
        file_name = CASE WHEN excluded.file_name != '' THEN excluded.file_name ELSE messages.file_name END,
        has_media = MAX(messages.has_media, excluded.has_media),
        quoted_id = CASE WHEN excluded.quoted_id != '' THEN excluded.quoted_id ELSE messages.quoted_id END,
        quoted_text = CASE WHEN excluded.quoted_text != '' THEN excluded.quoted_text ELSE messages.quoted_text END,
        reaction = CASE WHEN excluded.reaction != '' THEN excluded.reaction ELSE messages.reaction END,
        edited = MAX(messages.edited, excluded.edited),
        deleted = MAX(messages.deleted, excluded.deleted),
        transcript = CASE WHEN excluded.transcript != '' THEN excluded.transcript ELSE messages.transcript END
    `);
    stmt.run(
      String(m.id),
      String(m.jid),
      m.fromMe ? 1 : 0,
      String(m.senderName || ''),
      String(m.text || ''),
      Number(m.timestamp || 0),
      String(m.mediaType || ''),
      String(m.mimetype || ''),
      String(m.fileName || ''),
      m.hasMedia ? 1 : 0,
      String(m.quotedId || ''),
      String(m.quotedText || ''),
      String(m.reaction || ''),
      m.edited ? 1 : 0,
      m.deleted ? 1 : 0,
      String(m.transcript || '')
    );
  } catch {}
}

function rowToUiMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    jid: row.jid,
    fromMe: Boolean(row.from_me),
    senderName: row.sender_name || '',
    text: row.text || '',
    timestamp: Number(row.timestamp || 0),
    ...(row.media_type ? { mediaType: row.media_type } : {}),
    ...(row.mimetype ? { mimetype: row.mimetype } : {}),
    ...(row.file_name ? { fileName: row.file_name } : {}),
    ...(row.has_media ? { hasMedia: true } : {}),
    ...(row.quoted_id ? { quotedId: row.quoted_id } : {}),
    ...(row.quoted_text ? { quotedText: row.quoted_text } : {}),
    ...(row.reaction ? { reaction: row.reaction } : {}),
    ...(row.edited ? { edited: true } : {}),
    ...(row.deleted ? { deleted: true } : {}),
    ...(row.transcript ? { transcript: row.transcript } : {}),
  };
}

function dbQueryMessages(jidsList = null, limit = 20) {
  if (!db) return null;
  try {
    let rows;
    if (Array.isArray(jidsList) && jidsList.length > 0) {
      const ph = jidsList.map(() => '?').join(',');
      rows = db
        .prepare(`SELECT * FROM messages WHERE jid IN (${ph}) ORDER BY timestamp DESC LIMIT ?`)
        .all(...jidsList, limit);
    } else {
      rows = db.prepare(`SELECT * FROM messages ORDER BY timestamp DESC LIMIT ?`).all(limit);
    }
    return rows.reverse().map(rowToUiMessage).filter(Boolean);
  } catch {
    return null;
  }
}

function dbSearchMessages(q, jidsList = null, limit = 20) {
  if (!db || !q) return null;
  try {
    const like = `%${q}%`;
    let rows;
    if (Array.isArray(jidsList) && jidsList.length > 0) {
      const ph = jidsList.map(() => '?').join(',');
      rows = db
        .prepare(
          `SELECT * FROM messages WHERE jid IN (${ph}) AND (LOWER(text) LIKE LOWER(?) OR LOWER(transcript) LIKE LOWER(?)) ORDER BY timestamp DESC LIMIT ?`
        )
        .all(...jidsList, like, like, limit);
    } else {
      rows = db
        .prepare(
          `SELECT * FROM messages WHERE LOWER(text) LIKE LOWER(?) OR LOWER(transcript) LIKE LOWER(?) ORDER BY timestamp DESC LIMIT ?`
        )
        .all(like, like, limit);
    }
    return rows.reverse().map(rowToUiMessage).filter(Boolean);
  } catch {
    return null;
  }
}

function dbGetMessageById(id) {
  if (!db || !id) return null;
  try {
    const row = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(String(id));
    return rowToUiMessage(row);
  } catch {
    return null;
  }
}

function updateMessageInMemoryAndDb(id, patch = {}) {
  if (!id) return;
  const idx = state.messages.findIndex((x) => x.id === id);
  if (idx !== -1) {
    state.messages[idx] = { ...state.messages[idx], ...patch };
    dbUpsertMessage(state.messages[idx]);
    scheduleSaveCache();
  } else {
    const row = dbGetMessageById(id);
    if (row) {
      dbUpsertMessage({ ...row, ...patch });
    }
  }
}

function normText(v) {
  return String(v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function phoneticPt(v) {
  return normText(v)
    .replace(/ph/g, 'f')
    .replace(/th/g, 't')
    .replace(/ch/g, 'x')
    .replace(/y/g, 'i')
    .replace(/k/g, 'c')
    .replace(/w/g, 'v')
    .replace(/\bh/g, '')
    .replace(/z\b/g, 's')
    .replace(/([a-z])\1+/g, '$1');
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function registerContact(c) {
  if (!c?.id) return;
  const clean = jidNormalizedUser(c.id);
  const prev = state.contacts.get(clean) || {};
  const merged = { ...prev, ...c, id: clean };
  state.contacts.set(clean, merged);
  if (merged.lid && !clean.endsWith('@lid')) {
    state.lidToJid.set(jidNormalizedUser(merged.lid), clean);
  }
  if (clean.endsWith('@lid') && (merged.phoneNumber || merged.jid)) {
    const linkedPhoneJid = jidNormalizedUser(merged.phoneNumber || merged.jid);
    if (linkedPhoneJid && linkedPhoneJid.endsWith('@s.whatsapp.net')) {
      state.lidToJid.set(clean, linkedPhoneJid);
    }
  }
  // Atualiza o nome nos chats existentes caso o nome da agenda tenha chegado agora
  const resolvedName = merged.name || merged.notify || '';
  if (resolvedName) {
    const chatIdsToUpdate = [clean];
    if (merged.lid) chatIdsToUpdate.push(jidNormalizedUser(merged.lid));
    for (const cid of chatIdsToUpdate) {
      const existing = state.chats.get(cid);
      if (existing && (isFallbackName(existing.name, cid) || merged.name)) {
        state.chats.set(cid, { ...existing, name: merged.name || existing.name });
      }
    }
  }
}

async function syncPhonebookContacts(sock, forceFromScratch = false) {
  if (!sock?.resyncAppState) return { ok: false, namedCount: 0 };
  try {
    let namedCount = 0;
    for (const c of state.contacts.values()) {
      if (c.name && c.id !== state.selfJid) namedCount++;
    }
    if (forceFromScratch || namedCount < 5) {
      const verFile = path.join(AUTH_DIR, 'app-state-sync-version-critical_unblock_low.json');
      try {
        if (fs.existsSync(verFile)) fs.rmSync(verFile, { force: true });
      } catch {}
      await sock.resyncAppState(['critical_unblock_low'], false);
      let afterCount = 0;
      for (const c of state.contacts.values()) {
        if (c.name && c.id !== state.selfJid) afterCount++;
      }
      scheduleSaveCache();
      return { ok: true, before: namedCount, after: afterCount };
    }
    return { ok: true, before: namedCount, after: namedCount };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

function resolveCanonicalJid(jid) {
  const clean = jidNormalizedUser(jid);
  if (clean.endsWith('@lid')) {
    if (state.selfLid && clean === state.selfLid && state.selfJid) {
      return state.selfJid;
    }
    const linked = state.lidToJid.get(clean);
    if (linked) return linked;
  }
  return clean;
}

function phoneForJid(jid) {
  const canonical = resolveCanonicalJid(jid);
  if (!canonical || canonical.endsWith('@g.us') || canonical.endsWith('@lid')) return '';
  const digits = canonical.split('@')[0].replace(/\D+/g, '');
  return digits ? `+${digits}` : '';
}

function toUnixSec(val, fallback = 0) {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (typeof val === 'string') {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  }
  if (typeof val === 'object') {
    if (typeof val.toNumber === 'function') {
      const n = val.toNumber();
      return Number.isFinite(n) ? n : fallback;
    }
    if (typeof val.low === 'number') {
      return (val.high || 0) * 4294967296 + (val.low >>> 0);
    }
  }
  return fallback;
}

function loadCache() {
  try {
    if (!fs.existsSync(CACHE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    for (const c of raw.contacts || []) {
      registerContact(c);
    }
    for (const ch of raw.chats || []) {
      if (ch?.id) {
        const clean = jidNormalizedUser(ch.id);
        const isGroup = clean.endsWith('@g.us');
        state.chats.set(clean, {
          ...ch,
          id: clean,
          name: isGroup ? (ch.subject || ch.name || displayNameForJid(clean)) : pickChatName(clean, ch.name, ''),
          timestamp: toUnixSec(ch.timestamp, 0),
        });
      }
    }
    if (Array.isArray(raw.messages)) {
      state.messages = raw.messages
        .map((m) => ({ ...m, timestamp: toUnixSec(m.timestamp, 0) }))
        .slice(-8000);
      for (const m of state.messages) {
        dbUpsertMessage(m);
      }
    }
    if (db) {
      const dbMsgs = dbQueryMessages(null, 8000);
      if (Array.isArray(dbMsgs) && dbMsgs.length > state.messages.length) {
        state.messages = dbMsgs;
      }
    }
    if (fs.existsSync(MEDIA_CACHE_FILE)) {
      const mRaw = JSON.parse(fs.readFileSync(MEDIA_CACHE_FILE, 'utf8'));
      for (const [mid, rawMsg] of mRaw.entries || []) {
        if (mid && rawMsg) state.rawMediaMessages.set(mid, rawMsg);
      }
    }
  } catch {}
}

let saveTimer = null;
function scheduleSaveCache() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const sortedContacts = Array.from(state.contacts.values()).sort(
        (a, b) => (b.name ? 1 : 0) - (a.name ? 1 : 0)
      );
      const sortedChats = Array.from(state.chats.values()).sort(
        (a, b) => (b.timestamp || 0) - (a.timestamp || 0)
      );
      const payload = {
        contacts: sortedContacts.slice(0, 5000),
        chats: sortedChats.slice(0, 1000),
        messages: state.messages.slice(-8000),
      };
      fs.writeFileSync(CACHE_FILE, JSON.stringify(payload), 'utf8');
      const mediaEntries = Array.from(state.rawMediaMessages.entries()).slice(-2000);
      fs.writeFileSync(MEDIA_CACHE_FILE, JSON.stringify({ entries: mediaEntries }), 'utf8');
    } catch {}
  }, 800);
}

function extractMediaMeta(msg) {
  const m = msg?.message;
  if (!m) return null;
  const img = m.imageMessage;
  const vid = m.videoMessage;
  const aud = m.audioMessage;
  const doc = m.documentMessage || m.documentWithCaptionMessage?.message?.documentMessage;
  const media = img || vid || aud || doc;
  if (!media) return null;
  let thumbnail = '';
  if (media.jpegThumbnail) {
    try {
      const b64 = Buffer.from(media.jpegThumbnail).toString('base64');
      if (b64) thumbnail = `data:image/jpeg;base64,${b64}`;
    } catch {}
  }
  const mediaType = img ? 'image' : vid ? 'video' : aud ? 'audio' : 'document';
  return {
    mediaType,
    mimetype:
      media.mimetype ||
      (img
        ? 'image/jpeg'
        : vid
          ? 'video/mp4'
          : aud
            ? 'audio/ogg; codecs=opus'
            : 'application/pdf'),
    fileName: doc?.fileName || '',
    thumbnail,
    hasMedia: true,
  };
}

function extractMessageText(msg) {
  const m = msg?.message;
  if (!m) return '';
  if (m.protocolMessage?.type === 0) return '[Mensagem apagada]';
  const doc = m.documentMessage || m.documentWithCaptionMessage?.message?.documentMessage;
  const docName = doc?.fileName ? ` (${doc.fileName})` : '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    doc?.caption ||
    m.editedMessage?.message?.protocolMessage?.editedMessage?.conversation ||
    m.editedMessage?.message?.protocolMessage?.editedMessage?.extendedTextMessage?.text ||
    (m.pollCreationMessage?.name ? `[Enquete] ${m.pollCreationMessage.name}` : '') ||
    (m.locationMessage ? `[Localização] ${m.locationMessage.name || m.locationMessage.address || ''}`.trim() : '') ||
    (m.contactMessage?.displayName ? `[Contato] ${m.contactMessage.displayName}` : '') ||
    (m.audioMessage ? '[Áudio]' : '') ||
    (m.imageMessage ? '[Imagem]' : '') ||
    (m.videoMessage ? '[Vídeo]' : '') ||
    (doc ? `[Documento${docName}]` : '') ||
    ''
  );
}

function extractQuotedInfo(msg) {
  const ctx =
    msg?.message?.extendedTextMessage?.contextInfo ||
    msg?.message?.imageMessage?.contextInfo ||
    msg?.message?.videoMessage?.contextInfo ||
    msg?.message?.audioMessage?.contextInfo ||
    msg?.message?.documentMessage?.contextInfo;
  if (!ctx?.stanzaId) return { quotedId: '', quotedText: '' };
  const qm = ctx.quotedMessage || {};
  const qText =
    qm.conversation ||
    qm.extendedTextMessage?.text ||
    qm.imageMessage?.caption ||
    qm.videoMessage?.caption ||
    (qm.audioMessage ? '[Áudio]' : qm.imageMessage ? '[Imagem]' : '');
  return {
    quotedId: String(ctx.stanzaId || ''),
    quotedText: String(qText || '').slice(0, 180),
  };
}

function isFallbackName(name, jid) {
  if (!name) return true;
  const raw = jidNormalizedUser(jid).split('@')[0];
  return name === raw || name === jid;
}

function displayNameForJid(jid) {
  const clean = jidNormalizedUser(jid);
  const rawId = clean.split('@')[0];
  const ch = state.chats.get(clean) || state.chats.get(jid);

  if (clean.endsWith('@g.us')) {
    const subject = ch?.subject && !isFallbackName(ch.subject, clean) ? ch.subject : '';
    const chName = ch?.name && !isFallbackName(ch.name, clean) ? ch.name : '';
    return subject || chName || rawId;
  }

  const canonical = resolveCanonicalJid(clean);
  if (state.selfJid && canonical === state.selfJid) {
    return state.selfName ? `${state.selfName} (Você)` : 'Você';
  }

  const c = state.contacts.get(clean) || state.contacts.get(jid);
  const linkedJid = clean.endsWith('@lid') ? state.lidToJid.get(clean) : '';
  const linked = linkedJid ? state.contacts.get(linkedJid) : null;

  // Prioriza o nome salvo na agenda (name) antes do pushName/notify
  const savedName = linked?.name || c?.name || '';
  const notifyName = c?.notify || linked?.notify || c?.verifiedName || linked?.verifiedName || '';
  const chName = ch?.name && !isFallbackName(ch.name, clean) ? ch.name : '';
  if (clean.endsWith('@newsletter')) {
    return ch?.subject || chName || `Canal WhatsApp (${rawId.slice(-4)})`;
  }
  return savedName || notifyName || chName || (linkedJid ? `+${linkedJid.split('@')[0]}` : rawId);
}

function pickChatName(jid, incomingName, prevName) {
  const clean = jidNormalizedUser(jid);
  if (clean.endsWith('@g.us')) {
    if (incomingName && !isFallbackName(incomingName, clean)) return incomingName;
    if (prevName && !isFallbackName(prevName, clean)) return prevName;
    return displayNameForJid(clean);
  }
  const c = state.contacts.get(clean) || state.contacts.get(jid);
  const linkedJid = clean.endsWith('@lid') ? state.lidToJid.get(clean) : '';
  const linked = linkedJid ? state.contacts.get(linkedJid) : null;
  const savedName = linked?.name || c?.name || '';
  if (savedName && !isFallbackName(savedName, clean)) return savedName;
  if (prevName && !isFallbackName(prevName, clean)) return prevName;
  if (incomingName && !isFallbackName(incomingName, clean)) return incomingName;
  return displayNameForJid(clean);
}

function recordMessages(msgs) {
  let changed = false;
  for (const msg of msgs || []) {
    const jid = msg?.key?.remoteJid;
    if (!jid || jid === 'status@broadcast') continue;
    const text = extractMessageText(msg);
    const ts = toUnixSec(msg.messageTimestamp, Math.floor(Date.now() / 1000));
    const cleanJid = jidNormalizedUser(jid);
    const isGroup = cleanJid.endsWith('@g.us');
    const participantJid = msg.key?.participant ? jidNormalizedUser(msg.key.participant) : cleanJid;
    const resolvedSender = displayNameForJid(participantJid);
    const senderName =
      resolvedSender && !isFallbackName(resolvedSender, participantJid)
        ? resolvedSender
        : msg.pushName || resolvedSender;

    if (msg.pushName && !msg.key?.fromMe && !isGroup) {
      const prev = state.contacts.get(cleanJid) || { id: cleanJid };
      if (!prev.notify) {
        state.contacts.set(cleanJid, { ...prev, notify: msg.pushName });
      }
    }

    const existingChat = state.chats.get(cleanJid) || {
      id: cleanJid,
      name: displayNameForJid(cleanJid),
      unreadCount: 0,
      timestamp: 0,
      lastMessage: '',
    };
    const prevTs = toUnixSec(existingChat.timestamp, 0);
    const isNewer = ts >= prevTs;
    state.chats.set(cleanJid, {
      ...existingChat,
      name: isGroup
        ? displayNameForJid(cleanJid)
        : pickChatName(cleanJid, senderName, existingChat.name),
      timestamp: Math.max(prevTs, ts),
      lastMessage: isNewer && text ? text : existingChat.lastMessage || text,
    });

    if (text) {
      const id = msg.key?.id || `${ts}-${Math.random()}`;
      const mediaMeta = extractMediaMeta(msg);
      const quotedInfo = extractQuotedInfo(msg);
      if (msg?.key && !state.rawMessages.get(id)?.message) {
        state.rawMessages.set(id, msg);
        if (state.rawMessages.size > 3000) {
          const oldestRaw = state.rawMessages.keys().next().value;
          if (oldestRaw) state.rawMessages.delete(oldestRaw);
        }
      }
      if (mediaMeta) {
        state.rawMediaMessages.set(id, msg);
        if (state.rawMediaMessages.size > 2000) {
          const oldestKey = state.rawMediaMessages.keys().next().value;
          if (oldestKey) state.rawMediaMessages.delete(oldestKey);
        }
      }
      const existingMsg = state.messages.find((x) => x.id === id);
      if (!existingMsg) {
        const entry = {
          id,
          jid: cleanJid,
          fromMe: Boolean(msg.key?.fromMe),
          senderName: msg.key?.fromMe ? state.selfName || 'Você' : senderName,
          text,
          timestamp: ts,
          ...(quotedInfo.quotedId ? quotedInfo : {}),
          ...(mediaMeta
            ? {
                mediaType: mediaMeta.mediaType,
                mimetype: mediaMeta.mimetype,
                ...(mediaMeta.fileName ? { fileName: mediaMeta.fileName } : {}),
                thumbnail: mediaMeta.thumbnail,
                hasMedia: true,
              }
            : {}),
        };
        state.messages.push(entry);
        dbUpsertMessage(entry);
        if (!entry.fromMe && ts >= BOOT_TS_SEC - 30) {
          state.incomingEvents.push({
            id: entry.id,
            jid: entry.jid,
            chatName: displayNameForJid(cleanJid),
            senderName: entry.senderName,
            text: entry.text,
            timestamp: entry.timestamp,
            mediaType: entry.mediaType || '',
            hasMedia: Boolean(entry.hasMedia),
          });
          if (state.incomingEvents.length > 200) {
            state.incomingEvents = state.incomingEvents.slice(-200);
          }
        }
        if (state.messages.length > 8500) {
          state.messages.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
          state.messages = state.messages.slice(-8000);
        }
      } else if (mediaMeta && !existingMsg.hasMedia) {
        existingMsg.mediaType = mediaMeta.mediaType;
        existingMsg.mimetype = mediaMeta.mimetype;
        if (mediaMeta.fileName) existingMsg.fileName = mediaMeta.fileName;
        existingMsg.thumbnail = mediaMeta.thumbnail;
        existingMsg.hasMedia = true;
        dbUpsertMessage(existingMsg);
      }
    }
    changed = true;
  }
  if (changed) scheduleSaveCache();
}

async function startSocket() {
  if (state.reconnecting) return;
  state.reconnecting = true;
  try {
    const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let version;
    try {
      const v = await fetchLatestBaileysVersion();
      version = v.version;
    } catch {
      version = [2, 3000, 1015901307];
    }

    const sock = makeWASocket({
      version,
      auth: {
        creds: authState.creds,
        keys: makeCacheableSignalKeyStore(authState.keys, logger),
      },
      logger,
      printQRInTerminal: false,
      browser: ['Jarvis', 'Desktop', '3.0.0'],
      syncFullHistory: true,
      markOnlineOnConnect: false,
      msgRetryCounterCache,
      getMessage: getMessageForRetry,
    });
    state.sock = sock;

    sock.ev.on('creds.update', () => {
      saveCreds();
      // O LID do próprio usuário pode chegar depois do 'open': mantém o mapeamento Você <-> LID atualizado.
      try {
        const me = authState.creds?.me;
        if (me?.lid) {
          state.selfLid = jidNormalizedUser(me.lid);
          if (me.id) {
            state.selfJid = state.selfJid || jidNormalizedUser(me.id);
            state.lidToJid.set(state.selfLid, state.selfJid);
          }
          if (!state.selfName && me.name) state.selfName = me.name;
        }
      } catch {}
    });

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        state.qrString = qr;
        state.connected = false;
        try {
          state.qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
        } catch {}
      }
      if (connection === 'open') {
        state.connected = true;
        state.qrString = '';
        state.qrDataUrl = '';
        state.selfJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : '';
        state.selfLid = sock.user?.lid
          ? jidNormalizedUser(sock.user.lid)
          : (authState.creds?.me?.lid ? jidNormalizedUser(authState.creds.me.lid) : '');
        state.selfName = sock.user?.name || '';
        if (state.selfJid) {
          if (state.selfLid) {
            state.lidToJid.set(state.selfLid, state.selfJid);
          }
          registerContact({
            id: state.selfJid,
            name: state.selfName ? `${state.selfName} (Você)` : 'Você',
            notify: state.selfName || 'Você',
            ...(state.selfLid ? { lid: state.selfLid } : {}),
          });
          scheduleSaveCache();
        }
        // Sincroniza nomes reais da agenda do celular + mapeamento LID via App State (critical_unblock_low)
        setTimeout(() => {
          syncPhonebookContacts(sock, false).catch(() => {});
        }, 1200);
        // Popula nomes reais dos grupos em segundo plano
        sock.groupFetchAllParticipating?.()
          .then((groups) => {
            if (!groups) return;
            for (const [gid, meta] of Object.entries(groups)) {
              const clean = jidNormalizedUser(gid);
              const subject = meta?.subject || '';
              if (!subject) continue;
              const prev = state.chats.get(clean) || {
                id: clean,
                unreadCount: 0,
                timestamp: 0,
                lastMessage: '',
              };
              state.chats.set(clean, {
                ...prev,
                id: clean,
                subject,
                name: subject,
              });
            }
            scheduleSaveCache();
          })
          .catch(() => {});
      } else if (connection === 'close') {
        state.connected = false;
        const code = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = code === DisconnectReason.loggedOut;
        if (loggedOut) {
          for (const f of fs.readdirSync(AUTH_DIR)) {
            if (f !== 'store_cache.json') {
              fs.rmSync(path.join(AUTH_DIR, f), { recursive: true, force: true });
            }
          }
        }
        setTimeout(() => {
          state.reconnecting = false;
          startSocket();
        }, loggedOut ? 1000 : 2500);
        return;
      }
    });

    sock.ev.on('messaging-history.set', ({ chats, contacts, messages }) => {
      for (const c of contacts || []) {
        registerContact(c);
      }
      for (const ch of chats || []) {
        if (!ch?.id || ch.id === 'status@broadcast') continue;
        const clean = jidNormalizedUser(ch.id);
        const prev = state.chats.get(clean) || {};
        state.chats.set(clean, {
          ...prev,
          id: clean,
          subject: ch.subject || prev.subject || '',
          name: pickChatName(clean, ch.subject || ch.name, prev.name),
          unreadCount: ch.unreadCount ?? prev.unreadCount ?? 0,
          timestamp: Math.max(toUnixSec(ch.conversationTimestamp, 0), toUnixSec(prev.timestamp, 0)),
          lastMessage: prev.lastMessage || '',
        });
      }
      recordMessages(messages);
      scheduleSaveCache();
    });

    sock.ev.on('contacts.upsert', (contacts) => {
      for (const c of contacts || []) {
        registerContact(c);
      }
      scheduleSaveCache();
    });

    sock.ev.on('contacts.update', (updates) => {
      for (const c of updates || []) {
        registerContact(c);
      }
      scheduleSaveCache();
    });

    sock.ev.on('chats.upsert', (chats) => {
      for (const ch of chats || []) {
        if (!ch?.id || ch.id === 'status@broadcast') continue;
        const clean = jidNormalizedUser(ch.id);
        const prev = state.chats.get(clean) || {};
        state.chats.set(clean, {
          ...prev,
          id: clean,
          subject: ch.subject || prev.subject || '',
          name: pickChatName(clean, ch.subject || ch.name, prev.name),
          unreadCount: ch.unreadCount ?? prev.unreadCount ?? 0,
          timestamp: Math.max(toUnixSec(ch.conversationTimestamp, 0), toUnixSec(prev.timestamp, 0)),
          lastMessage: prev.lastMessage || '',
        });
      }
      scheduleSaveCache();
    });

    sock.ev.on('chats.update', (updates) => {
      for (const ch of updates || []) {
        if (!ch?.id || ch.id === 'status@broadcast') continue;
        const clean = jidNormalizedUser(ch.id);
        const prev = state.chats.get(clean) || {};
        state.chats.set(clean, {
          ...prev,
          id: clean,
          subject: ch.subject || prev.subject || '',
          name: pickChatName(clean, ch.subject || ch.name, prev.name),
          unreadCount: ch.unreadCount ?? prev.unreadCount ?? 0,
          timestamp: Math.max(toUnixSec(ch.conversationTimestamp, 0), toUnixSec(prev.timestamp, 0)),
        });
      }
      scheduleSaveCache();
    });

    sock.ev.on('messages.upsert', ({ messages }) => {
      recordMessages(messages);
    });

    sock.ev.on('messages.update', (updates) => {
      for (const up of updates || []) {
        const mid = up?.key?.id;
        if (!mid) continue;
        const editedProto = up?.update?.message?.editedMessage?.message?.protocolMessage;
        const editedText =
          editedProto?.editedMessage?.conversation ||
          editedProto?.editedMessage?.extendedTextMessage?.text ||
          '';
        if (editedText) {
          updateMessageInMemoryAndDb(mid, { text: editedText, edited: true });
        }
        if (up?.update?.message === null || up?.update?.messageStubType === 68) {
          updateMessageInMemoryAndDb(mid, { deleted: true, text: '[Mensagem apagada]' });
        }
      }
    });

    sock.ev.on('messages.reaction', (reactions) => {
      for (const r of reactions || []) {
        const mid = r?.key?.id;
        const emoji = r?.reaction?.text ?? '';
        if (mid) {
          updateMessageInMemoryAndDb(mid, { reaction: String(emoji) });
        }
      }
    });
  } finally {
    state.reconnecting = false;
  }
}

async function resolveTargetJid(query) {
  const raw = String(query || '').trim();
  const qNorm = normText(raw);
  if (!qNorm) return null;

  if (raw.includes('@')) {
    const clean = jidNormalizedUser(raw);
    return { jid: clean, name: displayNameForJid(clean) };
  }

  if (['voce', 'eu', 'mim', 'me', 'self', 'meu numero'].includes(qNorm) && state.selfJid) {
    return { jid: state.selfJid, name: state.selfName || 'Você' };
  }

  const digits = raw.replace(/\D+/g, '');
  if (digits.length >= 8) {
    const normalized = (digits.length === 10 || digits.length === 11) && !digits.startsWith('55')
      ? '55' + digits
      : digits;
    if (state.sock) {
      try {
        const res = await state.sock.onWhatsApp(normalized);
        if (res?.[0]?.exists && res[0].jid) {
          return { jid: res[0].jid, name: displayNameForJid(res[0].jid) };
        }
      } catch {}
    }
    return { jid: `${normalized}@s.whatsapp.net`, name: normalized };
  }

  if (state.selfJid && state.selfName && normText(state.selfName).includes(qNorm)) {
    return { jid: state.selfJid, name: state.selfName };
  }

  const candidates = [];
  const seen = new Set();
  for (const c of state.contacts.values()) {
    const label = c.name || c.notify || '';
    if (!label || seen.has(c.id)) continue;
    seen.add(c.id);
    candidates.push({ jid: c.id, name: label, ts: state.chats.get(c.id)?.timestamp || 0 });
  }
  for (const ch of state.chats.values()) {
    if (!ch.name || seen.has(ch.id)) continue;
    seen.add(ch.id);
    candidates.push({ jid: ch.id, name: ch.name, ts: ch.timestamp || 0 });
  }

  const exact = candidates.filter((c) => normText(c.name) === qNorm);
  if (exact.length) return exact.sort((a, b) => b.ts - a.ts)[0];

  const starts = candidates.filter((c) => normText(c.name).startsWith(qNorm));
  if (starts.length) return starts.sort((a, b) => b.ts - a.ts)[0];

  const partial = candidates.filter((c) => normText(c.name).includes(qNorm));
  if (partial.length) return partial.sort((a, b) => b.ts - a.ts)[0];

  const tokens = qNorm.split(/\s+/).filter((t) => t.length >= 2);
  if (tokens.length > 1) {
    const allTokens = candidates.filter((c) => {
      const cn = normText(c.name);
      return tokens.every((t) => cn.includes(t));
    });
    if (allTokens.length) return allTokens.sort((a, b) => b.ts - a.ts)[0];

    const firstTok = candidates.filter((c) => normText(c.name).includes(tokens[0]));
    if (firstTok.length === 1) return firstTok[0];
  }

  // Fallback fonético para variações de transcrição de voz (ex.: Camille ↔ Camile, Raphael ↔ Rafael, Thiago ↔ Tiago)
  const qPhon = phoneticPt(raw);
  if (qPhon.length >= 3) {
    const phonExact = candidates.filter((c) => phoneticPt(c.name) === qPhon);
    if (phonExact.length) return phonExact.sort((a, b) => b.ts - a.ts)[0];

    const phonStarts = candidates.filter((c) => phoneticPt(c.name).startsWith(qPhon));
    if (phonStarts.length) return phonStarts.sort((a, b) => b.ts - a.ts)[0];

    const phonPartial = candidates.filter((c) => phoneticPt(c.name).includes(qPhon));
    if (phonPartial.length) return phonPartial.sort((a, b) => b.ts - a.ts)[0];

    const maxDist = qPhon.length <= 6 ? 1 : 2;
    let bestFuzzy = null;
    let bestDist = maxDist + 1;
    for (const c of candidates) {
      const words = phoneticPt(c.name).split(/\s+/).filter((w) => w.length >= 3);
      for (const w of words) {
        const d = levenshtein(qPhon, w);
        if (d <= maxDist && (d < bestDist || (d === bestDist && c.ts > (bestFuzzy?.ts || 0)))) {
          bestDist = d;
          bestFuzzy = c;
        }
      }
    }
    if (bestFuzzy) return bestFuzzy;
  }

  return null;
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => { chunks.push(chunk); });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });
}

// Registra no log da ponte (bridge_<instancia>.log) o motivo real de uma falha de envio e devolve
// uma mensagem mais útil que o "bad-request" cru do Baileys.
function describeSendError(where, target, err) {
  const msg = String(err?.message || err);
  const code = err?.output?.statusCode || err?.data?.statusCode || '';
  let data = '';
  try {
    data = err?.data ? JSON.stringify(err.data).slice(0, 400) : '';
  } catch {}
  // Vai para o logger pino (bridge.log na pasta whatsapp_auth), que é o arquivo que a ponte realmente grava.
  logger.error(
    {
      where,
      jid: target?.jid || '?',
      connected: state.connected,
      selfJid: state.selfJid,
      selfLid: state.selfLid,
      msg,
      code,
      data,
      stack: String(err?.stack || '').split('\n').slice(0, 8).join(' | '),
    },
    'SEND_FAIL'
  );
  if (/bad-request/i.test(msg)) {
    return `bad-request (o WhatsApp recusou o envio${code ? `, código ${code}` : ''}). ` +
      'Detalhes gravados em whatsapp_auth\\bridge.log — se persistir, desconecte e leia o QR Code de novo.';
  }
  return msg;
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function simulatePresence(jid, presenceType = 'composing', ms = 320) {
  if (!state.connected || !state.sock || !jid) return;
  try {
    await state.sock.sendPresenceUpdate(presenceType, jid);
    if (ms > 0) {
      await new Promise((r) => setTimeout(r, ms));
    }
    await state.sock.sendPresenceUpdate('paused', jid);
  } catch {}
}

function jidSetForTarget(targetJid) {
  const jids = new Set([targetJid]);
  if (targetJid.endsWith('@lid')) {
    const linked = state.lidToJid.get(targetJid);
    if (linked) jids.add(linked);
  } else {
    const c = state.contacts.get(targetJid);
    if (c?.lid) jids.add(jidNormalizedUser(c.lid));
  }
  return Array.from(jids);
}

function findMessageKeyAndRaw(messageId, fallbackJid = '') {
  const raw = state.rawMessages.get(messageId) || state.rawMediaMessages.get(messageId);
  if (raw?.key) {
    return { key: raw.key, raw };
  }
  const cached = state.messages.find((m) => m.id === messageId) || dbGetMessageById(messageId);
  if (cached) {
    return {
      key: {
        remoteJid: cached.jid || fallbackJid,
        id: cached.id,
        fromMe: Boolean(cached.fromMe),
      },
      raw: null,
      cached,
    };
  }
  if (fallbackJid && messageId) {
    return {
      key: { remoteJid: fallbackJid, id: messageId, fromMe: true },
      raw: null,
    };
  }
  return null;
}

async function resolveParticipantJids(input) {
  const rawList = Array.isArray(input)
    ? input
    : String(input || '')
        .split(/[;,]/)
        .map((s) => s.trim())
        .filter(Boolean);
  const resolved = [];
  for (const item of rawList) {
    if (item.includes('@s.whatsapp.net')) {
      resolved.push(jidNormalizedUser(item));
      continue;
    }
    const target = await resolveTargetJid(item);
    if (target?.jid) {
      const canonical = resolveCanonicalJid(target.jid);
      if (canonical && !canonical.endsWith('@g.us')) {
        resolved.push(canonical);
      }
    }
  }
  return Array.from(new Set(resolved));
}

loadCache();
startSocket();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (req.method === 'GET' && url.pathname === '/status') {
    let totalUnread = 0;
    for (const ch of state.chats.values()) {
      totalUnread += Number(ch.unreadCount || 0);
    }
    return sendJson(res, 200, {
      connected: state.connected,
      instance: INSTANCE,
      port: PORT,
      baileys: BAILEYS_VERSION,
      voiceConvert: true,
      dbEnabled: Boolean(db),
      phone: state.selfJid ? state.selfJid.split('@')[0] : '',
      name: state.selfName,
      hasQr: Boolean(state.qrDataUrl),
      qrDataUrl: state.qrDataUrl,
      contactsCount: state.contacts.size,
      chatsCount: state.chats.size,
      totalUnread,
    });
  }

  if (req.method === 'GET' && url.pathname === '/qr') {
    const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Conectar WhatsApp ao Jarvis</title>
  <meta http-equiv="refresh" content="3" />
  <style>
    body { margin:0; font-family: system-ui, sans-serif; background:#09090b; color:#f4f4f5; display:flex; align-items:center; justify-content:center; min-height:100vh; }
    .card { background:#18181b; border:1px solid #f9731655; border-radius:18px; padding:28px; text-align:center; max-width:380px; box-shadow:0 20px 50px #0009; }
    h1 { font-size:20px; margin:0 0 10px; color:#fb923c; }
    p { font-size:14px; color:#a1a1aa; line-height:1.5; }
    img { background:#fff; padding:12px; border-radius:12px; margin:16px 0; width:260px; height:260px; }
    .ok { color:#4ade80; font-weight:600; font-size:16px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>WhatsApp do Jarvis</h1>
    ${state.connected
      ? `<p class="ok">Conectado como ${state.selfName || state.selfJid.split('@')[0]}!</p><p>Pode fechar esta aba. O Jarvis agora controla o WhatsApp 100% em segundo plano.</p>`
      : state.qrDataUrl
        ? `<p>Abra o WhatsApp no celular → <b>Aparelhos conectados</b> → <b>Conectar aparelho</b> e escaneie abaixo:</p><img src="${state.qrDataUrl}" alt="QR Code WhatsApp" /><p>Atualiza automaticamente...</p>`
        : `<p>Gerando QR Code de conexão... aguarde alguns segundos.</p>`}
  </div>
</body>
</html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }

  if (req.method === 'POST' && url.pathname === '/send') {
    if (!state.connected || !state.sock) {
      return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED', qrUrl: `http://127.0.0.1:${PORT}/qr` });
    }
    const body = await readJsonBody(req);
    const to = String(body.to || '').trim();
    const message = String(body.message || '').trim();
    const quotedMessageId = String(body.quotedMessageId || '').trim();
    const simulateTyping = body.simulateTyping !== false;
    if (!to || !message) {
      return sendJson(res, 400, { ok: false, error: 'MISSING_PARAMS' });
    }
    const target = await resolveTargetJid(to);
    if (!target) {
      return sendJson(res, 404, { ok: false, error: 'CONTACT_NOT_FOUND' });
    }
    try {
      if (simulateTyping) {
        await simulatePresence(target.jid, 'composing', 300);
      }
      const msgPayload = { text: message };
      if (body.mentions) {
        const mentionJids = await resolveParticipantJids(body.mentions);
        if (mentionJids.length > 0) msgPayload.mentions = mentionJids;
      }
      const sendOpts = {};
      if (quotedMessageId) {
        const ref = findMessageKeyAndRaw(quotedMessageId, target.jid);
        if (ref?.raw) {
          sendOpts.quoted = ref.raw;
        } else if (ref?.key) {
          sendOpts.quoted = {
            key: ref.key,
            message: { conversation: ref.cached?.text || '' },
          };
        }
      }
      const sent = await state.sock.sendMessage(target.jid, msgPayload, sendOpts);
      cacheRawSentMessage(sent);
      const sentMsgObj = {
        key: { id: sent?.key?.id, remoteJid: target.jid, fromMe: true },
        message: {
          conversation: message,
          ...(quotedMessageId
            ? {
                extendedTextMessage: {
                  text: message,
                  contextInfo: {
                    stanzaId: quotedMessageId,
                    quotedMessage: { conversation: sendOpts.quoted?.message?.conversation || '' },
                  },
                },
              }
            : {}),
        },
        messageTimestamp: Math.floor(Date.now() / 1000),
      };
      recordMessages([sentMsgObj]);
      return sendJson(res, 200, {
        ok: true,
        jid: target.jid,
        name: target.name,
        messageId: sent?.key?.id || '',
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: describeSendError('/send', target, err) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/media') {
    const id = url.searchParams.get('id') || '';
    const asDownload = url.searchParams.get('download') === '1';
    if (!id) {
      return sendJson(res, 400, { ok: false, error: 'MISSING_ID' });
    }
    let cached = state.downloadedMedia.get(id);
    if (!cached) {
      const rawMsg = state.rawMediaMessages.get(id);
      if (!rawMsg || !state.connected || !state.sock) {
        return sendJson(res, 404, { ok: false, error: 'MEDIA_NOT_AVAILABLE' });
      }
      try {
        const buf = await downloadMediaMessage(
          rawMsg,
          'buffer',
          {},
          {
            logger,
            reuploadRequest: state.sock.updateMediaMessage,
          }
        );
        const meta = extractMediaMeta(rawMsg);
        cached = {
          buf: Buffer.isBuffer(buf) ? buf : Buffer.from(buf),
          contentType: meta?.mimetype || 'image/jpeg',
        };
        state.downloadedMedia.set(id, cached);
        if (state.downloadedMedia.size > 50) {
          const oldestKey = state.downloadedMedia.keys().next().value;
          if (oldestKey) state.downloadedMedia.delete(oldestKey);
        }
      } catch (err) {
        return sendJson(res, 502, { ok: false, error: err?.message || 'MEDIA_DOWNLOAD_FAILED' });
      }
    }
    const ext = cached.contentType.includes('png')
      ? 'png'
      : cached.contentType.includes('webp')
        ? 'webp'
        : cached.contentType.includes('mp4')
          ? 'mp4'
          : cached.contentType.includes('ogg') || cached.contentType.includes('opus')
            ? 'ogg'
            : cached.contentType.includes('mpeg') || cached.contentType.includes('mp3')
              ? 'mp3'
              : cached.contentType.includes('m4a') || cached.contentType.includes('aac')
                ? 'm4a'
                : cached.contentType.includes('wav')
                  ? 'wav'
                  : cached.contentType.includes('pdf')
                    ? 'pdf'
                    : cached.contentType.includes('wordprocessingml')
                      ? 'docx'
                      : cached.contentType.includes('spreadsheetml')
                        ? 'xlsx'
                        : 'jpg';
    const headers = {
      'Content-Type': cached.contentType,
      'Cache-Control': 'public, max-age=3600',
    };
    if (asDownload) {
      headers['Content-Disposition'] = `attachment; filename="whatsapp_${id}.${ext}"`;
    }
    res.writeHead(200, headers);
    return res.end(cached.buf);
  }

  if (req.method === 'GET' && url.pathname === '/avatar') {
    const rawJid = url.searchParams.get('jid') || '';
    if (!rawJid || !state.connected || !state.sock) {
      res.writeHead(404);
      return res.end();
    }
    const clean = jidNormalizedUser(rawJid);
    const cached = state.avatars.get(clean);
    const now = Date.now();
    if (cached && now - cached.ts < (cached.buf ? 3600_000 : 900_000)) {
      if (!cached.buf) {
        res.writeHead(404);
        return res.end();
      }
      res.writeHead(200, {
        'Content-Type': cached.contentType || 'image/jpeg',
        'Cache-Control': 'public, max-age=1800',
      });
      return res.end(cached.buf);
    }

    let pending = avatarInFlight.get(clean);
    if (!pending) {
      pending = (async () => {
        try {
          const candidates = [clean];
          if (clean.endsWith('@lid')) {
            const linked = state.lidToJid.get(clean);
            if (linked) candidates.push(linked);
          }
          let picUrl = '';
          for (const candidate of candidates) {
            try {
              picUrl = (await state.sock.profilePictureUrl(candidate, 'preview')) || '';
              if (picUrl) break;
            } catch {}
          }
          if (!picUrl) {
            const entry = { buf: null, contentType: '', ts: Date.now() };
            state.avatars.set(clean, entry);
            return entry;
          }
          const imgRes = await fetch(picUrl);
          if (!imgRes.ok) {
            const entry = { buf: null, contentType: '', ts: Date.now() };
            state.avatars.set(clean, entry);
            return entry;
          }
          const buf = Buffer.from(await imgRes.arrayBuffer());
          const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
          const entry = { buf, contentType, ts: Date.now() };
          state.avatars.set(clean, entry);
          return entry;
        } catch {
          const entry = { buf: null, contentType: '', ts: Date.now() };
          state.avatars.set(clean, entry);
          return entry;
        } finally {
          avatarInFlight.delete(clean);
        }
      })();
      avatarInFlight.set(clean, pending);
    }

    const result = await pending;
    if (!result?.buf) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      'Content-Type': result.contentType || 'image/jpeg',
      'Cache-Control': 'public, max-age=1800',
    });
    return res.end(result.buf);
  }

  if (req.method === 'GET' && url.pathname === '/chats') {
    const limit = Math.min(Number(url.searchParams.get('limit') || 30), 100);
    const q = normText(url.searchParams.get('q') || '');
    const mergedByCanonical = new Map();
    for (const ch of state.chats.values()) {
      const canonicalId = resolveCanonicalJid(ch.id);
      const prev = mergedByCanonical.get(canonicalId);
      const nextTs = Number(ch.timestamp || 0);
      const prevTs = Number(prev?.timestamp || 0);
      if (!prev) {
        mergedByCanonical.set(canonicalId, {
          ...ch,
          id: canonicalId,
          name: displayNameForJid(canonicalId),
          phone: phoneForJid(canonicalId),
          unreadCount: Number(ch.unreadCount || 0),
          timestamp: nextTs,
        });
      } else {
        mergedByCanonical.set(canonicalId, {
          ...prev,
          id: canonicalId,
          name: displayNameForJid(canonicalId),
          phone: phoneForJid(canonicalId),
          unreadCount: Math.max(Number(prev.unreadCount || 0), Number(ch.unreadCount || 0)),
          timestamp: Math.max(prevTs, nextTs),
          lastMessage: nextTs >= prevTs ? (ch.lastMessage || prev.lastMessage) : (prev.lastMessage || ch.lastMessage),
        });
      }
    }
    let list = Array.from(mergedByCanonical.values());
    if (q) {
      const qPhon = phoneticPt(q);
      list = list.filter(
        (ch) =>
          normText(ch.name).includes(q) ||
          normText(ch.id).includes(q) ||
          normText(ch.phone).includes(q) ||
          (qPhon.length >= 3 && phoneticPt(ch.name).includes(qPhon))
      );
    }
    list = list.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, limit);
    return sendJson(res, 200, { ok: true, connected: state.connected, chats: list });
  }

  if (req.method === 'GET' && url.pathname === '/contacts') {
    const limit = Math.min(Number(url.searchParams.get('limit') || 80), 300);
    const q = normText(url.searchParams.get('q') || '');
    let list = [];
    for (const c of state.contacts.values()) {
      if (c.id.endsWith('@lid') && state.lidToJid.has(c.id)) continue;
      const name = c.name || c.notify || '';
      if (!name) continue;
      if (
        q &&
        !normText(name).includes(q) &&
        !normText(c.id).includes(q) &&
        !(phoneticPt(q).length >= 3 && phoneticPt(name).includes(phoneticPt(q)))
      ) continue;
      const lidTs = c.lid ? state.chats.get(jidNormalizedUser(c.lid))?.timestamp || 0 : 0;
      list.push({
        id: c.id,
        name,
        phone: c.id.split('@')[0],
        ts: Math.max(state.chats.get(c.id)?.timestamp || 0, lidTs),
      });
    }
    list = list.sort((a, b) => (b.ts - a.ts) || a.name.localeCompare(b.name)).slice(0, limit);
    return sendJson(res, 200, { ok: true, connected: state.connected, contacts: list, total: state.contacts.size });
  }

  if (req.method === 'POST' && url.pathname === '/send-media') {
    if (!state.connected || !state.sock) {
      return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    }
    const body = await readJsonBody(req);
    const to = String(body.to || '').trim();
    const b64 = String(body.base64 || '').trim();
    const mimetype = String(body.mimetype || 'application/octet-stream');
    const fileName = String(body.fileName || 'arquivo');
    const caption = String(body.caption || '');
    let ptt = Boolean(body.ptt || body.asVoice);
    // Nota de voz (bolha de voz) enviada pela ponte NÃO baixa no celular de outras pessoas (só no chat "Você"),
    // enquanto o mesmo áudio como áudio comum (ogg/opus) baixa e toca para todos. Por isso o padrão é áudio comum.
    // Para experimentar a nota de voz de verdade, crie o arquivo "ptt_on.flag" em whatsapp_auth.
    const pttOffTest = ptt && !fs.existsSync(path.join(AUTH_DIR, 'ptt_on.flag'));
    const quotedMessageId = String(body.quotedMessageId || '').trim();
    if (!to || !b64) {
      return sendJson(res, 400, { ok: false, error: 'MISSING_PARAMS' });
    }
    const target = await resolveTargetJid(to);
    if (!target) {
      return sendJson(res, 404, { ok: false, error: 'CONTACT_NOT_FOUND' });
    }
    try {
      const buf = Buffer.from(b64, 'base64');
      let payload;
      if (mimetype.startsWith('image/')) {
        payload = { image: buf, caption, mimetype };
      } else if (mimetype.startsWith('video/')) {
        payload = { video: buf, caption, mimetype };
      } else if (mimetype.startsWith('audio/')) {
        if (ptt) {
          await simulatePresence(target.jid, 'recording', 450);
        }
        let audioBuf = buf;
        let audioMime = mimetype;
        if (ptt) {
          const converted = await convertToVoiceNote(buf);
          if (converted) {
            audioBuf = converted;
            audioMime = 'audio/ogg; codecs=opus';
          } else if (!/ogg/i.test(mimetype)) {
            return sendJson(res, 500, { ok: false, error: 'Não consegui converter o áudio para Nota de Voz (ffmpeg indisponível). Rode "npm install" em backend/whatsapp_bridge.' });
          } else {
            audioMime = 'audio/ogg; codecs=opus';
          }
        }
        payload = { audio: audioBuf, mimetype: audioMime, ptt: pttOffTest ? false : ptt };
      } else {
        payload = { document: buf, mimetype, fileName, caption };
      }
      const sendOpts = {};
      if (quotedMessageId) {
        const ref = findMessageKeyAndRaw(quotedMessageId, target.jid);
        if (ref?.raw) sendOpts.quoted = ref.raw;
      }
      // Nota de voz: o celular sobe o áudio em /mms/ptt (directPath t62.7117-24). O Baileys sobe tudo em
      // /mms/audio (t62.7114-24), que só abre no próprio chat "Você" e dá "não foi possível baixar" para os outros.
      const pathOriginal = MEDIA_PATH_MAP.audio;
      if (ptt && !pttOffTest) MEDIA_PATH_MAP.audio = '/mms/ptt';
      let sent;
      try {
        if (ptt && !pttOffTest && !sendOpts.quoted && payload.audio) {
          try {
            sent = await sendVoiceNoteLikePhone(target.jid, payload.audio);
          } catch (e) {
            logger.warn({ err: String(e?.message || e) }, 'ptt: envio estilo celular falhou, usando envio padrao');
          }
        }
        if (!sent) sent = await state.sock.sendMessage(target.jid, payload, sendOpts);
      } finally {
        MEDIA_PATH_MAP.audio = pathOriginal;
      }
      cacheRawSentMessage(sent);
      if (ptt) {
        // Diagnóstico: confere se o blob criptografado realmente existe no servidor do WhatsApp.
        const am = sent?.message?.audioMessage;
        const diag = {
          to: target.jid, mime: am?.mimetype, seconds: am?.seconds, fileLength: String(am?.fileLength || ''),
          waveform: am?.waveform?.length || 0, hasKey: Boolean(am?.mediaKey?.length), directPath: am?.directPath || '',
        };
        try {
          const u = am?.url || (am?.directPath ? `https://mmg.whatsapp.net${am.directPath}` : '');
          if (u) {
            const r = await fetch(u, { method: 'GET', headers: { Range: 'bytes=0-15' } });
            diag.blobStatus = r.status;
            diag.blobSize = r.headers.get('content-range') || r.headers.get('content-length') || '';
          }
        } catch (e) { diag.blobErr = String(e?.message || e); }
        logger.warn(diag, 'ptt: audio enviado (diagnostico)');
      }
      recordMessages([{
        key: { id: sent?.key?.id, remoteJid: target.jid, fromMe: true },
        message: { conversation: caption || (ptt ? '[Áudio de voz]' : `[Arquivo: ${fileName}]`) },
        messageTimestamp: Math.floor(Date.now() / 1000),
      }]);
      return sendJson(res, 200, { ok: true, jid: target.jid, name: target.name, messageId: sent?.key?.id || '', ptt });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: describeSendError('/send-media', target, err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/read') {
    const body = await readJsonBody(req);
    const to = String(body.to || '').trim();
    const toNorm = normText(to);
    let updated = 0;
    if (['all', 'todas', 'todos', 'tudo'].includes(toNorm)) {
      for (const [k, ch] of state.chats.entries()) {
        if (ch.unreadCount) {
          ch.unreadCount = 0;
          state.chats.set(k, ch);
          updated++;
        }
      }
      if (updated) scheduleSaveCache();
      return sendJson(res, 200, { ok: true, cleared: updated });
    }
    const resolved = await resolveTargetJid(to);
    const canonical = resolveCanonicalJid(resolved?.jid || to);
    for (const [k, ch] of state.chats.entries()) {
      if (k === to || k === canonical || resolveCanonicalJid(k) === canonical) {
        if (ch.unreadCount) {
          ch.unreadCount = 0;
          state.chats.set(k, ch);
          updated++;
        }
      }
    }
    if (updated) scheduleSaveCache();
    return sendJson(res, 200, { ok: true, cleared: updated, name: resolved?.name || displayNameForJid(canonical) });
  }

  if (req.method === 'GET' && url.pathname === '/unread') {
    const limit = Math.min(Number(url.searchParams.get('limit') || 20), 60);
    const mergedByCanonical = new Map();
    for (const ch of state.chats.values()) {
      if (!ch.unreadCount || Number(ch.unreadCount) <= 0) continue;
      const canonicalId = resolveCanonicalJid(ch.id);
      const prev = mergedByCanonical.get(canonicalId);
      const nextTs = Number(ch.timestamp || 0);
      const prevTs = Number(prev?.timestamp || 0);
      if (!prev) {
        mergedByCanonical.set(canonicalId, {
          id: canonicalId,
          name: displayNameForJid(canonicalId),
          phone: phoneForJid(canonicalId),
          unreadCount: Number(ch.unreadCount || 0),
          timestamp: nextTs,
          lastMessage: ch.lastMessage || '',
        });
      } else {
        mergedByCanonical.set(canonicalId, {
          ...prev,
          unreadCount: Math.max(prev.unreadCount, Number(ch.unreadCount || 0)),
          timestamp: Math.max(prevTs, nextTs),
          lastMessage: nextTs >= prevTs ? (ch.lastMessage || prev.lastMessage) : (prev.lastMessage || ch.lastMessage),
        });
      }
    }
    const unreadChats = Array.from(mergedByCanonical.values())
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
      .slice(0, limit);
    const totalUnread = unreadChats.reduce((acc, c) => acc + c.unreadCount, 0);
    return sendJson(res, 200, { ok: true, connected: state.connected, totalUnread, chats: unreadChats });
  }

  if (req.method === 'GET' && url.pathname === '/groups') {
    const limit = Math.min(Number(url.searchParams.get('limit') || 30), 100);
    const q = normText(url.searchParams.get('q') || '');
    const qPhon = phoneticPt(q);
    let groups = Array.from(state.chats.values())
      .filter((ch) => String(ch.id || '').endsWith('@g.us'))
      .map((ch) => ({
        id: ch.id,
        name: displayNameForJid(ch.id),
        unreadCount: Number(ch.unreadCount || 0),
        timestamp: Number(ch.timestamp || 0),
        lastMessage: ch.lastMessage || '',
      }));
    if (q) {
      groups = groups.filter(
        (g) =>
          normText(g.name).includes(q) ||
          (qPhon.length >= 3 && phoneticPt(g.name).includes(qPhon))
      );
    }
    groups = groups.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, limit);
    return sendJson(res, 200, { ok: true, connected: state.connected, groups, total: groups.length });
  }

  if (req.method === 'GET' && url.pathname === '/search-messages') {
    const qRaw = String(url.searchParams.get('q') || '').trim();
    const q = normText(qRaw);
    const to = (url.searchParams.get('to') || '').trim();
    const limit = Math.min(Number(url.searchParams.get('limit') || 15), 80);
    if (!q) {
      return sendJson(res, 400, { ok: false, error: 'MISSING_QUERY' });
    }
    let filterJids = null;
    if (to) {
      const target = await resolveTargetJid(to);
      if (target) {
        filterJids = jidSetForTarget(target.jid);
      }
    }
    let matches = [];
    const dbHits = dbSearchMessages(qRaw, filterJids, limit);
    if (Array.isArray(dbHits) && dbHits.length > 0) {
      matches = dbHits.map((m) => ({ ...m, chatName: displayNameForJid(m.jid) }));
    } else {
      let list = state.messages;
      if (filterJids) {
        const set = new Set(filterJids);
        list = list.filter((m) => set.has(m.jid));
      }
      matches = list
        .filter((m) => normText(m.text).includes(q) || normText(m.transcript).includes(q))
        .slice(-limit)
        .map((m) => ({
          ...m,
          chatName: displayNameForJid(m.jid),
        }));
    }
    return sendJson(res, 200, { ok: true, connected: state.connected, messages: matches, total: matches.length });
  }

  if (req.method === 'POST' && url.pathname === '/reset-auth') {
    try {
      await state.sock?.logout();
    } catch {}
    for (const f of fs.readdirSync(AUTH_DIR)) {
      if (f !== 'store_cache.json' && !f.startsWith('whatsapp_history.db')) {
        fs.rmSync(path.join(AUTH_DIR, f), { recursive: true, force: true });
      }
    }
    state.connected = false;
    state.qrString = '';
    state.qrDataUrl = '';
    setTimeout(() => { startSocket(); }, 600);
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET' && url.pathname === '/messages') {
    const limit = Math.min(Number(url.searchParams.get('limit') || 15), 100);
    const to = (url.searchParams.get('to') || '').trim();
    let filterJids = null;
    let resolvedTarget = null;
    if (to) {
      resolvedTarget = await resolveTargetJid(to);
      if (resolvedTarget) {
        filterJids = jidSetForTarget(resolvedTarget.jid);
      }
    }

    let messagesOut = [];
    if (db && (resolvedTarget || !to)) {
      const rows = dbQueryMessages(filterJids, limit);
      if (Array.isArray(rows) && rows.length > 0) {
        messagesOut = rows;
      }
    }
    if (messagesOut.length === 0) {
      let list = state.messages;
      if (filterJids) {
        const set = new Set(filterJids);
        list = list.filter((m) => set.has(m.jid));
      } else if (to) {
        const qn = normText(to);
        list = list.filter((m) => normText(m.senderName).includes(qn));
      }
      messagesOut = list.slice(-limit);
    }
    return sendJson(res, 200, {
      ok: true,
      connected: state.connected,
      messages: messagesOut,
    });
  }

  if (req.method === 'POST' && url.pathname === '/message-transcript') {
    const body = await readJsonBody(req);
    const id = String(body.id || '').trim();
    const transcript = String(body.transcript || '').trim();
    if (!id || !transcript) return sendJson(res, 400, { ok: false, error: 'MISSING_PARAMS' });
    updateMessageInMemoryAndDb(id, { transcript });
    return sendJson(res, 200, { ok: true, id });
  }

  if (req.method === 'POST' && url.pathname === '/react') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const body = await readJsonBody(req);
    const to = String(body.to || '').trim();
    const messageId = String(body.messageId || '').trim();
    const emoji = String(body.emoji ?? '');
    if (!to || !messageId) return sendJson(res, 400, { ok: false, error: 'MISSING_PARAMS' });
    const target = await resolveTargetJid(to);
    if (!target) return sendJson(res, 404, { ok: false, error: 'CONTACT_NOT_FOUND' });
    const ref = findMessageKeyAndRaw(messageId, target.jid);
    if (!ref?.key) return sendJson(res, 404, { ok: false, error: 'MESSAGE_NOT_FOUND' });
    try {
      await state.sock.sendMessage(target.jid, { react: { text: emoji, key: ref.key } });
      updateMessageInMemoryAndDb(messageId, { reaction: emoji });
      return sendJson(res, 200, { ok: true, jid: target.jid, messageId, emoji });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/edit') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const body = await readJsonBody(req);
    const to = String(body.to || '').trim();
    const messageId = String(body.messageId || '').trim();
    const newText = String(body.newText || '').trim();
    if (!to || !messageId || !newText) return sendJson(res, 400, { ok: false, error: 'MISSING_PARAMS' });
    const target = await resolveTargetJid(to);
    if (!target) return sendJson(res, 404, { ok: false, error: 'CONTACT_NOT_FOUND' });
    const ref = findMessageKeyAndRaw(messageId, target.jid);
    if (!ref?.key) return sendJson(res, 404, { ok: false, error: 'MESSAGE_NOT_FOUND' });
    try {
      await state.sock.sendMessage(target.jid, { text: newText, edit: ref.key });
      updateMessageInMemoryAndDb(messageId, { text: newText, edited: true });
      return sendJson(res, 200, { ok: true, jid: target.jid, messageId });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/delete') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const body = await readJsonBody(req);
    const to = String(body.to || '').trim();
    const messageId = String(body.messageId || '').trim();
    if (!to || !messageId) return sendJson(res, 400, { ok: false, error: 'MISSING_PARAMS' });
    const target = await resolveTargetJid(to);
    if (!target) return sendJson(res, 404, { ok: false, error: 'CONTACT_NOT_FOUND' });
    const ref = findMessageKeyAndRaw(messageId, target.jid);
    if (!ref?.key) return sendJson(res, 404, { ok: false, error: 'MESSAGE_NOT_FOUND' });
    try {
      await state.sock.sendMessage(target.jid, { delete: ref.key });
      updateMessageInMemoryAndDb(messageId, { deleted: true, text: '[Mensagem apagada]' });
      return sendJson(res, 200, { ok: true, jid: target.jid, messageId });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/forward') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const body = await readJsonBody(req);
    const messageId = String(body.messageId || '').trim();
    const to = String(body.to || '').trim();
    if (!messageId || !to) return sendJson(res, 400, { ok: false, error: 'MISSING_PARAMS' });
    const target = await resolveTargetJid(to);
    if (!target) return sendJson(res, 404, { ok: false, error: 'CONTACT_NOT_FOUND' });
    const ref = findMessageKeyAndRaw(messageId, '');
    if (!ref) return sendJson(res, 404, { ok: false, error: 'MESSAGE_NOT_FOUND' });
    try {
      let sent;
      if (ref.raw) {
        sent = await state.sock.sendMessage(target.jid, { forward: ref.raw });
      } else {
        const text = ref.cached?.text || '[Mensagem encaminhada]';
        sent = await state.sock.sendMessage(target.jid, { text });
      }
      cacheRawSentMessage(sent);
      return sendJson(res, 200, { ok: true, jid: target.jid, name: target.name, messageId: sent?.key?.id || '' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/send-poll') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const body = await readJsonBody(req);
    const to = String(body.to || '').trim();
    const name = String(body.name || '').trim();
    const options = Array.isArray(body.options) ? body.options.map((o) => String(o).trim()).filter(Boolean) : [];
    const selectableCount = Math.max(1, Number(body.selectableCount || 1));
    if (!to || !name || options.length < 2) return sendJson(res, 400, { ok: false, error: 'MISSING_PARAMS' });
    const target = await resolveTargetJid(to);
    if (!target) return sendJson(res, 404, { ok: false, error: 'CONTACT_NOT_FOUND' });
    try {
      const sent = await state.sock.sendMessage(target.jid, {
        poll: { name, values: options.slice(0, 12), selectableCount },
      });
      cacheRawSentMessage(sent);
      recordMessages([{
        key: { id: sent?.key?.id, remoteJid: target.jid, fromMe: true },
        message: { conversation: `[Enquete] ${name}: ${options.join(' / ')}` },
        messageTimestamp: Math.floor(Date.now() / 1000),
      }]);
      return sendJson(res, 200, { ok: true, jid: target.jid, name: target.name, messageId: sent?.key?.id || '' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/send-location') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const body = await readJsonBody(req);
    const to = String(body.to || '').trim();
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    const name = String(body.name || '');
    const address = String(body.address || '');
    if (!to || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return sendJson(res, 400, { ok: false, error: 'MISSING_PARAMS' });
    }
    const target = await resolveTargetJid(to);
    if (!target) return sendJson(res, 404, { ok: false, error: 'CONTACT_NOT_FOUND' });
    try {
      const sent = await state.sock.sendMessage(target.jid, {
        location: { degreesLatitude: latitude, degreesLongitude: longitude, name, address },
      });
      cacheRawSentMessage(sent);
      return sendJson(res, 200, { ok: true, jid: target.jid, name: target.name, messageId: sent?.key?.id || '' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/send-contact') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const body = await readJsonBody(req);
    const to = String(body.to || '').trim();
    const contactName = String(body.contactName || '').trim();
    const contactPhoneRaw = String(body.contactPhone || '').replace(/\D+/g, '');
    if (!to || !contactName || !contactPhoneRaw) return sendJson(res, 400, { ok: false, error: 'MISSING_PARAMS' });
    const target = await resolveTargetJid(to);
    if (!target) return sendJson(res, 404, { ok: false, error: 'CONTACT_NOT_FOUND' });
    const waid = (contactPhoneRaw.length === 10 || contactPhoneRaw.length === 11) && !contactPhoneRaw.startsWith('55')
      ? `55${contactPhoneRaw}`
      : contactPhoneRaw;
    const vcard = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `FN:${contactName}`,
      `TEL;type=CELL;type=VOICE;waid=${waid}:+${waid}`,
      'END:VCARD',
    ].join('\n');
    try {
      const sent = await state.sock.sendMessage(target.jid, {
        contacts: { displayName: contactName, contacts: [{ vcard }] },
      });
      cacheRawSentMessage(sent);
      return sendJson(res, 200, { ok: true, jid: target.jid, name: target.name, messageId: sent?.key?.id || '' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/group-create') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const body = await readJsonBody(req);
    const subject = String(body.subject || '').trim();
    const partJids = await resolveParticipantJids(body.participants);
    if (!subject || partJids.length === 0) return sendJson(res, 400, { ok: false, error: 'MISSING_PARAMS' });
    try {
      const created = await state.sock.groupCreate(subject, partJids);
      return sendJson(res, 200, { ok: true, groupJid: created?.id || '', subject, participants: partJids });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/group-participants') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const body = await readJsonBody(req);
    const groupQuery = String(body.group || '').trim();
    const action = String(body.action || 'add').trim();
    const partJids = await resolveParticipantJids(body.participants);
    const target = await resolveTargetJid(groupQuery);
    if (!target?.jid?.endsWith('@g.us') || partJids.length === 0) {
      return sendJson(res, 400, { ok: false, error: 'GROUP_OR_PARTICIPANTS_INVALID' });
    }
    try {
      const resUpd = await state.sock.groupParticipantsUpdate(target.jid, partJids, action);
      return sendJson(res, 200, { ok: true, groupJid: target.jid, action, result: resUpd });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/group-update') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const body = await readJsonBody(req);
    const target = await resolveTargetJid(String(body.group || '').trim());
    if (!target?.jid?.endsWith('@g.us')) return sendJson(res, 404, { ok: false, error: 'GROUP_NOT_FOUND' });
    try {
      if (body.subject !== undefined && String(body.subject).trim()) {
        await state.sock.groupUpdateSubject(target.jid, String(body.subject).trim());
      }
      if (body.description !== undefined) {
        await state.sock.groupUpdateDescription(target.jid, String(body.description));
      }
      return sendJson(res, 200, { ok: true, groupJid: target.jid });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/group-invite') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const target = await resolveTargetJid(String(url.searchParams.get('group') || '').trim());
    if (!target?.jid?.endsWith('@g.us')) return sendJson(res, 404, { ok: false, error: 'GROUP_NOT_FOUND' });
    try {
      const code = await state.sock.groupInviteCode(target.jid);
      return sendJson(res, 200, { ok: true, groupJid: target.jid, code, link: `https://chat.whatsapp.com/${code}` });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/group-info') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const target = await resolveTargetJid(String(url.searchParams.get('group') || '').trim());
    if (!target?.jid?.endsWith('@g.us')) return sendJson(res, 404, { ok: false, error: 'GROUP_NOT_FOUND' });
    try {
      const meta = await state.sock.groupMetadata(target.jid);
      return sendJson(res, 200, {
        ok: true,
        id: meta.id,
        subject: meta.subject,
        desc: meta.desc || '',
        size: meta.size || meta.participants?.length || 0,
        participants: (meta.participants || []).map((p) => ({
          id: p.id,
          name: displayNameForJid(p.id),
          admin: p.admin || null,
        })),
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/chat-action') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const body = await readJsonBody(req);
    const to = String(body.to || '').trim();
    const action = String(body.action || '').toLowerCase().trim();
    const target = await resolveTargetJid(to);
    if (!target) return sendJson(res, 404, { ok: false, error: 'CONTACT_NOT_FOUND' });
    try {
      if (action === 'archive' || action === 'unarchive') {
        const lastList = dbQueryMessages([target.jid], 1) || state.messages.filter((m) => m.jid === target.jid).slice(-1);
        const last = lastList?.[0];
        const lastMsgPayload = last
          ? { key: { remoteJid: target.jid, id: last.id, fromMe: Boolean(last.fromMe) }, messageTimestamp: last.timestamp || Math.floor(Date.now() / 1000) }
          : undefined;
        await state.sock.chatModify(
          { archive: action === 'archive', ...(lastMsgPayload ? { lastMessages: [lastMsgPayload] } : {}) },
          target.jid
        );
      } else if (action === 'pin' || action === 'unpin') {
        await state.sock.chatModify({ pin: action === 'pin' }, target.jid);
      } else if (action === 'mute' || action === 'unmute') {
        const hours = Number(body.durationHours || 8);
        const muteTs = action === 'mute' ? Date.now() + Math.max(1, hours) * 3600_000 : null;
        await state.sock.chatModify({ mute: muteTs }, target.jid);
      } else {
        return sendJson(res, 400, { ok: false, error: 'INVALID_CHAT_ACTION' });
      }
      return sendJson(res, 200, { ok: true, jid: target.jid, name: target.name, action });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/presence') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const body = await readJsonBody(req);
    const target = await resolveTargetJid(String(body.to || '').trim());
    if (!target) return sendJson(res, 404, { ok: false, error: 'CONTACT_NOT_FOUND' });
    try {
      await state.sock.sendPresenceUpdate(String(body.state || 'composing'), target.jid);
      return sendJson(res, 200, { ok: true, jid: target.jid });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/check-number') {
    if (!state.connected || !state.sock) return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    const raw = String(url.searchParams.get('phone') || '').replace(/\D+/g, '');
    if (raw.length < 8) return sendJson(res, 400, { ok: false, error: 'INVALID_PHONE' });
    const normalized = (raw.length === 10 || raw.length === 11) && !raw.startsWith('55') ? `55${raw}` : raw;
    try {
      const resCheck = await state.sock.onWhatsApp(normalized);
      const item = resCheck?.[0];
      return sendJson(res, 200, {
        ok: true,
        exists: Boolean(item?.exists),
        jid: item?.jid || '',
        phone: normalized,
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/incoming-events') {
    const since = Number(url.searchParams.get('since') || 0);
    const events = state.incomingEvents.filter((e) => Number(e.timestamp || 0) > since);
    return sendJson(res, 200, { ok: true, connected: state.connected, instance: INSTANCE, events });
  }

  if (req.method === 'GET' && url.pathname === '/resolve') {
    const to = (url.searchParams.get('to') || '').trim();
    if (!to) return sendJson(res, 400, { ok: false, error: 'MISSING_TO' });
    const target = await resolveTargetJid(to);
    if (!target) return sendJson(res, 200, { ok: true, found: false });
    const canonical = resolveCanonicalJid(target.jid);
    return sendJson(res, 200, {
      ok: true,
      found: true,
      jid: canonical,
      name: displayNameForJid(canonical) || target.name,
      phone: phoneForJid(canonical),
    });
  }

  if (req.method === 'POST' && url.pathname === '/sync-contacts') {
    if (!state.connected || !state.sock) {
      return sendJson(res, 503, { ok: false, error: 'NOT_CONNECTED' });
    }
    const r = await syncPhonebookContacts(state.sock, true);
    return sendJson(res, 200, { ...r, totalContacts: state.contacts.size, lidMappings: state.lidToJid.size });
  }

  if (req.method === 'POST' && url.pathname === '/reset-session') {
    const body = await readJsonBody(req);
    const to = String(body.to || '').trim();
    const target = to
      ? await resolveTargetJid(to)
      : state.selfJid
        ? { jid: state.selfJid, name: state.selfName || 'Você' }
        : null;
    if (!target?.jid) {
      return sendJson(res, 404, { ok: false, error: 'CONTACT_NOT_FOUND' });
    }
    const jids = new Set(jidSetForTarget(target.jid));
    if (state.selfJid && resolveCanonicalJid(target.jid) === state.selfJid) {
      jids.add(state.selfJid);
      if (state.selfLid) jids.add(state.selfLid);
    }
    const prefixes = Array.from(jids)
      .map((j) => String(j || '').split('@')[0].split(':')[0].trim())
      .filter(Boolean);
    const removed = [];
    try {
      for (const fname of fs.readdirSync(AUTH_DIR)) {
        if (!fname.startsWith('session-')) continue;
        if (prefixes.some((p) => fname.startsWith(`session-${p}.`) || fname.startsWith(`session-${p}_`))) {
          fs.rmSync(path.join(AUTH_DIR, fname), { force: true });
          removed.push(fname);
        }
      }
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
    return sendJson(res, 200, { ok: true, jid: target.jid, prefixes, removed });
  }

  if (req.method === 'POST' && url.pathname === '/logout') {
    try {
      await state.sock?.logout();
    } catch {}
    state.connected = false;
    state.qrString = '';
    state.qrDataUrl = '';
    state.chats.clear();
    state.messages = [];
    state.contacts.clear();
    state.lidToJid.clear();
    state.rawMediaMessages.clear();
    state.rawMessages.clear();
    state.downloadedMedia.clear();
    state.incomingEvents = [];
    try {
      if (db) db.exec('DELETE FROM messages;');
    } catch {}
    try {
      if (fs.existsSync(CACHE_FILE)) fs.unlinkSync(CACHE_FILE);
      if (fs.existsSync(MEDIA_CACHE_FILE)) fs.unlinkSync(MEDIA_CACHE_FILE);
    } catch {}
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Jarvis WhatsApp Bridge listening on http://127.0.0.1:${PORT}`);
});
