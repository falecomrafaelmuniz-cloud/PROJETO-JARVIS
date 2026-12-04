import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import pino from 'pino';
import QRCode from 'qrcode';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  jidNormalizedUser,
  downloadMediaMessage,
} from '@whiskeysockets/baileys';

const PORT = Number(process.env.JARVIS_WA_PORT || 3011);
const AUTH_DIR = path.join(process.env.LOCALAPPDATA || os.homedir(), 'Jarvis', 'whatsapp_auth');
const CACHE_FILE = path.join(AUTH_DIR, 'store_cache.json');
const MEDIA_CACHE_FILE = path.join(AUTH_DIR, 'media_cache.json');

fs.mkdirSync(AUTH_DIR, { recursive: true });

const logger = pino({ level: 'silent' });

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
  messages: [], // { id, jid, fromMe, senderName, text, timestamp, mediaType?, thumbnail?, hasMedia? }
  avatars: new Map(), // jid -> { buf: Buffer | null, contentType: string, ts: number }
  rawMediaMessages: new Map(), // msgId -> raw Baileys msg (on-demand download)
  downloadedMedia: new Map(), // msgId -> { buf: Buffer, contentType: string }
  reconnecting: false,
};
const avatarInFlight = new Map();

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
  const media = img || vid || aud;
  if (!media) return null;
  let thumbnail = '';
  if (media.jpegThumbnail) {
    try {
      const b64 = Buffer.from(media.jpegThumbnail).toString('base64');
      if (b64) thumbnail = `data:image/jpeg;base64,${b64}`;
    } catch {}
  }
  return {
    mediaType: img ? 'image' : vid ? 'video' : 'audio',
    mimetype: media.mimetype || (img ? 'image/jpeg' : vid ? 'video/mp4' : 'audio/ogg; codecs=opus'),
    thumbnail,
    hasMedia: true,
  };
}

function extractMessageText(msg) {
  const m = msg?.message;
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    (m.audioMessage ? '[Áudio]' : '') ||
    (m.imageMessage ? '[Imagem]' : '') ||
    (m.videoMessage ? '[Vídeo]' : '') ||
    (m.documentMessage ? '[Documento]' : '') ||
    ''
  );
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
      if (mediaMeta) {
        state.rawMediaMessages.set(id, msg);
        if (state.rawMediaMessages.size > 2000) {
          const oldestKey = state.rawMediaMessages.keys().next().value;
          if (oldestKey) state.rawMediaMessages.delete(oldestKey);
        }
      }
      const existingMsg = state.messages.find((x) => x.id === id);
      if (!existingMsg) {
        state.messages.push({
          id,
          jid: cleanJid,
          fromMe: Boolean(msg.key?.fromMe),
          senderName: msg.key?.fromMe ? state.selfName || 'Você' : senderName,
          text,
          timestamp: ts,
          ...(mediaMeta
            ? {
                mediaType: mediaMeta.mediaType,
                thumbnail: mediaMeta.thumbnail,
                hasMedia: true,
              }
            : {}),
        });
        if (state.messages.length > 8500) {
          state.messages.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
          state.messages = state.messages.slice(-8000);
        }
      } else if (mediaMeta && !existingMsg.hasMedia) {
        existingMsg.mediaType = mediaMeta.mediaType;
        existingMsg.thumbnail = mediaMeta.thumbnail;
        existingMsg.hasMedia = true;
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
      auth: authState,
      logger,
      printQRInTerminal: false,
      browser: ['Jarvis', 'Desktop', '3.0.0'],
      syncFullHistory: true,
      markOnlineOnConnect: false,
    });
    state.sock = sock;

    sock.ev.on('creds.update', saveCreds);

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
        state.selfLid = sock.user?.lid ? jidNormalizedUser(sock.user.lid) : '';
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

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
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
    if (!to || !message) {
      return sendJson(res, 400, { ok: false, error: 'MISSING_PARAMS' });
    }
    const target = await resolveTargetJid(to);
    if (!target) {
      return sendJson(res, 404, { ok: false, error: 'CONTACT_NOT_FOUND' });
    }
    try {
      const sent = await state.sock.sendMessage(target.jid, { text: message });
      recordMessages([{
        key: { id: sent?.key?.id, remoteJid: target.jid, fromMe: true },
        message: { conversation: message },
        messageTimestamp: Math.floor(Date.now() / 1000),
      }]);
      return sendJson(res, 200, {
        ok: true,
        jid: target.jid,
        name: target.name,
        messageId: sent?.key?.id || '',
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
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
        payload = { audio: buf, mimetype, ptt: false };
      } else {
        payload = { document: buf, mimetype, fileName, caption };
      }
      const sent = await state.sock.sendMessage(target.jid, payload);
      recordMessages([{
        key: { id: sent?.key?.id, remoteJid: target.jid, fromMe: true },
        message: { conversation: caption || `[Arquivo: ${fileName}]` },
        messageTimestamp: Math.floor(Date.now() / 1000),
      }]);
      return sendJson(res, 200, { ok: true, jid: target.jid, name: target.name, messageId: sent?.key?.id || '' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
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
    const q = normText(url.searchParams.get('q') || '');
    const to = (url.searchParams.get('to') || '').trim();
    const limit = Math.min(Number(url.searchParams.get('limit') || 15), 50);
    if (!q) {
      return sendJson(res, 400, { ok: false, error: 'MISSING_QUERY' });
    }
    let list = state.messages;
    if (to) {
      const target = await resolveTargetJid(to);
      if (target) {
        const jids = new Set([target.jid]);
        if (target.jid.endsWith('@lid')) {
          const linked = state.lidToJid.get(target.jid);
          if (linked) jids.add(linked);
        } else {
          const c = state.contacts.get(target.jid);
          if (c?.lid) jids.add(jidNormalizedUser(c.lid));
        }
        list = list.filter((m) => jids.has(m.jid));
      }
    }
    const matches = list
      .filter((m) => normText(m.text).includes(q))
      .slice(-limit)
      .map((m) => ({
        ...m,
        chatName: displayNameForJid(m.jid),
      }));
    return sendJson(res, 200, { ok: true, connected: state.connected, messages: matches, total: matches.length });
  }

  if (req.method === 'POST' && url.pathname === '/reset-auth') {
    try {
      await state.sock?.logout();
    } catch {}
    for (const f of fs.readdirSync(AUTH_DIR)) {
      if (f !== 'store_cache.json') {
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
    const limit = Math.min(Number(url.searchParams.get('limit') || 15), 50);
    const to = (url.searchParams.get('to') || '').trim();
    let list = state.messages;
    if (to) {
      const target = await resolveTargetJid(to);
      if (target) {
        const jids = new Set([target.jid]);
        if (target.jid.endsWith('@lid')) {
          const linked = state.lidToJid.get(target.jid);
          if (linked) jids.add(linked);
        } else {
          const c = state.contacts.get(target.jid);
          if (c?.lid) jids.add(jidNormalizedUser(c.lid));
        }
        list = list.filter((m) => jids.has(m.jid));
      } else {
        const qn = normText(to);
        list = list.filter((m) => normText(m.senderName).includes(qn));
      }
    }
    return sendJson(res, 200, {
      ok: true,
      connected: state.connected,
      messages: list.slice(-limit),
    });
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
    state.downloadedMedia.clear();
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
