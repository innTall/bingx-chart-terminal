export interface Candle {
  time: number; // Unix timestamp в секундах (UTC)
  open: number;
  high: number;
  low: number;
  close: number;
}