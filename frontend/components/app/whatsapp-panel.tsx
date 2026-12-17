'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCheck,
  Download,
  Loader2,
  LogOut,
  MessageCircle,
  Mic,
  Paperclip,
  Phone,
  QrCode,
  RefreshCw,
  Reply,
  Search,
  Send,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { useRoomContext } from '@livekit/components-react';
import { PanelHeaderControls, usePanelMinimized } from '@/components/app/panel-header-controls';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import { cn } from '@/lib/shadcn/utils';

interface WaStatus {
  connected: boolean;
  phone?: string;
  name?: string;
  hasQr?: boolean;
  qrDataUrl?: string;
  contactsCount?: number;
  chatsCount?: number;
  totalUnread?: number;
}

interface WaChat {
  id: string;
  name: string;
  phone?: string;
  unreadCount: number;
  timestamp: number;
  lastMessage: string;
}

interface WaContact {
  id: string;
  name: string;
  phone: string;
  ts: number;
}

interface WaMessage {
  id: string;
  jid: string;
  fromMe: boolean;
  senderName: string;
  text: string;
  timestamp: number;
  mediaType?: 'image' | 'video' | 'audio' | 'document';
  fileName?: string;
  thumbnail?: string;
  hasMedia?: boolean;
  quotedId?: string;
  quotedText?: string;
  reaction?: string;
  edited?: boolean;
  deleted?: boolean;
  transcript?: string;
}

interface WhatsAppPanelProps {
  isOpen?: boolean;
  onClose?: () => void;
}

