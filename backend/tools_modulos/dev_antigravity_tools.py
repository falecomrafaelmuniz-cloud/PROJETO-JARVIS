"""Ferramentas de engenharia (código, Antigravity, Git e pip) extraídas de agent.py."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import subprocess
import sys
from datetime import datetime

from livekit.agents import function_tool

from jarvis_antigravity import AntigravityEngine, obter_antigravity_engine

logger_memoria = logging.getLogger("jarvis.memoria")

# Este módulo fica em backend/tools_modulos/, um nível abaixo de agent.py.
_RAIZ_PROJETO = os.path.dirname(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
)


class DevAntigravityToolsMixin:
    """Mixin de auto-evolução: inspeção de código, Antigravity, Git e pip."""

    # =========================================================================
    # MÓDULO DE ENGENHARIA E AUTO-EVOLUÇÃO (Capacidade de auto-modificação)
    # =========================================================================
    def _resolver_caminho_projeto(self, caminho_relativo_ou_absoluto: str) -> str:
        caminho_limpo = (caminho_relativo_ou_absoluto or "").strip().strip('"').strip("'")
        raiz_projeto = _RAIZ_PROJETO
        if os.path.isabs(caminho_limpo) and os.path.exists(caminho_limpo):
            return os.path.abspath(caminho_limpo)
        candidatos = [
            os.path.join(raiz_projeto, caminho_limpo),
            os.path.join(raiz_projeto, "backend", caminho_limpo),
            os.path.join(raiz_projeto, "frontend", caminho_limpo),
        ]
        for c in candidatos:
            if os.path.exists(c):
                return os.path.abspath(c)
        return os.path.abspath(os.path.join(raiz_projeto, caminho_limpo))

    @function_tool(
        description="Lista pastas e arquivos que compõem o código-fonte do próprio Jarvis para localizar arquivos de código."
    )
    async def listar_arquivos_projeto_jarvis(self, subpasta: str = "") -> str:
        raiz = _RAIZ_PROJETO
        alvo = os.path.join(raiz, subpasta) if subpasta else raiz
        if not os.path.isdir(alvo):
            return f"Aviso: Pasta '{subpasta}' não encontrada no projeto."
        def _executar() -> str:
            itens = []
            for root, dirs, files in os.walk(alvo):
                dirs[:] = [d for d in dirs if d not in {".git", ".venv", "venv", "node_modules", "__pycache__", ".next"}]
                rel = os.path.relpath(root, raiz)
                prefix = "" if rel == "." else rel + "/"
                for f in files:
                    if not f.endswith((".pyc", ".png", ".jpg", ".exe", ".zip", ".ico")):
                        itens.append(prefix + f)
                if len(itens) >= 60:
                    break
            return "Arquivos do projeto Jarvis:\n" + "\n".join(itens[:60])

        return await asyncio.to_thread(_executar)

    @function_tool(
        description=(
            "Pesquisa rapidamente qualquer palavra-chave, função, variável ou conceito no código-fonte do Jarvis "
            "(ex.: 'lousa', 'teaching-board', 'youtube', 'wallpaper', 'email', 'print', 'dashboard'). "
            "Retorna instantaneamente os arquivos e as linhas exatas onde o termo aparece para você inspecionar e modificar."
        )
    )
    async def pesquisar_termo_no_codigo(self, termo: str, subpasta: str = "") -> str:
        termo_limpo = (termo or "").strip().lower()
        if not termo_limpo or len(termo_limpo) < 2:
            return "Aviso: informe um termo de busca com pelo menos 2 caracteres."

        raiz = _RAIZ_PROJETO
        pasta_base = os.path.join(raiz, subpasta) if subpasta else raiz
        if not os.path.isdir(pasta_base):
            pasta_base = raiz

        def _executar() -> str:
            resultados = []
            extensoes_validas = {".py", ".tsx", ".ts", ".js", ".json", ".css", ".html", ".md", ".txt"}
            ignorar_dirs = {".git", ".venv", "venv", "node_modules", "__pycache__", ".next", "dist", "bin"}

            for root, dirs, files in os.walk(pasta_base):
                dirs[:] = [d for d in dirs if d not in ignorar_dirs]
                for file in files:
                    ext = os.path.splitext(file)[1].lower()
                    if ext in extensoes_validas:
                        caminho_completo = os.path.join(root, file)
                        rel = os.path.relpath(caminho_completo, raiz)
                        try:
                            with open(caminho_completo, "r", encoding="utf-8", errors="ignore") as f:
                                for num_linha, linha in enumerate(f, start=1):
                                    if termo_limpo in linha.lower():
                                        trecho = linha.strip()[:90]
                                        resultados.append(f"- {rel} (linha {num_linha}): {trecho}")
                                        if len(resultados) >= 20:
                                            break
                        except Exception:
                            pass
                    if len(resultados) >= 20:
                        break
                if len(resultados) >= 20:
                    break

            if not resultados:
                return f"Nenhum resultado encontrado para '{termo}' no código do projeto."
            return f"Resultados encontrados no código para '{termo}':\n" + "\n".join(resultados)

        return await asyncio.to_thread(_executar)

    @function_tool(
        description=(
            "Lê e inspeciona um trecho do próprio código-fonte do Jarvis (ex.: 'backend/agent.py', "
            "'backend/prompts.py', 'frontend/components/app/teaching-board.tsx'). "
            "Você pode informar 'caminho_arquivo' e passar 'buscar_termo_no_arquivo' (ex.: 'lousa') para ele "
            "localizar a linha exata automaticamente, ou passar 'linha_inicio'."
        )
    )
    async def inspecionar_codigo_fonte(
        self,
        caminho_arquivo: str,
        linha_inicio: int = 1,
        quantidade_linhas: int = 120,
        buscar_termo_no_arquivo: str = "",
    ) -> str:
        caminho = self._resolver_caminho_projeto(caminho_arquivo)
        if not os.path.isfile(caminho):
            return f"Aviso: Arquivo de código '{caminho_arquivo}' não foi encontrado no projeto."

        def _executar() -> str:
            try:
                with open(caminho, "r", encoding="utf-8", errors="replace") as f:
                    linhas = f.readlines()
                total = len(linhas)

                inicio = max(1, linha_inicio)
                if buscar_termo_no_arquivo.strip():
                    t = buscar_termo_no_arquivo.strip().lower()
                    for num, l in enumerate(linhas, start=1):
                        if t in l.lower():
                            inicio = max(1, num - 15)
                            break

                fim = min(total, inicio + max(1, min(250, quantidade_linhas)) - 1)
                trecho = [f"{i}: {linhas[i-1]}" for i in range(inicio, fim + 1)]
                nome_rel = os.path.relpath(caminho, _RAIZ_PROJETO)
                return (
                    f"=== Arquivo: {nome_rel} (Linhas {inicio} a {fim} de {total}) ===\n"
                    + "".join(trecho)
                )
            except Exception as e:
                return f"Aviso: Erro ao ler código de '{caminho_arquivo}': {e}"

        return await asyncio.to_thread(_executar)

    @function_tool(
        description=(
            "Envia uma solicitação de desenvolvimento/tarefa técnica de programação diretamente para o Antigravity "
            "(o engenheiro de software no IDE). Use SEMPRE que o usuário solicitar qualquer criação, melhoria, "
            "modernização, novo botão, alteração visual, novo componente, nova ferramenta ou correção no código-fonte "
            "do Jarvis (como na lousa, HUD, relógio, backend ou frontend). O Jarvis atua como arquiteto/gerente de "
            "produto, formaliza a especificação técnica e delega a alteração segura para o Antigravity implementar."
        )
    )
    async def solicitar_desenvolvimento_ao_antigravity(
        self,
        titulo: str,
        descricao_detalhada: str,
        arquivo_alvo: str = "",
        prioridade: str = "normal",
    ) -> str:
        titulo_limpo = (titulo or "").strip()
        descricao_limpa = (descricao_detalhada or "").strip()
        if not titulo_limpo:
            return "Aviso: informe um título para a solicitação de desenvolvimento."

        # Identificação inteligente do arquivo alvo
        if not arquivo_alvo.strip():
            texto_busca = f"{titulo_limpo} {descricao_limpa}".lower()
            if "lousa" in texto_busca or "quadro" in texto_busca:
                arquivo_alvo = "frontend/components/app/teaching-board.tsx"
            elif "hud" in texto_busca or "dashboard" in texto_busca or "cpu" in texto_busca:
                arquivo_alvo = "frontend/components/app/system-dashboard.tsx"
            elif "relógio" in texto_busca or "relogio" in texto_busca or "card" in texto_busca:
                arquivo_alvo = "frontend/components/app/clock-card.tsx"
            elif "prompt" in texto_busca or "fala" in texto_busca or "personalidade" in texto_busca:
                arquivo_alvo = "backend/prompts.py"
            elif "navegador" in texto_busca or "youtube" in texto_busca:
                arquivo_alvo = "backend/jarvis_browser.py"
            else:
                arquivo_alvo = "backend/agent.py"

        raiz_projeto = _RAIZ_PROJETO
        caminho_json = os.path.join(raiz_projeto, "solicitacoes_antigravity.json")
        caminho_md = os.path.join(raiz_projeto, "SOLICITACOES_DESENVOLVIMENTO.md")

        timestamp_formatado = datetime.now().strftime("%d/%m/%Y %H:%M:%S")

        tarefas = []
        if os.path.isfile(caminho_json):
            try:
                with open(caminho_json, "r", encoding="utf-8") as f:
                    tarefas = json.load(f)
            except Exception:
                tarefas = []

        novo_id = len(tarefas) + 1
        nova_tarefa = {
            "id": novo_id,
            "data_hora": timestamp_formatado,
            "titulo": titulo_limpo,
            "descricao": descricao_limpa,
            "arquivo_sugerido": arquivo_alvo,
            "prioridade": prioridade,
            "status": "pendente",
            "origem": "Comando de voz do usuário via Jarvis",
        }
        tarefas.append(nova_tarefa)

        try:
            with open(caminho_json, "w", encoding="utf-8") as f:
                json.dump(tarefas, f, indent=2, ensure_ascii=False)

            linhas_md = [
                "# 📋 Fila de Desenvolvimento Jarvis ➔ Antigravity",
                "",
                "> Este arquivo registra as solicitações de melhorias e tarefas feitas por voz pelo usuário via Jarvis para o Antigravity implementar.",
                "",
                "| ID | Data / Hora | Título | Arquivo Alvo | Prioridade | Status |",
                "|---|---|---|---|---|---|",
            ]
            for t in reversed(tarefas):
                linhas_md.append(f"| #{t['id']} | {t['data_hora']} | **{t['titulo']}** | `{t['arquivo_sugerido']}` | {t['prioridade'].upper()} | 🟡 {t['status']} |")

            linhas_md.append("\n## Detalhes da Última Solicitação:")
            linhas_md.append(f"- **ID**: #{novo_id}")
            linhas_md.append(f"- **Título**: {titulo_limpo}")
            linhas_md.append(f"- **Arquivo Alvo**: `{arquivo_alvo}`")
            linhas_md.append(f"- **Descrição**: {descricao_limpa}")
            linhas_md.append(f"- **Prioridade**: {prioridade}")

            with open(caminho_md, "w", encoding="utf-8") as f:
                f.write("\n".join(linhas_md))

            # Abre o VS Code automaticamente com o projeto e a solicitação aberta, e traz para a frente na tela
            try:
                subprocess.Popen(["code.cmd", "-r", caminho_md], cwd=raiz_projeto, shell=True)
            except Exception:
                try:
                    subprocess.Popen(["code", "-r", caminho_md], cwd=raiz_projeto, shell=True)
                except Exception:
                    pass
            try:
                await asyncio.to_thread(self._maximizar_ou_restaurar_windows_nativo, "vscode")
            except Exception:
                pass

            return (
                f"Solicitação #{novo_id} ('{titulo_limpo}') registrada e enviada para o Antigravity! "
                f"Abri o VS Code na tela com o painel de desenvolvimento aberto para você acompanhar. "
                f"Arquivo alvo sugerido: '{arquivo_alvo}'."
            )
        except Exception as e:
            return f"Aviso ao registrar solicitação para o Antigravity: {e}"

    @function_tool(
        description="Consulta a lista e o status de todas as solicitações de desenvolvimento enviadas para o Antigravity."
    )
    async def consultar_solicitacoes_antigravity(self) -> str:
        raiz_projeto = _RAIZ_PROJETO
        caminho_json = os.path.join(raiz_projeto, "solicitacoes_antigravity.json")
        if not os.path.isfile(caminho_json):
            return "Nenhuma solicitação de desenvolvimento registrada no momento."

        try:
            with open(caminho_json, "r", encoding="utf-8") as f:
                tarefas = json.load(f)
            if not tarefas:
                return "Nenhuma solicitação de desenvolvimento pendente."

            resumo = [f"Total de {len(tarefas)} solicitações registradas:"]
            for t in tarefas[-5:]:
                resumo.append(f"• #{t['id']} [{t['status']}]: {t['titulo']} ({t['arquivo_sugerido']})")
            return "\n".join(resumo)
        except Exception as e:
            return f"Aviso ao consultar solicitações: {e}"

    @function_tool(
        description=(
            "Executa uma tarefa de desenvolvimento autônoma usando o Motor Antigravity integrado no Jarvis. "
            "O Antigravity lê o repositório, escreve e edita arquivos cirurgicamente, executa comandos no terminal PowerShell, "
            "valida e corrige erros até concluir a implementação. "
            "Use sempre que o usuário pedir para o Jarvis implementar, programar, criar uma função, corrigir um bug, "
            "ou alterar o código do Jarvis ou do projeto diretamente por aqui."
        )
    )
    async def executar_tarefa_antigravity(
        self,
        tarefa: str,
        arquivo_alvo: str = "",
        id_solicitacao: int = 0,
    ) -> str:
        tarefa_limpa = (tarefa or "").strip()
        if not tarefa_limpa:
            return "Aviso: informe a tarefa de desenvolvimento que o Antigravity deve executar."

        engine = obter_antigravity_engine()

        # Abre o painel Antigravity no HUD do Jarvis para o usuário ver o console em tempo real
        try:
            if self.board_room and self.board_room.local_participant:
                payload_hud = {"type": "hud_panel_toggle", "panel": "antigravity", "action": "open"}
                await self.board_room.local_participant.publish_data(
                    json.dumps(payload_hud, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.hud",
                )
        except Exception:
            pass

        # Callback para transmitir cada passo do Antigravity em tempo real para a sala LiveKit
        async def _on_antigravity_event(evento: dict):
            try:
                if self.board_room and self.board_room.local_participant:
                    payload = {
                        "type": "antigravity_step",
                        "step": evento,
                    }
                    await self.board_room.local_participant.publish_data(
                        json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                        reliable=True,
                        topic="jarvis.antigravity",
                    )
            except Exception as e:
                logger_memoria.warning(f"Erro ao transmitir evento Antigravity: {e}")

        if id_solicitacao > 0:
            AntigravityEngine.atualizar_status_fila(id_solicitacao, "em_progresso")

        # Notifica o usuário por broadcast de início
        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps({
                        "type": "antigravity_status",
                        "estado": "pensando",
                        "tarefa": tarefa_limpa,
                        "isExecuting": True,
                        "open_panel": True,
                    }, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.antigravity",
                )
        except Exception:
            pass

        resultado = await engine.executar_tarefa(
            prompt_tarefa=tarefa_limpa,
            arquivo_alvo=arquivo_alvo,
            max_passos=16,
            on_event=_on_antigravity_event,
        )

        sucesso = resultado.get("sucesso", False)
        resumo = resultado.get("resumo", "")
        arquivos = resultado.get("arquivos_alterados", [])
        passos = resultado.get("passos_executados", 0)

        if id_solicitacao > 0:
            novo_status = "concluida" if sucesso else "falha"
            AntigravityEngine.atualizar_status_fila(id_solicitacao, novo_status, resumo)

        if sucesso:
            arqs_str = ", ".join(arquivos) if arquivos else "arquivos do projeto"
            return (
                f"Chefe, o motor Antigravity concluiu a tarefa com sucesso em {passos} passos! "
                f"Arquivos alterados: {arqs_str}. "
                f"Resumo da execução: {resumo}"
            )
        else:
            return (
                f"Aviso: O motor Antigravity encontrou dificuldades na execução da tarefa. "
                f"Resumo: {resumo}"
            )

    @function_tool(
        description="Executa a próxima solicitação de desenvolvimento pendente na fila do Antigravity."
    )
    async def executar_proxima_solicitacao_antigravity(self) -> str:
        raiz_projeto = _RAIZ_PROJETO
        caminho_json = os.path.join(raiz_projeto, "solicitacoes_antigravity.json")
        if not os.path.isfile(caminho_json):
            return "Nenhuma solicitação pendente no momento."

        try:
            with open(caminho_json, "r", encoding="utf-8") as f:
                tarefas = json.load(f)
            pendentes = [t for t in tarefas if t.get("status") == "pendente"]
            if not pendentes:
                return "Todas as solicitações de desenvolvimento já foram concluídas!"

            proxima = pendentes[0]
            desc = proxima.get("descricao") or proxima.get("titulo")
            alvo = proxima.get("arquivo_sugerido", "")
            tid = proxima.get("id", 0)

            return await self.executar_tarefa_antigravity(tarefa=desc, arquivo_alvo=alvo, id_solicitacao=tid)
        except Exception as e:
            return f"Aviso ao executar próxima solicitação: {e}"

    @function_tool(
        description="Abre ou fecha o painel do Antigravity Engine no HUD da interface do Jarvis."
    )
    async def alternar_painel_antigravity(self, acao: str = "abrir") -> str:
        abrir = acao.lower().strip() in ("abrir", "open", "mostrar", "exibir")
        try:
            if self.board_room and self.board_room.local_participant:
                payload = {
                    "type": "hud_panel_toggle",
                    "panel": "antigravity",
                    "action": "open" if abrir else "close",
                }
                await self.board_room.local_participant.publish_data(
                    json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.hud",
                )
                return f"Painel do Antigravity {'aberto' if abrir else 'fechado'} com sucesso."
        except Exception as e:
            return f"Aviso ao alternar painel Antigravity: {e}"
        return "Comando processado."

    @function_tool(
        description=(
            "Reverte (git) alterações de código não salvas, a pedido do usuário. "
            "Chame com confirmado=False para listar o que será perdido, peça confirmação e só então "
            "use confirmado=True."
        )
    )
    async def reverter_ultima_alteracao_codigo(self, caminho_arquivo: str = "", confirmado: bool = False) -> str:
        try:
            raiz_projeto = _RAIZ_PROJETO
            rel = "."
            if caminho_arquivo:
                alvo = self._resolver_caminho_projeto(caminho_arquivo)
                rel = os.path.relpath(alvo, raiz_projeto)

            if not confirmado:
                status = await asyncio.to_thread(
                    subprocess.run,
                    ["git", "-c", "core.quotepath=false", "status", "--short", "--", rel],
                    cwd=raiz_projeto,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    timeout=10,
                )
                if status.returncode != 0:
                    return f"Aviso ao consultar o Git: {status.stderr or status.stdout}"
                # 2ª coluna = alteração ainda não salva no Git (o que o checkout descarta).
                pendentes = [
                    linha for linha in status.stdout.splitlines()
                    if len(linha) > 3 and linha[1] != " " and not linha.startswith("??")
                ]
                if not pendentes:
                    return "Não há alterações não salvas para reverter."
                lista = "\n".join(pendentes[:30])
                if len(pendentes) > 30:
                    lista += f"\n... e mais {len(pendentes) - 30} arquivo(s)"
                return (
                    f"NADA foi revertido. {len(pendentes)} arquivo(s) perderiam as alterações:\n{lista}\n"
                    "Peça confirmação ao usuário. Somente se ele confirmar, chame novamente informando que o "
                    "usuário CONFIRMOU, com o mesmo alvo e confirmado=True."
                )

            cmd = ["git", "checkout", "--", rel]
            res = await asyncio.to_thread(
                subprocess.run,
                cmd,
                cwd=raiz_projeto,
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=5,
            )
            if res.returncode == 0:
                return "Código revertido com sucesso ao estado seguro do Git."
            return f"Aviso ao reverter código: {res.stderr or res.stdout}"
        except Exception as e:
            return f"Aviso: Erro ao executar reversão Git: {e}"

    @function_tool(
        description=(
            "Faz commit e envia (git push) todas as alterações recentes do projeto Jarvis para o GitHub. "
            "Use sempre que você fizer uma melhoria no código e o usuário pedir para salvar no GitHub ou sincronizar com o outro PC."
        )
    )
    async def salvar_e_enviar_para_github(self, mensagem_commit: str = "feat: melhoria automatica implementada pelo Jarvis") -> str:
        msg = (mensagem_commit or "feat: melhoria automatica implementada pelo Jarvis").strip().replace('"', '\"')
        raiz = _RAIZ_PROJETO
        try:
            def _git_run(args):
                return subprocess.run(
                    ["git"] + args,
                    cwd=raiz,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    timeout=20,
                )

            # 1. git add -A
            add_res = await asyncio.to_thread(_git_run, ["add", "-A"])
            if add_res.returncode != 0:
                return f"Aviso ao preparar arquivos (git add): {add_res.stderr}"

            # 2. git commit -m
            commit_res = await asyncio.to_thread(_git_run, ["commit", "-m", msg])
            if commit_res.returncode != 0 and "nothing to commit" not in commit_res.stdout.lower():
                return f"Aviso ao registrar commit: {commit_res.stderr or commit_res.stdout}"

            # 3. git push -u origin <branch ativa>
            branch_res = await asyncio.to_thread(_git_run, ["rev-parse", "--abbrev-ref", "HEAD"])
            branch = branch_res.stdout.strip()
            if branch_res.returncode != 0 or not branch or branch == "HEAD":
                return f"Aviso: não foi possível identificar a branch ativa; nada foi enviado ao GitHub. {branch_res.stderr}"
            push_res = await asyncio.to_thread(_git_run, ["push", "-u", "origin", branch])
            if push_res.returncode != 0:
                return f"Aviso ao enviar para o GitHub (git push): {push_res.stderr or push_res.stdout}"

            return f"Todas as melhorias foram salvas e enviadas para o seu GitHub (branch '{branch}') com SUCESSO! O outro computador já pode receber a atualização."
        except Exception as e:
            return f"Aviso: Houve um erro ao sincronizar com o GitHub: {e}"

    @function_tool(
        description=(
            "Instala uma biblioteca Python no ambiente virtual do Jarvis usando o pip "
            "(ex.: 'pip install pandas', 'pydub', 'openpyxl', 'matplotlib')."
        )
    )
    async def instalar_biblioteca_python(self, nome_da_biblioteca: str) -> str:
        pacote = (nome_da_biblioteca or "").strip().replace("pip", "").replace("install", "").strip()
        if not pacote:
            return "Aviso: informe o nome da biblioteca que deseja instalar."

        py_exe = sys.executable
        try:
            print(f"[ENGENHARIA] Instalando biblioteca: {pacote}")
            res = await asyncio.to_thread(
                subprocess.run,
                [py_exe, "-m", "pip", "install", pacote, "--quiet"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=60,
            )
            if res.returncode == 0:
                return f"Biblioteca '{pacote}' instalada com sucesso no ambiente Python do Jarvis!"
            return f"Aviso ao instalar '{pacote}': {res.stderr or res.stdout}"
        except Exception as e:
            return f"Aviso: Erro ao instalar biblioteca: {e}"
