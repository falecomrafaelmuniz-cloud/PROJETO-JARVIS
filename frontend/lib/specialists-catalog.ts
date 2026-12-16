export type SpecialistModelMode = 'auto' | 'rapido' | 'profundo';

export interface SpecialistCatalogItem {
  id: string;
  label: string;
  shortLabel: string;
  voiceName: string;
  description: string;
  instructions?: string;
  dotClass: string;
  badgeClass: string;
  bubbleClass: string;
  cor: string;
  modoPadrao?: SpecialistModelMode;
  custom?: boolean;
}

export interface CustomAgentRecord {
  id: string;
  nome: string;
  descricao: string;
  instrucoes: string;
  voz: string;
  cor: string;
  modo_padrao: 'auto' | 'rapido' | 'profundo';
  saudacao_voz?: string;
  criado_em?: string;
  atualizado_em?: string;
}

export const GEMINI_VOICES_LIST: string[] = [
  'Aoede',
  'Kore',
  'Orus',
  'Fenrir',
  'Algieba',
  'Zephyr',
  'Sadaltager',
  'Leda',
  'Rasalgethi',
  'Puck',
  'Charon',
  'Alnilam',
  'Callirrhoe',
];

export const SPECIALIST_COLOR_CLASSES: Record<
  string,
  { colorName: string; dotClass: string; badgeClass: string; bubbleClass: string }
> = {
  emerald: {
    colorName: 'Esmeralda',
    dotClass: 'bg-emerald-400',
    badgeClass: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200',
    bubbleClass: 'border-emerald-400/35 bg-emerald-950/45 text-emerald-50',
  },
  teal: {
    colorName: 'Turquesa',
    dotClass: 'bg-teal-400',
    badgeClass: 'border-teal-400/40 bg-teal-500/15 text-teal-200',
    bubbleClass: 'border-teal-400/35 bg-teal-950/45 text-teal-50',
  },
  amber: {
    colorName: 'Âmbar',
    dotClass: 'bg-amber-400',
    badgeClass: 'border-amber-400/40 bg-amber-500/15 text-amber-200',
    bubbleClass: 'border-amber-400/35 bg-amber-950/45 text-amber-50',
  },
  orange: {
    colorName: 'Laranja',
    dotClass: 'bg-orange-400',
    badgeClass: 'border-orange-400/40 bg-orange-500/15 text-orange-200',
    bubbleClass: 'border-orange-400/35 bg-orange-950/45 text-orange-50',
  },
  cyan: {
    colorName: 'Ciano',
    dotClass: 'bg-cyan-400',
    badgeClass: 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200',
    bubbleClass: 'border-cyan-400/35 bg-cyan-950/45 text-cyan-50',
  },
  sky: {
    colorName: 'Azul Céu',
    dotClass: 'bg-sky-400',
    badgeClass: 'border-sky-400/40 bg-sky-500/15 text-sky-200',
    bubbleClass: 'border-sky-400/35 bg-sky-950/45 text-sky-50',
  },
  indigo: {
    colorName: 'Índigo',
    dotClass: 'bg-indigo-400',
    badgeClass: 'border-indigo-400/40 bg-indigo-500/15 text-indigo-200',
    bubbleClass: 'border-indigo-400/35 bg-indigo-950/45 text-indigo-50',
  },
  pink: {
    colorName: 'Rosa',
    dotClass: 'bg-pink-400',
    badgeClass: 'border-pink-400/40 bg-pink-500/15 text-pink-200',
    bubbleClass: 'border-pink-400/35 bg-pink-950/45 text-pink-50',
  },
  violet: {
    colorName: 'Violeta',
    dotClass: 'bg-violet-400',
    badgeClass: 'border-violet-400/40 bg-violet-500/15 text-violet-200',
    bubbleClass: 'border-violet-400/35 bg-violet-950/45 text-violet-50',
  },
  rose: {
    colorName: 'Rubi',
    dotClass: 'bg-rose-400',
    badgeClass: 'border-rose-400/40 bg-rose-500/15 text-rose-200',
    bubbleClass: 'border-rose-400/35 bg-rose-950/45 text-rose-50',
  },
};

export const MAESTRO_OPTION: SpecialistCatalogItem = {
  id: 'geral',
  label: 'JARVIS Maestro (Geral)',
  shortLabel: 'Maestro',
  voiceName: 'Padrão',
  description: 'Coordenador geral (delega automaticamente quando necessário)',
  dotClass: 'bg-cyan-400',
  badgeClass: 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200',
  bubbleClass: 'border-white/10 bg-white/5 text-white/90',
  cor: 'cyan',
};

