"""Ferramentas da Clínica Odontológica (OdontoPro) extraídas de agent.py para modularização."""

from __future__ import annotations

import asyncio

from livekit.agents import function_tool

import clinica_odonto
import usuario_perfil


class ClinicaOdontoToolsMixin:
    """Mixin com as ferramentas da Clínica Odontológica na classe Assistant."""

    @function_tool(
        description=(
            "Cadastra um paciente na Clínica Odontológica usando o CPF como ID principal "
            "(valida CPF e consulta nome oficial se configurado)."
        )
    )
    async def clinica_cadastrar_paciente(
        self,
        cpf: str,
        nome: str = "",
        telefone: str = "",
        data_nascimento: str = "",
        convenio: str = "Particular",
    ) -> str:
        if not nome.strip():
            chk = await asyncio.to_thread(clinica_odonto.consultar_cpf, cpf)
            if not chk.get("valido"):
                return chk.get("mensagem") or "CPF inválido."
            if chk.get("ja_cadastrado"):
                return chk.get("mensagem") or "Paciente já cadastrado."
            if chk.get("nome"):
                nome = chk["nome"]
                data_nascimento = data_nascimento or chk.get("data_nascimento", "")
            else:
                return f"CPF {chk.get('cpf_formatado')} é válido, mas preciso que você informe o nome completo do paciente para concluir o cadastro."
        res = await asyncio.to_thread(
            clinica_odonto.cadastrar_paciente,
            cpf,
            nome,
            telefone,
            "",
            data_nascimento,
            "",
            convenio,
        )
        if not res.get("ok"):
            return res.get("erro") or "Erro ao cadastrar paciente."
        pac = res["paciente"]
        acao = "cadastrado" if res.get("novo") else "atualizado"
        return f"Paciente #{pac['codigo']} ({pac['nome']}, CPF {pac['cpf_formatado']}) {acao} com sucesso."

    @function_tool(
        description="Busca paciente na Clínica Odontológica por Nome, CPF, Código # ou Telefone."
    )
    async def clinica_buscar_paciente(self, termo: str) -> str:
        res = await asyncio.to_thread(clinica_odonto.buscar_pacientes, termo, "todos")
        pacs = res.get("pacientes") or []
        if not pacs:
            return f"Nenhum paciente encontrado para '{termo}'."
        linhas = [
            f"#{p['codigo']} - {p['nome']} (CPF: {p['cpf_formatado']}, Tel: {p.get('telefone') or 'sem tel'})"
            for p in pacs[:8]
        ]
        return "\n".join(linhas)

    @function_tool(
        description=(
            "Registra uma evolução ou anotação na folha contínua do prontuário de um paciente da clínica, "
            "identificando data/hora e quem escreveu (Dentista ou Secretária)."
        )
    )
    async def clinica_registrar_prontuario(
        self,
        cpf_ou_nome: str,
        texto: str,
        autor_perfil: str = "Dentista",
        autor_nome: str = "",
        procedimento: str = "",
    ) -> str:
        autor_final = (autor_nome or "").strip() or usuario_perfil.obter_nome_usuario()
        res = await asyncio.to_thread(
            clinica_odonto.adicionar_registro_prontuario,
            cpf_ou_nome,
            texto,
            autor_final,
            autor_perfil,
            "evolucao",
            "",
            procedimento,
        )
        if not res.get("ok"):
            return res.get("erro") or "Erro ao registrar no prontuário."
        pac = res["paciente"]
        ent = res["entrada"]
        return f"Registrado no prontuário de {pac['nome']} (#{pac['codigo']}) em {ent['data_hora_br']} por {ent['autor_perfil']} ({ent['autor_nome']})."

    @function_tool(
        description="Lê os últimos registros da folha contínua do prontuário de um paciente da clínica."
    )
    async def clinica_ler_prontuario(self, cpf_ou_nome: str) -> str:
        res = await asyncio.to_thread(clinica_odonto.obter_paciente, cpf_ou_nome)
        if not res.get("ok"):
            return res.get("erro") or "Paciente não encontrado."
        pac = res["paciente"]
        ents = res.get("prontuario") or []
        if not ents:
            return f"Paciente {pac['nome']} (#{pac['codigo']}) ainda não possui registros no prontuário."
        linhas = [
            f"[{e['data_hora_br']}] {e['autor_perfil']} ({e['autor_nome']}): {e['texto']}"
            for e in ents[:8]
        ]
        return f"Prontuário de {pac['nome']} (#{pac['codigo']}):\n" + "\n".join(linhas)

    @function_tool(
        description="Lista os procedimentos odontológicos do catálogo classificados por área/especialidade."
    )
    async def clinica_listar_procedimentos(self, area: str = "") -> str:
        res = await asyncio.to_thread(clinica_odonto.listar_procedimentos, area)
        procs = res.get("procedimentos") or []
        if not procs:
            return "Nenhum procedimento encontrado."
        linhas = [f"[{p['area']}] {p['nome']} — R$ {p['valor_padrao']:.2f}" for p in procs[:15]]
        return "\n".join(linhas)

    @function_tool(
        description=(
            "Cria um orçamento odontológico para um paciente (por CPF ou nome) informando o procedimento, "
            "dente/região e valor opcional."
        )
    )
    async def clinica_criar_orcamento(
        self,
        cpf_ou_nome: str,
        procedimento: str,
        dente_regiao: str = "Boca toda",
        valor: float = 0.0,
        desconto: float = 0.0,
    ) -> str:
        cat = await asyncio.to_thread(clinica_odonto.listar_procedimentos, "")
        procs = cat.get("procedimentos") or []
        q = clinica_odonto._norm(procedimento)
        achado = next((p for p in procs if q in clinica_odonto._norm(p.get("nome", ""))), None)
        area = achado["area"] if achado else "Outros"
        nome_p = achado["nome"] if achado else procedimento
        val = float(valor or (achado["valor_padrao"] if achado else 0.0))
        responsavel = usuario_perfil.obter_nome_usuario()
        res = await asyncio.to_thread(
            clinica_odonto.criar_orcamento,
            cpf_ou_nome,
            [{"area": area, "procedimento": nome_p, "dente_regiao": dente_regiao, "valor": val}],
            responsavel,
            desconto,
        )
        if not res.get("ok"):
            return res.get("erro") or "Erro ao criar orçamento."
        orc = res["orcamento"]
        pac = res["paciente"]
        return f"Orçamento #{orc['numero']} criado para {pac['nome']}: {nome_p} ({dente_regiao}) = R$ {orc['total']:.2f} (id={orc['id']})."

    @function_tool(
        description="Aprova um orçamento pelo ID (ex.: 'orc_1') para um paciente, marcando os dentes no odontograma."
    )
    async def clinica_aprovar_orcamento(self, cpf_ou_nome: str, orcamento_id: str) -> str:
        res = await asyncio.to_thread(
            clinica_odonto.alterar_status_orcamento,
            cpf_ou_nome,
            orcamento_id,
            "APROVADO",
        )
        if not res.get("ok"):
            return res.get("erro") or "Erro ao aprovar orçamento."
        orc = res["orcamento"]
        return f"Orçamento #{orc['numero']} (R$ {orc['total']:.2f}) aprovado e lançado no odontograma/prontuário!"

    @function_tool(
        description=(
            "Agenda consulta odontológica para um paciente na agenda Google do dentista e envia o horário no WhatsApp. "
            "`data_hora_inicio` no formato 'YYYY-MM-DD HH:MM'."
        )
    )
    async def clinica_agendar_consulta(
        self,
        cpf_ou_nome: str,
        data_hora_inicio: str,
        dentista: str = "dr_rafael",
        procedimento: str = "Consulta",
        duracao_min: int = 60,
    ) -> str:
        res = await asyncio.to_thread(
            clinica_odonto.agendar_consulta,
            cpf_ou_nome,
            data_hora_inicio,
            dentista,
            duracao_min,
            procedimento,
            "",
            True,
        )
        if not res.get("ok"):
            return res.get("erro") or "Erro ao agendar consulta."
        ag = res["agendamento"]
        return f"Consulta #{ag['numero']} agendada para {ag['paciente_nome']} em {ag['data_br']} às {ag['hora_inicio']} ({ag['profissional_nome']}). {res.get('google_status', '')} {res.get('whatsapp_status', '')}".strip()

    @function_tool(
        description=(
            "Altera o status de uma consulta (AGENDADA, CONFIRMADA, AGUARDANDO, ATENDIDA, CANCELADA, FALTOU, REAGENDAR) "
            "e muda automaticamente a cor do evento no Google Calendar."
        )
    )
    async def clinica_status_consulta(self, agendamento_id: str, novo_status: str) -> str:
        res = await asyncio.to_thread(clinica_odonto.alterar_status_consulta, agendamento_id, novo_status)
        if not res.get("ok"):
            return res.get("erro") or "Erro ao alterar status."
        ag = res["agendamento"]
        return f"Consulta #{ag['numero']} de {ag['paciente_nome']} alterada para {ag['status']}. {res.get('google_status', '')}".strip()

    @function_tool(
        description="Envia mensagens automáticas no WhatsApp confirmando todas as consultas agendadas para amanhã (1 dia antes)."
    )
    async def clinica_confirmar_amanha_whatsapp(self) -> str:
        res = await asyncio.to_thread(clinica_odonto.disparar_confirmacoes_amanha)
        env = res.get("enviados") or []
        errs = res.get("erros") or []
        return f"Confirmações de amanhã ({res.get('data_alvo')}): {len(env)} enviado(s) ({', '.join(env) or 'nenhum'}). Pendências: {len(errs)}."

    @function_tool(
        description=(
            "Registra um recebimento/pagamento de paciente na Clínica Odontológica, "
            "calculando comissão de repasse e recibo para Imposto de Renda."
        )
    )
    async def clinica_registrar_recebimento(
        self,
        cpf_ou_nome: str,
        valor: float,
        forma_pagamento: str = "PIX",
        descricao: str = "Atendimento odontológico",
        dentista: str = "dr_rafael",
        comissao_pct: float = 40.0,
    ) -> str:
        res = await asyncio.to_thread(
            clinica_odonto.registrar_recebimento,
            cpf_ou_nome,
            valor,
            forma_pagamento,
            dentista,
            descricao,
            comissao_pct,
            True,
            "PAGO",
        )
        if not res.get("ok"):
            return res.get("erro") or "Erro ao registrar recebimento."
        r = res["recebimento"]
        return f"Recebimento #{r['numero']} de {r['paciente_nome']} registrado: R$ {r['valor']:.2f} ({r['forma_pagamento']}). Repasse {r['profissional_nome']}: R$ {r['valor_repasse']:.2f}."

    @function_tool(
        description="Consulta o fechamento financeiro mensal da clínica (recebido, repasse a pagar aos dentistas, despesas e saldo)."
    )
    async def clinica_fechamento_financeiro(self, mes_ano: str = "") -> str:
        res = await asyncio.to_thread(clinica_odonto.obter_fechamento_financeiro, mes_ano, "")
        return (
            f"Fechamento ({res['mes_ano']}): Recebido R$ {res['total_recebido']:.2f} | "
            f"Repasse líquido a pagar R$ {res['repasse_liquido_a_pagar']:.2f} | "
            f"Repasses já pagos R$ {res['repasse_pago']:.2f} | Despesas R$ {res['despesas_dentistas']:.2f}."
        )

    @function_tool(
        description=(
            "Gera um link exclusivo de pré-cadastro e anamnese online da Clínica Odontológica e envia no WhatsApp "
            "do paciente para ele preencher Nome, CPF, Endereço (com CEP) e saúde antes da consulta."
        )
    )
    async def clinica_enviar_link_precadastro(
        self,
        nome: str = "",
        telefone: str = "",
        data_consulta: str = "",
        base_url: str = "",
        enviar_whatsapp: bool = True,
    ) -> str:
        res = await asyncio.to_thread(
            clinica_odonto.criar_link_precadastro,
            nome,
            telefone,
            data_consulta,
            base_url,
            enviar_whatsapp,
        )
        if not res.get("ok"):
            return res.get("erro") or "Erro ao gerar link de pré-cadastro."
        url = res.get("url") or ""
        wa = res.get("whatsapp_resultado") or ""
        if wa:
            return f"Link de pré-cadastro criado ({url}). Resultado WhatsApp: {wa}"
        return f"Link de pré-cadastro gerado com sucesso: {url}"

    @function_tool(
        description="Consulta o relatório anual de Imposto de Renda (receita bruta, repasses pagos, base líquida e quantidade de recibos com CPF)."
    )
    async def clinica_relatorio_ir(self, ano: str = "") -> str:
        res = await asyncio.to_thread(clinica_odonto.obter_relatorio_ir, ano)
        return (
            f"Relatório IR {res['ano']}: Receita bruta R$ {res['total_receita_anual']:.2f} | "
            f"Repasses pagos R$ {res['total_repasses_pagos']:.2f} | "
            f"Base líquida R$ {res['base_liquida_anual']:.2f} | Recibos com CPF: {len(res['recibos_ir'])}."
        )
