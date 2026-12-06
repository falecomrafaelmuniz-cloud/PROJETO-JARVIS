'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BadgeDollarSign,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Layers,
  Link2,
  MessageCircle,
  Plus,
  RotateCw,
  Search,
  Send,
  ShieldCheck,
  Stethoscope,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { PanelHeaderControls, usePanelMinimized } from '@/components/app/panel-header-controls';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import { cn } from '@/lib/shadcn/utils';

interface AnamneseData {
  queixa_principal: string;
  alergias: string;
  medicamentos: string;
  condicoes: string;
  observacoes: string;
}

interface Paciente {
  cpf: string;
  cpf_formatado: string;
  codigo: number;
  nome: string;
  telefone: string;
  email: string;
  data_nascimento: string;
  endereco: string;
  convenio: string;
  observacoes: string;
  anamnese?: AnamneseData;
}

interface ProntuarioEntry {
  id: string;
  cpf: string;
  criado_em: string;
  data_hora_br: string;
  autor_nome: string;
  autor_perfil: string;
  tipo: string;
  marcador: string;
  procedimento: string;
  texto: string;
}

interface ProcedimentoCatalogo {
  id: string;
  area: string;
  nome: string;
  valor_padrao: number;
  comissao_pct: number;
}

interface OrcamentoItem {
  procedimento: string;
  area: string;
  dente_regiao: string;
  valor: number;
  status_execucao: string;
}

interface Orcamento {
  id: string;
  numero: number;
  profissional: string;
  itens: OrcamentoItem[];
  subtotal: number;
  desconto: number;
  total: number;
  status: 'PENDENTE' | 'APROVADO' | 'CANCELADO';
  observacao: string;
  data_hora_br: string;
  aprovado_em?: string;
}

interface DenteInfo {
  dente: string;
  status: string;
  nota: string;
  atualizado_em: string;
}

interface OrcamentoKpis {
  total_orcamentos: number;
  aprovados: number;
  valor_orcado: number;
  valor_aprovado: number;
  conversao_pct: number;
  ticket_medio: number;
}

interface ProfissionalAgenda {
  id: string;
  nome: string;
  perfil: string;
  cro?: string;
  calendar_id?: string;
}

interface Agendamento {
  id: string;
  numero: number;
  cpf: string;
  paciente_nome: string;
  paciente_codigo: number;
  paciente_telefone: string;
  profissional_id: string;
  profissional_nome: string;
  data_iso: string;
  data_br: string;
  hora_inicio: string;
  hora_fim: string;
  duracao_min: number;
  procedimento: string;
  observacao: string;
  status: string;
  google_calendar_id?: string;
  google_event_id?: string;
  confirmacao_1dia_enviada?: boolean;
}

interface ArquivoClinico {
  id: string;
  cpf: string;
  pasta: string;
  pasta_slug: string;
  nome: string;
  nome_disco: string;
  mimetype: string;
  tamanho_kb: number;
  observacao: string;
  data_hora_br: string;
}

interface RecebimentoItem {
  id: string;
  numero: number;
  cpf_formatado: string;
  paciente_nome: string;
  profissional_nome: string;
  descricao: string;
  forma_pagamento: string;
  valor: number;
  comissao_pct: number;
  valor_repasse: number;
  repasse_pago: boolean;
  status: string;
  data_br: string;
}

interface FechamentoFin {
  mes_ano: string;
  total_recebido: number;
  total_pendente: number;
  repasse_bruto_a_pagar: number;
  repasse_pago: number;
  despesas_dentistas: number;
  repasse_liquido_a_pagar: number;
  recebimentos: RecebimentoItem[];
}

interface RelatorioIR {
  ano: string;
  total_receita_anual: number;
  total_repasses_pagos: number;
  base_liquida_anual: number;
  recibos_ir: {
    numero_recibo: string;
    data_br: string;
    paciente_nome: string;
    cpf_paciente: string;
    descricao: string;
    forma_pagamento: string;
    valor: number;
  }[];
}

function statusAgendaClass(st: string): string {
  switch (st) {
    case 'CONFIRMADA':
      return 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200';
    case 'AGUARDANDO':
      return 'border-cyan-300/60 bg-cyan-400/20 text-cyan-100';
    case 'EM_ATENDIMENTO':
      return 'border-sky-400/60 bg-sky-500/20 text-sky-200';
    case 'ATENDIDA':
      return 'border-teal-400/60 bg-teal-500/20 text-teal-200';
    case 'CANCELADA':
    case 'FALTOU':
      return 'border-rose-500/60 bg-rose-500/15 text-rose-200';
    case 'REAGENDAR':
      return 'border-zinc-500/60 bg-zinc-700/30 text-zinc-300';
    default:
      return 'border-teal-500/50 bg-teal-500/10 text-teal-200';
  }
}

interface ClinicaOdontoPanelProps {
  isOpen?: boolean;
  onClose?: () => void;
}

const Q_SUP_DIR = ['18', '17', '16', '15', '14', '13', '12', '11'];
const Q_SUP_ESQ = ['21', '22', '23', '24', '25', '26', '27', '28'];
const Q_INF_DIR = ['48', '47', '46', '45', '44', '43', '42', '41'];
const Q_INF_ESQ = ['31', '32', '33', '34', '35', '36', '37', '38'];

