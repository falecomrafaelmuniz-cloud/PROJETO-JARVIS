'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { CheckCircle2, Loader2, MapPin, ShieldCheck, Stethoscope } from 'lucide-react';

interface ConviteInfo {
  ok: boolean;
  token?: string;
  status?: 'pendente' | 'concluido' | 'expirado';
  nome_sugerido?: string;
  telefone?: string;
  data_consulta?: string;
  clinica_nome?: string;
  codigo_paciente?: number | null;
  erro?: string;
}

const CONDICOES_CHIPS = [
  'Nenhuma',
  'Hipertensão',
  'Diabetes',
  'Cardiopatia',
  'Gestante',
  'Fumante',
  'Alteração na coagulação',
];

function formatCpfMask(val: string): string {
  const d = val.replace(/\D+/g, '').slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function formatDateMask(val: string): string {
  const d = val.replace(/\D+/g, '').slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

function formatPhoneMask(val: string): string {
  const d = val.replace(/\D+/g, '').slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

function formatCepMask(val: string): string {
  const d = val.replace(/\D+/g, '').slice(0, 8);
  if (d.length <= 5) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

export default function ClinicaPreCadastroPage() {
  const params = useParams<{ token: string }>();
  const token = String(params?.token || '');

  const [loading, setLoading] = useState(true);
  const [convite, setConvite] = useState<ConviteInfo | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [erroForm, setErroForm] = useState('');
  const [concluido, setConcluido] = useState<{ codigo_paciente?: number; nome?: string } | null>(null);

  // Dados Pessoais
  const [nome, setNome] = useState('');
  const [cpf, setCpf] = useState('');
  const [dataNascimento, setDataNascimento] = useState('');
  const [telefone, setTelefone] = useState('');
  const [email, setEmail] = useState('');
  const [convenio, setConvenio] = useState('Particular');

  // Endereço
  const [cep, setCep] = useState('');
  const [cepBuscando, setCepBuscando] = useState(false);
  const [logradouro, setLogradouro] = useState('');
  const [numero, setNumero] = useState('');
  const [complemento, setComplemento] = useState('');
  const [bairro, setBairro] = useState('');
  const [cidade, setCidade] = useState('');
  const [uf, setUf] = useState('');

  // Anamnese
  const [queixaPrincipal, setQueixaPrincipal] = useState('');
  const [alergias, setAlergias] = useState('');
  const [medicamentos, setMedicamentos] = useState('');
  const [condicoesSelecionadas, setCondicoesSelecionadas] = useState<string[]>(['Nenhuma']);
  const [observacoesSaude, setObservacoesSaude] = useState('');
  const [lgpdAceito, setLgpdAceito] = useState(true);

  useEffect(() => {
    if (!token) return;
    let active = true;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/clinica/precadastro?token=${encodeURIComponent(token)}`, {
          cache: 'no-store',
        });
        const data = (await res.json()) as ConviteInfo;
        if (!active) return;
        setConvite(data);
        if (data.nome_sugerido) setNome(data.nome_sugerido);
        if (data.telefone) setTelefone(formatPhoneMask(data.telefone));
      } catch {
        if (active) setConvite({ ok: false, erro: 'Falha ao conectar com o sistema da clínica.' });
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  const handleCepChange = async (raw: string) => {
    const masked = formatCepMask(raw);
    setCep(masked);
    const digits = masked.replace(/\D+/g, '');
    if (digits.length === 8) {
      setCepBuscando(true);
      try {
        const r = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
        if (r.ok) {
          const d = await r.json();
          if (!d.erro) {
            if (d.logradouro) setLogradouro(d.logradouro);
            if (d.bairro) setBairro(d.bairro);
            if (d.localidade) setCidade(d.localidade);
            if (d.uf) setUf(d.uf);
          }
        }
      } catch {
        // segue preenchimento manual
      } finally {
        setCepBuscando(false);
      }
    }
  };

  const toggleCondicao = (chip: string) => {
    if (chip === 'Nenhuma') {
      setCondicoesSelecionadas(['Nenhuma']);
      return;
    }
    setCondicoesSelecionadas((prev) => {
      const semNenhuma = prev.filter((c) => c !== 'Nenhuma');
      if (semNenhuma.includes(chip)) {
        const next = semNenhuma.filter((c) => c !== chip);
        return next.length > 0 ? next : ['Nenhuma'];
      }
      return [...semNenhuma, chip];
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroForm('');

    if (nome.trim().length < 3) {
      setErroForm('Informe seu nome completo.');
      return;
    }
    if (cpf.replace(/\D+/g, '').length !== 11) {
      setErroForm('Informe um CPF válido com 11 dígitos.');
      return;
    }
    if (!lgpdAceito) {
      setErroForm('Marque a autorização para registrarmos sua ficha de atendimento.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/clinica/precadastro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          nome: nome.trim(),
          cpf: cpf.trim(),
          data_nascimento: dataNascimento.trim(),
          telefone: telefone.trim(),
          email: email.trim(),
          convenio: convenio.trim() || 'Particular',
          cep: cep.trim(),
          logradouro: logradouro.trim(),
          numero: numero.trim(),
          complemento: complemento.trim(),
          bairro: bairro.trim(),
          cidade: cidade.trim(),
          uf: uf.trim(),
          queixa_principal: queixaPrincipal.trim(),
          alergias: alergias.trim() || 'Nenhuma informada',
          medicamentos: medicamentos.trim() || 'Nenhum informado',
          condicoes: condicoesSelecionadas.join(', '),
          observacoes_saude: observacoesSaude.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErroForm(data.erro || 'Não foi possível salvar seu cadastro. Confira os dados.');
        return;
      }
      setConcluido({ codigo_paciente: data.codigo_paciente, nome: data.nome });
    } catch {
      setErroForm('Erro de conexão ao enviar. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full overflow-y-auto bg-gradient-to-b from-slate-50 to-cyan-50/50 px-4 py-6 text-slate-900">
      <div className="mx-auto max-w-xl">
        {/* Cabeçalho da Clínica */}
        <div className="mb-5 flex items-center gap-3 rounded-2xl border border-cyan-200 bg-white p-4 shadow-sm">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-cyan-600 text-white shadow-sm">
            <Stethoscope className="size-6" />
          </div>
          <div>
            <h1 className="text-base font-bold text-slate-900">
              {convite?.clinica_nome || 'Clínica Odontológica'}
            </h1>
            <p className="text-xs text-slate-500">
              Pré-Cadastro de Paciente &amp; Anamnese Digital
              {convite?.data_consulta ? ` • Consulta: ${convite.data_consulta}` : ''}
            </p>
          </div>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <Loader2 className="size-7 animate-spin text-cyan-600" />
            <p className="text-sm text-slate-600">Carregando sua ficha...</p>
          </div>
        ) : concluido || convite?.status === 'concluido' ? (
          <div className="rounded-2xl border border-emerald-200 bg-white p-7 text-center shadow-sm">
            <div className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
              <CheckCircle2 className="size-8" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">Cadastro enviado com sucesso!</h2>
            <p className="mt-2 text-sm text-slate-600">
              {concluido?.nome ? `Obrigado, ${concluido.nome}! ` : 'Obrigado! '}
              Sua ficha e anamnese já estão prontas no sistema da clínica
              {(concluido?.codigo_paciente || convite?.codigo_paciente)
                ? ` (Ficha #${concluido?.codigo_paciente ?? convite?.codigo_paciente})`
                : ''}
              .
            </p>
            <p className="mt-3 text-xs text-slate-400">Você já pode fechar esta janela.</p>
          </div>
        ) : !convite?.ok || convite?.status === 'expirado' ? (
          <div className="rounded-2xl border border-amber-200 bg-white p-7 text-center shadow-sm">
            <h2 className="text-base font-bold text-slate-900">Link indisponível</h2>
            <p className="mt-2 text-sm text-slate-600">
              {convite?.status === 'expirado'
                ? 'Este link de pré-cadastro expirou. Peça um novo link para a clínica no WhatsApp.'
                : convite?.erro || 'Não foi possível localizar este pré-cadastro.'}
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Dados Pessoais */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <h2 className="mb-3 text-sm font-bold text-slate-800">1. Seus Dados Pessoais</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Nome completo *
                  </label>
                  <input
                    required
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    placeholder="Ex.: Rafael Muniz"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">CPF *</label>
                  <input
                    required
                    inputMode="numeric"
                    value={cpf}
                    onChange={(e) => setCpf(formatCpfMask(e.target.value))}
                    placeholder="000.000.000-00"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Data de nascimento
                  </label>
                  <input
                    inputMode="numeric"
                    value={dataNascimento}
                    onChange={(e) => setDataNascimento(formatDateMask(e.target.value))}
                    placeholder="dd/mm/aaaa"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    WhatsApp / Celular
                  </label>
                  <input
                    inputMode="tel"
                    value={telefone}
                    onChange={(e) => setTelefone(formatPhoneMask(e.target.value))}
                    placeholder="(11) 99999-9999"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">E-mail</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="voce@exemplo.com"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Atendimento
                  </label>
                  <input
                    value={convenio}
                    onChange={(e) => setConvenio(e.target.value)}
                    placeholder="Particular ou nome do convênio"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
              </div>
            </section>

            {/* Endereço */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <div className="mb-3 flex items-center gap-1.5">
                <MapPin className="size-4 text-cyan-600" />
                <h2 className="text-sm font-bold text-slate-800">2. Endereço</h2>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
                <div className="sm:col-span-2">
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                    CEP {cepBuscando && <Loader2 className="size-3 animate-spin text-cyan-600" />}
                  </label>
                  <input
                    inputMode="numeric"
                    value={cep}
                    onChange={(e) => void handleCepChange(e.target.value)}
                    placeholder="00000-000"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Rua / Avenida
                  </label>
                  <input
                    value={logradouro}
                    onChange={(e) => setLogradouro(e.target.value)}
                    placeholder="Preenchido pelo CEP ou digite"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Número</label>
                  <input
                    value={numero}
                    onChange={(e) => setNumero(e.target.value)}
                    placeholder="Ex.: 120"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Complemento
                  </label>
                  <input
                    value={complemento}
                    onChange={(e) => setComplemento(e.target.value)}
                    placeholder="Apto, bloco, casa..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Bairro</label>
                  <input
                    value={bairro}
                    onChange={(e) => setBairro(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Cidade</label>
                  <input
                    value={cidade}
                    onChange={(e) => setCidade(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-1">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">UF</label>
                  <input
                    maxLength={2}
                    value={uf}
                    onChange={(e) => setUf(e.target.value.toUpperCase())}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
              </div>
            </section>

            {/* Anamnese Rápida */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <h2 className="mb-3 text-sm font-bold text-slate-800">3. Anamnese Rápida</h2>
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Qual o motivo principal da sua consulta?
                  </label>
                  <input
                    value={queixaPrincipal}
                    onChange={(e) => setQueixaPrincipal(e.target.value)}
                    placeholder="Ex.: Avaliação geral, limpeza, dor no dente..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Possui alguma alergia (remédios, anestesia, látex)?
                  </label>
                  <input
                    value={alergias}
                    onChange={(e) => setAlergias(e.target.value)}
                    placeholder="Se não tiver, pode deixar em branco"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Faz uso contínuo de algum medicamento?
                  </label>
                  <input
                    value={medicamentos}
                    onChange={(e) => setMedicamentos(e.target.value)}
                    placeholder="Ex.: Losartana, AAS... ou deixe em branco"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Condições de saúde (toque nas opções aplicáveis):
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {CONDICOES_CHIPS.map((chip) => {
                      const active = condicoesSelecionadas.includes(chip);
                      return (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => toggleCondicao(chip)}
                          className={`rounded-full border px-3 py-1 text-xs font-medium transition cursor-pointer ${
                            active
                              ? 'border-cyan-600 bg-cyan-600 text-white'
                              : 'border-slate-300 bg-slate-50 text-slate-700 hover:border-cyan-400'
                          }`}
                        >
                          {chip}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Outras observações importantes
                  </label>
                  <textarea
                    rows={2}
                    value={observacoesSaude}
                    onChange={(e) => setObservacoesSaude(e.target.value)}
                    placeholder="Algo mais que o dentista precise saber..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  />
                </div>
              </div>
            </section>

            {/* LGPD & Envio */}
            <label className="flex items-start gap-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 text-xs text-slate-600 shadow-sm cursor-pointer">
              <input
                type="checkbox"
                checked={lgpdAceito}
                onChange={(e) => setLgpdAceito(e.target.checked)}
                className="mt-0.5 size-4 accent-cyan-600"
              />
              <span>
                Autorizo a clínica a utilizar estes dados exclusivamente para meu prontuário e atendimento
                odontológico (LGPD).
              </span>
            </label>

            {erroForm && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                {erroForm}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3.5 text-sm font-bold text-white shadow-md transition hover:bg-emerald-500 disabled:opacity-60 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Enviando ficha...
                </>
              ) : (
                <>
                  <ShieldCheck className="size-4" />
                  Enviar Cadastro
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
