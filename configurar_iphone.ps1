param(
    [switch]$NovoPin
)

# =====================================================================
#  JARVIS no iPhone - configuração do acesso pelo celular (Tailscale)
# ---------------------------------------------------------------------
#  O cérebro do Jarvis continua rodando neste PC. Este script deixa o
#  iPhone falar com ele de qualquer lugar, por uma rede privada (Tailscale),
#  sem abrir portas para a internet:
#    1. Publica a tela do Jarvis e o servidor de voz (LiveKit) só para os
#       aparelhos da sua conta Tailscale, com HTTPS (exigido pelo Safari).
#    2. Cria um PIN de acesso para o celular e grava em frontend\.env.local.
#    3. Libera no Firewall do Windows o áudio do LiveKit vindo só da rede Tailscale.
#  Pode rodar de novo quando quiser; use -NovoPin para trocar o PIN.
# =====================================================================

$ErrorActionPreference = 'Stop'

$root = $PSScriptRoot
$envLocal = Join-Path $root 'frontend\.env.local'
$livekitExe = Join-Path $root 'bin\livekit-server.exe'
$webPort = 3000
$livekitPort = 7880
$livekitHttpsPort = 8443

function Write-Step($texto) { Write-Host "`n>> $texto" -ForegroundColor Cyan }
function Write-Ok($texto) { Write-Host "   OK  $texto" -ForegroundColor Green }
function Write-Aviso($texto) { Write-Host "   !!  $texto" -ForegroundColor Yellow }

function Find-Tailscale {
    $cmd = Get-Command tailscale -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $padrao = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
    if (Test-Path -LiteralPath $padrao) { return $padrao }
    return $null
}

function Set-EnvLine([string[]]$linhas, [string]$chave, [string]$valor) {
    $nova = "$chave=$valor"
    $achou = $false
    $saida = foreach ($l in $linhas) {
        if ($l -match "^\s*$([regex]::Escape($chave))\s*=") { $achou = $true; $nova } else { $l }
    }
    if (-not $achou) { $saida = @($saida) + $nova }
    return @($saida)
}

function Get-EnvValue([string[]]$linhas, [string]$chave) {
    foreach ($l in $linhas) {
        if ($l -match "^\s*$([regex]::Escape($chave))\s*=\s*(.*)$") { return $Matches[1].Trim() }
    }
    return ''
}

function New-Pin {
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $bytes = New-Object byte[] 4
    $rng.GetBytes($bytes)
    $n = [BitConverter]::ToUInt32($bytes, 0) % 1000000
    return $n.ToString('000000')
}

Write-Host '=========================================' -ForegroundColor Cyan
Write-Host '     JARVIS NO IPHONE - CONFIGURAÇÃO      ' -ForegroundColor Cyan
Write-Host '=========================================' -ForegroundColor Cyan

# 1. Tailscale --------------------------------------------------------
Write-Step 'Verificando o Tailscale neste PC'
$ts = Find-Tailscale
if (-not $ts) {
    Write-Aviso 'O Tailscale ainda não está instalado neste computador.'
    Write-Host '   Instale em https://tailscale.com/download/windows, entre com a sua conta'
    Write-Host '   e rode este script de novo.'
    exit 1
}

$statusJson = & $ts status --json 2>$null
if (-not $statusJson) {
    Write-Aviso 'O Tailscale está instalado mas não conectado. Abra o Tailscale, entre na sua conta e rode de novo.'
    exit 1
}
$status = ($statusJson | Out-String) | ConvertFrom-Json
if ($status.BackendState -ne 'Running') {
    Write-Aviso "O Tailscale não está conectado (estado: $($status.BackendState)). Conecte e rode de novo."
    exit 1
}
$dnsName = ([string]$status.Self.DNSName).TrimEnd('.')
$tsIp = @($status.Self.TailscaleIPs | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' })[0]
if (-not $dnsName) {
    Write-Aviso 'O MagicDNS está desligado. Ligue em https://login.tailscale.com/admin/dns e rode de novo.'
    exit 1
}
Write-Ok "Este PC na rede Tailscale: $dnsName ($tsIp)"

# 2. Publicar Jarvis + LiveKit com HTTPS só na rede Tailscale ----------
Write-Step 'Publicando o Jarvis só para os seus aparelhos (HTTPS do Tailscale)'
try {
    & $ts serve --bg --https=443 "http://127.0.0.1:$webPort" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "tailscale serve (tela) saiu com código $LASTEXITCODE" }
    & $ts serve --bg --https=$livekitHttpsPort "http://127.0.0.1:$livekitPort" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "tailscale serve (voz) saiu com código $LASTEXITCODE" }
    Write-Ok "Tela:  https://$dnsName/mobile"
    Write-Ok "Voz:   wss://${dnsName}:$livekitHttpsPort"
} catch {
    Write-Aviso "Não consegui publicar pelo Tailscale: $($_.Exception.Message)"
    Write-Host '   Ligue "HTTPS Certificates" em https://login.tailscale.com/admin/dns e rode de novo.'
    exit 1
}

