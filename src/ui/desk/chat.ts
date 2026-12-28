import { type ChatId, lots, px, WHALES, type WhaleId, whaleSpec } from '../../sim/desk/cast';
import type { ChatMsg, DeskCommand, FrameMsg } from '../../worker/protocol';
import { attr, bar, h, key, txt } from '../dom';
import { clock, parseNum } from '../format';
import { big } from './units';

const CHATS: readonly ChatId[] = ['floor', ...WHALES.map((w) => w.id), 'risk'];
const TITLE: Readonly<Record<'floor' | 'risk', { name: string; about: string; sign: string }>> = {
  floor: { name: 'Площадка', about: 'Общий канал: здесь киты обсуждают рынок между собой.', sign: 'Все' },
  risk: { name: 'Риск-менеджер', about: 'Следит за лимитами и комплаенсом.', sign: 'Риск' },
};
const isWhale = (id: ChatId): id is WhaleId => id !== 'floor' && id !== 'risk';
const nameOf = (id: ChatId): string => (isWhale(id) ? whaleSpec(id).name : TITLE[id].name);

/** Быстрые фразы. fill — вставить в поле и дать дописать. */
const PHRASES: readonly { readonly name: string; readonly text: string; readonly fill?: boolean }[] = [
  { name: 'Какие планы?', text: 'Какие планы?' },
  { name: 'Подожди', text: 'Подожди немного' },
  { name: 'Куплю блок…', text: 'Куплю 300 тыс. по ', fill: true },
  { name: 'Продам блок…', text: 'Продам 300 тыс. по ', fill: true },
  { name: 'Цена вырастет', text: 'Покупай, цена вырастет' },
  { name: 'Цена упадёт', text: 'Продавай, цена упадёт' },
];

/** Переписка с китами: слева кто пишет, справа разговор, внизу запрос цены и поле ввода. */
export class Chat {
  readonly el: HTMLElement;
  private readonly rail = new Map<ChatId, { btn: HTMLButtonElement; count: HTMLElement }>();
  private readonly log = new Map<ChatId, ChatMsg[]>(CHATS.map((c) => [c, []]));
  private readonly unread = new Map<ChatId, number>();
  private open: ChatId = 'floor';
  private readonly name = h('h2', null, ' ');
  private readonly about = h('p', { class: 'chat__about' }, ' ');
  private readonly bond = h('dl', { class: 'chat__bond num' });
  private readonly trust = h('b', null, ' ');
  private readonly word = h('b', null, ' ');
  private readonly edge = h('b', null, ' ');
  private readonly list = h('ol', { class: 'chat__list', 'data-testid': 'chat-list', tabindex: 0, 'aria-label': 'Сообщения', 'aria-live': 'polite' });
  private readonly call = h('button', { type: 'button', class: 'chat__call', 'data-testid': 'chat-call', hidden: true }, ' ');
  private readonly rfq: HTMLElement;
  private readonly rfqText = h('p', null, ' ');
  private readonly rfqTime = h('i', { 'aria-hidden': 'true' });
  private readonly rfqLeft = h('span', { class: 'num' }, ' ');
  private readonly bid: HTMLInputElement;
  private readonly ask: HTMLInputElement;
  private readonly answer: HTMLElement;
  private readonly answerText = h('p', null, ' ');
  private readonly yes: HTMLButtonElement;
  private readonly no: HTMLButtonElement;
  private readonly input: HTMLInputElement;
  private readonly phrases: HTMLElement;
  /** Запрос, для которого уже подставлены цены. */
  private priced = 0;
  private frame: FrameMsg | null = null;
  private t0 = 0;