function maskCpfInput(v: string): string {
  const d = v.replace(/\D+/g, '').slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function formatBRL(v: number): string {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function denteBadgeClass(status?: string): string {
  const s = (status || '').toLowerCase();
  if (s === 'a fazer') return 'border-amber-400/70 bg-amber-500/25 text-amber-200';
  if (s === 'em tratamento') return 'border-cyan-400/70 bg-cyan-500/25 text-cyan-200';
  if (s === 'finalizado') return 'border-emerald-400/70 bg-emerald-500/25 text-emerald-200';
  if (s === 'ausente') return 'border-zinc-600 bg-zinc-800/80 text-zinc-500 line-through';
  if (s === 'implante') return 'border-violet-400/70 bg-violet-500/25 text-violet-200';
  return 'border-zinc-800 bg-zinc-950/80 text-zinc-300 hover:border-cyan-500/50';
}

export function ClinicaOdontoPanel({ isOpen = false, onClose }: ClinicaOdontoPanelProps) {
  const [minimized, toggleMinimized] = usePanelMinimized('jarvis-panel-min-clinica-v1', false);
  const { style: dragStyle, isDragging, isResizingEdge, dragHandlers } =
    useDraggableFloating('jarvis-pos-clinica-v1');

  const [resumo, setResumo] = useState({ total_pacientes: 0, evolucoes_hoje: 0 });
  const [kpis, setKpis] = useState<OrcamentoKpis>({
    total_orcamentos: 0,
    aprovados: 0,
    valor_orcado: 0,
    valor_aprovado: 0,
    conversao_pct: 0,
    ticket_medio: 0,
  });

  const [pacientes, setPacientes] = useState<Paciente[]>([]);
  const [buscaTermo, setBuscaTermo] = useState('');
  const [buscaCriterio, setBuscaCriterio] = useState<'todos' | 'nome' | 'cpf' | 'codigo' | 'telefone'>('todos');

  const [procedimentos, setProcedimentos] = useState<ProcedimentoCatalogo[]>([]);
  const [areas, setAreas] = useState<string[]>([]);

  const [selectedPac, setSelectedPac] = useState<Paciente | null>(null);
  const [prontuario, setProntuario] = useState<ProntuarioEntry[]>([]);
  const [orcamentos, setOrcamentos] = useState<Orcamento[]>([]);
  const [odontograma, setOdontograma] = useState<Record<string, DenteInfo>>({});

  const [rightMode, setRightMode] = useState<'ficha' | 'novo' | 'catalogo' | 'agenda' | 'financeiro'>('ficha');
  const [fichaTab, setFichaTab] = useState<'prontuario' | 'odontograma' | 'orcamentos' | 'arquivos' | 'financeiro' | 'anamnese' | 'dados'>('prontuario');

  // Arquivos Clínicos (Fase 4)
  const [arquivosPac, setArquivosPac] = useState<ArquivoClinico[]>([]);
  const [pastasArquivos, setPastasArquivos] = useState<string[]>([
    'Avaliação Clínica',
    'Radiografias (RX)',
    'Tomografia',
    'Documentação Orto',
    'Exames',
    'Contratos',
    'Documentos',
  ]);
  const [pastaAtiva, setPastaAtiva] = useState('Radiografias (RX)');
  const [arqObs, setArqObs] = useState('');
  const [lightboxArq, setLightboxArq] = useState<ArquivoClinico | null>(null);
  const [lightboxRot, setLightboxRot] = useState(0);

  // Pré-Cadastro Online via Link / WhatsApp
  const [preModalOpen, setPreModalOpen] = useState(false);
  const [preNome, setPreNome] = useState('');
  const [preTel, setPreTel] = useState('');
  const [preData, setPreData] = useState('');
  const [preBaseUrl, setPreBaseUrl] = useState('');
  const [preInstanciaWa, setPreInstanciaWa] = useState<'pessoal' | 'clinica'>('pessoal');
  const [preSending, setPreSending] = useState(false);
  const [preUltimoLink, setPreUltimoLink] = useState('');
  const [preLista, setPreLista] = useState<Array<{ token: string; nome_sugerido?: string; telefone?: string; status: string; url: string; codigo_paciente?: number | null }>>([]);

  // Financeiro, Repasses & IR (Fase 5)
  const [recebimentosPac, setRecebimentosPac] = useState<RecebimentoItem[]>([]);
  const [recValor, setRecValor] = useState('');
  const [recForma, setRecForma] = useState('PIX');
  const [recDesc, setRecDesc] = useState('Atendimento odontológico');
  const [recComissao, setRecComissao] = useState('40');
  const [recProfId, setRecProfId] = useState('dr_rafael');
  const [recIr, setRecIr] = useState(true);
  const [finTab, setFinTab] = useState<'fechamento' | 'ir'>('fechamento');
  const [fechamento, setFechamento] = useState<FechamentoFin | null>(null);
  const [relatorioIR, setRelatorioIR] = useState<RelatorioIR | null>(null);
  const [despDesc, setDespDesc] = useState('');
  const [despValor, setDespValor] = useState('');

  // Agenda Google + WhatsApp
  const [agendamentos, setAgendamentos] = useState<Agendamento[]>([]);
  const [profissionais, setProfissionais] = useState<ProfissionalAgenda[]>([]);
  const [agFiltroProf, setAgFiltroProf] = useState('');
  const [agPacCpf, setAgPacCpf] = useState('');
  const [agProfId, setAgProfId] = useState('dr_rafael');
  const [agDataHora, setAgDataHora] = useState('');
  const [agDuracao, setAgDuracao] = useState('60');
  const [agProc, setAgProc] = useState('Consulta / Avaliação');
  const [agEnviarWa, setAgEnviarWa] = useState(true);
  const [newProfNome, setNewProfNome] = useState('');
  const [newProfCro, setNewProfCro] = useState('');

  // Novo cadastro por CPF
  const [cpfInput, setCpfInput] = useState('');
  const [cpfStatus, setCpfStatus] = useState<{
    checked: boolean;
    valido: boolean;
    mensagem: string;
    ja_cadastrado?: boolean;
  } | null>(null);
  const [nomeInput, setNomeInput] = useState('');
  const [telInput, setTelInput] = useState('');
  const [nascInput, setNascInput] = useState('');
  const [convenioInput, setConvenioInput] = useState('Particular');
  const [endInput, setEndInput] = useState('');

  // Prontuário
  const [autorPerfil, setAutorPerfil] = useState<'Dentista' | 'Secretária'>('Dentista');
  const [autorNome, setAutorNome] = useState('Dr. Rafael Muniz');
  const [regTipo, setRegTipo] = useState<'evolucao' | 'nota' | 'contato' | 'whatsapp'>('evolucao');
  const [regProc, setRegProc] = useState('');
  const [regTexto, setRegTexto] = useState('');

  // Anamnese
  const [anamnese, setAnamnese] = useState<AnamneseData>({
    queixa_principal: '',
    alergias: '',
    medicamentos: '',
    condicoes: '',
    observacoes: '',
  });

  // Odontograma edição rápida
  const [denteSel, setDenteSel] = useState('11');
  const [denteStatus, setDenteStatus] = useState('A fazer');
  const [denteNota, setDenteNota] = useState('');

  // Montador de Orçamento
  const [orcAreaFiltro, setOrcAreaFiltro] = useState('');
  const [orcProcSelId, setOrcProcSelId] = useState('');
  const [orcDenteRegiao, setOrcDenteRegiao] = useState('Boca toda');
  const [orcValorItem, setOrcValorItem] = useState('');
  const [orcDesconto, setOrcDesconto] = useState('0');
  const [orcObs, setOrcObs] = useState('');
  const [orcItens, setOrcItens] = useState<{ area: string; procedimento: string; dente_regiao: string; valor: number }[]>([]);

  // Catálogo de Procedimentos
  const [catAreaFiltro, setCatAreaFiltro] = useState('');
  const [newProcArea, setNewProcArea] = useState('Dentística');
  const [newProcNome, setNewProcNome] = useState('');
  const [newProcValor, setNewProcValor] = useState('');
  const [newProcComissao, setNewProcComissao] = useState('40');

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const flash = useCallback((msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 4000);
  }, []);

  const carregarDadosGlobais = useCallback(async () => {
    try {
      const [resR, pacR, procR, kpiR, agR] = await Promise.all([
        fetch('/api/clinica?action=resumo', { cache: 'no-store' }),
        fetch(
          `/api/clinica?action=buscar_pacientes&termo=${encodeURIComponent(buscaTermo)}&criterio=${buscaCriterio}`,
          { cache: 'no-store' }
        ),
        fetch('/api/clinica?action=listar_procedimentos', { cache: 'no-store' }),
        fetch('/api/clinica?action=kpis_orcamentos', { cache: 'no-store' }),
        fetch(
          `/api/clinica?action=listar_agendamentos&profissional_id=${encodeURIComponent(agFiltroProf)}`,
          { cache: 'no-store' }
        ),
      ]);
      if (resR.ok) {
        const d = await resR.json();
        setResumo({
          total_pacientes: Number(d.total_pacientes || 0),
          evolucoes_hoje: Number(d.evolucoes_hoje || 0),
        });
      }
      if (pacR.ok) {
        const d = await pacR.json();
        setPacientes(d.pacientes || []);
      }
      if (procR.ok) {
        const d = await procR.json();
        setProcedimentos(d.procedimentos || []);
        setAreas(d.areas || []);
      }
      if (kpiR.ok) {
        const d = await kpiR.json();
        setKpis(d);
      }
      if (agR.ok) {
        const d = await agR.json();
        setAgendamentos(d.agendamentos || []);
        setProfissionais(d.profissionais || []);
      }
      const [finR, irR] = await Promise.all([
        fetch('/api/clinica?action=fechamento_financeiro', { cache: 'no-store' }),
        fetch('/api/clinica?action=relatorio_ir', { cache: 'no-store' }),
      ]);
      if (finR.ok) setFechamento(await finR.json());
      if (irR.ok) setRelatorioIR(await irR.json());
    } catch {}
  }, [buscaTermo, buscaCriterio, agFiltroProf]);

  const carregarPrecadastros = useCallback(async () => {
    try {
      const r = await fetch('/api/clinica?action=listar_precadastros', { cache: 'no-store' });
      if (r.ok) {
        const d = await r.json();
        setPreLista(Array.isArray(d.precadastros) ? d.precadastros : []);
        if (d.public_url && !preBaseUrl) setPreBaseUrl(String(d.public_url));
      }
    } catch {}
  }, [preBaseUrl]);

  const handleGerarLinkPrecadastro = async (enviarWhatsapp: boolean) => {
    if (enviarWhatsapp && !preTel.trim() && !preNome.trim()) {
      flash('Informe o nome ou WhatsApp do paciente para enviar.');
      return;
    }
    setPreSending(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'criar_precadastro',
          nome: preNome.trim(),
          telefone: preTel.trim(),
          data_consulta: preData.trim(),
          base_url: preBaseUrl.trim(),
          enviar_whatsapp: enviarWhatsapp,
          instancia_whatsapp: preInstanciaWa,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        flash(data.erro || 'Erro ao gerar link de pré-cadastro.');
        return;
      }
      const url = String(data.url || '');
      setPreUltimoLink(url);
      if (url && typeof navigator !== 'undefined' && navigator.clipboard) {
        navigator.clipboard.writeText(url).catch(() => {});
      }
      if (enviarWhatsapp) {
        flash(`Link gerado e enviado no WhatsApp (${data.whatsapp_resultado || 'ok'})`);
      } else {
        flash('Link de pré-cadastro gerado e copiado!');
      }
      await carregarPrecadastros();
    } catch {
      flash('Falha de comunicação ao gerar link.');
    } finally {
      setPreSending(false);
    }
  };

  const abrirPaciente = useCallback(async (cpf: string) => {
    try {
      const res = await fetch(`/api/clinica?action=obter_paciente&cpf=${encodeURIComponent(cpf)}`, {
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        if (data.paciente) {
          setSelectedPac(data.paciente);
          setProntuario(data.prontuario || []);
          setOrcamentos(data.orcamentos || []);
          setOdontograma(data.odontograma || {});
          setArquivosPac(data.arquivos || []);
          if (Array.isArray(data.pastas_arquivos)) setPastasArquivos(data.pastas_arquivos);
          setRecebimentosPac(data.recebimentos || []);
          setAnamnese(
            data.paciente.anamnese || {
              queixa_principal: '',
              alergias: '',
              medicamentos: '',
              condicoes: '',
              observacoes: '',
            }
          );
          setRightMode('ficha');
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    carregarDadosGlobais();
  }, [isOpen, carregarDadosGlobais]);

  const procsFiltradosOrc = useMemo(() => {
    if (!orcAreaFiltro) return procedimentos;
    return procedimentos.filter((p) => p.area === orcAreaFiltro);
  }, [procedimentos, orcAreaFiltro]);

  useEffect(() => {
    if (procsFiltradosOrc.length > 0 && !procsFiltradosOrc.some((p) => p.id === orcProcSelId)) {
      const first = procsFiltradosOrc[0];
      setOrcProcSelId(first.id);
      setOrcValorItem(String(first.valor_padrao));
    }
  }, [procsFiltradosOrc, orcProcSelId]);

  const handleConsultarCpf = async (rawCpf?: string) => {
    const alvo = rawCpf ?? cpfInput;
    const digs = alvo.replace(/\D+/g, '');
    if (digs.length < 11) {
      setCpfStatus({ checked: true, valido: false, mensagem: 'Digite os 11 dígitos do CPF.' });
      return;
    }
    try {
      const res = await fetch(`/api/clinica?action=consultar_cpf&cpf=${encodeURIComponent(digs)}`);
      const data = await res.json();
      setCpfStatus({
        checked: true,
        valido: Boolean(data.valido),
        mensagem: String(data.mensagem || ''),
        ja_cadastrado: Boolean(data.ja_cadastrado),
      });
      if (data.nome && !nomeInput) setNomeInput(data.nome);
      if (data.data_nascimento && !nascInput) setNascInput(data.data_nascimento);
      if (data.ja_cadastrado && data.paciente?.cpf) abrirPaciente(data.paciente.cpf);
    } catch {
      flash('Erro ao validar CPF.');
    }
  };

  const handleSalvarPaciente = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'cadastrar_paciente',
          cpf: cpfInput,
          nome: nomeInput,
          telefone: telInput,
          data_nascimento: nascInput,
          convenio: convenioInput,
          endereco: endInput,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok && data.paciente) {
        flash(`Paciente #${data.paciente.codigo} (${data.paciente.nome}) salvo!`);
        setCpfInput('');
        setNomeInput('');
        setTelInput('');
        setNascInput('');
        setEndInput('');
        setCpfStatus(null);
        await carregarDadosGlobais();
        await abrirPaciente(data.paciente.cpf);
      } else {
        flash(data.erro || 'Erro ao cadastrar paciente.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRegistrarProntuario = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPac || !regTexto.trim()) return;
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'adicionar_prontuario',
          cpf: selectedPac.cpf,
          texto: regTexto,
          autor_nome: autorNome,
          autor_perfil: autorPerfil,
          tipo: regTipo,
          procedimento: regProc,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setRegTexto('');
        setRegProc('');
        flash('Registro adicionado à folha contínua!');
        await abrirPaciente(selectedPac.cpf);
        await carregarDadosGlobais();
      } else {
        flash(data.erro || 'Erro ao registrar evolução.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSalvarAnamnese = async () => {
    if (!selectedPac) return;
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'atualizar_anamnese',
          cpf: selectedPac.cpf,
          anamnese,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        flash('Anamnese atualizada!');
        await abrirPaciente(selectedPac.cpf);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSalvarDente = async () => {
    if (!selectedPac || !denteSel) return;
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'atualizar_odontograma',
          cpf: selectedPac.cpf,
          dente_regiao: denteSel,
          status: denteStatus,
          nota: denteNota,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setOdontograma(data.odontograma || {});
        setDenteNota('');
        flash(`Dente/Região ${denteSel} marcado como "${denteStatus}".`);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAddItemOrcamento = () => {
    const proc = procedimentos.find((p) => p.id === orcProcSelId);
    if (!proc) return;
    const val = Number(orcValorItem || proc.valor_padrao || 0);
    setOrcItens((prev) => [
      ...prev,
      {
        area: proc.area,
        procedimento: proc.nome,
        dente_regiao: orcDenteRegiao.trim() || 'Boca toda',
        valor: val,
      },
    ]);
  };

  const handleCriarOrcamento = async () => {
    if (!selectedPac || orcItens.length === 0) return;
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'criar_orcamento',
          cpf: selectedPac.cpf,
          itens: orcItens,
          profissional: 'Dr. Rafael Muniz',
          desconto: Number(orcDesconto || 0),
          observacao: orcObs,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setOrcItens([]);
        setOrcDesconto('0');
        setOrcObs('');
        flash(`Orçamento #${data.orcamento.numero} criado (${formatBRL(data.orcamento.total)})!`);
        await abrirPaciente(selectedPac.cpf);
        await carregarDadosGlobais();
      } else {
        flash(data.erro || 'Erro ao criar orçamento.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleStatusOrcamento = async (orcId: string, status: 'APROVADO' | 'CANCELADO') => {
    if (!selectedPac) return;
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'status_orcamento',
          cpf: selectedPac.cpf,
          orcamento_id: orcId,
          status,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        flash(`Orçamento marcado como ${status}!`);
        await abrirPaciente(selectedPac.cpf);
        await carregarDadosGlobais();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSalvarNovoProcedimento = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProcNome.trim()) return;
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'salvar_procedimento',
          area: newProcArea,
          nome: newProcNome,
          valor_padrao: Number(newProcValor || 0),
          comissao_pct: Number(newProcComissao || 40),
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setNewProcNome('');
        setNewProcValor('');
        flash(`Procedimento "${data.procedimento.nome}" salvo na área ${data.procedimento.area}!`);
        await carregarDadosGlobais();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAgendarConsulta = async (e: React.FormEvent) => {
    e.preventDefault();
    const alvo = agPacCpf.trim() || selectedPac?.cpf || '';
    if (!alvo || !agDataHora) {
      flash('Selecione o paciente e informe data/hora.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'agendar_consulta',
          cpf: alvo,
          profissional_id: agProfId,
          data_hora_inicio: agDataHora,
          duracao_min: Number(agDuracao || 60),
          procedimento: agProc,
          enviar_whatsapp: agEnviarWa,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        flash(`Agendado! ${data.google_status || ''} ${data.whatsapp_status || ''}`.trim());
        setAgDataHora('');
        await carregarDadosGlobais();
      } else {
        flash(data.erro || 'Erro ao agendar.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleStatusConsulta = async (agId: string, status: string) => {
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'status_consulta', agendamento_id: agId, status }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        flash(`Status: ${status}. ${data.google_status || ''}`.trim());
        await carregarDadosGlobais();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmarAmanha = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'confirmar_amanha' }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        flash(
          `Confirmações de amanhã (${data.data_alvo}): ${(data.enviados || []).length} enviado(s).`
        );
        await carregarDadosGlobais();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCriarProfissional = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProfNome.trim()) return;
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'configurar_profissional',
          nome: newProfNome,
          cro: newProfCro,
          criar_no_google: true,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setNewProfNome('');
        setNewProfCro('');
        flash(`Profissional ${data.profissional.nome} salvo! ${data.mensagem || ''}`);
        await carregarDadosGlobais();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleUploadArquivo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedPac) return;
    if (file.size > 15 * 1024 * 1024) {
      flash('Arquivo excede 15 MB.');
      return;
    }
    setSaving(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => {
          const s = String(r.result || '');
          resolve(s.includes(',') ? s.split(',')[1] : s);
        };
        r.onerror = reject;
        r.readAsDataURL(file);
      });
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'salvar_arquivo',
          cpf: selectedPac.cpf,
          pasta: pastaAtiva,
          nome_arquivo: file.name,
          base64,
          mimetype: file.type || 'application/octet-stream',
          observacao: arqObs,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setArqObs('');
        flash(`Arquivo "${file.name}" salvo em ${pastaAtiva}!`);
        await abrirPaciente(selectedPac.cpf);
      } else {
        flash(data.erro || 'Erro ao enviar arquivo.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleExcluirArquivo = async (arqId: string) => {
    if (!selectedPac) return;
    const res = await fetch('/api/clinica', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'excluir_arquivo', cpf: selectedPac.cpf, arquivo_id: arqId }),
    });
    if (res.ok) {
      flash('Arquivo removido.');
      await abrirPaciente(selectedPac.cpf);
    }
  };

  const handleRegistrarRecebimento = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPac || !recValor) return;
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'registrar_recebimento',
          cpf: selectedPac.cpf,
          valor: Number(recValor),
          forma_pagamento: recForma,
          profissional_id: recProfId,
          descricao: recDesc,
          comissao_pct: Number(recComissao || 40),
          emitir_recibo_ir: recIr,
          status: 'PAGO',
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setRecValor('');
        flash(`Recebimento #${data.recebimento.numero} (${formatBRL(data.recebimento.valor)}) registrado!`);
        await abrirPaciente(selectedPac.cpf);
        await carregarDadosGlobais();
      } else {
        flash(data.erro || 'Erro ao registrar recebimento.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleQuitarRepasses = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'quitar_repasses' }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        flash(`Repasses quitados: ${data.quitados} lançamento(s) (${formatBRL(data.total_quitado)})!`);
        await carregarDadosGlobais();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRegistrarDespesaDentista = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!despDesc.trim() || !despValor) return;
    setSaving(true);
    try {
      const res = await fetch('/api/clinica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'registrar_despesa_dentista',
          profissional_id: 'dr_rafael',
          descricao: despDesc,
          valor: Number(despValor),
        }),
      });
      if (res.ok) {
        setDespDesc('');
        setDespValor('');
        flash('Despesa de dentista lançada no fechamento.');
        await carregarDadosGlobais();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleExportarIRCsv = () => {
    if (!relatorioIR) return;
    const rows = [
      ['Recibo', 'Data', 'Paciente', 'CPF', 'Descricao', 'FormaPagamento', 'Valor'],
      ...relatorioIR.recibos_ir.map((r) => [
        r.numero_recibo,
        r.data_br,
        r.paciente_nome,
        r.cpf_paciente,
        r.descricao,
        r.forma_pagamento,
        String(r.valor),
      ]),
    ];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `clinica_ir_${relatorioIR.ano}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!isOpen) return null;

  const subtotalOrc = orcItens.reduce((acc, i) => acc + i.valor, 0);
  const totalOrc = Math.max(0, subtotalOrc - Number(orcDesconto || 0));

  return (
    <div
      style={dragStyle}
      data-hud-panel="clinica"
      {...dragHandlers}
      title="Arraste pela barra superior para mover · Puxe qualquer borda ou canto para aumentar ou diminuir"
      className={cn(
        'pointer-events-auto fixed top-10 left-1/2 z-40 w-[96vw] max-w-[1000px] -translate-x-1/2 rounded-2xl border border-cyan-500/35 bg-zinc-950/95 text-zinc-100 shadow-[0_24px_70px_rgba(0,0,0,0.9)] backdrop-blur-xl transition-shadow',
        (isDragging || isResizingEdge) && 'ring-2 ring-cyan-400/75 border-cyan-400/75'
      )}
    >
      {/* Header arrastável */}
      <div
        data-drag-handle="true"
        className="border-b border-cyan-500/20 px-4 py-2.5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-500/15 text-cyan-300">
              <Stethoscope className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-bold tracking-wider uppercase text-cyan-300">
                Clínica Odontológica • Jarvis Pro
                <span className="rounded-full bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                  Completo (5 Fases)
                </span>
              </div>
              <p className="truncate text-[11px] text-zinc-400">
                {resumo.total_pacientes} paciente(s) • {agendamentos.length} consulta(s) • Orçamentos aprovados: {formatBRL(kpis.valor_aprovado)} ({kpis.conversao_pct}% conv.)
              </p>
            </div>
          </div>

          <PanelHeaderControls
            minimized={minimized}
            onToggleMinimize={toggleMinimized}
            onClose={onClose}
          />
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5" data-no-drag="true">
          <button
            type="button"
            onClick={() => setRightMode(rightMode === 'financeiro' ? 'ficha' : 'financeiro')}
            className={cn(
              'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer',
              rightMode === 'financeiro'
                ? 'border-amber-400/70 bg-amber-500/25 text-amber-200'
                : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-amber-500/40'
            )}
          >
            <Wallet className="size-3.5" />
            Financeiro &amp; IR
          </button>
          <button
            type="button"
            onClick={() => setRightMode(rightMode === 'agenda' ? 'ficha' : 'agenda')}
            className={cn(
              'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer',
              rightMode === 'agenda'
                ? 'border-teal-400/70 bg-teal-500/25 text-teal-200'
                : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-teal-500/40'
            )}
          >
            <Calendar className="size-3.5" />
            Agenda ({agendamentos.length})
          </button>
          <button
            type="button"
            onClick={() => setRightMode(rightMode === 'catalogo' ? 'ficha' : 'catalogo')}
            className={cn(
              'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer',
              rightMode === 'catalogo'
                ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-cyan-500/40'
            )}
          >
            <Layers className="size-3.5" />
            Procedimentos ({procedimentos.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setPreModalOpen(true);
              void carregarPrecadastros();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
          >
            <Link2 className="size-3.5" />
            Link Pré-Cadastro
          </button>
          <button
            type="button"
            onClick={() => {
              setRightMode('novo');
              setSelectedPac(null);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
          >
            <UserPlus className="size-3.5" />
            Novo CPF
          </button>
        </div>
      </div>

      {!minimized && (
        <div className="flex min-h-0 flex-1 flex-col p-3" data-no-drag="true">
          <div className="grid min-h-[530px] flex-1 grid-cols-1 gap-3 md:grid-cols-[270px_1fr]">
            {/* Coluna Esquerda: Pacientes */}
            <div className="flex min-h-0 flex-col rounded-xl border border-zinc-800/90 bg-zinc-900/55 p-2.5">
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-zinc-500" />
                <input
                  value={buscaTermo}
                  onChange={(e) => setBuscaTermo(e.target.value)}
                  placeholder="Nome, CPF, #ID ou Tel..."
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950/85 py-1.5 pr-2.5 pl-8 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-cyan-500/60 focus:outline-none"
                />
              </div>

              <div className="mb-2 flex flex-wrap gap-1">
                {(
                  [
                    ['todos', 'Todos'],
                    ['nome', 'Nome'],
                    ['cpf', 'CPF'],
                    ['codigo', '#ID'],
                    ['telefone', 'Tel'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setBuscaCriterio(id)}
                    className={cn(
                      'rounded-md px-2 py-0.5 text-[10px] font-semibold transition cursor-pointer',
                      buscaCriterio === id
                        ? 'bg-cyan-500/25 text-cyan-200'
                        : 'bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex-1 space-y-1 overflow-y-auto pr-1">
                {pacientes.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-xs text-zinc-500">
                    <Users className="size-7 text-zinc-600" />
                    <p>Nenhum paciente cadastrado.</p>
                    <button
                      type="button"
                      onClick={() => setRightMode('novo')}
                      className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/15 px-2.5 py-1 text-[11px] text-cyan-200 cursor-pointer"
                    >
                      <Plus className="size-3" />
                      Cadastrar CPF
                    </button>
                  </div>
                ) : (
                  pacientes.map((p) => (
                    <button
                      key={p.cpf}
                      type="button"
                      onClick={() => abrirPaciente(p.cpf)}
                      className={cn(
                        'w-full rounded-lg border px-2.5 py-2 text-left transition cursor-pointer',
                        selectedPac?.cpf === p.cpf && rightMode === 'ficha'
                          ? 'border-cyan-500/50 bg-cyan-500/15'
                          : 'border-transparent bg-zinc-950/50 hover:border-zinc-800 hover:bg-zinc-900'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-zinc-100">
                          {p.nome}
                        </span>
                        <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                          #{p.codigo}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between text-[10px] text-zinc-400">
                        <span className="font-mono">{p.cpf_formatado}</span>
                        <span className="truncate">{p.telefone || 'Sem tel.'}</span>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Coluna Direita */}
            <div className="flex min-h-0 flex-col rounded-xl border border-zinc-800/90 bg-zinc-900/55">
              {rightMode === 'financeiro' ? (
                <div className="flex min-h-0 flex-1 flex-col space-y-3 overflow-y-auto p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-2">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-amber-300">
                      <Wallet className="size-4" />
                      Financeiro, Repasses &amp; Imposto de Renda
                    </h3>
                    <div className="flex gap-1 rounded-lg bg-zinc-950 p-1">
                      <button
                        type="button"
                        onClick={() => setFinTab('fechamento')}
                        className={cn(
                          'rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer',
                          finTab === 'fechamento' ? 'bg-amber-500/25 text-amber-200' : 'text-zinc-400'
                        )}
                      >
                        Fechamento &amp; Repasses
                      </button>
                      <button
                        type="button"
                        onClick={() => setFinTab('ir')}
                        className={cn(
                          'rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer',
                          finTab === 'ir' ? 'bg-emerald-500/25 text-emerald-200' : 'text-zinc-400'
                        )}
                      >
                        Imposto de Renda ({relatorioIR?.ano || ''})
                      </button>
                    </div>
                  </div>

                  {finTab === 'fechamento' && fechamento && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5">
                          <div className="text-[10px] text-emerald-300">Recebido no mês</div>
                          <div className="text-sm font-bold text-emerald-200">{formatBRL(fechamento.total_recebido)}</div>
                        </div>
                        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5">
                          <div className="text-[10px] text-amber-300">Repasse Líquido a Pagar</div>
                          <div className="text-sm font-bold text-amber-200">{formatBRL(fechamento.repasse_liquido_a_pagar)}</div>
                        </div>
                        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-2.5">
                          <div className="text-[10px] text-cyan-300">Repasses Já Pagos</div>
                          <div className="text-sm font-bold text-cyan-200">{formatBRL(fechamento.repasse_pago)}</div>
                        </div>
                        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5">
                          <div className="text-[10px] text-rose-300">Despesas Dentistas</div>
                          <div className="text-sm font-bold text-rose-200">{formatBRL(fechamento.despesas_dentistas)}</div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5">
                        <form onSubmit={handleRegistrarDespesaDentista} className="flex flex-wrap items-center gap-2">
                          <input
                            value={despDesc}
                            onChange={(e) => setDespDesc(e.target.value)}
                            placeholder="Despesa/Lab. dentista"
                            className="w-40 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                          />
                          <input
                            type="number"
                            step="0.01"
                            value={despValor}
                            onChange={(e) => setDespValor(e.target.value)}
                            placeholder="Valor R$"
                            className="w-24 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                          />
                          <button
                            type="submit"
                            className="rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-200 cursor-pointer"
                          >
                            + Despesa
                          </button>
                        </form>
                        <button
                          type="button"
                          onClick={handleQuitarRepasses}
                          disabled={saving || fechamento.repasse_bruto_a_pagar <= 0}
                          className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer"
                        >
                          Quitar Repasses do Mês
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        {fechamento.recebimentos.map((r) => (
                          <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs">
                            <div>
                              <b>{r.paciente_nome}</b> • {r.descricao} ({r.forma_pagamento})
                              <div className="text-[10px] text-zinc-500">{r.data_br} • {r.profissional_nome} ({r.comissao_pct}%)</div>
                            </div>
                            <div className="text-right font-mono">
                              <div className="font-bold text-emerald-300">{formatBRL(r.valor)}</div>
                              <div className="text-[10px] text-amber-300">
                                Repasse: {formatBRL(r.valor_repasse)} ({r.repasse_pago ? 'PAGO' : 'A PAGAR'})
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {finTab === 'ir' && relatorioIR && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-3 gap-2">
                        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5">
                          <div className="text-[10px] text-emerald-300">Receita Bruta ({relatorioIR.ano})</div>
                          <div className="text-sm font-bold text-emerald-200">{formatBRL(relatorioIR.total_receita_anual)}</div>
                        </div>
                        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-2.5">
                          <div className="text-[10px] text-cyan-300">Repasses Pagos</div>
                          <div className="text-sm font-bold text-cyan-200">{formatBRL(relatorioIR.total_repasses_pagos)}</div>
                        </div>
                        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5">
                          <div className="text-[10px] text-amber-300">Base Líquida IR</div>
                          <div className="text-sm font-bold text-amber-200">{formatBRL(relatorioIR.base_liquida_anual)}</div>
                        </div>
                      </div>

                      <div className="flex justify-between items-center">
                        <span className="text-xs font-semibold text-zinc-300">
                          Recibos emitidos com CPF do paciente ({relatorioIR.recibos_ir.length})
                        </span>
                        <button
                          type="button"
                          onClick={handleExportarIRCsv}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                        >
                          <Download className="size-3.5" />
                          Exportar CSV (Contador)
                        </button>
                      </div>

                      <div className="space-y-1">
                        {relatorioIR.recibos_ir.map((rec) => (
                          <div key={rec.numero_recibo} className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-1.5 text-xs">
                            <div>
                              <b className="font-mono text-emerald-300">{rec.numero_recibo}</b> • {rec.paciente_nome} ({rec.cpf_paciente})
                              <div className="text-[10px] text-zinc-500">{rec.data_br} • {rec.descricao}</div>
                            </div>
                            <span className="font-mono font-bold text-zinc-100">{formatBRL(rec.valor)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : rightMode === 'agenda' ? (
                <div className="flex min-h-0 flex-1 flex-col space-y-2.5 overflow-y-auto p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-2">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-teal-300">
                      <Calendar className="size-4" />
                      Agendas Google por Dentista + WhatsApp
                    </h3>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={agFiltroProf}
                        onChange={(e) => setAgFiltroProf(e.target.value)}
                        className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
                      >
                        <option value="">Todos os dentistas</option>
                        {profissionais.map((pr) => (
                          <option key={pr.id} value={pr.id}>{pr.nome}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={handleConfirmarAmanha}
                        disabled={saving}
                        title="Enviar confirmação no WhatsApp para todos os agendados de amanhã"
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/20 px-2.5 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/30 cursor-pointer"
                      >
                        <MessageCircle className="size-3.5" />
                        Confirmar Amanhã
                      </button>
                    </div>
                  </div>

                  {/* Novo Agendamento */}
                  <form
                    onSubmit={handleAgendarConsulta}
                    className="grid grid-cols-1 gap-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5 sm:grid-cols-6"
                  >
                    <select
                      value={agPacCpf || selectedPac?.cpf || ''}
                      onChange={(e) => setAgPacCpf(e.target.value)}
                      className="sm:col-span-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                    >
                      <option value="">Selecione o paciente...</option>
                      {pacientes.map((p) => (
                        <option key={p.cpf} value={p.cpf}>
                          #{p.codigo} {p.nome}
                        </option>
                      ))}
                    </select>
                    <select
                      value={agProfId}
                      onChange={(e) => setAgProfId(e.target.value)}
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                    >
                      {profissionais.map((pr) => (
                        <option key={pr.id} value={pr.id}>{pr.nome}</option>
                      ))}
                    </select>
                    <input
                      type="datetime-local"
                      required
                      value={agDataHora}
                      onChange={(e) => setAgDataHora(e.target.value)}
                      className="sm:col-span-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                    />
                    <input
                      type="number"
                      value={agDuracao}
                      onChange={(e) => setAgDuracao(e.target.value)}
                      placeholder="Min"
                      title="Duração em minutos"
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                    />
                    <input
                      value={agProc}
                      onChange={(e) => setAgProc(e.target.value)}
                      placeholder="Procedimento"
                      className="sm:col-span-3 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                    />
                    <label className="sm:col-span-2 flex items-center gap-1.5 text-[11px] text-zinc-300">
                      <input
                        type="checkbox"
                        checked={agEnviarWa}
                        onChange={(e) => setAgEnviarWa(e.target.checked)}
                      />
                      Avisar no WhatsApp
                    </label>
                    <button
                      type="submit"
                      disabled={saving}
                      className="rounded-lg bg-teal-500 px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-teal-400 cursor-pointer"
                    >
                      + Agendar
                    </button>
                  </form>

                  {/* Novo Dentista / Agenda Google */}
                  <form onSubmit={handleCriarProfissional} className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/40 px-2.5 py-1.5">
                    <span className="text-[11px] font-semibold text-zinc-400">Nova Agenda Google (Dentista):</span>
                    <input
                      value={newProfNome}
                      onChange={(e) => setNewProfNome(e.target.value)}
                      placeholder="Dr(a). Nome"
                      className="flex-1 min-w-[140px] rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                    />
                    <input
                      value={newProfCro}
                      onChange={(e) => setNewProfCro(e.target.value)}
                      placeholder="CRO"
                      className="w-24 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                    />
                    <button
                      type="submit"
                      disabled={saving}
                      className="rounded border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                    >
                      Criar Agenda
                    </button>
                  </form>

                  {/* Lista de Consultas */}
                  <div className="space-y-1.5">
                    {agendamentos.length === 0 ? (
                      <p className="py-8 text-center text-xs text-zinc-500">
                        Nenhuma consulta agendada ainda.
                      </p>
                    ) : (
                      agendamentos.map((ag) => (
                        <div
                          key={ag.id}
                          className={cn(
                            'rounded-xl border p-2.5 text-xs transition',
                            statusAgendaClass(ag.status)
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Clock className="size-3.5 shrink-0" />
                              <b>{ag.data_br} {ag.hora_inicio}–{ag.hora_fim}</b>
                              <span>• {ag.paciente_nome} (#{ag.paciente_codigo})</span>
                            </div>
                            <span className="rounded-full bg-black/30 px-2 py-0.5 text-[10px] font-bold">
                              {ag.status}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] opacity-90">
                            <span>{ag.profissional_nome} • {ag.procedimento}</span>
                            <div className="flex flex-wrap gap-1">
                              {(['CONFIRMADA', 'AGUARDANDO', 'ATENDIDA', 'CANCELADA', 'FALTOU'] as const).map((st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() => handleStatusConsulta(ag.id, st)}
                                  className="rounded border border-white/15 bg-black/25 px-1.5 py-0.5 text-[10px] hover:bg-black/50 cursor-pointer"
                                >
                                  {st}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : rightMode === 'catalogo' ? (
                <div className="flex min-h-0 flex-1 flex-col p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-2">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-emerald-300">
                      <Layers className="size-4" />
                      Tabela de Procedimentos por Área
                    </h3>
                    <select
                      value={catAreaFiltro}
                      onChange={(e) => setCatAreaFiltro(e.target.value)}
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
                    >
                      <option value="">Todas as áreas ({areas.length})</option>
                      {areas.map((a) => (
                        <option key={a} value={a}>{a}</option>
                      ))}
                    </select>
                  </div>

                  {/* Novo procedimento */}
                  <form
                    onSubmit={handleSalvarNovoProcedimento}
                    className="mb-3 grid grid-cols-1 gap-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5 sm:grid-cols-[130px_1fr_95px_75px_auto]"
                  >
                    <input
                      value={newProcArea}
                      onChange={(e) => setNewProcArea(e.target.value)}
                      placeholder="Área"
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                    />
                    <input
                      required
                      value={newProcNome}
                      onChange={(e) => setNewProcNome(e.target.value)}
                      placeholder="Nome do procedimento"
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                    />
                    <input
                      type="number"
                      step="0.01"
                      value={newProcValor}
                      onChange={(e) => setNewProcValor(e.target.value)}
                      placeholder="Valor R$"
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                    />
                    <input
                      type="number"
                      value={newProcComissao}
                      onChange={(e) => setNewProcComissao(e.target.value)}
                      placeholder="% Rep."
                      title="Percentual padrão de repasse"
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                    />
                    <button
                      type="submit"
                      disabled={saving}
                      className="rounded-lg bg-emerald-500 px-3 py-1 text-xs font-bold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
                    >
                      + Salvar
                    </button>
                  </form>

                  <div className="flex-1 space-y-1 overflow-y-auto pr-1">
                    {procedimentos
                      .filter((p) => !catAreaFiltro || p.area === catAreaFiltro)
                      .map((p) => (
                        <div
                          key={p.id}
                          className="flex items-center justify-between rounded-lg border border-zinc-800/80 bg-zinc-950/60 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="mr-2 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300">
                              {p.area}
                            </span>
                            <span className="font-medium text-zinc-100">{p.nome}</span>
                          </div>
                          <div className="shrink-0 text-right font-mono">
                            <span className="font-bold text-emerald-300">{formatBRL(p.valor_padrao)}</span>
                            <span className="ml-2 text-[10px] text-zinc-500">({p.comissao_pct}%)</span>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              ) : rightMode === 'novo' ? (
                <form onSubmit={handleSalvarPaciente} className="flex-1 space-y-3 overflow-y-auto p-4">
                  <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-cyan-300">
                      <UserPlus className="size-4" />
                      Cadastro de Paciente (ID = CPF)
                    </h3>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-zinc-300">
                      CPF (Chave Única) *
                    </label>
                    <div className="flex gap-2">
                      <input
                        required
                        value={cpfInput}
                        onChange={(e) => {
                          const masked = maskCpfInput(e.target.value);
                          setCpfInput(masked);
                          if (masked.replace(/\D+/g, '').length === 11) {
                            handleConsultarCpf(masked);
                          } else {
                            setCpfStatus(null);
                          }
                        }}
                        placeholder="000.000.000-00"
                        className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 focus:border-cyan-500/60 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleConsultarCpf()}
                        className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                      >
                        <ShieldCheck className="size-3.5" />
                        Validar CPF
                      </button>
                    </div>
                    {cpfStatus && (
                      <div
                        className={cn(
                          'mt-1.5 flex items-center gap-1.5 text-[11px]',
                          cpfStatus.valido ? 'text-emerald-300' : 'text-rose-400'
                        )}
                      >
                        {cpfStatus.valido ? (
                          <CheckCircle2 className="size-3.5 shrink-0" />
                        ) : (
                          <XCircle className="size-3.5 shrink-0" />
                        )}
                        <span>{cpfStatus.mensagem}</span>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-semibold text-zinc-300">
                        Nome Completo *
                      </label>
                      <input
                        required
                        value={nomeInput}
                        onChange={(e) => setNomeInput(e.target.value)}
                        placeholder="Nome oficial do paciente"
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-cyan-500/60 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-zinc-300">
                        WhatsApp / Telefone
                      </label>
                      <input
                        value={telInput}
                        onChange={(e) => setTelInput(e.target.value)}
                        placeholder="(11) 99999-9999"
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-cyan-500/60 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-zinc-300">
                        Data de Nascimento
                      </label>
                      <input
                        value={nascInput}
                        onChange={(e) => setNascInput(e.target.value)}
                        placeholder="DD/MM/AAAA"
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-cyan-500/60 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-zinc-300">
                        Convênio
                      </label>
                      <input
                        value={convenioInput}
                        onChange={(e) => setConvenioInput(e.target.value)}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-cyan-500/60 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-zinc-300">
                        Endereço
                      </label>
                      <input
                        value={endInput}
                        onChange={(e) => setEndInput(e.target.value)}
                        placeholder="Rua, número, bairro"
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-cyan-500/60 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setRightMode('ficha')}
                      className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="rounded-lg bg-cyan-500 px-4 py-1.5 text-xs font-bold text-zinc-950 hover:bg-cyan-400 disabled:opacity-50 cursor-pointer"
                    >
                      {saving ? 'Salvando...' : 'Salvar Paciente'}
                    </button>
                  </div>
                </form>
              ) : !selectedPac ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-zinc-400">
                  <Stethoscope className="size-10 text-cyan-400/45" />
                  <p className="text-sm font-semibold text-zinc-200">
                    Selecione um paciente ou cadastre pelo CPF
                  </p>
                  <p className="max-w-sm text-xs text-zinc-500">
                    Acesse Prontuário em Folha Contínua, Odontograma FDI, Orçamentos e Catálogo de Procedimentos por Área.
                  </p>
                </div>
              ) : (
                <>
                  {/* Topo da Ficha do Paciente */}
                  <div className="border-b border-zinc-800 px-4 py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-zinc-100">{selectedPac.nome}</span>
                          <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 font-mono text-[11px] font-bold text-cyan-300">
                            #{selectedPac.codigo}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-400">
                          CPF: <span className="font-mono text-zinc-300">{selectedPac.cpf_formatado}</span>
                          {selectedPac.telefone ? ` • Tel: ${selectedPac.telefone}` : ''}
                          {selectedPac.convenio ? ` • ${selectedPac.convenio}` : ''}
                        </p>
                      </div>
                    </div>

                    {/* Abas da Ficha */}
                    <div className="mt-2.5 flex flex-wrap gap-1">
                      {(
                        [
                          ['prontuario', 'Prontuário (Folha Contínua)', ClipboardList],
                          ['odontograma', 'Odontograma FDI', Layers],
                          ['orcamentos', `Orçamentos (${orcamentos.length})`, BadgeDollarSign],
                          ['arquivos', `Arquivos RX/Fotos (${arquivosPac.length})`, ImageIcon],
                          ['financeiro', `Pagamentos (${recebimentosPac.length})`, Wallet],
                          ['anamnese', 'Anamnese', FileText],
                          ['dados', 'Dados', UserCheck],
                        ] as const
                      ).map(([id, label, Icon]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setFichaTab(id)}
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer',
                            fichaTab === id
                              ? 'bg-cyan-500/25 text-cyan-200'
                              : 'bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
                          )}
                        >
                          <Icon className="size-3.5" />
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* ABA: PRONTUÁRIO (FOLHA CONTÍNUA) */}
                  {fichaTab === 'prontuario' && (
                    <div className="flex min-h-0 flex-1 flex-col">
                      <form
                        onSubmit={handleRegistrarProntuario}
                        className="space-y-2 border-b border-zinc-800 bg-zinc-950/40 p-3"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={autorPerfil}
                            onChange={(e) => {
                              const p = e.target.value as 'Dentista' | 'Secretária';
                              setAutorPerfil(p);
                              setAutorNome(p === 'Dentista' ? 'Dr. Rafael Muniz' : 'Secretária');
                            }}
                            className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] font-semibold text-cyan-200"
                          >
                            <option value="Dentista">Dentista</option>
                            <option value="Secretária">Secretária</option>
                          </select>
                          <input
                            value={autorNome}
                            onChange={(e) => setAutorNome(e.target.value)}
                            placeholder="Quem escreve"
                            className="w-36 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200"
                          />
                          <select
                            value={regTipo}
                            onChange={(e) => setRegTipo(e.target.value as typeof regTipo)}
                            className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200"
                          >
                            <option value="evolucao">Evolução Clínica</option>
                            <option value="nota">Nota</option>
                            <option value="contato">Contato</option>
                            <option value="whatsapp">WhatsApp</option>
                          </select>
                          <input
                            value={regProc}
                            onChange={(e) => setRegProc(e.target.value)}
                            placeholder="Dente / Procedimento"
                            className="min-w-[140px] flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200"
                          />
                        </div>
                        <div className="flex gap-2">
                          <textarea
                            rows={2}
                            value={regTexto}
                            onChange={(e) => setRegTexto(e.target.value)}
                            placeholder="Escreva a evolução clínica ou anotação contínua..."
                            className="flex-1 resize-none rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-cyan-500/60 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={saving || !regTexto.trim()}
                            className="self-end rounded-lg bg-cyan-500 px-3 py-2 text-xs font-bold text-zinc-950 hover:bg-cyan-400 disabled:opacity-40 cursor-pointer"
                          >
                            Registrar
                          </button>
                        </div>
                      </form>

                      <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
                        {prontuario.length === 0 ? (
                          <p className="py-10 text-center text-xs text-zinc-500">
                            Prontuário em branco. Adicione o primeiro registro acima!
                          </p>
                        ) : (
                          prontuario.map((item) => (
                            <div
                              key={item.id}
                              className="rounded-xl border border-zinc-800/90 bg-zinc-950/70 p-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/70 pb-1.5">
                                <div className="text-[11px] font-bold text-cyan-300">
                                  {item.data_hora_br}
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={cn(
                                      'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                                      item.autor_perfil === 'Secretária'
                                        ? 'bg-amber-500/20 text-amber-300'
                                        : 'bg-cyan-500/20 text-cyan-200'
                                    )}
                                  >
                                    {item.autor_perfil}: {item.autor_nome}
                                  </span>
                                  <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] uppercase text-zinc-300">
                                    {item.tipo}
                                  </span>
                                </div>
                              </div>
                              {item.procedimento && (
                                <div className="mt-1.5 text-[11px] font-semibold text-emerald-300">
                                  Procedimento/Região: {item.procedimento}
                                </div>
                              )}
                              <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-zinc-100">
                                {item.texto}
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {/* ABA: ODONTOGRAMA FDI */}
                  {fichaTab === 'odontograma' && (
                    <div className="flex-1 space-y-3 overflow-y-auto p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                        <span>Clique em um dente FDI ou região para marcar status clínico:</span>
                        <div className="flex flex-wrap gap-1.5">
                          <span className="rounded border border-amber-400/70 bg-amber-500/25 px-1.5 py-0.5 text-amber-200">A fazer</span>
                          <span className="rounded border border-cyan-400/70 bg-cyan-500/25 px-1.5 py-0.5 text-cyan-200">Em tratamento</span>
                          <span className="rounded border border-emerald-400/70 bg-emerald-500/25 px-1.5 py-0.5 text-emerald-200">Finalizado</span>
                          <span className="rounded border border-violet-400/70 bg-violet-500/25 px-1.5 py-0.5 text-violet-200">Implante</span>
                        </div>
                      </div>

                      {/* Regiões Gerais */}
                      <div className="flex flex-wrap gap-1.5">
                        {['Boca toda (arcadas)', 'Arcada Superior', 'Arcada Inferior'].map((reg) => (
                          <button
                            key={reg}
                            type="button"
                            onClick={() => {
                              setDenteSel(reg);
                              setOrcDenteRegiao(reg);
                            }}
                            className={cn(
                              'rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer',
                              denteSel === reg
                                ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                                : denteBadgeClass(odontograma[reg]?.status)
                            )}
                          >
                            {reg}
                          </button>
                        ))}
                      </div>

                      {/* Arcada Superior */}
                      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5">
                        <div className="mb-1.5 text-[10px] font-semibold uppercase text-zinc-400">
                          Arcada Superior (18–11 | 21–28)
                        </div>
                        <div className="grid grid-cols-8 gap-1 sm:grid-cols-16">
                          {[...Q_SUP_DIR, ...Q_SUP_ESQ].map((d) => (
                            <button
                              key={d}
                              type="button"
                              title={odontograma[d] ? `${d}: ${odontograma[d].status} - ${odontograma[d].nota}` : `Dente ${d}`}
                              onClick={() => {
                                setDenteSel(d);
                                setOrcDenteRegiao(d);
                                setDenteStatus(odontograma[d]?.status || 'A fazer');
                                setDenteNota(odontograma[d]?.nota || '');
                              }}
                              className={cn(
                                'rounded-md border py-1.5 text-center font-mono text-[11px] font-bold transition cursor-pointer',
                                denteSel === d && 'ring-2 ring-cyan-400',
                                denteBadgeClass(odontograma[d]?.status)
                              )}
                            >
                              {d}
                            </button>
                          ))}
                        </div>

                        <div className="mt-3 mb-1.5 text-[10px] font-semibold uppercase text-zinc-400">
                          Arcada Inferior (48–41 | 31–38)
                        </div>
                        <div className="grid grid-cols-8 gap-1 sm:grid-cols-16">
                          {[...Q_INF_DIR, ...Q_INF_ESQ].map((d) => (
                            <button
                              key={d}
                              type="button"
                              title={odontograma[d] ? `${d}: ${odontograma[d].status} - ${odontograma[d].nota}` : `Dente ${d}`}
                              onClick={() => {
                                setDenteSel(d);
                                setOrcDenteRegiao(d);
                                setDenteStatus(odontograma[d]?.status || 'A fazer');
                                setDenteNota(odontograma[d]?.nota || '');
                              }}
                              className={cn(
                                'rounded-md border py-1.5 text-center font-mono text-[11px] font-bold transition cursor-pointer',
                                denteSel === d && 'ring-2 ring-cyan-400',
                                denteBadgeClass(odontograma[d]?.status)
                              )}
                            >
                              {d}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Editor do dente selecionado */}
                      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5">
                        <span className="rounded bg-cyan-500/20 px-2 py-1 font-mono text-xs font-bold text-cyan-200">
                          {denteSel}
                        </span>
                        <select
                          value={denteStatus}
                          onChange={(e) => setDenteStatus(e.target.value)}
                          className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                        >
                          <option value="A fazer">A fazer</option>
                          <option value="Em tratamento">Em tratamento</option>
                          <option value="Finalizado">Finalizado</option>
                          <option value="Implante">Implante</option>
                          <option value="Ausente">Ausente</option>
                          <option value="Sadio">Sadio (Limpar)</option>
                        </select>
                        <input
                          value={denteNota}
                          onChange={(e) => setDenteNota(e.target.value)}
                          placeholder="Nota / procedimento no dente..."
                          className="min-w-[160px] flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-100"
                        />
                        <button
                          type="button"
                          onClick={handleSalvarDente}
                          disabled={saving}
                          className="rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-cyan-400 cursor-pointer"
                        >
                          Aplicar
                        </button>
                      </div>
                    </div>
                  )}

                  {/* ABA: ORÇAMENTOS */}
                  {fichaTab === 'orcamentos' && (
                    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 space-y-3">
                      {/* Montador de novo orçamento */}
                      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                            <FileSpreadsheet className="size-3.5" />
                            Novo Orçamento
                          </span>
                          <span className="text-[11px] text-zinc-400">
                            Total parcial: <b className="text-emerald-300">{formatBRL(totalOrc)}</b>
                          </span>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[130px_1fr_95px_90px_auto]">
                          <select
                            value={orcAreaFiltro}
                            onChange={(e) => setOrcAreaFiltro(e.target.value)}
                            className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-200"
                          >
                            <option value="">Todas Áreas</option>
                            {areas.map((a) => (
                              <option key={a} value={a}>{a}</option>
                            ))}
                          </select>
                          <select
                            value={orcProcSelId}
                            onChange={(e) => {
                              const id = e.target.value;
                              setOrcProcSelId(id);
                              const found = procedimentos.find((p) => p.id === id);
                              if (found) setOrcValorItem(String(found.valor_padrao));
                            }}
                            className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                          >
                            {procsFiltradosOrc.map((p) => (
                              <option key={p.id} value={p.id}>
                                [{p.area}] {p.nome}
                              </option>
                            ))}
                          </select>
                          <input
                            value={orcDenteRegiao}
                            onChange={(e) => setOrcDenteRegiao(e.target.value)}
                            placeholder="Dente/Reg."
                            className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                          />
                          <input
                            type="number"
                            step="0.01"
                            value={orcValorItem}
                            onChange={(e) => setOrcValorItem(e.target.value)}
                            placeholder="R$"
                            className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                          />
                          <button
                            type="button"
                            onClick={handleAddItemOrcamento}
                            className="rounded-lg border border-emerald-500/40 bg-emerald-500/20 px-2.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/30 cursor-pointer"
                          >
                            + Item
                          </button>
                        </div>

                        {orcItens.length > 0 && (
                          <div className="space-y-1.5 border-t border-zinc-800 pt-2">
                            {orcItens.map((it, idx) => (
                              <div
                                key={`${it.procedimento}-${idx}`}
                                className="flex items-center justify-between rounded bg-zinc-900/90 px-2.5 py-1 text-xs"
                              >
                                <span>
                                  <b className="text-cyan-300">{it.dente_regiao}</b> • [{it.area}] {it.procedimento}
                                </span>
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-emerald-300">{formatBRL(it.valor)}</span>
                                  <button
                                    type="button"
                                    onClick={() => setOrcItens((prev) => prev.filter((_, i) => i !== idx))}
                                    className="text-rose-400 hover:text-rose-300 cursor-pointer"
                                  >
                                    <Trash2 className="size-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))}
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <div className="flex items-center gap-2">
                                <input
                                  type="number"
                                  step="0.01"
                                  value={orcDesconto}
                                  onChange={(e) => setOrcDesconto(e.target.value)}
                                  placeholder="Desconto R$"
                                  className="w-28 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                                />
                                <input
                                  value={orcObs}
                                  onChange={(e) => setOrcObs(e.target.value)}
                                  placeholder="Observação / condição de pagamento"
                                  className="w-48 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                                />
                              </div>
                              <button
                                type="button"
                                onClick={handleCriarOrcamento}
                                disabled={saving}
                                className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
                              >
                                Gerar Orçamento ({formatBRL(totalOrc)})
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Lista de Orçamentos */}
                      <div className="space-y-2">
                        {orcamentos.length === 0 ? (
                          <p className="py-6 text-center text-xs text-zinc-500">
                            Nenhum orçamento gerado para este paciente ainda.
                          </p>
                        ) : (
                          orcamentos.map((o) => (
                            <div
                              key={o.id}
                              className="rounded-xl border border-zinc-800 bg-zinc-950/75 p-3 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-1.5">
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-zinc-100">Orçamento #{o.numero}</span>
                                  <span
                                    className={cn(
                                      'rounded-full px-2 py-0.5 text-[10px] font-bold',
                                      o.status === 'APROVADO'
                                        ? 'bg-emerald-500/20 text-emerald-300'
                                        : o.status === 'CANCELADO'
                                          ? 'bg-rose-500/20 text-rose-300'
                                          : 'bg-amber-500/20 text-amber-300'
                                    )}
                                  >
                                    {o.status}
                                  </span>
                                  <span className="text-[10px] text-zinc-500">{o.data_hora_br}</span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-bold text-emerald-300">
                                    {formatBRL(o.total)}
                                  </span>
                                  {o.status === 'PENDENTE' && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => handleStatusOrcamento(o.id, 'APROVADO')}
                                        title="Aprovar Orçamento"
                                        className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/35 cursor-pointer"
                                      >
                                        <Check className="size-3" />
                                        Aprovar
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleStatusOrcamento(o.id, 'CANCELADO')}
                                        title="Cancelar Orçamento"
                                        className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/35 cursor-pointer"
                                      >
                                        <X className="size-3" />
                                        Cancelar
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                              <div className="mt-2 space-y-1">
                                {o.itens.map((it, i) => (
                                  <div key={i} className="flex justify-between text-[11px] text-zinc-300">
                                    <span>
                                      <b className="text-cyan-300">{it.dente_regiao}</b> • [{it.area}] {it.procedimento}
                                    </span>
                                    <span className="font-mono text-zinc-400">{formatBRL(it.valor)}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {/* ABA: ANAMNESE */}
                  {fichaTab === 'anamnese' && (
                    <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
                      {(
                        [
                          ['queixa_principal', 'Queixa Principal'],
                          ['alergias', 'Alergias (medicamentos, látex, anestésicos)'],
                          ['medicamentos', 'Medicamentos em uso contínuo'],
                          ['condicoes', 'Condições sistêmicas (hipertensão, diabetes, etc.)'],
                          ['observacoes', 'Observações gerais de anamnese'],
                        ] as const
                      ).map(([field, label]) => (
                        <div key={field}>
                          <label className="mb-1 block text-[11px] font-semibold text-zinc-300">
                            {label}
                          </label>
                          <textarea
                            rows={2}
                            value={anamnese[field]}
                            onChange={(e) =>
                              setAnamnese((prev) => ({ ...prev, [field]: e.target.value }))
                            }
                            className="w-full resize-none rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 focus:border-cyan-500/60 focus:outline-none"
                          />
                        </div>
                      ))}
                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          onClick={handleSalvarAnamnese}
                          disabled={saving}
                          className="rounded-lg bg-cyan-500 px-4 py-1.5 text-xs font-bold text-zinc-950 hover:bg-cyan-400 cursor-pointer"
                        >
                          Salvar Anamnese
                        </button>
                      </div>
                    </div>
                  )}

                  {/* ABA: ARQUIVOS (FOTOS, RX, TOMOGRAFIAS) */}
                  {fichaTab === 'arquivos' && (
                    <div className="flex min-h-0 flex-1 flex-col space-y-2.5 overflow-y-auto p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {pastasArquivos.map((pasta) => (
                          <button
                            key={pasta}
                            type="button"
                            onClick={() => setPastaAtiva(pasta)}
                            className={cn(
                              'rounded-lg px-2 py-1 text-[11px] font-semibold cursor-pointer',
                              pastaAtiva === pasta
                                ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/50'
                                : 'bg-zinc-950/70 text-zinc-400 border border-zinc-800 hover:text-zinc-200'
                            )}
                          >
                            {pasta}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5">
                        <input
                          value={arqObs}
                          onChange={(e) => setArqObs(e.target.value)}
                          placeholder={`Observação para ${pastaAtiva}...`}
                          className="flex-1 min-w-[160px] rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                        />
                        <label className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-cyan-400 cursor-pointer">
                          <Upload className="size-3.5" />
                          Upload Arquivo
                          <input type="file" className="hidden" onChange={handleUploadArquivo} />
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {arquivosPac
                          .filter((a) => a.pasta === pastaAtiva)
                          .map((arq) => {
                            const url = `/api/clinica/arquivo?cpf=${encodeURIComponent(arq.cpf)}&pasta=${encodeURIComponent(arq.pasta_slug)}&disco=${encodeURIComponent(arq.nome_disco)}&mime=${encodeURIComponent(arq.mimetype)}`;
                            const isImg = arq.mimetype.startsWith('image/');
                            return (
                              <div key={arq.id} className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/75 p-2.5 text-xs">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isImg) {
                                      setLightboxRot(0);
                                      setLightboxArq(arq);
                                    } else {
                                      window.open(url, '_blank');
                                    }
                                  }}
                                  className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                                >
                                  {isImg ? (
                                    <img src={url} alt={arq.nome} className="size-11 rounded object-cover border border-zinc-700" />
                                  ) : (
                                    <FileText className="size-9 shrink-0 text-cyan-300" />
                                  )}
                                  <div className="min-w-0">
                                    <div className="truncate font-semibold text-zinc-100">{arq.nome}</div>
                                    <div className="text-[10px] text-zinc-500">{arq.tamanho_kb} KB • {arq.data_hora_br}</div>
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleExcluirArquivo(arq.id)}
                                  className="text-rose-400 hover:text-rose-300 cursor-pointer"
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  )}

                  {/* ABA: FINANCEIRO DO PACIENTE */}
                  {fichaTab === 'financeiro' && (
                    <div className="flex min-h-0 flex-1 flex-col space-y-3 overflow-y-auto p-3">
                      <form onSubmit={handleRegistrarRecebimento} className="grid grid-cols-1 gap-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 sm:grid-cols-6">
                        <input
                          type="number"
                          step="0.01"
                          required
                          value={recValor}
                          onChange={(e) => setRecValor(e.target.value)}
                          placeholder="Valor R$"
                          className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                        />
                        <select
                          value={recForma}
                          onChange={(e) => setRecForma(e.target.value)}
                          className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                        >
                          <option value="PIX">PIX</option>
                          <option value="CARTAO_CREDITO">Cartão Crédito</option>
                          <option value="CARTAO_DEBITO">Cartão Débito</option>
                          <option value="DINHEIRO">Dinheiro</option>
                        </select>
                        <select
                          value={recProfId}
                          onChange={(e) => setRecProfId(e.target.value)}
                          className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                        >
                          {profissionais.map((pr) => (
                            <option key={pr.id} value={pr.id}>{pr.nome}</option>
                          ))}
                        </select>
                        <input
                          value={recDesc}
                          onChange={(e) => setRecDesc(e.target.value)}
                          placeholder="Descrição"
                          className="sm:col-span-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                        />
                        <input
                          type="number"
                          value={recComissao}
                          onChange={(e) => setRecComissao(e.target.value)}
                          placeholder="% Rep."
                          title="Percentual de repasse ao dentista"
                          className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                        />
                        <label className="sm:col-span-4 flex items-center gap-1.5 text-[11px] text-zinc-300">
                          <input type="checkbox" checked={recIr} onChange={(e) => setRecIr(e.target.checked)} />
                          Emitir recibo para Imposto de Renda (com CPF do paciente)
                        </label>
                        <button
                          type="submit"
                          disabled={saving}
                          className="sm:col-span-2 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
                        >
                          + Registrar Recebimento
                        </button>
                      </form>

                      <div className="space-y-1.5">
                        {recebimentosPac.length === 0 ? (
                          <p className="py-6 text-center text-xs text-zinc-500">Nenhum pagamento registrado para este paciente.</p>
                        ) : (
                          recebimentosPac.map((r) => (
                            <div key={r.id} className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/75 px-3 py-2 text-xs">
                              <div>
                                <span className="font-bold text-zinc-100">#{r.numero} • {r.descricao}</span>
                                <div className="text-[10px] text-zinc-500">{r.data_br} • {r.forma_pagamento} • {r.profissional_nome}</div>
                              </div>
                              <div className="text-right font-mono">
                                <div className="font-bold text-emerald-300">{formatBRL(r.valor)}</div>
                                <div className="text-[10px] text-zinc-400">{r.status}</div>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {/* ABA: DADOS */}
                  {fichaTab === 'dados' && (
                    <div className="flex-1 space-y-2 overflow-y-auto p-4 text-xs text-zinc-300">
                      <p><b>Nome:</b> {selectedPac.nome}</p>
                      <p><b>CPF (ID):</b> {selectedPac.cpf_formatado}</p>
                      <p><b>Código:</b> #{selectedPac.codigo}</p>
                      <p><b>Telefone:</b> {selectedPac.telefone || '—'}</p>
                      <p><b>Nascimento:</b> {selectedPac.data_nascimento || '—'}</p>
                      <p><b>Convênio:</b> {selectedPac.convenio || 'Particular'}</p>
                      <p><b>Endereço:</b> {selectedPac.endereco || '—'}</p>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {feedback && (
            <div className="mt-2 rounded-lg border border-cyan-500/35 bg-cyan-500/15 px-3 py-1.5 text-center text-xs text-cyan-200">
              {feedback}
            </div>
          )}
        </div>
      )}

      {/* Modal de Link de Pré-Cadastro Online */}
      {preModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" data-no-drag="true">
          <div className="w-full max-w-lg rounded-2xl border border-emerald-500/35 bg-zinc-950 p-4 text-zinc-100 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-zinc-800 pb-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
                <Link2 className="size-4" />
                Link de Pré-Cadastro &amp; Anamnese Online
              </div>
              <button
                type="button"
                onClick={() => setPreModalOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-zinc-400">
                  Nome do paciente (opcional)
                </label>
                <input
                  value={preNome}
                  onChange={(e) => setPreNome(e.target.value)}
                  placeholder="Ex.: Rafael Muniz"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-zinc-400">
                  WhatsApp (com DDD)
                </label>
                <input
                  value={preTel}
                  onChange={(e) => setPreTel(e.target.value)}
                  placeholder="Ex.: 11999999999"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-zinc-400">
                  Data/hora da consulta (opcional)
                </label>
                <input
                  value={preData}
                  onChange={(e) => setPreData(e.target.value)}
                  placeholder="Ex.: Amanhã às 14h"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-zinc-400">
                  Enviar pelo WhatsApp
                </label>
                <select
                  value={preInstanciaWa}
                  onChange={(e) => setPreInstanciaWa(e.target.value === 'clinica' ? 'clinica' : 'pessoal')}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
                >
                  <option value="pessoal">Pessoal (porta 3011)</option>
                  <option value="clinica">Clínica (porta 3012)</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-zinc-400">
                  URL pública/rede do link (opcional — vazio detecta IP local automático)
                </label>
                <input
                  value={preBaseUrl}
                  onChange={(e) => setPreBaseUrl(e.target.value)}
                  placeholder="Ex.: https://sua-clinica.trycloudflare.com ou http://192.168.0.40:3000"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={preSending}
                onClick={() => void handleGerarLinkPrecadastro(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50 cursor-pointer"
              >
                <Copy className="size-3.5" />
                Gerar e Copiar Link
              </button>
              <button
                type="button"
                disabled={preSending}
                onClick={() => void handleGerarLinkPrecadastro(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
              >
                <Send className="size-3.5" />
                Gerar e Enviar no WhatsApp
              </button>
            </div>

            {preUltimoLink && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-2 text-[11px] text-emerald-200">
                <span className="truncate">{preUltimoLink}</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(preUltimoLink).catch(() => {});
                    flash('Link copiado!');
                  }}
                  className="shrink-0 rounded bg-emerald-500/20 px-2 py-0.5 font-semibold hover:bg-emerald-500/35 cursor-pointer"
                >
                  Copiar
                </button>
              </div>
            )}

            {preLista.length > 0 && (
              <div className="mt-3 border-t border-zinc-800 pt-2.5">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-zinc-400">
                  <span>Últimos links gerados</span>
                  <button
                    type="button"
                    onClick={() => {
                      void carregarPrecadastros();
                      void carregarDadosGlobais();
                    }}
                    className="text-cyan-300 hover:underline cursor-pointer"
                  >
                    Atualizar lista
                  </button>
                </div>
                <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                  {preLista.slice(0, 8).map((it) => (
                    <div
                      key={it.token}
                      className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-900/70 px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-semibold text-zinc-200">
                          {it.nome_sugerido || it.telefone || it.token}
                        </span>
                        {it.codigo_paciente && (
                          <span className="ml-1.5 text-emerald-300">(#{it.codigo_paciente})</span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.2 text-[10px] font-semibold',
                            it.status === 'concluido'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-amber-500/20 text-amber-300'
                          )}
                        >
                          {it.status === 'concluido' ? 'Preenchido' : 'Pendente'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(it.url).catch(() => {});
                            flash('Link copiado!');
                          }}
                          className="rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800 cursor-pointer"
                        >
                          Copiar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Lightbox para RX / Fotos / Tomografias */}
      {lightboxArq && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4" data-no-drag="true">
          <div className="relative max-h-[90vh] max-w-[90vw] rounded-2xl border border-zinc-700 bg-zinc-950 p-3">
            <div className="mb-2 flex items-center justify-between gap-4 text-xs">
              <span className="font-semibold text-zinc-200">{lightboxArq.nome} ({lightboxArq.pasta})</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLightboxRot((r) => (r + 90) % 360)}
                  className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-1 text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                >
                  <RotateCw className="size-3.5" />
                  Girar 90°
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxArq(null)}
                  className="rounded border border-zinc-700 px-2 py-1 text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                >
                  Fechar
                </button>
              </div>
            </div>
            <img
              src={`/api/clinica/arquivo?cpf=${encodeURIComponent(lightboxArq.cpf)}&pasta=${encodeURIComponent(lightboxArq.pasta_slug)}&disco=${encodeURIComponent(lightboxArq.nome_disco)}&mime=${encodeURIComponent(lightboxArq.mimetype)}`}
              alt={lightboxArq.nome}
              style={{ transform: `rotate(${lightboxRot}deg)` }}
              className="max-h-[75vh] max-w-[82vw] rounded-lg object-contain transition-transform"
            />
          </div>
        </div>
      )}
    </div>
  );
}
