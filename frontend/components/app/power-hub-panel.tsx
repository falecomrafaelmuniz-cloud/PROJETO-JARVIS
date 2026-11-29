'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Check,
  FileSearch,
  FolderOpen,
  Keyboard,
  Mic,
  Play,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { useRoomContext } from '@livekit/components-react';
import { PanelHeaderControls, usePanelMinimized } from '@/components/app/panel-header-controls';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import { cn } from '@/lib/shadcn/utils';

interface PowerConfig {
  global_hotkey_enabled: boolean;
  global_hotkey: string;
  wake_word_only: boolean;
  uia_fast_click: boolean;
  telegram_enabled: boolean;
  telegram_bot_token: string;
  telegram_allowed_chat_id: string;
}

interface RoutineItem {
  id: string;
  nome: string;
  descricao: string;
  acoes: { tipo: string; valor: string }[];
}

interface SearchFileResult {
  nome: string;
  caminho: string;
  tamanho_kb: number;
  modificado: string;
  trecho?: string;
}

interface PowerHubPanelProps {
  isOpen?: boolean;
  onClose?: () => void;
}

export function PowerHubPanel({ isOpen = false, onClose }: PowerHubPanelProps) {
  const room = useRoomContext();
  const [minimized, toggleMinimized] = usePanelMinimized('jarvis-panel-min-powerhub-v1', false);
  const { style: dragStyle, isDragging, dragHandlers } =
    useDraggableFloating('jarvis-pos-powerhub-v1');

  const [tab, setTab] = useState<'rotinas' | 'busca' | 'remoto' | 'atalhos'>('rotinas');
  const [config, setConfig] = useState<PowerConfig>({
    global_hotkey_enabled: true,
    global_hotkey: 'Alt+Space',
    wake_word_only: false,
    uia_fast_click: true,
    telegram_enabled: false,
    telegram_bot_token: '',
    telegram_allowed_chat_id: '',
  });
  const [rotinas, setRotinas] = useState<RoutineItem[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Busca instantânea
  const [searchTerm, setSearchTerm] = useState('');
  const [searchInside, setSearchInside] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchFileResult[]>([]);

  // Nova rotina rápida
  const [newName, setNewName] = useState('');
  const [newSites, setNewSites] = useState('');
  const [newVolume, setNewVolume] = useState('');

  // WhatsApp 1-comando
  const [waTarget, setWaTarget] = useState('');
  const [waMessage, setWaMessage] = useState('');
  const [waSending, setWaSending] = useState(false);

  const flashMsg = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(null), 3500);
  };

  const loadData = useCallback(async () => {
    try {
      const res = await fetch('/api/power-hub', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data.config) setConfig((prev) => ({ ...prev, ...data.config }));
      if (Array.isArray(data.rotinas)) setRotinas(data.rotinas);
    } catch {}
  }, []);

  useEffect(() => {
    if (isOpen) void loadData();
  }, [isOpen, loadData]);

  const sendToAgent = useCallback(
    async (payloadObj: Record<string, unknown>) => {
      if (!room?.localParticipant) return;
      try {
        const bytes = new TextEncoder().encode(JSON.stringify(payloadObj));
        await room.localParticipant.publishData(bytes, {
          reliable: true,
          topic: 'jarvis.hud',
        });
      } catch {}
    },
    [room]
  );

  const saveConfig = async (partial: Partial<PowerConfig>) => {
    const next = { ...config, ...partial };
    setConfig(next);
    try {
      await fetch('/api/power-hub', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_config', config: partial }),
      });
      if (
        typeof window !== 'undefined' &&
        (
          window as unknown as {
            jarvisDesktop?: { setGlobalHotkey?: (enabled: boolean, acc?: string) => void };
          }
        ).jarvisDesktop?.setGlobalHotkey
      ) {
        (
          window as unknown as {
            jarvisDesktop: { setGlobalHotkey: (enabled: boolean, acc?: string) => void };
          }
        ).jarvisDesktop.setGlobalHotkey(next.global_hotkey_enabled, next.global_hotkey);
      }
      await sendToAgent({ type: 'jarvis_power_config_updated', config: next });
      flashMsg('Configuração salva!');
    } catch {
      flashMsg('Erro ao salvar configuração.');
    }
  };

  const handleRunRoutine = async (rotina: RoutineItem) => {
    await sendToAgent({ type: 'jarvis_run_routine', id: rotina.id, nome: rotina.nome });
    flashMsg(`Executando rotina "${rotina.nome}" em paralelo...`);
  };

  const handleCreateRoutine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const acoes: { tipo: string; valor: string }[] = [];
    newSites
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((site) => acoes.push({ tipo: 'abrir_site', valor: site }));
    if (newVolume.trim()) {
      acoes.push({ tipo: 'volume', valor: newVolume.trim() });
    }
    try {
      const res = await fetch('/api/power-hub', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_routine',
          rotina: {
            nome: newName.trim(),
            descricao: `Ações em paralelo (${acoes.length})`,
            acoes,
          },
        }),
      });
      const data = await res.json();
      if (Array.isArray(data.rotinas)) setRotinas(data.rotinas);
      setNewName('');
      setNewSites('');
      setNewVolume('');
      flashMsg('Rotina criada!');
    } catch {
      flashMsg('Erro ao criar rotina.');
    }
  };

  const handleDeleteRoutine = async (id: string) => {
    try {
      const res = await fetch('/api/power-hub', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_routine', id }),
      });
      const data = await res.json();
      if (Array.isArray(data.rotinas)) setRotinas(data.rotinas);
    } catch {}
  };

  const handleSearchFiles = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchTerm.trim()) return;
    setSearching(true);
    try {
      const res = await fetch('/api/power-hub', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'search_files',
          termo: searchTerm.trim(),
          dentro_do_arquivo: searchInside,
        }),
      });
      const data = await res.json();
      setSearchResults(Array.isArray(data.resultados) ? data.resultados : []);
    } catch {
      flashMsg('Erro na busca.');
    } finally {
      setSearching(false);
    }
  };

  const handleOpenFile = async (caminho: string) => {
    await fetch('/api/power-hub', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'open_file', caminho }),
    });
  };

  const handleSelectionAction = async (modo: 'resumir' | 'traduzir' | 'responder') => {
    await sendToAgent({ type: 'jarvis_selection_action', modo });
    flashMsg(`Processando texto selecionado (${modo})...`);
  };

  const handleTestTelegram = async () => {
    try {
      const res = await fetch('/api/power-hub', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test_telegram' }),
      });
      const data = await res.json();
      flashMsg(data.message || 'Teste enviado!');
    } catch {
      flashMsg('Erro ao testar Telegram.');
    }
  };

  const handleSendWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waTarget.trim() || !waMessage.trim() || waSending) return;
    setWaSending(true);
    try {
      const res = await fetch('/api/power-hub', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_whatsapp',
          destinatario: waTarget.trim(),
          mensagem: waMessage.trim(),
        }),
      });
      const data = await res.json();
      flashMsg(data.message || 'WhatsApp enviado!');
      if (res.ok) setWaMessage('');
    } catch {
      flashMsg('Erro ao enviar WhatsApp.');
    } finally {
      setWaSending(false);
    }
  };

  if (!isOpen) return null;

  return (
    <aside
      aria-label="Power Hub do Jarvis"
      data-hud-panel="powerhub"
      style={dragStyle}
      {...dragHandlers}
      className={cn(
        'pointer-events-auto fixed top-14 right-6 z-40 w-[min(28rem,calc(100vw-1.5rem))] touch-none overflow-hidden select-none rounded-2xl text-zinc-100',
        isDragging ? 'ring-1 ring-cyan-300/80 cursor-grabbing' : 'cursor-grab'
      )}
    >
      <div className="pointer-events-none absolute inset-x-3 top-0 h-px bg-gradient-to-r from-transparent via-cyan-400/70 to-transparent" />

      {/* Cabeçalho padrão Jarvis */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-zinc-950/75 px-3.5 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex size-6 shrink-0 items-center justify-center rounded-lg border border-cyan-400/40 bg-cyan-500/15 text-cyan-300">
            <Zap className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <h2 className="font-mono text-xs font-bold tracking-[0.16em] text-cyan-200 uppercase truncate">
              POWER HUB · SUPERPODERES
            </h2>
            <p className="text-[10px] font-mono text-zinc-400 truncate">
              Rotinas, Busca, Atalho Global & Remoto
            </p>
          </div>
        </div>
        <PanelHeaderControls
          minimized={minimized}
          onToggleMinimize={toggleMinimized}
          onClose={onClose}
        />
      </div>

      {!minimized && (
        <div data-no-drag="true" className="p-3 space-y-3 text-xs cursor-default">
          {/* Controles Instantâneos (Sempre visíveis no topo) */}
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => saveConfig({ uia_fast_click: !config.uia_fast_click })}
              title="Clique nativo Windows UIA em 0,02s antes de usar visão por print"
              className={cn(
                'flex flex-col items-center justify-center rounded-xl border p-2 text-center transition cursor-pointer',
                config.uia_fast_click
                  ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-100'
                  : 'border-white/10 bg-zinc-900/70 text-zinc-400'
              )}
            >
              <Sparkles className="h-3.5 w-3.5 mb-1 text-cyan-300" />
              <span className="font-mono text-[9.5px] font-bold">Clique 0.02s</span>
              <span className="text-[8.5px] opacity-75">
                {config.uia_fast_click ? 'ATIVO' : 'OFF'}
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                saveConfig({ global_hotkey_enabled: !config.global_hotkey_enabled })
              }
              title="Atalho global Alt + Espaço para chamar o Jarvis de qualquer tela"
              className={cn(
                'flex flex-col items-center justify-center rounded-xl border p-2 text-center transition cursor-pointer',
                config.global_hotkey_enabled
                  ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-100'
                  : 'border-white/10 bg-zinc-900/70 text-zinc-400'
              )}
            >
              <Keyboard className="h-3.5 w-3.5 mb-1 text-cyan-300" />
              <span className="font-mono text-[9.5px] font-bold">Alt + Espaço</span>
              <span className="text-[8.5px] opacity-75">
                {config.global_hotkey_enabled ? 'ATIVO' : 'OFF'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => saveConfig({ wake_word_only: !config.wake_word_only })}
              title="Exigir falar 'Jarvis' antes de responder (evita respostas acidentais com TV/barulho)"
              className={cn(
                'flex flex-col items-center justify-center rounded-xl border p-2 text-center transition cursor-pointer',
                config.wake_word_only
                  ? 'border-emerald-400/65 bg-emerald-500/20 text-emerald-100'
                  : 'border-white/10 bg-zinc-900/70 text-zinc-400'
              )}
            >
              <Mic className="h-3.5 w-3.5 mb-1 text-cyan-300" />
              <span className="font-mono text-[9.5px] font-bold">Só &quot;Ei Jarvis&quot;</span>
              <span className="text-[8.5px] opacity-75">
                {config.wake_word_only ? 'ATIVO' : 'LIVRE'}
              </span>
            </button>
          </div>

          {/* Abas internas */}
          <div className="grid grid-cols-4 gap-1 rounded-xl border border-white/10 bg-zinc-950/80 p-1">
            {[
              { id: 'rotinas', label: 'Rotinas' },
              { id: 'busca', label: 'Busca PC' },
              { id: 'atalhos', label: 'Seleção' },
              { id: 'remoto', label: 'Celular' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as typeof tab)}
                className={cn(
                  'rounded-lg py-1.5 font-mono text-[10px] font-bold transition cursor-pointer',
                  tab === t.id
                    ? 'bg-cyan-500/25 text-cyan-100 border border-cyan-400/45'
                    : 'text-zinc-400 hover:text-zinc-200'
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          {statusMsg && (
            <div className="rounded-lg border border-cyan-400/35 bg-cyan-500/10 px-2.5 py-1.5 font-mono text-[10px] text-cyan-200">
              {statusMsg}
            </div>
          )}

          {/* ABA 1: ROTINAS EM PARALELO */}
          {tab === 'rotinas' && (
            <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
              {rotinas.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-zinc-900/75 p-2.5"
                >
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-bold text-cyan-200 truncate">{r.nome}</p>
                    <p className="text-[10px] text-zinc-400 line-clamp-2">{r.descricao}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleRunRoutine(r)}
                      className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/45 bg-cyan-500/20 px-2.5 py-1.5 font-mono text-[10px] font-bold text-cyan-100 hover:bg-cyan-500/35 cursor-pointer"
                    >
                      <Play className="h-3 w-3" />
                      <span>Executar</span>
                    </button>
                    {!['modo-trabalho', 'modo-foco', 'encerrar-dia'].includes(r.id) && (
                      <button
                        type="button"
                        onClick={() => handleDeleteRoutine(r.id)}
                        className="rounded-lg border border-white/10 p-1.5 text-zinc-400 hover:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              ))}

              <form
                onSubmit={handleCreateRoutine}
                className="space-y-1.5 rounded-xl border border-white/10 bg-black/50 p-2.5"
              >
                <p className="font-mono text-[10px] font-bold text-zinc-300 uppercase flex items-center gap-1">
                  <Plus className="h-3 w-3 text-cyan-300" />
                  Nova Rotina Rápida
                </p>
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Nome (ex: Modo Estudo)"
                  className="w-full rounded-lg border border-white/10 bg-zinc-900/90 px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-cyan-400/60"
                />
                <input
                  value={newSites}
                  onChange={(e) => setNewSites(e.target.value)}
                  placeholder="Sites separados por vírgula (ex: youtube.com, chatgpt.com)"
                  className="w-full rounded-lg border border-white/10 bg-zinc-900/90 px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-cyan-400/60"
                />
                <div className="flex gap-1.5">
                  <input
                    value={newVolume}
                    onChange={(e) => setNewVolume(e.target.value)}
                    placeholder="Volume % (opcional)"
                    className="w-1/2 rounded-lg border border-white/10 bg-zinc-900/90 px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-cyan-400/60"
                  />
                  <button
                    type="submit"
                    className="w-1/2 rounded-lg border border-cyan-400/50 bg-cyan-500/20 font-mono text-[10px] font-bold text-cyan-100 hover:bg-cyan-500/35 cursor-pointer"
                  >
                    Salvar Rotina
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* ABA 2: BUSCA INSTANTÂNEA DE ARQUIVOS E OFFICE/PDF */}
          {tab === 'busca' && (
            <div className="space-y-2.5">
              <form onSubmit={handleSearchFiles} className="space-y-1.5">
                <div className="flex gap-1.5">
                  <input
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Buscar arquivo ou texto (PDF, Word, Excel)..."
                    className="flex-1 rounded-lg border border-white/10 bg-zinc-900/90 px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-cyan-400/60"
                  />
                  <button
                    type="submit"
                    disabled={searching}
                    className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/50 bg-cyan-500/20 px-3 py-1.5 font-mono text-[10px] font-bold text-cyan-100 hover:bg-cyan-500/35 cursor-pointer"
                  >
                    <FileSearch className="h-3.5 w-3.5" />
                    <span>{searching ? '...' : 'Buscar'}</span>
                  </button>
                </div>
                <label className="flex items-center gap-1.5 text-[10px] text-zinc-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={searchInside}
                    onChange={(e) => setSearchInside(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  <span>Pesquisar também DENTRO do conteúdo de PDF, Word (.docx) e Excel</span>
                </label>
              </form>

              <div className="max-h-[220px] space-y-1.5 overflow-y-auto pr-1">
                {searchResults.map((item) => (
                  <div
                    key={item.caminho}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-zinc-900/75 p-2"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] font-bold text-zinc-100 truncate">
                        {item.nome}
                      </p>
                      <p className="text-[9.5px] text-zinc-400 truncate">{item.caminho}</p>
                      {item.trecho && (
                        <p className="mt-0.5 text-[9.5px] text-cyan-300/80 line-clamp-2">
                          “{item.trecho}”
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenFile(item.caminho)}
                      className="shrink-0 rounded-lg border border-cyan-400/40 bg-cyan-500/15 p-1.5 text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
                      title="Abrir arquivo"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ABA 3: AÇÃO DIRETA SOBRE TEXTO SELECIONADO */}
          {tab === 'atalhos' && (
            <div className="space-y-2.5">
              <p className="text-[11px] text-zinc-300 leading-relaxed">
                Selecione qualquer texto no WhatsApp, PDF, e-mail ou site e clique abaixo (ou peça
                por voz: <em>&quot;Jarvis, resume o que eu selecionei&quot;</em>):
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSelectionAction('resumir')}
                  className="rounded-xl border border-cyan-400/45 bg-cyan-500/15 py-2.5 font-mono text-[10px] font-bold text-cyan-100 hover:bg-cyan-500/30 cursor-pointer"
                >
                  Resumir Seleção
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectionAction('traduzir')}
                  className="rounded-xl border border-cyan-400/45 bg-cyan-500/15 py-2.5 font-mono text-[10px] font-bold text-cyan-100 hover:bg-cyan-500/30 cursor-pointer"
                >
                  Traduzir PT-BR
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectionAction('responder')}
                  className="rounded-xl border border-cyan-400/45 bg-cyan-500/15 py-2.5 font-mono text-[10px] font-bold text-cyan-100 hover:bg-cyan-500/30 cursor-pointer"
                >
                  Criar Resposta
                </button>
              </div>
            </div>
          )}

          {/* ABA 4: PONTE REMOTA PELO CELULAR (TELEGRAM) */}
          {tab === 'remoto' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between rounded-xl border border-white/10 bg-zinc-900/80 px-3 py-2">
                <div className="flex items-center gap-2">
                  <Bot className="h-4 w-4 text-cyan-300" />
                  <div>
                    <p className="font-mono text-[11px] font-bold text-zinc-100">
                      Ponte Remota Telegram
                    </p>
                    <p className="text-[9.5px] text-zinc-400">
                      Controle o Jarvis pelo celular fora de casa
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => saveConfig({ telegram_enabled: !config.telegram_enabled })}
                  className={cn(
                    'rounded-full px-3 py-1 font-mono text-[10px] font-bold cursor-pointer transition',
                    config.telegram_enabled
                      ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/60'
                      : 'bg-zinc-800 text-zinc-400 border border-white/10'
                  )}
                >
                  {config.telegram_enabled ? 'ATIVO' : 'DESLIGADO'}
                </button>
              </div>

              <input
                type="password"
                value={config.telegram_bot_token}
                onChange={(e) => setConfig({ ...config, telegram_bot_token: e.target.value })}
                placeholder="Token do Bot (@BotFather)"
                className="w-full rounded-lg border border-white/10 bg-zinc-900/90 px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-cyan-400/60"
              />
              <input
                value={config.telegram_allowed_chat_id}
                onChange={(e) =>
                  setConfig({ ...config, telegram_allowed_chat_id: e.target.value })
                }
                placeholder="Seu Chat ID autorizado (segurança)"
                className="w-full rounded-lg border border-white/10 bg-zinc-900/90 px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-cyan-400/60"
              />
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    saveConfig({
                      telegram_bot_token: config.telegram_bot_token,
                      telegram_allowed_chat_id: config.telegram_allowed_chat_id,
                    })
                  }
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-cyan-400/50 bg-cyan-500/20 py-1.5 font-mono text-[10px] font-bold text-cyan-100 hover:bg-cyan-500/35 cursor-pointer"
                >
                  <Check className="h-3 w-3" />
                  <span>Salvar Credenciais</span>
                </button>
                <button
                  type="button"
                  onClick={handleTestTelegram}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-white/15 bg-zinc-900 px-3 py-1.5 font-mono text-[10px] font-bold text-zinc-200 hover:border-cyan-400/40 cursor-pointer"
                >
                  <Send className="h-3 w-3" />
                  <span>Testar</span>
                </button>
              </div>

              <form
                onSubmit={handleSendWhatsApp}
                className="space-y-1.5 border-t border-white/10 pt-2.5"
              >
                <p className="font-mono text-[10px] font-bold text-emerald-300 uppercase">
                  Envio Rápido WhatsApp (1 Comando)
                </p>
                <input
                  value={waTarget}
                  onChange={(e) => setWaTarget(e.target.value)}
                  placeholder="Nome do contato (ex: Paulo) ou número"
                  className="w-full rounded-lg border border-white/10 bg-zinc-900/90 px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-cyan-400/60"
                />
                <div className="flex gap-1.5">
                  <input
                    value={waMessage}
                    onChange={(e) => setWaMessage(e.target.value)}
                    placeholder="Mensagem para enviar..."
                    className="flex-1 rounded-lg border border-white/10 bg-zinc-900/90 px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-cyan-400/60"
                  />
                  <button
                    type="submit"
                    disabled={waSending}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-3 py-1.5 font-mono text-[10px] font-bold text-emerald-100 hover:bg-emerald-500/35 cursor-pointer"
                  >
                    <Send className="h-3 w-3" />
                    <span>{waSending ? '...' : 'Enviar'}</span>
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
