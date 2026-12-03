[CmdletBinding()]
param(
    [switch]$NoBrowser,
    [switch]$FromDesktop
)

$ErrorActionPreference = 'Stop'
$port = 8787
$site = "http://127.0.0.1:$port/"
$logs = Join-Path $PSScriptRoot 'out\website'
$defaults = @{}

function Set-LaunchDefault([string]$Name, [string]$Value) {
    if (-not [Environment]::GetEnvironmentVariable($Name)) {
        $defaults[$Name] = [Environment]::GetEnvironmentVariable($Name)
        [Environment]::SetEnvironmentVariable($Name, $Value)
    }
}

function Get-WebsiteHealth {
    try {
        $health = Invoke-RestMethod ($site + 'api/v1/health') -TimeoutSec 2
        if ($health.version -eq 'v1' -and $health.capabilities) { return $health }
    } catch {
        return $null
    }
}

function Test-ListeningPort([int]$LocalPort) {
    $network = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
    return [bool]($network.GetActiveTcpListeners() | Where-Object Port -eq $LocalPort | Select-Object -First 1)
}

function Start-NodeProcess([string]$Arguments, [string]$Directory, [string]$LogName) {
    Start-Process -FilePath $node -ArgumentList $Arguments -WorkingDirectory $Directory -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logs "$LogName.log") `
        -RedirectStandardError (Join-Path $logs "$LogName.error.log") -PassThru
}

function Start-LocalRenderer {
    if ($env:FACTORIO_THUMBNAIL_URL) { return }

    $directory = Join-Path $PSScriptRoot 'out\thumbnail-smoke'
    $configPath = Join-Path $directory 'runtime\config.json'
    if (-not (Test-Path (Join-Path $directory 'render-server.mjs')) -or -not (Test-Path $configPath)) { return }

    $webApi = (Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json).webapi
    if (-not $webApi.enabled -or $webApi.bind -ne '127.0.0.1') {
        Write-Warning 'The prepared FBSR renderer must be enabled and bound to 127.0.0.1.'
        return
    }
    $renderPort = [int]$webApi.port
    if ($renderPort -lt 1 -or $renderPort -gt 65535 -or $renderPort -eq $port) {
        Write-Warning 'The prepared FBSR renderer has an invalid or conflicting port.'
        return
    }

    if (-not (Test-ListeningPort $renderPort)) {
        $renderer = Start-NodeProcess 'render-server.mjs' $directory 'renderer'
        $deadline = [DateTime]::UtcNow.AddSeconds(25)
        while (-not (Test-ListeningPort $renderPort) -and -not $renderer.HasExited -and [DateTime]::UtcNow -lt $deadline) {
            Start-Sleep -Milliseconds 200
        }
    }
    if (Test-ListeningPort $renderPort) {
        $listener = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $renderPort -State Listen -ErrorAction SilentlyContinue
        if ($listener) {
            $owner = Get-CimInstance Win32_Process -Filter "ProcessId = $($listener.OwningProcess)"
            if ($owner.Name -eq 'java.exe' -and $owner.CommandLine -like '*com.demod.fbsr.FBSRMain*') {
                Set-LaunchDefault 'FACTORIO_THUMBNAIL_URL' "http://127.0.0.1:$renderPort/blueprint"
                return
            }
        }
    }
    Write-Warning "The local FBSR renderer is unavailable. Check $logs\renderer.error.log."
}

$mutex = [Threading.Mutex]::new($false, "Local\FactorioAgent.BlueprintLibrary.$port")
$locked = $false
try {
    try {
        $locked = $mutex.WaitOne([TimeSpan]::FromSeconds(45))
    } catch [Threading.AbandonedMutexException] {
        $locked = $true
    }
    if (-not $locked) { throw 'Another launcher is still starting the blueprint library.' }

    $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
    if (-not $node -or ((& $node --version) -notmatch '^v(2[2-9]|[3-9]\d|\d{3,})\.')) {
        throw 'Factorio Agent needs Node.js 22 or later on PATH.'
    }
    New-Item -ItemType Directory -Path $logs -Force | Out-Null

    $health = Get-WebsiteHealth
    if (-not $health -and (Test-ListeningPort $port)) {
        throw "Port $port is in use and did not respond as the Factorio Agent website."
    }
    Start-LocalRenderer

    if (-not $health) {
        if (-not ($env:FACTORIO_VALIDATION_SSH -or $env:FACTORIO_VALIDATION_CONTAINER -or $env:FACTORIO_VALIDATION_RUNTIME)) {
            Set-LaunchDefault 'FACTORIO_VALIDATION_SSH' 'venblsserver@192.168.5.110'
            Set-LaunchDefault 'FACTORIO_VALIDATION_CONTAINER' 'factorio-codex-lab'
            Set-LaunchDefault 'FACTORIO_VALIDATION_RUNTIME' '/runtime'
        }
        Set-LaunchDefault 'FACTORIO_VALIDATION_TIMEOUT_SECONDS' '90'
        $steamData = 'D:\Steam\steamapps\common\Factorio\data'
        $prototypeDump = Join-Path $PSScriptRoot 'out\thumbnail-smoke\runtime\build\vanilla\data\script-output\data-raw-dump.json'
        if (Test-Path -LiteralPath $steamData) { Set-LaunchDefault 'FACTORIO_GAME_DATA' $steamData }
        if (Test-Path -LiteralPath $prototypeDump) { Set-LaunchDefault 'FACTORIO_PROTOTYPE_DUMP' $prototypeDump }
        $website = Start-NodeProcess "server.mjs --port $port" $PSScriptRoot 'website'
        $deadline = [DateTime]::UtcNow.AddSeconds(12)
        while (-not ($health = Get-WebsiteHealth) -and -not $website.HasExited -and [DateTime]::UtcNow -lt $deadline) {
            Start-Sleep -Milliseconds 200
        }
        if (-not $health) { throw "The website did not start. Check $logs\website.error.log." }
    }
    if ($env:FACTORIO_THUMBNAIL_URL -and -not $health.capabilities.remoteThumbnail) {
        Write-Warning 'The running website was started without a renderer. Restart it using this launcher to enable rendering.'
    }

    if (-not $NoBrowser) { Start-Process $site }
    Write-Host "Factorio Agent: $site"
} catch {
    if ($FromDesktop) {
        Add-Type -AssemblyName System.Windows.Forms
        [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Factorio Agent', 'OK', 'Error') | Out-Null
    }
    throw
} finally {
    foreach ($name in $defaults.Keys) { [Environment]::SetEnvironmentVariable($name, $defaults[$name]) }
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
