# JARVIS na nuvem (no iPhone, sem o PC)

Um JARVIS só seu que funciona mesmo com o computador desligado. Ele fica num servidor
na internet e você abre no iPhone como um app (pela tela "Adicionar à Tela de Início").

## O que ele faz

- Conversa por voz com a mesma personalidade e o mesmo modelo Gemini Live do PC.
- **Agenda:** lê o dia, procura compromissos (inclusive as consultas da clínica, que já
  ficam no Google Agenda) e marca compromissos novos, sempre confirmando antes.
- **E-mail:** lista, lê, responde e envia pelo Gmail, sempre lendo em voz alta antes de enviar.
- **Memória:** usa a mesma memória do PC (arquivo `Memorias_do_Jarvis.txt` no Google Drive),
  então o que um aprende o outro sabe.

## O que fica de fora (só no PC)

Controle de janelas, mouse e teclado, programas e arquivos do computador, WhatsApp do PC,
Profit/trader, câmera e tela do PC e as **fichas da clínica** (CPF, anamnese, prontuário).
As fichas são dados de saúde (LGPD) e continuam só no PC nesta primeira versão.

## Como é montado

| Parte | Onde roda | Código |
|---|---|---|
| Agente de voz | LiveKit Cloud (recomendado), Fly.io ou Railway | `cloud/agente/` |
| Tela do iPhone | Vercel (ou qualquer host de Next.js) | a mesma tela `/mobile` do `frontend/` |
| Voz e áudio | LiveKit Cloud | — |
| IA | Gemini (mesma chave do PC) | — |

O agente reaproveita do backend `prompts.py`, `modelos_config.py` e `google_workspace.py`
sem alterar nada no PC. `python cloud/montar_pacote.py` junta tudo em `cloud/pacote_agente/`
(fora do Git) para o deploy.

## Hospedagem: opções e custo (preços consultados em 14/12/2026)

| Opção | Custo por mês | Observação |
|---|---|---|
| **1. LiveKit Cloud (agente + voz) + Vercel (tela)** — recomendada | **US$ 0** no plano Build | Inclui 1.000 minutos de conversa com o agente por mês (cerca de 33 min/dia) e 1 agente hospedado. Se passar disso, o plano Ship custa a partir de US$ 50/mês. |
| 2. Fly.io (agente) + LiveKit Cloud grátis (voz) + Vercel | cerca de US$ 7 (máquina 1 GB ligada o mês todo: US$ 6,70) | Sem plano grátis; pede cartão. |
| 3. Railway (agente) + LiveKit Cloud grátis (voz) + Vercel | US$ 5 de assinatura + uso; um agente com 1 GB fica perto de US$ 10 a 15 | Cobrança por uso. |

Em todas, o Gemini é cobrado à parte pelo Google, pelo uso, na mesma chave do PC.
A Vercel é grátis no plano Hobby para uso pessoal.

## O que você precisa criar ou fornecer

Nada disso fica no repositório. Cada valor vai como "variável de ambiente" na hospedagem.

1. Conta no **LiveKit Cloud** e um projeto: dá `LIVEKIT_URL`, `LIVEKIT_API_KEY` e `LIVEKIT_API_SECRET`.
2. Conta na **Vercel** ligada ao GitHub, para publicar a tela do iPhone.
3. A **chave do Gemini** (`GOOGLE_API_KEY`), a mesma do PC ou uma nova.
4. O conteúdo do arquivo `backend/token.json` do PC, para a variável `JARVIS_GOOGLE_TOKEN_JSON`
   (é a autorização do Google para agenda, Gmail e Drive).
5. Um **PIN** de 6 dígitos para abrir o JARVIS no celular (`JARVIS_MOBILE_PIN`).

## Publicação (depois das contas criadas)

**Agente (LiveKit Cloud):**

```
python cloud/montar_pacote.py
cd cloud/pacote_agente
lk cloud auth
lk agent create
```

Cadastre `GOOGLE_API_KEY` e `JARVIS_GOOGLE_TOKEN_JSON` como secrets do agente.

**Tela (Vercel):** importe o repositório com a pasta raiz `frontend` e cadastre:

```
JARVIS_MODO_NUVEM=1
LIVEKIT_URL=wss://SEU-PROJETO.livekit.cloud
LIVEKIT_PUBLIC_URL=wss://SEU-PROJETO.livekit.cloud
LIVEKIT_API_KEY=...
LIVEKIT_API_SECRET=...
JARVIS_MOBILE_PIN=123456
```

Com `JARVIS_MODO_NUVEM=1`, o site publicado mostra só a tela do celular; as rotas que
controlam o PC ficam bloqueadas. No PC essa variável não existe e nada muda.

No iPhone: abra o endereço da Vercel no Safari, digite o PIN e toque em
Compartilhar > Adicionar à Tela de Início.

## Ainda não testado

O agente e a tela não foram publicados nem testados de ponta a ponta (depende das contas acima).
Os arquivos Python foram verificados com `py_compile`.
