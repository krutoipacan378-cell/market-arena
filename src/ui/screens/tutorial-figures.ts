import { h, txt } from '../dom';
import { num, plural } from '../format';

/** Картинка шага. tick вызывается каждый кадр: t — секунды от начала шага. */
export interface Figure {
  readonly el: HTMLElement;
  tick?(t: number): void;
}

const SELL = [103, 102, 101] as const;
const BUY = [99, 98, 97] as const;
const WIDTH: Readonly<Record<number, number>> = { 103: 0.9, 102: 0.65, 101: 0.4, 99: 0.45, 98: 0.7, 97: 0.85 };

const rung = (p: number, side: 'buy' | 'sell', on: boolean, tag: string): HTMLElement =>
  h(
    'li',
    { class: `rung rung--${side}`, 'data-on': on ? '1' : undefined },
    h('i', { style: `width:${(WIDTH[p] ?? 0.5) * 100}%` }),
    h('b', null, `${p} $`),
    h('span', null, tag),
  );

function ladder(lit: 'buy' | 'sell' | 'both', mid: HTMLElement): HTMLElement {
  return h(
    'div',
    { class: 'ladder num', 'data-lit': lit },
    h('ul', null, ...SELL.map((p) => rung(p, 'sell', p === 101 && lit !== 'buy', p === 101 ? 'лучшая продажа' : 'продавец'))),
    mid,
    h('ul', null, ...BUY.map((p) => rung(p, 'buy', p === 99 && lit !== 'sell', p === 99 ? 'лучшая покупка' : 'покупатель'))),
  );
}

export function bidFigure(): Figure {
  return { el: ladder('buy', h('p', { class: 'ladder__mid' }, h('span', { class: 'chip chip--down' }, 'Ты продаёшь акцию'), h('b', null, '+99 $'))) };
}

export function askFigure(): Figure {
  return { el: ladder('sell', h('p', { class: 'ladder__mid' }, h('span', { class: 'chip chip--up' }, 'Ты покупаешь акцию'), h('b', null, '\u2212101 $'))) };
}

export function spreadFigure(): Figure {
  const sum = h('b', { 'data-tone': 'up' }, '+2 $');
  const note = h('span', { class: 'chip chip--you' }, 'Спред 2 $');
  return {
    el: ladder('both', h('p', { class: 'ladder__mid ladder__mid--gap' }, note, sum)),
    tick(t) {
      const phase = Math.floor(t / 2.4) % 3;
      txt(note, phase === 0 ? 'Купил по 99 $' : phase === 1 ? 'Продал по 101 $' : 'Спред твой');
      txt(sum, phase === 0 ? '\u221299 $' : phase === 1 ? '+101 $' : '+2 $');
      sum.dataset.tone = phase === 0 ? 'flat' : 'up';
    },
  };
}

export function riskFigure(): Figure {
  let touched = false;
  const price = h('b', null, '100 $');
  const result = h('b', { class: 'risk__sum' }, '0 $');
  const slider = h('input', { type: 'range', min: 90, max: 110, step: 1, value: 100, 'aria-label': 'Цена акции в примере', 'data-testid': 'tutorial-risk' });
  const show = (): void => {
    const p = Number(slider.value);
    const r = (p - 100) * 10;
    txt(price, `${p} $`);
    txt(result, `${r === 0 ? '' : r > 0 ? '▲ ' : '▼ '}${num(r, 0, true)} $`);
    result.dataset.tone = r > 0 ? 'up' : r < 0 ? 'down' : 'flat';
  };
  slider.addEventListener('input', () => {
    touched = true;
    show();
  });
  return {
    el: h(
      'div',
      { class: 'risk num' },
      h('p', null, 'У тебя 10 акций, купленных по 100 $'),
      h('div', { class: 'risk__shares', 'aria-hidden': 'true' }, ...Array.from({ length: 10 }, () => h('i', null))),
      h('label', null, h('span', null, 'Цена сейчас ', price), slider),
      result,
    ),
    tick(t) {
      if (touched) return;
      slider.value = String(Math.round(100 - 6 * Math.sin(Math.min(t, 9) * 0.9)));
      show();
    },
  };
}

/** Насколько далёкую цену готов терпеть каждый следующий покупатель или продавец. */
const PATIENCE = [2, 4, 1, 3, 2, 5, 1, 2, 3, 1, 4, 2] as const;

export function tryFigure(): Figure {
  let half = 2;
  let deals = 0;
  let earned = 0;
  let next = 1;
  let n = 0;
  const bid = h('b', null, ' ');
  const ask = h('b', null, ' ');
  const log = h('p', { class: 'try__log' }, 'Сейчас придёт первый клиент');
  const total = h('b', { class: 'risk__sum', 'data-testid': 'tutorial-earned' }, '0 $');
  const count = h('span', null, 'Сделок 0');
  const show = (): void => {
    txt(bid, `${100 - half} $`);
    txt(ask, `${100 + half} $`);
  };
  const step = (d: number): void => {
    half = Math.max(1, Math.min(5, half + d));
    show();
  };
  show();
  return {
    el: h(
      'div',
      { class: 'try num' },
      h('div', { class: 'try__quote' }, h('p', null, h('span', null, 'Покупка (bid)'), bid), h('p', null, h('span', null, 'Продажа (ask)'), ask)),
      h(
        'div',
        { class: 'try__keys' },
        h('button', { type: 'button', class: 'key key--plain', 'data-testid': 'tutorial-narrow', onclick: () => step(-1) }, h('span', { class: 'key__label' }, 'Сузить')),
        h('button', { type: 'button', class: 'key key--plain', 'data-testid': 'tutorial-wide', onclick: () => step(1) }, h('span', { class: 'key__label' }, 'Расширить')),
      ),
      log,
      h('p', { class: 'try__sum' }, count, total),
    ),
    tick(t) {
      if (t < next) return;
      next = t + 1.1;
      const patience = PATIENCE[n % PATIENCE.length] ?? 2;
      const buys = n % 2 === 0;
      n++;
      if (patience >= half) {
        deals++;
        earned += half;
        txt(log, `${buys ? 'Клиент купил' : 'Клиент продал'} по ${buys ? 100 + half : 100 - half} $. Тебе +${half} $`);
      } else txt(log, 'Клиент ушёл: слишком дорого');
      txt(count, `${deals} ${plural(deals, 'сделка', 'сделки', 'сделок')}`);
      txt(total, `${num(earned, 0, true)} $`);
      total.dataset.tone = earned > 0 ? 'up' : 'flat';
    },
  };
}