  constructor(
    private readonly send: (c: DeskCommand) => void,
    private readonly onCall: () => void,
  ) {
    const nav = h('nav', { class: 'chat__rail', 'aria-label': 'Собеседники' });
    for (const id of CHATS) {
      const count = h('span', { class: 'chat__count num', hidden: true }, '');
      const sign = isWhale(id) ? whaleSpec(id).name.split(' ').map((w) => w[0]).join('') : TITLE[id].sign;
      const btn = h(
        'button',
        { type: 'button', 'data-testid': `chat-${id}`, title: nameOf(id), 'aria-label': nameOf(id), onclick: () => this.show(id), ...(isWhale(id) ? { style: `--who:${whaleSpec(id).color}` } : {}) },
        h('i', { 'aria-hidden': 'true' }, sign),
        h('span', { class: 'chat__short' }, isWhale(id) ? whaleSpec(id).short : id === 'floor' ? 'Общий' : 'Лимиты'),
        count,
      );
      this.rail.set(id, { btn, count });
      nav.append(btn);
    }
    const fact = (k: string, v: HTMLElement): HTMLElement => h('div', null, h('dt', null, k), h('dd', null, v));
    this.bond.append(fact('Доверие', this.trust), fact('Держит слово', this.word), fact('Блоки тебе', this.edge));

    const price = (id: string, label: string): HTMLInputElement => h('input', { class: 'input num', type: 'text', inputmode: 'decimal', 'aria-label': label, 'data-testid': id, autocomplete: 'off' });
    this.bid = price('rfq-bid', 'Твоя цена покупки');
    this.ask = price('rfq-ask', 'Твоя цена продажи');
    this.rfq = h(
      'form',
      { class: 'rfq', hidden: true, 'data-testid': 'rfq' },
      h('div', { class: 'rfq__time' }, this.rfqTime),
      h('div', { class: 'rfq__head' }, this.rfqText, this.rfqLeft),
      h('div', { class: 'rfq__pair' }, h('label', null, 'Купишь по', this.bid), h('label', null, 'Продашь по', this.ask)),
      h(
        'div',
        { class: 'rfq__keys' },
        h('button', { type: 'submit', class: 'key key--primary', 'data-testid': 'rfq-send' }, 'Дать цену'),
        key('Это весь объём?', { id: 'rfq-whole', onclick: () => this.say('Это весь объём?') }),
        key('Пас', { id: 'rfq-pass', kind: 'quiet', onclick: () => this.say('Пас') }),
      ),
    );
    this.rfq.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = this.frame?.desk?.rfq;
      if (!r) return;
      const b = Math.round(parseNum(this.bid.value) * 100);
      const a = Math.round(parseNum(this.ask.value) * 100);
      attr(this.bid, 'aria-invalid', b > 0 && b < a ? null : 'true');
      attr(this.ask, 'aria-invalid', a > 0 && !(b >= a) ? null : 'true');
      if (b > 0 && a > b) this.send({ k: 'quote', to: r.whale, bid: b, ask: a });
    });

    this.yes = key('Согласен', { id: 'answer-yes', kind: 'primary', onclick: () => this.say('Договорились') });
    this.no = key('Нет', { id: 'answer-no', kind: 'quiet', onclick: () => this.say('Нет') });
    this.answer = h('div', { class: 'rfq', hidden: true, 'data-testid': 'answer' }, this.answerText, h('div', { class: 'rfq__keys' }, this.yes, this.no));

    this.input = h('input', { class: 'input', type: 'text', maxlength: 200, placeholder: 'Сообщение', 'aria-label': 'Сообщение', 'data-testid': 'chat-input', autocomplete: 'off' });
    this.phrases = h(
      'div',
      { class: 'chat__phrases', role: 'group', 'aria-label': 'Быстрые фразы' },
      ...PHRASES.map((p, i) =>
        h(
          'button',
          {
            type: 'button',
            class: 'chipbtn',
            title: p.fill ? 'Вставить в сообщение и дописать цену' : `Написать: ${p.text}`,
            'data-testid': `phrase-${i}`,
            onclick: () => {
              if (!p.fill) {
                this.say(p.text);
                return;
              }
              this.input.value = p.text;
              this.input.focus();
            },
          },
          p.name,
        ),
      ),
    );
    const form = h('form', { class: 'chat__form' }, this.input, h('button', { type: 'submit', class: 'key key--plain', 'data-testid': 'chat-send' }, 'Отправить'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.input.value.trim() === '') return;
      this.say(this.input.value);
      this.input.value = '';
    });
    this.call.addEventListener('click', () => {
      const id = this.calling();
      if (id) this.show(id);
    });
    this.el = h(
      'section',
      { class: 'chat', 'aria-label': 'Чат с китами', 'data-testid': 'chat' },
      nav,
      h('div', { class: 'chat__room' }, this.call, h('header', { class: 'chat__head' }, this.name, this.about, this.bond), this.list, this.rfq, this.answer, this.phrases, form),
    );
    this.show('floor');
  }

  reset(t0: number): void {
    this.t0 = t0;
    for (const c of CHATS) this.log.set(c, []);
    this.unread.clear();
    this.priced = 0;
    this.show('floor');
  }

  /** Кто сейчас ждёт ответа. */
  private calling(): WhaleId | null {
    const d = this.frame?.desk;
    return d?.rfq?.whale ?? d?.pending?.whale ?? null;
  }

  private say(text: string): void {
    this.send({ k: 'chat', to: this.open, text });
  }

  show(id: ChatId): void {
    this.open = id;
    this.unread.set(id, 0);
    for (const [k, r] of this.rail) attr(r.btn, 'aria-current', k === id ? 'true' : null);
    txt(this.name, nameOf(id));
    txt(this.about, isWhale(id) ? `${whaleSpec(id).firm}. ${whaleSpec(id).about}` : TITLE[id].about);
    this.bond.hidden = !isWhale(id);
    this.list.replaceChildren(...(this.log.get(id) ?? []).slice(-120).map((m) => this.row(m)));
    this.list.scrollTop = this.list.scrollHeight;
    if (this.frame) this.update(this.frame);
  }

  private row(m: ChatMsg): HTMLElement {
    const who = m.from !== 'me' && m.from !== 'system' && m.from !== 'risk' ? whaleSpec(m.from) : null;
    return h(
      'li',
      { class: 'msg', 'data-from': who ? 'whale' : m.from, 'data-tone': m.tone, ...(who ? { style: `--who:${who.color}` } : {}) },
      m.chat === 'floor' && who ? h('b', null, who.short) : null,
      h('p', null, m.text),
      h('time', { class: 'num' }, clock(m.t - this.t0)),
    );
  }

  /** Новые сообщения из кадра. */
  push(list: readonly ChatMsg[]): void {
    for (const m of list) {
      this.log.get(m.chat)?.push(m);
      if (m.chat === this.open) {
        const near = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 90;
        this.list.append(this.row(m));
        while (this.list.children.length > 160) this.list.firstElementChild?.remove();
        if (near || m.from === 'me') this.list.scrollTop = this.list.scrollHeight;
      } else if (m.from !== 'me') this.unread.set(m.chat, (this.unread.get(m.chat) ?? 0) + 1);
    }
  }

  update(f: FrameMsg): void {
    this.frame = f;
    const d = f.desk;
    if (!d) return;
    const calling = this.calling();
    const { rfq, pending } = d;
    // Новый запрос открывается сам, если игрок сейчас ничего не пишет.
    if (rfq && this.priced !== rfq.until) {
      this.priced = rfq.until;
      this.bid.value = px(rfq.bid);
      this.ask.value = px(rfq.ask);
      this.bid.removeAttribute('aria-invalid');
      this.ask.removeAttribute('aria-invalid');
      this.onCall();
      if (this.input.value === '' && this.open !== rfq.whale) {
        this.show(rfq.whale);
        return;
      }
    }
    for (const [id, r] of this.rail) {
      const n = this.unread.get(id) ?? 0;
      txt(r.count, n > 9 ? '9+' : String(n));
      if (r.count.hidden !== (n === 0)) r.count.hidden = n === 0;
      attr(r.btn, 'data-calling', id === calling ? '1' : null);
    }
    const away = calling !== null && calling !== this.open;
    this.call.hidden = !away;
    if (away && calling) txt(this.call, rfq ? `${whaleSpec(calling).short} ждёт цену на ${lots(rfq.qty)} акций` : `${whaleSpec(calling).short} ждёт ответа`);

    this.rfq.hidden = rfq?.whale !== this.open;
    if (rfq && !this.rfq.hidden) {
      const left = Math.max(0, rfq.until - f.now);
      txt(this.rfqText, `Цена на ${lots(rfq.qty)} акций. Купить хочет ${whaleSpec(rfq.whale).short} или продать, неизвестно.`);
      txt(this.rfqLeft, `${Math.ceil(left / 1000)} с`);
      bar(this.rfqTime, left / 30_000);
    }
    this.answer.hidden = pending?.whale !== this.open;
    if (pending && !this.answer.hidden) {
      const counter = pending.kind === 'counter';
      txt(this.answerText, counter ? `${pending.side === 'buy' ? 'Ты покупаешь' : 'Ты продаёшь'} ${lots(pending.qty)} акций по ${px(pending.price)}` : 'Пообещать не продавать больше 100 тыс. акций за 40 секунд?');
      txt(this.yes.firstElementChild as Element, counter ? 'По рукам' : 'Обещаю');
    }
    const busy = !isWhale(this.open) || !this.rfq.hidden || !this.answer.hidden;
    if (this.phrases.hidden !== busy) this.phrases.hidden = busy;
    if (isWhale(this.open)) {
      const w = d.whales.find((x) => x.id === this.open);
      if (w) {
        txt(this.trust, `${w.trust} из 100`);
        const n = w.kept + w.broken;
        txt(this.word, n > 0 ? `${w.kept} из ${n}` : 'не знаем');
        txt(this.edge, w.deals > 0 ? big(w.edge, true) : 'не было');
      }
    }
  }

  /** Сколько сообщений ждёт: для вкладки на телефоне. */
  get waiting(): number {
    let n = 0;
    for (const v of this.unread.values()) n += v;
    return n;
  }
}
