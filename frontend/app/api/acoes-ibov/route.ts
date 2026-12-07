import { NextResponse } from 'next/server';

export const revalidate = 30;

export type SectorId =
  | 'bancos'
  | 'petroleo'
  | 'mineracao'
  | 'eletricas'
  | 'consumo'
  | 'industria';

export interface StockConfig {
  ticker: string;
  name: string;
  sector: SectorId;
  weightIbov: number; // Peso percentual aproximado no IBOV / WIN
}

export interface SlotPoint {
  price: number;
  pctVsOpen: number;
  pctVsDay: number;
  stepDeltaPct: number;
}

export type StockFlowState =
  | 'trap_falling'
  | 'turning_up'
  | 'positivando'
  | 'negativando'
  | 'neutro';

export interface StockIbovRow {
  ticker: string;
  symbol: string;
  name: string;
  sector: SectorId;
  sectorName: string;
  weightIbov: number;
  prevClose: number;
  prevDayLast15mPct: number; // Variação nos últimos ~30m do pregão D-1
  open10Price: number;
  gapOpenPct: number; // (Abertura 10h - Fech D-1) / Fech D-1
  currentPrice: number;
  dayPct: number; // (Atual - Fech D-1) / Fech D-1
  vsOpenPct: number; // (Atual - Abertura 10h) / Abertura 10h
  step15mPct: number; // Última variação entre intervalos de 15m
  dayHighPct: number;
  dayLowPct: number;
  impactDayBps: number; // Contribuição ponderada (% * peso)
  impactVsOpenBps: number;
  flowState: StockFlowState;
  flowLabel: string;
  slots: Record<string, SlotPoint>;
  ok: boolean;
}

export interface SectorSummary {
  id: SectorId;
  name: string;
  shortName: string;
  totalWeightIbov: number;
  weightedDayPct: number;
  weightedVsOpenPct: number;
  weightedGapOpenPct: number;
  positivandoCount: number;
  negativandoCount: number;
  trapCount: number;
  slots: Record<string, { pctVsOpen: number; pctVsDay: number }>;
}

export interface IbovStocksPayload {
  timestamp: number;
  sessionDate: string;
  prevSessionDate: string;
  lastSlot: string;
  timeSlots: string[];
  totalCoverageWeight: number;
  weightedDayPct: number;
  weightedVsOpenPct: number;
  weightedGapOpenPct: number;
  positivandoWeightPct: number;
  negativandoWeightPct: number;
  trapWeightPct: number;
  trapTickers: string[];
  stocks: StockIbovRow[];
  sectors: SectorSummary[];
}

export const SECTOR_META: Record<SectorId, { name: string; shortName: string; order: number }> = {
  bancos: { name: 'Bancos & Financeiro', shortName: 'Bancos', order: 1 },
  petroleo: { name: 'Petróleo, Gás & Combustíveis', shortName: 'Petróleo', order: 2 },
  mineracao: { name: 'Mineração, Siderurgia & Papel', shortName: 'Mineração/Papel', order: 3 },
  eletricas: { name: 'Elétricas & Saneamento', shortName: 'Elétricas', order: 4 },
  consumo: { name: 'Consumo, Varejo & Saúde', shortName: 'Consumo/Saúde', order: 5 },
  industria: { name: 'Indústria, Tech & Infraestrutura', shortName: 'Indústria/Tech', order: 6 },
};

