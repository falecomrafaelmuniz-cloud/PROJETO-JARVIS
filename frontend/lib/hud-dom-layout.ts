import { HUD_PANEL_STORAGE_KEYS, type HudPanelId, type PanelTransform } from './hud-layout-manager';

/**
 * Layout de painéis baseado nas MEDIDAS REAIS de cada janela no navegador.
 * Cada painel tem o atributo data-hud-panel="<id>" na raiz. Medimos a largura/altura
 * reais (offsetWidth/offsetHeight, sem o transform) e a posição nativa (offsetLeft/Top),
 * e então calculamos translate + scale para que nenhuma caixa encoste na outra.
 */

interface MeasuredPanel {
  id: HudPanelId;
  w: number;
  h: number;
  nativeCx: number;
  nativeCy: number;
}

const MARGIN = 12;
const GAP = 12;
const MIN_SCALE = 0.2;
// Faixa superior e inferior reservadas para controles (barra de microfone etc.)
const CENTER_TOP_RESERVED = 48;
const CENTER_BOTTOM_RESERVED = 96;

function getOpenSidebarRight(): number {
  if (typeof document === 'undefined') return 0;
  const sidebar = document.querySelector<HTMLElement>('[data-jarvis-sidebar="open"]');
  if (!sidebar) return 0;
  const rect = sidebar.getBoundingClientRect();
  return rect.width > 0 ? Math.max(0, rect.right) : 0;
}

function measurePanel(id: HudPanelId): MeasuredPanel | null {
  if (typeof document === 'undefined') return null;
  const el = document.querySelector<HTMLElement>(`[data-hud-panel="${id}"]`);
  if (!el) return null;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  if (!w || !h) return null;

  // Calcula o centro nativo exato (sem o translate3d de useDraggableFloating),
  // funcionando mesmo quando há classes como -translate-x-1/2 ou transições ativas.
  const rect = el.getBoundingClientRect();
  const computedTransform = window.getComputedStyle(el).transform;
  let tx = 0;
  let ty = 0;
  if (computedTransform && computedTransform !== 'none') {
    const matrix = new DOMMatrix(computedTransform);
    tx = matrix.e;
    ty = matrix.f;
  }
  const nativeCx = rect.left + rect.width / 2 - tx;
  const nativeCy = rect.top + rect.height / 2 - ty;
  return { id, w, h, nativeCx, nativeCy };
}

function toTransform(p: MeasuredPanel, left: number, top: number, scale: number): PanelTransform {
  const targetCx = left + (p.w * scale) / 2;
  const targetCy = top + (p.h * scale) / 2;
  return {
    x: Math.round(targetCx - p.nativeCx),
    y: Math.round(targetCy - p.nativeCy),
    scale: Math.round(scale * 1000) / 1000,
  };
}

interface PackedRow {
  panels: MeasuredPanel[];
  width: number;
  height: number;
}

function packPanelsIntoRows(
  panels: MeasuredPanel[],
  scale: number,
  availW: number,
  availH: number
): PackedRow[] | null {
  for (const p of panels) {
    if (p.w * scale > availW || p.h * scale > availH) {
      return null;
    }
  }

  const rows: PackedRow[] = [];
  let current: PackedRow = { panels: [], width: 0, height: 0 };

  for (const p of panels) {
    const pw = p.w * scale;
    const ph = p.h * scale;
    const nextW = current.panels.length === 0 ? pw : current.width + GAP + pw;

    if (current.panels.length > 0 && nextW > availW) {
      rows.push(current);
      current = { panels: [p], width: pw, height: ph };
    } else {
      current.panels.push(p);
      current.width = nextW;
      current.height = Math.max(current.height, ph);
    }
  }

  if (current.panels.length > 0) {
    rows.push(current);
  }

  const totalH = rows.reduce((acc, r) => acc + r.height, 0) + Math.max(0, rows.length - 1) * GAP;
  return totalH <= availH ? rows : null;
}

