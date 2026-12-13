export function toUnixSeconds(rawTime: unknown): number | null {
	const value = typeof rawTime === 'number' ? rawTime : Number(rawTime);
	if (!Number.isFinite(value) || value <= 0) return null;
	return value > 1e11 ? Math.floor(value / 1000) : Math.floor(value);
}
