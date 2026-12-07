import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export type BriefingCategory = 'global' | 'currency' | 'commodity' | 'b3';
export type BriefingDirection = 'ALTA / COMPRA' | 'NEUTRO / LATERAL' | 'BAIXA / VENDA';
export type BriefingStrength = 'FORTE' | 'MODERADO' | 'FRACO';

export interface BriefingAsset {
  symbol: string;
  name: string;
  category: BriefingCategory;
  currency: string;
  price: number;
  changePercent: number;
  momentum15m: number;
  winWeight: number;
  wdoWeight: number;
  winImpact: 'alta' | 'baixa' | 'neutro';
  wdoImpact: 'alta' | 'baixa' | 'neutro';
  why: string;
}

export interface BriefingDriverSummary {
  symbol: string;
  name: string;
  changePercent: number;
  contribution: number;
}

export interface InstrumentVerdict {
  instrument: 'WIN' | 'WDO';
  title: string;
  score: number;
  direction: BriefingDirection;
  strength: BriefingStrength;
  bullishCount: number;
  bearishCount: number;
  totalDrivers: number;
  narrative: string;
  topPositive: BriefingDriverSummary[];
  topNegative: BriefingDriverSummary[];
  cmeImpliedBrl?: number | null;
  cmeWdoChangePct?: number | null;
  cmeContract?: string;
}

export interface BriefingHeadline {
  title: string;
  source: string;
  publishedAt: string;
  link: string;
  topic: string;
  sentiment: 'risk_on' | 'risk_off' | 'neutro';
  winBias: 'alta' | 'baixa' | 'neutro';
  wdoBias: 'alta' | 'baixa' | 'neutro';
}

export interface IntradayWindow {
  time: string;
  label: string;
  impact: string;
  status: 'passou' | 'ativo' | 'proximo' | 'futuro';
}

export interface MarketBriefingPayload {
  ok: boolean;
  timestamp: number;
  brtTime: string;
  brtDate: string;
  isWeekend: boolean;
  sessionPhase: string;
  sessionLabel: string;
  sessionGuidance: string;
  win: InstrumentVerdict;
  wdo: InstrumentVerdict;
  assets: BriefingAsset[];
  headlines: BriefingHeadline[];
  windows: IntradayWindow[];
  voicePrompt: string;
}

interface SymbolSpec {
  name: string;
  category: BriefingCategory;
  currency: string;
  winWeight: number;
  wdoWeight: number;
  why: string;
}