/** Organiza todos os painéis abertos em grade responsiva, garantindo zero sobreposição. */
export function organizeHudPanelsDom(openPanels: HudPanelId[]): Record<string, PanelTransform> | null {
  if (typeof window === 'undefined') return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const measured = openPanels
    .map(measurePanel)
    .filter((p): p is MeasuredPanel => p !== null);

  if (measured.length === 0) return null;

  const leftStart = Math.max(MARGIN, getOpenSidebarRight() + MARGIN);
  const availW = Math.max(240, vw - leftStart - MARGIN);
  const availH = Math.max(240, vh - CENTER_TOP_RESERVED - CENTER_BOTTOM_RESERVED);

  // Ordena por altura decrescente para formar linhas mais compactas e equilibradas
  const sorted = [...measured].sort((a, b) => b.h - a.h || b.w - a.w);

  // Busca binária pela maior escala em [MIN_SCALE, 1.0] que acomoda todos sem sobreposição
  let bestScale = MIN_SCALE;
  let bestRows = packPanelsIntoRows(sorted, MIN_SCALE, availW, availH);

  let lo = MIN_SCALE;
  let hi = 1.0;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const attempt = packPanelsIntoRows(sorted, mid, availW, availH);
    if (attempt) {
      bestScale = mid;
      bestRows = attempt;
      lo = mid;
    } else {
      hi = mid;
    }
  }

  // Fallback extremo caso até MIN_SCALE não caiba (ex.: tela minúscula com muitos painéis)
  if (!bestRows) {
    let fallbackScale = MIN_SCALE;
    while (fallbackScale > 0.1 && !bestRows) {
      fallbackScale -= 0.02;
      bestRows = packPanelsIntoRows(sorted, fallbackScale, availW, availH);
    }
    if (bestRows) {
      bestScale = fallbackScale;
    } else {
      bestRows = [{ panels: sorted, width: availW, height: availH }];
    }
  }

  const totalContentH =
    bestRows.reduce((acc, r) => acc + r.height, 0) + Math.max(0, bestRows.length - 1) * GAP;
  let cursorY = CENTER_TOP_RESERVED + Math.max(0, (availH - totalContentH) / 2);

  const result: Record<string, PanelTransform> = {};
  for (const row of bestRows) {
    let cursorX = leftStart + Math.max(0, (availW - row.width) / 2);
    for (const p of row.panels) {
      const pw = p.w * bestScale;
      const ph = p.h * bestScale;
      const top = cursorY + (row.height - ph) / 2;
      result[HUD_PANEL_STORAGE_KEYS[p.id]] = toTransform(p, cursorX, top, bestScale);
      cursorX += pw + GAP;
    }
    cursorY += row.height + GAP;
  }

  return result;
}

/** Move um painel específico para uma região da tela (esquerda, direita, topo, baixo, centro...). */
export function positionSinglePanelDom(
  id: HudPanelId,
  position: string,
  size: string
): Record<string, PanelTransform> | null {
  if (typeof window === 'undefined') return null;
  const p = measurePanel(id);
  if (!p) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pos = position.toLowerCase();
  const sz = size.toLowerCase();

  let scale = 1;
  if (sz.includes('pequen') || sz.includes('compact') || sz.includes('mini')) scale = 0.7;
  else if (sz.includes('grand') || sz.includes('max') || sz.includes('ampli')) scale = 1.2;
  // Nunca deixa o painel maior que a tela
  scale = Math.max(
    MIN_SCALE,
    Math.min(scale, (vw - 2 * MARGIN) / p.w, (vh - 2 * MARGIN) / p.h)
  );

  const w = p.w * scale;
  const h = p.h * scale;
  const isLeft = pos.includes('esquerd') || pos.includes('left');
  const isRight = pos.includes('direit') || pos.includes('right');
  const isTop = pos.includes('cima') || pos.includes('topo') || pos.includes('top');
  const isBottom = pos.includes('baixo') || pos.includes('base') || pos.includes('bottom');

  const left = isLeft ? MARGIN : isRight ? vw - MARGIN - w : (vw - w) / 2;
  const centeredX = !isLeft && !isRight;
  const top = isTop
    ? centeredX
      ? CENTER_TOP_RESERVED
      : MARGIN
    : isBottom
      ? vh - (centeredX ? CENTER_BOTTOM_RESERVED : MARGIN) - h
      : (vh - h) / 2;

  return { [HUD_PANEL_STORAGE_KEYS[id]]: toTransform(p, left, Math.max(MARGIN, top), scale) };
}
