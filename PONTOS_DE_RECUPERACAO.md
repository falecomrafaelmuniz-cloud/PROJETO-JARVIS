# 🛡️ PONTOS DE RECUPERAÇÃO DO JARVIS

## 📌 Ponto de Recuperação Atual (16/12/2026 - Pré-JARVIS Híbrido / Oracle)

- **Tag Git:** `restore-pre-hibrido-v3.0.374` · **Branch de backup:** `backup/pre-hibrido`
- **Commit Base:** `356cc44` (`v3.0.374`)
- **Como restaurar:** `git checkout restore-pre-hibrido-v3.0.374`
- **O que está preservado:** JARVIS 100% local no PC, antes de qualquer arquivo de `deploy/oracle/`. O servidor é só um acréscimo: para desfazer, apague a instância na Oracle.

---
Este documento registra os marcos estáveis do projeto para que você possa restaurar o sistema imediatamente para uma versão rápida, funcional e sem erros caso queira retornar.

---

## 📌 Ponto de Recuperação Atual (02/12/2026 - Pré-Otimização de Prompts & Blindagem Anti-Alucinação)

- **Identificador / Tag Git:** `ponto-de-recuperacao-pre-otimizacao-prompts-2026-12-02`
- **Commit Base:** `586331e` (`v3.0.195`)
- **Como restaurar:** `git checkout ponto-de-recuperacao-pre-otimizacao-prompts-2026-12-02`
- **O que está preservado:** LiveKit local estável (`JobExecutorType.THREAD`, `load_fnc=0.0`), lazy-load do TikTok Live e frontend Next.js em modo produção (`pnpm start`), antes da limpeza/enxugamento do `prompts.py` e blindagem anti-alucinação de compras.

---

## 📌 Ponto de Recuperação Anterior (29/11/2026 - Pré-Unificação de Menu & Memória Real)

- **Identificador / Tag Git:** `ponto-de-recuperacao-pre-unificacao-2026-11-29`
- **Commit Base:** `2d7f488` (`v3.0.161`)
- **Como restaurar:** `git checkout ponto-de-recuperacao-pre-unificacao-2026-11-29`
- **O que está preservado:** Menu duplo original (barra lateral + menu inferior Painéis 0/15) antes da unificação.

---

## 📌 Ponto de Recuperação Anterior (21/11/2026 - Pré-Migração OSONE)

- **Identificador / Tag Git:** `ponto-de-recuperacao-pre-osone-2026-11-21`
- **Branch de Backup Dedicada:** `versao-estavel-python`
- **Commit Base:** `68c8104`
- **Repositório Remoto (GitHub):** `https://github.com/falecomrafaelmuniz-cloud/PROJETO-JARVIS.git`

### O que está 100% funcional e preservado neste ponto (Versão Python + Next.js):
1. **Todas as Ferramentas e Especialistas:**
   - Especialista em Compras (busca web, auditoria de vendedores, abas no Chrome).
   - Motor de Visão e Controle de Tela (clicar, buscar, digitar, atalhos do Windows).
   - Central de Arquivos / Notebooks / PDFs e memórias sincronizadas (`Memorias_do_Jarvis.txt`).
   - Integração completa com o HUD do Antigravity.
2. **Ambiente Python + LiveKit:**
   - Backend `backend/agent.py` e `backend/jarvis_automacoes.py`.
   - Inicializadores `start_jarvis.ps1` e `iniciar.bat`.

---

## 📌 Ponto de Recuperação Anterior (16/11/2026)

- **Identificador / Tag Git:** `ponto-de-recuperacao-2026-11-16`
- **Branch de Backup Dedicada:** `ponto-estavel-recuperacao`
- **Commit Hash:** `5d669e35011a27ed70ea29c245a274270b5bd578`

---

## 🔄 Como Restaurar para o Jarvis Python Estável (Se você não gostar do modo novo)

Para desfazer qualquer coisa e voltar 100% para a versão Python que você estava usando hoje:

```powershell
git checkout versao-estavel-python
```
*(Ou simplesmente me diga no chat: "Antigravity, restaure para a versão estável do Python")*

