/** Настройки графика: вид, индикаторы, периоды. */
export type Kind = 'candles' | 'line' | 'heikin';
export const KINDS: readonly { readonly id: Kind; readonly name: string }[] = [
  { id: 'candles', name: 'Свечи' },
  { id: 'line', name: 'Линия' },
  { id: 'heikin', name: 'Heikin Ashi' },
];

export type Indicator = 'volume' | 'sma' | 'ema' | 'vwap' | 'boll' | 'rsi' | 'macd';
export type Tuned = 'sma' | 'ema' | 'boll' | 'rsi';
export const INDICATORS: readonly { readonly id: Indicator; readonly name: string; readonly hint: string }[] = [
  { id: 'volume', name: 'Объём', hint: 'сколько акций сменило хозяина' },
  { id: 'sma', name: 'SMA', hint: 'средняя цена за N свечей' },
  { id: 'ema', name: 'EMA', hint: 'средняя, где свежие свечи важнее' },
  { id: 'vwap', name: 'VWAP', hint: 'средняя цена всех сделок' },
  { id: 'boll', name: 'Bollinger', hint: 'обычный коридор цены' },
  { id: 'rsi', name: 'RSI', hint: 'выше 70 перегрев, ниже 30 распродажа' },
  { id: 'macd', name: 'MACD', hint: 'набирает ли движение силу' },
];
export const PERIOD = { min: 2, max: 200 } as const;

export interface Prefs {
  kind: Kind;
  on: Record<Indicator, boolean>;
  n: Record<Tuned, number>;
}

const KEY = 'market-arena:chart';
const defaults = (): Prefs => ({
  kind: 'candles',
  on: { volume: true, sma: false, ema: false, vwap: false, boll: false, rsi: false, macd: false },
  n: { sma: 20, ema: 50, boll: 20, rsi: 14 },
});

export const period = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= PERIOD.min && v <= PERIOD.max ? v : null;

/** Что угодно из хранилища → верные настройки: непонятные поля заменяются обычными. */
export function parsePrefs(raw: string | null): Prefs {
  const out = defaults();
  let v: unknown;
  try {
    v = JSON.parse(raw ?? 'null');
  } catch {
    return out;
  }
  if (typeof v !== 'object' || v === null) return out;
  const { kind, on, n } = v as { kind?: unknown; on?: Record<string, unknown> | null; n?: Record<string, unknown> | null };
  const known = KINDS.find((k) => k.id === kind);
  if (known) out.kind = known.id;
  for (const { id } of INDICATORS) if (typeof on?.[id] === 'boolean') out.on[id] = on[id];
  for (const id of ['sma', 'ema', 'boll', 'rsi'] as const) out.n[id] = period(n?.[id]) ?? out.n[id];
  return out;
}

export function loadPrefs(): Prefs {
  try {
    return parsePrefs(localStorage.getItem(KEY));
  } catch {
    return defaults();
  }
}

export function savePrefs(p: Prefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // Хранилище закрыто или полно: настройки живут до перезагрузки.
  }
}