# 3. PIN e endereço público no frontend\.env.local ---------------------
Write-Step 'Gravando PIN do celular e endereço de voz em frontend\.env.local'
$linhas = @()
if (Test-Path -LiteralPath $envLocal) {
    Copy-Item -LiteralPath $envLocal -Destination "$envLocal.bak_iphone" -Force
    $linhas = @(Get-Content -LiteralPath $envLocal -Encoding UTF8)
}
$pin = Get-EnvValue $linhas 'JARVIS_MOBILE_PIN'
if ($NovoPin -or -not $pin) { $pin = New-Pin }
$linhas = Set-EnvLine $linhas 'JARVIS_MOBILE_PIN' $pin
$linhas = Set-EnvLine $linhas 'LIVEKIT_PUBLIC_URL' "wss://${dnsName}:$livekitHttpsPort"
$utf8SemBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllLines($envLocal, [string[]]$linhas, $utf8SemBom)
Write-Ok 'Configuração salva (cópia de segurança em .env.local.bak_iphone).'

# 4. Firewall: áudio do LiveKit só a partir da rede Tailscale -----------
Write-Step 'Liberando o áudio do Jarvis no Firewall (somente rede Tailscale 100.64.0.0/10)'
if (Test-Path -LiteralPath $livekitExe) {
    $regra = 'JARVIS LiveKit (Tailscale)'
    $existe = Get-NetFirewallRule -DisplayName $regra -ErrorAction SilentlyContinue
    if ($existe) {
        Write-Ok 'Regra do Firewall já existe.'
    } else {
        $cmdFw = "New-NetFirewallRule -DisplayName '$regra' -Direction Inbound -Action Allow -Program '$livekitExe' -RemoteAddress 100.64.0.0/10 -Profile Any | Out-Null"
        $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
        try {
            if ($admin) {
                Invoke-Expression $cmdFw
            } else {
                Write-Host '   O Windows vai pedir permissão de administrador para criar a regra.'
                $cmdB64 = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($cmdFw))
                Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile', '-EncodedCommand', $cmdB64
            }
            Write-Ok 'Regra do Firewall criada.'
        } catch {
            Write-Aviso "Não consegui criar a regra do Firewall: $($_.Exception.Message)"
        }
    }
} else {
    Write-Aviso "Não achei $livekitExe. Pulei o Firewall."
}

# 4b. Conferir livekit.yaml (áudio precisa sair pela rede, não só pelo 127.0.0.1) --
$livekitYaml = Join-Path $root 'bin\livekit.yaml'
if (Test-Path -LiteralPath $livekitYaml) {
    $yaml = Get-Content -LiteralPath $livekitYaml -Raw
    if ($yaml -match '(?m)^\s*node_ip:\s*["'']?127\.0\.0\.1') {
        Write-Aviso 'bin\livekit.yaml fixa o áudio em 127.0.0.1 (node_ip). O celular não vai ouvir o Jarvis assim.'
        Write-Host "   Troque node_ip para $tsIp ou remova a linha, e reinicie o Jarvis."
    }
}

# 5. Resumo -----------------------------------------------------------
Write-Host ''
Write-Host '=========================================' -ForegroundColor Green
Write-Host '   PRONTO! AGORA NO IPHONE:' -ForegroundColor Green
Write-Host '=========================================' -ForegroundColor Green
Write-Host '  1. Instale o app Tailscale (App Store) e entre com a MESMA conta.'
Write-Host "  2. No Safari, abra:  https://$dnsName/mobile" -ForegroundColor Cyan
Write-Host "  3. Digite o PIN:     $pin" -ForegroundColor Cyan
Write-Host '  4. Compartilhar > "Adicionar à Tela de Início" para virar um app.'
Write-Host ''
Write-Host '  Feche e abra o Jarvis no PC uma vez para ele carregar a nova configuração.' -ForegroundColor Yellow
Write-Host '  O PC precisa estar ligado, com o Jarvis aberto e o Tailscale conectado.'
Write-Host ''
