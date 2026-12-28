import { ASSET } from '../../sim/news-wire';
import type { FrameMsg } from '../../worker/protocol';
import { big } from '../desk/units';
import { attr, h, icon, txt } from '../dom';
import { arrow, num, pct, plural, tone } from '../format';
import type { Market } from '../market';
import { WEATHER } from '../panels/topbar';
import { Pulse } from './pulse';

export interface MenuActions {
  desk(): void;
  player(): void;
  career(): void;
  god(): void;
  evolution(): void;
  replay(): void;
  tutorial(): void;
  settings(): void;
}

/** Строка меню. Новый режим — это новая строка в таблице entries и действие в MenuActions. */
interface Entry {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  readonly go: () => void;
}

/** Стартовый экран: слева входы в режимы, справа тот самый рынок, который уже идёт. */
export class Menu {
  readonly el: HTMLElement;
  /** Колонка с кнопками: сцена стоит рядом с ней. */
  readonly column: HTMLElement;
  /** Полоса внизу: сцена стоит над ней. */
  readonly floor: HTMLElement;
  private readonly pulse: Pulse;
  private readonly price = h('b', { class: 'live__price', 'data-testid': 'menu-price' }, ' ');
  private readonly change = h('span', { class: 'live__change' }, ' ');
  private readonly deals = h('b', null, ' ');
  private readonly rate = h('b', null, ' ');
  private readonly weather = h('b', null, ' ');
  private readonly rows = new Map<string, HTMLElement>();
  private readonly start = h('b', null, 'Начать день 1');
  private readonly past = h('p', { class: 'menu__past num', hidden: true, 'data-testid': 'menu-past' }, '');

  constructor(
    private readonly market: Market,
    act: MenuActions,
  ) {
    const entries: readonly Entry[] = [
      { id: 'player', name: 'Быстрый раунд', text: '5 минут с 40 000 $ против 300 ботов', go: act.player },
      { id: 'career', name: 'Карьера', text: '10 ступеней, 5 боссов, испытание дня', go: act.career },
      { id: 'god', name: 'Бог', text: 'Управляй рынком из тени: киты, квант-фирмы, заказы', go: act.god },
      { id: 'evolution', name: 'Эволюция', text: 'Слабые стратегии вымирают, сильные размножаются', go: act.evolution },
      { id: 'replay', name: 'Реплей', text: 'Торгуй по настоящей истории BTC и ETH', go: act.replay },
    ];
    for (const e of entries) {
      this.rows.set(
        e.id,
        h('button', { type: 'button', class: 'menu__mode', 'data-testid': `mode-${e.id}`, onclick: e.go }, h('b', null, e.name), h('span', null, e.text), icon('next')),
      );
    }
    this.showReplay(false);
    this.pulse = new Pulse(market);
    this.column = h(
      'div',
      { class: 'menu__col' },
      h('h1', null, 'Market Arena'),
      h('p', { class: 'menu__lead' }, 'Ты квант в торговой фирме. Под твоим управлением 500 млн $, пять моделей и прямая линия с китами, которые двигают рынок.'),
      h('button', { type: 'button', class: 'key key--primary menu__play', 'data-testid': 'mode-desk', onclick: act.desk }, this.start, h('span', null, '10 минут торгов')),
      this.past,
      h('nav', { class: 'menu__modes', 'aria-labelledby': 'menu-other' }, h('h2', { id: 'menu-other' }, 'Другие режимы'), ...this.rows.values()),
      h(
        'footer',
        { class: 'menu__foot' },
        h('span', { class: 'badge', 'data-testid': 'menu-badge' }, 'Симуляция'),
        h('button', { type: 'button', class: 'menu__teach', 'data-testid': 'mode-tutorial', onclick: act.tutorial }, 'Обучение за минуту'),
        h('button', { type: 'button', class: 'top__settings', 'aria-label': 'Настройки', title: 'Настройки', 'data-testid': 'menu-settings', onclick: act.settings }, icon('gear')),
      ),
    );
    const fact = (label: string, v: HTMLElement): HTMLElement => h('div', null, h('dt', null, label), h('dd', null, v));
    this.floor = h(
      'section',
      { class: 'live num', 'aria-label': 'Рынок сейчас' },
      h('div', { class: 'live__quote' }, h('span', { class: 'live__name' }, `${ASSET.ticker} ${ASSET.name}`), this.price, this.change),
      h('dl', { class: 'live__facts' }, fact('Сделок', this.deals), fact('Объём за 10 с', this.rate), fact('Погода', this.weather)),
      this.pulse.el,
    );
    this.el = h('main', { class: 'menu', 'data-testid': 'menu' }, this.column, this.floor);
  }

  showReplay(on: boolean): void {
    const el = this.rows.get('replay');
    if (el) el.hidden = !on;
  }

  /** Рекорд быстрого раунда: место описания занимает только когда он есть. */
  showRecord(text: string): void {
    this.note('player', text, '5 минут с 40 000 $ против 300 ботов');
  }

  /** Сколько ступеней карьеры пройдено. */
  showCareer(done: number, of: number): void {
    this.note('career', done > 0 ? `Пройдено ${done} из ${of}` : '', '10 ступеней, 5 боссов, испытание дня');
  }

  /** Дни на деске и сколько за них заработано, центы движка. */
  showDesk(days: number, total: number): void {
    txt(this.start, `Начать день ${days + 1}`);
    this.past.hidden = days === 0;
    txt(this.past, `За ${days} ${plural(days, 'день', 'дня', 'дней')} ${big(total, true)}`);
  }

  private note(id: string, text: string, otherwise: string): void {
    const el = this.rows.get(id)?.children[1];
    if (el) txt(el, text === '' ? otherwise : text);
  }

  reset(): void {
    this.pulse.reset();
  }

  update(f: FrameMsg): void {
    const { fmt, startPrice, bars } = this.market;
    txt(this.price, fmt.price(f.last));
    const d = startPrice > 0 ? f.last / startPrice - 1 : 0;
    const shown = Math.abs(d) < 0.00005 ? 0 : d;
    txt(this.change, `${arrow(shown)} ${pct(shown)}`);
    attr(this.change, 'data-tone', tone(shown));
    txt(this.deals, num(f.tradeTotal));
    const volume = bars.slice(-10).reduce((s, b) => s + b.volume, 0);
    txt(this.rate, `${num(volume)} ${plural(volume, 'акция', 'акции', 'акций')}`);
    txt(this.weather, WEATHER[f.weather.kind].toLowerCase());
    this.pulse.draw();
  }
}
