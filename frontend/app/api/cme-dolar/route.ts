import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const CME_PRODUCT_ID = 40; // Brazilian Real Futures (6L)
const URL_QUOTES = `https://www.cmegroup.com/CmeWS/mvc/quotes/v2/${CME_PRODUCT_ID}`;
const URL_SETTLE_DATES = `https://www.cmegroup.com/CmeWS/mvc/Settlements/Futures/TradeDate/${CME_PRODUCT_ID}`;
const URL_SETTLEMENTS_BASE = `https://www.cmegroup.com/CmeWS/mvc/Settlements/Futures/Settlements/${CME_PRODUCT_ID}/FUT`;

const CME_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: 'https://www.cmegroup.com/markets/fx/emerging-market/brazilian-real/quotes',
};

const MONTH_PT: Record<string, string> = {
  JAN: 'JAN',
  FEB: 'FEV',
  MAR: 'MAR',
  APR: 'ABR',
  MAY: 'MAI',
  JUN: 'JUN',
  JUL: 'JUL',
  AUG: 'AGO',
  SEP: 'SET',
  OCT: 'OUT',
  NOV: 'NOV',
  DEC: 'DEZ',
};

export interface CmeContractData {
  key: string;
  labelPt: string;
  monthPt: string;
  code: string;
  isFront: boolean;
  quotes: {
    last: string;
    high: string;
    low: string;
    priorSettle: string;
    volume: string;
    updated: string;
  };
  settlements: {
    last: string;
    high: string;
    low: string;
    settle: string;
    volume: string;
  };
}

export interface CmeDolarPayload {
  ok: boolean;
  fetchedAt: string;
  quotesTradeDate: string;
  settleTradeDate: string;
  settleReportType: string;
  contracts: CmeContractData[];
  cached?: boolean;
  error?: string;
}

let lastGoodPayload: CmeDolarPayload | null = null;

function normalizeContractKey(raw: string | undefined | null): string {
  if (!raw) return '';
  const parts = String(raw).trim().toUpperCase().split(/\s+/);
  if (parts.length >= 2) {
    const mon = parts[0].slice(0, 3);
    const yr = parts[1].slice(-2);
    return `${mon} ${yr}`;
  }
  return String(raw).trim().toUpperCase();
}

function formatContractPt(key: string): { labelPt: string; monthPt: string } {
  const parts = key.split(' ');
  if (parts.length === 2) {
    const mPt = MONTH_PT[parts[0]] ?? parts[0];
    return { labelPt: `${mPt}/${parts[1]}`, monthPt: mPt };
  }
  return { labelPt: key, monthPt: key };
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 14000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: CME_HEADERS,
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`CME HTTP ${res.status} em ${url}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  try {
    const [quotesData, settleDates] = await Promise.all([
      fetchJsonWithTimeout<{
        tradeDate?: string;
        quotes?: Array<Record<string, unknown>>;
      }>(URL_QUOTES),
      fetchJsonWithTimeout<Array<[string, string?]>>(URL_SETTLE_DATES),
    ]);

    const quotesList = Array.isArray(quotesData?.quotes) ? quotesData.quotes : [];
    if (!Array.isArray(settleDates) || settleDates.length === 0 || !settleDates[0]?.[0]) {
      throw new Error('Data de Settlements da CME indisponível.');
    }

    const latestSettleDate = settleDates[0][0];
    const settleReportType = settleDates[0][1] ?? '';

    const settleUrl = `${URL_SETTLEMENTS_BASE}?strategy=DEFAULT&tradeDate=${encodeURIComponent(
      latestSettleDate
    )}`;
    const settleData = await fetchJsonWithTimeout<{
      settlements?: Array<Record<string, unknown>>;
    }>(settleUrl);

    const settleByKey = new Map<string, Record<string, unknown>>();
    for (const row of settleData?.settlements ?? []) {
      const mRaw = String(row?.month ?? '');
      if (!mRaw || mRaw.toUpperCase().includes('TOTAL')) continue;
      const key = normalizeContractKey(mRaw);
      if (key) settleByKey.set(key, row);
    }

    const contracts: CmeContractData[] = [];
    for (const q of quotesList) {
      const expRaw = String(q?.expirationMonth ?? '');
      const key = normalizeContractKey(expRaw);
      if (!key) continue;
      const st = settleByKey.get(key) ?? {};
      const { labelPt, monthPt } = formatContractPt(key);
      contracts.push({
        key,
        labelPt,
        monthPt,
        code: String(q?.quoteCode ?? ''),
        isFront: Boolean(q?.isFrontMonth),
        quotes: {
          last: String(q?.last ?? '-'),
          high: String(q?.high ?? '-'),
          low: String(q?.low ?? '-'),
          priorSettle: String(q?.priorSettle ?? '-'),
          volume: String(q?.volume ?? '-'),
          updated: String(q?.updated ?? ''),
        },
        settlements: {
          last: String(st?.last ?? '-'),
          high: String(st?.high ?? '-'),
          low: String(st?.low ?? '-'),
          settle: String(st?.settle ?? '-'),
          volume: String(st?.volume ?? '-'),
        },
      });
    }

    if (contracts.length < 2) {
      throw new Error('A CME retornou menos de 2 contratos ativos para o 6L.');
    }

    const payload: CmeDolarPayload = {
      ok: true,
      fetchedAt: new Date().toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      quotesTradeDate: String(quotesData?.tradeDate ?? ''),
      settleTradeDate: latestSettleDate,
      settleReportType,
      contracts: contracts.slice(0, 8),
    };

    lastGoodPayload = payload;
    return NextResponse.json(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Falha desconhecida ao consultar CME Group';
    if (lastGoodPayload) {
      return NextResponse.json({
        ...lastGoodPayload,
        cached: true,
        error: message,
      });
    }
    return NextResponse.json(
      {
        ok: false,
        fetchedAt: '',
        quotesTradeDate: '',
        settleTradeDate: '',
        settleReportType: '',
        contracts: [],
        error: message,
      } satisfies CmeDolarPayload,
      { status: 502 }
    );
  }
}