const SYMBOL_SPECS: Record<string, SymbolSpec> = {
  'ES=F': {
    name: 'S&P 500 Futuro',
    category: 'global',
    currency: 'USD',
    winWeight: 0.18,
    wdoWeight: -0.1,
    why: 'Principal termômetro do apetite ao risco global para a abertura das 9h.',
  },
  'NQ=F': {
    name: 'Nasdaq 100 Futuro',
    category: 'global',
    currency: 'USD',
    winWeight: 0.1,
    wdoWeight: -0.06,
    why: 'Mede fluxo de risco e sensibilidade a juros nos EUA.',
  },
  '^VIX': {
    name: 'VIX (Índice do Medo)',
    category: 'global',
    currency: 'pts',
    winWeight: -0.1,
    wdoWeight: 0.1,
    why: 'VIX em alta indica aversão ao risco: pressiona WIN e fortalece o dólar.',
  },
  '^TNX': {
    name: 'Treasury 10Y EUA',
    category: 'global',
    currency: '%',
    winWeight: -0.09,
    wdoWeight: 0.14,
    why: 'Juros longos dos EUA subindo drenam capital dos emergentes (alta no WDO).',
  },
  'DX-Y.NYB': {
    name: 'DXY (Dólar Global)',
    category: 'currency',
    currency: 'pts',
    winWeight: -0.12,
    wdoWeight: 0.24,
    why: 'Força direta do dólar no mundo — maior guia direcional do WDO.',
  },
  'BRL=X': {
    name: 'USD/BRL Spot',
    category: 'currency',
    currency: 'BRL',
    winWeight: -0.18,
    wdoWeight: 0.22,
    why: 'Câmbio à vista: alta do dólar tende a abrir juros e pesar no Mini Índice.',
  },
  'MXN=X': {
    name: 'USD/MXN (Pares Emerg.)',
    category: 'currency',
    currency: 'MXN',
    winWeight: -0.04,
    wdoWeight: 0.08,
    why: 'Mostra se o movimento do dólar é global em emergentes ou só local.',
  },
  'ZAR=X': {
    name: 'USD/ZAR (Pares Emerg.)',
    category: 'currency',
    currency: 'ZAR',
    winWeight: -0.04,
    wdoWeight: 0.08,
    why: 'Confirma fluxo de carry trade em moedas emergentes antes das 9h.',
  },
  EWZ: {
    name: 'EWZ (ETF Brasil NYSE)',
    category: 'commodity',
    currency: 'USD',
    winWeight: 0.22,
    wdoWeight: -0.18,
    why: 'Espelho do Brasil em Nova York no pré-mercado — guia o gap do WIN às 9h.',
  },
  'BZ=F': {
    name: 'Petróleo Brent',
    category: 'commodity',
    currency: 'USD',
    winWeight: 0.08,
    wdoWeight: -0.05,
    why: 'Impulsiona Petrobras (PETR4) e fluxo estrangeiro de energia na B3.',
  },
  'HG=F': {
    name: 'Cobre Futuro (China)',
    category: 'commodity',
    currency: 'USD',
    winWeight: 0.07,
    wdoWeight: -0.06,
    why: 'Proxy de atividade industrial da China e demanda por metais (VALE3).',
  },
  FXI: {
    name: 'FXI (China Large-Cap)',
    category: 'commodity',
    currency: 'USD',
    winWeight: 0.06,
    wdoWeight: -0.05,
    why: 'Humor da bolsa chinesa afeta diretamente minério/commodities brasileiras.',
  },
  'GC=F': {
    name: 'Ouro Futuro',
    category: 'commodity',
    currency: 'USD',
    winWeight: 0.02,
    wdoWeight: 0.03,
    why: 'Disparada forte no ouro costuma sinalizar busca por proteção.',
  },
  '^BVSP': {
    name: 'Ibovespa / Mini Índice',
    category: 'b3',
    currency: 'pts',
    winWeight: 0,
    wdoWeight: 0,
    why: 'Referência à vista do índice brasileiro após as 10h.',
  },
  'PETR4.SA': {
    name: 'Petrobras PN (PETR4)',
    category: 'b3',
    currency: 'BRL',
    winWeight: 0.12,
    wdoWeight: -0.04,
    why: 'Um dos maiores pesos do Ibovespa (~13%); puxa o WIN após as 10h.',
  },
  'VALE3.SA': {
    name: 'Vale ON (VALE3)',
    category: 'b3',
    currency: 'BRL',
    winWeight: 0.12,
    wdoWeight: -0.05,
    why: 'Maior peso individual de commodities (~12%) no Ibovespa.',
  },
  'ITUB4.SA': {
    name: 'Itaú Unibanco (ITUB4)',
    category: 'b3',
    currency: 'BRL',
    winWeight: 0.09,
    wdoWeight: -0.03,
    why: 'Líder do setor financeiro (~7% do índice), mede apetite local.',
  },
  'BBDC4.SA': {
    name: 'Bradesco PN (BBDC4)',
    category: 'b3',
    currency: 'BRL',
    winWeight: 0.06,
    wdoWeight: -0.02,
    why: 'Confirma força ou fraqueza dos grandes bancos da B3.',
  },
};

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
};

const CME_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  Referer: 'https://www.cmegroup.com/markets/fx/emerging-market/brazilian-real/quotes',
};

let cachedBriefing: MarketBriefingPayload | null = null;

function pctVsBase(value: number, base: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(base) || base <= 0) return 0;
  return Number((((value - base) / base) * 100).toFixed(2));
}

