import type { DrawingKind, DrawingPreset } from '../../types/drawings';

const PRESETS_STORAGE_KEY = 'rm_chart:drawing_presets:v2';
const VALID_KINDS: ReadonlySet<string> = new Set(['segment', 'trend', 'ray', 'rectangle', 'fibo']);

function isDrawingPresetKind(kind: unknown): kind is DrawingPreset['kind'] {
  return typeof kind === 'string' && VALID_KINDS.has(kind);
}

export function formatDefaultPresetName(
  kind: Exclude<DrawingKind, 'buy_sell'>,
  timeframe: string,
  direction?: 'up' | 'down'
): string {
  const kindMap: Record<Exclude<DrawingKind, 'fibo' | 'buy_sell'>, string> = {
    segment: 'Seg',
    trend: 'Trend',
    ray: 'Ray',
    rectangle: 'Rect',
  };
  if (kind === 'fibo') return `DR${direction === 'down' ? 'down' : 'up'} ${timeframe}`;
  return `${kindMap[kind]} ${timeframe}`;
}

export function loadDrawingPresets(): DrawingPreset[] {
  try {
    const raw = window.localStorage.getItem(PRESETS_STORAGE_KEY);
    if (!raw) return [];

    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];

    const result: DrawingPreset[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const row = entry as Record<string, unknown>;
      const directionIsValid =
        row.kind !== 'fibo' || row.direction === 'up' || row.direction === 'down';
      if (
        typeof row.id === 'string' &&
        typeof row.name === 'string' &&
        isDrawingPresetKind(row.kind) &&
        directionIsValid &&
        typeof row.color === 'string' &&
        typeof row.lineWidth === 'number' &&
        Number.isFinite(row.lineWidth) &&
        row.lineWidth > 0
      ) {
        result.push({
          id: row.id,
          name: row.name,
          kind: row.kind,
          ...(row.kind === 'fibo'
            ? { direction: row.direction === 'down' ? 'down' : 'up' }
            : {}),
          color: row.color,
          lineWidth: row.lineWidth,
          label: typeof row.label === 'string' ? row.label : row.name,
        });
      }
    }

    return result;
  } catch {
    return [];
  }
}

export function saveDrawingPresets(presets: readonly DrawingPreset[]): void {
  try {
    window.localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // Игнорируем ошибки хранилища
  }
}

export function deleteDrawingPreset(
  presets: readonly DrawingPreset[],
  presetId: string
): DrawingPreset[] {
  const next = presets.filter((p) => p.id !== presetId);
  saveDrawingPresets(next);
  return next;
}