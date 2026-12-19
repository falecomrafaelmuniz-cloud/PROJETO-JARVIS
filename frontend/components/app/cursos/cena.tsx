'use client';

import React from 'react';

export type Personagem = {
  q: 'bia' | 'tom' | 'mae' | 'lucy';
  x: number;
  m?: 'surpreso' | 'triste';
  g?: 'acena';
  chapeu?: boolean;
};

export type Item = {
  t: string;
  x: number;
  y?: number;
  texto?: string;
  cor?: string;
  chapeu?: boolean;
};

export type CenaDados = { fundo: string; p?: Personagem[]; i?: Item[] };

const CHAO = 210;
const TRACO = '#2b2440';

const VISUAL = {
  bia: { pele: '#c98d63', cabelo: '#3a2318', roupa: '#ff7a59', calca: '#3d5a80', escala: 1 },
  tom: { pele: '#f2c49b', cabelo: '#d9822b', roupa: '#2a9d8f', calca: '#4a4e69', escala: 1.05 },
  mae: { pele: '#efbf99', cabelo: '#7b3f6b', roupa: '#8e7dbe', calca: '#5c5470', escala: 1.1 },
  lucy: { pele: '#f5cba7', cabelo: '#e9b44c', roupa: '#ef476f', calca: '#118ab2', escala: 0.78 },
};