async function fetchJsonTimeout(url: string, headers: Record<string, string>, timeoutMs = 8000) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, cache: 'no-store', signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function fetchPreviousDailyClose(symbol: string, currentPrice: number): Promise<number> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`;
  const data = await fetchJsonTimeout(url, YAHOO_HEADERS, 6000);
  const result = data?.chart?.result?.[0];
  const timestamps: number[] = Array.isArray(result?.timestamp) ? result.timestamp : [];
  const rawCloses: unknown[] = result?.indicators?.quote?.[0]?.close ?? [];
  const pairs: Array<{ ts: number; close: number }> = [];
  for (let i = 0; i < rawCloses.length; i++) {
    const c = rawCloses[i];
    if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
      pairs.push({ ts: timestamps[i] ?? 0, close: c });
    }
  }
  if (pairs.length >= 2) {
    const last = pairs[pairs.length - 1];
    const todayUtc = new Date().toISOString().slice(0, 10);
    const lastUtc = last.ts ? new Date(last.ts * 1000).toISOString().slice(0, 10) : '';
    const samePrice = Math.abs(last.close - currentPrice) / Math.max(currentPrice, 1e-6) < 0.002;
    if (samePrice || lastUtc === todayUtc) {
      return pairs[pairs.length - 2].close;
    }
    return last.close;
  }
  return pairs[0]?.close ?? 0;
}

async function fetchYahooQuote(symbol: string): Promise<{ price: number; changePercent: number; momentum15m: number }> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=5m&range=1d`;
  const data = await fetchJsonTimeout(url, YAHOO_HEADERS, 7000);
  const result = data?.chart?.result?.[0];
  if (!result) return { price: 0, changePercent: 0, momentum15m: 0 };

  const meta = result.meta;
  const rawCloses: unknown[] = result?.indicators?.quote?.[0]?.close ?? [];
  const validCloses = rawCloses.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);

  const currentPrice: number =
    typeof meta?.regularMarketPrice === 'number' && meta.regularMarketPrice > 0
      ? meta.regularMarketPrice
      : validCloses[validCloses.length - 1] ?? 0;

  if (!currentPrice) return { price: 0, changePercent: 0, momentum15m: 0 };

  let previousClose: number = meta?.chartPreviousClose ?? meta?.previousClose ?? 0;
  if (!previousClose || previousClose === currentPrice) {
    const dailyPrev = await fetchPreviousDailyClose(symbol, currentPrice);
    previousClose = dailyPrev > 0 ? dailyPrev : currentPrice;
  }

  const changePercent = pctVsBase(currentPrice, previousClose);
  const refIdx15m = Math.max(0, validCloses.length - 4);
  const price15mAgo = validCloses.length > 0 ? validCloses[refIdx15m] : currentPrice;
  const change15mAgo = pctVsBase(price15mAgo, previousClose);
  const momentum15m = Number((changePercent - change15mAgo).toFixed(2));

  return { price: currentPrice, changePercent, momentum15m };
}

