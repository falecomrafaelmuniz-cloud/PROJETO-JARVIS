# Garante bin\livekit-server.exe e bin\livekit.yaml (a pasta bin/ nao vai para o GitHub).
# Idempotente: se ja existir, nao faz nada. Usado pelo instalador e pelo start_jarvis.ps1.
$ErrorActionPreference = 'Stop'
$version = '1.13.11'
$binDir = Join-Path $PSScriptRoot 'bin'
$exe = Join-Path $binDir 'livekit-server.exe'
$yaml = Join-Path $binDir 'livekit.yaml'

if (-not (Test-Path -LiteralPath $binDir)) { New-Item -ItemType Directory -Path $binDir | Out-Null }

if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
    Write-Host "[LiveKit] Baixando servidor de voz v$version..." -ForegroundColor Yellow
    $zip = Join-Path $env:TEMP "livekit_$version.zip"
    $tmp = Join-Path $env:TEMP "livekit_$version"
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $url = "https://github.com/livekit/livekit/releases/download/v$version/livekit_${version}_windows_amd64.zip"
    Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
    if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
    Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force
    $found = Get-ChildItem -Path $tmp -Recurse -Filter 'livekit-server.exe' | Select-Object -First 1
    if (-not $found) { throw 'livekit-server.exe nao encontrado no pacote baixado.' }
    Copy-Item -LiteralPath $found.FullName -Destination $exe -Force
    Remove-Item $zip, $tmp -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "[LiveKit] Servidor de voz instalado." -ForegroundColor Green
}

if (-not (Test-Path -LiteralPath $yaml -PathType Leaf)) {
    # Chaves locais de desenvolvimento (iguais as do .env criado pelo instalador); servidor so escuta em 127.0.0.1.
    @'
port: 7880
bind_addresses:
  - "127.0.0.1"
rtc:
  tcp_port: 7881
  port_range_start: 50000
  port_range_end: 50100
  node_ip: "127.0.0.1"
  use_external_ip: false
keys:
  APIJarvisLocal: JarvisLocalSecretKey32BytesMinimumLength2026
  devkey: secret
logging:
  level: info
'@ | Set-Content -LiteralPath $yaml -Encoding ascii
    Write-Host "[LiveKit] livekit.yaml criado." -ForegroundColor Green
}
