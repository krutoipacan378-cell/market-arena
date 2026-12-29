import { isFund } from '../../../bots/quant-watch';
import { CONTACTS, type Contact, contact, type ContactId, isStaff, RIVALS, type Role } from '../../../sim/corp/cast';
import { DARK_FEE, type DarkOp, type Target } from '../../../sim/corp/dark';
import { type Topic, TOPICS } from '../../../sim/corp/words';
import type { CorpCommand, CorpState, FrameMsg, MailLine } from '../../../worker/protocol';
import { AiError, ask } from '../../ai/client';
import { ai } from '../../ai/config';
import { Cast } from '../../ai/legends';
import { remark, scene, type Turn } from '../../ai/prompt';
import { openAi } from '../../ai/sheet';
import { attr, bar, h, icon, key, txt } from '../../dom';
import { clock } from '../../format';
import type { Market } from '../../market';
import { canSpeak, hush, speak } from '../../voice';
import { DealList } from './deals';
import { OrderList } from './orders';

const ROLES: readonly (readonly [Role, string])[] = [
  ['whale', 'Киты'],
  ['maker', 'Мейкеры'],
  ['fund', 'Кванты'],
  ['client', 'Заказчики'],
];
const mood = (trust: number): string => (trust < 0.2 ? 'не верит' : trust < 0.45 ? 'сомневается' : trust < 0.75 ? 'слушает' : 'доверяет');
const dread = (fear: number): string => (fear < 0.12 ? '' : fear < 0.35 ? 'нервничает' : fear < 0.65 ? 'боится' : 'в ужасе');
const sign = (c: Contact): string => (c.role === 'client' ? c.firm : c.name).split(' ').map((w) => w[0]).join('').slice(0, 2);
const avatar = (c: Contact): HTMLElement => h('i', { class: 'mail__face', 'aria-hidden': 'true' }, sign(c));

const VOICE = 'market-arena:aide-voice';
/** Исполнитель пишет сам, если босс столько молчит, но не больше двух раз подряд. */
const REPORT_MS = 180_000;

interface Line {
  readonly el: HTMLButtonElement;
  readonly last: HTMLElement;
  readonly trust: HTMLElement;
  readonly count: HTMLElement;
}

/** Переписка босса: киты, маркет-мейкеры, квант-фирмы и заказчики. */
export class Messenger {
  readonly el: HTMLElement;
  private readonly tabs = new Map<Role, { btn: HTMLButtonElement; count: HTMLElement }>();
  private readonly lines = new Map<ContactId, Line>();
  private readonly people = h('div', { class: 'mail__people' });
  private readonly room = h('div', { class: 'mail__room', hidden: true });
  private readonly unread = new Map<ContactId, number>();
  private readonly list = h('ol', { class: 'chat__list', tabindex: 0, 'aria-label': 'Сообщения', 'aria-live': 'polite', 'data-testid': 'mail-list' });
  private readonly head = h('div', { class: 'mail__with' });
  private readonly state = h('span', { class: 'mail__state' }, ' ');
  private readonly status = h('p', { class: 'mail__status', role: 'status', hidden: true, 'data-testid': 'mail-status' }, ' ');
  private readonly mind = h('span', null, ' ');
  private readonly join = h('button', { type: 'button', class: 'mail__join', 'data-testid': 'mail-join', hidden: true, onclick: openAi }, 'Подключить');
  private readonly retry = h('button', { type: 'button', class: 'mail__join', 'data-testid': 'mail-retry', hidden: true, onclick: () => {
    if (this.open) void this.think(this.open);
  } }, 'Повторить');
  private readonly mindKey = key('Подключить ИИ', { id: 'mail-ai', kind: 'plain', onclick: openAi });
  /** Кто сейчас думает над ответом, и чем кончился прошлый запрос. */
  private readonly thinking = new Map<ContactId, AbortController>();
  /** Чьих слов ждём в переписке. Отказанный рынком приказ там не появится, поэтому ожидание коротко. */
  private readonly due = new Map<ContactId, number>();
  /** О ком случилось новое, пока он ещё печатал прошлый ответ. */
  private readonly again = new Set<ContactId>();
  /** Когда кто-нибудь последний раз писал сам: рынок быстрый, а каждый ответ стоит денег. */
  private spokeAt = -Infinity;
  /** Люди этого рынка: их придумывает ИИ. */
  private cast: Cast | null = null;
  private readonly errors = new Map<ContactId, string>();
  private readonly more = h('button', { type: 'button', class: 'mail__more', 'data-testid': 'mail-more', onclick: () => {
    this.wide = this.acts.hidden === true;
    this.unfold(this.wide);
  } }, h('span', null, 'Приказы'), icon('up'));
  private readonly acts = h('div', { class: 'mail__acts' });
  private readonly input: HTMLInputElement;
  private readonly orders: OrderList;
  private readonly deals: DealList;
  private role: Role = 'whale';
  private open: ContactId | null = null;
  /** Голос Исполнителя: читает его слова вслух. */
  private aloud = false;
  private readonly voice = h('button', { type: 'button', class: 'mail__voice', 'aria-pressed': 'false', 'data-testid': 'mail-voice', onclick: () => this.sayAloud(!this.aloud) }, 'Голос');
  private aideAt = 0;
  /** Сколько раз подряд Исполнитель заговорил сам, а босс не ответил. */
  private unheard = 0;
  private readonly unwatch: () => void;
  /** Развёрнуты ли приказы у обычных собеседников: выбор игрока. */
  private wide = true;
  /** Против кого работает Исполнитель. */
  private prey: Target = 'lange';
  private refresh: ((s: CorpState['contacts'][number]) => void) | null = null;