async function fetchCmeFront6L(): Promise<{
  cmeImpliedBrl: number | null;
  cmeWdoChangePct: number | null;
  cmeContract: string;
}> {
  const data = await fetchJsonTimeout('https://www.cmegroup.com/CmeWS/mvc/quotes/v2/40', CME_HEADERS, 6500);
  const quotes: Array<Record<string, unknown>> = Array.isArray(data?.quotes) ? data.quotes : [];
  if (!quotes.length) return { cmeImpliedBrl: null, cmeWdoChangePct: null, cmeContract: '' };

  const candidate =
    quotes.find((q) => Boolean(q?.isFrontMonth) && Number.parseFloat(String(q?.last ?? '')) > 0) ||
    quotes.find((q) => Number.parseFloat(String(q?.last ?? '')) > 0) ||
    quotes[0];

  const last6L = Number.parseFloat(String(candidate?.last ?? ''));
  const prior6L = Number.parseFloat(String(candidate?.priorSettle ?? ''));
  const contract = String(candidate?.expirationMonth || candidate?.quoteCode || '').trim();
  if (!Number.isFinite(last6L) || last6L <= 0) {
    return { cmeImpliedBrl: null, cmeWdoChangePct: null, cmeContract: contract };
  }
  const cmeImpliedBrl = Number((1 / last6L).toFixed(4));
  let cmeWdoChangePct: number | null = null;
  if (Number.isFinite(prior6L) && prior6L > 0) {
    const priorBrl = 1 / prior6L;
    cmeWdoChangePct = pctVsBase(cmeImpliedBrl, priorBrl);
  }
  return { cmeImpliedBrl, cmeWdoChangePct, cmeContract: contract };
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyHeadline(rawTitle: string): {
  topic: string;
  sentiment: 'risk_on' | 'risk_off' | 'neutro';
  winBias: 'alta' | 'baixa' | 'neutro';
  wdoBias: 'alta' | 'baixa' | 'neutro';
} {
  const norm = rawTitle
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  let topic = 'B3 / BLUE CHIPS';
  if (/\b(fed|powell|fomc|payroll|cpi|treasury|wall street|nasdaq|s&p|eua)\b/.test(norm)) {
    topic = 'FED / EUA';
  } else if (/\b(copom|selic|banco central|galipolo|ipca|juros|focus|di )\b/.test(norm)) {
    topic = 'JUROS / COPOM';
  } else if (/\b(dolar|cambio|ptax|moeda)\b/.test(norm)) {
    topic = 'DÓLAR / CÂMBIO';
  } else if (/\b(petroleo|brent|minerio|china|cobre|ouro)\b/.test(norm)) {
    topic = 'COMMODITIES / CHINA';
  } else if (/\b(fiscal|arcabouco|haddad|gasto|tesouro|governo|deficit)\b/.test(norm)) {
    topic = 'BRASIL / FISCAL';
  }

  let winSpecific = 0;
  let wdoSpecific = 0;
  let macroRisk = 0;

  if (/\b(ibovespa|bolsa|b3|ewz|petrobras|vale|acoes)\b.*\b(sobe|subiu|avanca|avancou|alta|recorde|valoriza|salta|fecha no azul|ganhos)\b/.test(norm)) {
    winSpecific += 1;
  }
  if (/\b(ibovespa|bolsa|b3|ewz|petrobras|vale|acoes)\b.*\b(cai|caiu|recua|recuou|baixa|tombo|desaba|queda|perdas|desvaloriza)\b/.test(norm)) {
    winSpecific -= 1;
  }

  if (/\b(dolar|cambio|usd|moeda)\b.*\b(sobe|subiu|avanca|avancou|alta|dispara|disparou|fortalece|acima|escalada)\b/.test(norm)) {
    wdoSpecific += 1;
  }
  if (/\b(dolar|cambio|usd|moeda)\b.*\b(cai|caiu|recua|recuou|baixa|queda|alivia|cedeu|desvaloriza|perde forca)\b/.test(norm)) {
    wdoSpecific -= 1;
  }

  const macroBull = [
    'corte de juros',
    'corte nos juros',
    'reducao nas taxas',
    'reducao das taxas',
    'estimulo',
    'otimismo',
    'apetite ao risco',
    'inflacao desacelera',
    'ipca abaixo',
    'alivio fiscal',
    'superavit',
    'acordo comercial',
    'fluxo estrangeiro',
    'minerio sobe',
    'petroleo sobe',
    'china cresce',
  ];
  const macroBear = [
    'risco fiscal',
    'deficit',
    'rombo',
    'tensao',
    'guerra',
    'conflito',
    'tarifa',
    'inflacao acelera',
    'ipca acima',
    'alta de juros',
    'alta do fed',
    'aumento esperado',
    'expectativa de alta',
    'elevacao de juros',
    'juros altos',
    'hawkish',
    'temor',
    'recessao',
    'aversao ao risco',
    'minerio cai',
    'petroleo cai',
    'incerteza',
    'pressiona',
  ];

  for (const w of macroBull) if (norm.includes(w)) macroRisk += 1;
  for (const w of macroBear) if (norm.includes(w)) macroRisk -= 1;

  const winNet = winSpecific + macroRisk - wdoSpecific * 0.5;
  const wdoNet = wdoSpecific - macroRisk - winSpecific * 0.5;

  const winBias: 'alta' | 'baixa' | 'neutro' =
    winNet > 0.1 ? 'alta' : winNet < -0.1 ? 'baixa' : 'neutro';
  const wdoBias: 'alta' | 'baixa' | 'neutro' =
    wdoNet > 0.1 ? 'alta' : wdoNet < -0.1 ? 'baixa' : 'neutro';

  const sentimentScore = winNet - wdoNet;
  const sentiment = sentimentScore > 0.1 ? 'risk_on' : sentimentScore < -0.1 ? 'risk_off' : 'neutro';
  return { topic, sentiment, winBias, wdoBias };
}

async function fetchMarketHeadlines(): Promise<BriefingHeadline[]> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 7000);
  try {
    const url =
      'https://news.google.com/rss/search?q=(Ibovespa+OR+%22d%C3%B3lar+hoje%22+OR+%22Banco+Central%22+OR+Copom+OR+Fed+OR+Selic+OR+PETR4+OR+VALE3)+when:2d&hl=pt-BR&gl=BR&ceid=BR:pt-419';
    const res = await fetch(url, {
      headers: YAHOO_HEADERS,
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items: BriefingHeadline[] = [];
    const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
    let match: RegExpExecArray | null;
    while ((match = itemRegex.exec(xml)) !== null && items.length < 10) {
      const block = match[1];
      const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '';
      const linkRaw = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? '';
      const pubRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ?? '';
      const sourceRaw = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] ?? '';

      let title = decodeXmlEntities(titleRaw);
      const source = decodeXmlEntities(sourceRaw) || 'Mercado';
      if (source && title.endsWith(` - ${source}`)) {
        title = title.slice(0, -(` - ${source}`.length)).trim();
      }
      if (!title) continue;
      const titleNorm = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      if (/\b(futebol|golaco|puskas|arsenal|sub-15|brasileirao|libertadores|champions|flamengo|palmeiras|corinthians|novela|loteria|mega-sena)\b/.test(titleNorm)) {
        continue;
      }

      let publishedAt = '';
      if (pubRaw) {
        const dt = new Date(decodeXmlEntities(pubRaw));
        if (!Number.isNaN(dt.getTime())) {
          publishedAt = dt.toLocaleTimeString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            hour: '2-digit',
            minute: '2-digit',
          });
        }
      }

      const { topic, sentiment, winBias, wdoBias } = classifyHeadline(title);
      items.push({
        title,
        source,
        publishedAt: publishedAt || '--:--',
        link: decodeXmlEntities(linkRaw),
        topic,
        sentiment,
        winBias,
        wdoBias,
      });
    }
    return items;
  } catch {
    return [];
  } finally {
    clearTimeout(t);
  }
}

