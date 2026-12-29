# Configuration Reference

This document reflects the current settings and defaults implemented in `src/`
and `vite.config.ts`. Values saved by the user may override the listed defaults.

## Automatic Key Levels

| File path | Setting | Current value | Description |
|---|---|---|---|
| `src/services/autoKeyLevels.ts` | Auto state storage | Session storage; per-symbol prefix `bingx_auto_markup:` | Stores automatic drawings, `1d` / `4h` last closed candle times, computation status, timestamp, and request ID. Auto drawings are not saved to manual drawing `localStorage`. |
| `src/services/autoKeyLevels.ts` | Watchlist Auto toggle key | `bingx_auto_enabled` in session storage | One session-wide setting. When enabled, calculating both timeframes runs on symbol/timeframe switches; Update forces a calculation without changing the toggle. |
| `src/services/autoKeyLevels.ts` | Calculated timeframes and history | `1d` and `4h`; up to `500` candles each | Evaluates closed candles and three-candle fractals. Only 4h levels are restricted to the strict interior of the daily FH/FL corridor, and 4h levels cannot share a tick-normalized price with a daily level. |
| `src/services/autoKeyLevels.ts` | Contract tick size | BingX contract `tickSize`, then `priceTick`, then `pricePrecision` | Used to normalize prices and to detect a breakout at one or more ticks beyond an FH/FL. Calculation fails with a visible error if the contract has no usable tick size. |
| `src/services/autoKeyLevels.ts` | Key-level rays | White `#f8fafc`, dotted; `1d` `3 px`, `4h` `2 px` | Labels are `H 1d A`, `L 1d A`, `H 4h A`, or `L 4h A`. Only unraided levels remain rays. |
| `src/services/autoKeyLevels.ts` | Raid segments | Yellow `#eab308`, dotted; `1d` `3 px`, `4h` `2 px` | Labels are `Raid 1d A` / `Raid 4h A`. Keeps the latest cycle-bounded breakout per `direction` (`high` / `low`) and timeframe; overlap keys are tick-normalized price plus `direction`, so `1d` takes priority over matching `4h` Raids while opposite directions remain distinct. No `reRaid` / `raidKind` metadata is used. Closed candles determine fractals; wick breakouts use a one-tick threshold, and segments start at the fractal anchor and extend one timeframe candle beyond the breakout candle. |
| `src/components/WatchlistPanel.vue` | Auto controls | `Auto`, `Update`, trash + `A` | Compact confirmation precedes deletion of auto drawings for the active symbol. |
| `src/components/TopHeader.vue` | Auto control errors | Inline alert text | Storage or calculation errors are shown beside the Auto controls. |

## Chart and Indicators

| File path | Setting | Current value | Description |
|---|---|---|---|
| `src/config/watchlist.ts` | Supported timeframes | `1m`, `5m`, `15m`, `1h`, `4h`, `1d` | Chart intervals and their durations in seconds. |
| `src/config/watchlist.ts` | BingX defaults | Kline limit `500`; request timeout `8000 ms`; proxy `/bingx`; direct API `https://open-api.bingx.com` | Base market-data configuration. Kline requests are clamped to `1..500`. |
| `src/config/watchlist.ts` | Initial watchlist | BTC, ETH, SOL, AAVE, ADA, ALGO, ATOM, AVAX, BCH, BNB, DASH, DOGE, DOT, ETC, FET, FIL, HYPE, INJ, JTO, JUP, LDO, LINK, LTC, NEAR, POL, SUI, TAO, UNI, WIF, WLD, XLM, XMR, XRP, ZEC, ZRO (all `-USDT`) | Fallback symbols when no saved watchlist is available. |
| `src/utils/fractals.ts` | Fractal detection | Three-candle pivot | The middle candle must strictly exceed both adjacent highs or strictly undercut both adjacent lows. |
| `src/components/ChartStage.vue` | Fractal markers | `#9ca3af`, size `6` | Default triangle marker appearance; only closed candles are evaluated. Visibility is saved in local storage. |
| `src/components/ChartStage.vue` | Chart background and grid | Background `#161616`; grid `#242424` | Main chart appearance. |
| `src/components/ChartStage.vue` | Time scale | Right offset `12`; minimum spacing `1.5`; initial spacing `6` | Initial spacing may be replaced by saved bar spacing. |
| `src/components/ChartStage.vue` | Autoscale | Top margin `0.03`; bottom margin `0.05`; pixel margins above/below `4` / `6` | Price scale and visible candle range spacing. |
| `src/components/ChartStage.vue` | Price display precision | Maximum `7` characters; at most `5` decimal places | Dynamic precision for the chart price scale. |

## Drawing and Alert Defaults

