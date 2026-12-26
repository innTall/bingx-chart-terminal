import type { PriceAlert, TriggeredAlertEvent } from '../../types/alerts';
import { normalizeBingxPerpetualSymbol } from '../../config/watchlist';

const LS_PREFIX = 'rm_chart:alerts:v1:';
const TRIGGERED_EVENTS_KEY = 'rm_chart:triggered_alert_events:v1';
const MAX_ALERTS_PER_SYMBOL = 20;

function getStorageKey(symbol: string): string | null {
	const normalized = normalizeBingxPerpetualSymbol(symbol);
	return normalized ? `${LS_PREFIX}${normalized}` : null;
}

function parseAlerts(raw: string | null): PriceAlert[] {
	if (!raw) return [];
	const parsed = JSON.parse(raw) as unknown;
	if (!Array.isArray(parsed)) return [];
	return parsed
		.filter(isValidAlert)
		.flatMap((alert) => {
			const symbol = normalizeBingxPerpetualSymbol(alert.symbol);
			return symbol ? [{ ...alert, symbol }] : [];
		})
		.slice(0, MAX_ALERTS_PER_SYMBOL);
}

function isValidAlert(item: unknown): item is PriceAlert {
	if (!item || typeof item !== 'object') return false;
	const obj = item as Partial<PriceAlert>;
	return (
		typeof obj.id === 'string' &&
		obj.id.length > 0 &&
		normalizeBingxPerpetualSymbol(obj.symbol) !== null &&
		typeof obj.price === 'number' &&
		Number.isFinite(obj.price) &&
		obj.price > 0 &&
		typeof obj.active === 'boolean' &&
		typeof obj.createdAt === 'number' &&
		Number.isFinite(obj.createdAt) &&
		(obj.triggeredAt === undefined ||
			(typeof obj.triggeredAt === 'number' && Number.isFinite(obj.triggeredAt)))
	);
}

function isValidTriggeredAlertEvent(item: unknown): item is TriggeredAlertEvent {
	if (!item || typeof item !== 'object') return false;
	const event = item as Partial<TriggeredAlertEvent>;
	return (
		isValidAlert(event.alert) &&
		typeof event.prevPrice === 'number' &&
		Number.isFinite(event.prevPrice) &&
		typeof event.currentPrice === 'number' &&
		Number.isFinite(event.currentPrice) &&
		(event.direction === 'up' || event.direction === 'down') &&
		typeof event.occurredAt === 'number' &&
		Number.isFinite(event.occurredAt)
	);
}

function normalizeTriggeredEvent(event: TriggeredAlertEvent): TriggeredAlertEvent | null {
	const symbol = normalizeBingxPerpetualSymbol(event.alert.symbol);
	return symbol
		? { ...event, alert: { ...event.alert, symbol } }
		: null;
}

export function migrateAlertStorageSymbols(): void {
	try {
		const alertKeys: string[] = [];
		const alertsBySymbol = new Map<string, PriceAlert[]>();
		for (let index = 0; index < window.localStorage.length; index += 1) {
			const key = window.localStorage.key(index);
			if (!key?.startsWith(LS_PREFIX)) continue;
			alertKeys.push(key);

			let parsedAlerts: PriceAlert[] = [];
			try {
				parsedAlerts = parseAlerts(window.localStorage.getItem(key));
			} catch {
				continue;
			}

			for (const alert of parsedAlerts) {
				const grouped = alertsBySymbol.get(alert.symbol) ?? [];
				if (!grouped.some((existing) => existing.id === alert.id)) {
					grouped.push(alert);
					alertsBySymbol.set(alert.symbol, grouped);
				}
			}
		}

		const targetKeys = new Set<string>();
		for (const [symbol, symbolAlerts] of alertsBySymbol) {
			const key = `${LS_PREFIX}${symbol}`;
			window.localStorage.setItem(key, JSON.stringify(
				symbolAlerts.slice(0, MAX_ALERTS_PER_SYMBOL)
			));
			targetKeys.add(key);
		}
		for (const key of alertKeys) {
			if (!targetKeys.has(key)) window.localStorage.removeItem(key);
		}

		const rawEvents = window.localStorage.getItem(TRIGGERED_EVENTS_KEY);
		let parsedEvents: unknown = [];
		try {
			if (rawEvents) parsedEvents = JSON.parse(rawEvents) as unknown;
		} catch {
			parsedEvents = [];
		}
		const seenAlertIds = new Set<string>();
		const events = Array.isArray(parsedEvents)
			? parsedEvents
				.filter((item): item is TriggeredAlertEvent => {
					if (!isValidTriggeredAlertEvent(item) || seenAlertIds.has(item.alert.id)) {
						return false;
					}
					seenAlertIds.add(item.alert.id);
					return true;
				})
				.map(normalizeTriggeredEvent)
				.filter((event): event is TriggeredAlertEvent => event !== null)
			: [];
		window.localStorage.setItem(TRIGGERED_EVENTS_KEY, JSON.stringify(events));
	} catch {
		// Keep the terminal usable when localStorage is unavailable.
	}
}

export function loadAlertsForSymbol(symbol: string): PriceAlert[] {
	try {
		const key = getStorageKey(symbol);
		return key ? parseAlerts(window.localStorage.getItem(key)) : [];
	} catch {
		return [];
	}
}

export function loadAllAlerts(): PriceAlert[] {
	const items: PriceAlert[] = [];

	try {
		for (let index = 0; index < window.localStorage.length; index += 1) {
			const key = window.localStorage.key(index);
			if (!key?.startsWith(LS_PREFIX)) continue;
			items.push(...parseAlerts(window.localStorage.getItem(key)));
		}
	} catch {
		return [];
	}

	return items;
}

export function saveAlertsForSymbol(symbol: string, items: readonly PriceAlert[]): void {
	try {
		const key = getStorageKey(symbol);
		if (!key) return;
		const normalizedSymbol = key.slice(LS_PREFIX.length);
		const bounded = items
			.filter(isValidAlert)
			.slice(0, MAX_ALERTS_PER_SYMBOL)
			.map((alert) => ({ ...alert, symbol: normalizedSymbol }));
		window.localStorage.setItem(key, JSON.stringify(bounded));
	} catch {
		// Игнорируем ошибки доступа / квоты localStorage
	}
}

export function loadTriggeredAlertEvents(): TriggeredAlertEvent[] {
	try {
		const raw = window.localStorage.getItem(TRIGGERED_EVENTS_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return [];

		const seenAlertIds = new Set<string>();
		return parsed.filter((item): item is TriggeredAlertEvent => {
			if (!isValidTriggeredAlertEvent(item) || seenAlertIds.has(item.alert.id)) {
				return false;
			}
			seenAlertIds.add(item.alert.id);
			return true;
		})
			.map(normalizeTriggeredEvent)
			.filter((event): event is TriggeredAlertEvent => event !== null);
	} catch {
		return [];
	}
}

export function saveTriggeredAlertEvents(events: readonly TriggeredAlertEvent[]): void {
	try {
		const seenAlertIds = new Set<string>();
		const validEvents = events.filter((event) => {
			if (!isValidTriggeredAlertEvent(event) || seenAlertIds.has(event.alert.id)) {
				return false;
			}
			seenAlertIds.add(event.alert.id);
			return true;
		})
			.map(normalizeTriggeredEvent)
			.filter((event): event is TriggeredAlertEvent => event !== null);
		window.localStorage.setItem(TRIGGERED_EVENTS_KEY, JSON.stringify(validEvents));
	} catch {
		// Ignore localStorage access and quota errors, matching alert storage behavior.
	}
}