const IBOV_STOCKS: StockConfig[] = [
  // Bancos & Financeiro (~23.70%)
  { ticker: 'ITUB4', name: 'Itaú Unibanco PN', sector: 'bancos', weightIbov: 7.5 },
  { ticker: 'BBDC4', name: 'Bradesco PN', sector: 'bancos', weightIbov: 3.85 },
  { ticker: 'BBAS3', name: 'Banco do Brasil ON', sector: 'bancos', weightIbov: 3.45 },
  { ticker: 'BPAC11', name: 'BTG Pactual UNT', sector: 'bancos', weightIbov: 3.3 },
  { ticker: 'B3SA3', name: 'B3 ON', sector: 'bancos', weightIbov: 2.85 },
  { ticker: 'ITSA4', name: 'Itaúsa PN', sector: 'bancos', weightIbov: 1.35 },
  { ticker: 'BBSE3', name: 'BB Seguridade ON', sector: 'bancos', weightIbov: 0.75 },
  { ticker: 'SANB11', name: 'Santander BR UNT', sector: 'bancos', weightIbov: 0.65 },

  // Petróleo, Gás & Combustíveis (~16.30%)
  { ticker: 'PETR4', name: 'Petrobras PN', sector: 'petroleo', weightIbov: 7.8 },
  { ticker: 'PETR3', name: 'Petrobras ON', sector: 'petroleo', weightIbov: 4.4 },
  { ticker: 'PRIO3', name: 'Prio ON', sector: 'petroleo', weightIbov: 1.5 },
  { ticker: 'VBBR3', name: 'Vibra Energia ON', sector: 'petroleo', weightIbov: 0.9 },
  { ticker: 'BRAV3', name: 'Brava Energia ON', sector: 'petroleo', weightIbov: 0.65 },
  { ticker: 'UGPA3', name: 'Ultrapar ON', sector: 'petroleo', weightIbov: 0.6 },
  { ticker: 'CSAN3', name: 'Cosan ON', sector: 'petroleo', weightIbov: 0.45 },

  // Mineração, Siderurgia & Papel (~15.40%)
  { ticker: 'VALE3', name: 'Vale ON', sector: 'mineracao', weightIbov: 11.2 },
  { ticker: 'SUZB3', name: 'Suzano ON', sector: 'mineracao', weightIbov: 1.55 },
  { ticker: 'GGBR4', name: 'Gerdau PN', sector: 'mineracao', weightIbov: 1.1 },
  { ticker: 'KLBN11', name: 'Klabin UNT', sector: 'mineracao', weightIbov: 0.7 },
  { ticker: 'CMIN3', name: 'CSN Mineração ON', sector: 'mineracao', weightIbov: 0.45 },
  { ticker: 'CSNA3', name: 'CSN ON', sector: 'mineracao', weightIbov: 0.4 },

  // Elétricas & Saneamento (~10.75%)
  { ticker: 'AXIA3', name: 'Axia Energia (Eletrobras)', sector: 'eletricas', weightIbov: 3.5 },
  { ticker: 'SBSP3', name: 'Sabesp ON', sector: 'eletricas', weightIbov: 2.35 },
  { ticker: 'EQTL3', name: 'Equatorial ON', sector: 'eletricas', weightIbov: 1.9 },
  { ticker: 'ENGI11', name: 'Energisa UNT', sector: 'eletricas', weightIbov: 1.05 },
  { ticker: 'CMIG4', name: 'Cemig PN', sector: 'eletricas', weightIbov: 0.85 },
  { ticker: 'EGIE3', name: 'Engie Brasil ON', sector: 'eletricas', weightIbov: 0.65 },
  { ticker: 'TAEE11', name: 'Taesa UNT', sector: 'eletricas', weightIbov: 0.45 },

  // Consumo, Varejo & Saúde (~9.45%)
  { ticker: 'ABEV3', name: 'Ambev ON', sector: 'consumo', weightIbov: 2.35 },
  { ticker: 'MBRF3', name: 'Marfrig / BRF ON', sector: 'consumo', weightIbov: 1.7 },
  { ticker: 'RDOR3', name: "Rede D'Or ON", sector: 'consumo', weightIbov: 1.55 },
  { ticker: 'RADL3', name: 'Raia Drogasil ON', sector: 'consumo', weightIbov: 1.15 },
  { ticker: 'LREN3', name: 'Lojas Renner ON', sector: 'consumo', weightIbov: 0.95 },
  { ticker: 'ASAI3', name: 'Assaí ON', sector: 'consumo', weightIbov: 0.75 },
  { ticker: 'RENT3', name: 'Localiza ON', sector: 'consumo', weightIbov: 0.75 },
  { ticker: 'MGLU3', name: 'Magazine Luiza ON', sector: 'consumo', weightIbov: 0.25 },

  // Indústria, Tech & Infraestrutura (~10.85%)
  { ticker: 'WEGE3', name: 'WEG ON', sector: 'industria', weightIbov: 3.3 },
  { ticker: 'EMBJ3', name: 'Embraer ON', sector: 'industria', weightIbov: 2.55 },
  { ticker: 'TOTS3', name: 'Totvs ON', sector: 'industria', weightIbov: 1.25 },
  { ticker: 'RAIL3', name: 'Rumo ON', sector: 'industria', weightIbov: 1.15 },
  { ticker: 'VIVT3', name: 'Telefônica Vivo ON', sector: 'industria', weightIbov: 1.1 },
  { ticker: 'MOTV3', name: 'Motiva (ex-CCR) ON', sector: 'industria', weightIbov: 0.95 },
  { ticker: 'TIMS3', name: 'TIM ON', sector: 'industria', weightIbov: 0.55 },
];

