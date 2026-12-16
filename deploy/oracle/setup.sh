#!/usr/bin/env bash
# Roda NO SERVIDOR (Ubuntu na Oracle). Instala Docker, libera portas, gera o .env e sobe o JARVIS hibrido.
# Uso:  bash deploy/oracle/setup.sh
# Antes, o PC envia os segredos para ~/jarvis-segredos/ (enviar_para_servidor.ps1).
# Pode rodar de novo a qualquer momento (e idempotente; reaproveita chaves e PIN ja gerados).
set -euo pipefail

AQUI="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$AQUI/../.." && pwd)"
SEGREDOS="${HOME}/jarvis-segredos"
cd "$AQUI"

echo "==> 1/6 Docker"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
fi
DOCKER="docker"
if ! docker info >/dev/null 2>&1; then DOCKER="sudo docker"; fi

echo "==> 2/6 Firewall do Ubuntu (a Security List da Oracle e liberada no painel)"
for regra in "tcp 80" "tcp 443" "tcp 7881" "udp 7882"; do
  set -- $regra
  sudo iptables -C INPUT -p "$1" --dport "$2" -j ACCEPT 2>/dev/null \
    || sudo iptables -I INPUT 1 -p "$1" --dport "$2" -j ACCEPT
done
if command -v netfilter-persistent >/dev/null 2>&1; then
  sudo netfilter-persistent save >/dev/null 2>&1 || true
else
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y iptables-persistent >/dev/null 2>&1 || true
  sudo netfilter-persistent save >/dev/null 2>&1 || true
fi

echo "==> 3/6 Segredos"
[ -f "$SEGREDOS/.env.origem" ] || { echo "Falta $SEGREDOS/.env.origem (rode enviar_para_servidor.ps1 no PC)"; exit 1; }
leia() { grep -E "^$1=" "$SEGREDOS/.env.origem" | head -n1 | cut -d= -f2- | tr -d '\r"' ; }
GOOGLE_API_KEY="$(leia GOOGLE_API_KEY)"
[ -n "$GOOGLE_API_KEY" ] || GOOGLE_API_KEY="$(leia GEMINI_API_KEY)"
[ -n "$GOOGLE_API_KEY" ] || { echo "GOOGLE_API_KEY nao encontrada em .env.origem"; exit 1; }
TOKEN_B64=""
if [ -f "$SEGREDOS/token.json" ]; then TOKEN_B64="$(base64 -w0 "$SEGREDOS/token.json")"; fi

if [ -f .env ]; then
  # reaproveita chaves/PIN para nao invalidar o app ja instalado no celular
  velho() { grep -E "^$1=" .env | head -n1 | cut -d= -f2-; }
  LK_KEY="$(velho LIVEKIT_API_KEY)"; LK_SECRET="$(velho LIVEKIT_API_SECRET)"; PIN="$(velho JARVIS_MOBILE_PIN)"
fi
LK_KEY="${LK_KEY:-APIjarvis$(openssl rand -hex 4)}"
LK_SECRET="${LK_SECRET:-$(openssl rand -hex 32)}"
PIN="${PIN:-$(shuf -i 100000-999999 -n1)}"

IP="$(curl -fsS https://api.ipify.org)"
HOST="${IP//./-}.sslip.io"
echo "    IP publico: $IP  ->  endereco: https://$HOST"

umask 077
cat > .env <<EOF
JARVIS_HOST=$HOST
LIVEKIT_API_KEY=$LK_KEY
LIVEKIT_API_SECRET=$LK_SECRET
GOOGLE_API_KEY=$GOOGLE_API_KEY
JARVIS_GOOGLE_TOKEN_JSON=$TOKEN_B64
JARVIS_MOBILE_PIN=$PIN
JARVIS_ESTILO_VOZ=descolado
EOF

cat > livekit.yaml <<EOF
port: 7880
rtc:
  tcp_port: 7881
  udp_port: 7882
  use_external_ip: true
keys:
  $LK_KEY: $LK_SECRET
EOF

echo "==> 4/6 Montando o pacote do agente"
python3 "$RAIZ/cloud/montar_pacote.py"

echo "==> 5/6 Construindo e subindo (a primeira vez demora uns minutos)"
$DOCKER compose up -d --build

echo "==> 6/6 Pronto"
$DOCKER compose ps
echo
echo "Abra no iPhone (Safari):  https://$HOST/mobile"
echo "PIN do celular:           $PIN"
echo "Logs:  cd $AQUI && $DOCKER compose logs -f agente"
