const PRICE_MAX_CHARS = 7;

export function getPricePrecision(tickSize?: number | null, referencePrice?: number): number {
	if (tickSize !== undefined && tickSize !== null && Number.isFinite(tickSize) && tickSize > 0) {
		const text = tickSize.toString().toLowerCase();
		const [coefficient, exponentText] = text.split('e');
		return Math.max(
			0,
			Math.min(
				12,
				(coefficient?.split('.')[1]?.length ?? 0) - Number(exponentText ?? 0)
			)
		);
	}
	const reference = Number.isFinite(referencePrice) ? Math.abs(referencePrice ?? 0) : 0;
	const integerLength = Math.trunc(reference).toString().length;
	return integerLength >= 6 ? 0 : Math.min(5, Math.max(0, 7 - integerLength - 1));
}

export function formatInstrumentPrice(
	value: number,
	tickSize?: number | null,
	referencePrice?: number
): string {
	if (!Number.isFinite(value)) return '—';
	const precision = getPricePrecision(tickSize, referencePrice ?? value);
	const rounded = tickSize && tickSize > 0
		? Math.round(value / tickSize) * tickSize
		: value;
	return rounded.toFixed(precision);
}

export function formatCompactPrice(value: number, decimalSep = '.'): string {
	if (!Number.isFinite(value)) return '—';
	const sign = value < 0 ? '-' : '';
	const absValue = Math.abs(value);
	const intPart = Math.trunc(absValue).toString();
	const intLengthWithSign = sign.length + intPart.length;

	if (intLengthWithSign >= PRICE_MAX_CHARS) {
		return `${sign}${Math.round(absValue).toString()}`;
	}

	const remainingForDecimalAndFraction = PRICE_MAX_CHARS - intLengthWithSign;
	if (remainingForDecimalAndFraction <= 1) {
		return `${sign}${Math.round(absValue).toString()}`;
	}

	const maxDecimals = remainingForDecimalAndFraction - 1;
	const factor = 10 ** maxDecimals;
	const roundedAbs = Math.round(absValue * factor) / factor;

	const roundedInt = Math.trunc(roundedAbs).toString();
	if (sign.length + roundedInt.length >= PRICE_MAX_CHARS) {
		return `${sign}${Math.round(roundedAbs).toString()}`;
	}

	const fixed = roundedAbs.toFixed(maxDecimals).replace(/\.?0+$/, '');
	const result = `${sign}${fixed}`.replace('.', decimalSep);
	return result.slice(0, PRICE_MAX_CHARS);
}