  constructor(
    private readonly market: Market,
    private readonly send: (c: CorpCommand) => void,
    /** Сколько всего непрочитанных: для метки на вкладке. */
    private readonly onUnread: (n: number) => void,
    /** Исполнитель написал, а босс смотрит в другое место. */
    private readonly onCall: (text: string) => void,
  ) {
    this.orders = new OrderList(market, send, null);
    this.deals = new DealList(market, send);
    const seg = h('div', { class: 'seg mail__roles', role: 'group', 'aria-label': 'Кому написать' });
    for (const [role, label] of ROLES) {
      const count = h('span', { class: 'chat__count num', hidden: true }, '');
      const btn = h('button', { type: 'button', 'data-testid': `mail-${role}`, onclick: () => this.pickRole(role) }, h('span', null, label), count);
      this.tabs.set(role, { btn, count });
      seg.append(btn);
    }
    // Свои люди всегда первые: они помощники, а не собеседники по другую сторону.
    for (const c of [contact('shade'), contact('ace'), ...RIVALS]) {
      const last = h('span', { class: 'mail__last' }, c.about);
      const trust = h('i', null);
      const count = h('span', { class: 'chat__count num', hidden: true }, '');
      const el = h(
        'button',
        { type: 'button', class: 'mail__line', 'data-role': c.role, style: `--who:${c.color}`, 'data-testid': `mail-to-${c.id}`, onclick: () => this.show(c.id) },
        avatar(c),
        h('span', { class: 'mail__name' }, h('b', null, c.role === 'client' ? c.firm : c.name), h('small', null, c.role === 'client' ? c.name : c.firm)),
        count,
        last,
        c.role === 'client' || isStaff(c.id) ? null : h('span', { class: 'hud__bar mail__trust', 'aria-hidden': 'true', title: 'Доверие' }, trust),
      );
      this.lines.set(c.id, { el, last, trust, count });
      this.people.append(el);
    }
    this.input = h('input', { class: 'input', type: 'text', maxlength: 400, placeholder: 'Написать самому', 'aria-label': 'Сообщение', 'data-testid': 'mail-input', autocomplete: 'off' });
    const form = h('form', { class: 'chat__form' }, this.input, h('button', { type: 'submit', class: 'key key--plain', 'data-testid': 'mail-send' }, 'Отправить'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.input.value.trim();
      if (!text || !this.open) return;
      if (this.waits(this.open)) return;
      // Отвечать некому: слова остаются в поле, пока игрок подключает ИИ. Личный квант понимает приказы и без него.
      const alone = !ai.config;
      if (alone && this.open !== 'ace') return openAi();
      this.due.set(this.open, performance.now());
      this.send({ type: 'say', to: this.open, text, ...(alone ? { alone } : {}) });
      this.input.value = '';
    });
    this.room.append(
      h('header', { class: 'mail__head' }, h('button', { type: 'button', class: 'mail__back', 'aria-label': 'Все собеседники', 'data-testid': 'mail-back', onclick: () => this.back() }, icon('back')), this.head, this.state, this.voice),
      this.list,
      h('div', { class: 'mail__foot' }, this.status, this.retry, this.join),
      this.orders.el,
      this.deals.el,
      this.more,
      this.acts,
      form,
    );
    this.el = h('section', { class: 'mail', 'aria-label': 'Связь', 'data-testid': 'mail' }, h('div', { class: 'mail__top' }, seg, h('div', { class: 'mail__mind' }, this.mind, this.mindKey)), this.people, this.room);
    this.pickRole('whale');
    try {
      this.aloud = localStorage.getItem(VOICE) === '1';
    } catch {
      // Хранилище закрыто: голос просто выключен.
    }
    attr(this.voice, 'aria-pressed', String(this.aloud));
    this.unwatch = ai.watch(() => {
      this.tune();
      // Ключ появился посреди игры: людей придумываем сейчас. На старте рынка это делает begin().
      if (ai.config && this.market.init) {
        this.invent();
        this.greet();
      }
    });
    this.tune();
  }