| File path | Setting | Current value | Description |
|---|---|---|---|
| `src/types/drawings.ts` | Default drawing style | `#f59e0b`, `1.5 px`, empty label | Default for manual drawings unless a tool or preset provides another style. |
| `src/types/drawings.ts` | Drawing colors | `#f59e0b`, `#38bdf8`, `#22c55e`, `#f43f5e`, `#a855f7`, `#e2e8f0` | Colors offered by the drawing style toolbar. |
| `src/types/drawings.ts` | Drawing widths | `1`, `1.5`, `2`, `3 px` | Width choices in the drawing style toolbar. |
| `src/services/storage/drawingsStorage.ts` | Manual and Buy/Sell drawing storage | Local-storage prefix `rm_chart:drawings:v1:`; max `20` objects per symbol | Stores manual drawings, including Buy/Sell positions. Auto drawings are filtered from both load and save paths. |
| `src/components/ChartDrawingsOverlay.vue` | Buy/Sell defaults | Entry at click price; target and stop `1%` from entry; initial `TP1` midpoint | Buy target is above entry and stop below; Sell reverses those levels. |
| `src/components/ChartDrawingsOverlay.vue` | Buy/Sell auto-shift and span | Start at `lastCandle.time + 2 * timeframeSeconds`; end `10 * timeframeSeconds` after start | The start is shifted forward with the latest candle; the position is rendered `132 px` wide. |
| `src/utils/buySellPrices.ts` | `clampBuySellTp1Price` | Strictly between entry and target; otherwise midpoint | Used to normalize an invalid or out-of-range `TP1` value. |
| `src/utils/drawingGeometry.ts` | `calculateWeightedRiskReward` | `(0.5 * tp1Pct + 0.5 * tpPct) / slPct` | Buy/Sell entry label displays the weighted risk/reward ratio to one decimal place; invalid or zero stop distance returns `null`. |
| `src/utils/priceFormatting.ts` | Buy/Sell instrument prices | `formatInstrumentPrice`; precision from `tickSize` (up to `12` decimals) or reference price (up to `5`) | Used for Buy/Sell level labels; prices are rounded to tick size when available. |
| `src/components/ChartDrawingsOverlay.vue` | Manual-level suppression | Render-time price equality only (`=== 0` delta after tick normalization) | Does not modify stored drawings. Buy/Sell, Fibo, tilted drawings, and custom-labeled drawings are exempt. |
| `src/components/ChartDrawingsOverlay.vue` | Overlay synchronization | `120 ms` | Refresh interval for projected drawings while the chart is moving or resizing. |
| `src/components/ChartAlertsOverlay.vue` | Alert overlay synchronization | `150 ms` | Refresh interval for alert-line projection. |
| `src/components/ChartAlertsOverlay.vue` | Alarm fractal snapping | Nearest fractal within `16 px` Euclidean distance | Alert placement and line dragging snap to a nearby fractal; otherwise use the pointer price. |
| `src/services/storage/alertsStorage.ts` | Per-symbol alert limit | `20` | Maximum saved alerts per symbol. Alert storage is separate from drawing and Auto layers. |

## Session, Local Storage, and UI

| File path | Setting | Current value | Description |
|---|---|---|---|
| `src/services/storage/terminalStorage.ts` | Watchlist symbols | `rm_chart:watchlist_symbols:v1` | Local-storage key for user-selected Watchlist symbols. |
| `src/services/storage/terminalStorage.ts` | Watchlist markers | `rm_chart:watchlist_markers:v1` | Local-storage key for symbol marker colors. |
| `src/services/storage/terminalStorage.ts` | Fractal visibility | `rm_chart:fractals_visible:v1` | Local-storage key; fractal markers are visible by default unless saved as hidden. |
| `src/services/storage/terminalStorage.ts` | Bar spacing | `rm_chart:bar_spacing:v1` | Local-storage key for saved chart spacing. |
| `src/services/storage/presetsStorage.ts` | Drawing presets | `rm_chart:drawing_presets:v2` | Local-storage key for user drawing presets. |
| `src/services/storage/alertsStorage.ts` | Alert keys | `rm_chart:alerts:v1:` and `rm_chart:triggered_alert_events:v1` | Per-symbol alert prefix and triggered-event storage key. |
| `src/components/WatchlistPanel.vue` | Watchlist sort and markers | BTC / ETH / SOL pinned; marker cycle `none`, `green`, `yellow`, `red`, `white` | Remaining symbols sort alphabetically; markers are persisted per symbol. |
| `src/components/BottomFooter.vue` | Buy/Sell setup badges | Symbol and `sourceTimeframe`; Buy green, Sell red | Clicking navigates to the setup; triggered setups use a side-colored background, and each badge offers deletion. |
| `src/components/ConfirmDeleteDialog.vue` | Shared delete confirmation | `Yes` / `No` buttons | Shared inline confirmation used by `TopHeader.vue`, `BottomFooter.vue`, and `ChartDrawingsOverlay.vue`. |
| `src/components/TopHeader.vue` | `TOOL_CONFIG` toolbar tools | `Segment`, `Trend`, `Ray`, `Rectangle` | Configured labels for drawing toolbar tools; Buy/Sell and Fibo tools are separate controls. |
| `src/views/TerminalView.vue` | Watchlist and alert price refresh | `5000 ms` each | Refreshes Watchlist prices and checks active-alert symbols. |
| `src/views/TerminalView.vue` | Live candle stream | Poll interval `2500 ms`; request limit `3` candles | Current chart live-candle refresh configuration. |
| `src/views/TerminalView.vue` | Screenshot status toast | `3500 ms` | Duration before the screenshot status notification is cleared. |
| `src/components/TopHeader.vue` | Delete confirmations | Shared `ConfirmDeleteDialog`; Escape closes TopHeader prompts | Used for manual drawing and active-symbol Auto deletion; Buy/Sell replacement and footer setup deletion also use the shared component. |

## Development Server

| File path | Setting | Current value | Description |
|---|---|---|---|
| `vite.config.ts` | Vite server | Host `127.0.0.1`; port `5174`; strict port enabled | Development server bind address and port. |
| `vite.config.ts` | BingX proxy | `/bingx` to `https://open-api.bingx.com`; strips `/bingx`; `changeOrigin` and TLS verification enabled | Development proxy used for BingX requests. |
| `src/config/watchlist.ts` | BingX API URL | `https://open-api.bingx.com` | Direct API base URL when the proxy is not used. |
