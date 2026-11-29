'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  FileText,
  Plus,
  Search,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  UserPlus,
  Users,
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
  criado_em?: string;
  atualizado_em?: string;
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

interface ClinicaOdontoPanelProps {
  isOpen?: boolean;
  onClose?: () => void;
}

function maskCpfInput(v: string): string {
  const d = v.replace(/\D+/g, '').slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

export function ClinicaOdontoPanel({ isOpen = false, onClose }: ClinicaOdontoPanelProps) {
  const [minimized, toggleMinimized] = usePanelMinimized('jarvis-panel-min-clinica-v1', false);
  const { style: dragStyle, isDragging, dragHandlers } =
    useDraggableFloating('jarvis-pos-clinica-v1');

  const [resumo, setResumo] = useState({ total_pacientes: 0, evolucoes_hoje: 0 });
  const [pacientes, setPacientes] = useState<Paciente[]>([]);
  const [buscaTermo, setBuscaTermo] = useState('');
  const [buscaCriterio, setBuscaCriterio] = useState<'todos' | 'nome' | 'cpf' | 'codigo' | 'telefone'>('todos');

  const [selectedPac, setSelectedPac] = useState<Paciente | null>(null);
  const [prontuario, setProntuario] = useState<ProntuarioEntry[]>([]);
  const [fichaTab, setFichaTab] = useState<'prontuario' | 'anamnese' | 'dados'>('prontuario');
  const [showNovoForm, setShowNovoForm] = useState(false);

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

  // Nova entrada no Prontuário (Folha Contínua)
  const [autorPerfil, setAutorPerfil] = useState<'Dentista' | 'Secretária'>('Dentista');
  const [autorNome, setAutorNome] = useState('Dr. Rafael Muniz');
  const [regTipo, setRegTipo] = useState<'evolucao' | 'nota' | 'contato' | 'whatsapp'>('evolucao');
  const [regMarcador, setRegMarcador] = useState('');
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

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const flash = useCallback((msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 4000);
  }, []);

  const carregarResumoELista = useCallback(async () => {
    try {
      const [resR, pacR] = await Promise.all([
        fetch('/api/clinica?action=resumo', { cache: 'no-store' }),
        fetch(
          `/api/clinica?action=buscar_pacientes&termo=${encodeURIComponent(buscaTermo)}&criterio=${buscaCriterio}`,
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
    } catch {}
  }, [buscaTermo, buscaCriterio]);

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
          setAnamnese(
            data.paciente.anamnese || {
              queixa_principal: '',
              alergias: '',
              medicamentos: '',
              condicoes: '',
              observacoes: '',
            }
          );
          setShowNovoForm(false);
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    carregarResumoELista();
  }, [isOpen, carregarResumoELista]);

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
      if (data.nome && !nomeInput) {
        setNomeInput(data.nome);
      }
      if (data.data_nascimento && !nascInput) {
        setNascInput(data.data_nascimento);
      }
      if (data.ja_cadastrado && data.paciente?.cpf) {
        abrirPaciente(data.paciente.cpf);
      }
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
        await carregarResumoELista();
        await abrirPaciente(data.paciente.cpf);
      } else {
        flash(data.erro || 'Erro ao cadastrar paciente.');
      }
    } catch {
      flash('Falha ao salvar paciente.');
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
          marcador: regMarcador,
          procedimento: regProc,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setRegTexto('');
        setRegProc('');
        setRegMarcador('');
        flash('Registro adicionado à folha contínua!');
        await abrirPaciente(selectedPac.cpf);
        await carregarResumoELista();
      } else {
        flash(data.erro || 'Erro ao registrar evolução.');
      }
    } catch {
      flash('Falha ao salvar prontuário.');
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
      } else {
        flash(data.erro || 'Erro ao salvar anamnese.');
      }
    } catch {
      flash('Erro ao atualizar anamnese.');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      style={dragStyle}
      data-no-drag="true"
      className={cn(
        'pointer-events-auto fixed top-12 left-1/2 z-40 w-[96vw] max-w-[940px] -translate-x-1/2 rounded-2xl border border-cyan-500/35 bg-zinc-950/94 text-zinc-100 shadow-[0_24px_70px_rgba(0,0,0,0.88)] backdrop-blur-xl transition-shadow',
        isDragging && 'ring-2 ring-cyan-400/60'
      )}
    >
      {/* Header arrastável */}
      <div
        {...dragHandlers}
        className="flex cursor-grab items-center justify-between border-b border-cyan-500/20 px-4 py-2.5 active:cursor-grabbing"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-500/15 text-cyan-300">
            <Stethoscope className="size-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-xs font-bold tracking-wider uppercase text-cyan-300">
              Clínica Odontológica • Jarvis Pro
              <span className="rounded-full bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                Fase 1
              </span>
            </div>
            <p className="text-[11px] text-zinc-400">
              {resumo.total_pacientes} paciente(s) • {resumo.evolucoes_hoje} registro(s) hoje no prontuário
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2" data-no-drag="true">
          <button
            type="button"
            onClick={() => {
              setShowNovoForm(true);
              setSelectedPac(null);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
          >
            <UserPlus className="size-3.5" />
            Novo Paciente (CPF)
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
          <div className="grid h-[500px] grid-cols-1 gap-3 md:grid-cols-[290px_1fr]">
            {/* Coluna Esquerda: Busca & Lista de Pacientes */}
            <div className="flex min-h-0 flex-col rounded-xl border border-zinc-800/90 bg-zinc-900/55 p-2.5">
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-zinc-500" />
                <input
                  value={buscaTermo}
                  onChange={(e) => setBuscaTermo(e.target.value)}
                  placeholder="Buscar por Nome, CPF, # ou Tel..."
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
                    <p>Nenhum paciente cadastrado ainda.</p>
                    <button
                      type="button"
                      onClick={() => setShowNovoForm(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/15 px-2.5 py-1 text-[11px] text-cyan-200 cursor-pointer"
                    >
                      <Plus className="size-3" />
                      Cadastrar primeiro CPF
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
                        selectedPac?.cpf === p.cpf
                          ? 'border-cyan-500/50 bg-cyan-500/15'
                          : 'border-transparent bg-zinc-950/50 hover:border-zinc-800 hover:bg-zinc-900'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-zinc-100">
                          {p.nome}
                        </span>
                        <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-mono text-cyan-300">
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

            {/* Coluna Direita: Novo Cadastro OU Ficha do Paciente */}
            <div className="flex min-h-0 flex-col rounded-xl border border-zinc-800/90 bg-zinc-900/55">
              {showNovoForm ? (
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
                      onClick={() => setShowNovoForm(false)}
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
                    Você também pode pedir ao Jarvis por voz: &quot;Cadastra o paciente CPF ...&quot; ou &quot;Anota no prontuário de ...&quot;.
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
                          ['anamnese', 'Anamnese', FileText],
                          ['dados', 'Dados Cadastrais', UserCheck],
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

                  {/* Conteúdo da Aba */}
                  {fichaTab === 'prontuario' && (
                    <div className="flex min-h-0 flex-1 flex-col">
                      {/* Nova Entrada na Folha Contínua */}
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
                            placeholder="Nome de quem escreve"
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
                            placeholder="Dente / Procedimento (opcional)"
                            className="flex-1 min-w-[140px] rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200"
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

                      {/* Folha Contínua */}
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

                  {fichaTab === 'dados' && (
                    <div className="flex-1 space-y-2 overflow-y-auto p-4 text-xs text-zinc-300">
                      <p><b>Nome:</b> {selectedPac.nome}</p>
                      <p><b>CPF (ID):</b> {selectedPac.cpf_formatado}</p>
                      <p><b>Código:</b> #{selectedPac.codigo}</p>
                      <p><b>Telefone:</b> {selectedPac.telefone || '—'}</p>
                      <p><b>Nascimento:</b> {selectedPac.data_nascimento || '—'}</p>
                      <p><b>Convênio:</b> {selectedPac.convenio || 'Particular'}</p>
                      <p><b>Endereço:</b> {selectedPac.endereco || '—'}</p>
                      <p className="pt-2 text-[11px] text-zinc-500">
                        Próximas fases neste painel: Orçamentos & Odontograma FDI (Fase 2), Agendas Google + WhatsApp 1 dia antes (Fase 3), Fotos/RX/Tomografias (Fase 4) e Financeiro/Repasses/IR (Fase 5).
                      </p>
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