function buildVerdict(
  instrument: 'WIN' | 'WDO',
  drivers: Array<{ symbol: string; name: string; changePercent: number; weight: number }>,
  extra?: { cmeImpliedBrl?: number | null; cmeWdoChangePct?: number | null; cmeContract?: string }
): InstrumentVerdict {
  let weightedSum = 0;
  let totalAbsWeight = 0;
  let bullishCount = 0;
  let bearishCount = 0;
  const evaluated: BriefingDriverSummary[] = [];

  for (const d of drivers) {
    if (!d.weight) continue;
    totalAbsWeight += Math.abs(d.weight);
    const scaledPct = d.symbol === '^VIX' ? d.changePercent / 4 : d.changePercent;
    const effectivePct = Math.max(-4, Math.min(4, scaledPct));
    const contrib = effectivePct * d.weight;
    weightedSum += contrib;
    if (contrib > 0.005) bullishCount += 1;
    else if (contrib < -0.005) bearishCount += 1;
    evaluated.push({
      symbol: d.symbol,
      name: d.name,
      changePercent: d.changePercent,
      contribution: Number(contrib.toFixed(4)),
    });
  }

  let rawScore = totalAbsWeight > 0 ? (weightedSum / (totalAbsWeight * 1.4)) * 100 : 0;
  if (!Number.isFinite(rawScore)) rawScore = 0;
  const score = Math.round(Math.max(-100, Math.min(100, rawScore)));

  const direction: BriefingDirection =
    score >= 15 ? 'ALTA / COMPRA' : score <= -15 ? 'BAIXA / VENDA' : 'NEUTRO / LATERAL';
  const abs = Math.abs(score);
  const strength: BriefingStrength = abs >= 45 ? 'FORTE' : abs >= 20 ? 'MODERADO' : 'FRACO';

  const topPositive = [...evaluated]
    .filter((x) => x.contribution > 0)
    .sort((a, b) => b.contribution - a.contribution)
    .slice(0, 3);
  const topNegative = [...evaluated]
    .filter((x) => x.contribution < 0)
    .sort((a, b) => a.contribution - b.contribution)
    .slice(0, 3);

  const labelAsset = instrument === 'WIN' ? 'Mini Índice (WIN)' : 'Mini Dólar (WDO)';
  const dirTxt =
    score >= 15 ? 'viés comprador (alta)' : score <= -15 ? 'viés vendedor (baixa)' : 'abertura/sessão neutra e seletiva';

  const leads = (score >= 0 ? topPositive : topNegative).map(
    (d) => `${d.name.split(' (')[0]} (${d.changePercent > 0 ? '+' : ''}${d.changePercent.toFixed(2)}%)`
  );
  const contra = (score >= 0 ? topNegative : topPositive).map(
    (d) => `${d.name.split(' (')[0]} (${d.changePercent > 0 ? '+' : ''}${d.changePercent.toFixed(2)}%)`
  );

  let narrative = `${labelAsset} com ${dirTxt} (${bullishCount} vetores pró-alta x ${bearishCount} pró-baixa).`;
  if (leads.length > 0) narrative += ` Principais motores: ${leads.join(', ')}.`;
  if (contra.length > 0) narrative += ` Contrapeso: ${contra[0]}.`;
  if (instrument === 'WDO' && extra?.cmeImpliedBrl) {
    narrative += ` Câmbio implícito na CME (6L ${extra.cmeContract || ''}): R$ ${extra.cmeImpliedBrl.toFixed(4)}.`;
  }

  return {
    instrument,
    title: labelAsset,
    score,
    direction,
    strength,
    bullishCount,
    bearishCount,
    totalDrivers: evaluated.length,
    narrative,
    topPositive,
    topNegative,
    ...(instrument === 'WDO' ? extra : {}),
  };
}