  /** ИИ включили или выключили. */
  private tune(): void {
    const c = ai.config;
    this.minds();
    txt(this.mindKey.firstElementChild as HTMLElement, c ? 'Настроить' : 'Подключить ИИ');
    this.mindKey.className = `key key--${c ? 'plain' : 'primary'}`;
    this.input.placeholder = 'Напиши что угодно';
    this.errors.clear();
    // С ИИ главное слова, поэтому кнопки убраны под рукой и не отнимают место у разговора.
    this.wide = !c;
    this.unfold(this.wide);
    this.wait();
  }

  /** Придумать людей для этого рынка. Уже придуманные остаются собой. */
  private invent(): void {
    this.cast ??= new Cast((people) => {
      if (Object.keys(people).length > 0) this.send({ type: 'legends', people });
      this.minds();
      for (const [id, x] of Object.entries(people)) {
        const l = this.lines.get(id as ContactId);
        if (l && !this.market.mail.some((m) => m.with === id && (!m.fact || m.cue))) txt(l.last, x.mood.replace(/^./, (a) => a.toUpperCase()));
      }
      if (this.open) this.meet(this.open);
      this.update();
    });
    this.cast.start();
    this.minds();
  }
  private minds(): void {
    const c = ai.config;
    const n = this.cast?.ready ?? 0;
    const wait = this.cast !== null && n < CONTACTS.length;
    txt(this.mind, !c ? 'Без ИИ люди молчат' : wait ? `Люди приходят: ${n} из ${CONTACTS.length}${this.cast?.fault ? '. Есть заминка' : ''}` : `Отвечает ${c.model.split('/').at(-1)}`);
    this.mind.title = wait ? (this.cast?.fault ?? '') : '';
  }

  private readonly intro = h('li', { class: 'msg', 'data-from': 'system' }, h('p', null, ' '));
  private meet(id: ContactId): void {
    txt(this.intro.firstElementChild as HTMLElement, this.cast?.people[id]?.about ?? contact(id).about);
  }

  private unfold(on: boolean): void {
    this.acts.hidden = !on;
    attr(this.more, 'aria-expanded', String(on));
    this.list.scrollTop = this.list.scrollHeight;
  }

  private waits(id: ContactId): boolean {
    return this.thinking.has(id) || performance.now() - (this.due.get(id) ?? -Infinity) < 1500;
  }