export const BUILTIN_SPECIALISTS: SpecialistCatalogItem[] = [
  {
    id: 'clinica',
    label: 'Clínica Odonto',
    shortLabel: 'Clínica',
    voiceName: 'Aoede',
    description: 'Prontuários, orçamentos, exames no +, agenda clínica e IR.',
    ...SPECIALIST_COLOR_CLASSES.emerald,
    cor: 'emerald',
    modoPadrao: 'profundo',
  },
  {
    id: 'saude',
    label: 'Saúde (Médico / Dentista / Psico)',
    shortLabel: 'Saúde',
    voiceName: 'Kore',
    description: 'Exames, bulas, protocolos clínicos e orientação multidisciplinar.',
    ...SPECIALIST_COLOR_CLASSES.teal,
    cor: 'teal',
    modoPadrao: 'profundo',
  },
  {
    id: 'advogado',
    label: 'Advogado',
    shortLabel: 'Advogado',
    voiceName: 'Orus',
    description: 'Contratos, TCLE, Cível, Trabalhista, Consumidor e notificações.',
    ...SPECIALIST_COLOR_CLASSES.amber,
    cor: 'amber',
    modoPadrao: 'profundo',
  },
  {
    id: 'trader',
    label: 'Trader CME & B3',
    shortLabel: 'Trader',
    voiceName: 'Fenrir',
    description: 'Mini Dólar, Índice, gráficos no +, macro e gerenciamento de risco.',
    ...SPECIALIST_COLOR_CLASSES.orange,
    cor: 'orange',
    modoPadrao: 'profundo',
  },
  {
    id: 'investimentos',
    label: 'Investimentos',
    shortLabel: 'Investimentos',
    voiceName: 'Algieba',
    description: 'Carteira, Renda Fixa, Ações, FIIs, dólar e planejamento financeiro.',
    ...SPECIALIST_COLOR_CLASSES.cyan,
    cor: 'cyan',
    modoPadrao: 'profundo',
  },
  {
    id: 'comunicacao',
    label: 'Comunicação (Wpp & Gmail)',
    shortLabel: 'Comunicação',
    voiceName: 'Zephyr',
    description: 'Triagem de mensagens/e-mails e redação de respostas prontas.',
    ...SPECIALIST_COLOR_CLASSES.sky,
    cor: 'sky',
    modoPadrao: 'rapido',
  },
  {
    id: 'pesquisa',
    label: 'Pesquisa & Docs',
    shortLabel: 'Pesquisa',
    voiceName: 'Sadaltager',
    description: 'Chrome do JARVIS, pesquisas profundas, PDFs e Google Drive.',
    ...SPECIALIST_COLOR_CLASSES.indigo,
    cor: 'indigo',
    modoPadrao: 'rapido',
  },
  {
    id: 'marketing',
    label: 'Marketing & Conteúdo',
    shortLabel: 'Marketing',
    voiceName: 'Leda',
    description: 'TikTok Live, roteiros virais, copywriting e vendas do JARVIS.',
    ...SPECIALIST_COLOR_CLASSES.pink,
    cor: 'pink',
    modoPadrao: 'rapido',
  },
  {
    id: 'dev',
    label: 'Dev / Antigravity',
    shortLabel: 'Dev',
    voiceName: 'Rasalgethi',
    description: 'Código-fonte do JARVIS, diagnóstico de bugs e tarefas técnicas.',
    ...SPECIALIST_COLOR_CLASSES.violet,
    cor: 'violet',
    modoPadrao: 'profundo',
  },
  {
    id: 'senhas',
    label: 'Senhas & Logins',
    shortLabel: 'Senhas',
    voiceName: 'Charon',
    description: 'Cofre de sites com login automático: usuário e senha, botão do Google ou senhas do Chrome.',
    ...SPECIALIST_COLOR_CLASSES.cyan,
    cor: 'cyan',
    modoPadrao: 'rapido',
  },
];

export function mapCustomAgentToCatalogItem(c: CustomAgentRecord): SpecialistCatalogItem {
  const palette = SPECIALIST_COLOR_CLASSES[c.cor] ?? SPECIALIST_COLOR_CLASSES.cyan;
  return {
    id: c.id,
    label: c.nome,
    shortLabel: c.nome.split(' ')[0] || c.nome,
    voiceName: c.voz || 'Orus',
    description: c.descricao || `Especialista personalizado em ${c.nome}.`,
    instructions: c.instrucoes || '',
    dotClass: palette.dotClass,
    badgeClass: palette.badgeClass,
    bubbleClass: palette.bubbleClass,
    cor: c.cor || 'cyan',
    modoPadrao: c.modo_padrao || 'auto',
    custom: true,
  };
}

export function mergeSpecialistsWithCustom(
  customAgents: CustomAgentRecord[],
  includeMaestro = false
): SpecialistCatalogItem[] {
  const seen = new Set(BUILTIN_SPECIALISTS.map((s) => s.id));
  const customMapped = (customAgents || [])
    .filter((c) => c?.id && !seen.has(c.id) && c.id !== 'geral')
    .map(mapCustomAgentToCatalogItem);
  const combined = [...BUILTIN_SPECIALISTS, ...customMapped];
  return includeMaestro ? [MAESTRO_OPTION, ...combined] : combined;
}

export function getSpecialistById(
  agentId: string,
  allList?: SpecialistCatalogItem[]
): SpecialistCatalogItem {
  const pool = allList && allList.length > 0 ? allList : [MAESTRO_OPTION, ...BUILTIN_SPECIALISTS];
  return pool.find((s) => s.id === agentId) ?? MAESTRO_OPTION;
}