function Chapeu({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`} stroke={TRACO} strokeWidth="2">
      <path d="M-15 0 Q-14 -18 0 -18 Q14 -18 15 0 Z" fill="#3a86ff" />
      <path d="M-22 0 H22" stroke="#1d5fc4" strokeWidth="6" strokeLinecap="round" />
    </g>
  );
}

function Pessoa({ dados, falando }: { dados: Personagem; falando: boolean }) {
  const { q, x, m, g, chapeu } = dados;
  const v = VISUAL[q];
  const cabeloLongo = q === 'bia' || q === 'mae';
  return (
    <g transform={`translate(${x} ${CHAO}) scale(${v.escala})`} strokeLinejoin="round">
      <ellipse cx="0" cy="2" rx="26" ry="5" fill="#000" opacity="0.15" />
      {/* cabelo de trás */}
      {cabeloLongo && <path d="M-25 -108 Q-32 -72 -18 -68 L18 -68 Q32 -72 25 -108 Z" fill={v.cabelo} />}
      {q === 'lucy' && (
        <g fill={v.cabelo} stroke={TRACO} strokeWidth="2">
          <circle cx="-25" cy="-98" r="9" />
          <circle cx="25" cy="-98" r="9" />
        </g>
      )}
      <g stroke={TRACO} strokeWidth="2">
        <path d="M-13 -34 L-13 -3 L-3 -3 L0 -28 L3 -3 L13 -3 L13 -34 Z" fill={v.calca} />
        <path d="M-17 -3 H-3 V2 H-17 Z M3 -3 H17 V2 H3 Z" fill={TRACO} />
        <path d="M-17 -34 Q-17 -70 0 -70 Q17 -70 17 -34 Z" fill={v.roupa} />
      </g>
      {/* braços */}
      <g stroke={v.pele} strokeWidth="7" strokeLinecap="round" fill="none">
        <path d="M-14 -60 Q-24 -48 -23 -36" />
        {g === 'acena' ? (
          <path d="M14 -60 Q30 -62 31 -82">
            <animate
              attributeName="d"
              dur="0.9s"
              repeatCount="indefinite"
              values="M14 -60 Q30 -62 31 -82;M14 -60 Q32 -60 40 -78;M14 -60 Q30 -62 31 -82"
            />
          </path>
        ) : (
          <path d="M14 -60 Q24 -48 23 -36" />
        )}
      </g>
      <circle cx="0" cy="-94" r="24" fill={v.pele} stroke={TRACO} strokeWidth="2" />
      {/* franja */}
      <path
        d="M-24 -96 Q-24 -122 2 -119 Q26 -118 24 -94 Q14 -100 10 -108 Q-4 -96 -24 -96 Z"
        fill={v.cabelo}
        stroke={TRACO}
        strokeWidth="2"
      />
      {/* rosto */}
      <g fill={TRACO}>
        <circle cx="-8" cy="-93" r={m === 'surpreso' ? 3.6 : 2.6} />
        <circle cx="8" cy="-93" r={m === 'surpreso' ? 3.6 : 2.6} />
      </g>
      <circle cx="-14" cy="-85" r="3.5" fill="#ff6b6b" opacity="0.35" />
      <circle cx="14" cy="-85" r="3.5" fill="#ff6b6b" opacity="0.35" />
      {falando ? (
        <ellipse cx="0" cy="-82" rx="6" ry="4" fill="#7a2233">
          <animate attributeName="ry" values="1.5;5.5;2;4;1.5" dur="0.55s" repeatCount="indefinite" />
        </ellipse>
      ) : m === 'surpreso' ? (
        <circle cx="0" cy="-81" r="4" fill="#7a2233" />
      ) : (
        <path
          d={m === 'triste' ? 'M-7 -79 Q0 -85 7 -79' : 'M-7 -83 Q0 -76 7 -83'}
          fill="none"
          stroke={TRACO}
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      )}
      {chapeu && <Chapeu x={0} y={-113} />}
    </g>
  );
}

function Objeto({ item, falando }: { item: Item; falando: boolean }) {
  const { t, x, y = CHAO, texto, cor, chapeu } = item;
  const s = { stroke: TRACO, strokeWidth: 2 };
  let desenho: React.ReactNode = null;

  switch (t) {
    case 'cachorro':
      desenho = (
        <g {...s}>
          <path d="M22 -26 Q40 -40 34 -48" fill="none" stroke="#b5773f" strokeWidth="7" strokeLinecap="round">
            <animate
              attributeName="d"
              dur="0.5s"
              repeatCount="indefinite"
              values="M22 -26 Q40 -40 34 -48;M22 -26 Q42 -30 44 -40;M22 -26 Q40 -40 34 -48"
            />
          </path>
          <path d="M-14 -12 V0 M-4 -12 V0 M10 -12 V0 M20 -12 V0" stroke="#b5773f" strokeWidth="7" strokeLinecap="round" />
          <ellipse cx="3" cy="-22" rx="24" ry="15" fill="#d99a5b" />
          <circle cx="-22" cy="-36" r="17" fill="#d99a5b" />
          <path d="M-36 -46 Q-46 -26 -32 -24 Z M-10 -48 Q2 -32 -10 -26 Z" fill="#8a5530" />
          <circle cx="-28" cy="-39" r="2.5" fill={TRACO} />
          <circle cx="-16" cy="-39" r="2.5" fill={TRACO} />
          <ellipse cx="-23" cy="-31" rx="4.5" ry="3.2" fill={TRACO} />
          <path d="M-27 -26 Q-23 -19 -19 -26" fill="#ff7b8a" />
          {chapeu && <Chapeu x={-22} y={-50} />}
        </g>
      );
      break;
    case 'gato':
      desenho = (
        <g {...s}>
          <path d="M14 -6 Q34 -8 28 -32" fill="none" stroke="#6c757d" strokeWidth="6" strokeLinecap="round" />
          <ellipse cx="0" cy="-16" rx="16" ry="18" fill="#adb5bd" />
          <path d="M-14 -40 L-14 -60 L-4 -50 Z M14 -40 L14 -60 L4 -50 Z" fill="#adb5bd" />
          <circle cx="0" cy="-40" r="15" fill="#adb5bd" />
          <circle cx="-6" cy="-42" r="2.4" fill={TRACO} />
          <circle cx="6" cy="-42" r="2.4" fill={TRACO} />
          <path d="M-3 -35 L3 -35 L0 -31 Z" fill="#ff7b8a" />
          <path d="M-8 -34 L-24 -37 M-8 -31 L-23 -28 M8 -34 L24 -37 M8 -31 L23 -28" strokeWidth="1" />
        </g>
      );
      break;
    case 'mala':
      desenho = (
        <g {...s}>
          <path d="M-9 -42 V-52 H9 V-42" fill="none" strokeWidth="4" />
          <rect x="-20" y="-43" width="40" height="40" rx="6" fill="#e76f51" />
          <path d="M-9 -43 V-3 M9 -43 V-3" stroke="#f4a261" strokeWidth="4" />
          <circle cx="-12" cy="0" r="3" fill={TRACO} />
          <circle cx="12" cy="0" r="3" fill={TRACO} />
        </g>
      );
      break;
    case 'placa':
      desenho = (
        <g {...s}>
          <rect x="-3" y="-120" width="6" height="120" fill="#8d99ae" />
          <rect x="-44" y="-146" width="88" height="30" rx="5" fill="#1d6f42" />
          <text y="-126" textAnchor="middle" fontSize="15" fontWeight="700" fill="#fff" stroke="none">
            {texto}
          </text>
        </g>
      );
      break;
    case 'bandeira':
      desenho = (
        <g {...s}>
          <path d="M0 0 V-120" strokeWidth="4" />
          <rect x="2" y="-120" width="54" height="36" fill="#2a9d4b" />
          <path d="M29 -115 L51 -102 L29 -89 L7 -102 Z" fill="#ffd60a" />
          <circle cx="29" cy="-102" r="7" fill="#1d4ed8" />
        </g>
      );
      break;
    case 'globo':
      desenho = (
        <g transform="translate(0 -168)" {...s}>
          <circle r="22" fill="#4cc9f0" />
          <path d="M-16 -8 Q-6 -20 4 -10 Q-2 -2 -12 2 Z M2 4 Q16 0 14 10 Q8 20 2 12 Z" fill="#52b788" />
        </g>
      );
      break;
    case 'casa':
      desenho = (
        <g {...s}>
          <rect x="-55" y="-90" width="110" height="90" fill="#ffd6a5" />
          <path d="M-68 -88 L0 -140 L68 -88 Z" fill="#c1121f" />
          <rect x="-14" y="-48" width="28" height="48" fill="#6f4518" />
          <rect x="-46" y="-70" width="24" height="24" fill="#bde0fe" />
          <rect x="22" y="-70" width="24" height="24" fill="#bde0fe" />
        </g>
      );
      break;
    case 'cama':
      desenho = (
        <g {...s}>
          <rect x="-64" y="-62" width="10" height="62" fill="#8a5a36" />
          <rect x="54" y="-34" width="8" height="34" fill="#8a5a36" />
          <rect x="-56" y="-32" width="112" height="20" fill="#f1f1f1" />
          <rect x="-22" y="-36" width="78" height="24" rx="4" fill="#4895ef" />
          <rect x="-52" y="-44" width="28" height="14" rx="6" fill="#fff" />
        </g>
      );
      break;
    case 'mesa':
      desenho = (
        <g {...s}>
          <rect x="-36" y="-48" width="72" height="8" fill="#a9714b" />
          <path d="M-28 -40 V0 M28 -40 V0" strokeWidth="6" stroke="#8a5a36" />
          <path d="M14 -48 V-70 L2 -78" fill="none" />
          <path d="M-8 -78 L8 -86 L10 -70 Z" fill="#ffd60a" />
          <rect x="-26" y="-55" width="24" height="7" fill="#ef476f" />
        </g>
      );
      break;
    case 'janela':
      desenho = (
        <g {...s}>
          <rect x="-34" y="-170" width="68" height="62" fill="#a2d2ff" strokeWidth="5" stroke="#fff" />
          <path d="M0 -170 V-108 M-34 -139 H34" stroke="#fff" strokeWidth="4" />
          <circle cx="17" cy="-155" r="8" fill="#ffd60a" stroke="none" />
        </g>
      );
      break;
    case 'sanduiche':
      desenho = (
        <g transform="translate(0 -52)" {...s}>
          <path d="M-24 0 L24 0 L0 -26 Z" fill="#f2cc8f" />
          <path d="M-26 4 Q-12 10 0 4 T26 4" fill="none" stroke="#52b788" strokeWidth="6" />
          <rect x="-24" y="7" width="48" height="7" rx="3" fill="#f2cc8f" />
        </g>
      );
      break;
    case 'sopa':
      desenho = (
        <g transform="translate(0 -52)" {...s}>
          <path d="M-24 -4 H24 Q22 18 0 18 Q-22 18 -24 -4 Z" fill="#fff" />
          <ellipse cy="-4" rx="24" ry="6" fill="#f77f00" />
          <path d="M-8 -14 q-6 -8 0 -16 M8 -14 q-6 -8 0 -16" fill="none" stroke="#adb5bd" />
        </g>
      );
      break;
    case 'suco':
      desenho = (
        <g transform="translate(0 -52)" {...s}>
          <path d="M-12 -22 H12 L9 18 H-9 Z" fill="#fff" />
          <path d="M-10 -12 H10 L8 16 H-8 Z" fill="#ff9f1c" stroke="none" />
          <path d="M2 -10 L12 -38" stroke="#ef476f" strokeWidth="4" />
        </g>
      );
      break;
    case 'relogio':
      desenho = (
        <g transform="translate(0 -160)" {...s}>
          <circle r="30" fill="#fff" strokeWidth="5" />
          {texto === '?' ? (
            <text y="11" textAnchor="middle" fontSize="32" fontWeight="800" fill={TRACO} stroke="none">
              ?
            </text>
          ) : (
            <g strokeLinecap="round">
              <path d="M0 0 V-22" strokeWidth="3" />
              <path d="M0 0 V-15" strokeWidth="5" transform={`rotate(${Number(texto) * 30})`} />
              <text y="50" textAnchor="middle" fontSize="15" fontWeight="800" fill={TRACO} stroke="none">
                {texto}:00
              </text>
            </g>
          )}
        </g>
      );
      break;
    case 'mochila':
      desenho = (
        <g {...s}>
          <path d="M-10 -38 Q0 -52 10 -38" fill="none" strokeWidth="4" />
          <rect x="-19" y="-40" width="38" height="40" rx="12" fill={cor} />
          <rect x="-12" y="-20" width="24" height="15" rx="4" fill="#fff" opacity="0.45" />
        </g>
      );
      break;
  }

  return (
    <g transform={`translate(${x} ${y})`} data-falando={falando || undefined}>
      {desenho}
    </g>
  );
}

function Fundo({ tipo }: { tipo: string }) {
  const parede = (cor: string, piso: string) => (
    <>
      <rect width="400" height="240" fill={cor} />
      <rect y="190" width="400" height="50" fill={piso} />
    </>
  );
  const ceu = (chao: string) => (
    <>
      <rect width="400" height="240" fill="#bde0fe" />
      <circle cx="355" cy="35" r="20" fill="#ffd60a" />
      <g fill="#fff">
        <ellipse cx="80" cy="40" rx="34" ry="13" />
        <ellipse cx="102" cy="32" rx="22" ry="13" />
        <ellipse cx="245" cy="55" rx="28" ry="11" />
      </g>
      <rect y="185" width="400" height="55" fill={chao} />
    </>
  );

  switch (tipo) {
    case 'aeroporto':
      return (
        <>
          {parede('#e0e7ef', '#c3cbd8')}
          <rect x="30" y="30" width="340" height="110" rx="6" fill="#a2d2ff" />
          <path d="M115 30 V140 M200 30 V140 M285 30 V140" stroke="#fff" strokeWidth="5" />
          <g fill="#fff" stroke={TRACO} strokeWidth="1.5">
            <ellipse cx="240" cy="72" rx="46" ry="9" />
            <path d="M232 70 L216 48 L228 48 L254 70 Z M232 76 L218 96 L230 96 L254 76 Z M196 68 L188 52 L198 52 L212 68 Z" />
          </g>
        </>
      );
    case 'parque':
      return (
        <>
          {ceu('#95d5b2')}
          <g>
            <rect x="34" y="120" width="12" height="70" fill="#8a5a36" />
            <circle cx="40" cy="108" r="34" fill="#40916c" />
            <rect x="362" y="135" width="10" height="55" fill="#8a5a36" />
            <circle cx="367" cy="125" r="27" fill="#52b788" />
          </g>
        </>
      );
    case 'rua':
      return (
        <>
          {ceu('#adb5bd')}
          <g fill="#cdb4db">
            <rect x="0" y="100" width="60" height="85" />
            <rect x="66" y="125" width="54" height="60" fill="#ffc8a2" />
            <rect x="126" y="90" width="66" height="95" fill="#b7e4c7" />
          </g>
          <g fill="#fff">
            <path d="M14 115h14v16H14zM36 115h14v16H36zM140 108h15v17h-15zM165 108h15v17h-15z" />
          </g>
          <path d="M0 222 H400" stroke="#fff" strokeWidth="4" strokeDasharray="24 18" />
        </>
      );
    case 'sala':
      return (
        <>
          {parede('#ffe8d6', '#c68b59')}
          <rect x="36" y="40" width="56" height="44" fill="#a2d2ff" stroke="#8a5a36" strokeWidth="5" />
          <rect x="300" y="45" width="42" height="52" fill="#fff" stroke="#8a5a36" strokeWidth="4" />
          <rect x="120" y="140" width="170" height="52" rx="14" fill="#d4a373" />
        </>
      );
    case 'quarto':
      return parede('#dfe7fd', '#b08968');
    case 'cozinha':
      return (
        <>
          {parede('#fefae0', '#bc8a5f')}
          <path d="M0 40H400M0 74H400M50 6V108M150 6V108M250 6V108M350 6V108" stroke="#e9e4c6" strokeWidth="2" />
          <rect x="18" y="52" width="76" height="140" rx="6" fill="#cfe1f2" stroke={TRACO} strokeWidth="2" />
          <path d="M18 104 H94" stroke={TRACO} strokeWidth="2" />
        </>
      );
    case 'escola':
      return (
        <>
          {parede('#e9f5db', '#c9a227')}
          <rect x="110" y="30" width="180" height="80" fill="#2d6a4f" stroke="#8a5a36" strokeWidth="6" />
          <text x="200" y="78" textAnchor="middle" fontSize="24" fill="#fff" fontWeight="700">
            ENGLISH
          </text>
        </>
      );
    default:
      return parede('#eef2ff', '#cbd5e1');
  }
}

/** Mesa da cozinha fica na frente das pessoas; a comida é desenhada sobre ela. */
function Frente({ tipo }: { tipo: string }) {
  if (tipo !== 'cozinha') return null;
  return (
    <g stroke={TRACO} strokeWidth="2">
      <path d="M135 170 V218 M265 170 V218" stroke="#8a5a36" strokeWidth="8" />
      <rect x="115" y="160" width="170" height="12" rx="4" fill="#a9714b" />
    </g>
  );
}

export function Cena({ cena, quem, falando }: { cena: CenaDados; quem: string; falando: boolean }) {
  const comidas = ['sanduiche', 'sopa', 'suco'];
  const itens = cena.i ?? [];
  const atras = itens.filter((i) => !comidas.includes(i.t) && i.t !== 'cachorro');
  const frente = itens.filter((i) => comidas.includes(i.t) || i.t === 'cachorro');

  return (
    <svg viewBox="0 0 400 240" className="h-full w-full" role="img" aria-label="Desenho da cena">
      <Fundo tipo={cena.fundo} />
      {atras.map((item, i) => (
        <Objeto key={`a${i}`} item={item} falando={false} />
      ))}
      {(cena.p ?? []).map((p) => (
        <Pessoa key={p.q} dados={p} falando={falando && p.q === quem} />
      ))}
      <Frente tipo={cena.fundo} />
      {frente.map((item, i) => (
        <Objeto key={`f${i}`} item={item} falando={false} />
      ))}
    </svg>
  );
}