  private wait(): void {
    const id = this.open;
    const busy = id !== null && this.waits(id);
    const bad = id === null ? undefined : this.errors.get(id);
    // Кто отвечает, должно быть видно прямо в разговоре, а не только в списке людей.
    const mute = !ai.config;
    const stick = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 40;
    this.status.hidden = !busy && !bad && !mute;
    this.join.hidden = busy || (!bad && !mute);
    this.retry.hidden = busy || !bad || mute;
    txt(this.join, mute ? 'Подключить' : 'Настроить');
    if (bad && !busy) this.status.dataset.tone = 'bad';
    else delete this.status.dataset.tone;
    if (id) txt(this.status, busy ? (this.cast?.people[id] || !this.thinking.has(id) ? `${contact(id).name} печатает` : 'ИИ придумывает этого человека') : mute ? (id === 'ace' ? 'Без ИИ понимает только цены' : 'Чтобы он ответил, подключи ИИ') : (bad ?? ' '));
    // Строка выросла и потеснила переписку: последняя реплика остаётся на виду.
    if (stick) this.list.scrollTop = this.list.scrollHeight;
  }

  /** Исполнитель встречает босса: разговор с ним открыт с самого начала. */
  private greet(): void {
    if (this.market.mail.some((m) => m.with === 'shade' && !m.fact)) return;
    this.unheard = 0;
    if (!this.open) this.show('shade');
    void this.think('shade', 'hello');
  }

  private sayAloud(on: boolean): void {
    this.aloud = on;
    attr(this.voice, 'aria-pressed', String(on));
    try {
      localStorage.setItem(VOICE, on ? '1' : '0');
    } catch {
      // Выбор живёт до закрытия вкладки.
    }
    if (!on) return hush(true);
    const last = this.market.mail.filter((m) => m.with === 'shade' && !m.mine && !m.fact).at(-1);
    this.tell(last?.text ?? 'Слушаю, босс.');
  }

  private tell(text: string): void {
    if (this.aloud && !speak(text, { woman: false, pitch: 0.55, rate: 1.05, personal: true })) this.voice.title = 'На этом компьютере нет русского голоса';
  }

  /** Спросить ИИ, что ответит и сделает собеседник. turn: он заговаривает сам, его ни о чём не спрашивали. */
  private async think(id: ContactId, turn?: Turn): Promise<void> {
    const c = ai.config;
    if (!c || !this.cast) return;
    if (this.thinking.has(id)) {
      this.again.add(id);
      return;
    }
    const stop = new AbortController();
    this.thinking.set(id, stop);
    this.errors.delete(id);
    this.wait();
    try {
      const me = await this.cast.meet(id);
      if (stop.signal.aborted) return;
      this.again.delete(id);
      const { mail } = this.market;
      // Пока придумывались люди, босс успел написать сам: отвечаем ему, а не заговариваем первыми.
      if (mail.filter((m) => m.with === id).at(-1)?.mine) turn = undefined;
      const event = turn !== undefined || mail.filter((m) => m.with === id).at(-1)?.fact === true;
      this.wait();
      const r = await ask(c, id, me, scene(this.market, id, mail, this.cast.people, turn), stop.signal);
      if (!stop.signal.aborted) this.send(event ? remark(r) : r);
    } catch (e) {
      if (!stop.signal.aborted) this.errors.set(id, e instanceof AiError ? e.message : 'ИИ не ответил.');
    } finally {
      if (this.thinking.get(id) === stop) this.thinking.delete(id);
      this.wait();
      if (!stop.signal.aborted && this.again.delete(id) && !this.errors.has(id)) void this.think(id);
    }
  }

  dispose(): void {
    this.unwatch();
    hush(true);
    for (const s of this.thinking.values()) s.abort();
    this.thinking.clear();
    this.cast?.close();
  }

  /** Новый рынок: старая переписка больше не действует. */
  begin(): void {
    for (const s of this.thinking.values()) s.abort();
    this.thinking.clear();
    this.due.clear();
    this.again.clear();
    this.spokeAt = -Infinity;
    // Новый рынок, новые люди: старые истории больше ни к чему.
    this.cast?.close();
    this.cast = null;
    this.errors.clear();
    this.unread.clear();
    for (const c of CONTACTS) {
      const l = this.lines.get(c.id);
      if (l) txt(l.last, c.about);
    }
    this.back();
    this.aideAt = performance.now();
    this.unheard = 0;
    hush(true);
    if (ai.config) {
      this.invent();
      this.greet();
    }
    this.push(this.market.mail);
  }

