import type { EventId } from '../../sim/events/catalog';
import type { Backtest, CorpCommand, FrameMsg, GodEvent, MailLine } from '../../worker/protocol';
import { attr, bar, h, key, txt } from '../dom';
import { clock, num } from '../format';
import { Range } from '../range';
import { Newsroom } from '../ai/newsroom';
import { ActiveBar } from './god/active';
import { CorpHud } from './god/hud';
import { Messenger } from './god/messenger';
import { OrdersPanel } from './god/orders';
import { ClimatePanel } from './god/climate';
import { type Dose, EventsPad } from './god/events-pad';
import { MixPanel } from './god/mix';
import { QuantPanel } from './god/quants';
import { openScenarios } from './god/scenario-sheet';
import { ScenarioProgress } from './god/timeline';
import type { Host, ModeView } from './mode';

export const randomSeed = (): string => String(Math.floor(1000 + Math.random() * 899_999));
const LOG = 30;
const TABS = [
  ['mail', 'Связь'],
  ['orders', 'Заказы'],
  ['quants', 'Фирмы'],
  ['log', 'Журнал'],
  ['market', 'Рынок'],
  ['mix', 'Боты'],
] as const;
type Tab = (typeof TABS)[number][0];

/** Режим «Бог»: ты начальник корпорации, которая за деньги двигает рынок. Переписка, заказы, события, сценарии, состав ботов. Всё действует через ботов и правила биржи. */
export class GodMode implements ModeView {
  readonly dockName = 'События';
  readonly detailName = 'Корпорация';
  readonly dock: HTMLElement;
  readonly detail: HTMLElement;
  /** Полоска действующих событий: приложение кладёт её в окно сцены. */
  readonly strip = new ActiveBar();
  readonly board: HTMLElement;
  private readonly hud: CorpHud;
  private readonly mail: Messenger;
  private readonly newsroom: Newsroom;
  private readonly orders: OrdersPanel;
  private readonly pad: EventsPad;
  private readonly run: ScenarioProgress;
  private readonly twin: HTMLButtonElement;
  private readonly climate: ClimatePanel;
  private readonly mix: MixPanel;
  private readonly quants: QuantPanel;
  private readonly live = new ActiveBar(12, true);
  private readonly fee: Range;
  private readonly feeHint = h('p', { class: 'card__hint' }, ' ');
  private readonly collected = h('b', { 'data-testid': 'fees-collected' }, ' ');
  private readonly stress = h('i', null);
  private readonly stressText = h('b', null, ' ');
  private readonly alarmed = h('span', null, ' ');
  private readonly seed: HTMLInputElement;
  private readonly log = h('ul', { class: 'log', 'aria-label': 'Что происходит', 'data-testid': 'event-log' });
  private readonly quiet = h('p', { class: 'card__hint' }, 'Пока тихо. Запусти любое событие.');
  private feeTimer = 0;

