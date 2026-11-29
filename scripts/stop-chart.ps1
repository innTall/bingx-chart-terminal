# stop-chart.ps1
$ErrorActionPreference = "Stop"

$Port = 5174

# Ищем активные слушающие подключения на указанном порту
$connections = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue

if (-not $connections) {
    Write-Host "Nothing is listening on port $Port."
    exit 0
}

$processIds = $connections | Select-Object -ExpandProperty OwningProcess -Unique

foreach ($procId in $processIds) {
    $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if (-not $proc) { continue }

    Write-Host "Stopping process $($proc.ProcessName) (PID: $procId) on port $Port..."
    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
}

Start-Sleep -Milliseconds 300

# Проверяем, освободился ли порт после остановки процесса
$stillListening = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if (-not $stillListening) {
    Write-Host "Port $Port is now free."
} else {
    Write-Warning "Port $Port is still in use. Check child Node/PowerShell processes in Task Manager."
}