# Vue 3 + TypeScript + Vite

This template should help get you started developing with Vue 3 and TypeScript in Vite. The template uses Vue 3 `<script setup>` SFCs, check out the [script setup docs](https://v3.vuejs.org/api/sfc-script-setup.html#sfc-script-setup) to learn more.

Learn more about the recommended Project Setup and IDE Support in the [Vue Docs TypeScript Guide](https://vuejs.org/guide/typescript/overview.html#project-setup).

PowerShell
Set-Location "C:\Users\srana"
для запуска скрипта Telegram-bot
PowerShell PS C:\WINDOWS\system32>
& "C:\Users\srana\bingx_smc_bot\run-bot.ps1"

# Для запуска Chart-terminal
& "C:\Users\srana\bingx-chart-terminal\scripts\start-chart.ps1"
or
powershell -ExecutionPolicy Bypass -File "C:\Users\srana\bingx-chart-terminal\scripts\start-chart.ps1"
# Для остановки Chart-terminal
& "C:\Users\srana\bingx-chart-terminal\scripts\stop-chart.ps1"
or
powershell -ExecutionPolicy Bypass -File "C:\Users\srana\bingx-chart-terminal\scripts\stop-chart.ps1"
# Запуск без второго окна
& "C:\Users\srana\bingx-chart-terminal\scripts\start-chart-fast.ps1"

## SNR snapshot highlights

The Vite dev server serves `GET /api/snr-snapshot` from
`..\bingx_smc_bot\snr_snapshot.json`. Set `SNR_SNAPSHOT_PATH` to override this
path (absolute or relative to the chart-terminal project root). Missing files
return 404 and leave snapshot highlights hidden.

# Настройки цветов SNR-snapshot
`../types/snrSnapshot.ts`
export type SnrColor = 'blue' | 'red';
export type SnrOriginColor = 'gray' | 'yellow';
`../components/ChartDrawings/Overlay.vue`
* const snrColor = selected.snr_candles.color === 'blue' ? '#2563eb' : '#dc2626'; (175)
* selected.origin_candle.color === 'gray' ? '#9ca3af' : '#eab308', (199)
* :fill="highlight.color" :fill-opacity="highlight.kind === 'snr' ? 1 : 0.60" (1045)