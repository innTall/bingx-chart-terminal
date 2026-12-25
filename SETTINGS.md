# Configuration Reference

This file documents the visual and behavioral settings currently hardcoded in
`src/` and `vite.config.ts`. Values are described as implemented; user-saved
settings and runtime props can override some defaults.

## Bot Scan Time Indicator

| File path | Variable / constant / function | Current value | Description |
|---|---|---|---|
| `src/components/TopHeader.vue` | `botTimeLabel` / `parsedBotDate` | Local `HH:MM`; invalid or missing date displays `--:--` | Parses the `botGeneratedAt` prop and formats the scan time with two-digit hours and minutes. |
| `src/components/TopHeader.vue` | `isSameCalendarDay()` / `isBotFresh` | Same local calendar date and not in the future → emerald; prior date, future date, or error → rose | The date comparison uses local `Date` calendar fields. At the `00:01` boundary, a timestamp still dated the previous day is rose; a scan timestamped on the new day is emerald. |
| `src/components/TopHeader.vue` | `botSnapshotError` / `botStatusTitle` | Error title: “Bot snapshot error or unavailable”; missing/invalid date title: “Bot snapshot time unavailable” | Errors and unavailable timestamps use the rose status treatment. The title otherwise identifies the scan as active today or stale/previous day and includes its local date/time. |
| `src/components/TopHeader.vue` | `nowTickMs` / `dayCheckTimerId` | Initialized from `Date.now()`; refreshed every `15,000 ms` | Keeps the same-day color status current as time passes. |

## Test SNR KL Mode

| File path | Variable / constant / function | Current value | Description |
|---|---|---|---|
| `src/views/TerminalView.vue` | Test mode state | `off` by default; session-local | The TopHeader toggle enables KL analysis for the open chart. Changing either the symbol or timeframe turns Test mode off and removes its rendered lines. |
| `src/services/testMode/testSnr.ts` | `historyCandles` | `250`, clamped to `100..500` | Number of most-recent chart candles scanned for adjacent pairs. The TopHeader settings menu can change this shared setting across symbols/timeframes. |
| `src/services/testMode/testSnr.ts` | `snrWidth` | `10`, clamped to a positive integer | Number of candles strictly to the right of the pair checked for the first strict close breakout. Candidates without a breakout inside this window are discarded; valid KL lines end at the first breaking candle. |
| `src/services/testMode/testSnr.ts` | `detectTestKlLines()` | Adjacent strict bullish/bearish pairs; doji pair candles skipped | `SNRlong` is bullish then bearish; `SNRshort` is bearish then bullish. KL is the left candle close. A long breaks on `close > KL`; a short breaks on `close < KL`. The line starts at the left candle and ends at the first breaking candle, or at the lookahead limit when unbroken. |
| `src/services/testMode/testSnr.ts` | `slMaxPercent` | `null` (unfiltered); optional `10`, `8`, `5`, or `3` | Optional filter based on the absolute distance from KL to the right candle's low (long) or high (short), as a percentage of the absolute KL price. |
| `src/services/testMode/testSnr.ts` / `src/components/TestKlOverlay.vue` | KL line style | `3 px`; long `#22c55e`; short `#ef4444` | Renders only plain horizontal KL segments, with no labels, boxes, or vertical lines. |
| `src/services/testMode/testModeStorage.ts` | `TEST_MODE_CONFIG_KEY` | `rm_chart:test_mode_config:v2` | Persists shared Test settings independently from WatchList storage and `watchlist.json`; migrates prior Test settings while ignoring the retired breakout-lookahead setting. The enabled toggle is not persisted. |
| `src/components/ChartStage.vue` | Test-mode isolation | Drawings/snapshot and alert overlays unmounted; fractals and current-price line hidden | Normal chart overlays are restored when Test mode is off. |

## Indicators

