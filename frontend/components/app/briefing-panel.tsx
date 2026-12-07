'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  ExternalLink,
  Flame,
  Globe,
  Layers,
  Loader2,
  Minus,
  Newspaper,
  RefreshCw,
  TrendingUp,
  Volume2,
} from 'lucide-react';
import { useRoomContext } from '@livekit/components-react';
import type {
  BriefingAsset,
  BriefingCategory,
  InstrumentVerdict,
  MarketBriefingPayload,
} from '@/app/api/market-briefing/route';
import { PanelHeaderControls, usePanelMinimized } from '@/components/app/panel-header-controls';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import { cn } from '@/lib/shadcn/utils';

interface BriefingPanelProps {
  isOpen?: boolean;
  onClose?: () => void;
  onOpenTrader?: () => void;
}

const CATEGORY_META: Array<{
  key: BriefingCategory;
  title: string;
  subtitle: string;
}> = [
  { key: 'global', title: 'EUA & Risco Global', subtitle: 'S&P, Nasdaq, VIX e Juros 10Y' },
  { key: 'currency', title: 'Dólar & Emergentes', subtitle: 'DXY, USD/BRL, MXN e ZAR' },
  { key: 'commodity', title: 'Commodities & China', subtitle: 'EWZ, Brent, Cobre, FXI, Ouro' },
  { key: 'b3', title: 'B3 & Blue Chips', subtitle: 'Ibovespa e pesos do índice' },
];

function formatAssetPrice(asset: BriefingAsset): string {
  if (!asset.price) return '--';
  if (asset.currency === 'pts') {
    return asset.symbol === '^BVSP'
      ? Math.round(asset.price).toLocaleString('pt-BR')
      : asset.price.toFixed(2);
  }
  if (asset.currency === '%') return `${asset.price.toFixed(2)}%`;
  if (asset.symbol === 'BRL=X') return `R$ ${asset.price.toFixed(4)}`;
  return asset.price >= 1000
    ? asset.price.toLocaleString('en-US', { maximumFractionDigits: 2 })
    : asset.price.toFixed(2);
}