  private pickRole(role: Role): void {
    this.role = role;
    this.back();
    for (const [r, t] of this.tabs) attr(t.btn, 'aria-pressed', String(r === role));
    for (const c of CONTACTS) {
      const l = this.lines.get(c.id);
      if (l) l.el.hidden = c.role !== role && !isStaff(c.id);
    }
  }

  private back(): void {
    this.open = null;
    this.room.hidden = true;
    this.people.hidden = false;
    this.count();
  }

  /** acts: сразу развернуть кнопки приказов. */
  show(id: ContactId, acts = this.wide): void {
    const c = contact(id);
    if (c.role !== this.role && !isStaff(c.id)) this.pickRole(c.role);
    this.open = id;
    this.unread.delete(id);
    this.people.hidden = true;
    this.room.hidden = false;
    this.room.style.setProperty('--who', c.color);
    this.head.replaceChildren(avatar(c), h('span', { class: 'mail__name' }, h('b', null, c.role === 'client' ? c.firm : c.name), h('small', null, c.role === 'client' ? c.name : c.firm)));
    this.head.title = c.about;
    this.meet(id);
    this.list.replaceChildren(this.intro, ...this.market.mail.filter((m) => m.with === id).slice(-60).map((m) => this.bubble(m)));
    this.build(c);
    this.voice.hidden = id !== 'shade' || !canSpeak() || !ai.config;
    this.unfold(acts);
    this.count();
    this.wait();
    this.update();
    this.list.scrollTop = this.list.scrollHeight;
  }

  private bubble(m: MailLine): HTMLElement {
    if (m.fact) return h('li', { class: 'msg', 'data-from': 'system', 'data-tone': m.tone === 'info' ? null : m.tone }, h('p', null, m.text));
    return h('li', { class: 'msg', 'data-from': m.mine ? 'me' : 'them', 'data-tone': m.tone === 'info' ? null : m.tone }, h('p', null, m.text), h('time', { class: 'num' }, clock(m.time - (this.market.init?.t0 ?? 0))));
  }