| File path | Variable / constant / function | Current value | Description |
|---|---|---|---|
| `src/utils/fractals.ts` | `calculateFractals()` | One candle on each side (three-candle pivot) | Finds a high/low fractal when the middle candle's high/low strictly exceeds/is below both adjacent candles. |
| `src/components/ChartStage.vue` | `FRACTAL_TRIANGLE_STYLE` | Color `#9ca3af`; size `6` | Default color and size for fractal triangle markers; chart props can override either value. |
| `src/components/ChartStage.vue` | `applyFractalTriangles()` | Excludes the latest candle when it is marked as latest | Only closed candles are evaluated for fractals when a live latest candle exists. Visibility is toggled and persisted. |
| `src/utils/fractalTrianglePrimitive.ts` | `DEFAULT_OPTIONS` | Color `#9ca3af`; size `6` | Primitive-level fallback marker settings. Triangle vertical gap is `5 px`; half-height is `0.4 × size`. |
| `src/services/storage/terminalStorage.ts` | `FRACTALS_VISIBLE_KEY` | `rm_chart:fractals_visible:v1` | Local-storage key for indicator visibility; visible by default unless stored value is `false`. |

No EMA, SMA, or other moving-average indicator implementation was found in the scanned code.

## Chart Appearance & Scale

| File path | Variable / constant / function | Current value | Description |
|---|---|---|---|
| `src/components/ChartStage.vue` | chart layout | Background `#161616`; text `#cbd5e1`; font size `10` | Base chart colors and typography. |
| `src/components/ChartStage.vue` | chart grid | Vertical and horizontal lines `#242424` | Gridline color. |
| `src/components/ChartStage.vue` | right price scale | Border `#262626`; autoscale enabled; top margin `0.03`; bottom margin `0.05` | Right-side price scale presentation. |
| `src/components/ChartStage.vue` | `VERTICAL_SCALE_CONFIG` | Top price pad ratio `0.005`; bottom price pad ratio `0.01`; pixel margins above/below `4` / `6` | Visible candle-range padding and autoscale pixel margins. |
| `src/components/ChartStage.vue` | time scale | Time visible; seconds hidden; right offset `12`; minimum bar spacing `1.5`; initial spacing `6`; border `#262626` | Horizontal scale defaults. Saved bar spacing overrides the initial `6`. |
| `src/components/ChartStage.vue` | candlestick series options | Up `#0e870e`; down `#cddcdd`; both wicks `#cddcdd`; borders hidden | Candle colors and body/border settings. These are chart series options, separate from snapshot and manual drawing overlays. |
| `src/components/ChartStage.vue` | current-price line | Visible; width `1`; color `#38bdf8` | Candlestick series price line. |
| `src/components/ChartStage.vue` | `PRICE_MAX_CHARS` / `applyPricePrecision()` | `7` characters; precision capped at `5` decimals | Chooses price precision based on the reference price's integer digit count. |
| `src/utils/priceFormatting.ts` | `PRICE_MAX_CHARS` / `formatCompactPrice()` | `7` characters | Compact formatting for chart price labels and SNR inline labels. |

## Drawing Tools

### Defaults and presets

