'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  AlertTriangle,
  RefreshCw,
  Plus,
  Database,
  Sparkles,
  Server,
  X,
  ChevronRight,
  Search,
  Activity,
} from 'lucide-react';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import { cn } from '@/lib/shadcn/utils';

export interface DataSourceItem {
  id: string;
  name: string;
  category: 'financas' | 'produtividade' | 'comunicacao' | 'sistema';
  description: string;
  status: 'connected' | 'attention' | 'disconnected';
  toolsCount: number;
  advanced?: boolean;
  voiceExample: string;
  tags: string[];
  docHelp?: string;
  lastSync?: string;
  actionChips?: string[];
  speechChips?: string[];
}

export interface McpExternalServer {
  id: string;
  name: string;
  source: string;
  status: 'ativo' | 'desativado';
}

interface DataSourcesPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenVoiceCommand?: (cmd: string) => void;
}

const CUSTOM_MCP_STORAGE_KEY = 'jarvis-custom-mcp-servers-v1';

export function DataSourcesPanel({ isOpen, onClose, onOpenVoiceCommand }: DataSourcesPanelProps) {
  const [sources, setSources] = useState<DataSourceItem[]>([]);
  const [selectedSource, setSelectedSource] = useState<DataSourceItem | null>(null);
  const [engines, setEngines] = useState<McpExternalServer[]>([]);
  const [customMcp, setCustomMcp] = useState<McpExternalServer[]>([]);
  const [activeTab, setActiveTab] = useState<'todos' | 'produtividade' | 'financas' | 'comunicacao' | 'sistema'>('todos');
  const [searchQuery, setSearchQuery] = useState('');
  const [isAddingMcp, setIsAddingMcp] = useState(false);
  const [newMcpUrl, setNewMcpUrl] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [verifyStatus, setVerifyStatus] = useState<string | null>(null);

  const { style, isDragging, wasDragged, dragHandlers } = useDraggableFloating('jarvis-pos-data-sources-v1');

  useEffect(() => {
    try {
      const saved = localStorage.getItem(CUSTOM_MCP_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setCustomMcp(parsed);
      }
    } catch {
      // ignore
    }
  }, []);

  const fetchRealStatus = useCallback(async (showFeedback = false) => {
    setIsLoading(true);
    if (showFeedback) {
      setVerifyStatus('Consultando status real das integrações locais...');
    }
    try {
      const res = await fetch('/api/data-sources', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data?.ok) {
        const nextSources: DataSourceItem[] = Array.isArray(data.sources) ? data.sources : [];
        setSources(nextSources);
        setEngines(Array.isArray(data.engines) ? data.engines : []);

        setSelectedSource((prev) => {
          if (!prev) return null;
          const updated = nextSources.find((s) => s.id === prev.id) || null;
          if (showFeedback && updated) {
            setVerifyStatus(
              updated.status === 'connected'
                ? `Conexão confirmada: ${updated.name} ativo (${updated.lastSync}).`
                : `${updated.name}: ${updated.docHelp || 'Não conectado neste computador.'}`
            );
          }
          return updated;
        });
      } else if (showFeedback) {
        setVerifyStatus('Não foi possível consultar o status local agora.');
      }
    } catch {
      if (showFeedback) {
        setVerifyStatus('Erro ao consultar o servidor local do Jarvis.');
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setVerifyStatus(null);
      void fetchRealStatus(false);
    }
  }, [isOpen, fetchRealStatus]);

  if (!isOpen) return null;

  const filteredSources = sources.filter((item) => {
    const matchesTab = activeTab === 'todos' || item.category === activeTab;
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      q === '' ||
      item.name.toLowerCase().includes(q) ||
      item.tags.some((t) => t.toLowerCase().includes(q)) ||
      item.description.toLowerCase().includes(q);
    return matchesTab && matchesSearch;
  });

  const connectedCount = sources.filter((s) => s.status === 'connected').length;
  const attentionCount = sources.filter((s) => s.status === 'attention').length;
  const pendingCount = sources.filter((s) => s.status === 'disconnected').length;
  const allEngines = [...engines, ...customMcp];
  const activeEnginesCount = allEngines.filter((e) => e.status === 'ativo').length;

  const handleAddExternalMcp = () => {
    const trimmed = newMcpUrl.trim();
    if (!trimmed) return;
    const newServer: McpExternalServer = {
      id: `mcp-${Date.now()}`,
      name: trimmed.split('/').pop() || 'custom_mcp',
      source: trimmed,
      status: 'ativo',
    };
    const next = [...customMcp, newServer];
    setCustomMcp(next);
    try {
      localStorage.setItem(CUSTOM_MCP_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    setNewMcpUrl('');
    setIsAddingMcp(false);
  };

  return (
    <div
      data-hud-panel="data-sources"
      style={style}
      {...dragHandlers}
      onClickCapture={(e) => {
        if (wasDragged()) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      className={cn(
        'fixed z-[1050] flex flex-col rounded-2xl border border-cyan-400/30 bg-slate-950/95 shadow-[0_0_50px_rgba(0,240,255,0.22)] backdrop-blur-2xl transition-shadow select-none',
        'w-[720px] max-h-[85vh] overflow-hidden text-slate-100 font-sans',
        isDragging && 'ring-2 ring-cyan-300/80 cursor-grabbing'
      )}
    >
      {/* Cabeçalho */}
      <div className="flex items-center justify-between border-b border-cyan-500/20 bg-slate-900/80 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex size-6 items-center justify-center rounded-lg bg-cyan-500/20 text-cyan-400 border border-cyan-400/40">
            <Database className="h-3.5 w-3.5" />
          </div>
          <div>
            <h2 className="text-xs font-mono font-bold tracking-wider uppercase text-cyan-200">
              CENTRAL DE INTEGRAÇÕES & FONTES LOCAIS
            </h2>
            <p className="text-[10px] font-mono text-cyan-400/70">
              Status real das conexões configuradas neste computador
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void fetchRealStatus(true)}
            disabled={isLoading}
            className="rounded-lg p-1.5 text-cyan-300/80 hover:bg-white/10 hover:text-cyan-200 transition cursor-pointer"
            title="Atualizar status real"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition cursor-pointer"
            title="Fechar painel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* KPIs Reais */}
      <div className="grid grid-cols-4 gap-2 px-4 py-3 border-b border-cyan-500/15 bg-slate-900/40">
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-2.5 py-2">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400">
            <Check className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[9px] font-mono tracking-wider text-emerald-400 uppercase font-semibold leading-tight truncate">
              Conectadas
            </p>
            <p className="text-xs font-bold text-slate-100">{connectedCount} ativas</p>
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-950/20 px-2.5 py-2">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-cyan-500/20 text-cyan-400">
            <Activity className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[9px] font-mono tracking-wider text-cyan-300 uppercase font-semibold leading-tight truncate">
              Motores Locais
            </p>
            <p className="text-xs font-bold text-slate-100">{activeEnginesCount} ativos</p>
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-blue-500/30 bg-blue-950/20 px-2.5 py-2">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-blue-500/20 text-blue-400">
            <Plus className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[9px] font-mono tracking-wider text-blue-300 uppercase font-semibold leading-tight truncate">
              Opcionais
            </p>
            <p className="text-xs font-bold text-slate-100">{pendingCount} para configurar</p>
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-purple-500/30 bg-purple-950/20 px-2.5 py-2">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-purple-500/20 text-purple-400">
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[9px] font-mono tracking-wider text-purple-300 uppercase font-semibold leading-tight truncate">
              Alertas
            </p>
            <p className="text-xs font-bold text-slate-100">{attentionCount} pendentes</p>
          </div>
        </div>
      </div>

      {/* Barra de Filtros e Busca */}
      <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-cyan-500/15 bg-slate-900/30">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {(['todos', 'produtividade', 'comunicacao', 'sistema', 'financas'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={cn(
                'rounded-lg px-2.5 py-1 text-[11px] font-mono uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap',
                activeTab === tab
                  ? 'bg-cyan-500/25 border border-cyan-400/50 text-cyan-200 font-semibold shadow-[0_0_10px_rgba(0,240,255,0.2)]'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
              )}
            >
              {tab === 'todos'
                ? 'Todos'
                : tab === 'produtividade'
                  ? 'Produtividade'
                  : tab === 'comunicacao'
                    ? 'Comunicação'
                    : tab === 'sistema'
                      ? 'Sistema'
                      : 'Finanças'}
            </button>
          ))}
        </div>

        <div className="relative flex items-center shrink-0">
          <Search className="absolute left-2.5 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
          <input
            type="text"
            placeholder="Buscar conector..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-7 w-44 rounded-lg border border-cyan-500/20 bg-slate-900/60 pl-8 pr-2.5 text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-400/60 focus:outline-none"
          />
        </div>
      </div>

      {/* Conteúdo Principal Scrollável */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 max-h-[55vh]">
        {selectedSource ? (
          <div className="rounded-xl border border-cyan-400/40 bg-slate-900/80 p-4 space-y-3.5 shadow-[0_0_25px_rgba(0,240,255,0.1)]">
            <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2.5">
              <div className="flex items-center gap-2.5">
                <span
                  className={cn(
                    'size-2.5 rounded-full',
                    selectedSource.status === 'connected'
                      ? 'bg-emerald-400 shadow-[0_0_8px_#10b981]'
                      : selectedSource.status === 'attention'
                        ? 'bg-amber-400 shadow-[0_0_8px_#f59e0b]'
                        : 'bg-blue-400 shadow-[0_0_8px_#60a5fa]'
                  )}
                />
                <h3 className="font-mono text-sm font-bold uppercase tracking-wider text-cyan-200">
                  {selectedSource.name}
                </h3>
                <span
                  className={cn(
                    'text-[11px] font-mono',
                    selectedSource.status === 'connected'
                      ? 'text-emerald-300/90'
                      : selectedSource.status === 'attention'
                        ? 'text-amber-300/90'
                        : 'text-blue-300/90'
                  )}
                >
                  {selectedSource.status === 'connected'
                    ? `Conectado · ${selectedSource.toolsCount} ferramentas`
                    : 'Opcional · Não configurado'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedSource(null);
                  setVerifyStatus(null);
                }}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed font-sans">{selectedSource.docHelp}</p>

            {/* Caixa "COMO USAR NO HUD" */}
            <div className="rounded-xl border border-cyan-500/35 bg-cyan-950/30 p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-cyan-300 text-xs font-mono font-semibold uppercase tracking-wider">
                <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
                Como usar no HUD · Pergunte naturalmente ao JARVIS
              </div>

              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {(selectedSource.actionChips || selectedSource.tags).map((chip) => (
                  <span
                    key={chip}
                    className="rounded-md border border-cyan-400/25 bg-slate-900/90 px-2.5 py-0.5 text-[10px] font-mono text-cyan-300 shadow-xs"
                  >
                    {chip}
                  </span>
                ))}
              </div>

              <div className="space-y-1.5 pt-1">
                {(selectedSource.speechChips || [selectedSource.voiceExample]).map((speech, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between rounded-lg border border-amber-400/30 bg-amber-950/25 px-3 py-1.5"
                  >
                    <span className="text-xs italic text-amber-100 font-serif">{speech}</span>
                    {onOpenVoiceCommand && (
                      <button
                        type="button"
                        onClick={() => onOpenVoiceCommand(speech.replace(/^"|"$/g, ''))}
                        className="rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-300 text-[10px] px-2 py-0.5 font-mono uppercase tracking-wider transition cursor-pointer"
                      >
                        Falar
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Verificação real */}
            <div className="rounded-xl border border-slate-700/60 bg-slate-950/60 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono text-slate-200 font-semibold">
                  Integração Local · {selectedSource.lastSync || 'Status local'}
                </span>
                <span className="text-[10px] font-mono text-emerald-400">
                  {selectedSource.toolsCount} ferramentas disponíveis
                </span>
              </div>

              {verifyStatus && (
                <p className="text-[11px] font-mono text-cyan-300 bg-cyan-950/40 p-1.5 rounded border border-cyan-500/20">
                  {verifyStatus}
                </p>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void fetchRealStatus(true)}
                  disabled={isLoading}
                  className="flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-3 py-1.5 text-xs font-mono uppercase text-cyan-200 transition cursor-pointer"
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
                  {isLoading ? 'Verificando...' : 'Verificar status agora'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5">
              {filteredSources.map((source) => (
                <div
                  key={source.id}
                  onClick={() => {
                    setVerifyStatus(null);
                    setSelectedSource(source);
                  }}
                  className={cn(
                    'group flex flex-col justify-between rounded-xl border p-3 transition-all cursor-pointer',
                    source.status === 'disconnected'
                      ? 'border-blue-500/40 bg-blue-950/20 hover:border-blue-400/70 hover:bg-blue-950/35 hover:shadow-[0_0_20px_rgba(59,130,246,0.2)]'
                      : 'border-cyan-500/20 bg-slate-900/60 hover:border-cyan-400/50 hover:bg-slate-900/90 hover:shadow-[0_0_20px_rgba(0,240,255,0.15)]'
                  )}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            'size-2 rounded-full',
                            source.status === 'connected'
                              ? 'bg-emerald-400 animate-pulse'
                              : source.status === 'attention'
                                ? 'bg-amber-400'
                                : 'bg-blue-400 shadow-[0_0_8px_#60a5fa] animate-pulse'
                          )}
                        />
                        <h4 className="font-mono text-xs font-bold text-slate-100 group-hover:text-cyan-300 transition">
                          {source.name}
                        </h4>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                      {source.description}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-slate-800/80 pt-2 text-[10px] font-mono">
                    <span
                      className={cn(
                        'font-semibold flex items-center gap-1',
                        source.status === 'connected'
                          ? 'text-emerald-400'
                          : source.status === 'attention'
                            ? 'text-amber-400'
                            : 'text-blue-400'
                      )}
                    >
                      {source.status === 'connected' ? (
                        <>
                          <Check className="h-3 w-3" /> Conectado · {source.toolsCount} ações
                        </>
                      ) : (
                        <>
                          <Plus className="h-3 w-3" /> Não configurado
                        </>
                      )}
                    </span>
                    <span className="text-cyan-400/70 group-hover:text-cyan-300 flex items-center">
                      Detalhes <ChevronRight className="h-3 w-3" />
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Motores Locais Reais + Servidores Customizados */}
            <div className="rounded-xl border border-cyan-500/25 bg-slate-900/40 p-3.5 space-y-3">
              <div className="flex items-center justify-between border-b border-cyan-500/15 pb-2">
                <div>
                  <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-cyan-200 flex items-center gap-2">
                    <Server className="h-3.5 w-3.5 text-cyan-400" />
                    MOTORES LOCAIS & SERVIDORES EXTERNOS
                  </h3>
                  <p className="text-[10px] font-mono text-slate-400">
                    Serviços locais detectados neste computador
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsAddingMcp((prev) => !prev)}
                  className="flex items-center gap-1 rounded-lg border border-cyan-400/30 bg-cyan-500/10 hover:bg-cyan-500/20 px-2.5 py-1 text-[10px] font-mono uppercase text-cyan-200 transition cursor-pointer"
                >
                  <Plus className="h-3 w-3" /> Adicionar Servidor
                </button>
              </div>

              {isAddingMcp && (
                <div className="flex items-center gap-2 p-2 rounded-lg border border-cyan-400/30 bg-slate-950/70">
                  <input
                    type="text"
                    placeholder="Cole a URL do servidor MCP (ex: https://...)"
                    value={newMcpUrl}
                    onChange={(e) => setNewMcpUrl(e.target.value)}
                    className="h-7 flex-1 rounded border border-cyan-500/30 bg-slate-900 px-2 text-xs text-cyan-200 focus:border-cyan-400 focus:outline-none font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleAddExternalMcp}
                    className="rounded bg-cyan-500 px-3 py-1 text-xs font-mono font-bold text-slate-950 hover:bg-cyan-400 transition cursor-pointer"
                  >
                    Salvar
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                {allEngines.map((srv) => (
                  <div
                    key={srv.id}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 pr-2">
                      <span className="font-mono font-bold text-slate-200 block truncate">{srv.name}</span>
                      <span className="text-[10px] text-slate-400 font-mono block truncate">{srv.source}</span>
                    </div>
                    <span
                      className={cn(
                        'text-[10px] font-mono px-2 py-0.5 rounded border shrink-0',
                        srv.status === 'ativo'
                          ? 'border-emerald-500/30 bg-emerald-950/30 text-emerald-300'
                          : 'border-slate-700 bg-slate-800/40 text-slate-400'
                      )}
                    >
                      {srv.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Rodapé Operacional */}
      <div className="flex items-center justify-between px-4 py-2 border-t border-cyan-500/15 bg-slate-950/80 text-[10px] font-mono text-slate-400">
        <div className="flex items-center gap-2">
          <span className="size-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#10b981]" />
          <span className="text-emerald-300 font-semibold uppercase tracking-wider">
            SISTEMA ONLINE · Verificação Local em Tempo Real
          </span>
        </div>
        <span>JARVIS · Integrações Locais</span>
      </div>
    </div>
  );
}
