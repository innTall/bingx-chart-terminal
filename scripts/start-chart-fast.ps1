# start-chart-fast.ps1
$ErrorActionPreference = "Stop"

$ProjectDir = "C:\Users\srana\bingx-chart-terminal"
$Port = 5174
$Url = "http://127.0.0.1:$Port"

# Запускаем Vite в скрытом окне, чтобы не плодить лишних консолей
$portBusy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if (-not $portBusy) {
    Start-Process -FilePath "pnpm" -ArgumentList @("--dir", $ProjectDir, "dev", "--", "--port", $Port, "--strictPort") -WindowStyle Hidden

    # Ждём появления порта (до 15 секунд)
    for ($i = 0; $i -lt 30; $i++) {
        if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
            break
        }
        Start-Sleep -Milliseconds 500
    }
}

# Открываем приложение
Start-Process $Url