  /** Кнопки под разговором: у каждого ремесла свои. */
  private build(c: Contact): void {
    this.refresh = null;
    const money = (v: number | undefined): string => this.market.fmt.money(v ?? 0, { digits: 0 });
    const { id } = c;
    this.more.hidden = false;
    if (id === 'shade') return this.buildShade();
    if (id === 'ace') return this.buildAce();
    const dirt = key('Исполнитель', { id: 'mail-dirt', kind: 'plain', onclick: () => {
      this.prey = id;
      this.show('shade', true);
    } });
    dirt.title = 'Досье, шантаж, заложник, слив в СМИ и подкуп';
    if (c.role === 'client') {
      this.acts.replaceChildren(dirt);
      return;
    }
    if (c.role === 'maker') {
      const to = id as 'toros';
      const pull = key('Уйти из стакана', { id: 'mail-pull', kind: 'plain', onclick: () => this.send({ type: 'pull', to }) });
      const tight = key('Держать плотно', { id: 'mail-tight', kind: 'plain', onclick: () => this.send({ type: 'tight', to }) });
      const hint = h('p', { class: 'mail__hint num' }, ' ');
      const hit = this.hitKey(id);
      this.acts.replaceChildren(h('div', { class: 'mail__pair' }, pull, tight), h('div', { class: 'mail__pair' }, hit, dirt), hint);
      this.refresh = (s) => {
        pull.disabled = tight.disabled = s.busy;
        this.bruise(hit, s);
        txt(hint, s.busy ? 'Выполняет твою просьбу' : `Уйти на 40 с стоит ${money(s.price.pull)}, держать минуту ${money(s.price.tight)}`);
      };
      return;
    }
    const to = id as 'lange';
    const topic = h('select', { class: 'select', 'aria-label': 'О чём предупредить', 'data-testid': 'mail-topic' }, ...TOPICS.map((t) => h('option', { value: t.id }, t.name)));
    const tip = (bluff: boolean): void => this.send({ type: 'tip', to, topic: topic.value as Topic, bluff });
    const truth = key('Предупредить', { id: 'mail-truth', kind: 'primary', onclick: () => tip(false) });
    truth.title = 'Через 20 секунд событие начнётся на самом деле';
    const lie = key('Соврать', { id: 'mail-bluff', kind: 'plain', onclick: () => tip(true) });
    lie.title = 'Событие не начнётся. Собеседник поверит и ошибётся';
    const hint = h('p', { class: 'mail__hint num' }, ' ');
    const rows: HTMLElement[] = [h('div', { class: 'mail__tip' }, topic, truth, lie)];
    const extra: HTMLButtonElement[] = [];
    if (c.role === 'whale') {
      const buy = key('Скупай', { id: 'mail-buy', kind: 'buy', onclick: () => this.send({ type: 'order', to, side: 'buy' }) });
      const sell = key('Сбрасывай', { id: 'mail-sell', kind: 'sell', onclick: () => this.send({ type: 'order', to, side: 'sell' }) });
      extra.push(buy, sell);
      rows.push(h('div', { class: 'mail__pair' }, buy, sell));
    } else if (isFund(id)) {
      const rival = h('select', { class: 'select', 'aria-label': 'Чью позицию показать', 'data-testid': 'mail-rival' }, ...CONTACTS.filter((x) => x.role === 'fund' && x.id !== id).map((x) => h('option', { value: x.id }, x.firm)));
      const leak = key('Слить позицию', {
        id: 'mail-leak',
        kind: 'plain',
        onclick: () => {
          if (isFund(rival.value)) this.send({ type: 'leak', to: id, about: rival.value });
        },
      });
      extra.push(leak);
      rows.push(h('div', { class: 'mail__pair' }, rival, leak));
    }
    const hit = this.hitKey(id);
    this.acts.replaceChildren(...rows, h('div', { class: 'mail__pair' }, hit, dirt), hint);
    this.refresh = (s) => {
      for (const b of [truth, lie, ...extra]) b.disabled = s.busy;
      this.bruise(hit, s);
      txt(hint, s.busy ? 'Занят: ждёт, чем кончится прошлое дело' : c.role === 'whale' ? `На полминуты: покупка ${money(s.price.buy)}, продажа ${money(s.price.sell)}` : 'Правда растит доверие, ложь его сжигает');
    };
  }

  /** Комната личного кванта: приказ пишут словами, кнопки только подставляют готовую фразу с нынешними ценами. */
  private buildAce(): void {
    const fill = (dir: 1 | -1): void => {
      const last = this.market.frame?.last ?? this.market.startPrice;
      const at = (d: number): string => (Math.round(last * (1 + d)) / 100).toFixed(2).replace('.', ',');
      this.input.value = dir > 0 ? `Купи по ${at(-0.002)} и продай по ${at(0.01)} на 20 млн, 3 процента твои` : `Шорт по ${at(0.002)}, откупи по ${at(-0.01)} на 20 млн, 3 процента твои`;
      this.input.focus();
    };
    const long = key('Фраза для лонга', { id: 'ace-long', kind: 'buy', onclick: () => fill(1) });
    const short = key('Фраза для шорта', { id: 'ace-short', kind: 'sell', onclick: () => fill(-1) });
    this.acts.replaceChildren(h('div', { class: 'mail__pair' }, long, short), h('p', { class: 'mail__hint' }, '«Закрой всё» закроет сделки по рынку'));
  }