| File path | Variable / constant / function | Current value | Description |
|---|---|---|---|
| `src/types/drawings.ts` | `DEFAULT_DRAWING_STYLE` | Color `#f59e0b`; width `1.5 px`; empty label | Default style used when creating Segment, Ray, Rectangle, Fibo, Trend, and Buy/Sell drawings unless a preset or explicit value supplies a style. Trend uses its direction color instead of the default color. |
| `src/types/drawings.ts` | `DRAWING_COLOR_PRESETS` | `#f59e0b`, `#38bdf8`, `#22c55e`, `#f43f5e`, `#a855f7`, `#e2e8f0` | Colors available in the drawing style toolbar. |
| `src/types/drawings.ts` | `DRAWING_WIDTH_PRESETS` | `1`, `1.5`, `2`, `3 px` | Width choices in the drawing style toolbar. |
| `src/types/drawings.ts` | `INITIAL_DRAWING_PRESETS` | FF 1h Ray `#38bdf8` / `1 px`; High 1D Ray `#f43f5e` / `2 px`; SNR 4h Rectangle `#22c55e` / `1.5 px`; FVG 1h Rectangle `#f59e0b` / `1.5 px`; HLC Segment `#a855f7` / `1.5 px` | Preset definitions declared in source; not automatically loaded by the current terminal. |
| `src/components/drawings/DrawingStyleToolbar.vue` | drawing label input | Maximum length `60` characters | Maximum label length accepted by the drawing style input. |
| `src/components/ChartDrawingsOverlay.vue` | shape hit targets | Transparent line width `10 px` for Segment/Ray | Pointer target width used to make thin lines easier to select. |
| `src/components/ChartDrawingsOverlay.vue` | overlay synchronization | `120 ms` | Poll interval used by the overlay to refresh projected drawings during chart movement. |
| `src/utils/magnet.ts` | `MAGNET_CONFIG` | Recent candle limit `100`; vertical snap radius `18 px`; horizontal snap tolerance `14 px` | Magnet behavior for drawing anchors; considers High, Low, and Close. |

### Per-tool rendering

| File path | Variable / constant / function | Current value | Description |
|---|---|---|---|
| `src/components/drawings/SegmentDrawing.vue` | Segment line | Drawing style color and width; focused width `lineWidth + 0.75`; hover emphasis `lineWidth + 5` at opacity `0.25` | Segment rendering and focus treatment. |
| `src/components/drawings/RayDrawing.vue` | Ray line | Drawing style color and width; focused width `lineWidth + 0.75`; hover emphasis `lineWidth + 5` at opacity `0.25` | Ray rendering and focus treatment. |
| `src/components/drawings/RectangleDrawing.vue` | Rectangle fill | Drawing style color at opacity `0.14` | Rectangle interior fill; selected resize handle uses `4 px` radius. |
| `src/components/drawings/FiboDrawing.vue` | Fibo bands | Upper band `#a45b67` at opacity `0.06`; lower band `#5e8a68` at opacity `0.06` | Fibo background regions. |
| `src/components/drawings/FiboDrawing.vue` | Fibo guide lines | `#9ca3af`, width `1 px`, dash `1 3`, rounded caps | Three Fibonacci level guides. |
| `src/components/drawings/FiboDrawing.vue` | middle-level extension | `rayEnd` | The middle level extends to the computed ray endpoint; top/bottom lines stop at the right bound. |
| `src/components/drawings/BuySellDrawing.vue` | Buy/Sell regions | Target `#22c55e`, stop region `#f43f5e`, each opacity `0.11` | Position drawing reward/risk region fills. |
| `src/components/drawings/BuySellDrawing.vue` | Buy/Sell level lines | Target `#4ade80`, entry `#60a5fa`, stop `#fb7185`; each width `1 px` | Position drawing level strokes. |
| `src/components/drawings/BuySellDrawing.vue` | Buy/Sell labels | Target `#86efac`, entry `#93c5fd`, stop `#fda4af`; font size `10 px` | Position level label colors and size. |
| `src/types/drawings.ts` | `getTrendDirection()` / `getTrendColor()` | Low left of High → `TrendUP`, pale green `#86efac`; High left of Low → `TrendDOWN`, pale red `#fda4af` | Direction and muted color are based on the time ordering of the strictly High- and Low-snapped endpoints. |
| `src/components/drawings/TrendDrawing.vue` | Trend line and midpoint tick | Main line uses drawing `lineWidth` (default `1.5 px`); tick width `12 px`, same thin stroke | A plain horizontal tick is centered at the geometric midpoint; no tick label or extra hit target. |
| `src/components/ChartDrawingsOverlay.vue` | Trend timeframe visibility/editing | Visible when active timeframe is equal to or lower than `sourceTimeframe`; editable only when exactly equal | Higher-timeframe Trends remain visible on lower-timeframe charts; endpoint handles cannot be adjusted from a different timeframe. Whole-element dragging is not supported. |
| `src/components/ChartDrawingsOverlay.vue` | `formatPositionLevelLabel()` | Percentage to one decimal place | Formats Buy/Sell TP/SL labels relative to entry. |
| `src/components/ChartDrawingsOverlay.vue` | `formatPositionEntryLabel()` | Reward/risk ratio to one decimal place | Formats the Buy/Sell entry label. |