  constructor(private readonly host: Host) {
    this.pad = new EventsPad((id, d) => this.fire(id, d));
    this.run = new ScenarioProgress(() => this.host.restart(this.seedNow));
    this.twin = key('Что если', { id: 'btn-twin', kind: 'quiet', onclick: () => this.toggleTwin() });
    this.twin.title = 'Тот же рынок с начала, а рядом его копия без событий';
    const tune = h('button', { type: 'button', class: 'key key--quiet god__more', 'aria-expanded': 'false', 'data-testid': 'god-more' }, 'Сила и время');
    tune.addEventListener('click', () => {
      const on = this.dock.toggleAttribute('data-tune');
      attr(tune, 'aria-expanded', String(on));
      txt(tune, on ? 'Все события' : 'Сила и время');
    });
    this.dock = h(
      'div',
      { class: 'dock god', 'data-testid': 'god-dock' },
      this.run.el,
      this.pad.el,
      this.pad.tune,
      h('div', { class: 'god__tools' }, tune, key('Сценарии', { id: 'btn-scenarios', kind: 'quiet', onclick: () => this.scenarios() }), this.twin),
    );

    this.fee = new Range({
      id: 'fee-slider',
      label: 'Комиссия за срочную сделку',
      min: 0,
      max: 10_000,
      step: 100,
      value: 500,
      format: (v) => `${num(v / 10_000, 2)} %`,
      onInput: (v) => {
        this.explainFee(v);
        clearTimeout(this.feeTimer);
        this.feeTimer = window.setTimeout(() => this.host.send({ type: 'fee', takerPpm: v }), 80);
      },
    });
    this.fee.el.querySelector('b')?.setAttribute('data-testid', 'fee-value');
    this.climate = new ClimatePanel((m) => this.host.send(m));
    this.mix = new MixPanel(host.market, (m) => this.host.send(m));
    this.quants = new QuantPanel(host.market, (m) => this.host.send(m), (id) => this.host.openBot(id));
    const corp = (cmd: CorpCommand): void => this.host.send({ type: 'corp', cmd });
    this.hud = new CorpHud(host.market, corp, this.climate.volatility);
    this.board = this.hud.el;
    const mailCount = h('span', { class: 'chat__count num', hidden: true, 'data-testid': 'mail-unread' }, '');
    this.mail = new Messenger(host.market, corp, (n) => {
      mailCount.hidden = n === 0;
      txt(mailCount, String(n));
    }, (text) => this.host.say(`Исполнитель: ${text.length > 150 ? `${text.slice(0, 149).trimEnd()}…` : text}`));
    this.newsroom = new Newsroom(host.market, (m) => this.host.send(m));
    this.orders = new OrdersPanel(host.market, corp, (client) => {
      show('mail');
      this.mail.show(client);
    });
    this.seed = h('input', { type: 'text', class: 'input', maxlength: 24, autocomplete: 'off', 'aria-label': 'Номер рынка (seed)', 'data-testid': 'seed-input' });
    const form = h(
      'form',
      { class: 'seed' },
      this.seed,
      h('button', { type: 'submit', class: 'key key--plain', 'data-testid': 'seed-run' }, h('span', { class: 'key__label' }, 'Запустить')),
      key('Новый рынок', { id: 'seed-new', onclick: () => this.host.restart(randomSeed()) }),
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const s = this.seed.value.trim();
      this.seed.blur();
      if (s) this.host.restart(s);
      else this.host.say('Впиши номер рынка: любое число или слово.', 'bad');
    });

