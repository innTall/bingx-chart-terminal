# start-chart.ps1
$ErrorActionPreference = "Stop"

$ProjectDir = "C:\Users\srana\bingx-chart-terminal"
$Port = 5174
$Url = "http://localhost:$Port"

Set-Location -Path $ProjectDir

# Проверяем, не запущен ли уже сервер на нужном порту
$portBusy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue

if (-not $portBusy) {
    Start-Process powershell -ArgumentList @(
        "-NoExit",
        "-Command",
        "Set-Location '$ProjectDir'; pnpm dev -- --port $Port"
    )

    # Ждём готовности сервера (до 20 секунд)
    $ready = $false
    for ($i = 0; $i -lt 40; $i++) {
        $check = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
        if ($check) {
            $ready = $true
            break
        }
        Start-Sleep -Milliseconds 500
    }

    if (-not $ready) {
        Write-Warning "Server on port $Port did not start within 20 seconds. Check the pnpm dev window."
    }
}

# Ищем Chrome или Edge для открытия приложения в отдельном окне
$browser = Get-Command chrome -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue
if (-not $browser) {
    $candidates = @(
        "${env:ProgramFiles}\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "${env:ProgramFiles}\Microsoft\Edge\Application\msedge.exe"
    )
    $browser = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}

if ($browser) {
    Start-Process -FilePath $browser -ArgumentList @(
        "--app=$Url",
        "--window-size=1440,900"
    )
} else {
    Start-Process $Url
}