export function clampBuySellTp1Price(
	entryPrice: number,
	targetPrice: number,
	tp1Price: unknown
): number {
	const minPrice = Math.min(entryPrice, targetPrice);
	const maxPrice = Math.max(entryPrice, targetPrice);
	if (
		typeof tp1Price === 'number' &&
		Number.isFinite(tp1Price) &&
		tp1Price > minPrice &&
		tp1Price < maxPrice
	) {
		return tp1Price;
	}
	return (entryPrice + targetPrice) / 2;
}