  /** Комната Исполнителя: против кого работаем и чем. */
  private buildShade(): void {
    const group = (role: Role): HTMLElement => h('optgroup', { label: ROLES.find(([r]) => r === role)?.[1] ?? '' }, ...CONTACTS.filter((x) => x.role === role).map((x) => h('option', { value: x.id }, role === 'client' ? x.firm : x.name)));
    const whom = h('select', { class: 'select', 'aria-label': 'Против кого работать', 'data-testid': 'dark-on' }, group('whale'), group('maker'), group('fund'), group('client'));
    whom.value = this.prey;
    const ally = h('select', { class: 'select', 'aria-label': 'Кого подкупить', 'data-testid': 'dark-ally' });
    const allies = (): void => ally.replaceChildren(...CONTACTS.filter((x) => (x.role === 'whale' || x.role === 'fund') && x.id !== this.prey).map((x) => h('option', { value: x.id }, x.role === 'fund' ? x.firm : x.name)));
    const run = (op: DarkOp): void => {
      const on = this.prey;
      this.send({ type: 'dark', op, on, ...(op === 'bribe' ? { ally: ally.value as ContactId } : {}) });
    };
    const btn = (op: DarkOp, label: string, title: string, kind: 'plain' | 'primary' | 'sell' | 'buy' = 'plain'): HTMLButtonElement => {
      const el = key(label, { id: `dark-${op}`, kind, onclick: () => run(op) });
      el.title = title;
      return el;
    };
    const price = (op: keyof typeof DARK_FEE): string => this.market.fmt.money(DARK_FEE[op]);
    const dossier = btn('dossier', `Собрать досье за ${price('dossier')}`, 'Тайна, близкий человек и слабое место. Без досье остальное не работает', 'primary');
    const blackmail = btn('blackmail', 'Шантажировать', 'Показать, что знаешь тайну. Сильно пугает, раз в минуту');
    const hostage = btn('hostage', `Заложник, ${price('hostage')}`, 'Три минуты полного послушания. Надзор ищет, может сорваться', 'sell');
    const ransom = btn('ransom', 'Взять выкуп', 'До 15 % его денег, и рычага больше нет', 'buy');
    const release = btn('release', 'Отпустить', 'Вернуть человека даром: немного доверия, меньше страха');
    const smear = btn('smear', `В СМИ, ${price('smear')}`, 'Тайну покажут по телеканалу. Деньги от него уйдут, но шантажировать будет нечем');
    const bribe = btn('bribe', `Подкуп, ${price('bribe')}`, 'Кит обрушит цену его позиции, квант-фирма уведёт клиентов');
    const talk = key('Написать ему', { id: 'dark-talk', kind: 'plain', onclick: () => this.show(this.prey) });
    const hint = h('p', { class: 'mail__hint num' }, ' ');
    allies();
    whom.addEventListener('change', () => {
      this.prey = whom.value as Target;
      allies();
      this.update();
    });
    this.acts.replaceChildren(h('div', { class: 'mail__pair' }, whom, talk), dossier, h('div', { class: 'mail__pair' }, hostage, ransom, blackmail, release, smear), h('div', { class: 'mail__pair' }, ally, bribe), hint);
    this.refresh = () => {
      const s = this.market.corp?.contacts.find((x) => x.id === this.prey);
      if (!s) return;
      const d = this.cast?.people[this.prey];
      dossier.disabled = !d;
      const opened = s.known && !dossier.hidden;
      dossier.hidden = s.known;
      hostage.hidden = !s.known || s.held > 0;
      ransom.hidden = release.hidden = s.held === 0;
      blackmail.hidden = !s.known;
      blackmail.disabled = s.exposed;
      smear.hidden = ally.hidden = bribe.hidden = !s.known;
      // Кнопок стало больше, переписке досталось меньше места: конец досье должен остаться на виду.
      if (opened) this.list.scrollTop = this.list.scrollHeight;
      txt(hint, s.held > 0 ? `У нас ${d?.kin.nom ?? 'заложник'}, ещё ${clock(s.held)}` : s.known ? `${s.exposed ? 'Тайна уже в СМИ. ' : ''}Близкий человек: ${d?.kin.nom ?? ''}` : d ? 'Про него пока ничего не известно' : ai.config ? 'ИИ ещё придумывает этого человека' : 'Тайны людям придумывает ИИ: подключи его');
    };
  }

