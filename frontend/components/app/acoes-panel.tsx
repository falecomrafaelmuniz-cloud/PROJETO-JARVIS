'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Clock,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  IbovStocksPayload,
  SectorId,
  StockFlowState,
  StockIbovRow,
} from '@/app/api/acoes-ibov/route';
import { PanelHeaderControls, usePanelMinimized } from '@/components/app/panel-header-controls';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import { cn } from '@/lib/shadcn/utils';

interface AcoesPanelProps {
  isOpen?: boolean;
  onClose?: () => void;
  onOpenTrader?: () => void;
}

type CellMetricMode = 'vs_open' | 'vs_day' | 'price';
type FlowFilter = 'all' | 'positivando' | 'negativando' | 'trap' | 'heavy';

function formatSignedPct(val: number, decimals = 2): string {
  if (!Number.isFinite(val)) return '0.00%';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}%`;
}

function formatPrice(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '--';
  return val.toFixed(2);
}

function formatDateBr(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '--';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function getHeatmapCellStyle(pctVal: number): string {
  if (pctVal >= 2.0) return 'bg-emerald-500/35 text-emerald-100 border-emerald-400/40 font-bold';
  if (pctVal >= 0.75) return 'bg-emerald-500/22 text-emerald-200 border-emerald-500/25 font-semibold';
  if (pctVal >= 0.15) return 'bg-emerald-500/10 text-emerald-300 border-emerald-500/15';
  if (pctVal <= -2.0) return 'bg-rose-500/35 text-rose-100 border-rose-400/40 font-bold';
  if (pctVal <= -0.75) return 'bg-rose-500/22 text-rose-200 border-rose-500/25 font-semibold';
  if (pctVal <= -0.15) return 'bg-rose-500/10 text-rose-300 border-rose-500/15';
  return 'bg-zinc-900/50 text-zinc-400 border-white/5';
}

function getFlowBadgeClasses(state: StockFlowState): string {
  switch (state) {
    case 'trap_falling':
      return 'border-amber-400/50 bg-amber-500/20 text-amber-200';
    case 'turning_up':
      return 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200';
    case 'positivando':
      return 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200';
    case 'negativando':
      return 'border-rose-400/45 bg-rose-500/20 text-rose-200';
    default:
      return 'border-zinc-700 bg-zinc-800/70 text-zinc-300';
  }
}

export function AcoesPanel({ isOpen = false, onClose, onOpenTrader }: AcoesPanelProps) {
  const [minimized, toggleMinimized] = usePanelMinimized('jarvis-panel-min-acoes-v1', false);
  const { style: dragStyle, isDragging, isResizingEdge, dragHandlers } = useDraggableFloating(
    'jarvis-pos-acoes-v1'
  );

  const [data, setData] = useState<IbovStocksPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFetched, setLastFetched] = useState<string>('');

  const [metricMode, setMetricMode] = useState<CellMetricMode>('vs_open');
  const [flowFilter, setFlowFilter] = useState<FlowFilter>('all');
  const [showFullGrid, setShowFullGrid] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedSectors, setCollapsedSectors] = useState<Record<string, boolean>>({});

  const fetchStocks = useCallback(async (force = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/acoes-ibov${force ? '?refresh=1' : ''}`, {
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as IbovStocksPayload;
      setData(json);
      setLastFetched(
        new Date().toLocaleTimeString('pt-BR', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar ações da B3.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void fetchStocks(false);
    const id = window.setInterval(() => {
      void fetchStocks(false);
    }, 45_000);
    return () => window.clearInterval(id);
  }, [isOpen, fetchStocks]);

  const visibleSlots = useMemo(() => {
    if (!data) return [];
    if (showFullGrid || !data.lastSlot) return data.timeSlots;
    const lastIdx = data.timeSlots.indexOf(data.lastSlot);
    if (lastIdx === -1) return data.timeSlots;
    // Mostra todos os slots já negociados + próximo slot para acompanhar evolução
    return data.timeSlots.slice(0, Math.min(data.timeSlots.length, lastIdx + 2));
  }, [data, showFullGrid]);

  const filteredStocksBySector = useMemo(() => {
    if (!data) return new Map<SectorId, StockIbovRow[]>();
    const q = searchQuery.trim().toLowerCase();
    const map = new Map<SectorId, StockIbovRow[]>();

    for (const stock of data.stocks) {
      if (q) {
        const hit =
          stock.ticker.toLowerCase().includes(q) ||
          stock.name.toLowerCase().includes(q) ||
          stock.sectorName.toLowerCase().includes(q);
        if (!hit) continue;
      }

      if (flowFilter === 'positivando' && stock.vsOpenPct <= 0.15) continue;
      if (flowFilter === 'negativando' && stock.vsOpenPct >= -0.15) continue;
      if (flowFilter === 'trap' && stock.flowState !== 'trap_falling') continue;
      if (flowFilter === 'heavy' && stock.weightIbov < 2.0) continue;

      const list = map.get(stock.sector) ?? [];
      list.push(stock);
      map.set(stock.sector, list);
    }

    // Ordena por peso IBOV decrescente dentro de cada setor
    map.forEach((list) => list.sort((a, b) => b.weightIbov - a.weightIbov));
    return map;
  }, [data, searchQuery, flowFilter]);

  const toggleSector = (secId: string) => {
    setCollapsedSectors((prev) => ({ ...prev, [secId]: !prev[secId] }));
  };

  const toggleAllSectors = (collapse: boolean) => {
    if (!data) return;
    const next: Record<string, boolean> = {};
    data.sectors.forEach((s) => {
      next[s.id] = collapse;
    });
    setCollapsedSectors(next);
  };

  if (!isOpen) return null;

  const isWinBullOpen = (data?.weightedVsOpenPct ?? 0) >= 0.12;
  const isWinBearOpen = (data?.weightedVsOpenPct ?? 0) <= -0.12;

  return (
    <div
      style={dragStyle}
      data-hud-panel="acoes"
      {...dragHandlers}
      title="Arraste pela barra superior para mover · Puxe qualquer borda ou canto para redimensionar"
      className={cn(
        'pointer-events-auto fixed top-7 left-1/2 z-40 flex max-h-[calc(100vh-88px)] w-[97vw] max-w-[1380px] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-emerald-500/35 bg-zinc-950/95 text-zinc-100 shadow-[0_24px_80px_rgba(0,0,0,0.94)] backdrop-blur-xl transition-shadow',
        (isDragging || isResizingEdge) && 'border-emerald-400/75 ring-2 ring-emerald-400/70'
      )}
    >
      {/* Header arrastável */}
      <div className="border-b border-emerald-500/20 bg-emerald-950/20 px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-emerald-400/45 bg-emerald-500/15 text-emerald-300">
              <BarChart3 className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold tracking-wider uppercase text-emerald-300">
                Painel das Ações · Raio-X IBOV / WIN (15m por Setor)
                {data && (
                  <span className="rounded-full border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                    Pregão {formatDateBr(data.sessionDate)} vs Fech. {formatDateBr(data.prevSessionDate)} · Até {data.lastSlot || '--'}
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-zinc-400">
                {data
                  ? `${data.stocks.filter((s) => s.ok).length}/${data.stocks.length} ações (${data.totalCoverageWeight}% do peso IBOV) · Fech. D-1 → Abert. 10h → Candles 15m (Yahoo ~15m)${lastFetched ? ` · Sync ${lastFetched}` : ''}`
                  : 'Carregando matriz intradiária 15m de ações da B3 agrupadas por setor...'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5" data-no-drag="true">
            {onOpenTrader && (
              <button
                type="button"
                onClick={onOpenTrader}
                title="Abrir Painel Trader B3 (CME Dólar / Termômetro WIN)"
                className="flex items-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 transition hover:bg-cyan-500/25 cursor-pointer"
              >
                <TrendingUp className="size-3.5" />
                Trader B3
              </button>
            )}
            <button
              type="button"
              onClick={() => void fetchStocks(true)}
              disabled={loading}
              title="Atualizar todas as ações agora"
              className="flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
              Atualizar
            </button>
            <PanelHeaderControls
              minimized={minimized}
              onToggleMinimize={toggleMinimized}
              onClose={onClose ?? (() => {})}
              closeTitle="Fechar Painel das Ações"
            />
          </div>
        </div>
      </div>

      {!minimized && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3 gap-2.5">
          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              Erro ao buscar ações: {error}
            </div>
          )}

          {!data && loading && (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-zinc-400">
              <Loader2 className="size-4 animate-spin text-emerald-400" />
              Carregando Fechamento D-1, Abertura 10h e grade de 15 em 15 minutos das ações do IBOV...
            </div>
          )}

          {data && (
            <>
              {/* 4 Cards KPI de Visão Real do WIN */}
              <div className="grid shrink-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {/* KPI 1: Fluxo Real vs Abertura 10h */}
                <div
                  className={cn(
                    'rounded-xl border px-3 py-2',
                    isWinBullOpen
                      ? 'border-emerald-500/45 bg-emerald-950/25'
                      : isWinBearOpen
                        ? 'border-rose-500/45 bg-rose-950/25'
                        : 'border-zinc-700 bg-zinc-900/70'
                  )}
                >
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    <span>Fluxo Real vs Abert. 10h</span>
                    <Clock className="size-3.5 text-zinc-400" />
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between">
                    <span
                      className={cn(
                        'font-mono text-lg font-black',
                        data.weightedVsOpenPct > 0
                          ? 'text-emerald-300'
                          : data.weightedVsOpenPct < 0
                            ? 'text-rose-300'
                            : 'text-zinc-200'
                      )}
                    >
                      {formatSignedPct(data.weightedVsOpenPct)}
                    </span>
                    <span className="text-[11px] font-bold text-zinc-300">
                      {isWinBullOpen
                        ? 'Puxando Compra ↑'
                        : isWinBearOpen
                          ? 'Devolvendo / Venda ↓'
                          : 'Equilibrado •'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[10px] text-zinc-400">
                    Gap médio às 10h: <strong className="text-zinc-200">{formatSignedPct(data.weightedGapOpenPct)}</strong>
                  </p>
                </div>

                {/* KPI 2: Variação do Dia (vs D-1) */}
                <div className="rounded-xl border border-white/10 bg-zinc-900/70 px-3 py-2">
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    <span>Variação Dia (vs Fech. D-1)</span>
                    <Layers className="size-3.5 text-zinc-400" />
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between">
                    <span
                      className={cn(
                        'font-mono text-lg font-black',
                        data.weightedDayPct > 0
                          ? 'text-emerald-300'
                          : data.weightedDayPct < 0
                            ? 'text-rose-300'
                            : 'text-zinc-200'
                      )}
                    >
                      {formatSignedPct(data.weightedDayPct)}
                    </span>
                    <span className="text-[10px] text-zinc-400">
                      Ponderado por {data.totalCoverageWeight}% IBOV
                    </span>
                  </div>
                  <p className="mt-0.5 text-[10px] text-zinc-400">
                    {data.weightedDayPct > 0.15 && data.weightedVsOpenPct < -0.15
                      ? '⚠ Positivo no dia, porém caindo desde 10h!'
                      : data.weightedDayPct < -0.15 && data.weightedVsOpenPct > 0.15
                        ? '↗ Negativo no dia, porém subindo desde 10h!'
                        : 'Alinhado com a direção da abertura.'}
                  </p>
                </div>

                {/* KPI 3: Amplitude por Peso no WIN */}
                <div className="rounded-xl border border-white/10 bg-zinc-900/70 px-3 py-2">
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    <span>Força do Índice (Peso WIN)</span>
                    <TrendingUp className="size-3.5 text-emerald-400" />
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-xs font-bold">
                    <span className="text-emerald-300">↑ {data.positivandoWeightPct}%</span>
                    <span className="text-rose-300">↓ {data.negativandoWeightPct}%</span>
                  </div>
                  <div className="mt-1.5 flex h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="bg-emerald-500 transition-all"
                      style={{ width: `${Math.min(100, data.positivandoWeightPct)}%` }}
                    />
                    <div
                      className="bg-zinc-600"
                      style={{
                        width: `${Math.max(
                          0,
                          100 - data.positivandoWeightPct - data.negativandoWeightPct
                        )}%`,
                      }}
                    />
                    <div
                      className="bg-rose-500 transition-all"
                      style={{ width: `${Math.min(100, data.negativandoWeightPct)}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[10px] text-zinc-400">
                    % do peso total subindo vs caindo após as 10h
                  </p>
                </div>

                {/* KPI 4: Armadilhas de Abertura */}
                <div
                  className={cn(
                    'rounded-xl border px-3 py-2',
                    data.trapWeightPct > 5
                      ? 'border-amber-500/45 bg-amber-950/25'
                      : 'border-white/10 bg-zinc-900/70'
                  )}
                >
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-amber-300">
                    <span>Armadilha (+ Dia / ↓ 10h)</span>
                    <AlertTriangle className="size-3.5 text-amber-400" />
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between">
                    <span className="font-mono text-lg font-black text-amber-200">
                      {data.trapWeightPct}%
                    </span>
                    <span className="text-[10px] text-zinc-400">do peso IBOV</span>
                  </div>
                  <p className="mt-0.5 truncate text-[10px] text-zinc-300">
                    {data.trapTickers.length > 0
                      ? `Devolvendo: ${data.trapTickers.join(', ')}`
                      : 'Nenhuma blue chip devolvendo gap forte'}
                  </p>
                </div>
              </div>

              {/* Barra de controles / Filtros / Modo das células 15m */}
              <div
                data-no-drag="true"
                className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-zinc-900/65 px-3 py-2"
              >
                {/* Modo das células 15m */}
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Células 15m:
                  </span>
                  <button
                    type="button"
                    onClick={() => setMetricMode('vs_open')}
                    className={cn(
                      'rounded-lg border px-2.5 py-1 text-[11px] font-bold transition cursor-pointer',
                      metricMode === 'vs_open'
                        ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-100'
                        : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                    )}
                  >
                    Δ vs Abertura 10h
                  </button>
                  <button
                    type="button"
                    onClick={() => setMetricMode('vs_day')}
                    className={cn(
                      'rounded-lg border px-2.5 py-1 text-[11px] font-bold transition cursor-pointer',
                      metricMode === 'vs_day'
                        ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                        : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                    )}
                  >
                    % Dia (vs D-1)
                  </button>
                  <button
                    type="button"
                    onClick={() => setMetricMode('price')}
                    className={cn(
                      'rounded-lg border px-2.5 py-1 text-[11px] font-bold transition cursor-pointer',
                      metricMode === 'price'
                        ? 'border-amber-400/60 bg-amber-500/20 text-amber-100'
                        : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                    )}
                  >
                    Preço (R$)
                  </button>
                </div>

                {/* Filtros rápidos + Busca + Grade completa */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: `Todas (${data.stocks.length})` },
                      { id: 'positivando', label: '↑ Positivando' },
                      { id: 'negativando', label: '↓ Negativando' },
                      { id: 'trap', label: '⚠ Devolvendo' },
                      { id: 'heavy', label: 'Pesos ≥ 2%' },
                    ] as Array<{ id: FlowFilter; label: string }>
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFlowFilter(f.id)}
                      className={cn(
                        'rounded-md border px-2 py-0.5 text-[11px] font-semibold transition cursor-pointer',
                        flowFilter === f.id
                          ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                          : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                      )}
                    >
                      {f.label}
                    </button>
                  ))}

                  <button
                    type="button"
                    onClick={() => setShowFullGrid((v) => !v)}
                    className={cn(
                      'rounded-md border px-2 py-0.5 text-[11px] font-semibold transition cursor-pointer',
                      showFullGrid
                        ? 'border-amber-400/60 bg-amber-500/20 text-amber-100'
                        : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                    )}
                  >
                    {showFullGrid ? 'Grade 10h–17h' : `Até ${data.lastSlot || 'últ.'}`}
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleAllSectors(false)}
                    className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-white/10 cursor-pointer"
                  >
                    Expandir
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleAllSectors(true)}
                    className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-white/10 cursor-pointer"
                  >
                    Recolher
                  </button>

                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-zinc-500" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar ação/setor..."
                      className="w-36 rounded-lg border border-white/10 bg-black/50 py-1 pr-2 pl-6 text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-400/60 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Grande Tabela 15m por Setor */}
              <div
                data-no-drag="true"
                className="min-h-0 flex-1 overflow-auto rounded-xl border border-white/10 bg-black/45 select-text"
              >
                <table className="w-max min-w-full border-collapse text-left font-mono text-[11px]">
                  <thead className="sticky top-0 z-20 bg-zinc-900/95 backdrop-blur-md">
                    <tr className="border-b border-white/15 text-[10px] font-bold uppercase tracking-wider text-zinc-300">
                      <th className="sticky left-0 z-30 min-w-[140px] border-r border-white/10 bg-zinc-900 px-2.5 py-2">
                        Ação / Setor
                      </th>
                      <th className="w-[68px] border-r border-white/10 px-2 py-2 text-right">
                        Peso WIN
                      </th>
                      <th
                        title="Fechamento oficial do pregão anterior (D-1) e força final"
                        className="w-[82px] border-r border-white/10 px-2 py-2 text-right"
                      >
                        Fech. D-1
                      </th>
                      <th
                        title="Abertura às 10:00 e Gap % em relação ao Fechamento D-1"
                        className="w-[96px] border-r border-emerald-500/30 bg-emerald-950/30 px-2 py-2 text-right text-emerald-200"
                      >
                        Abert. 10h (Gap)
                      </th>

                      {visibleSlots.map((slot) => (
                        <th
                          key={slot}
                          className={cn(
                            'min-w-[58px] border-r border-white/10 px-1.5 py-2 text-center',
                            slot === data.lastSlot && 'bg-cyan-500/15 text-cyan-200'
                          )}
                        >
                          {slot}
                        </th>
                      ))}

                      <th className="sticky right-[196px] z-30 w-[72px] border-l border-white/15 bg-zinc-900 px-2 py-2 text-right">
                        Atual
                      </th>
                      <th className="sticky right-[118px] z-30 w-[78px] border-l border-white/10 bg-zinc-900 px-2 py-2 text-right text-emerald-200">
                        {metricMode === 'vs_day' ? '% Dia' : 'Δ vs 10h'}
                      </th>
                      <th className="sticky right-0 z-30 w-[118px] border-l border-white/10 bg-zinc-900 px-2 py-2 text-center">
                        Fluxo Real
                      </th>
                    </tr>
                  </thead>

                  <tbody>
                    {data.sectors.map((sector) => {
                      const rows = filteredStocksBySector.get(sector.id) ?? [];
                      if (rows.length === 0) return null;
                      const isCollapsed = Boolean(collapsedSectors[sector.id]);

                      return (
                        <React.Fragment key={sector.id}>
                          {/* Cabeçalho do Setor com totalizador e média ponderada em cada intervalo de 15m */}
                          <tr
                            onClick={() => toggleSector(sector.id)}
                            className="cursor-pointer border-y border-emerald-500/25 bg-zinc-900/95 hover:bg-zinc-800/90"
                          >
                            <td className="sticky left-0 z-10 border-r border-white/10 bg-zinc-900 px-2.5 py-1.5 font-sans">
                              <div className="flex items-center gap-1.5">
                                {isCollapsed ? (
                                  <ChevronRight className="size-3.5 shrink-0 text-emerald-400" />
                                ) : (
                                  <ChevronDown className="size-3.5 shrink-0 text-emerald-400" />
                                )}
                                <span className="text-xs font-bold text-emerald-200">
                                  {sector.name}
                                </span>
                                <span className="rounded bg-white/10 px-1 text-[10px] text-zinc-300">
                                  {rows.length}
                                </span>
                              </div>
                            </td>
                            <td className="border-r border-white/10 px-2 py-1.5 text-right font-bold text-amber-300">
                              {sector.totalWeightIbov.toFixed(1)}%
                            </td>
                            <td className="border-r border-white/10 px-2 py-1.5 text-right text-[10px] text-zinc-400">
                              Dia:{' '}
                              <span
                                className={
                                  sector.weightedDayPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                                }
                              >
                                {formatSignedPct(sector.weightedDayPct)}
                              </span>
                            </td>
                            <td className="border-r border-emerald-500/30 bg-emerald-950/20 px-2 py-1.5 text-right font-semibold">
                              <span
                                className={
                                  sector.weightedGapOpenPct >= 0
                                    ? 'text-emerald-300'
                                    : 'text-rose-300'
                                }
                              >
                                {formatSignedPct(sector.weightedGapOpenPct)}
                              </span>
                            </td>

                            {visibleSlots.map((slot) => {
                              const secPt = sector.slots[slot];
                              if (!secPt) {
                                return (
                                  <td
                                    key={slot}
                                    className="border-r border-white/10 px-1 py-1.5 text-center text-zinc-600"
                                  >
                                    ·
                                  </td>
                                );
                              }
                              const val =
                                metricMode === 'vs_day' ? secPt.pctVsDay : secPt.pctVsOpen;
                              return (
                                <td
                                  key={slot}
                                  className={cn(
                                    'border-r border-white/10 px-1 py-1.5 text-center text-[10px] font-bold',
                                    val > 0.1
                                      ? 'text-emerald-300'
                                      : val < -0.1
                                        ? 'text-rose-300'
                                        : 'text-zinc-400'
                                  )}
                                >
                                  {formatSignedPct(val, 1)}
                                </td>
                              );
                            })}

                            <td className="sticky right-[196px] z-10 border-l border-white/15 bg-zinc-900 px-2 py-1.5 text-right text-[10px] text-zinc-400">
                              Setor
                            </td>
                            <td
                              className={cn(
                                'sticky right-[118px] z-10 border-l border-white/10 bg-zinc-900 px-2 py-1.5 text-right font-bold',
                                sector.weightedVsOpenPct >= 0
                                  ? 'text-emerald-300'
                                  : 'text-rose-300'
                              )}
                            >
                              {formatSignedPct(sector.weightedVsOpenPct)}
                            </td>
                            <td className="sticky right-0 z-10 border-l border-white/10 bg-zinc-900 px-2 py-1.5 text-center text-[10px]">
                              <span className="text-emerald-300">{sector.positivandoCount}↑</span>{' '}
                              <span className="text-rose-300">{sector.negativandoCount}↓</span>
                              {sector.trapCount > 0 && (
                                <span className="ml-1 text-amber-300">{sector.trapCount}⚠</span>
                              )}
                            </td>
                          </tr>

                          {/* Linhas das ações pertencentes ao setor */}
                          {!isCollapsed &&
                            rows.map((stock) => (
                              <tr
                                key={stock.ticker}
                                className="border-b border-white/5 bg-black/30 hover:bg-white/[0.04]"
                              >
                                {/* Ação */}
                                <td className="sticky left-0 z-10 border-r border-white/10 bg-zinc-950/95 px-2.5 py-1.5">
                                  <div className="flex items-center justify-between gap-1.5">
                                    <span className="font-bold text-zinc-100">{stock.ticker}</span>
                                    <span
                                      className="max-w-[78px] truncate font-sans text-[10px] text-zinc-500"
                                      title={stock.name}
                                    >
                                      {stock.name}
                                    </span>
                                  </div>
                                </td>

                                {/* Peso WIN / IBOV */}
                                <td className="border-r border-white/10 px-2 py-1.5 text-right">
                                  <span
                                    className={cn(
                                      'font-semibold',
                                      stock.weightIbov >= 3
                                        ? 'text-amber-300'
                                        : stock.weightIbov >= 1.5
                                          ? 'text-cyan-200'
                                          : 'text-zinc-400'
                                    )}
                                  >
                                    {stock.weightIbov.toFixed(2)}%
                                  </span>
                                </td>

                                {/* Fechamento D-1 + impulso final de ontem */}
                                <td
                                  className="border-r border-white/10 px-2 py-1.5 text-right"
                                  title={`Fechamento D-1: R$ ${formatPrice(stock.prevClose)} · Últ. 30m D-1: ${formatSignedPct(stock.prevDayLast15mPct)}`}
                                >
                                  <div className="text-zinc-200">{formatPrice(stock.prevClose)}</div>
                                  <div
                                    className={cn(
                                      'text-[9px]',
                                      stock.prevDayLast15mPct > 0
                                        ? 'text-emerald-400/80'
                                        : stock.prevDayLast15mPct < 0
                                          ? 'text-rose-400/80'
                                          : 'text-zinc-500'
                                    )}
                                  >
                                    fim {formatSignedPct(stock.prevDayLast15mPct, 1)}
                                  </div>
                                </td>

                                {/* Abertura 10h + Gap % */}
                                <td
                                  className="border-r border-emerald-500/25 bg-emerald-950/15 px-2 py-1.5 text-right"
                                  title={`Abertura 10h: R$ ${formatPrice(stock.open10Price)} (Gap de ${formatSignedPct(stock.gapOpenPct)} vs D-1)`}
                                >
                                  <div className="text-zinc-100">{formatPrice(stock.open10Price)}</div>
                                  <div
                                    className={cn(
                                      'text-[10px] font-bold',
                                      stock.gapOpenPct > 0.1
                                        ? 'text-emerald-300'
                                        : stock.gapOpenPct < -0.1
                                          ? 'text-rose-300'
                                          : 'text-zinc-400'
                                    )}
                                  >
                                    {formatSignedPct(stock.gapOpenPct)}
                                  </div>
                                </td>

                                {/* Grade 15 em 15 minutos */}
                                {visibleSlots.map((slot) => {
                                  const pt = stock.slots[slot];
                                  if (!pt) {
                                    return (
                                      <td
                                        key={slot}
                                        className="border-r border-white/5 px-1 py-1.5 text-center text-zinc-700"
                                      >
                                        ·
                                      </td>
                                    );
                                  }
                                  const heatPct =
                                    metricMode === 'vs_day' ? pt.pctVsDay : pt.pctVsOpen;
                                  const cellText =
                                    metricMode === 'price'
                                      ? formatPrice(pt.price)
                                      : formatSignedPct(heatPct, 1);

                                  return (
                                    <td
                                      key={slot}
                                      title={`${stock.ticker} @ ${slot} · Preço R$ ${formatPrice(pt.price)} · Δ vs 10h: ${formatSignedPct(pt.pctVsOpen)} · % Dia: ${formatSignedPct(pt.pctVsDay)} · Passo 15m: ${formatSignedPct(pt.stepDeltaPct)}`}
                                      className={cn(
                                        'border-r border-white/10 px-1 py-1.5 text-center tabular-nums',
                                        getHeatmapCellStyle(heatPct)
                                      )}
                                    >
                                      {cellText}
                                    </td>
                                  );
                                })}

                                {/* Atual R$ + % Dia */}
                                <td className="sticky right-[196px] z-10 border-l border-white/15 bg-zinc-950/95 px-2 py-1.5 text-right">
                                  <div className="font-bold text-zinc-100">
                                    {formatPrice(stock.currentPrice)}
                                  </div>
                                  <div
                                    className={cn(
                                      'text-[9px]',
                                      stock.dayPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                                    )}
                                  >
                                    Dia {formatSignedPct(stock.dayPct)}
                                  </div>
                                </td>

                                {/* Δ vs 10h (ou % Dia) + Impacto WIN */}
                                <td className="sticky right-[118px] z-10 border-l border-white/10 bg-zinc-950/95 px-2 py-1.5 text-right">
                                  <div
                                    className={cn(
                                      'flex items-center justify-end gap-0.5 font-bold',
                                      stock.vsOpenPct > 0.1
                                        ? 'text-emerald-300'
                                        : stock.vsOpenPct < -0.1
                                          ? 'text-rose-300'
                                          : 'text-zinc-300'
                                    )}
                                  >
                                    {stock.vsOpenPct > 0.1 ? (
                                      <ArrowUpRight className="size-3" />
                                    ) : stock.vsOpenPct < -0.1 ? (
                                      <ArrowDownRight className="size-3" />
                                    ) : null}
                                    {formatSignedPct(stock.vsOpenPct)}
                                  </div>
                                  <div className="text-[9px] text-zinc-500">
                                    WIN {stock.impactVsOpenBps >= 0 ? '+' : ''}
                                    {stock.impactVsOpenBps.toFixed(3)}%
                                  </div>
                                </td>

                                {/* Badge de Fluxo Real */}
                                <td className="sticky right-0 z-10 border-l border-white/10 bg-zinc-950/95 px-1.5 py-1.5 text-center font-sans">
                                  <span
                                    className={cn(
                                      'inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[9px] font-bold whitespace-nowrap',
                                      getFlowBadgeClasses(stock.flowState)
                                    )}
                                  >
                                    {stock.flowState === 'negativando' ? (
                                      <TrendingDown className="size-2.5" />
                                    ) : null}
                                    {stock.flowLabel}
                                  </span>
                                </td>
                              </tr>
                            ))}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