function getBrasiliaContext() {
  const now = new Date();
  const fmtTime = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
  const fmtDate = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  }).format(now);

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(now);

  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const isWeekend = wd === 'Sat' || wd === 'Sun';
  const totalMin = hour * 60 + minute;

  let sessionPhase = 'PRE_ABERTURA';
  let sessionLabel = 'Pré-Abertura B3 (Preparação das 09h)';
  let sessionGuidance = 'Olhar S&P/EWZ, DXY, Treasury 10Y e CME 6L para mapear o gap das 09:00.';

  if (isWeekend) {
    sessionPhase = 'FIM_DE_SEMANA';
    sessionLabel = 'Mercado Fechado (Fim de Semana)';
    sessionGuidance = 'Último fechamento + notícias e futuros ajudam a antecipar a abertura de segunda-feira às 09h.';
  } else if (totalMin >= 535 && totalMin < 540) {
    sessionPhase = 'LEILAO_ABERTURA';
    sessionLabel = 'Leilão de Abertura WIN / WDO (08:55–09:00)';
    sessionGuidance = 'Não brigue com o gap teórico: confirme se EWZ e CME 6L validam a direção.';
  } else if (totalMin >= 540 && totalMin < 600) {
    sessionPhase = 'ABERTURA_B3';
    sessionLabel = 'Janela 09:00–10:00 (Futuros antes das Ações)';
    sessionGuidance = 'Horário de maior influência externa (ES=F, EWZ, DXY e fluxo CME). Blue chips só abrem às 10h.';
  } else if (totalMin >= 600 && totalMin < 790) {
    sessionPhase = 'ACOES_PTAX';
    sessionLabel = 'Ações à Vista + Formação PTAX (10:00–13:10)';
    sessionGuidance = 'Fique atento às prévias da PTAX (10h, 11h, 12h, 13h) e à força de PETR4, VALE3 e Bancos.';
  } else if (totalMin >= 790 && totalMin < 1020) {
    sessionPhase = 'SESSAO_NY';
    sessionLabel = 'Pregão B3 + Nova York (13:10–17:00)';
    sessionGuidance = 'Fluxo institucional EUA domina direção de S&P 500, DXY e Treasury 10Y até o ajuste.';
  } else if (totalMin >= 1020 && totalMin < 1075) {
    sessionPhase = 'FECHAMENTO';
    sessionLabel = 'Janela de Ajuste & Fechamento (17:00–17:55)';
    sessionGuidance = 'Atenção a ajustes de posição e menor liquidez nos minutos finais dos futuros.';
  } else if (totalMin >= 1075) {
    sessionPhase = 'OVERNIGHT';
    sessionLabel = 'Pós-Pregão / Preparação do Próximo Dia';
    sessionGuidance = 'Acompanhe futuros dos EUA, Ásia/China e moedas para projetar o próximo pregão das 09h.';
  }

  const milestoneDefs = [
    { min: 535, time: '08:55', label: 'Leilão WIN / WDO', impact: 'Formação do gap de abertura' },
    { min: 540, time: '09:00', label: 'Abertura WIN & WDO', impact: 'Alta volatilidade guiada por EWZ/ES/DXY/CME' },
    { min: 600, time: '10:00', label: 'Abertura B3 + 1ª PTAX', impact: 'Entram PETR4/VALE3/Bancos + 1ª coleta PTAX' },
    { min: 660, time: '11:00', label: '2ª Prévia PTAX', impact: 'Disputa de fluxo no Mini Dólar (11:00–11:10)' },
    { min: 690, time: '11:30', label: 'Sessão NY Plena', impact: 'Fluxo institucional EUA dita tendência do dia' },
    { min: 720, time: '12:00', label: '3ª Prévia PTAX', impact: 'Janela de defesa dos vendidos/comprados em WDO' },
    { min: 780, time: '13:00', label: '4ª Coleta / Fech. PTAX', impact: 'Definição da taxa PTAX oficial do dia' },
    { min: 960, time: '16:00', label: 'Ajuste WDO', impact: 'Formação do preço de ajuste do Mini Dólar' },
    { min: 1075, time: '17:55', label: 'Fechamento Futuros', impact: 'Encerramento WIN / WDO na B3' },
  ];

  let markedNext = false;
  const windows: IntradayWindow[] = milestoneDefs.map((m) => {
    if (isWeekend) {
      return { time: m.time, label: m.label, impact: m.impact, status: 'futuro' };
    }
    if (totalMin >= m.min && totalMin < m.min + 15) {
      return { time: m.time, label: m.label, impact: m.impact, status: 'ativo' };
    }
    if (totalMin > m.min + 15) {
      return { time: m.time, label: m.label, impact: m.impact, status: 'passou' };
    }
    if (!markedNext) {
      markedNext = true;
      return { time: m.time, label: m.label, impact: m.impact, status: 'proximo' };
    }
    return { time: m.time, label: m.label, impact: m.impact, status: 'futuro' };
  });

  return { fmtTime, fmtDate, isWeekend, sessionPhase, sessionLabel, sessionGuidance, windows };
}

