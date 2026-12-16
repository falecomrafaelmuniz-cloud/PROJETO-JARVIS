param(
    [switch]$SkipElectron,
    [switch]$SkipAutoUpdate
)

$ErrorActionPreference = 'Stop'
$env:ELECTRON_RUN_AS_NODE = $null

$agentDirectory = $PSScriptRoot
$backendDirectory = Join-Path $agentDirectory 'backend'
$agentFile = Join-Path $backendDirectory 'agent.py'
$pythonExe = Join-Path $agentDirectory '.venv\Scripts\python.exe'
$livekitExe = Join-Path $agentDirectory 'bin\livekit-server.exe'
$webDirectory = Join-Path $agentDirectory 'frontend'
$webUrl = 'http://localhost:3000'
$roamingDir = Join-Path $env:APPDATA 'JARVIS'

function Stop-JarvisProcessTree {
    # taskkill escreve em stderr quando nao consegue finalizar (ex.: processo ja encerrou);
    # no PowerShell 5.1 com ErrorActionPreference=Stop isso virava erro fatal. Aqui e sempre best-effort.
    param([int]$ProcessId)
    cmd.exe /c "taskkill /F /T /PID $ProcessId >nul 2>&1"
    $global:LASTEXITCODE = 0
}
function Get-JarvisWorkers {
    $allPy = @(Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" -ErrorAction SilentlyContinue |
        Where-Object {
            $_.CommandLine -match 'agent\.py' -and
            $_.CommandLine -match '\b(dev|start)\b'
        })
    $pyIds = $allPy | ForEach-Object { $_.ProcessId }
    # Retorna apenas os processos-raiz (ignora o subprocesso filho criado pelo lançador do .venv no Windows)
    return @($allPy | Where-Object { $pyIds -notcontains $_.ParentProcessId })
}

function Test-JarvisWorkerReady {
    try {
        $allPyIds = @(Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -match 'agent\.py' } |
            ForEach-Object { $_.ProcessId })
        if ($allPyIds.Count -eq 0) { return $false }
        $conns = @(Get-NetTCPConnection -RemotePort 7880 -State Established -ErrorAction SilentlyContinue |
            Where-Object { $allPyIds -contains $_.OwningProcess })
        return ($conns.Count -gt 0)
    } catch {
        return $false
    }
}

function Get-LiveKitProcesses {
    Get-CimInstance Win32_Process -Filter "Name = 'livekit-server.exe'" -ErrorAction SilentlyContinue
}

function Test-LiveKitServer {
    try {
        $tcp = New-Object System.Net.Sockets.TcpClient
        $async = $tcp.BeginConnect('127.0.0.1', 7880, $null, $null)
        $wait = $async.AsyncWaitHandle.WaitOne(800, $false)
        if ($wait -and $tcp.Connected) {
            $tcp.Close()
            return $true
        }
        $tcp.Close()
        return $false
    } catch {
        return $false
    }
}

function Test-JarvisWeb {
    try {
        $resp = Invoke-RestMethod -Uri "http://localhost:3000/api/connection-details" -Method Post -ContentType "application/json" -Body "{}" -TimeoutSec 3 -ErrorAction Stop
        if ($null -eq $resp.serverUrl) { return $false }
        $page = Invoke-WebRequest -Uri "http://localhost:3000/" -UseBasicParsing -TimeoutSec 4 -ErrorAction Stop
        return ($page.StatusCode -ge 200 -and $page.StatusCode -lt 400)
    } catch {
        return $false
    }
}

function Test-JarvisWebRunningDev {
    $devProcs = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match 'next(\\"|\s).*dev' -or $_.CommandLine -match 'pnpm\.cjs.*dev' })
    return ($devProcs.Count -gt 0)
}

function Test-JarvisBuildNeeded {
    param([string]$WebDir)
    $buildId = Join-Path $WebDir '.next\BUILD_ID'
    if (-not (Test-Path -LiteralPath $buildId -PathType Leaf)) {
        return $true
    }
    $buildTime = (Get-Item -LiteralPath $buildId).LastWriteTime
    $watchDirs = @('app', 'components', 'hooks', 'lib', 'styles')
    foreach ($sub in $watchDirs) {
        $p = Join-Path $WebDir $sub
        if (Test-Path -LiteralPath $p -PathType Container) {
            $newer = Get-ChildItem -LiteralPath $p -Recurse -File -ErrorAction SilentlyContinue |
                Where-Object { $_.LastWriteTime -gt $buildTime } |
                Select-Object -First 1
            if ($newer) { return $true }
        }
    }
    foreach ($cfg in @('package.json', 'next.config.ts', 'next.config.mjs', 'app-config.ts')) {
        $cp = Join-Path $WebDir $cfg
        if ((Test-Path -LiteralPath $cp -PathType Leaf) -and ((Get-Item -LiteralPath $cp).LastWriteTime -gt $buildTime)) {
            return $true
        }
    }
    return $false
}