  private hitKey(to: ContactId): HTMLButtonElement {
    const el = key('Исполнить угрозу', {
      id: 'mail-hit',
      kind: 'sell',
      onclick: () => this.send({ type: 'hit', to }),
    });
    el.title = contact(to).role === 'fund' ? 'Вкладчики унесут десятую часть её денег к другой фирме' : 'Его счета замрут на 40 секунд';
    return el;
  }

  private bruise(el: HTMLButtonElement, s: CorpState['contacts'][number]): void {
    const left = Math.ceil(s.bruised / 1000);
    el.disabled = left > 0;
    txt(el.firstElementChild as HTMLElement, left > 0 ? `Снова через ${left} с` : `Удар, ${this.market.fmt.money(this.market.corp?.hit ?? 0, { digits: 0 })}`);
  }

  private count(): void {
    let all = 0;
    const by = new Map<Role, number>();
    for (const c of CONTACTS) {
      const n = this.unread.get(c.id) ?? 0;
      all += n;
      by.set(c.role, (by.get(c.role) ?? 0) + n);
      const l = this.lines.get(c.id);
      if (!l) continue;
      l.count.hidden = n === 0;
      txt(l.count, String(n));
    }
    for (const [r, t] of this.tabs) {
      const n = by.get(r) ?? 0;
      t.count.hidden = n === 0;
      txt(t.count, String(n));
    }
    this.onUnread(all);
  }

  push(mail: readonly MailLine[]): void {
    let changed = false;
    for (const m of mail) {
      const l = m.with === 'wire' || m.with === 'desk' ? undefined : this.lines.get(m.with);
      if (!l || m.with === 'wire' || m.with === 'desk') continue;
      changed = true;
      if (m.mine) this.due.delete(m.with);
      if (m.with === 'shade' && !m.fact) {
        this.aideAt = performance.now();
        if (m.mine) this.unheard = 0;
        else this.tell(m.text);
      }
      // На слова и дела босса отзываются сразу, на остальное не чаще раза в минуту.
      const own = m.cue === 'later' && performance.now() - this.spokeAt > 60_000;
      if (own) this.spokeAt = performance.now();
      if (m.mine || m.cue === 'now' || own) void this.think(m.with);
      if (m.fact && !m.cue) {
        if (m.with === this.open) this.put(m, false);
        continue;
      }
      txt(l.last, m.mine ? `Ты: ${m.text}` : m.text);
      if (m.with === this.open) {
        this.put(m, m.mine);
        // Скрытую вкладку игрок не читает.
        if (this.el.checkVisibility()) continue;
      }
      if (m.with === 'shade' && !m.mine && !m.fact) this.onCall(m.text);
      if (!m.mine) this.unread.set(m.with, (this.unread.get(m.with) ?? 0) + 1);
    }
    if (changed) this.count();
  }

  private put(m: MailLine, jump: boolean): void {
    const stick = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 40;
    this.list.append(this.bubble(m));
    if (stick || jump) this.list.scrollTop = this.list.scrollHeight;
  }

  /** Вкладку «Связь» открыли: открытый разговор прочитан. */
  seen(): void {
    if (this.open && this.unread.delete(this.open)) this.count();
  }

  frame(f: FrameMsg): void {
    if (f.mail) this.push(f.mail);
    if (ai.config && f.speed > 0 && !document.hidden && this.unheard < 2 && !this.thinking.has('shade') && !this.errors.has('shade') && performance.now() - this.aideAt > REPORT_MS) {
      this.aideAt = performance.now();
      this.unheard++;
      void this.think('shade', 'report');
    }
    if (!f.corp) return;
    this.update();
  }

  private update(): void {
    const { open } = this;
    const { corp } = this.market;
    if (!corp) return;
    for (const s of corp.contacts) {
      const l = this.lines.get(s.id);
      if (l && s.trust !== null) bar(l.trust, s.trust);
      if (s.id !== open) continue;
      txt(this.state, [s.held > 0 ? 'на крючке' : dread(s.fear), s.trust === null ? '' : mood(s.trust)].filter(Boolean).join(', '));
      this.refresh?.(s);
    }
    this.deals.update(open === 'ace' ? corp.deals : []);
    this.orders.update(open ? corp.contracts.filter((c) => c.client === open) : []);
  }
}