    const pages: Readonly<Record<Tab, HTMLElement>> = {
      mail: this.mail.el,
      orders: this.orders.el,
      log: h(
        'div',
        null,
        h('div', { class: 'mood' }, h('p', null, 'Напряжение ', this.stressText), h('span', { class: 'mood__bar', 'aria-hidden': 'true' }, this.stress), this.alarmed),
        this.live.el,
        h('h3', null, 'Что происходит'),
        this.log,
        this.quiet,
      ),
      market: h(
        'div',
        null,
        h('h3', null, 'Настроение'),
        this.climate.el,
        h('h3', null, 'Комиссия'),
        this.fee.el,
        this.feeHint,
        h('p', { class: 'acct__cash' }, 'Биржа собрала ', this.collected),
        h('h3', null, 'Номер рынка (seed)'),
        h('p', { class: 'card__hint' }, 'С одним номером рынок повторится сделка в сделку.'),
        form,
      ),
      quants: this.quants.el,
      mix: h('div', null, this.mix.el),
    };
    const tabs = h('div', { class: 'seg god__tabs', role: 'group', 'aria-label': 'Подробности' });
    const show = (t: Tab): void => {
      for (const b of tabs.children) attr(b, 'aria-pressed', String(b.getAttribute('data-tab') === t));
      for (const [k] of TABS) pages[k].hidden = k !== t;
      this.detail.dataset.show = t;
      this.detail.scrollTop = 0;
      const { frame } = this.host.market;
      if (frame) this.quants.update(frame);
      if (t === 'mail') this.mail.seen();
    };
    for (const [t, label] of TABS) {
      tabs.append(h('button', { type: 'button', 'data-tab': t, 'data-testid': `god-tab-${t}`, onclick: () => show(t) }, h('span', null, label), t === 'mail' ? mailCount : null));
    }
    this.detail = h('div', { class: 'detail num' }, tabs, ...TABS.map(([t]) => pages[t]));
    show('mail');
  }

  private get seedNow(): string {
    return this.host.market.init?.seed ?? randomSeed();
  }

  private fire(id: EventId, d: Dose): void {
    const event: GodEvent = { type: id, power: d.power, seconds: d.seconds };
    this.host.send({ type: 'event', event });
  }

  private toggleTwin(): void {
    const i = this.host.market.init;
    const on = !i?.twin;
    this.host.restart(this.seedNow, { twin: on, scenario: i?.scenario });
    this.host.say(on ? 'Рынок начался заново. Запусти событие и сравни графики.' : 'Сравнение выключено, рынок начался заново.');
  }

  private scenarios(): void {
    openScenarios(this.host.market.init?.scenario, (scenario, twin) => this.host.restart(this.seedNow, { twin, scenario }));
  }

  begin(): void {
    const i = this.host.market.init;
    if (!i) return;
    this.seed.value = i.seed;
    const ppm = this.host.market.frame?.takerPpm ?? i.takerPpm;
    this.fee.set(ppm);
    this.explainFee(ppm);
    this.mix.begin();
    this.run.begin(i.scenario?.name ?? null, i.scenario?.steps ?? []);
    attr(this.twin, 'aria-pressed', String(i.twin === true));
    this.log.replaceChildren();
    this.quiet.hidden = false;
    this.newsroom.begin();
    this.mail.begin();
    this.note(this.host.market.mail);
    this.corp();
  }

  private corp(): void {
    const { corp } = this.host.market;
    if (!corp) return;
    this.hud.update(corp);
    this.orders.update(corp);
  }

  /** Личные записи босса и известия о фирмах: в журнал. */
  private note(mail: readonly MailLine[]): void {
    for (const m of mail) if (m.with === 'wire' || m.with === 'desk') this.onNotice(m.text);
  }

  onFrame(f: FrameMsg): void {
    this.mail.frame(f);
    // Сначала люди: лимит запросов у ключа общий.
    if (this.mail.settled) this.newsroom.frame(f);
    if (f.mail) this.note(f.mail);
    if (f.corp) this.corp();
  }

  private explainFee(ppm: number): void {
    const p = ppm / 10_000;
    txt(
      this.feeHint,
      ppm === 0
        ? 'Торговля бесплатная.'
        : `Кто спешит, платит ${num(p, 2)} %. Чья заявка ждала в стакане, платит ${num(p / 5, ppm % 500 === 0 ? 2 : 3)} %.${ppm > 3000 ? ' При такой цене боты спешат реже.' : ''}`,
    );
  }

  /** Новость приходит и ответом на кнопку, и отдельно: в журнале она одна. */
  onNews(headline: string): void {
    const top = this.log.firstElementChild?.lastChild?.textContent ?? '';
    if (!top.includes(headline)) this.onNotice(headline);
  }

  onNotice(text: string): void {
    this.quiet.hidden = true;
    this.log.prepend(h('li', null, h('span', null, clock(this.host.market.elapsed)), text));
    while (this.log.childElementCount > LOG) this.log.lastElementChild?.remove();
  }

  onBacktest(r: Backtest): void {
    this.quants.result(r);
  }

  update(f: FrameMsg): void {
    txt(this.collected, this.host.market.fmt.money(f.feesCollected));
    bar(this.stress, f.stress);
    const s = f.stress;
    txt(this.stressText, s > 0.66 ? 'обвал' : s > 0.33 ? 'тревога' : s > 0.08 ? 'нервно' : 'спокойно');
    const n = f.alarmed.length;
    txt(this.alarmed, n > 0 ? `Под влиянием событий: ${n}` : 'Все боты торгуют как обычно');
    this.strip.update(f.events, f.now);
    this.live.update(f.events, f.now);
    this.pad.mark(new Set(f.events.map((e) => e.id)));
    this.climate.update(f);
    this.quants.update(f);
    this.run.update(this.host.market.elapsed);
  }

  dispose(): void {
    clearTimeout(this.feeTimer);
    this.mail.dispose();
    this.newsroom.dispose();
    this.climate.dispose();
    this.mix.dispose();
    this.quants.dispose();
  }
}