function formatPct(val: number): string {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

function VerdictCard({ verdict }: { verdict: InstrumentVerdict }) {
  const isBull = verdict.score >= 15;
  const isBear = verdict.score <= -15;
  const normBar = Math.max(0, Math.min(100, (verdict.score + 100) / 2));

  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-xl border p-3',
        isBull
          ? 'border-emerald-500/45 bg-emerald-950/25'
          : isBear
            ? 'border-rose-500/45 bg-rose-950/25'
            : 'border-amber-500/35 bg-zinc-900/75'
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="rounded-lg border border-white/10 bg-black/40 px-2 py-0.5 text-[11px] font-black tracking-wider text-zinc-100">
            {verdict.instrument}
          </span>
          <span className="text-xs font-bold text-zinc-200">{verdict.title}</span>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold',
              isBull
                ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                : isBear
                  ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                  : 'border-amber-400/40 bg-amber-500/15 text-amber-200'
            )}
          >
            {isBull ? (
              <ArrowUpRight className="size-3.5" />
            ) : isBear ? (
              <ArrowDownRight className="size-3.5" />
            ) : (
              <Minus className="size-3.5" />
            )}
            {verdict.direction}
          </span>
          <span className="rounded-md bg-black/40 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-300">
            {verdict.strength} ({verdict.score > 0 ? `+${verdict.score}` : verdict.score})
          </span>
        </div>
      </div>

      {/* Termômetro visual -100 .. +100 */}
      <div className="space-y-1">
        <div className="relative h-2 w-full overflow-hidden rounded-full bg-zinc-800">
          <div className="absolute inset-y-0 left-1/2 w-px bg-zinc-500/60" />
          <div
            className={cn(
              'h-full rounded-full transition-all duration-500',
              isBull ? 'bg-emerald-400' : isBear ? 'bg-rose-400' : 'bg-amber-400'
            )}
            style={{
              width: `${Math.max(4, Math.abs(normBar - 50) * 2)}%`,
              marginLeft: normBar >= 50 ? '50%' : `${normBar}%`,
            }}
          />
        </div>
        <div className="flex items-center justify-between text-[9px] font-mono text-zinc-500">
          <span className="text-rose-400/80">-100 (Venda)</span>
          <span>0 (Neutro)</span>
          <span className="text-emerald-400/80">+100 (Compra)</span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-400">
          <span>
            Convergência:{' '}
            <strong className="text-emerald-300">{verdict.bullishCount} pró-alta</strong> ·{' '}
            <strong className="text-rose-300">{verdict.bearishCount} pró-baixa</strong> ({verdict.totalDrivers} vetores)
          </span>
          {verdict.cmeImpliedBrl ? (
            <span className="rounded border border-cyan-500/35 bg-cyan-500/10 px-1.5 py-0.2 font-semibold text-cyan-200">
              CME 6L ({verdict.cmeContract || 'Front'}): R$ {verdict.cmeImpliedBrl.toFixed(4)}
              {typeof verdict.cmeWdoChangePct === 'number'
                ? ` (${formatPct(verdict.cmeWdoChangePct)})`
                : ''}
            </span>
          ) : null}
        </div>
      </div>

      <p className="text-[11px] leading-relaxed text-zinc-200">{verdict.narrative}</p>

      <div className="grid grid-cols-1 gap-1.5 pt-0.5 sm:grid-cols-2">
        <div className="rounded-lg border border-emerald-500/20 bg-black/30 px-2 py-1">
          <div className="mb-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-300">
            Puxando para Alta
          </div>
          {verdict.topPositive.length === 0 ? (
            <span className="text-[10px] text-zinc-500">Sem vetor relevante de alta</span>
          ) : (
            <div className="space-y-0.5">
              {verdict.topPositive.map((d) => (
                <div key={d.symbol} className="flex items-center justify-between text-[10px] text-zinc-300">
                  <span className="truncate">{d.name.split(' (')[0]}</span>
                  <span className="ml-1 shrink-0 font-mono text-emerald-300">
                    {formatPct(d.changePercent)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="rounded-lg border border-rose-500/20 bg-black/30 px-2 py-1">
          <div className="mb-0.5 text-[9px] font-bold uppercase tracking-wider text-rose-300">
            Puxando para Baixa
          </div>
          {verdict.topNegative.length === 0 ? (
            <span className="text-[10px] text-zinc-500">Sem vetor relevante de baixa</span>
          ) : (
            <div className="space-y-0.5">
              {verdict.topNegative.map((d) => (
                <div key={d.symbol} className="flex items-center justify-between text-[10px] text-zinc-300">
                  <span className="truncate">{d.name.split(' (')[0]}</span>
                  <span className="ml-1 shrink-0 font-mono text-rose-300">
                    {formatPct(d.changePercent)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function BriefingPanel({ isOpen = false, onClose, onOpenTrader }: BriefingPanelProps) {
  const room = useRoomContext();
  const [minimized, toggleMinimized] = usePanelMinimized('jarvis-panel-min-briefing-v1', false);
  const { style: dragStyle, isDragging, isResizingEdge, dragHandlers } =
    useDraggableFloating('jarvis-pos-briefing-v1');

  const [data, setData] = useState<MarketBriefingPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState('');

  const fetchBriefing = useCallback(async (force = false) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/market-briefing${force ? '?refresh=1' : ''}`, {
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as MarketBriefingPayload;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar briefing ao vivo.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void fetchBriefing(false);
    const id = setInterval(() => {
      void fetchBriefing(false);
    }, 30_000);
    return () => clearInterval(id);
  }, [isOpen, fetchBriefing]);

  const assetsByCategory = useMemo(() => {
    const grouped: Record<BriefingCategory, BriefingAsset[]> = {
      global: [],
      currency: [],
      commodity: [],
      b3: [],
    };
    for (const a of data?.assets ?? []) {
      grouped[a.category]?.push(a);
    }
    return grouped;
  }, [data?.assets]);

  const handleHearJarvis = async () => {
    if (!data?.voicePrompt || !room?.localParticipant) return;
    setSpeaking(true);
    try {
      await room.localParticipant.sendText(data.voicePrompt, { topic: 'lk.chat' });
    } catch {
      // ignore if disconnected from voice room
    } finally {
      setTimeout(() => setSpeaking(false), 1800);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      style={dragStyle}
      data-hud-panel="briefing"
      {...dragHandlers}
      title="Arraste pela barra superior para mover · Puxe qualquer borda ou canto para redimensionar"
      className={cn(
        'pointer-events-auto fixed top-10 left-1/2 z-40 flex max-h-[calc(100vh-96px)] w-[96vw] max-w-[1060px] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-amber-500/35 bg-zinc-950/95 text-zinc-100 shadow-[0_24px_70px_rgba(0,0,0,0.92)] backdrop-blur-xl transition-shadow',
        (isDragging || isResizingEdge) && 'ring-2 ring-amber-400/75 border-amber-400/75'
      )}
    >
      {/* Header arrastável */}
      <div className="border-b border-amber-500/20 px-4 py-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-amber-400/45 bg-amber-500/15 text-amber-300">
              <Newspaper className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold tracking-wider uppercase text-amber-300">
                Briefing do Dia • Abertura B3 (WIN / WDO)
                {data && (
                  <span className="rounded-full border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                    {data.brtTime} BRT · {data.brtDate}
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-zinc-400">
                {data?.sessionLabel || 'Carregando vetores globais, moedas, commodities, CME 6L e manchetes...'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5" data-no-drag="true">
            <button
              type="button"
              disabled={!data || speaking}
              onClick={() => void handleHearJarvis()}
              title="Pedir para o Jarvis narrar o briefing completo por voz"
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50 cursor-pointer"
            >
              <Volume2 className="size-3.5" />
              {speaking ? 'Enviado...' : 'Ouvir JARVIS'}
            </button>
            {onOpenTrader && (
              <button
                type="button"
                onClick={onOpenTrader}
                title="Abrir Painel Trader B3 completo"
                className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
              >
                <TrendingUp className="size-3.5" />
                Trader B3
              </button>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => void fetchBriefing(true)}
              title="Atualizar cotações e manchetes agora"
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:border-zinc-500 cursor-pointer"
            >
              <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            </button>
            <PanelHeaderControls
              minimized={minimized}
              onToggleMinimize={toggleMinimized}
              onClose={onClose}
            />
          </div>
        </div>
      </div>

      {!minimized && (
        <div
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5"
          data-no-drag="true"
          data-scrollable="true"
        >
          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          {!data && loading ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center gap-2 text-xs text-zinc-400">
              <Loader2 className="size-6 animate-spin text-amber-400" />
              Analisando mercados globais, CME 6L, DXY, juros EUA, commodities e manchetes...
            </div>
          ) : data ? (
            <>
              {/* Faixa tática do horário */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/75 px-3 py-2 text-[11px]">
                <div className="flex items-center gap-2 text-zinc-200">
                  <Flame className="size-3.5 shrink-0 text-amber-400" />
                  <span>
                    <strong className="text-amber-200">Leitura do momento:</strong> {data.sessionGuidance}
                  </span>
                </div>
                <span className="rounded-md border border-zinc-700 bg-black/40 px-2 py-0.5 text-[10px] text-zinc-400">
                  Atualizado {new Date(data.timestamp).toLocaleTimeString('pt-BR')}
                </span>
              </div>

              {/* Placar Direcional WIN vs WDO */}
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <VerdictCard verdict={data.win} />
                <VerdictCard verdict={data.wdo} />
              </div>

              {/* Matriz 4 Colunas de Vetores */}
              <div>
                <div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  <Globe className="size-3.5 text-cyan-400" />
                  Mapa de Influências Cruzadas (Abertura 09:00 &amp; Pregão Intraday)
                </div>
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-4">
                  {CATEGORY_META.map((cat) => {
                    const list = assetsByCategory[cat.key] || [];
                    return (
                      <div
                        key={cat.key}
                        className="flex flex-col rounded-xl border border-zinc-800/90 bg-zinc-900/65 p-2.5"
                      >
                        <div className="mb-2 border-b border-zinc-800 pb-1.5">
                          <div className="text-[11px] font-bold text-zinc-100">{cat.title}</div>
                          <div className="text-[10px] text-zinc-500">{cat.subtitle}</div>
                        </div>
                        <div className="space-y-1.5">
                          {list.map((asset) => (
                            <div
                              key={asset.symbol}
                              title={asset.why}
                              className="rounded-lg border border-zinc-800/70 bg-black/35 px-2 py-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-[11px] font-semibold text-zinc-200">
                                  {asset.name.split(' (')[0]}
                                </span>
                                <span
                                  className={cn(
                                    'shrink-0 font-mono text-[11px] font-bold',
                                    asset.changePercent > 0
                                      ? 'text-emerald-300'
                                      : asset.changePercent < 0
                                        ? 'text-rose-300'
                                        : 'text-zinc-400'
                                  )}
                                >
                                  {formatPct(asset.changePercent)}
                                </span>
                              </div>
                              <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] text-zinc-400">
                                <span className="font-mono">{formatAssetPrice(asset)}</span>
                                <div className="flex items-center gap-1">
                                  {asset.winImpact !== 'neutro' && (
                                    <span
                                      className={cn(
                                        'rounded px-1 py-0.2 text-[9px] font-bold',
                                        asset.winImpact === 'alta'
                                          ? 'bg-emerald-500/15 text-emerald-300'
                                          : 'bg-rose-500/15 text-rose-300'
                                      )}
                                    >
                                      {asset.winImpact === 'alta' ? '↑' : '↓'}WIN
                                    </span>
                                  )}
                                  {asset.wdoImpact !== 'neutro' && (
                                    <span
                                      className={cn(
                                        'rounded px-1 py-0.2 text-[9px] font-bold',
                                        asset.wdoImpact === 'alta'
                                          ? 'bg-emerald-500/15 text-emerald-300'
                                          : 'bg-rose-500/15 text-rose-300'
                                      )}
                                    >
                                      {asset.wdoImpact === 'alta' ? '↑' : '↓'}WDO
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Manchetes + Janelas B3 */}
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1.3fr_0.9fr]">
                {/* Manchetes */}
                <div className="flex flex-col rounded-xl border border-zinc-800/90 bg-zinc-900/65 p-3">
                  <div className="mb-2 flex items-center justify-between border-b border-zinc-800 pb-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-200">
                      <Layers className="size-3.5 text-amber-400" />
                      Fatos &amp; Manchetes que Movem WIN / WDO Hoje
                    </div>
                    <span className="text-[10px] text-zinc-500">{data.headlines.length} notícias</span>
                  </div>
                  {data.headlines.length === 0 ? (
                    <p className="py-4 text-center text-xs text-zinc-500">
                      Nenhuma manchete macro recente carregada no momento.
                    </p>
                  ) : (
                    <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                      {data.headlines.map((h, idx) => (
                        <a
                          key={`${h.link}-${idx}`}
                          href={h.link || '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group flex items-start justify-between gap-2 rounded-lg border border-zinc-800/75 bg-black/35 px-2.5 py-2 transition hover:border-amber-500/45 hover:bg-zinc-900"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[9px] font-bold">
                              <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-cyan-300">
                                {h.topic}
                              </span>
                              <span
                                className={cn(
                                  'rounded px-1.5 py-0.5',
                                  h.winBias === 'alta'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : h.winBias === 'baixa'
                                      ? 'bg-rose-500/20 text-rose-300'
                                      : 'bg-zinc-800 text-zinc-400'
                                )}
                              >
                                {h.winBias === 'alta' ? '↑ WIN' : h.winBias === 'baixa' ? '↓ WIN' : '• WIN'}
                              </span>
                              <span
                                className={cn(
                                  'rounded px-1.5 py-0.5',
                                  h.wdoBias === 'alta'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : h.wdoBias === 'baixa'
                                      ? 'bg-rose-500/20 text-rose-300'
                                      : 'bg-zinc-800 text-zinc-400'
                                )}
                              >
                                {h.wdoBias === 'alta' ? '↑ WDO' : h.wdoBias === 'baixa' ? '↓ WDO' : '• WDO'}
                              </span>
                              <span className="text-zinc-500">
                                {h.source} · {h.publishedAt}
                              </span>
                            </div>
                            <p className="text-[11px] leading-snug text-zinc-200 group-hover:text-white">
                              {h.title}
                            </p>
                          </div>
                          <ExternalLink className="mt-1 size-3 shrink-0 text-zinc-500 group-hover:text-amber-300" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>

                {/* Janelas Críticas Intraday */}
                <div className="flex flex-col rounded-xl border border-zinc-800/90 bg-zinc-900/65 p-3">
                  <div className="mb-2 flex items-center gap-1.5 border-b border-zinc-800 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-200">
                    <Clock className="size-3.5 text-cyan-400" />
                    Horários Críticos do Pregão (Brasília)
                  </div>
                  <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                    {data.windows.map((w) => (
                      <div
                        key={w.time}
                        className={cn(
                          'flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]',
                          w.status === 'ativo'
                            ? 'border-amber-400/65 bg-amber-500/15'
                            : w.status === 'proximo'
                              ? 'border-cyan-400/50 bg-cyan-500/10'
                              : 'border-zinc-800/70 bg-black/30',
                          w.status === 'passou' && 'opacity-60'
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold text-zinc-100">
                            <span className="font-mono text-amber-300">{w.time}</span>
                            <span>{w.label}</span>
                          </div>
                          <p className="text-[10px] text-zinc-400">{w.impact}</p>
                        </div>
                        <span
                          className={cn(
                            'shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase',
                            w.status === 'ativo'
                              ? 'bg-amber-400 text-zinc-950'
                              : w.status === 'proximo'
                                ? 'bg-cyan-500/25 text-cyan-200'
                                : 'bg-zinc-800 text-zinc-400'
                          )}
                        >
                          {w.status === 'ativo'
                            ? 'AGORA'
                            : w.status === 'proximo'
                              ? 'PRÓXIMO'
                              : w.status === 'passou'
                                ? 'OK'
                                : 'EM BREVE'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
