# JARVIS híbrido na Oracle Cloud (passo a passo)

**Modelo híbrido:** o JARVIS completo continua no PC, do jeito de sempre. O servidor Oracle
roda o **JARVIS 24h para o celular** (voz, agenda, Gmail, memória), mesmo com o PC desligado.
Nada do PC é alterado por este pacote.

Fica no servidor: servidor de voz LiveKit próprio (sem limite de minutos), agente de voz, tela
`/mobile` e HTTPS automático. Fica só no PC: controle de janelas/mouse/teclado, WhatsApp do PC,
Profit, fichas da clínica (LGPD).

## Como voltar atrás (ponto de restauração)

- Tag Git: `restore-pre-hibrido-v3.0.374` · Branch: `backup/pre-hibrido`.
- Restaurar o código do PC: `git checkout restore-pre-hibrido-v3.0.374`.
- **O PC não depende do servidor.** Se não gostar, é só apagar a instância na Oracle
  (ou `docker compose down` nela). Nenhuma configuração do PC muda.

## Passo 1: criar a conta Oracle (você)

1. Acesse https://www.oracle.com/cloud/free/ e clique em **Start for free**.
2. Preencha os dados e valide o cartão (é só verificação; o *Always Free* não cobra).
3. Escolha a **região** com cuidado, porque não dá para trocar depois. Use **Brazil East (São Paulo)**
   ou Vinhedo. Se não houver capacidade ARM, tente de novo mais tarde ou em outro horário.

## Passo 2: criar a máquina (você)

1. Menu → *Compute → Instances → Create instance*.
2. Imagem: **Ubuntu 24.04** (ou 22.04). Shape: **VM.Standard.A1.Flex (ARM)** com 2 OCPU e 12 GB
   de RAM (cabe no Always Free). Se faltar capacidade, use **VM.Standard.E2.1.Micro** (x86, 1 GB):
   funciona, mas o build da tela vai demorar mais e pode precisar de swap.
3. Em *Add SSH keys*, escolha **Generate a key pair** e **baixe a chave privada** (`.key`). Guarde bem.
4. Crie e anote o **IP público**.

## Passo 3: liberar as portas na Oracle (você)

*Networking → Virtual Cloud Networks → sua VCN → Subnet → Security List → Add Ingress Rules*,
origem `0.0.0.0/0`:

| Protocolo | Porta | Para quê |
|---|---|---|
| TCP | 80 | certificado HTTPS |
| TCP | 443 | tela e sinalização |
| TCP | 7881 | áudio (alternativa) |
| UDP | 7882 | áudio |

(O SSH, porta 22, já vem liberado.)

## Passo 4: instalar (eu faço, com o IP e a chave que você me passar)

No PC, na pasta do projeto:

```powershell
.\deploy\oracle\enviar_para_servidor.ps1 -Ip <IP> -Chave "C:\caminho\chave.key" -RodarSetup
```

Isso envia só a chave do Gemini e o token do Google (por SSH, nunca pelo Git), clona o repositório
no servidor e roda o `setup.sh`: instala o Docker, libera o firewall do Ubuntu, gera chaves e PIN,
constrói e sobe tudo. Ao final mostra o endereço e o **PIN**.

## Passo 5: usar no iPhone

1. Safari → `https://<IP-com-traços>.sslip.io/mobile` (o endereço aparece no final do setup).
2. Digite o PIN.
3. Compartilhar → **Adicionar à Tela de Início**.

## Operação

```bash
ssh -i chave.key ubuntu@<IP>
cd ~/jarvis/deploy/oracle
docker compose ps                  # estado
docker compose logs -f agente      # logs do agente
git -C ~/jarvis pull --ff-only && bash deploy/oracle/setup.sh   # atualizar
docker compose down                # desligar tudo
```

## Observações

- O endereço `sslip.io` dispensa comprar domínio. Se o certificado falhar por limite do Let's Encrypt,
  use um domínio próprio ou um gratuito (DuckDNS) apontando para o IP e troque `JARVIS_HOST` no `.env`.
- Reservar o IP: na Oracle, transforme o IP efêmero em **Reserved Public IP**, para o endereço não
  mudar se a máquina for recriada.
- Não testado de ponta a ponta ainda: depende da conta Oracle. Os arquivos foram validados
  (sintaxe do compose, do PowerShell e do `montar_pacote.py`), mas as imagens só são construídas no servidor.
