import type { HistoryMeta } from '../../worker/protocol';
import { attr, h } from '../dom';
import { day, num, pct, plural } from '../format';
import type { Store } from '../store';
import { sheet } from './dialog';

const INTERVAL: Readonly<Record<HistoryMeta['interval'], string>> = { '15m': '15 минут', '1h': '1 час', '4h': '4 часа', '1d': '1 день' };
const COIN: Readonly<Record<string, string>> = { BTC: 'Биткоин, BTC', ETH: 'Эфир, ETH' };
const unix = (iso: string): number => Date.parse(iso) / 1000;

const isMeta = (v: unknown): v is HistoryMeta => {
  const m = v as Partial<HistoryMeta> | null;
  return typeof m === 'object' && m !== null && typeof m.file === 'string' && typeof m.coin === 'string' && typeof m.title === 'string' && Number.isFinite(m.candles);
};

/** Список историй. Пусто, если данных нет: тогда режим не показываем. */
export async function loadHistory(): Promise<HistoryMeta[]> {
  try {
    const res = await fetch(new URL('data/index.json', document.baseURI));
    if (!res.ok) return [];
    const list: unknown = await res.json();
    return Array.isArray(list) ? list.filter(isMeta) : [];
  } catch {
    return [];
  }
}

export function openReplayPick(list: readonly HistoryMeta[], store: Store, onPick: (m: HistoryMeta) => void): void {
  const s = sheet({ id: 'replay-pick', title: 'Выбери историю' });
  const coins = [...new Set(list.map((m) => m.coin))];
  const items = h('div', { class: 'stories' });
  const tabs = h('div', { class: 'seg', role: 'group', 'aria-label': 'Монета' });
  const show = (coin: string): void => {
    for (const b of tabs.children) attr(b, 'aria-pressed', String(b.getAttribute('data-coin') === coin));
    items.replaceChildren(
      ...list
        .filter((m) => m.coin === coin)
        .map((m) => {
          const best = store.replayBest(m.file);
          return h(
            'button',
            {
              type: 'button',
              class: 'story',
              'data-testid': `story-${m.file.replace('.json', '')}`,
              onclick: () => {
                s.close();
                onPick(m);
              },
            },
            h('b', null, m.title),
            h('span', { class: 'num' }, `${day(unix(m.from))} \u2013 ${day(unix(m.to))}`),
            h(
              'span',
              { class: 'story__facts num' },
              `Свеча ${INTERVAL[m.interval]}, всего ${num(m.candles)}. ${m.gaps > 0 ? `${m.gaps} ${plural(m.gaps, 'пропуск', 'пропуска', 'пропусков')} в данных.` : 'Без пропусков.'} На скорости x1 около ${Math.max(1, Math.round((m.candles - 100) / 120))} мин.`,
            ),
            h('small', null, `${best === undefined ? '' : `Рекорд ${pct(best)}. `}Источник: ${m.source}, скачано ${day(unix(m.downloaded))}`),
          );
        }),
    );
  };
  for (const c of coins) tabs.append(h('button', { type: 'button', 'data-coin': c, 'data-testid': `coin-${c}`, onclick: () => show(c) }, COIN[c] ?? c));
  s.body.append(
    h('p', null, 'Настоящие цены из прошлого. У тебя 100 000 $ и ни одной монеты. Будущие свечи не видны ни тебе, ни ботам.'),
    tabs,
    items,
  );
  show(coins[0] ?? '');
}
