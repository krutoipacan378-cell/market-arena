import { LOT, units } from '../../../core/money';
import type { CorpCommand, CorpState } from '../../../worker/protocol';
import { CORP_NAME } from '../../../sim/corp/cast';
import { attr, bar, h, key, txt } from '../../dom';
import { cash, num, short, tone } from '../../format';
import type { Market } from '../../market';

/** Сколько тратить на свою сделку, доллары. */
const SIZES = [25e6, 50e6, 100e6, 200e6];

/** Стол босса: казна, своя позиция, репутация и надзор. Стоит полосой над ареной. */
export class CorpHud {
  readonly el: HTMLElement;
  private readonly cash = h('b', { 'data-testid': 'corp-cash' }, ' ');
  private readonly earned = h('small', null, ' ');
  private readonly rep = h('b', { 'data-testid': 'corp-rep' }, ' ');
  private readonly repNote = h('small', null, ' ');
  private readonly heat = h('i', null);
  private readonly heatText = h('b', { 'data-testid': 'corp-heat' }, ' ');
  private readonly heatBox: HTMLElement;
  private readonly lobby: HTMLButtonElement;
  private readonly hold = h('b', { 'data-testid': 'corp-shares' }, ' ');
  private readonly open = h('small', null, ' ');
  private readonly size: HTMLSelectElement;
  private readonly buy: HTMLButtonElement;
  private readonly short: HTMLButtonElement;
  private readonly side = h('span', null, 'Своя позиция');
  private readonly flat: HTMLButtonElement;

  constructor(
    private readonly market: Market,
    send: (c: CorpCommand) => void,
    /** Ползунок волатильности: всегда под рукой. */
    volatility: HTMLElement,
  ) {
    this.size = h('select', { class: 'select', 'aria-label': 'Размер своей сделки', 'data-testid': 'corp-size' }, ...SIZES.map((v) => h('option', { value: v, selected: v === 50e6 }, cash(v))));
    this.buy = key('Лонг', { id: 'corp-buy', kind: 'buy', onclick: () => send({ type: 'trade', side: 'buy', money: units(Number(this.size.value)) }) });
    this.buy.title = 'Купить акции на эту сумму. Если ты в шорте, он сократится';
    this.short = key('Шорт', { id: 'corp-short', kind: 'sell', onclick: () => send({ type: 'trade', side: 'sell', money: units(Number(this.size.value)) }) });
    this.short.title = 'Продать на эту сумму. Своих акций не хватит, остальные займёшь у брокера';
    this.flat = key('Закрыть', { id: 'corp-flat', kind: 'plain', onclick: () => send({ type: 'flat' }) });
    this.lobby = key('Лоббисты', { id: 'corp-lobby', kind: 'quiet', onclick: () => send({ type: 'lobby' }) });
    this.heatBox = h('div', { class: 'hud__cell hud__heat', title: 'На 100 приходит обыск: штраф и сорванные заказы' }, h('span', null, 'Подозрения ', this.heatText), h('span', { class: 'hud__bar', 'aria-hidden': 'true' }, this.heat));
    this.el = h(
      'section',
      { class: 'hud num', 'aria-label': `Корпорация «${CORP_NAME}»`, 'data-testid': 'corp-hud' },
      h('div', { class: 'hud__cell' }, h('span', null, `Казна «${CORP_NAME}»`), h('div', null, this.cash, this.earned)),
      h('div', { class: 'hud__cell' }, h('span', null, 'Репутация'), h('div', null, this.rep, this.repNote)),
      h('div', { class: 'hud__pair' }, this.heatBox, this.lobby),
      h('div', { class: 'hud__vol' }, volatility),
      h('div', { class: 'hud__pair hud__trade' }, h('div', { class: 'hud__cell' }, this.side, h('div', null, this.hold, this.open)), this.size, this.buy, this.short, this.flat),
    );
  }

  update(c: CorpState): void {
    const { fmt } = this.market;
    const money = (v: number, sign = false): string => fmt.money(v, { digits: 0, sign });
    txt(this.cash, money(c.cash));
    txt(this.earned, c.earned > 0 ? `гонорары ${money(c.earned, true)}` : 'гонораров пока нет');
    txt(this.rep, num(c.rep));
    txt(this.repNote, c.done + c.failed === 0 ? 'заказов ещё не было' : `сделано ${c.done}, сорвано ${c.failed}`);
    txt(this.heatText, num(c.heat));
    bar(this.heat, c.heat / 100);
    attr(this.heatBox, 'data-hot', c.heat >= 75 ? '2' : c.heat >= 45 ? '1' : null);
    this.lobby.disabled = c.heat < 5 || c.cash < c.lobby;
    this.lobby.title = `Заплатить ${money(c.lobby)}, подозрений станет на 35 меньше`;
    txt(this.hold, c.working ? `${c.working.side === 'buy' ? 'покупаем' : 'продаём'}, ещё ${short(c.working.left * LOT)}` : short(Math.abs(c.shares) * LOT));
    txt(this.side, c.shares > 0 ? 'Лонг, акций' : c.shares < 0 ? 'Шорт, акций' : 'Своя позиция');
    txt(this.open, c.shares !== 0 ? money(c.open, true) : '');
    attr(this.open, 'data-tone', tone(Math.round(c.open / 100)));
    this.buy.disabled = this.short.disabled = c.working !== null;
    // Передумать можно и посреди набора: закрытие заменит недоделанную заявку.
    this.flat.disabled = c.shares === 0;
  }
}
