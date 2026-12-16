# Diretrizes Obrigatórias — Projeto JARVIS

## Atualização Automática do Git a Cada Melhoria
Sempre que qualquer melhoria, correção ou nova funcionalidade for implementada e validada no projeto **JARVIS** (`PROJETO-JARVIS` / pasta `Jarvis- Aula 01`):

1. **Garantir a branch oficial (`main`):**
   - Certifique-se de operar na branch `main` rastreando `origin/main` (`https://github.com/falecomrafaelmuniz-cloud/PROJETO-JARVIS.git`).
   - Antes de enviar, sincronize eventuais novidades remotas com `git pull --rebase --autostash origin main`.
2. **Proteger dados locais e segredos:**
   - Revise `git status` para nunca versionar `.env`, `credentials.json`, `token.json`, `Memorias_do_Jarvis.txt` ou bancos locais em `memoria_jarvis/`.
   - Se adicionar bibliotecas novas em Python ou Node.js, atualize `backend/requirements.txt` ou `frontend/package.json` + `pnpm-lock.yaml` para que os outros PCs instalem automaticamente na inicialização.
3. **Commit e Push automáticos sem esperar pedido extra:**
   - Ao finalizar e validar a melhoria, execute `git add`, `git commit -m "<tipo>: <descrição clara>"` e `git push origin main` automaticamente.
   - Informe ao usuário o commit enviado e o número da nova versão (`v3.0.<contagem_de_commits>`).

## Cofre de Sites e Login Automático
- Tipos de login já mapeados (senha, botão Google, senhas do Chrome; Make, Clear, gov.br) e como cadastrar cada um: `docs/TIPOS_DE_LOGIN.md`. Ao descobrir um padrão novo, acrescente lá e no motor `_login_por_etapas_sync` em `backend/jarvis_web_agent.py`.
- NUNCA passe senhas pelo chat/voz/modelo: cadastro pelo painel de sites ou pela ferramenta do cofre, que grava no Gerenciador de Credenciais do Windows.

## Regra de Entrada do JARVIS (Modo Clássico Maximizado)
- Sempre que o JARVIS iniciar (tanto no Electron em `frontend/desktop/main.cjs` quanto na interface web em `frontend/components/app/session-view.tsx`), a regra obrigatória de entrada é abrir em **Modo Clássico** (`isOrbMode = false`) com a janela **maximizada pegando toda a tela**.
- O usuário pode alternar manualmente para o Modo Orb ou restaurar a janela durante o uso, mas ao abrir novamente o sistema sempre retorna em Modo Clássico maximizado.

## Regras Universais (Antigravity, Claude Code e qualquer outra IA)
- **Execução 100% autônoma**: NUNCA peça para o usuário localizar, abrir ou editar arquivos (incluindo `.env` ou `.env.local`) nem rodar comandos manualmente. Execute tudo diretamente pelo editor ou terminal integrado.
- **Preservar velocidade da voz**: NUNCA desative o `jarvis_hub_router` nem exponha dezenas de tools cruas direto na sessão Realtime. NUNCA altere `thinking_budget=0` no modelo Gemini Live de voz; raciocínio pesado deve ficar nos agentes especialistas (`jarvis_agents_team`).
- **Event loop sempre livre**: Dentro de qualquer `async def`, NUNCA rode chamadas bloqueantes diretamente. HTTP síncrono (`requests`, `httpx.get`), `subprocess.run`, PowerShell, chamadas Win32 demoradas, leitura/escrita pesada de arquivos, PDF, ChromaDB ou chamadas síncronas do `genai.Client` DEVEM rodar via `await asyncio.to_thread(...)`.
- **Reaproveitar cliente Gemini**: Evite recriar `genai.Client(...)` dentro de cada ferramenta; reutilize cliente compartilhado.
- **Modularidade**: Novas ferramentas devem ser criadas como Mixins em `backend/tools_modulos/` (padrão de `WhatsAppProToolsMixin`, `ClinicaOdontoToolsMixin`, etc.), sem inflar `backend/agent.py`.
- **Segurança**: Comandos destrutivos (apagar pastas/arquivos ou comandos perigosos no terminal) devem exigir confirmação explícita ou enviar para a Lixeira.
- **Compatibilidade Frontend/Backend**: Antes de alterar qualquer payload enviado via `publish_data` (tópicos `jarvis.*`), inspecione o listener correspondente em `frontend/` para manter 100% de compatibilidade.
- **Validação e ponto de restauração**: Sempre valide arquivos Python editados com `python -m py_compile <arquivo>`. Nunca mexa direto na `main` sem antes garantir um ponto de restauração no Git.