function Test-JarvisWebConfig {
    try {
        $resp = Invoke-RestMethod -Uri "http://localhost:3000/api/connection-details" -Method Post -ContentType "application/json" -Body "{}" -TimeoutSec 3 -ErrorAction Stop
        return ($resp.serverUrl -eq "ws://127.0.0.1:7880")
    } catch {
        return $false
    }
}

try {
    Write-Host "=========================================" -ForegroundColor Cyan
    Write-Host "         INICIANDO SISTEMAS DO JARVIS    " -ForegroundColor Cyan
    Write-Host "=========================================" -ForegroundColor Cyan
    Write-Host ""

    $wasUpdatedOnStartup = $false

    # 0. Verificação e Auto-Update Completo via Servidor Central (GitHub - branch main)
    if ((-not $SkipAutoUpdate) -and (Test-Path -LiteralPath (Join-Path $agentDirectory '.git'))) {
        try {
            Write-Host "[Update] Verificando atualizacoes no servidor central..." -ForegroundColor DarkCyan
            & git -C $agentDirectory fetch origin main --prune --quiet 2>$null
            $currentBranch = (& git -C $agentDirectory rev-parse --abbrev-ref HEAD 2>$null)
            $localSha = (& git -C $agentDirectory rev-parse HEAD 2>$null)
            $remoteSha = (& git -C $agentDirectory rev-parse origin/main 2>$null)

            $behindCount = 0
            if ($localSha -and $remoteSha -and ($localSha.Trim() -ne $remoteSha.Trim())) {
                $behindStr = (& git -C $agentDirectory rev-list --count "$($localSha.Trim())..$($remoteSha.Trim())" 2>$null)
                if ($behindStr) { $behindCount = [int]$behindStr.Trim() }
            }

            if ($remoteSha -and ($behindCount -gt 0)) {
                Write-Host "[Update] Nova versao detectada! Sincronizando tudo do GitHub..." -ForegroundColor Green

                # Para processos antigos antes de atualizar arquivos e pacotes
                Get-Process -Name 'electron' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
                Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" -ErrorAction SilentlyContinue |
                    Where-Object { $_.CommandLine -match 'agent\.py' } |
                    ForEach-Object { Stop-JarvisProcessTree $_.ProcessId }
                Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
                    Where-Object { $_.CommandLine -match 'next|pnpm' } |
                    ForEach-Object { Stop-JarvisProcessTree $_.ProcessId }
                Start-Sleep -Milliseconds 800

                $dirty = (& git -C $agentDirectory status --porcelain --untracked-files=no 2>$null)
                if ($dirty) {
                    & git -C $agentDirectory stash push -m "jarvis-startup-backup" --quiet 2>$null
                }
                & git -C $agentDirectory checkout -f -B main origin/main --quiet 2>$null
                & git -C $agentDirectory reset --hard origin/main --quiet 2>$null
                & git -C $agentDirectory branch --set-upstream-to=origin/main main 2>$null | Out-Null

                # Atualiza pacotes Python do .venv
                $reqFile = Join-Path $backendDirectory 'requirements.txt'
                if ((Test-Path -LiteralPath $pythonExe) -and (Test-Path -LiteralPath $reqFile)) {
                    Write-Host "[Update] Sincronizando pacotes Python (.venv)..." -ForegroundColor Yellow
                    & $pythonExe -m pip install -r $reqFile --quiet 2>$null
                }

                # Atualiza pacotes do frontend e limpa caches antigos
                Push-Location $webDirectory
                try {
                    if (Get-Command pnpm.cmd -ErrorAction SilentlyContinue) {
                        & pnpm.cmd install --prefer-offline 2>$null | Out-Null
                    }
                } finally {
                    Pop-Location
                }

                if (Test-Path -LiteralPath (Join-Path $webDirectory '.next')) {
                    Remove-Item -LiteralPath (Join-Path $webDirectory '.next') -Recurse -Force -ErrorAction SilentlyContinue
                }
                foreach ($cacheFolder in @('Cache', 'Code Cache', 'GPUCache')) {
                    $targetCache = Join-Path $roamingDir $cacheFolder
                    if (Test-Path -LiteralPath $targetCache) {
                        Remove-Item -LiteralPath $targetCache -Recurse -Force -ErrorAction SilentlyContinue
                    }
                }

                $wasUpdatedOnStartup = $true
                Write-Host "[Update] Jarvis atualizado com sucesso para a versao mais recente!" -ForegroundColor Green
            }
        } catch {
            # Continua sem interromper se estiver sem internet ou offline
        }
    }

    if (-not (Test-Path -LiteralPath $pythonExe -PathType Leaf)) {
        throw "Ambiente Python (.venv) não encontrado em: $pythonExe"
    }
    if (-not (Test-Path -LiteralPath $agentFile -PathType Leaf)) {
        throw "Arquivo principal do agente não encontrado em: $agentFile"
    }
    if (-not (Test-Path -LiteralPath $webDirectory -PathType Container)) {
        throw "Pasta do frontend não encontrada em: $webDirectory"
    }

    # Garante que qualquer livekit-server antigo sem livekit.yaml seja reiniciado
    $lkProcs = @(Get-LiveKitProcesses)
    foreach ($proc in $lkProcs) {
        if ($proc.CommandLine -notmatch 'livekit\.yaml') {
            Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
            Start-Sleep -Milliseconds 500
        }
    }

    # bin/ nao vai para o GitHub: baixa o servidor de voz automaticamente se faltar (outros PCs)
    if (-not (Test-Path -LiteralPath $livekitExe -PathType Leaf)) {
        try { & (Join-Path $agentDirectory 'garantir_livekit.ps1') }
        catch { Write-Warning "Nao foi possivel baixar o servidor de voz LiveKit: $($_.Exception.Message)" }
    }

    # 0. Inicia o Servidor LiveKit Local (em segundo plano, sem limite de minutos)
    if (Test-LiveKitServer) {
        Write-Host "[0/3] Servidor de Voz Local (LiveKit) já está ativo na porta 7880." -ForegroundColor Green
    }
    elseif (Test-Path -LiteralPath $livekitExe -PathType Leaf) {
        Write-Host "[0/3] Iniciando Servidor de Voz Local (LiveKit 127.0.0.1:7880)..." -ForegroundColor Yellow
        Start-Process -FilePath $livekitExe `
            -ArgumentList '--config "bin\livekit.yaml"' `
            -WorkingDirectory $agentDirectory `
            -WindowStyle Hidden | Out-Null

        $lkDeadline = (Get-Date).AddSeconds(10)
        while ((Get-Date) -lt $lkDeadline) {
            Start-Sleep -Milliseconds 300
            if (Test-LiveKitServer) {
                break
            }
        }
        Write-Host "  -> Servidor de Voz Local ativo!" -ForegroundColor Green
    }

    # Reinicia o Worker do LiveKit (Cérebro Python) para sempre carregar o código mais recente
    $workers = @(Get-JarvisWorkers)
    if ($workers.Count -gt 0) {
        Write-Host "Reiniciando Cérebro do Jarvis (Python) para carregar as últimas atualizações..." -ForegroundColor Yellow
        $workers | ForEach-Object {
            Stop-JarvisProcessTree $_.ProcessId
        }
        Start-Sleep -Milliseconds 800
    }

    Write-Host "[1/3] Ligando o Cérebro do Jarvis em Python (Modo Silencioso)..." -ForegroundColor Yellow
    Start-Process -FilePath $pythonExe `
        -ArgumentList 'backend\agent.py start' `
        -WorkingDirectory $agentDirectory `
        -WindowStyle Hidden | Out-Null

    # Aguarda o agente Python importar as bibliotecas e registrar conexão ativa na porta 7880 do LiveKit
    $workerDeadline = (Get-Date).AddSeconds(90)
    $workerReady = $false
    while ((Get-Date) -lt $workerDeadline) {
        Start-Sleep -Milliseconds 500
        if (Test-JarvisWorkerReady) {
            $workerReady = $true
            break
        }
    }

    if ($workerReady) {
        Write-Host "  -> Cérebro registrado e pronto no LiveKit!" -ForegroundColor Green
    } elseif (Get-JarvisWorkers) {
        Write-Warning "O worker do Jarvis ainda está concluindo a inicialização..."
    } else {
        Write-Warning "O worker do Jarvis está iniciando..."
    }

    # Se o frontend estiver rodando com configuração antiga, código mais novo que o build, ou se atualizou via git, reinicia e recompila
    $needBuild = $wasUpdatedOnStartup -or (Test-JarvisBuildNeeded -WebDir $webDirectory)
    if ((Test-JarvisWeb) -and ($needBuild -or (-not (Test-JarvisWebConfig)))) {
        Write-Host "Reiniciando servidor web para aplicar atualizações..." -ForegroundColor Yellow
        Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -match 'next|pnpm|start-server\.js' } |
            ForEach-Object { Stop-JarvisProcessTree $_.ProcessId }
        Start-Sleep -Seconds 1
    }

    # 2. Inicia o Servidor Web (Frontend Next.js em modo produção otimizado quando BUILD_ID existir)
    if (Test-JarvisWeb) {
        Write-Host "[2/3] Interface web do Jarvis já está ativa e respondendo." -ForegroundColor Green
    }
    else {
        # Encerra qualquer instância residual/duplicada de Next.js (portas 3000, 3001, 3002...)
        $staleNext = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -match 'next|pnpm|start-server\.js' })
        $conn3000 = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)

        if ($staleNext.Count -gt 0 -or $conn3000.Count -gt 0) {
            Write-Host "Encerrando instâncias residuais do frontend..." -ForegroundColor Yellow
            $staleNext | ForEach-Object { Stop-JarvisProcessTree $_.ProcessId }
            foreach ($c in $conn3000) {
                Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
            }
            Start-Sleep -Milliseconds 1000
        }

        $hasPnpm = [bool](Get-Command pnpm.cmd -ErrorAction SilentlyContinue)
        if ($needBuild) {
            Write-Host "[2/3] Compilando interface gráfica otimizada (Next.js production build)..." -ForegroundColor Yellow
            Push-Location $webDirectory
            $prevEap = $ErrorActionPreference
            $ErrorActionPreference = 'Continue'
            try {
                if ($hasPnpm) {
                    & pnpm.cmd build 2>&1 | Out-Null
                } else {
                    & npm.cmd run build 2>&1 | Out-Null
                }
            } catch {
                # Fallback automático para dev caso o build falhe
            } finally {
                $ErrorActionPreference = $prevEap
                Pop-Location
            }
        }

        $buildReady = Test-Path -LiteralPath (Join-Path $webDirectory '.next\BUILD_ID') -PathType Leaf
        if ($buildReady) {
            Write-Host "[2/3] Ligando a Interface Gráfica Next.js (Modo Produção Rápido)..." -ForegroundColor Yellow
            $pkgCommand = if ($hasPnpm) { 'pnpm start' } else { 'npm run start' }
        } else {
            Write-Host "[2/3] Ligando a Interface Gráfica Next.js (Modo Dev Fallback)..." -ForegroundColor Yellow
            $pkgCommand = if ($hasPnpm) { 'pnpm dev' } else { 'npm run dev' }
        }
        Start-Process -FilePath $env:ComSpec `
            -ArgumentList @('/c', "title [JARVIS 2/2] FRONTEND (Next.js) && $pkgCommand") `
            -WorkingDirectory $webDirectory `
            -WindowStyle Hidden | Out-Null

        $deadline = (Get-Date).AddSeconds(60)
        while ((Get-Date) -lt $deadline) {
            Start-Sleep -Milliseconds 800
            if (Test-JarvisWeb) {
                break
            }
        }
        if (Test-JarvisWeb) {
            Write-Host "  -> Interface gráfica ativa!" -ForegroundColor Green
        } else {
            Write-Warning "A interface gráfica ainda está carregando em http://localhost:3000..."
        }
    }

    # 3. Abre na Janela Desktop Nativa do Jarvis (exceto quando -SkipElectron é informado)
    if (-not $SkipElectron) {
        Write-Host "[3/3] Abrindo a Janela Desktop do Jarvis..." -ForegroundColor Cyan
        Get-Process -Name 'electron' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 1
        Push-Location $webDirectory
        try {
            & node desktop/run.cjs
        } finally {
            Pop-Location
        }
    }
    Write-Host "Jarvis pronto para uso!" -ForegroundColor Green
    Start-Sleep -Seconds 2
}
catch {
    Write-Host ""
    Write-Host "[ERRO AO INICIAR]" -ForegroundColor Red
    Write-Error $_
    Start-Sleep -Seconds 5
}
