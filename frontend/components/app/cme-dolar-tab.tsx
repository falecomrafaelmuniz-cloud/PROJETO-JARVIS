'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  HelpCircle,
  RefreshCw,
  Code2,
  Table,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/shadcn/utils';
import type { CmeContractData, CmeDolarPayload } from '@/app/api/cme-dolar/route';

interface RawInputsState {
  q1_last: string;
  s1_last: string;
  q2_last: string;
  s2_last: string;
  q1_high: string;
  s1_high: string;
  q2_high: string;
  s2_high: string;
  q1_low: string;
  s1_low: string;
  q2_low: string;
  s2_low: string;
  cupom_limpo: string;
}

type LevelGroup = 'AM' | 'MIN' | 'MAX' | 'CUPOM';

interface ComputedLevel {
  varName: string;
  label: string;
  ntslLabel: string;
  desc: string;
  group: LevelGroup;
  hex: string;
  isSettlement: boolean;
  isSecondContract: boolean;
  rawCme: string;
  unitPrice: number | null;
  wdoPrice: number | null;
}

function parseCmeNumber(raw: string): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase().replace(/[A-Z\s]/g, '').replace(',', '.');
  if (!cleaned || cleaned === '-') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function formatBrPrice(val: number | null, decimals = 2): string {
  if (val === null || !Number.isFinite(val) || val <= 0) return '---';
  return val.toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function computeAllLevels(raw: RawInputsState, roundTick: boolean): ComputedLevel[] {
  const specs: Array<{
    varName: string;
    label: string;
    ntslLabel: string;
    desc: string;
    group: LevelGroup;
    hex: string;
    isSettlement: boolean;
    key: keyof RawInputsState;
  }> = [
    {
      varName: 'p1_AM',
      label: '1 AM',
      ntslLabel: '1 AM',
      desc: '1a Abertura Macro (Quotes Last - 1o Contr)',
      group: 'AM',
      hex: '#00FFFF',
      isSettlement: false,
      key: 'q1_last',
    },
    {
      varName: 'p2_AM',
      label: '2 AM',
      ntslLabel: '2 AM',
      desc: '2a Abertura Macro (Quotes Last - 2o Contr)',
      group: 'AM',
      hex: '#00FFFF',
      isSettlement: false,
      key: 'q2_last',
    },
    {
      varName: 'p1_AML',
      label: '1 AML',
      ntslLabel: '1 AML',
      desc: '1a Abertura Macro Liquidacao (Settle Last - 1o Contr)',
      group: 'AM',
      hex: '#00FFFF',
      isSettlement: true,
      key: 's1_last',
    },
    {
      varName: 'p2_AML',
      label: '2 AML',
      ntslLabel: '2 AML',
      desc: '2a Abertura Macro Liquidacao (Settle Last - 2o Contr)',
      group: 'AM',
      hex: '#00FFFF',
      isSettlement: true,
      key: 's2_last',
    },
    {
      varName: 'p1_MM_Min',
      label: '1 MinM',
      ntslLabel: '1 MinM',
      desc: '1a Minima Macro (Quotes High - 1o Contr)',
      group: 'MIN',
      hex: '#00FF00',
      isSettlement: false,
      key: 'q1_high',
    },
    {
      varName: 'p2_MM_Min',
      label: '2 MinM',
      ntslLabel: '2 MinM',
      desc: '2a Minima Macro (Quotes High - 2o Contr)',
      group: 'MIN',
      hex: '#00FF00',
      isSettlement: false,
      key: 'q2_high',
    },
    {
      varName: 'p1_MML_Min',
      label: '1 MinML',
      ntslLabel: '1 MinML',
      desc: '1a Minima Macro Liquidacao (Settle High - 1o Contr)',
      group: 'MIN',
      hex: '#00FF00',
      isSettlement: true,
      key: 's1_high',
    },
    {
      varName: 'p2_MML_Min',
      label: '2 MinML',
      ntslLabel: '2 MinML',
      desc: '2a Minima Macro Liquidacao (Settle High - 2o Contr)',
      group: 'MIN',
      hex: '#00FF00',
      isSettlement: true,
      key: 's2_high',
    },
    {
      varName: 'p1_MM_Max',
      label: '1 MaxM',
      ntslLabel: '1 MaxM',
      desc: '1a Maxima Macro (Quotes Low - 1o Contr)',
      group: 'MAX',
      hex: '#FF0000',
      isSettlement: false,
      key: 'q1_low',
    },
    {
      varName: 'p2_MM_Max',
      label: '2 MaxM',
      ntslLabel: '2 MaxM',
      desc: '2a Maxima Macro (Quotes Low - 2o Contr)',
      group: 'MAX',
      hex: '#FF0000',
      isSettlement: false,
      key: 'q2_low',
    },
    {
      varName: 'p1_MML_Max',
      label: '1 MaxML',
      ntslLabel: '1 MaxML',
      desc: '1a Maxima Macro Liquidacao (Settle Low - 1o Contr)',
      group: 'MAX',
      hex: '#FF0000',
      isSettlement: true,
      key: 's1_low',
    },
    {
      varName: 'p2_MML_Max',
      label: '2 MaxML',
      ntslLabel: '2 MaxML',
      desc: '2a Maxima Macro Liquidacao (Settle Low - 2o Contr)',
      group: 'MAX',
      hex: '#FF0000',
      isSettlement: true,
      key: 's2_low',
    },
  ];

  const out: ComputedLevel[] = specs.map((sp) => {
    const rawStr = raw[sp.key];
    const cmeNum = parseCmeNumber(rawStr);
    const unit = cmeNum ? 1 / cmeNum : null;
    let wdo = unit ? unit * 1000 : null;
    if (wdo && roundTick) {
      wdo = Math.round(wdo * 2) / 2;
    }
    return {
      varName: sp.varName,
      label: sp.label,
      ntslLabel: sp.ntslLabel,
      desc: sp.desc,
      group: sp.group,
      hex: sp.hex,
      isSettlement: sp.isSettlement,
      isSecondContract: sp.varName.startsWith('p2_'),
      rawCme: rawStr,
      unitPrice: unit,
      wdoPrice: wdo,
    };
  });

  // 13º opcional: Dólar Cupom Limpo (Laranja)
  const cupomNum = parseCmeNumber(raw.cupom_limpo);
  let cupomWdo: number | null = null;
  if (cupomNum && cupomNum > 0) {
    cupomWdo = cupomNum < 100 ? cupomNum * 1000 : cupomNum;
    if (roundTick) cupomWdo = Math.round(cupomWdo * 2) / 2;
  }
  out.push({
    varName: 'pCupomLimpo',
    label: 'Cupom Limpo',
    ntslLabel: 'Cupom Limpo',
    desc: 'Dolar Cupom Limpo (Opcional)',
    group: 'CUPOM',
    hex: '#FF9900',
    isSettlement: false,
    isSecondContract: false,
    rawCme: raw.cupom_limpo,
    unitPrice: cupomWdo ? cupomWdo / 1000 : null,
    wdoPrice: cupomWdo,
  });

  return out;
}

function buildNtslIndicatorCode(
  levels: ComputedLevel[],
  c1Label: string,
  c2Label: string,
  settleDate: string,
  opts: {
    onlyCurrentDay: boolean;
    dashSettlement: boolean;
    showLabels: boolean;
    showSecondContract: boolean;
  }
): string {
  const nowStr = new Date().toLocaleString('pt-BR');
  const lines: string[] = [
    '// ============================================================================',
    '// INDICADOR: 12 PRECOS MACRO DOLAR CME (6L) - MINI DOLAR (WDO / DOL)',
    `// Gerado no JARVIS em: ${nowStr} | Contratos: ${c1Label} e ${c2Label} | Settle: ${settleDate || '-'}`,
    '// No Profit: Estrategias > Editor de Estrategias > Ctrl+A, Ctrl+V e Salvar/Compilar (F7)',
    '// ============================================================================',
    'input',
  ];

  for (const lv of levels) {
    const valStr = lv.wdoPrice && lv.wdoPrice > 0 ? lv.wdoPrice.toFixed(2) : '0.00';
    lines.push(`  ${lv.varName}(${valStr}); // ${lv.ntslLabel} - ${lv.desc}`);
  }

  lines.push(
    `  ApenasDiaAtual(${opts.onlyCurrentDay ? 'true' : 'false'});`,
    `  TracejarLiquidacao(${opts.dashSettlement ? 'true' : 'false'});`,
    `  MostrarNomes(${opts.showLabels ? 'true' : 'false'});`,
    `  PlotarSegundoContrato(${opts.showSecondContract ? 'true' : 'false'});`,
    '  EspessuraLinha(2);',
    '  Espessura2Contrato(1);',
    '  TamanhoFonte(9);',
    '',
    'var',
    '  corAM, corMin, corMax, corCupom : Integer;',
    '  estiloLiq : Integer;',
    '  devePlotar : Boolean;',
    '',
    'begin',
    '  corAM    := RGB(0, 255, 255);   // Ciano (Abertura Macro)',
    '  corMin   := RGB(0, 255, 0);     // Verde (Minima Macro)',
    '  corMax   := RGB(255, 0, 0);     // Vermelho (Maxima Macro)',
    '  corCupom := RGB(255, 153, 0);   // Laranja (Dolar Cupom Limpo)',
    '',
    '  if TracejarLiquidacao then',
    '    estiloLiq := 1   // Tracejada (psDash)',
    '  else',
    '    estiloLiq := 0;  // Continua (psSolid)',
    '',
    '  if ApenasDiaAtual then',
    '    devePlotar := (Date = CurrentDate)',
    '  else',
    '    devePlotar := true;',
    '',
    '  if devePlotar then',
    '  begin'
  );

  const colorVar: Record<LevelGroup, string> = {
    AM: 'corAM',
    MIN: 'corMin',
    MAX: 'corMax',
    CUPOM: 'corCupom',
  };

  levels.forEach((lv, i) => {
    const idx = i + 1;
    const cv = colorVar[lv.group];
    if (lv.isSecondContract) {
      lines.push(
        `    if (PlotarSegundoContrato) and (${lv.varName} > 0) then begin PlotN(${idx}, ${lv.varName}); SetPlotColor(${idx}, ${cv}); SetPlotWidth(${idx}, Espessura2Contrato); SetPlotStyle(${idx}, 2); end;`
      );
    } else {
      const st = lv.isSettlement ? 'estiloLiq' : '0';
      lines.push(
        `    if ${lv.varName} > 0 then begin PlotN(${idx}, ${lv.varName}); SetPlotColor(${idx}, ${cv}); SetPlotWidth(${idx}, EspessuraLinha); SetPlotStyle(${idx}, ${st}); end;`
      );
    }
  });

  lines.push('  end;', '', '  if LastBarOnChart and MostrarNomes then', '  begin');

  // Agrupa niveis com o mesmo preco para exibir os nomes lado a lado ("1 AM / 2 AM") sem sobrepor
  // Prioriza niveis do 1o Contrato para manter a espessura destacada quando coincidir com o 2o
  const orderedForLabels = [...levels].sort(
    (a, b) => Number(a.isSecondContract) - Number(b.isSecondContract)
  );
  const groupedLabels = new Map<string, { first: ComputedLevel; labels: string[] }>();
  for (const lv of orderedForLabels) {
    if (lv.isSecondContract && !opts.showSecondContract) continue;
    if (!lv.wdoPrice || lv.wdoPrice <= 0) continue;
    const key = lv.wdoPrice.toFixed(2);
    const existing = groupedLabels.get(key);
    if (existing) {
      existing.labels.push(lv.ntslLabel);
    } else {
      groupedLabels.set(key, { first: lv, labels: [lv.ntslLabel] });
    }
  }

  for (const { first, labels } of groupedLabels.values()) {
    const cv = colorVar[first.group];
    const combinedLabel = labels.join(' / ');
    if (first.isSecondContract) {
      lines.push(
        `    if (PlotarSegundoContrato) and (${first.varName} > 0) then HorizontalLineCustom(${first.varName}, ${cv}, Espessura2Contrato, 2, "${combinedLabel}", TamanhoFonte, tpTopRight, 0, 0);`
      );
    } else {
      const st = first.isSettlement ? 'estiloLiq' : '0';
      lines.push(
        `    if ${first.varName} > 0 then HorizontalLineCustom(${first.varName}, ${cv}, EspessuraLinha, ${st}, "${combinedLabel}", TamanhoFonte, tpTopRight, 0, 0);`
      );
    }
  }

  lines.push('  end;', 'end;');
  return lines.join('\n') + '\n';
}

export function CmeDolarTab() {
  const [contracts, setContracts] = useState<CmeContractData[]>([]);
  const [idx1, setIdx1] = useState<number>(0);
  const [idx2, setIdx2] = useState<number>(1);
  const [fetchedAt, setFetchedAt] = useState<string>('');
  const [settleDate, setSettleDate] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const [roundTick, setRoundTick] = useState<boolean>(true);
  const [dashSettlement, setDashSettlement] = useState<boolean>(true);
  const [onlyCurrentDay, setOnlyCurrentDay] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [showSecondContract, setShowSecondContract] = useState<boolean>(true);
  const [showCodeBox, setShowCodeBox] = useState<boolean>(false);
  const [showHelp, setShowHelp] = useState<boolean>(false);

  const [copiedNtsl, setCopiedNtsl] = useState<boolean>(false);
  const [copiedSheet, setCopiedSheet] = useState<boolean>(false);

  const [rawInputs, setRawInputs] = useState<RawInputsState>({
    q1_last: '',
    s1_last: '',
    q2_last: '',
    s2_last: '',
    q1_high: '',
    s1_high: '',
    q2_high: '',
    s2_high: '',
    q1_low: '',
    s1_low: '',
    q2_low: '',
    s2_low: '',
    cupom_limpo: '',
  });

  const applyContractPair = useCallback(
    (list: CmeContractData[], firstIdx: number, secondIdx: number) => {
      const c1 = list[firstIdx];
      const c2 = list[secondIdx];
      if (!c1 || !c2) return;
      setRawInputs((prev) => ({
        ...prev,
        q1_last: c1.quotes.last,
        q1_high: c1.quotes.high,
        q1_low: c1.quotes.low,
        s1_last: c1.settlements.last,
        s1_high: c1.settlements.high,
        s1_low: c1.settlements.low,
        q2_last: c2.quotes.last,
        q2_high: c2.quotes.high,
        q2_low: c2.quotes.low,
        s2_last: c2.settlements.last,
        s2_high: c2.settlements.high,
        s2_low: c2.settlements.low,
      }));
    },
    []
  );

  const [autoSyncOnFetch, setAutoSyncOnFetch] = useState<boolean>(true);
  const pendingAutoSyncRef = useRef<boolean>(false);

  const fetchCme = useCallback(async (triggerProfitSync = false) => {
    try {
      setLoading(true);
      setErrorMsg('');
      if (triggerProfitSync) {
        pendingAutoSyncRef.current = true;
      }
      const res = await fetch('/api/cme-dolar', { cache: 'no-store' });
      const data: CmeDolarPayload = await res.json();
      if (!res.ok || !data.ok || !Array.isArray(data.contracts) || data.contracts.length < 2) {
        throw new Error(data?.error || 'Falha ao obter dados da CME');
      }
      setContracts(data.contracts);
      setFetchedAt(data.fetchedAt);
      setSettleDate(data.settleTradeDate);
      setIdx1(0);
      setIdx2(1);
      applyContractPair(data.contracts, 0, 1);
    } catch (err) {
      pendingAutoSyncRef.current = false;
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao consultar CME Group');
    } finally {
      setLoading(false);
    }
  }, [applyContractPair]);

  useEffect(() => {
    fetchCme(false);
  }, [fetchCme]);

  const c1Label = contracts[idx1]?.labelPt ?? '1º Contr';
  const c2Label = contracts[idx2]?.labelPt ?? '2º Contr';

  const levels = useMemo(
    () => computeAllLevels(rawInputs, roundTick),
    [rawInputs, roundTick]
  );

  const groupedRightLevels = useMemo(() => {
    const valid = levels.filter(
      (l): l is ComputedLevel & { wdoPrice: number } =>
        Boolean(l.wdoPrice && l.wdoPrice > 0) && (showSecondContract || !l.isSecondContract)
    );
    const sortDesc = (arr: Array<ComputedLevel & { wdoPrice: number }>) =>
      [...arr].sort((a, b) => b.wdoPrice - a.wdoPrice);

    return {
      total: valid.length,
      maximas: sortDesc(valid.filter((l) => l.group === 'MAX')),
      aberturas: sortDesc(valid.filter((l) => l.group === 'AM' || l.group === 'CUPOM')),
      minimas: sortDesc(valid.filter((l) => l.group === 'MIN')),
    };
  }, [levels, showSecondContract]);

  const ntslCode = useMemo(
    () =>
      buildNtslIndicatorCode(levels, c1Label, c2Label, settleDate, {
        onlyCurrentDay,
        dashSettlement,
        showLabels,
        showSecondContract,
      }),
    [levels, c1Label, c2Label, settleDate, onlyCurrentDay, dashSettlement, showLabels, showSecondContract]
  );

  const handleCopyNtsl = async () => {
    try {
      await navigator.clipboard.writeText(ntslCode);
      setCopiedNtsl(true);
      setTimeout(() => setCopiedNtsl(false), 3000);
    } catch {
      // fallback
    }
  };

  const [copiedAuto, setCopiedAuto] = useState<boolean>(false);
  const [sendingProfit, setSendingProfit] = useState<boolean>(false);
  const [profitStatus, setProfitStatus] = useState<{ ok: boolean; msg: string } | null>(null);

  const handleCopyAutoIndicator = async () => {
    try {
      const res = await fetch('/Macro_Dolar_CMEproft_Auto.ntsl', { cache: 'no-store' });
      let code = await res.text();
      const t1 = contracts[idx1]?.code || '6LF7';
      const t2 = contracts[idx2]?.code || '6LG7';
      code = code.replace('Asset("6LF7"', `Asset("${t1}"`).replace('Asset("6LG7"', `Asset("${t2}"`);
      await navigator.clipboard.writeText(code);
      setCopiedAuto(true);
      setTimeout(() => setCopiedAuto(false), 3000);
    } catch {
      // ignore
    }
  };

  const handleSendToProfitAuto = useCallback(async () => {
    setSendingProfit(true);
    setProfitStatus(null);
    try {
      await navigator.clipboard.writeText(ntslCode).catch(() => {});
      const res = await fetch('/api/cme-dolar/send-profit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: ntslCode }),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (data.ok) {
        setProfitStatus({ ok: true, msg: data.message || 'Atualizado e salvo no Profit!' });
      } else {
        setProfitStatus({ ok: false, msg: data.error || 'Não foi possível enviar ao Profit.' });
      }
    } catch {
      setProfitStatus({ ok: false, msg: 'Erro ao conectar com o envio automático do Profit.' });
    } finally {
      setSendingProfit(false);
      setTimeout(() => setProfitStatus(null), 10000);
    }
  }, [ntslCode]);

  useEffect(() => {
    if (pendingAutoSyncRef.current && autoSyncOnFetch && !loading) {
      pendingAutoSyncRef.current = false;
      void handleSendToProfitAuto();
    }
  }, [ntslCode, autoSyncOnFetch, loading, handleSendToProfitAuto]);

  const handleDownloadNtsl = () => {
    const blob = new Blob([ntslCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Macro_Dolar_CME_WDO.ntsl';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyForSheet = async () => {
    const fmt = (k: keyof RawInputsState, dec: number) => {
      const n = parseCmeNumber(rawInputs[k]);
      return n ? n.toFixed(dec).replace('.', ',') : '';
    };
    const m1 = (contracts[idx1]?.monthPt ?? 'C1').trim();
    const m2 = (contracts[idx2]?.monthPt ?? 'C2').trim();
    const rows = [
      `${m1}\t${fmt('q1_last', 5)}\t${fmt('s1_last', 6)}`,
      `${m2}\t${fmt('q2_last', 5)}\t${fmt('s2_last', 6)}`,
      `\tALTO\tALTO`,
      `${m1}\t${fmt('q1_high', 5)}\t${fmt('s1_high', 6)}`,
      `${m2}\t${fmt('q2_high', 5)}\t${fmt('s2_high', 6)}`,
      `\tBAIXO\tBAIXO`,
      `${m1}\t${fmt('q1_low', 5)}\t${fmt('s1_low', 6)}`,
      `${m2}\t${fmt('q2_low', 5)}\t${fmt('s2_low', 6)}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(rows);
      setCopiedSheet(true);
      setTimeout(() => setCopiedSheet(false), 3000);
    } catch {
      // ignore
    }
  };

  const updateInput = (key: keyof RawInputsState, val: string) => {
    setRawInputs((prev) => ({ ...prev, [key]: val }));
  };

  const byVar = useMemo(() => {
    const map: Record<string, ComputedLevel> = {};
    for (const lv of levels) map[lv.varName] = lv;
    return map;
  }, [levels]);

  const rowPairs: Array<{
    section?: string;
    amVar: string;
    qKey: keyof RawInputsState;
    amlVar: string;
    sKey: keyof RawInputsState;
    isC2: boolean;
    bgHex: string;
    fgHex: string;
  }> = [
    {
      section: 'ABERTURA MACRO · Campo CME: LAST (Durar / Última) — Cor Ciano',
      amVar: 'p1_AM',
      qKey: 'q1_last',
      amlVar: 'p1_AML',
      sKey: 's1_last',
      isC2: false,
      bgHex: '#00FFFF',
      fgHex: '#020617',
    },
    {
      amVar: 'p2_AM',
      qKey: 'q2_last',
      amlVar: 'p2_AML',
      sKey: 's2_last',
      isC2: true,
      bgHex: '#00FFFF',
      fgHex: '#020617',
    },
    {
      section: 'MÍNIMA MACRO · Campo CME: HIGH (Alto) — Cor Verde',
      amVar: 'p1_MM_Min',
      qKey: 'q1_high',
      amlVar: 'p1_MML_Min',
      sKey: 's1_high',
      isC2: false,
      bgHex: '#00FF00',
      fgHex: '#020617',
    },
    {
      amVar: 'p2_MM_Min',
      qKey: 'q2_high',
      amlVar: 'p2_MML_Min',
      sKey: 's2_high',
      isC2: true,
      bgHex: '#00FF00',
      fgHex: '#020617',
    },
    {
      section: 'MÁXIMA MACRO · Campo CME: LOW (Baixo) — Cor Vermelha',
      amVar: 'p1_MM_Max',
      qKey: 'q1_low',
      amlVar: 'p1_MML_Max',
      sKey: 's1_low',
      isC2: false,
      bgHex: '#FF0000',
      fgHex: '#FFFFFF',
    },
    {
      amVar: 'p2_MM_Max',
      qKey: 'q2_low',
      amlVar: 'p2_MML_Max',
      sKey: 's2_low',
      isC2: true,
      bgHex: '#FF0000',
      fgHex: '#FFFFFF',
    },
  ];

  return (
    <div
      data-no-drag="true"
      data-scrollable="true"
      className="flex max-h-[calc(100vh-12rem)] flex-col gap-3 overflow-y-auto p-3.5 select-text"
    >
      {/* BARRA SUPERIOR DE COLETA CME + BOTÕES DE EXPORTAÇÃO P/ PROFIT */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/25 bg-slate-950/80 p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchCme(autoSyncOnFetch)}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/20 px-3 py-1.5 text-xs font-bold text-cyan-100 transition hover:bg-cyan-500/30 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            {loading ? 'Buscando CME...' : 'Buscar CME Agora (6L)'}
          </button>

          {contracts.length >= 2 && (
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-white/60 font-semibold">1º:</span>
              <select
                value={idx1}
                onChange={(e) => {
                  const n1 = Number(e.target.value);
                  setIdx1(n1);
                  applyContractPair(contracts, n1, idx2);
                }}
                className="rounded-md border border-white/15 bg-slate-900 px-2 py-1 font-mono text-xs font-bold text-cyan-200 outline-none"
              >
                {contracts.map((c, i) => (
                  <option key={c.key} value={i}>
                    {c.labelPt}
                  </option>
                ))}
              </select>

              <span className="text-white/60 font-semibold ml-1">2º:</span>
              <select
                value={idx2}
                onChange={(e) => {
                  const n2 = Number(e.target.value);
                  setIdx2(n2);
                  applyContractPair(contracts, idx1, n2);
                }}
                className="rounded-md border border-white/15 bg-slate-900 px-2 py-1 font-mono text-xs font-bold text-cyan-200 outline-none"
              >
                {contracts.map((c, i) => (
                  <option key={c.key} value={i}>
                    {c.labelPt}
                  </option>
                ))}
              </select>
            </div>
          )}

          <span className="font-mono text-[11px] text-white/55">
            {fetchedAt
              ? `CME ${fetchedAt} · Settle ${settleDate}`
              : 'Conectando ao CME Group...'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleSendToProfitAuto}
            disabled={sendingProfit}
            title="Atualiza o Macro_Dolar_CMEweb_Auto direto no Editor de Estratégias do Profit (Ctrl+A, Ctrl+V, Ctrl+S)"
            className={cn(
              'flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-extrabold tracking-wide transition cursor-pointer shadow-sm',
              sendingProfit
                ? 'border-emerald-300/40 bg-emerald-500/20 text-emerald-200 opacity-70'
                : 'border-emerald-400/70 bg-emerald-500/25 text-emerald-100 hover:bg-emerald-500/40'
            )}
          >
            <Zap className={cn('size-4 text-amber-300', sendingProfit && 'animate-pulse')} />
            {sendingProfit ? 'ENVIANDO P/ PROFIT...' : 'ATUALIZAR PROFIT (CMEweb_Auto)'}
          </button>

          <button
            type="button"
            onClick={handleCopyNtsl}
            title="Copiar código manualmente para Ctrl+V no Profit"
            className={cn(
              'flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer',
              copiedNtsl
                ? 'border-emerald-300 bg-emerald-500/30 text-emerald-100'
                : 'border-white/15 bg-white/5 text-white/75 hover:bg-white/15'
            )}
          >
            {copiedNtsl ? <Check className="size-3.5 text-emerald-300" /> : <Copy className="size-3.5" />}
            {copiedNtsl ? 'Copiado!' : 'Copiar'}
          </button>

          <button
            type="button"
            onClick={handleCopyAutoIndicator}
            title="Copiar Macro_Dolar_CMEproft_Auto (lê 6L direto no Profit)"
            className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-white/75 transition hover:bg-white/15 cursor-pointer"
          >
            {copiedAuto ? <Check className="size-3.5 text-emerald-300" /> : <Copy className="size-3.5" />}
            {copiedAuto ? 'Copiado!' : 'CMEproft_Auto'}
          </button>

          <button
            type="button"
            onClick={handleCopyForSheet}
            title="Copiar bloco F5:H12 para a planilha"
            className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-white/75 transition hover:bg-white/15 cursor-pointer"
          >
            {copiedSheet ? <Check className="size-3.5 text-emerald-300" /> : <Table className="size-3.5" />}
            {copiedSheet ? 'Copiado!' : 'Planilha'}
          </button>

          <button
            type="button"
            onClick={handleDownloadNtsl}
            title="Baixar arquivo .ntsl"
            className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-xs font-medium text-white/75 transition hover:bg-white/15 cursor-pointer"
          >
            <Download className="size-3.5" />
            .NTSL
          </button>
        </div>
      </div>

      {profitStatus && (
        <div
          className={cn(
            'rounded-lg border px-3 py-2 text-xs',
            profitStatus.ok
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
              : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
          )}
        >
          {profitStatus.msg}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-200">
          Aviso CME: {errorMsg} (você ainda pode digitar ou editar qualquer valor manualmente abaixo).
        </div>
      )}

      {/* OPÇÕES RÁPIDAS */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-white/80">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={roundTick}
              onChange={(e) => setRoundTick(e.target.checked)}
              className="accent-cyan-400"
            />
            <span>Arredondar Tick WDO (0,50 pt)</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={dashSettlement}
              onChange={(e) => setDashSettlement(e.target.checked)}
              className="accent-cyan-400"
            />
            <span>Tracejar Liquidação (AML/MML)</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyCurrentDay}
              onChange={(e) => setOnlyCurrentDay(e.target.checked)}
              className="accent-cyan-400"
            />
            <span>Plotar só Dia Atual</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showLabels}
              onChange={(e) => setShowLabels(e.target.checked)}
              className="accent-cyan-400"
            />
            <span>Nomes no Gráfico</span>
          </label>
          <label
            className="flex items-center gap-1.5 cursor-pointer"
            title="Deixa o 1º contrato bem destacado e o 2º contrato fino/pontilhado (ou oculta)"
          >
            <input
              type="checkbox"
              checked={showSecondContract}
              onChange={(e) => setShowSecondContract(e.target.checked)}
              className="accent-cyan-400"
            />
            <span>Plotar 2º Contrato (discreto)</span>
          </label>
          <label
            className="flex items-center gap-1.5 cursor-pointer"
            title="Ao clicar em Buscar CME Agora, envia automaticamente para o Editor do Profit"
          >
            <input
              type="checkbox"
              checked={autoSyncOnFetch}
              onChange={(e) => setAutoSyncOnFetch(e.target.checked)}
              className="accent-emerald-400"
            />
            <span>Auto-enviar ao Profit</span>
          </label>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCodeBox((v) => !v)}
            className="flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-white/10 cursor-pointer"
          >
            <Code2 className="size-3" />
            {showCodeBox ? 'Ocultar Código NTSL' : 'Ver Código NTSL'}
          </button>
          <button
            type="button"
            onClick={() => setShowHelp((v) => !v)}
            className="flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2 py-1 text-[11px] font-semibold text-white/75 hover:bg-white/10 cursor-pointer"
          >
            <HelpCircle className="size-3" />
            Como plotar no Profit?
          </button>
        </div>
      </div>

      {showHelp && (
        <div className="rounded-xl border border-cyan-400/30 bg-cyan-950/35 p-3 text-xs leading-relaxed text-cyan-100">
          <p className="font-bold text-cyan-300 mb-1">Passo a passo para plotar no gráfico do Profit em 5 segundos:</p>
          <ol className="list-decimal pl-4 space-y-0.5 text-white/85">
            <li>
              <strong>Na 1ª vez:</strong> No Profit, abra <strong>Estratégias &gt; Editor de Estratégias</strong>, clique em{' '}
              <strong>COPIAR INDICADOR P/ PROFIT</strong> aqui no Jarvis, dê <strong>Ctrl+V</strong> lá e salve como{' '}
              <code className="text-cyan-300">Macro_Dolar_CME</code>. Depois clique com o botão direito no gráfico do WDO &gt;{' '}
              <strong>Inserir Indicador</strong> &gt; <code className="text-cyan-300">Macro_Dolar_CME</code> (inserir sobre o gráfico de preços).
            </li>
            <li>
              <strong>Todos os dias (08h50):</strong> Abra esta aba B3 no Jarvis, clique em <strong>COPIAR INDICADOR P/ PROFIT</strong> e, no Editor de Estratégias do Profit, aperte <strong>Ctrl+A</strong>, <strong>Ctrl+V</strong> e <strong>Salvar/Executar (F7)</strong>! As 12 linhas já atualizam na hora!
            </li>
          </ol>
        </div>
      )}

      {/* LAYOUT PRINCIPAL: ESQUERDA TABELA DOS 12 PREÇOS | DIREITA MAPA GRÁFICO DE NÍVEIS */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        {/* TABELA DOS 12 PREÇOS (IGUAL À PLANILHA) */}
        <div className="lg:col-span-8 rounded-xl border border-white/15 bg-black/55 p-2.5">
          <div className="grid grid-cols-12 gap-1.5 border-b border-white/10 pb-1.5 text-[11px] font-bold text-white/65 uppercase">
            <div className="col-span-2">Nível</div>
            <div className="col-span-1 text-center">Venc.</div>
            <div className="col-span-2 text-center">Quotes CME</div>
            <div className="col-span-2 text-center">WDO (Pts)</div>
            <div className="col-span-2">Nível Liq.</div>
            <div className="col-span-1 text-center">Settle</div>
            <div className="col-span-2 text-center">WDO Liq.</div>
          </div>

          <div className="mt-1 space-y-1">
            {rowPairs.map((rp) => {
              const am = byVar[rp.amVar];
              const aml = byVar[rp.amlVar];
              const cName = rp.isC2 ? c2Label : c1Label;
              return (
                <React.Fragment key={rp.amVar}>
                  {rp.section && (
                    <div className="pt-2 pb-0.5 text-[10px] font-bold tracking-wider text-white/55 uppercase">
                      {rp.section}
                    </div>
                  )}
                  <div className="grid grid-cols-12 items-center gap-1.5 text-xs">
                    <div
                      className="col-span-2 rounded px-2 py-1 font-mono text-[11px] font-extrabold truncate"
                      style={{ backgroundColor: rp.bgHex, color: rp.fgHex }}
                    >
                      {am?.label}
                    </div>
                    <div className="col-span-1 text-center font-mono text-[11px] font-bold text-white/75">
                      {cName}
                    </div>
                    <div className="col-span-2">
                      <input
                        type="text"
                        value={rawInputs[rp.qKey]}
                        onChange={(e) => updateInput(rp.qKey, e.target.value)}
                        className="w-full rounded border border-white/15 bg-slate-900/90 px-1.5 py-1 text-center font-mono text-xs text-white focus:border-white/50 outline-none"
                      />
                    </div>
                    <div
                      className="col-span-2 rounded px-1.5 py-1 text-center font-mono text-xs font-extrabold"
                      style={{ backgroundColor: rp.bgHex, color: rp.fgHex }}
                    >
                      {formatBrPrice(am?.wdoPrice ?? null, 2)}
                    </div>

                    <div
                      className="col-span-2 rounded px-2 py-1 font-mono text-[11px] font-extrabold truncate"
                      style={{ backgroundColor: rp.bgHex, color: rp.fgHex }}
                    >
                      {aml?.label}
                    </div>
                    <div className="col-span-1">
                      <input
                        type="text"
                        value={rawInputs[rp.sKey]}
                        onChange={(e) => updateInput(rp.sKey, e.target.value)}
                        className="w-full rounded border border-white/15 bg-slate-900/90 px-1 py-1 text-center font-mono text-[11px] text-white focus:border-white/50 outline-none"
                      />
                    </div>
                    <div
                      className="col-span-2 rounded px-1.5 py-1 text-center font-mono text-xs font-extrabold"
                      style={{ backgroundColor: rp.bgHex, color: rp.fgHex }}
                    >
                      {formatBrPrice(aml?.wdoPrice ?? null, 2)}
                    </div>
                  </div>
                </React.Fragment>
              );
            })}

            {/* DÓLAR CUPOM LIMPO OPCIONAL */}
            <div className="pt-2 pb-0.5 text-[10px] font-bold tracking-wider text-white/55 uppercase">
              OPCIONAL · Dólar Cupom Limpo (Laranja)
            </div>
            <div className="grid grid-cols-12 items-center gap-1.5 text-xs">
              <div className="col-span-2 rounded bg-[#FF9900] px-2 py-1 font-mono text-[11px] font-extrabold text-slate-950 truncate">
                Cupom Limpo
              </div>
              <div className="col-span-1 text-center font-mono text-[10px] text-white/50">Manual</div>
              <div className="col-span-2">
                <input
                  type="text"
                  placeholder="Ex: 5640,00"
                  value={rawInputs.cupom_limpo}
                  onChange={(e) => updateInput('cupom_limpo', e.target.value)}
                  className="w-full rounded border border-white/15 bg-slate-900/90 px-1.5 py-1 text-center font-mono text-xs text-white placeholder:text-white/25 focus:border-amber-400 outline-none"
                />
              </div>
              <div className="col-span-2 rounded bg-[#FF9900]/90 px-1.5 py-1 text-center font-mono text-xs font-extrabold text-slate-950">
                {byVar.pCupomLimpo?.wdoPrice ? formatBrPrice(byVar.pCupomLimpo.wdoPrice, 2) : 'Desativado'}
              </div>
              <div className="col-span-5 text-[11px] text-white/45 pl-1">
                Se preenchido, plota a 13ª linha em Laranja no Profit.
              </div>
            </div>
          </div>
        </div>

        {/* RÉGUA GRÁFICA VISUAL AGRUPADA: MÁXIMAS ACIMA · CIANOS NO MEIO · MÍNIMAS ABAIXO */}
        <div className="lg:col-span-4 flex flex-col rounded-xl border border-white/15 bg-slate-950/85 p-2.5">
          <div className="mb-2 flex items-center justify-between border-b border-white/10 pb-1.5">
            <span className="text-[11px] font-bold tracking-wider text-white/90 uppercase">
              Mapa Gráfico WDO (Máx · AM · Mín)
            </span>
            <span className="font-mono text-[10px] text-white/50">
              {groupedRightLevels.total} linhas
            </span>
          </div>

          <div className="flex flex-1 flex-col justify-between gap-2">
            {/* BLOCO SUPERIOR: MÁXIMAS (VERMELHO) */}
            <div className="space-y-1">
              <div className="px-1 text-[10px] font-extrabold tracking-wider uppercase" style={{ color: '#FF4D4D' }}>
                ▲ Máximas Macro
              </div>
              {groupedRightLevels.maximas.map((lv) => (
                <div
                  key={lv.varName}
                  className={cn(
                    'flex items-center gap-2 rounded-md bg-white/[0.03] px-2 py-1 hover:bg-white/[0.07]',
                    lv.isSecondContract && 'opacity-55'
                  )}
                >
                  <span
                    className={cn(
                      'font-mono text-[11px] w-24 shrink-0 truncate',
                      lv.isSecondContract ? 'font-normal' : 'font-bold'
                    )}
                    style={{ color: lv.hex }}
                  >
                    {lv.label}
                  </span>
                  <div
                    className="flex-1 h-0"
                    style={{
                      borderTopWidth: lv.isSecondContract ? '1px' : '2px',
                      borderTopStyle: lv.isSecondContract
                        ? 'dotted'
                        : lv.isSettlement && dashSettlement
                          ? 'dashed'
                          : 'solid',
                      borderTopColor: lv.hex,
                    }}
                  />
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 font-mono text-xs shrink-0',
                      lv.isSecondContract ? 'font-semibold' : 'font-extrabold'
                    )}
                    style={{ backgroundColor: lv.hex, color: '#FFFFFF' }}
                  >
                    {formatBrPrice(lv.wdoPrice, 2)}
                  </span>
                </div>
              ))}
            </div>

            {/* BLOCO DO MEIO: ABERTURAS MACRO (CIANO) */}
            <div className="space-y-1 border-y border-white/10 py-1.5">
              <div className="px-1 text-[10px] font-extrabold tracking-wider uppercase" style={{ color: '#00FFFF' }}>
                ● Aberturas Macro (AM / AML)
              </div>
              {groupedRightLevels.aberturas.map((lv) => (
                <div
                  key={lv.varName}
                  className={cn(
                    'flex items-center gap-2 rounded-md bg-white/[0.04] px-2 py-1 hover:bg-white/[0.08]',
                    lv.isSecondContract && 'opacity-55'
                  )}
                >
                  <span
                    className={cn(
                      'font-mono text-[11px] w-24 shrink-0 truncate',
                      lv.isSecondContract ? 'font-normal' : 'font-bold'
                    )}
                    style={{ color: lv.hex }}
                  >
                    {lv.label}
                  </span>
                  <div
                    className="flex-1 h-0"
                    style={{
                      borderTopWidth: lv.isSecondContract ? '1px' : '2px',
                      borderTopStyle: lv.isSecondContract
                        ? 'dotted'
                        : lv.isSettlement && dashSettlement
                          ? 'dashed'
                          : 'solid',
                      borderTopColor: lv.hex,
                    }}
                  />
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 font-mono text-xs shrink-0',
                      lv.isSecondContract ? 'font-semibold' : 'font-extrabold'
                    )}
                    style={{ backgroundColor: lv.hex, color: '#020617' }}
                  >
                    {formatBrPrice(lv.wdoPrice, 2)}
                  </span>
                </div>
              ))}
            </div>

            {/* BLOCO INFERIOR: MÍNIMAS (VERDE) */}
            <div className="space-y-1">
              <div className="px-1 text-[10px] font-extrabold tracking-wider uppercase" style={{ color: '#00FF00' }}>
                ▼ Mínimas Macro
              </div>
              {groupedRightLevels.minimas.map((lv) => (
                <div
                  key={lv.varName}
                  className={cn(
                    'flex items-center gap-2 rounded-md bg-white/[0.03] px-2 py-1 hover:bg-white/[0.07]',
                    lv.isSecondContract && 'opacity-55'
                  )}
                >
                  <span
                    className={cn(
                      'font-mono text-[11px] w-24 shrink-0 truncate',
                      lv.isSecondContract ? 'font-normal' : 'font-bold'
                    )}
                    style={{ color: lv.hex }}
                  >
                    {lv.label}
                  </span>
                  <div
                    className="flex-1 h-0"
                    style={{
                      borderTopWidth: lv.isSecondContract ? '1px' : '2px',
                      borderTopStyle: lv.isSecondContract
                        ? 'dotted'
                        : lv.isSettlement && dashSettlement
                          ? 'dashed'
                          : 'solid',
                      borderTopColor: lv.hex,
                    }}
                  />
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 font-mono text-xs shrink-0',
                      lv.isSecondContract ? 'font-semibold' : 'font-extrabold'
                    )}
                    style={{ backgroundColor: lv.hex, color: '#020617' }}
                  >
                    {formatBrPrice(lv.wdoPrice, 2)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* PREVIEW DO CÓDIGO NTSL (OPCIONAL) */}
      {showCodeBox && (
        <div className="rounded-xl border border-white/15 bg-slate-950 p-2.5">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="font-mono text-[11px] font-bold text-cyan-300">
              Código-fonte NTSL (Profit / ProfitChart)
            </span>
            <button
              type="button"
              onClick={handleCopyNtsl}
              className="rounded border border-emerald-400/40 bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/35 cursor-pointer"
            >
              {copiedNtsl ? 'Copiado!' : 'Copiar Código'}
            </button>
          </div>
          <pre className="max-h-48 overflow-auto rounded bg-black/80 p-2 font-mono text-[11px] text-cyan-100/90">
            {ntslCode}
          </pre>
        </div>
      )}
    </div>
  );
}