const B3_SESSION_SLOTS: string[] = [
  '10:00', '10:15', '10:30', '10:45',
  '11:00', '11:15', '11:30', '11:45',
  '12:00', '12:15', '12:30', '12:45',
  '13:00', '13:15', '13:30', '13:45',
  '14:00', '14:15', '14:30', '14:45',
  '15:00', '15:15', '15:30', '15:45',
  '16:00', '16:15', '16:30', '16:45',
  '17:00',
];

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
};

let cachedPayload: IbovStocksPayload | null = null;

function pct(val: number, base: number): number {
  if (!Number.isFinite(val) || !Number.isFinite(base) || base <= 0) return 0;
  return Number((((val - base) / base) * 100).toFixed(2));
}

function formatBrtParts(unixSec: number, gmtOffsetSec: number): { date: string; slot: string } {
  const d = new Date((unixSec + gmtOffsetSec) * 1000);
  const date = d.toISOString().slice(0, 10);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mmFloor = Math.floor(d.getUTCMinutes() / 15) * 15;
  const mm = String(mmFloor).padStart(2, '0');
  return { date, slot: `${hh}:${mm}` };
}

function classifyFlow(dayPct: number, vsOpenPct: number, step15mPct: number): {
  state: StockFlowState;
  label: string;
} {
  // Armadilha clássica: positivo vs fechamento de ontem, porém caindo desde a abertura das 10h
  if (dayPct >= 0.2 && vsOpenPct <= -0.25) {
    return { state: 'trap_falling', label: '⚠ Positivo caindo vs 10h' };
  }
  // Negativo no dia, porém subindo firme desde as 10h
  if (dayPct <= -0.2 && vsOpenPct >= 0.25) {
    return { state: 'turning_up', label: '↗ Negativo subindo vs 10h' };
  }
  if (vsOpenPct >= 0.2 || (vsOpenPct > 0.05 && step15mPct >= 0.08)) {
    return { state: 'positivando', label: 'Positivando ↑' };
  }
  if (vsOpenPct <= -0.2 || (vsOpenPct < -0.05 && step15mPct <= -0.08)) {
    return { state: 'negativando', label: 'Negativando ↓' };
  }
  return { state: 'neutro', label: 'Estável •' };
}

