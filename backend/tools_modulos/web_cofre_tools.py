"""Ferramentas de Navegação Autônoma (Chrome JARVIS) e Cofre do Windows extraídas de agent.py."""

from __future__ import annotations

import asyncio

from livekit.agents import function_tool

import jarvis_web_agent


class WebCofreToolsMixin:
    """Mixin com controle do Chrome compartilhado do JARVIS e Cofre criptografado do Windows."""

    @function_tool(
        description=(
            "Navega de forma autônoma em sites diretamente no Chrome compartilhado do JARVIS via CDP, "
            "podendo clicar em menus, rolar páginas, ler painéis, "
            "contratos, chamados, faturas, pedidos ou qualquer informação na tela. "
            "Por segurança, opera em MODO LEITURA por padrão (permitir_acoes_sensiveis=False) e pausa "
            "automaticamente se aparecer tela de login/senha, 2FA, CAPTCHA ou ação sensível (pagar, "
            "transferir, assinar, cancelar, excluir). Só passe permitir_acoes_sensiveis=True após "
            "confirmação explícita do usuário."
        )
    )
    async def navegar_e_consultar_site(
        self,
        objetivo: str,
        url: str = "",
        permitir_acoes_sensiveis: bool = False,
        max_passos: int = 10,
    ) -> str:
        resultado = await jarvis_web_agent.executar_agente_web(
            objetivo=objetivo,
            url=url,
            max_passos=max_passos,
            permitir_acoes_sensiveis=permitir_acoes_sensiveis,
        )
        status = resultado.get("status", "erro")
        resumo = (resultado.get("resumo") or "").strip()
        url_final = (resultado.get("url_final") or "").strip()
        if status == "aguardando_usuario":
            return f"[AGUARDANDO USUÁRIO NO CHROME] {resumo}"
        if not resultado.get("ok"):
            return f"[ERRO AGENTE WEB] {resumo}"
        sufixo = f"\n(Página consultada: {url_final})" if url_final else ""
        return f"{resumo}{sufixo}"

    @function_tool(
        description=(
            "Verifica se o Google Chrome do usuário está conectado ao Agente Web do JARVIS via "
            "depuração remota (CDP) e lista as abas atualmente abertas."
        )
    )
    async def verificar_chrome_agente_web(self) -> str:
        info = await jarvis_web_agent.verificar_conexao_chrome_cdp()
        if not info.get("conectado"):
            return f"Chrome não conectado ao Agente Web: {info.get('erro', 'erro desconhecido')}"
        abas = info.get("abas") or []
        titulos = [f"- {a.get('titulo') or '(sem título)'} ({a.get('url')})" for a in abas[:8]]
        return (
            f"Chrome conectado ao Agente Web ({info.get('total_abas', 0)} abas abertas):\n"
            + "\n".join(titulos)
        )

    @function_tool(
        description=(
            "Abre ou traz para frente o Chrome compartilhado com o Agente Web do JARVIS. "
            "Abre apenas UMA aba na página inicial do Google "
            "(ou diretamente no site específico se o parâmetro url for informado). "
            "Use SEMPRE quando o usuário disser 'abre o seu navegador', 'abre um Chrome no seu navegador', "
            "'abre o Chrome do Jarvis' ou 'abre [site] no seu navegador'. "
            "Chame apenas UMA única vez por pedido."
        )
    )
    async def abrir_navegador_jarvis(self, url: str = "") -> str:
        res = await jarvis_web_agent.abrir_navegador_chrome_jarvis(url=url)
        return res.get("mensagem", "Chrome compartilhado do JARVIS aberto.")

    @function_tool(
        description=(
            "Desconecta o Agente Web do Chrome compartilhado sem fechar a janela nem as abas do usuário. "
            "Use quando o usuário pedir para encerrar a conexão do Agente Web após uma consulta."
        )
    )
    async def fechar_navegador_jarvis(self) -> str:
        res = await jarvis_web_agent.fechar_navegador_chrome_jarvis()
        return res.get("mensagem", "Agente Web desconectado; o Chrome continua aberto.")

    @function_tool(
        description=(
            "Salva com criptografia nativa no Gerenciador de Credenciais do Windows (keyring) o login e a senha "
            "de um site para que o Agente Web CDP faça login automático sem nunca expor a senha ao modelo de IA "
            "nem gravá-la em arquivos de texto ou Git. NUNCA repita a senha em voz alta nem no texto de resposta. "
            "Ao abrir o site, o JARVIS entra sozinho, inclusive quando o login é em duas telas (CPF/e-mail e depois senha); "
            "para em CAPTCHA, 2FA ou senha recusada."
        )
    )
    async def salvar_credencial_site_cofre(
        self,
        site_ou_dominio: str,
        usuario: str,
        senha: str,
        apelido: str = "",
    ) -> str:
        res = await asyncio.to_thread(
            jarvis_web_agent.salvar_credencial_cofre,
            site_ou_dominio,
            usuario,
            senha,
            apelido,
        )
        return res.get("mensagem", "Operação concluída no Cofre do Windows.")

    @function_tool(
        description=(
            "Cadastra no Cofre um site com login automático SEM guardar senha. Dois modos: "
            "(1) site que usa 'Entrar com Google': informe o site e o e-mail da conta Google; ao abrir o site o JARVIS "
            "clica em Entrar com Google e escolhe a conta. (2) site com login e senha já salvos no Gerenciador de "
            "Senhas do Google/Chrome: informe só o site (deixe conta_google vazio); ao abrir o site o JARVIS clica em "
            "Entrar, o Chrome preenche login e senha e ele confirma. A conta Google precisa estar logada no Chrome do JARVIS."
        )
    )
    async def salvar_login_google_site_cofre(
        self,
        site_ou_dominio: str,
        conta_google: str = "",
        apelido: str = "",
        usar_botao_google: bool = False,
    ) -> str:
        res = await asyncio.to_thread(
            jarvis_web_agent.salvar_login_google_cofre,
            site_ou_dominio,
            conta_google,
            apelido,
            usar_botao_google,
        )
        return res.get("mensagem", "Operação concluída no Cofre.")

    @function_tool(
        description=(
            "Lista os sites e usuários cadastrados no Cofre Seguro do Windows do JARVIS "
            "(por segurança, nunca exibe nem retorna senhas)."
        )
    )
    async def listar_sites_cofre(self) -> str:
        itens = await asyncio.to_thread(jarvis_web_agent.listar_credenciais_cofre)
        if not itens:
            return "Nenhum site cadastrado ainda no Cofre Seguro do Windows."
        linhas = [
            f"{n}. {i.get('apelido', i.get('dominio'))} ({i.get('dominio')}) | Login: {i.get('usuario')}"
            for n, i in enumerate(itens, start=1)
        ]
        return (
            "Sites cadastrados no Cofre (numerados; o usuário pode pedir 'abre o número 2'):\n"
            + "\n".join(linhas)
        )

    @function_tool(
        description=(
            "Abre um site do Cofre de Logins e entra sozinho, escolhido pelo NÚMERO da lista (ex.: 'abre o número 2', "
            "'abre o 3 do cofre') ou pelo apelido/domínio. Use listar_sites_cofre para saber a numeração."
        )
    )
    async def abrir_site_do_cofre(self, numero_ou_nome: str) -> str:
        item = await asyncio.to_thread(jarvis_web_agent.buscar_item_cofre, numero_ou_nome)
        if not item:
            return f"Não encontrei '{numero_ou_nome}' no Cofre. Peça para listar os sites do cofre."
        alvo = item.get("url") or item.get("dominio") or ""
        res = await jarvis_web_agent.abrir_navegador_chrome_jarvis(url=alvo)
        return res.get("mensagem", f"{item.get('apelido', alvo)} aberto no Chrome.")

    @function_tool(
        description=(
            "Remove uma credencial salva no Cofre Seguro do Windows (Gerenciador de Credenciais) pelo domínio ou apelido do site."
        )
    )
    async def remover_credencial_site_cofre(self, site_ou_dominio: str) -> str:
        res = await asyncio.to_thread(
            jarvis_web_agent.remover_credencial_cofre,
            site_ou_dominio,
        )
        return res.get("mensagem", "Credencial removida.")
