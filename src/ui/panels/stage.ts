import type { PlayerFill } from '../../worker/protocol';
import { attr, h, icon, txt } from '../dom';
import type { Market } from '../market';

const NOTICE_MS = 4500;
const CUE_MS = 1800;
const PRAISE_MS = 6000;

/** Окно в 3D-сцену: карточки новостей в углу, ответы биржи и сделки игрока снизу. */
export class Stage {
  readonly el: HTMLElement;
  private readonly notice = h('p', { class: 'notice', role: 'status', hidden: true, 'data-testid': 'notice' });
  private readonly cueText = h('span', null, ' ');
  private readonly cueWho = h('span', { class: 'cue__who' }, ' ');
  private readonly cue = h('p', { class: 'cue num', hidden: true, 'data-testid': 'fill-cue' }, this.cueText, this.cueWho);
  /** Достижение: своя строка, чтобы ответ биржи её не стёр. */
  private readonly award = h('p', { class: 'notice notice--award', role: 'status', hidden: true, 'data-testid': 'award' });
  private readonly foot = h('div', { class: 'stage__foot' }, this.cue, this.award, this.notice);
  private readonly legend = h(
    'div',
    { class: 'legend', hidden: true, 'data-testid': 'scene-legend', onclick: () => this.toggleLegend() },
    h('h2', null, 'Как читать сцену'),
    h('p', null, 'Каждая точка это бот. Чем больше точка, тем больше у него денег и акций.'),
    h('p', null, 'Ближе к оси больше акций, у края одни деньги.'),
    h('p', null, 'Выше в плюсе, ниже в минусе.'),
    h('p', null, 'Сектор это стратегия. Дуга это сделка от продавца к покупателю.'),
    h('p', null, 'Нажми на точку, чтобы увидеть счёт бота.'),
  );
  private readonly help = h(
    'button',
    { type: 'button', class: 'stage__help', 'aria-label': 'Как читать сцену', 'aria-expanded': 'false', 'data-testid': 'btn-legend', onclick: () => this.toggleLegend() },
    '?',
  );
  private overlay: HTMLElement | null = null;
  private strip: HTMLElement | null = null;
  private said = '';
  private noticeTimer = 0;
  private cueTimer = 0;
  private awardTimer = 0;

  /** inside — то, что другие части игры показывают в окне сцены: карточки новостей, лаборатория. */
  constructor(
    private readonly market: Market,
    ...inside: HTMLElement[]
  ) {
    this.el = h('div', { class: 'stage', 'data-testid': 'stage' }, ...inside, this.foot, this.help, this.legend);
  }

  private toggleLegend(): void {
    this.legend.hidden = !this.legend.hidden;
    attr(this.help, 'aria-expanded', String(!this.legend.hidden));
  }

  /** Карточка режима поверх сцены, например «Начать раунд». */
  setOverlay(el: HTMLElement | null): void {
    this.legend.hidden = true;
    attr(this.help, 'aria-expanded', 'false');
    this.overlay?.remove();
    this.overlay = el;
    if (el) this.el.append(el);
  }

  /** Карточка режима сейчас ждёт ответа. */
  get asking(): boolean {
    return this.overlay !== null && !this.overlay.hidden;
  }

  /** Строка режима под ответами биржи, например действующие события. */
  setStrip(el: HTMLElement | null): void {
    this.strip?.remove();
    this.strip = el;
    if (el) this.foot.append(el);
  }

  reset(): void {
    this.said = '';
    this.notice.hidden = true;
    this.cue.hidden = true;
    this.award.hidden = true;
  }

  praise(names: readonly string[]): void {
    if (names.length === 0) return;
    this.award.replaceChildren(h('b', null, names.length === 1 ? 'Достижение' : 'Достижения'), ` ${names.join(', ')}`);
    this.award.hidden = false;
    clearTimeout(this.awardTimer);
    this.awardTimer = window.setTimeout(() => (this.award.hidden = true), PRAISE_MS);
  }

  /** Новость уже показана карточкой и строкой: из ответа биржи убираем её заголовок, оставляем только добавку. */
  dropHeadline(headline: string): void {
    if (!this.said.startsWith(headline)) return;
    const rest = this.said.slice(headline.length).replace(/^[.\s]+/, '');
    if (rest) this.say(rest);
    else this.notice.hidden = true;
  }

  say(text: string, tone: 'info' | 'bad' | 'good' = 'info'): void {
    this.said = text;
    this.notice.dataset.tone = tone;
    this.notice.replaceChildren(tone === 'bad' ? icon('close') : '', text);
    this.notice.hidden = false;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => (this.notice.hidden = true), NOTICE_MS);
  }

  /** Исполнились заявки игрока: одна строка, без вороха всплывашек. */
  showFills(fills: readonly PlayerFill[]): void {
    const last = fills.at(-1);
    if (!last) return;
    const same = fills.filter((f) => f.side === last.side);
    const qty = same.reduce((s, f) => s + f.qty, 0);
    const buy = last.side === 'buy';
    const { fmt } = this.market;
    txt(this.cueText, `${buy ? '▲ Купил' : '▼ Продал'} ${fmt.qty(qty)} по ${fmt.price(last.price)}`);
    txt(this.cueWho, this.market.real ? '' : `, ${buy ? 'продавец' : 'покупатель'} ${last.counterparty}`);
    this.cue.hidden = false;
    this.cue.classList.remove('cue--pop');
    void this.cue.offsetWidth;
    this.cue.classList.add('cue--pop');
    clearTimeout(this.cueTimer);
    this.cueTimer = window.setTimeout(() => (this.cue.hidden = true), CUE_MS);
  }
}