interface ParsedBar {
  date: string;
  slot: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

async function fetchStock15m(cfg: StockConfig): Promise<{
  row: StockIbovRow;
  sessionDate: string;
  prevSessionDate: string;
  lastSlot: string;
}> {
  const symbol = `${cfg.ticker}.SA`;
  const emptyRow: StockIbovRow = {
    ticker: cfg.ticker,
    symbol,
    name: cfg.name,
    sector: cfg.sector,
    sectorName: SECTOR_META[cfg.sector].name,
    weightIbov: cfg.weightIbov,
    prevClose: 0,
    prevDayLast15mPct: 0,
    open10Price: 0,
    gapOpenPct: 0,
    currentPrice: 0,
    dayPct: 0,
    vsOpenPct: 0,
    step15mPct: 0,
    dayHighPct: 0,
    dayLowPct: 0,
    impactDayBps: 0,
    impactVsOpenBps: 0,
    flowState: 'neutro',
    flowLabel: 'Sem dados',
    slots: {},
    ok: false,
  };

  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      symbol
    )}?interval=15m&range=5d`;
    const res = await fetch(url, { headers: YAHOO_HEADERS, cache: 'no-store' });
    if (!res.ok) {
      return { row: emptyRow, sessionDate: '', prevSessionDate: '', lastSlot: '' };
    }
    const data = await res.json();
    const result = data?.chart?.result?.[0];
    if (!result) {
      return { row: emptyRow, sessionDate: '', prevSessionDate: '', lastSlot: '' };
    }

    const meta = result.meta ?? {};
    const gmtOffset = typeof meta.gmtoffset === 'number' ? meta.gmtoffset : -10800;
    const timestamps: number[] = Array.isArray(result.timestamp) ? result.timestamp : [];
    const q = result.indicators?.quote?.[0] ?? {};
    const opens: Array<number | null> = Array.isArray(q.open) ? q.open : [];
    const highs: Array<number | null> = Array.isArray(q.high) ? q.high : [];
    const lows: Array<number | null> = Array.isArray(q.low) ? q.low : [];
    const closes: Array<number | null> = Array.isArray(q.close) ? q.close : [];

    const bars: ParsedBar[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const c = closes[i];
      if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
      const o = typeof opens[i] === 'number' && opens[i]! > 0 ? opens[i]! : c;
      const h = typeof highs[i] === 'number' && highs[i]! > 0 ? highs[i]! : Math.max(o, c);
      const l = typeof lows[i] === 'number' && lows[i]! > 0 ? lows[i]! : Math.min(o, c);
      const { date, slot } = formatBrtParts(timestamps[i], gmtOffset);
      bars.push({ date, slot, open: o, high: h, low: l, close: c });
    }

    if (bars.length === 0) {
      return { row: emptyRow, sessionDate: '', prevSessionDate: '', lastSlot: '' };
    }

    const dates = Array.from(new Set(bars.map((b) => b.date))).sort();
    const sessionDate = dates[dates.length - 1] ?? '';
    const prevSessionDate = dates.length >= 2 ? dates[dates.length - 2] : '';

    const todayBars = bars.filter((b) => b.date === sessionDate);
    const prevBars = prevSessionDate ? bars.filter((b) => b.date === prevSessionDate) : [];

    const prevLastBar = prevBars[prevBars.length - 1];
    const prevRefBar = prevBars[Math.max(0, prevBars.length - 3)];
    const prevClose =
      typeof meta.previousClose === 'number' && meta.previousClose > 0
        ? Number(meta.previousClose.toFixed(2))
        : prevLastBar
          ? Number(prevLastBar.close.toFixed(2))
          : Number((meta.chartPreviousClose ?? todayBars[0].open).toFixed(2));

    const prevDayLast15mPct =
      prevLastBar && prevRefBar ? pct(prevLastBar.close, prevRefBar.close) : 0;

    const firstTodayBar = todayBars[0];
    const open10Price = Number((firstTodayBar?.open ?? prevClose).toFixed(2));
    const currentPrice =
      typeof meta.regularMarketPrice === 'number' && meta.regularMarketPrice > 0
        ? Number(meta.regularMarketPrice.toFixed(2))
        : Number((todayBars[todayBars.length - 1]?.close ?? open10Price).toFixed(2));

    const gapOpenPct = pct(open10Price, prevClose);
    const dayPct = pct(currentPrice, prevClose);
    const vsOpenPct = pct(currentPrice, open10Price);

    const dayHigh =
      todayBars.length > 0 ? Math.max(...todayBars.map((b) => b.high), currentPrice) : currentPrice;
    const dayLow =
      todayBars.length > 0 ? Math.min(...todayBars.map((b) => b.low), currentPrice) : currentPrice;

    const slots: Record<string, SlotPoint> = {};
    let prevSlotPctVsOpen: number | null = null;
    let lastStep15mPct = 0;
    let lastSlot = '';

    for (const b of todayBars) {
      const price = Number(b.close.toFixed(2));
      const pOpen = pct(price, open10Price);
      const pDay = pct(price, prevClose);
      const stepDeltaPct =
        prevSlotPctVsOpen === null ? pOpen : Number((pOpen - prevSlotPctVsOpen).toFixed(2));
      slots[b.slot] = {
        price,
        pctVsOpen: pOpen,
        pctVsDay: pDay,
        stepDeltaPct,
      };
      prevSlotPctVsOpen = pOpen;
      lastStep15mPct = stepDeltaPct;
      lastSlot = b.slot;
    }

    const { state, label } = classifyFlow(dayPct, vsOpenPct, lastStep15mPct);

    const row: StockIbovRow = {
      ticker: cfg.ticker,
      symbol,
      name: cfg.name,
      sector: cfg.sector,
      sectorName: SECTOR_META[cfg.sector].name,
      weightIbov: cfg.weightIbov,
      prevClose,
      prevDayLast15mPct,
      open10Price,
      gapOpenPct,
      currentPrice,
      dayPct,
      vsOpenPct,
      step15mPct: lastStep15mPct,
      dayHighPct: pct(dayHigh, prevClose),
      dayLowPct: pct(dayLow, prevClose),
      impactDayBps: Number(((dayPct * cfg.weightIbov) / 100).toFixed(4)),
      impactVsOpenBps: Number(((vsOpenPct * cfg.weightIbov) / 100).toFixed(4)),
      flowState: state,
      flowLabel: label,
      slots,
      ok: true,
    };

    return { row, sessionDate, prevSessionDate, lastSlot };
  } catch {
    return { row: emptyRow, sessionDate: '', prevSessionDate: '', lastSlot: '' };
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const forceRefresh = searchParams.get('refresh') === '1';
  const now = Date.now();

  if (!forceRefresh && cachedPayload && now - cachedPayload.timestamp < 30_000) {
    return NextResponse.json(cachedPayload);
  }

  const settled = await Promise.allSettled(IBOV_STOCKS.map((cfg) => fetchStock15m(cfg)));

  const stocks: StockIbovRow[] = [];
  let sessionDate = '';
  let prevSessionDate = '';
  let lastSlot = '';

  settled.forEach((res, idx) => {
    if (res.status === 'fulfilled') {
      stocks.push(res.value.row);
      if (res.value.sessionDate && res.value.sessionDate > sessionDate) {
        sessionDate = res.value.sessionDate;
      }
      if (res.value.prevSessionDate && res.value.prevSessionDate > prevSessionDate) {
        prevSessionDate = res.value.prevSessionDate;
      }
      if (res.value.lastSlot && res.value.lastSlot > lastSlot) {
        lastSlot = res.value.lastSlot;
      }
    } else {
      const cfg = IBOV_STOCKS[idx];
      stocks.push({
        ticker: cfg.ticker,
        symbol: `${cfg.ticker}.SA`,
        name: cfg.name,
        sector: cfg.sector,
        sectorName: SECTOR_META[cfg.sector].name,
        weightIbov: cfg.weightIbov,
        prevClose: 0,
        prevDayLast15mPct: 0,
        open10Price: 0,
        gapOpenPct: 0,
        currentPrice: 0,
        dayPct: 0,
        vsOpenPct: 0,
        step15mPct: 0,
        dayHighPct: 0,
        dayLowPct: 0,
        impactDayBps: 0,
        impactVsOpenBps: 0,
        flowState: 'neutro',
        flowLabel: 'Erro de rede',
        slots: {},
        ok: false,
      });
    }
  });

  // Coleta qualquer slot extra (ex: pregão estendido até 17:45) + grade padrão 10:00..17:00
  const extraSlots = new Set<string>(B3_SESSION_SLOTS);
  stocks.forEach((s) => {
    Object.keys(s.slots).forEach((k) => {
      if (k >= '09:45' && k <= '18:15') extraSlots.add(k);
    });
  });
  const timeSlots = Array.from(extraSlots).sort();

  const validStocks = stocks.filter((s) => s.ok);
  const totalCoverageWeight = Number(
    validStocks.reduce((acc, s) => acc + s.weightIbov, 0).toFixed(2)
  );

  const calcWeighted = (list: StockIbovRow[], fn: (s: StockIbovRow) => number): number => {
    const wSum = list.reduce((acc, s) => acc + (s.ok ? s.weightIbov : 0), 0);
    if (wSum <= 0) return 0;
    const sum = list.reduce((acc, s) => acc + (s.ok ? fn(s) * s.weightIbov : 0), 0);
    return Number((sum / wSum).toFixed(2));
  };

  const weightedDayPct = calcWeighted(validStocks, (s) => s.dayPct);
  const weightedVsOpenPct = calcWeighted(validStocks, (s) => s.vsOpenPct);
  const weightedGapOpenPct = calcWeighted(validStocks, (s) => s.gapOpenPct);

  const positivandoWeight = validStocks
    .filter((s) => s.vsOpenPct > 0.15)
    .reduce((acc, s) => acc + s.weightIbov, 0);
  const negativandoWeight = validStocks
    .filter((s) => s.vsOpenPct < -0.15)
    .reduce((acc, s) => acc + s.weightIbov, 0);
  const trapStocks = validStocks
    .filter((s) => s.flowState === 'trap_falling')
    .sort((a, b) => b.weightIbov - a.weightIbov);
  const trapWeight = trapStocks.reduce((acc, s) => acc + s.weightIbov, 0);

  const pctShare = (w: number) =>
    totalCoverageWeight > 0 ? Number(((w / totalCoverageWeight) * 100).toFixed(1)) : 0;

  const sectorIds = (Object.keys(SECTOR_META) as SectorId[]).sort(
    (a, b) => SECTOR_META[a].order - SECTOR_META[b].order
  );

  const sectors: SectorSummary[] = sectorIds.map((secId) => {
    const list = stocks.filter((s) => s.sector === secId);
    const valid = list.filter((s) => s.ok);
    const secWeight = Number(list.reduce((acc, s) => acc + s.weightIbov, 0).toFixed(2));
    const slots: Record<string, { pctVsOpen: number; pctVsDay: number }> = {};

    for (const sl of timeSlots) {
      let wOpen = 0;
      let wDay = 0;
      let wTot = 0;
      for (const s of valid) {
        const pt = s.slots[sl];
        if (pt) {
          wOpen += pt.pctVsOpen * s.weightIbov;
          wDay += pt.pctVsDay * s.weightIbov;
          wTot += s.weightIbov;
        }
      }
      if (wTot > 0) {
        slots[sl] = {
          pctVsOpen: Number((wOpen / wTot).toFixed(2)),
          pctVsDay: Number((wDay / wTot).toFixed(2)),
        };
      }
    }

    return {
      id: secId,
      name: SECTOR_META[secId].name,
      shortName: SECTOR_META[secId].shortName,
      totalWeightIbov: secWeight,
      weightedDayPct: calcWeighted(valid, (s) => s.dayPct),
      weightedVsOpenPct: calcWeighted(valid, (s) => s.vsOpenPct),
      weightedGapOpenPct: calcWeighted(valid, (s) => s.gapOpenPct),
      positivandoCount: valid.filter((s) => s.vsOpenPct > 0.15).length,
      negativandoCount: valid.filter((s) => s.vsOpenPct < -0.15).length,
      trapCount: valid.filter((s) => s.flowState === 'trap_falling').length,
      slots,
    };
  });

  cachedPayload = {
    timestamp: now,
    sessionDate,
    prevSessionDate,
    lastSlot,
    timeSlots,
    totalCoverageWeight,
    weightedDayPct,
    weightedVsOpenPct,
    weightedGapOpenPct,
    positivandoWeightPct: pctShare(positivandoWeight),
    negativandoWeightPct: pctShare(negativandoWeight),
    trapWeightPct: pctShare(trapWeight),
    trapTickers: trapStocks.slice(0, 6).map((s) => s.ticker),
    stocks,
    sectors,
  };

  return NextResponse.json(cachedPayload);
}