export async function GET(req: NextRequest) {
  const refresh = req.nextUrl.searchParams.get('refresh') === '1';
  const now = Date.now();
  if (!refresh && cachedBriefing && now - cachedBriefing.timestamp < 20_000) {
    return NextResponse.json(cachedBriefing);
  }

  const symbols = Object.keys(SYMBOL_SPECS);
  const [quoteSettled, cmeResult, headlines] = await Promise.all([
    Promise.allSettled(symbols.map((sym) => fetchYahooQuote(sym))),
    fetchCmeFront6L(),
    fetchMarketHeadlines(),
  ]);

  const assets: BriefingAsset[] = symbols.map((symbol, idx) => {
    const spec = SYMBOL_SPECS[symbol];
    const settled = quoteSettled[idx];
    const stats =
      settled.status === 'fulfilled'
        ? settled.value
        : { price: 0, changePercent: 0, momentum15m: 0 };

    const winSign = stats.changePercent * spec.winWeight;
    const wdoSign = stats.changePercent * spec.wdoWeight;

    return {
      symbol,
      name: spec.name,
      category: spec.category,
      currency: spec.currency,
      price: stats.price,
      changePercent: stats.changePercent,
      momentum15m: stats.momentum15m,
      winWeight: spec.winWeight,
      wdoWeight: spec.wdoWeight,
      winImpact: Math.abs(winSign) < 0.005 ? 'neutro' : winSign > 0 ? 'alta' : 'baixa',
      wdoImpact: Math.abs(wdoSign) < 0.005 ? 'neutro' : wdoSign > 0 ? 'alta' : 'baixa',
      why: spec.why,
    };
  });

  const winDrivers = assets.map((a) => ({
    symbol: a.symbol,
    name: a.name,
    changePercent: a.changePercent,
    weight: a.winWeight,
  }));

  const wdoDrivers = assets.map((a) => ({
    symbol: a.symbol,
    name: a.name,
    changePercent: a.changePercent,
    weight: a.wdoWeight,
  }));
  if (cmeResult.cmeWdoChangePct !== null && cmeResult.cmeWdoChangePct !== 0) {
    wdoDrivers.push({
      symbol: 'CME:6L',
      name: `CME 6L Implied (${cmeResult.cmeContract || 'Front'})`,
      changePercent: cmeResult.cmeWdoChangePct,
      weight: 0.18,
    });
  }

  const win = buildVerdict('WIN', winDrivers);
  const wdo = buildVerdict('WDO', wdoDrivers, {
    cmeImpliedBrl: cmeResult.cmeImpliedBrl,
    cmeWdoChangePct: cmeResult.cmeWdoChangePct,
    cmeContract: cmeResult.cmeContract,
  });

  const ctx = getBrasiliaContext();
  const topNewsTxt = headlines
    .slice(0, 2)
    .map((h) => `[${h.topic}] ${h.title}`)
    .join(' | ');

  const voicePrompt =
    `Leia para mim em voz natural um briefing rápido e objetivo para Mini Índice (WIN) e Mini Dólar (WDO) com base nos dados ao vivo agora (${ctx.fmtTime} BRT, ${ctx.sessionLabel}): ` +
    `WIN score ${win.score} (${win.direction}, força ${win.strength}): ${win.narrative} ` +
    `WDO score ${wdo.score} (${wdo.direction}, força ${wdo.strength}): ${wdo.narrative} ` +
    (topNewsTxt ? `Principais manchetes agora: ${topNewsTxt}. ` : '') +
    `Resuma a leitura de abertura/direção em até 5 frases curtas e diretas em português.`;

  const payload: MarketBriefingPayload = {
    ok: true,
    timestamp: now,
    brtTime: ctx.fmtTime,
    brtDate: ctx.fmtDate,
    isWeekend: ctx.isWeekend,
    sessionPhase: ctx.sessionPhase,
    sessionLabel: ctx.sessionLabel,
    sessionGuidance: ctx.sessionGuidance,
    win,
    wdo,
    assets,
    headlines,
    windows: ctx.windows,
    voicePrompt,
  };

  cachedBriefing = payload;
  return NextResponse.json(payload);
}