There is no separately named `KeyLevels` drawing tool. Snapshot candle highlights are documented under **SNR Snapshot & Highlights**.

## Alerts & WatchList

| File path | Variable / constant / function | Current value | Description |
|---|---|---|---|
| `src/views/TerminalView.vue` | WatchList price refresh interval | `5000 ms` | Refreshes visible watchlist prices, and runs once when the view mounts. |
| `src/views/TerminalView.vue` | active-alert price polling interval | `5000 ms` | Checks prices for symbols with active alerts; no active alerts means no price request. |
| `src/components/ChartAlertsOverlay.vue` | alert overlay sync interval | `150 ms` | Refreshes alert-line projection while chart dimensions or scale change. |
| `src/components/ChartAlertsOverlay.vue` | alert line styles | Active `#f59e0b`, dash `5 4`; inactive `#64748b`, dash `2 4`; width `1.5 px` | Alert levels are drawn only for the current symbol. |
| `src/components/ChartAlertsOverlay.vue` | alert pointer target | Transparent width `10 px` | Hit area for dragging an alert line. |
| `src/components/WatchlistPanel.vue` | `PINNED_ORDER` | `BTC`, `ETH`, `SOL` | Default sort pins these labels first; remaining symbols sort alphabetically. |
| `src/components/WatchlistPanel.vue` | `MARKER_CYCLE` | `none` → `emerald` → `amber` → `rose` → `sky` | WatchList marker color cycle. |
| `src/components/WatchlistPanel.vue` | `SymbolSortMode` | `default`, `symbol-asc`, `symbol-desc` | WatchList sorting choices. |
| `src/services/storage/alertsStorage.ts` | `MAX_ALERTS_PER_SYMBOL` | `20` | Maximum alerts loaded or saved per symbol. |
| `src/services/storage/alertsStorage.ts` | `LS_PREFIX` | `rm_chart:alerts:v1:` | Prefix for per-symbol alert records. |
| `src/services/storage/alertsStorage.ts` | `TRIGGERED_EVENTS_KEY` | `rm_chart:triggered_alert_events:v1` | Local-storage key for triggered alert events. |
| `src/services/storage/terminalStorage.ts` | `MARKERS_KEY` | `rm_chart:watchlist_markers:v1` | Local-storage key for WatchList marker colors. |
| `src/services/storage/watchlistStorage.ts` | `BINGX_WATCHLIST_PRICES_KEY` | `rm_chart:watchlist_prices:v1:bingx` | Cache key for BingX WatchList prices. |
| `src/views/TerminalView.vue` | `WATCHLIST_STORAGE_KEY` | `rm_chart:watchlist:v1` | Local-storage key for the saved WatchList symbols. |
| `src/views/TerminalView.vue` | legacy watchlist cleanup | `rm_chart:watchlist_order:v1` | Removed on mount; ordering now derives from current sort behavior. |

## Market Data & Persistence

