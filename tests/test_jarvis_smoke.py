"""Suíte de testes automatizados de fumaça e integridade do projeto JARVIS."""

from __future__ import annotations

import os
from pathlib import Path
import py_compile
import re
import sys
import tempfile
import unittest
import zipfile

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


class TestJarvisIntegridade(unittest.TestCase):
    def test_01_py_compile_todos_modulos_backend(self) -> None:
        arquivos = list(BACKEND_DIR.glob("*.py")) + list((BACKEND_DIR / "tools_modulos").glob("*.py"))
        self.assertGreaterEqual(len(arquivos), 15)
        for arq in arquivos:
            with self.subTest(arquivo=arq.name):
                py_compile.compile(str(arq), doraise=True)

    def test_02_sem_senhas_pessoais_hardcoded_no_codigo(self) -> None:
        arquivos = list(BACKEND_DIR.glob("*.py")) + list((BACKEND_DIR / "tools_modulos").glob("*.py"))
        padrao = re.compile(r"""["'](?:2138|879)["']""")
        for arq in arquivos:
            conteudo = arq.read_text(encoding="utf-8", errors="replace")
            self.assertIsNone(
                padrao.search(conteudo),
                f"Senha pessoal hardcoded encontrada em {arq.name}",
            )

    def test_03_modelos_config_e_usuario_perfil(self) -> None:
        import modelos_config
        import usuario_perfil

        self.assertTrue(modelos_config.MODELO_LIVE_PADRAO)
        self.assertTrue(modelos_config.MODELOS_RAPIDO)
        self.assertTrue(modelos_config.MODELOS_PROFUNDO)
        self.assertTrue(modelos_config.MODELO_EMBEDDING)

        senhas = usuario_perfil.obter_senhas_pdf_padrao()
        self.assertIsInstance(senhas, list)
        self.assertIn("", senhas)
        self.assertIsInstance(usuario_perfil.obter_nome_usuario(), str)

    def test_04_especialistas_kb_extracao_rag_e_custom_agents(self) -> None:
        import jarvis_especialistas_kb as kb

        orig_root = kb.KB_ROOT_DIR
        orig_json = kb.KB_JSON_PATH
        orig_custom = kb.CUSTOM_AGENTS_PATH
        orig_files = kb.KB_FILES_DIR
        orig_texts = kb.KB_TEXTS_DIR
        orig_chroma = kb.CHROMA_DIR

        try:
            with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
                tmp = Path(td)
                kb.KB_ROOT_DIR = tmp / "kb"
                kb.KB_JSON_PATH = kb.KB_ROOT_DIR / "kb.json"
                kb.CUSTOM_AGENTS_PATH = kb.KB_ROOT_DIR / "custom_agents.json"
                kb.KB_FILES_DIR = kb.KB_ROOT_DIR / "arquivos"
                kb.KB_TEXTS_DIR = kb.KB_ROOT_DIR / "textos"
                kb.CHROMA_DIR = tmp / "chroma_empty"

                # TXT
                p_txt = tmp / "guia.txt"
                p_txt.write_text("Regra clinica protocolo anestesia odontologica", encoding="utf-8")
                s1, t1 = kb.extrair_conteudo_arquivo(str(p_txt), "text/plain", "Guia")
                self.assertEqual(s1, "ok")
                self.assertIn("protocolo anestesia", t1)

                # DOCX
                p_docx = tmp / "manual.docx"
                with zipfile.ZipFile(p_docx, "w") as z:
                    z.writestr(
                        "word/document.xml",
                        "<w:document xmlns:w='http://schemas.openxmlformats.org/wordprocessingml/2006/main'>"
                        "<w:body><w:p><w:r><w:t>Contrato social validado</w:t></w:r></w:p></w:body></w:document>",
                    )
                s2, t2 = kb.extrair_conteudo_arquivo(str(p_docx), "", "Manual")
                self.assertEqual(s2, "ok")
                self.assertIn("Contrato social validado", t2)

                # XLSX
                p_xlsx = tmp / "planilha.xlsx"
                with zipfile.ZipFile(p_xlsx, "w") as z:
                    z.writestr(
                        "[Content_Types].xml",
                        "<Types xmlns='http://schemas.openxmlformats.org/package/2006/content-types'>"
                        "<Default Extension='rels' ContentType='application/vnd.openxmlformats-package.relationships+xml'/>"
                        "<Default Extension='xml' ContentType='application/xml'/>"
                        "<Override PartName='/xl/workbook.xml' "
                        "ContentType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'/>"
                        "<Override PartName='/xl/worksheets/sheet1.xml' "
                        "ContentType='application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'/>"
                        "<Override PartName='/xl/sharedStrings.xml' "
                        "ContentType='application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml'/>"
                        "</Types>",
                    )
                    z.writestr(
                        "_rels/.rels",
                        "<Relationships xmlns='http://schemas.openxmlformats.org/package/2006/relationships'>"
                        "<Relationship Id='rId1' "
                        "Type='http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument' "
                        "Target='xl/workbook.xml'/>"
                        "</Relationships>",
                    )
                    z.writestr(
                        "xl/_rels/workbook.xml.rels",
                        "<Relationships xmlns='http://schemas.openxmlformats.org/package/2006/relationships'>"
                        "<Relationship Id='rId1' "
                        "Type='http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet' "
                        "Target='worksheets/sheet1.xml'/>"
                        "<Relationship Id='rId2' "
                        "Type='http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings' "
                        "Target='sharedStrings.xml'/>"
                        "</Relationships>",
                    )
                    z.writestr(
                        "xl/sharedStrings.xml",
                        "<sst xmlns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'>"
                        "<si><t>Ativo</t></si><si><t>WDO</t></si></sst>",
                    )
                    z.writestr(
                        "xl/workbook.xml",
                        "<workbook xmlns='http://schemas.openxmlformats.org/spreadsheetml/2006/main' "
                        "xmlns:r='http://schemas.openxmlformats.org/officeDocument/2006/relationships'>"
                        "<sheets><sheet name='Mercado' sheetId='1' r:id='rId1'/></sheets></workbook>",
                    )
                    z.writestr(
                        "xl/worksheets/sheet1.xml",
                        "<worksheet xmlns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'>"
                        "<sheetData><row r='1'><c r='A1' t='s'><v>0</v></c>"
                        "<c r='B1' t='s'><v>1</v></c></row></sheetData></worksheet>",
                    )
                s3, t3 = kb.extrair_conteudo_arquivo(str(p_xlsx), "", "Planilha")
                self.assertEqual(s3, "ok")
                self.assertIn("Ativo | WDO", t3)

                # PPTX
                p_pptx = tmp / "aula.pptx"
                with zipfile.ZipFile(p_pptx, "w") as z:
                    z.writestr(
                        "ppt/slides/slide1.xml",
                        "<p:sld xmlns:p='http://schemas.openxmlformats.org/presentationml/2006/main' "
                        "xmlns:a='http://schemas.openxmlformats.org/drawingml/2006/main'>"
                        "<p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Slide Operacional WDO</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>",
                    )
                s4, t4 = kb.extrair_conteudo_arquivo(str(p_pptx), "", "Aula")
                self.assertEqual(s4, "ok")
                self.assertIn("Slide Operacional WDO", t4)

                # Chunking + Custom Agents + RAG lexical fallback + Contexto
                chunks = kb._dividir_em_chunks("A " * 800, chunk_size=300, overlap=50)
                self.assertGreater(len(chunks), 2)

                kb.salvar_agentes_customizados(
                    [
                        {
                            "id": "contador_fiscal",
                            "nome": "Contador Fiscal",
                            "descricao": "IR e Carne-Leao",
                            "instrucoes": "Sempre conferir recibos com CPF.",
                            "voz": "Orus",
                            "cor": "emerald",
                            "modo_padrao": "profundo",
                        }
                    ]
                )
                customs = kb.carregar_agentes_customizados()
                self.assertEqual(len(customs), 1)
                self.assertEqual(customs[0]["id"], "contador_fiscal")

                kb.salvar_kb(
                    {
                        "agents": {
                            "clinica": {
                                "cards": [
                                    {
                                        "id": "c1",
                                        "titulo": "Anestesia",
                                        "instrucoes": "Sempre checar alergias antes do procedimento.",
                                        "ativo": True,
                                        "arquivos": [
                                            {
                                                "id": "a1",
                                                "nome": "guia.txt",
                                                "caminho": str(p_txt),
                                                "extracao_status": "ok",
                                                "texto_extraido": t1,
                                            }
                                        ],
                                    }
                                ],
                                "sites": [
                                    {
                                        "id": "s1",
                                        "nome": "OdontoPro",
                                        "url": "https://app.exemplo.com",
                                        "instrucoes": "Consultar agenda",
                                        "usuario": "dr",
                                        "tem_senha_cofre": True,
                                        "ativo": True,
                                    }
                                ],
                            }
                        }
                    }
                )
                ctx = kb.obter_contexto_conhecimento_especialista("clinica", consulta="protocolo anestesia")
                self.assertIn("Anestesia", ctx)
                self.assertIn("AUTO-LOGIN ATIVO", ctx)
                self.assertIn("TRECHOS MAIS RELEVANTES DOS ARQUIVOS (RAG)", ctx)
        finally:
            kb.KB_ROOT_DIR = orig_root
            kb.KB_JSON_PATH = orig_json
            kb.CUSTOM_AGENTS_PATH = orig_custom
            kb.KB_FILES_DIR = orig_files
            kb.KB_TEXTS_DIR = orig_texts
            kb.CHROMA_DIR = orig_chroma

    def test_05_agents_team_aliases_voz_e_customizado(self) -> None:
        import jarvis_agents_team as team
        import jarvis_especialistas_kb as kb

        orig_custom = kb.CUSTOM_AGENTS_PATH
        try:
            with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
                kb.CUSTOM_AGENTS_PATH = Path(td) / "custom_agents.json"
                kb.CUSTOM_AGENTS_PATH.write_text(
                    '[{"id": "contador_teste", "nome": "Contador Teste", "voz": "Fenrir", "cor": "cyan", "modo_padrao": "profundo", "descricao": "Fiscal", "instrucoes": "Analise IR"}]',
                    encoding="utf-8",
                )
                self.assertEqual(team.normalizar_id_agente("advogado"), "advogado")
                self.assertEqual(team.normalizar_id_agente("contador teste"), "contador_teste")
                self.assertEqual(team.obter_voz_especialista("clinica", "Puck"), "Aoede")
                # Garante que nunca repete a voz atual do JARVIS
                self.assertNotEqual(team.obter_voz_especialista("advogado", "Orus"), "Orus")
                prompt_voz = team.construir_instrucao_voz_especialista("contador_teste", "BASE")
                self.assertIn("CONTADOR TESTE", prompt_voz)
        finally:
            kb.CUSTOM_AGENTS_PATH = orig_custom

    def test_06_assistant_preserva_todas_as_tools_com_mixins(self) -> None:
        from livekit.agents.llm.tool_context import is_function_tool

        os.environ.setdefault("GOOGLE_API_KEY", "test-key-offline")
        import agent as agent_mod

        Assistant = agent_mod.Assistant
        tool_names = []
        for attr_name in dir(Assistant):
            try:
                member = getattr(Assistant, attr_name)
            except Exception:
                continue
            if is_function_tool(member):
                tool_names.append(attr_name)

        self.assertGreaterEqual(len(tool_names), 190, f"Esperado >= 190 tools, encontrado {len(tool_names)}")
        for esperada in (
            "clinica_cadastrar_paciente",
            "clinica_relatorio_ir",
            "navegar_e_consultar_site",
            "abrir_navegador_jarvis",
            "salvar_credencial_site_cofre",
            "conectar_tiktok_live",
            "obter_status_tiktok_live",
            "trocar_agente_ativo",
            "delegar_para_especialista",
            "controlar_janela_jarvis",
            "controlar_painel_hud",
        ):
            self.assertIn(esperada, tool_names, f"Tool ausente após modularização: {esperada}")

    def test_07_controle_janela_jarvis_e_hud_completo(self) -> None:
        import asyncio
        import json
        from unittest.mock import AsyncMock, patch

        os.environ.setdefault("GOOGLE_API_KEY", "test-key-offline")
        import agent as agent_mod
        import jarvis_hub_router as hub_router

        self.assertIn("controlar_janela_jarvis", hub_router.FERRAMENTAS_DIRETAS_VOZ)
        self.assertIn("controlar_painel_hud", hub_router.FERRAMENTAS_DIRETAS_VOZ)

        inst = agent_mod.Assistant.__new__(agent_mod.Assistant)
        inst._active_notebook_id = None
        inst._workspace_panel_open = False
        inst._ultimo_texto_notebook_transcrito = ""
        inst._resolver_caderno_por_nome = lambda _x: None

        publicados: list[tuple[dict, str]] = []

        class _DummyLocalParticipant:
            async def publish_data(self, raw_data, reliable=True, topic=""):
                txt = raw_data.decode("utf-8") if isinstance(raw_data, (bytes, bytearray)) else str(raw_data)
                publicados.append((json.loads(txt), topic))

        class _DummyRoom:
            local_participant = _DummyLocalParticipant()

        inst.board_room = _DummyRoom()

        async def _rodar():
            await inst.controlar_janela_jarvis("maximizar")
            await inst.controlar_janela_jarvis("minimizar")
            await inst.controlar_janela_jarvis("restaurar")
            await inst.controlar_janela_jarvis("mover_monitor", "2")
            await inst.maximizar_ou_restaurar_item_ou_janela("você")
            await inst.minimizar_item_ou_janela("você")
            await inst.controlar_painel_hud("chat", "abrir")
            await inst.controlar_painel_hud("especialistas", "abrir")
            await inst.controlar_painel_hud("memorias", "abrir")
            await inst.controlar_painel_hud("voz", "abrir")
            # Estado de painel (não da janela): maximizar/minimizar/restaurar um painel e todos
            await inst.controlar_painel_hud("whatsapp", "maximizar")
            await inst.controlar_painel_hud("minimizar o painel de especialistas", "abrir")
            await inst.controlar_painel_hud("todos", "minimizar")
            await inst.controlar_painel_hud("todos", "restaurar")
            # Sem painel citado, continua sendo a janela
            await inst.controlar_painel_hud("janela", "minimizar")

        with patch.object(inst, "_restaurar_jarvis_se_minimizado_sync", return_value=False):
            asyncio.run(_rodar())

        topics = [t for _, t in publicados]
        self.assertTrue(all(t == "jarvis.hud" for t in topics))
        window_actions = [p.get("action") for p, _ in publicados if p.get("type") == "jarvis_window_control"]
        self.assertEqual(
            window_actions,
            ["maximize", "minimize", "restore", "move_monitor", "maximize", "minimize", "minimize"],
        )
        hud_panels = [
            (p.get("panel"), p.get("action"))
            for p, _ in publicados
            if p.get("type") == "jarvis_hud_control"
        ]
        self.assertEqual(
            hud_panels,
            [
                ("chat", "open"),
                ("specialists", "open"),
                ("memories", "open"),
                ("voice_settings", "open"),
                ("whatsapp", "maximize"),
                ("specialists", "minimize"),
                ("all", "minimize"),
                ("all", "restore"),
            ],
        )

    def test_08_memoria_curto_prazo_persistente_e_contexto_boot(self) -> None:
        import json
        import time

        os.environ.setdefault("GOOGLE_API_KEY", "test-key-offline")
        import agent as agent_mod
        import jarvis_hub_router as hub_router

        self.assertIn("consultar_memoria_curto_prazo", hub_router.FERRAMENTAS_DIRETAS_VOZ)
        self.assertNotIn(
            "consultar_memoria_curto_prazo",
            hub_router.DOMINIOS_HUB["hub_memoria"]["tools"],
        )

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            tmp = Path(td)
            estado_path = tmp / "memoria_curto_prazo.json"
            chat_path = tmp / "historico_chat_jarvis.json"

            mem1 = agent_mod.MemoriaCurtoPrazo(
                capacidade=40,
                arquivo_estado=str(estado_path),
                arquivo_chat=str(chat_path),
            )
            # Ruído de boot deve ser ignorado
            mem1.registrar(
                "USUARIO",
                "Inicialização concluída. Fale imediatamente em voz alta: E aí, chefe!",
            )
            mem1.registrar("JARVIS", "E aí, chefe! Sistemas online, tudo pronto por aqui.")
            mem1.registrar("USUARIO", "Mas o que é esse espaço Shein?")
            mem1.registrar("JARVIS", "É o Espaço Schengen na Europa, chefe.")

            analise_longa = (
                "Título principal: REGRAS QUE NINGUÉM TE CONTA NA EUROPA.\n"
                + ("Item 1: Banheiro público é pago, leve moedas. Item 2: Água no restaurante é cobrada. " * 6)
                + "\nItem 3 (destacado por seta vermelha): Schengen = 90 dias a cada 180, somando tudo."
            )
            self.assertGreater(len(analise_longa), 500)
            anexo_img = tmp / "europa.jpg"
            anexo_img.write_bytes(b"fake-jpg")
            mem1.registrar_anexo(
                nomes=["europa.jpg"],
                mensagem="Mandei para você aí no chat.",
                analise=analise_longa,
                anexos_meta=[{"nome": "europa.jpg", "caminho": str(anexo_img), "tipo": "imagem", "mime": "image/jpeg"}],
            )

            # Simula mensagens extras persistidas só pelo frontend em historico_chat_jarvis.json
            agora_ms = int(time.time() * 1000)
            chat_path.write_text(
                json.dumps(
                    [
                        {
                            "id": "m-boot",
                            "role": "assistant",
                            "text": "Sistemas online, chefe.",
                            "timestamp": agora_ms - 5000,
                        },
                        {
                            "id": "m-u2",
                            "role": "user",
                            "text": "Continua a explicação sobre a seta vermelha da foto.",
                            "timestamp": agora_ms - 1000,
                        },
                    ],
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )

            # Nova instância (reconexão / reinício) carrega tudo do disco automaticamente
            mem2 = agent_mod.MemoriaCurtoPrazo(
                capacidade=40,
                arquivo_estado=str(estado_path),
                arquivo_chat=str(chat_path),
            )
            bloco_boot = mem2.gerar_bloco_contexto_boot()
            resumo_completo = mem2.resumo(ultimos=20, incluir_anexos=True)

            self.assertIn("MEMÓRIA DE CONTEXTO E CURTO PRAZO", bloco_boot)
            self.assertIn("Mas o que é esse espaço Shein?", bloco_boot)
            self.assertIn("Continua a explicação sobre a seta vermelha da foto.", bloco_boot)
            self.assertIn("Schengen = 90 dias a cada 180, somando tudo.", bloco_boot)
            self.assertIn("Schengen = 90 dias a cada 180, somando tudo.", resumo_completo)
            self.assertNotIn("Inicialização concluída.", bloco_boot)
            self.assertEqual(len(mem2.obter_ultimos_anexos_meta()), 1)

    def test_09_rascunho_email_ao_vivo_e_confirmacao(self) -> None:
        import asyncio
        import json
        from unittest.mock import AsyncMock, patch

        os.environ.setdefault("GOOGLE_API_KEY", "test-key-offline")
        import agent as agent_mod
        import jarvis_hub_router as hub_router

        self.assertIn("abrir_ou_atualizar_rascunho_email", hub_router.FERRAMENTAS_DIRETAS_VOZ)
        self.assertNotIn(
            "abrir_ou_atualizar_rascunho_email",
            hub_router.DOMINIOS_HUB["hub_gmail"]["tools"],
        )

        inst = agent_mod.Assistant.__new__(agent_mod.Assistant)
        inst._rascunho_email = {
            "aberto": False,
            "para": "",
            "cc": "",
            "assunto": "",
            "mensagem": "",
            "anexos": [],
            "status": "rascunho",
            "erro": "",
        }

        publicados: list[tuple[dict, str]] = []

        class _DummyLocalParticipant:
            async def publish_data(self, raw_data, reliable=True, topic=""):
                txt = raw_data.decode("utf-8") if isinstance(raw_data, (bytes, bytearray)) else str(raw_data)
                publicados.append((json.loads(txt), topic))

        class _DummyRoom:
            local_participant = _DummyLocalParticipant()

        inst.board_room = _DummyRoom()

        async def _rodar():
            await inst.abrir_ou_atualizar_rascunho_email(para="rafael@exemplo.com")
            await inst.abrir_ou_atualizar_rascunho_email(assunto="Assunto Ao Vivo")
            await inst.abrir_ou_atualizar_rascunho_email(mensagem="Corpo escrito na hora.")
            with patch.object(inst, "confirmar_e_enviar_email", new_callable=AsyncMock) as mock_env:
                res = await inst.enviar_email_gmail(
                    para="rafael@exemplo.com",
                    assunto="Teste Final",
                    mensagem="Teste JARV 4",
                    confirmado=False,
                )
                mock_env.assert_not_awaited()
                self.assertIn("NÃO enviado ainda", res)

        asyncio.run(_rodar())

        rascunhos = [p for p, t in publicados if t == "jarvis.email" and p.get("type") == "jarvis_email_draft"]
        # Cada chamada publica _abrir_rascunho_imediato + _publicar_rascunho_email atualizado; verificamos os estados progressivos
        paras = [r.get("para") for r in rascunhos]
        assuntos = [r.get("assunto") for r in rascunhos]
        mensagens = [r.get("mensagem") for r in rascunhos]
        self.assertIn("rafael@exemplo.com", paras)
        self.assertIn("Assunto Ao Vivo", assuntos)
        self.assertIn("Corpo escrito na hora.", mensagens)
        self.assertIn("Teste JARV 4", mensagens)

    def test_10_whatsapp_pro_tools_e_alertas_vip(self) -> None:
        import asyncio
        from livekit.agents.llm.tool_context import is_function_tool

        os.environ.setdefault("GOOGLE_API_KEY", "test-key-offline")
        import agent as agent_mod
        import jarvis_hub_router as hub_router
        import jarvis_power_tools as power_tools
        import tools_modulos.whatsapp_pro_tools as wpro

        Assistant = agent_mod.Assistant
        esperadas_pro = (
            "analisar_midia_whatsapp",
            "enviar_nota_voz_whatsapp",
            "acao_mensagem_whatsapp",
            "enviar_conteudo_especial_whatsapp",
            "gerenciar_grupo_whatsapp",
            "gerenciar_conversa_whatsapp",
            "configurar_alerta_vip_whatsapp",
            "gerenciar_instancia_whatsapp",
        )
        for nome in esperadas_pro:
            member = getattr(Assistant, nome, None)
            self.assertIsNotNone(member, f"Tool PRO ausente no Assistant: {nome}")
            self.assertTrue(is_function_tool(member), f"{nome} precisa ser @function_tool")
            self.assertIn(nome, hub_router.DOMINIOS_HUB["hub_whatsapp"]["tools"])

        # URLs multi-instância
        u1, p1, i1 = power_tools.obter_url_whatsapp_bridge("pessoal")
        u2, p2, i2 = power_tools.obter_url_whatsapp_bridge("clinica")
        self.assertEqual((u1, p1, i1), ("http://127.0.0.1:3011", 3011, "pessoal"))
        self.assertEqual((u2, p2, i2), ("http://127.0.0.1:3012", 3012, "clinica"))

        # Persistência de alertas VIP
        orig_vip_path = wpro._CAMINHO_ALERTAS_VIP
        try:
            with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
                wpro._CAMINHO_ALERTAS_VIP = str(Path(td) / "alertas_whatsapp_vip.json")
                inst = Assistant.__new__(Assistant)

                async def _rodar_vip():
                    r_add = await inst.configurar_alerta_vip_whatsapp(
                        acao="adicionar",
                        contato="Camille",
                        palavras_chave="urgente, consulta",
                        auto_transcrever_audio=True,
                    )
                    r_list = await inst.configurar_alerta_vip_whatsapp(acao="listar")
                    r_rem = await inst.configurar_alerta_vip_whatsapp(acao="remover", contato="Camille")
                    return r_add, r_list, r_rem

                r_add, r_list, r_rem = asyncio.run(_rodar_vip())
                self.assertIn("Alerta VIP configurado", r_add)
                self.assertIn("Camille", r_list)
                self.assertIn("urgente, consulta", r_list)
                self.assertIn("Removida(s) 1 regra(s)", r_rem)
        finally:
            wpro._CAMINHO_ALERTAS_VIP = orig_vip_path

    def test_11_abrir_conversa_whatsapp_direta(self) -> None:
        import asyncio
        import json
        from unittest.mock import patch

        os.environ.setdefault("GOOGLE_API_KEY", "test-key-offline")
        import agent as agent_mod
        import jarvis_hub_router as hub_router
        import tools_modulos.whatsapp_pro_tools as wpro

        self.assertIn("abrir_conversa_whatsapp", hub_router.FERRAMENTAS_DIRETAS_VOZ)
        self.assertNotIn(
            "abrir_conversa_whatsapp",
            hub_router.DOMINIOS_HUB["hub_whatsapp"]["tools"],
        )

        inst = agent_mod.Assistant.__new__(agent_mod.Assistant)
        publicados: list[tuple[dict, str]] = []

        class _DummyLocalParticipant:
            async def publish_data(self, raw_data, reliable=True, topic=""):
                txt = raw_data.decode("utf-8") if isinstance(raw_data, (bytes, bytearray)) else str(raw_data)
                publicados.append((json.loads(txt), topic))

        class _DummyRoom:
            local_participant = _DummyLocalParticipant()

        inst.board_room = _DummyRoom()

        class _FakeResp:
            content = b"{}"

            def json(self):
                return {
                    "ok": True,
                    "found": True,
                    "jid": "5511999999999@s.whatsapp.net",
                    "name": "Rafael Muniz",
                    "phone": "+5511999999999",
                }

        with (
            patch.object(wpro, "_obter_bridge_pronta", return_value=("http://127.0.0.1:3011", "pessoal", "")),
            patch.object(wpro.httpx, "get", return_value=_FakeResp()),
        ):
            res = asyncio.run(inst.abrir_conversa_whatsapp("Rafael Muniz"))

        self.assertIn("Rafael Muniz", res)
        self.assertIn("aberta na tela", res)
        self.assertEqual(len(publicados), 1)
        pkt, topic = publicados[0]
        self.assertEqual(topic, "jarvis.hud")
        self.assertEqual(pkt["type"], "jarvis_whatsapp_open_chat")
        self.assertEqual(pkt["jid"], "5511999999999@s.whatsapp.net")
        self.assertEqual(pkt["name"], "Rafael Muniz")

    def test_12_clinica_precadastro_token_ciclo_completo(self) -> None:
        from livekit.agents.llm.tool_context import is_function_tool

        os.environ.setdefault("GOOGLE_API_KEY", "test-key-offline")
        import agent as agent_mod
        import clinica_odonto
        import jarvis_hub_router as hub_router

        self.assertTrue(is_function_tool(getattr(agent_mod.Assistant, "clinica_enviar_link_precadastro", None)))
        self.assertIn("clinica_enviar_link_precadastro", hub_router.DOMINIOS_HUB["hub_clinica_odonto"]["tools"])

        # Gera CPF válido para teste sem depender de número pessoal
        base9 = [1, 2, 3, 4, 5, 6, 7, 8, 9]
        s1 = sum(d * (10 - i) for i, d in enumerate(base9))
        d1 = (s1 * 10) % 11
        d1 = 0 if d1 == 10 else d1
        base10 = base9 + [d1]
        s2 = sum(d * (11 - i) for i, d in enumerate(base10))
        d2 = (s2 * 10) % 11
        d2 = 0 if d2 == 10 else d2
        cpf_teste = "".join(str(x) for x in (base10 + [d2]))

        orig_db = clinica_odonto._DB_PATH
        try:
            with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
                clinica_odonto._DB_PATH = str(Path(td) / "clinica_test_db.json")

                criado = clinica_odonto.criar_link_precadastro(
                    nome="Paciente Teste",
                    telefone="",
                    data_consulta="10/12 14:00",
                    base_url="http://192.168.0.40:3000",
                    enviar_whatsapp=False,
                )
                self.assertTrue(criado["ok"])
                token = criado["precadastro"]["token"]
                self.assertTrue(criado["url"].endswith(f"/clinica/cadastro/{token}"))

                convite = clinica_odonto.obter_precadastro(token)
                self.assertTrue(convite["ok"])
                self.assertEqual(convite["status"], "pendente")
                self.assertEqual(convite["nome_sugerido"], "Paciente Teste")

                sub = clinica_odonto.submeter_precadastro(
                    token,
                    {
                        "nome": "Paciente Teste Completo",
                        "cpf": cpf_teste,
                        "data_nascimento": "01/01/1990",
                        "telefone": "",
                        "email": "teste@exemplo.com",
                        "convenio": "Particular",
                        "cep": "01001-000",
                        "logradouro": "Praça da Sé",
                        "numero": "100",
                        "bairro": "Sé",
                        "cidade": "São Paulo",
                        "uf": "SP",
                        "queixa_principal": "Limpeza e avaliação",
                        "alergias": "Nenhuma",
                        "medicamentos": "Nenhum",
                        "condicoes": "Nenhuma",
                    },
                )
                self.assertTrue(sub["ok"])
                self.assertEqual(sub["codigo_paciente"], 1)

                ficha = clinica_odonto.obter_paciente(cpf_teste)
                self.assertEqual(ficha["paciente"]["nome"], "Paciente Teste Completo")
                self.assertIn("Praça da Sé, 100", ficha["paciente"]["endereco"])
                self.assertEqual(ficha["paciente"]["anamnese"]["queixa_principal"], "Limpeza e avaliação")
                self.assertEqual(len(ficha["prontuario"]), 1)

                # Segundo uso do mesmo token deve bloquear duplicidade
                reuso = clinica_odonto.submeter_precadastro(token, {"nome": "Outro", "cpf": cpf_teste})
                self.assertFalse(reuso["ok"])
        finally:
            clinica_odonto._DB_PATH = orig_db


if __name__ == "__main__":
    unittest.main()
