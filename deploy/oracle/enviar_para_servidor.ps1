# Roda NO PC. Envia ao servidor Oracle so o necessario (chave Gemini e token do Google) por SSH
# e, opcionalmente, ja roda o setup la. Nada disso vai para o Git.
# Uso:  .\deploy\oracle\enviar_para_servidor.ps1 -Ip 129.151.10.20 -Chave "C:\caminho\ssh-key.key"
param(
  [Parameter(Mandatory = $true)][string]$Ip,
  [Parameter(Mandatory = $true)][string]$Chave,
  [string]$Usuario = 'ubuntu',
  [switch]$RodarSetup
)
$ErrorActionPreference = 'Stop'
$raiz = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$alvo = "$Usuario@$Ip"
$opts = @('-i', $Chave, '-o', 'StrictHostKeyChecking=accept-new')

$env_origem = Join-Path $raiz '.env'
$token = @((Join-Path $raiz 'token.json'), (Join-Path $raiz 'backend\token.json')) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not (Test-Path $env_origem)) { throw ".env nao encontrado em $raiz" }

# Envia so as linhas de chave do Gemini, nao o .env inteiro.
$tmp = Join-Path $env:TEMP 'jarvis_env_origem'
Get-Content $env_origem | Where-Object { $_ -match '^(GOOGLE_API_KEY|GEMINI_API_KEY)=' } | Set-Content -Encoding ascii $tmp

ssh @opts $alvo 'mkdir -p ~/jarvis-segredos && chmod 700 ~/jarvis-segredos'
scp @opts $tmp "${alvo}:jarvis-segredos/.env.origem"
Remove-Item $tmp -Force
if ($token) { scp @opts $token "${alvo}:jarvis-segredos/token.json" } else { Write-Warning 'token.json nao encontrado: agenda/Gmail ficarao desligados na nuvem.' }
ssh @opts $alvo 'chmod 600 ~/jarvis-segredos/*'

# Codigo: clona (ou atualiza) o repositorio publico/privado ja usado pelo projeto.
$repo = (git -C $raiz remote get-url origin).Trim()
ssh @opts $alvo "command -v git >/dev/null || sudo apt-get install -y git; if [ -d ~/jarvis/.git ]; then git -C ~/jarvis pull --ff-only; else git clone $repo ~/jarvis; fi"

if ($RodarSetup) { ssh -t @opts $alvo 'bash ~/jarvis/deploy/oracle/setup.sh' }
else { Write-Host "Segredos enviados. Rode:  ssh -i `"$Chave`" $alvo 'bash ~/jarvis/deploy/oracle/setup.sh'" }