| File path | Variable / constant / function | Current value | Description |
|---|---|---|---|
| `src/config/watchlist.ts` | `TIMEFRAMES` / `TIMEFRAME_SECONDS` | `1m`, `5m`, `15m`, `1h`, `4h`, `1d` | Supported chart timeframes and their durations in seconds. |
| `src/config/watchlist.ts` | `WATCHLIST_SYMBOLS` | `['BTC-USDT']` | Initial fallback WatchList. |
| `src/config/watchlist.ts` | `BINGX_CONFIG.klinesLimit` | `500` candles | Default candle-history limit. `TerminalView.vue` explicitly requests the same limit. |
| `src/services/bingx/klines.ts` | `safeLimit` | Clamped to `1..500` | Bounds the number of candle rows sent to the BingX klines API. |
| `src/views/TerminalView.vue` | live stream `pollIntervalMs` | `2500 ms` | Delay between requests for recent candles; uses limit `3`. |
| `src/services/bingx/liveKline.ts` | `pollIntervalMs` default | `2000 ms` | Service default if a caller does not supply an interval. The current view supplies `2500 ms`. |
| `src/services/bingx/http.ts` | `BINGX_CONFIG.requestTimeoutMs` | `8000 ms` | Timeout for each BingX HTTP request. |
| `src/services/bingx/http.ts` | `bingxGet()` retry defaults | `3` attempts; initial delay `600 ms`, doubled after each retry | Retries server errors, transient API messages, and request failures unless aborted. |
| `src/services/storage/drawingsStorage.ts` | `LS_PREFIX` | `rm_chart:drawings:v1:` | Per-symbol drawing-storage prefix. |
| `src/services/storage/drawingsStorage.ts` | `MAX_OBJECTS_PER_SYMBOL` | `20` | Maximum loaded/saved drawing objects per symbol. |
| `src/services/storage/drawingsStorage.ts` / `src/components/ChartDrawingsOverlay.vue` | `MAX_TRENDS_PER_SYMBOL` | `8` Trends per symbol | Storage and drawing creation both cap Trend items at eight per symbol. Trends share the existing `rm_chart:drawings:v1:<UPPERCASE_SYMBOL>` JSON array with other drawings and persist their `sourceTimeframe`, endpoint types, direction, color, and line style. |
| `src/services/storage/presetsStorage.ts` | `PRESETS_STORAGE_KEY` | `rm_chart:drawing_presets:v2` | Local-storage key for drawing presets. |
| `src/services/storage/terminalStorage.ts` | `BAR_SPACING_KEY` | `rm_chart:bar_spacing:v1` | Local-storage key for saved chart bar spacing. |
| `src/components/ChartStage.vue` | bar spacing persistence delay | `200 ms` | Debounces saving bar-spacing changes after chart scale updates. |
| `src/views/TerminalView.vue` | screenshot toast timeout | `3500 ms` | Time before the screenshot status toast is cleared. |

## Server, Endpoints & Paths

| File path | Variable / constant / function | Current value | Description |
|---|---|---|---|
| `vite.config.ts` | `SNR_SNAPSHOT_PATH` | Environment override; otherwise `path.join('..', 'bingx_smc_bot', 'snr_snapshot.json')`, resolved against Vite `config.root` | File read for snapshot responses. Set this environment variable to use a different snapshot file. |
| `vite.config.ts` | `snrSnapshotFileApi()` | `GET /api/snr-snapshot` | Development-server endpoint. Returns the file contents, `404` if missing, `405` for other methods; responses include `Cache-Control: no-store`. |
| `vite.config.ts` | `watchlistFileApi()` | `GET` / `POST /api/watchlist`; file `watchlist.json` at `config.root` | Development-server endpoint for reading and writing WatchList symbols. |
| `vite.config.ts` | Vite server options | Host `127.0.0.1`; port `5174`; `strictPort: true` | Development server bind address and port. |
| `vite.config.ts` | BingX dev proxy | `/bingx` → `https://open-api.bingx.com`; strips `/bingx`; `changeOrigin: true`; `secure: true` | Proxies local development API requests to BingX. |
| `src/config/watchlist.ts` | `BINGX_CONFIG` | Direct base `https://open-api.bingx.com`; proxy base `/bingx` | BingX API base URL configuration. |
