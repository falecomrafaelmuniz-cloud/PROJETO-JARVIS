'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BadgeDollarSign,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileSpreadsheet,
  FileText,
  Layers,
  MessageCircle,
  Plus,
  Search,
  ShieldCheck,
  Stethoscope,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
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
  const { style: dragStyle, isDragging, dragHandlers } =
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

  const [rightMode, setRightMode] = useState<'ficha' | 'novo' | 'catalogo' | 'agenda'>('ficha');
  const [fichaTab, setFichaTab] = useState<'prontuario' | 'odontograma' | 'orcamentos' | 'anamnese' | 'dados'>('prontuario');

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
    } catch {}
  }, [buscaTermo, buscaCriterio, agFiltroProf]);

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

  if (!isOpen) return null;

  const subtotalOrc = orcItens.reduce((acc, i) => acc + i.valor, 0);
  const totalOrc = Math.max(0, subtotalOrc - Number(orcDesconto || 0));

  return (
    <div
      style={dragStyle}
      data-no-drag="true"
      className={cn(
        'pointer-events-auto fixed top-10 left-1/2 z-40 w-[96vw] max-w-[1000px] -translate-x-1/2 rounded-2xl border border-cyan-500/35 bg-zinc-950/95 text-zinc-100 shadow-[0_24px_70px_rgba(0,0,0,0.9)] backdrop-blur-xl transition-shadow',
        isDragging && 'ring-2 ring-cyan-400/60'
      )}
    >
      {/* Header arrastável */}
      <div
        {...dragHandlers}
        className="flex cursor-grab flex-wrap items-center justify-between gap-2 border-b border-cyan-500/20 px-4 py-2.5 active:cursor-grabbing"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-500/15 text-cyan-300">
            <Stethoscope className="size-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-xs font-bold tracking-wider uppercase text-cyan-300">
              Clínica Odontológica • Jarvis Pro
              <span className="rounded-full bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                Fases 1, 2 &amp; 3
              </span>
            </div>
            <p className="text-[11px] text-zinc-400">
              {resumo.total_pacientes} paciente(s) • {agendamentos.length} consulta(s) • Orçamentos aprovados: {formatBRL(kpis.valor_aprovado)} ({kpis.conversao_pct}% conv.)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5" data-no-drag="true">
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
              setRightMode('novo');
              setSelectedPac(null);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
          >
            <UserPlus className="size-3.5" />
            Novo CPF
          </button>
          <PanelHeaderControls
            minimized={minimized}
            onToggleMinimize={toggleMinimized}
            onClose={onClose}
          />
        </div>
      </div>

      {!minimized && (
        <div className="p-3" data-no-drag="true">
          <div className="grid h-[530px] grid-cols-1 gap-3 md:grid-cols-[270px_1fr]">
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
              {rightMode === 'agenda' ? (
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
    </div>
  );
}