function formatTime(ts?: number): string {
  if (!ts) return '';
  try {
    return new Date(ts * 1000).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function getInitials(name: string): string {
  const parts = String(name || '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function renderWaMessageText(text: string): React.ReactNode {
  if (!text) return null;
  const parts = text.split(/(https?:\/\/[^\s<>"')]+|\*[^*\n]+\*)/g);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith('http://') || part.startsWith('https://')) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="underline text-cyan-300 hover:text-cyan-200 break-all"
        >
          {part}
        </a>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length >= 3) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(1, -1)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function WaAvatar({
  jid,
  name,
  instance = 'pessoal',
  className,
}: {
  jid: string;
  name: string;
  instance?: 'pessoal' | 'clinica';
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [jid, instance]);

  const isGroup = jid.endsWith('@g.us');

  return (
    <div
      className={cn(
        'relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-zinc-700/70 bg-zinc-800 text-[11px] font-bold text-zinc-200 select-none',
        isGroup && 'bg-emerald-950/60 text-emerald-300 border-emerald-500/30',
        className
      )}
    >
      <span>{getInitials(name)}</span>
      {!failed && jid && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/whatsapp?action=avatar&instance=${instance}&jid=${encodeURIComponent(jid)}`}
          alt={name}
          loading="lazy"
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
    </div>
  );
}

function WaMediaPreview({ msg, instance = 'pessoal' }: { msg: WaMessage; instance?: 'pessoal' | 'clinica' }) {
  const [fullUrl, setFullUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLoadFull = async () => {
    if (loading || fullUrl) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/whatsapp?action=media&instance=${instance}&id=${encodeURIComponent(msg.id)}`);
      if (!res.ok) {
        setError('Mídia indisponível no cache');
        return;
      }
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      setFullUrl(objectUrl);
    } catch {
      setError('Falha ao baixar');
    } finally {
      setLoading(false);
    }
  };

  if (msg.mediaType === 'document') {
    return (
      <a
        href={`/api/whatsapp?action=media&instance=${instance}&id=${encodeURIComponent(msg.id)}&download=1`}
        download
        className="mt-1 mb-1 inline-flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-black/40 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-500/20"
      >
        <Download className="size-3.5 text-emerald-400" />
        Baixar {msg.fileName || 'documento'}
      </a>
    );
  }

  if (fullUrl) {
    if (msg.mediaType === 'audio') {
      return (
        <div className="mt-1 mb-1 flex items-center gap-2 rounded-lg border border-zinc-700/60 bg-black/40 p-1.5">
          <audio src={fullUrl} controls autoPlay className="h-8 w-56 max-w-full" />
          <a
            href={`/api/whatsapp?action=media&instance=${instance}&id=${encodeURIComponent(msg.id)}&download=1`}
            download
            title="Salvar áudio"
            className="inline-flex items-center rounded-md bg-black/70 p-1.5 text-zinc-100 hover:bg-black/90"
          >
            <Download className="size-3.5" />
          </a>
        </div>
      );
    }
    return (
      <div className="relative mt-1 mb-1 overflow-hidden rounded-lg border border-zinc-700/60 bg-black/40">
        {msg.mediaType === 'video' ? (
          <video src={fullUrl} controls className="max-h-64 max-w-full rounded-lg" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={fullUrl} alt="Imagem do WhatsApp" className="max-h-64 max-w-full rounded-lg object-contain" />
        )}
        <a
          href={`/api/whatsapp?action=media&instance=${instance}&id=${encodeURIComponent(msg.id)}&download=1`}
          download
          title="Salvar arquivo"
          className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-md bg-black/70 px-2 py-1 text-[10px] text-zinc-100 hover:bg-black/90"
        >
          <Download className="size-3" />
          Salvar
        </a>
      </div>
    );
  }

  if (msg.mediaType === 'audio') {
    return (
      <button
        type="button"
        onClick={handleLoadFull}
        disabled={loading}
        title="Clique para baixar e ouvir o áudio"
        className="mt-1 mb-1 inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25 cursor-pointer"
      >
        {loading ? (
          <>
            <Loader2 className="size-3.5 animate-spin" />
            Carregando áudio...
          </>
        ) : error ? (
          <span className="text-amber-300">{error}</span>
        ) : (
          <>
            <Volume2 className="size-3.5 text-emerald-400" />
            Ouvir áudio
          </>
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleLoadFull}
      disabled={loading}
      title="Clique para baixar a mídia"
      className="group relative mt-1 mb-1 flex h-36 w-52 items-center justify-center overflow-hidden rounded-lg border border-zinc-700/70 bg-zinc-900/90 cursor-pointer"
    >
      {msg.thumbnail && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={msg.thumbnail}
          alt="Prévia"
          className="absolute inset-0 h-full w-full scale-105 object-cover blur-[6px] brightness-75 transition group-hover:brightness-90"
        />
      )}
      <span className="relative z-10 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/65 px-3 py-1.5 text-[11px] font-medium text-zinc-100 shadow-lg backdrop-blur-sm">
        {loading ? (
          <>
            <Loader2 className="size-3.5 animate-spin" />
            Baixando...
          </>
        ) : error ? (
          <span>{error}</span>
        ) : (
          <>
            <Download className="size-3.5 text-emerald-400" />
            {msg.mediaType === 'video' ? 'Baixar vídeo' : 'Baixar foto'}
          </>
        )}
      </span>
    </button>
  );
}

export function WhatsAppPanel({ isOpen = false, onClose }: WhatsAppPanelProps) {
  const room = useRoomContext();
  const [minimized, toggleMinimized, setMinimized] = usePanelMinimized('jarvis-panel-min-whatsapp-v1', false);
  const { style: dragStyle, isDragging, isResizingEdge, dragHandlers } =
    useDraggableFloating('jarvis-pos-whatsapp-v1');

  const [activeInstance, setActiveInstance] = useState<'pessoal' | 'clinica'>('pessoal');
  const [status, setStatus] = useState<WaStatus>({ connected: false });
  const [leftTab, setLeftTab] = useState<'chats' | 'contacts'>('chats');
  const [search, setSearch] = useState('');
  const [chats, setChats] = useState<WaChat[]>([]);
  const [contacts, setContacts] = useState<WaContact[]>([]);
  const [selectedTarget, setSelectedTarget] = useState<{ jid: string; name: string; phone?: string } | null>(null);
  const [messages, setMessages] = useState<WaMessage[]>([]);
  const [replyingTo, setReplyingTo] = useState<WaMessage | null>(null);
  const [precadastroPickMode, setPrecadastroPickMode] = useState<{ active: boolean; baseUrl?: string } | null>(null);
  const [sendAsVoice, setSendAsVoice] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recCancelRef = useRef(false);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [composer, setComposer] = useState('');
  const [newNumber, setNewNumber] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [bridgeError, setBridgeError] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const flash = useCallback((msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 3500);
  }, []);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch(`/api/whatsapp?action=status&instance=${activeInstance}`, { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as WaStatus;
        setStatus(data);
        setBridgeError('');
        return data;
      }
      const err = (await res.json().catch(() => null)) as { detail?: string } | null;
      setBridgeError(err?.detail || 'A ponte do WhatsApp não respondeu.');
    } catch {
      setBridgeError('Não foi possível falar com o servidor do Jarvis.');
    }
    return null;
  }, [activeInstance]);

  const fetchChats = useCallback(async (q = '') => {
    try {
      const res = await fetch(
        `/api/whatsapp?action=chats&instance=${activeInstance}&limit=60&q=${encodeURIComponent(q)}`,
        { cache: 'no-store' }
      );
      if (res.ok) {
        const data = await res.json();
        setChats(data.chats || []);
      }
    } catch {}
  }, [activeInstance]);

  const fetchContacts = useCallback(async (q = '') => {
    try {
      const res = await fetch(
        `/api/whatsapp?action=contacts&instance=${activeInstance}&limit=120&q=${encodeURIComponent(q)}`,
        { cache: 'no-store' }
      );
      if (res.ok) {
        const data = await res.json();
        setContacts(data.contacts || []);
      }
    } catch {}
  }, [activeInstance]);

  const fetchMessages = useCallback(async (toJid: string) => {
    if (!toJid) return;
    try {
      const res = await fetch(
        `/api/whatsapp?action=messages&instance=${activeInstance}&limit=40&to=${encodeURIComponent(toJid)}`,
        { cache: 'no-store' }
      );
      if (res.ok) {
        const data = await res.json();
        setMessages(data.messages || []);
      }
    } catch {}
  }, [activeInstance]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    const st = await fetchStatus();
    if (st?.connected) {
      await Promise.all([
        fetchChats(search),
        leftTab === 'contacts' ? fetchContacts(search) : Promise.resolve(),
        selectedTarget ? fetchMessages(selectedTarget.jid) : Promise.resolve(),
      ]);
    }
    setLoading(false);
  }, [fetchStatus, fetchChats, fetchContacts, fetchMessages, search, leftTab, selectedTarget]);

  useEffect(() => {
    if (!isOpen) return;
    refreshAll();
    const id = setInterval(() => {
      fetchStatus().then((st) => {
        if (st?.connected) {
          fetchChats(search);
          if (selectedTarget) fetchMessages(selectedTarget.jid);
        }
      });
    }, 3000);
    return () => clearInterval(id);
  }, [isOpen, refreshAll, fetchStatus, fetchChats, fetchMessages, search, selectedTarget]);

  useEffect(() => {
    if (!isOpen || !status.connected) return;
    const t = setTimeout(() => {
      if (leftTab === 'chats') fetchChats(search);
      else fetchContacts(search);
    }, 180);
    return () => clearTimeout(t);
  }, [isOpen, status.connected, leftTab, search, fetchChats, fetchContacts]);

  useEffect(() => {
    if (selectedTarget && status.connected) {
      fetchMessages(selectedTarget.jid);
    }
  }, [selectedTarget, status.connected, fetchMessages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  useEffect(() => {
    const applyOpenChatPacket = (raw: unknown) => {
      const pkt = raw as { jid?: string; name?: string; phone?: string; instance?: string } | null | undefined;
      if (!pkt?.jid) return;
      const targetInst: 'pessoal' | 'clinica' =
        String(pkt.instance || 'pessoal').toLowerCase().trim() === 'clinica' ? 'clinica' : 'pessoal';
      const targetJid = String(pkt.jid);
      const targetName = String(pkt.name || targetJid);
      const targetPhone = pkt.phone ? String(pkt.phone) : undefined;

      if (typeof window !== 'undefined') {
        const w = window as unknown as { __jarvisPendingWaChat?: unknown };
        if (w.__jarvisPendingWaChat) w.__jarvisPendingWaChat = null;
      }

      setActiveInstance((prev) => (prev === targetInst ? prev : targetInst));
      setSelectedTarget({ jid: targetJid, name: targetName, phone: targetPhone });
      setReplyingTo(null);
      setLeftTab('chats');

      void (async () => {
        try {
          await fetch('/api/whatsapp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'read', instance: targetInst, to: targetJid }),
          });
          const res = await fetch(
            `/api/whatsapp?action=messages&instance=${targetInst}&limit=40&to=${encodeURIComponent(targetJid)}`,
            { cache: 'no-store' }
          );
          if (res.ok) {
            const data = await res.json();
            setMessages(data.messages || []);
          }
        } catch {}
      })();
    };

    const handleEvent = (e: Event) => {
      const custom = e as CustomEvent<unknown>;
      applyOpenChatPacket(custom.detail);
    };

    window.addEventListener('jarvis:whatsapp-open-chat', handleEvent);

    if (isOpen && typeof window !== 'undefined') {
      const pending = (window as unknown as { __jarvisPendingWaChat?: unknown }).__jarvisPendingWaChat;
      if (pending) {
        applyOpenChatPacket(pending);
      }
    }

    return () => {
      window.removeEventListener('jarvis:whatsapp-open-chat', handleEvent);
    };
  }, [isOpen]);

  useEffect(() => {
    const activatePick = (raw: unknown) => {
      const detail = (raw as { baseUrl?: string } | null | undefined) || {};
      if (typeof window !== 'undefined') {
        const w = window as unknown as { __jarvisPendingWaPrecadastro?: unknown };
        if (w.__jarvisPendingWaPrecadastro) w.__jarvisPendingWaPrecadastro = null;
      }
      setMinimized(false);
      setPrecadastroPickMode({ active: true, baseUrl: detail.baseUrl || '' });
      setLeftTab('chats');
    };

    const handlePickEvent = (e: Event) => {
      activatePick((e as CustomEvent<unknown>).detail);
    };

    window.addEventListener('jarvis:whatsapp-pick-precadastro', handlePickEvent);
    if (isOpen && typeof window !== 'undefined') {
      const pending = (window as unknown as { __jarvisPendingWaPrecadastro?: unknown }).__jarvisPendingWaPrecadastro;
      if (pending) activatePick(pending);
    }
    return () => {
      window.removeEventListener('jarvis:whatsapp-pick-precadastro', handlePickEvent);
    };
  }, [isOpen, setMinimized]);

  const handleSelectChat = async (jid: string, name: string, phone?: string) => {
    setSelectedTarget({ jid, name, phone });
    setReplyingTo(null);

    if (precadastroPickMode?.active) {
      const baseUrlPick = precadastroPickMode.baseUrl || '';
      setPrecadastroPickMode(null);
      setSending(true);
      try {
        const cleanName = name.replace(/\s*\(voc[êe]\)\s*$/i, '').trim() || name;
        const rawPhone = phone || (!jid.endsWith('@g.us') && !jid.endsWith('@lid') ? jid.split('@')[0] : '');
        const linkRes = await fetch('/api/clinica', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'criar_precadastro',
            nome: cleanName,
            telefone: rawPhone,
            base_url: baseUrlPick,
            enviar_whatsapp: false,
          }),
        });
        const linkData = await linkRes.json();
        if (!linkRes.ok || !linkData.ok || !linkData.url) {
          flash(linkData.erro || 'Falha ao gerar link de pré-cadastro.');
          return;
        }
        const msg =
          `Olá, *${cleanName}*! 😊\n` +
          'Para agilizar seu atendimento na *Clínica Odontológica* e evitar preenchimento na recepção, ' +
          'preencha seu pré-cadastro e anamnese rapidinho por este link exclusivo (leva menos de 2 min):\n\n' +
          `🔗 ${linkData.url}\n\n` +
          'Assim que clicar em *Enviar Cadastro*, sua ficha já fica pronta no nosso sistema. Qualquer dúvida, responda por aqui mesmo! 🦷';

        const sendRes = await fetch('/api/whatsapp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'send',
            instance: activeInstance,
            to: jid,
            message: msg,
          }),
        });
        const sendData = await sendRes.json();
        if (sendRes.ok && sendData.ok) {
          flash(`Link de pré-cadastro enviado para ${name}!`);
          await fetchMessages(jid);
          await fetchChats(search);
        } else {
          flash(`Erro ao enviar no WhatsApp: ${sendData.error || 'falha'}`);
        }
      } catch {
        flash('Erro ao gerar/enviar pré-cadastro.');
      } finally {
        setSending(false);
      }
      return;
    }

    try {
      await fetch('/api/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'read', instance: activeInstance, to: jid }),
      });
      fetchChats(search);
    } catch {}
  };

  const handleStartNumberChat = () => {
    const digits = newNumber.replace(/\D+/g, '');
    if (digits.length < 8) {
      flash('Informe um número válido com DDD.');
      return;
    }
    const norm = (digits.length === 10 || digits.length === 11) && !digits.startsWith('55')
      ? `55${digits}`
      : digits;
    setSelectedTarget({ jid: `${norm}@s.whatsapp.net`, name: `+${norm}` });
    setReplyingTo(null);
    setNewNumber('');
  };

  const handleSendText = async () => {
    const text = composer.trim();
    if (!text || !selectedTarget || sending) return;
    setSending(true);
    try {
      const res = await fetch('/api/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send',
          instance: activeInstance,
          to: selectedTarget.jid,
          message: text,
          ...(replyingTo?.id ? { quotedMessageId: replyingTo.id } : {}),
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setComposer('');
        setReplyingTo(null);
        await fetchMessages(selectedTarget.jid);
        await fetchChats(search);
      } else {
        flash(`Erro ao enviar: ${data.error || 'falha desconhecida'}`);
      }
    } catch {
      flash('Erro de conexão com a ponte WhatsApp.');
    } finally {
      setSending(false);
    }
  };

  const stopRecordingTimer = () => {
    if (recTimerRef.current) {
      clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
  };

  const startRecording = async () => {
    if (!selectedTarget || recording) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      flash('Este navegador não suporta gravação de áudio.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(
        (m) => MediaRecorder.isTypeSupported(m)
      );
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recChunksRef.current = [];
      recCancelRef.current = false;
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) recChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        stopRecordingTimer();
        setRecording(false);
        setRecSeconds(0);
        if (recCancelRef.current || !recChunksRef.current.length) return;
        const type = (rec.mimeType || mime || 'audio/webm').split(';')[0];
        const ext = type.includes('ogg') ? 'ogg' : type.includes('mp4') ? 'm4a' : 'webm';
        const blob = new Blob(recChunksRef.current, { type });
        void sendFileObj(new File([blob], `voz-${Date.now()}.${ext}`, { type }), true);
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
      setRecSeconds(0);
      recTimerRef.current = setInterval(() => setRecSeconds((s) => s + 1), 1000);
    } catch {
      flash('Não consegui acessar o microfone. Libere a permissão e tente de novo.');
    }
  };

  const finishRecording = (cancel: boolean) => {
    recCancelRef.current = cancel;
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') rec.stop();
  };

  const handleSendFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await sendFileObj(file, sendAsVoice);
  };

  const sendFileObj = async (file: File, asVoice: boolean) => {
    if (!selectedTarget) return;
    if (file.size > 12 * 1024 * 1024) {
      flash('Arquivo muito grande (máx. 12 MB).');
      return;
    }
    setSending(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = String(reader.result || '');
          resolve(res.includes(',') ? res.split(',')[1] : res);
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const res = await fetch('/api/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send-media',
          instance: activeInstance,
          to: selectedTarget.jid,
          base64,
          mimetype: file.type || 'application/octet-stream',
          fileName: file.name,
          caption: composer.trim(),
          ptt: asVoice,
          ...(replyingTo?.id ? { quotedMessageId: replyingTo.id } : {}),
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setComposer('');
        setReplyingTo(null);
        flash(`Arquivo "${file.name}" enviado!`);
        await fetchMessages(selectedTarget.jid);
        await fetchChats(search);
      } else {
        flash(`Erro ao enviar arquivo: ${data.error || 'falha'}`);
      }
    } catch {
      flash('Falha ao ler/enviar arquivo.');
    } finally {
      setSending(false);
    }
  };

  const handleReactMessage = async (msg: WaMessage, emoji: string) => {
    if (!selectedTarget) return;
    try {
      const res = await fetch('/api/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'react',
          instance: activeInstance,
          to: selectedTarget.jid,
          messageId: msg.id,
          emoji: msg.reaction === emoji ? '' : emoji,
        }),
      });
      if (res.ok) {
        await fetchMessages(selectedTarget.jid);
      }
    } catch {}
  };

  const handleDeleteMessage = async (msg: WaMessage) => {
    if (!selectedTarget) return;
    try {
      const res = await fetch('/api/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete',
          instance: activeInstance,
          to: selectedTarget.jid,
          messageId: msg.id,
        }),
      });
      if (res.ok) {
        await fetchMessages(selectedTarget.jid);
        flash('Mensagem apagada para todos.');
      }
    } catch {}
  };

  const handleMarkRead = async () => {
    if (!selectedTarget) return;
    await fetch('/api/whatsapp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'read', instance: activeInstance, to: selectedTarget.jid }),
    });
    fetchChats(search);
    flash('Conversa marcada como lida.');
  };

  const handleResetAuth = async () => {
    setLoading(true);
    await fetch('/api/whatsapp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reset-auth', instance: activeInstance }),
    });
    setSelectedTarget(null);
    setMessages([]);
    setReplyingTo(null);
    setTimeout(fetchStatus, 1200);
    setLoading(false);
    flash('Sessão reiniciada. Escaneie o novo QR Code.');
  };

  const handleAskJarvisReply = async () => {
    if (!selectedTarget || !room?.localParticipant) return;
    try {
      const prompt = `Leia as últimas mensagens do WhatsApp de "${selectedTarget.name}" usando ler_mensagens_whatsapp e me sugira ou envie uma resposta adequada.`;
      await room.localParticipant.sendText(prompt, { topic: 'lk.chat' });
      flash(`Pedido enviado ao Jarvis para "${selectedTarget.name}".`);
    } catch {
      flash('Conecte-se à sala do Jarvis para usar assistência por IA.');
    }
  };

  if (!isOpen) return null;

  return (
    <div
      style={dragStyle}
      data-hud-panel="whatsapp"
      {...dragHandlers}
      title="Arraste pela barra superior para mover · Puxe qualquer borda ou canto para aumentar ou diminuir"
      className={cn(
        'pointer-events-auto fixed top-14 left-1/2 w-[94vw] max-w-[820px] -translate-x-1/2 rounded-2xl border border-emerald-500/35 bg-zinc-950/92 text-zinc-100 shadow-[0_20px_60px_rgba(0,0,0,0.85)] backdrop-blur-xl transition-shadow',
        precadastroPickMode?.active ? 'z-[60]' : 'z-40',
        (isDragging || isResizingEdge) && 'ring-2 ring-emerald-400/75 border-emerald-400/75'
      )}
    >
      {/* Header arrastável */}
      <div
        data-drag-handle="true"
        className="flex cursor-grab items-center justify-between border-b border-emerald-500/20 px-4 py-2.5 active:cursor-grabbing"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-xl border border-emerald-400/40 bg-emerald-500/15 text-emerald-300">
            <MessageCircle className="size-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-xs font-bold tracking-wider uppercase text-emerald-300">
              WhatsApp Command Center
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold',
                  status.connected
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-amber-500/20 text-amber-300'
                )}
              >
                <span
                  className={cn(
                    'size-1.5 rounded-full',
                    status.connected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                  )}
                />
                {status.connected ? 'Online' : 'Desconectado'}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400">
              {status.connected
                ? `${status.name || 'Conectado'} (+${status.phone || ''}) • ${status.contactsCount ?? 0} contatos • ${status.chatsCount ?? 0} conversas`
                : 'Pareamento direto em segundo plano (sem depender de tela)'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5" data-no-drag="true">
          <div className="mr-1 inline-flex rounded-lg border border-zinc-800 bg-zinc-900/90 p-0.5 text-[10px]">
            {(['pessoal', 'clinica'] as const).map((inst) => (
              <button
                key={inst}
                type="button"
                onClick={() => {
                  if (inst === activeInstance) return;
                  setActiveInstance(inst);
                  setSelectedTarget(null);
                  setMessages([]);
                  setChats([]);
                  setContacts([]);
                  setReplyingTo(null);
                  setStatus({ connected: false });
                }}
                className={cn(
                  'rounded-md px-2 py-0.5 font-semibold transition cursor-pointer',
                  activeInstance === inst
                    ? 'bg-emerald-500/25 text-emerald-200'
                    : 'text-zinc-400 hover:text-zinc-200'
                )}
              >
                {inst === 'pessoal' ? 'Pessoal' : 'Clínica'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={refreshAll}
            title="Atualizar conversas e contatos"
            className="inline-flex size-7 items-center justify-center rounded-lg border border-zinc-700/70 bg-zinc-900/70 text-zinc-300 hover:border-emerald-500/50 hover:text-emerald-200 cursor-pointer"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          </button>
          <button
            type="button"
            onClick={handleResetAuth}
            title="Desconectar / Gerar novo QR Code"
            className="inline-flex size-7 items-center justify-center rounded-lg border border-zinc-700/70 bg-zinc-900/70 text-zinc-300 hover:border-amber-500/50 hover:text-amber-200 cursor-pointer"
          >
            <LogOut className="size-3.5" />
          </button>
          <PanelHeaderControls
            minimized={minimized}
            onToggleMinimize={toggleMinimized}
            onClose={onClose}
          />
        </div>
      </div>

      {!minimized && (
        <div className="wa-body flex flex-col p-3" data-no-drag="true">
          {precadastroPickMode?.active && (
            <div className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border border-emerald-400/50 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-100">
              <span>
                <b>Pré-Cadastro da Clínica:</b> clique no paciente ou contato abaixo para enviar o formulário de cadastro na hora.
              </span>
              <button
                type="button"
                onClick={() => setPrecadastroPickMode(null)}
                className="shrink-0 rounded-md border border-emerald-400/40 px-2 py-0.5 text-[11px] font-semibold hover:bg-emerald-500/20 cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          )}
          {!status.connected ? (
            <div className="flex flex-col items-center justify-center gap-3 py-8 text-center">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                <QrCode className="size-4" />
                Conecte seu WhatsApp ao Jarvis (1 única vez)
              </div>
              <p className="max-w-md text-xs text-zinc-400">
                Abra o WhatsApp no celular → <b>Aparelhos conectados</b> → <b>Conectar aparelho</b> e aponte para o QR Code abaixo:
              </p>
              {status.qrDataUrl ? (
                <img
                  src={status.qrDataUrl}
                  alt="QR Code WhatsApp"
                  className="size-56 rounded-xl bg-white p-2.5 shadow-lg"
                />
              ) : bridgeError ? (
                <div className="flex max-w-md flex-col items-center gap-2 rounded-xl border border-red-900/60 bg-red-950/30 p-4 text-xs text-red-300">
                  <span className="font-semibold">Não foi possível iniciar o WhatsApp</span>
                  <span className="break-words text-red-200/80">{bridgeError}</span>
                </div>
              ) : (
                <div className="flex size-56 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900/60 text-xs text-zinc-400">
                  Gerando QR Code...
                </div>
              )}
            </div>
          ) : (
            <div className="wa-grid grid h-[450px] shrink-0 grid-cols-1 gap-3 md:grid-cols-[290px_1fr]">
              {/* Coluna Esquerda: Conversas & Contatos */}
              <div className="flex min-h-0 flex-col rounded-xl border border-zinc-800/90 bg-zinc-900/55 p-2.5">
                <div className="mb-2 grid grid-cols-2 gap-1 rounded-lg bg-zinc-950/80 p-1">
                  <button
                    type="button"
                    onClick={() => setLeftTab('chats')}
                    className={cn(
                      'flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition cursor-pointer',
                      leftTab === 'chats'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'text-zinc-400 hover:text-zinc-200'
                    )}
                  >
                    <MessageCircle className="size-3.5" />
                    Conversas
                  </button>
                  <button
                    type="button"
                    onClick={() => setLeftTab('contacts')}
                    className={cn(
                      'flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition cursor-pointer',
                      leftTab === 'contacts'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'text-zinc-400 hover:text-zinc-200'
                    )}
                  >
                    <Users className="size-3.5" />
                    Contatos
                  </button>
                </div>

                {/* Busca */}
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-zinc-500" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={
                      leftTab === 'chats' ? 'Buscar conversa...' : 'Buscar em 1.800+ contatos...'
                    }
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950/80 py-1.5 pr-2.5 pl-8 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/60 focus:outline-none"
                  />
                </div>

                {/* Iniciar por número */}
                <div className="mb-2 flex gap-1">
                  <div className="relative flex-1">
                    <Phone className="pointer-events-none absolute top-2 left-2 size-3 text-zinc-500" />
                    <input
                      value={newNumber}
                      onChange={(e) => setNewNumber(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleStartNumberChat();
                      }}
                      placeholder="Novo nº com DDD..."
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950/70 py-1 pr-2 pl-6 text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:border-emerald-500/60 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleStartNumberChat}
                    title="Abrir conversa com esse número"
                    className="inline-flex items-center justify-center rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2 text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                  >
                    <UserPlus className="size-3.5" />
                  </button>
                </div>

                {/* Lista */}
                <div className="flex-1 space-y-1 overflow-y-auto pr-1">
                  {leftTab === 'chats' ? (
                    chats.length === 0 ? (
                      <p className="py-6 text-center text-xs text-zinc-500">
                        Nenhuma conversa encontrada.
                      </p>
                    ) : (
                      chats.map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => handleSelectChat(ch.id, ch.name, ch.phone)}
                          className={cn(
                            'flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition cursor-pointer',
                            selectedTarget?.jid === ch.id
                              ? 'border-emerald-500/50 bg-emerald-500/15'
                              : 'border-transparent bg-zinc-950/45 hover:border-zinc-800 hover:bg-zinc-900'
                          )}
                        >
                          <WaAvatar jid={ch.id} name={ch.name} instance={activeInstance} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-semibold text-zinc-100">
                                {ch.name}
                              </span>
                              <span className="shrink-0 text-[10px] text-zinc-500">
                                {formatTime(ch.timestamp)}
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center justify-between gap-2">
                              <span className="truncate text-[11px] text-zinc-400">
                                {ch.lastMessage || 'Sem mensagens recentes'}
                              </span>
                              {ch.unreadCount > 0 && (
                                <span className="shrink-0 rounded-full bg-emerald-500 px-1.5 py-0.2 text-[10px] font-bold text-zinc-950">
                                  {ch.unreadCount}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      ))
                    )
                  ) : contacts.length === 0 ? (
                    <p className="py-6 text-center text-xs text-zinc-500">
                      Nenhum contato encontrado.
                    </p>
                  ) : (
                    contacts.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => handleSelectChat(c.id, c.name, c.phone ? `+${c.phone}` : undefined)}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition cursor-pointer',
                          selectedTarget?.jid === c.id
                            ? 'border-emerald-500/50 bg-emerald-500/15'
                            : 'border-transparent bg-zinc-950/45 hover:border-zinc-800 hover:bg-zinc-900'
                        )}
                      >
                        <WaAvatar jid={c.id} name={c.name} instance={activeInstance} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-zinc-100">{c.name}</div>
                          <div className="truncate text-[10px] text-zinc-500">+{c.phone}</div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>

              {/* Coluna Direita: Chat Ativo + Envio Completo */}
              <div className="flex min-h-0 flex-col rounded-xl border border-zinc-800/90 bg-zinc-900/55">
                {!selectedTarget ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-zinc-400">
                    <MessageCircle className="size-9 text-emerald-400/50" />
                    <p className="text-sm font-medium text-zinc-200">
                      Selecione uma conversa ou contato
                    </p>
                    <p className="max-w-xs text-xs text-zinc-500">
                      Envie textos, imagens, áudios ou documentos direto em segundo plano, ou peça ao Jarvis por voz.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Topo do Chat */}
                    <div className="flex items-center justify-between gap-2 border-b border-zinc-800 px-3.5 py-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <WaAvatar jid={selectedTarget.jid} name={selectedTarget.name} instance={activeInstance} />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-zinc-100">
                            {selectedTarget.name}
                          </div>
                          <div className="truncate text-[10px] text-zinc-500">
                            {selectedTarget.jid.endsWith('@g.us')
                              ? 'Grupo do WhatsApp'
                              : selectedTarget.phone
                                ? selectedTarget.phone
                                : selectedTarget.jid.endsWith('@lid')
                                  ? 'ID privado WhatsApp'
                                  : `+${selectedTarget.jid.split('@')[0]}`}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleAskJarvisReply}
                          title="Pedir ao Jarvis para ler e sugerir resposta"
                          className="inline-flex items-center gap-1 rounded-lg border border-orange-500/35 bg-orange-500/15 px-2.5 py-1 text-[11px] font-semibold text-orange-200 hover:bg-orange-500/25 cursor-pointer"
                        >
                          <Sparkles className="size-3" />
                          Jarvis IA
                        </button>
                        <button
                          type="button"
                          onClick={handleMarkRead}
                          title="Marcar conversa como lida"
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950/70 px-2 py-1 text-[11px] text-zinc-300 hover:border-emerald-500/50 hover:text-emerald-200 cursor-pointer"
                        >
                          <CheckCheck className="size-3" />
                          Lida
                        </button>
                      </div>
                    </div>

                    {/* Histórico de mensagens */}
                    <div className="flex-1 space-y-2 overflow-y-auto p-3">
                      {messages.length === 0 ? (
                        <p className="py-10 text-center text-xs text-zinc-500">
                          Nenhuma mensagem em cache ainda nesta conversa. Envie abaixo para iniciar!
                        </p>
                      ) : (
                        messages.map((m) => (
                          <div
                            key={m.id}
                            className={cn(
                              'group relative flex flex-col max-w-[84%] rounded-xl px-3 py-2 text-xs',
                              m.fromMe
                                ? 'ml-auto border border-emerald-500/35 bg-emerald-600/20 text-emerald-50'
                                : 'mr-auto border border-zinc-700/70 bg-zinc-950/80 text-zinc-100'
                            )}
                          >
                            {!m.fromMe && (
                              <span className="mb-0.5 text-[10px] font-semibold text-emerald-400">
                                {m.senderName}
                              </span>
                            )}
                            {m.quotedText && (
                              <div className="mb-1 rounded-md border-l-2 border-emerald-400 bg-black/35 px-2 py-1 text-[10px] text-zinc-300 line-clamp-2">
                                {m.quotedText}
                              </div>
                            )}
                            {(m.hasMedia || m.thumbnail) && !m.deleted && (
                              <WaMediaPreview msg={m} instance={activeInstance} />
                            )}
                            {(!m.hasMedia || (m.text !== '[Imagem]' && m.text !== '[Vídeo]' && m.text !== '[Áudio]')) && (
                              <span className={cn('whitespace-pre-wrap break-words', m.deleted && 'italic text-zinc-400')}>
                                {m.deleted ? 'Mensagem apagada' : renderWaMessageText(m.text)}
                              </span>
                            )}
                            {m.transcript && !m.deleted && (
                              <div className="mt-1 rounded-md border border-cyan-500/25 bg-cyan-950/35 px-2 py-1 text-[10px] text-cyan-100">
                                <span className="font-semibold text-cyan-300">IA:</span> {m.transcript}
                              </div>
                            )}
                            <div className="mt-1 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                                <button
                                  type="button"
                                  onClick={() => setReplyingTo(m)}
                                  title="Responder citando"
                                  className="rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-emerald-300 cursor-pointer"
                                >
                                  <Reply className="size-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleReactMessage(m, '👍')}
                                  title="Reagir com 👍"
                                  className="rounded px-1 text-[10px] hover:bg-white/10 cursor-pointer"
                                >
                                  👍
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleReactMessage(m, '❤️')}
                                  title="Reagir com ❤️"
                                  className="rounded px-1 text-[10px] hover:bg-white/10 cursor-pointer"
                                >
                                  ❤️
                                </button>
                                {m.fromMe && !m.deleted && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteMessage(m)}
                                    title="Apagar mensagem"
                                    className="rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-rose-300 cursor-pointer"
                                  >
                                    <Trash2 className="size-3" />
                                  </button>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 text-[9px] text-zinc-400">
                                {m.reaction && (
                                  <span className="rounded-full bg-zinc-900/90 px-1.5 py-0.2 text-[10px]">
                                    {m.reaction}
                                  </span>
                                )}
                                {m.edited && <span>(editada)</span>}
                                <span>{formatTime(m.timestamp)}</span>
                              </div>
                            </div>
                          </div>
                        ))
                      )}
                      <div ref={messagesEndRef} />
                    </div>

                    {/* Reply preview + Composer */}
                    {replyingTo && (
                      <div className="flex items-center justify-between gap-2 border-t border-zinc-800 bg-zinc-950/80 px-3 py-1.5 text-[11px] text-zinc-300">
                        <div className="min-w-0 truncate">
                          <span className="font-semibold text-emerald-400">Respondendo: </span>
                          {replyingTo.text || replyingTo.senderName}
                        </div>
                        <button
                          type="button"
                          onClick={() => setReplyingTo(null)}
                          className="rounded p-0.5 text-zinc-400 hover:text-zinc-100 cursor-pointer"
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    )}
                    {recording && (
                      <div className="flex items-center gap-3 border-t border-zinc-800 p-2.5">
                        <button
                          type="button"
                          onClick={() => finishRecording(true)}
                          title="Cancelar gravação"
                          className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950/80 text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                        >
                          <Trash2 className="size-4" />
                        </button>
                        <div className="flex flex-1 items-center gap-2 text-sm text-zinc-100">
                          <span className="size-2.5 animate-pulse rounded-full bg-rose-500" />
                          <span className="font-mono tabular-nums">
                            {Math.floor(recSeconds / 60)}:{String(recSeconds % 60).padStart(2, '0')}
                          </span>
                          <span className="text-xs text-zinc-400">Gravando...</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => finishRecording(false)}
                          title="Enviar nota de voz"
                          className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 cursor-pointer"
                        >
                          <Send className="size-4" />
                        </button>
                      </div>
                    )}
                    <div className={cn('flex items-end gap-2 border-t border-zinc-800 p-2.5', recording && 'hidden')}>
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        onChange={handleSendFile}
                      />
                      <button
                        type="button"
                        onClick={startRecording}
                        disabled={sending}
                        title="Gravar nota de voz"
                        className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950/80 text-zinc-300 transition hover:border-emerald-500/50 hover:text-emerald-200 disabled:opacity-50 cursor-pointer"
                      >
                        <Mic className="size-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={sending}
                        title="Enviar imagem, áudio, vídeo ou documento"
                        className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950/80 text-zinc-300 hover:border-emerald-500/50 hover:text-emerald-200 disabled:opacity-50 cursor-pointer"
                      >
                        <Paperclip className="size-4" />
                      </button>
                      <textarea
                        rows={1}
                        value={composer}
                        onChange={(e) => setComposer(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            handleSendText();
                          }
                        }}
                        placeholder={`Mensagem para ${selectedTarget.name}...`}
                        className="max-h-24 min-h-[36px] flex-1 resize-none rounded-xl border border-zinc-800 bg-zinc-950/85 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/60 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleSendText}
                        disabled={sending || !composer.trim()}
                        className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-40 cursor-pointer"
                      >
                        <Send className="size-4" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {feedback && (
            <div className="mt-2 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-center text-xs text-emerald-200">
              {feedback}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
