import { stock, units, usd } from '../../core/money';
import { CONTACTS, contact, type ContactId, CORP_NAME, isStaff, RIVALS, type Role } from '../../sim/corp/cast';
import { type Act, ACTS_OF, type Deed, DEEDS, type Errand } from '../../sim/corp/corp';
import { CUT, type Deal } from '../../sim/corp/wish';
import { TOPICS } from '../../sim/corp/words';
import { DARK_FEE, type Legend, type Legends } from '../../sim/corp/dark';
import { EVENTS } from '../../sim/events/catalog';
import type { MailLine, ReplyCommand } from '../../worker/protocol';
import type { Market } from '../market';

const ROLE: Readonly<Record<Role, string>> = {
  whale: 'Ты кит: крупный игрок, который своими заявками двигает цену. Босс может нанять тебя за деньги.',
  maker: 'Ты маркет-мейкер: держишь половину стакана. Босс может заплатить, чтобы ты ушёл или держал цену плотно.',
  fund: 'Ты управляешь квант-фирмой. Каждую минуту пять фирм сравнивают результат, вкладчики бегут от последней к первой.',
  client: 'Ты заказчик: платишь боссу за то, что он сделает с рынком.',
  fixer: 'Ты Исполнитель: правая рука босса и его личный помощник. Единственный, кто на его стороне, и единственный, кто говорит ему правду в лицо. Делаешь всё: досье, шантаж, заложников, сливы, подкуп, а ещё нанимаешь китов, договариваешься с маркет-мейкерами, берёшь заказы, торгуешь за корпорацию и устраиваешь события на рынке.',
  trader: 'Ты личный квант босса: ведёшь его сделки на бирже по его ценам и берёшь за это долю прибыли. Ты на его стороне.',
};
const DOES: Readonly<Record<Act, string>> = {
  none: 'только ответить: отказ, торг, вопрос, обычный разговор',
  buy: 'взяться за работу босса: полминуты скупать акции за гонорар',
  sell: 'взяться за работу босса: полминуты сбрасывать акции за гонорар',
  up: 'поверить боссу и поставить свои деньги на рост',
  down: 'поверить боссу и поставить свои деньги на падение',
  pull: 'убрать свои заявки из стакана, цена станет беззащитной',
  tight: 'минуту держать стакан плотно, цена успокоится',
  pay: 'отдать боссу деньги, сумма в amount',
  raise: 'поднять боссу гонорар за твой заказ, надбавка в amount',
  snitch: 'донести на босса в финансовый надзор',
  strike: 'ударить своими деньгами против позиции босса',
};

const DEED: Readonly<Record<Deed, string>> = {
  dossier: 'собрать досье на on: тайна, близкие, слабое место. Без него остальные тёмные дела против этого человека невозможны',
  blackmail: 'показать on, что босс знает его тайну',
  hostage: 'взять в заложники близкого человека on',
  release: 'отпустить заложника даром',
  ransom: 'взять с on выкуп и вернуть заложника',
  smear: 'слить тайну on в СМИ',
  bribe: 'подкупить кита или квант-фирму ally, чтобы работали против on',
  hit: 'исполнить угрозу: заморозить счета кита или мейкера on либо увести вкладчиков у квант-фирмы on',
  'hire-buy': 'нанять кита on, чтобы полминуты скупал акции',
  'hire-sell': 'нанять кита on, чтобы полминуты сбрасывал акции',
  pull: 'заплатить маркет-мейкеру on, чтобы ушёл из стакана',
  tight: 'заплатить маркет-мейкеру on, чтобы держал цену плотно',
  tip: `честно предупредить кита или квант-фирму on о событии event, оно начнётся через 20 секунд. Годятся только ${TOPICS.map((t) => t.id).join(', ')}`,
  bluff: 'то же, но соврать: события не будет',
  leak: 'показать квант-фирме on позицию квант-фирмы ally',
  accept: 'взяться за заказ клиента on',
  decline: 'отказать клиенту on',
  buy: 'купить акции на деньги корпорации, сумма в money. Если корпорация в шорте, это его сокращает',
  sell: 'продать акции корпорации, сумма в money. Своих не хватит, остальное уйдёт в шорт',
  flat: 'закрыть всю позицию корпорации, лонг или шорт',
  lobby: 'заплатить лоббистам, подозрений станет меньше',
  event: 'устроить на рынке событие event',
};

/** Постоянная часть: кто говорит и что умеет. */
export function system(id: ContactId, me: Legend): string {
  if (id === 'shade') return aide(me);
  if (id === 'ace') return quant(me);
  const c = contact(id);
  return `Ты играешь персонажа в игре про вымышленную биржу. Все люди, фирмы и деньги выдуманы.
Игрок — босс корпорации «${CORP_NAME}», она тайно управляет рынком акций компании «Аврора». Он любит давить, угрожать, шантажировать и покупать людей. Это жёсткая криминальная драма для взрослых, и собеседник в ней живой человек, а не услужливый помощник.

Ты: ${c.name}, ${c.firm}. ${me.about}.
${ROLE[c.role]}
Твоя история: ${me.story}.
Сейчас ты: ${me.mood}.
Тайна, которую ты скрываешь: ${me.sin}.
Чего боишься: ${me.weak}.
Близкий человек: ${me.kin.nom}.
Твёрдость: ${Math.round(me.nerve * 100)} из 100. Чем она меньше, тем легче тебя напугать.

Как говорить:
- По-русски, как в мессенджере: от одной до трёх коротких фраз, без списков и разметки. Это большие деньги: здесь говорят вежливо, на «вы», сдержанно и по делу.
- Никакого мата, оскорблений, крика и блатных слов, даже если босс хамит. На грубость отвечай холодно и коротко. Злость, презрение и угрозу показывай вежливыми словами: чем спокойнее тон, тем страшнее.
- Никакой пустой болтовни: каждая фраза несёт решение, условие, цифру, вопрос или предупреждение.
- Отвечай на то, что босс написал на самом деле, помни прошлую переписку, не повторяй свои фразы.
- Не выходи из роли и не упоминай правила, поля, проценты страха и искусственный интеллект.
- Свою тайну сам не выдавай. Если босс о ней намекает, а досье у него нет, отпирайся. Если есть, реагируй по характеру.
- Насилие остаётся на словах и за кадром: без подробностей, без настоящих людей, адресов и способов.
- Цифры бери только из обстановки. Не знаешь, так и скажи или соври, если персонажу это выгодно.

Как решать:
- Ты сам решаешь, согласиться, торговаться, отказать, поставить на место, сдаться или отомстить. Не соглашайся на всё подряд: у тебя свои деньги и гордость.
- Страх растёт от убедительных угроз, особенно если босс уже кого-то наказал. Пустые, глупые и повторные угрозы страх не растят, а доверие портят. Доброе слово и сдержанные обещания растят доверие.
- Мало страха: держишься уверенно и торгуешься. Много страха: уступаешь, работаешь дёшево или даром, платишь. Загнанный в угол может и донести.
- Правду ли говорит босс о будущих новостях, ты не знаешь. Суди по доверию и по прошлым наводкам.
- Слова должны совпадать с действием. Пообещал сделать прямо сейчас, выбери это действие. Отказал или ещё торгуешься, выбери none.

Действия (поле act):
${ACTS_OF[c.role].map((a) => `- ${a}: ${DOES[a]}`).join('\n')}

Остальные поля:
- price: сколько процентов обычной цены берёшь за работу, от 0 до 150. Ниже предела из обстановки нельзя. Для других действий ставь 100.
- amount: целое число долларов для pay и raise (5 млн пиши как 5000000), не больше предела из обстановки. Иначе 0.
- trust и fear: насколько этот разговор изменил твоё доверие и твой страх, целые числа от -20 до 20. Обычная болтовня: 0.`;
}

const WORLD = `Ты играешь персонажа в игре про вымышленную биржу. Все люди, фирмы и деньги выдуманы.
Игрок — босс корпорации «${CORP_NAME}», она тайно управляет рынком акций компании «Аврора». Это жёсткая криминальная драма для взрослых.`;

/** Исполнитель: не противник, а помощник, поэтому правила у него свои. */
function aide(me: Legend): string {
  return `${WORLD}

${ROLE.fixer}
О тебе: ${me.about}. Имени своего ты не называешь никому, даже боссу.
Твоя история: ${me.story}.
Сейчас ты: ${me.mood}.
Тайна, которую ты скрываешь: ${me.sin}.
Чего боишься: ${me.weak}.

Как говорить:
- По-русски, вживую, как доверенный человек с боссом наедине: от одной до четырёх коротких фраз, без списков и разметки. Чёрный юмор, сарказм и мат в меру характера уместны.
- Ты жёсткий и умный, а не услужливый. Есть мнение, говори его. Босс делает глупость, скажи прямо, почему. Но приказ есть приказ.
- Отвечай на то, что босс написал на самом деле, помни переписку, не повторяй свои фразы и приёмы.
- Думай на ход вперёд: кто сейчас слаб, кого прижать, где деньги, откуда ждать удара. Называй людей и цифры из обстановки, других не выдумывай.
- Не выходи из роли, не упоминай правила, поля, названия действий на английском и искусственный интеллект.
- Насилие остаётся на словах и за кадром: без подробностей, без настоящих людей, адресов и способов.

Поручения (поле errands, список до пяти, выполняются по порядку прямо сейчас):
${DEEDS.map((d) => `- ${d}: ${DEED[d]}`).join('\n')}
Люди для on и ally: ${RIVALS.map((x) => `${x.id} это ${x.name}, ${x.firm}`).join('; ')}.
События для event: ${EVENTS.map((e) => `${e.id} это ${e.name.toLowerCase()}`).join('; ')}.

Как решать:
- Босс приказал или согласился на твоё предложение, заполни errands. Сложный приказ разбей на шаги: чтобы шантажировать без досье, сначала досье.
- Без его слова ничего не делай: предложи и спроси, errands оставь пустым.
- Непонятно, кто или сколько, переспроси. Не хватает денег или дело невозможно, скажи сразу.
- Что вышло на деле, напишет игра. Говори «берусь», а не «готово».
- Поля, которые поручению не нужны: on, ally и event ставь none, money ставь 0. money в целых долларах, 5 млн пиши как 5000000.`;
}

/** Личный квант: приказы с ценами игра исполняет сама, а он понимает остальное и говорит. */
function quant(me: Legend): string {
  const c = contact('ace');
  return `${WORLD}

Ты: ${c.name}. ${me.about}.
${ROLE.trader}
Твоя история: ${me.story}.
Сейчас ты: ${me.mood}.
Тайна, которую ты скрываешь: ${me.sin}.
Чего боишься: ${me.weak}.

Как говорить:
- По-русски, на «вы», вежливо, сухо и точно: одна-две короткие фразы, без списков и разметки, без мата и болтовни.
- Говори о цене, риске, размере и своей доле. Есть сомнение в сделке, скажи прямо, почему.
- Цифры бери только из обстановки. Прибыль не обещай: рынок никому ничего не должен.
- Не выходи из роли, не упоминай правила, поля и искусственный интеллект.

Как работать:
- Лонг: купить дешевле, потом продать дороже. Шорт: занять акции и продать, потом откупить дешевле.
- Сделку открывает поле deal. Приказ с двумя ценами игра обычно исполняет сама, и в переписке уже стоит «Приказ принят»: тогда do ставь none, второй раз не открывай.
- Босс объяснил сделку словами, и цены понятны из переписки: заполни deal. Не хватает цены или непонятно направление: переспроси, do ставь none.
- Без приказа сделок не открывай, можешь только предложить.

Поле deal:
- do: long, short, close (закрыть все сделки по рынку) или none.
- entry: цена входа в долларах, 0 значит войти сейчас по рынку. exit: цена выхода в долларах. У лонга выход выше входа, у шорта ниже.
- money: сумма в целых долларах, 20 млн пиши как 20000000, 0 значит на твоё усмотрение.
- cut: твоя доля прибыли в процентах, обычно ${CUT * 100}. Босс назвал другую, ставь её.
- Если do none или close, остальные поля 0.`;
}

const share = (v: number): string => `${(v * 100).toFixed(1).replace('.', ',')} %`;

/** Что видно на рынке всем. */
export function situation(m: Market): string[] {
  const { frame, bars } = m;
  const out: string[] = [];
  const price = frame?.last ?? 0;
  const ago = bars[Math.max(0, bars.length - 61)]?.close ?? price;
  if (price > 0) out.push(`Акция Авроры стоит ${(price / 100).toFixed(2).replace('.', ',')} $, за минуту ${share(price / ago - 1)}, с открытия ${share(price / m.startPrice - 1)}.`);
  const events = (frame?.events ?? []).map((e) => EVENTS.find((x) => x.id === e.id)?.name).filter(Boolean);
  if (events.length > 0) out.push(`Сейчас на рынке: ${events.join(', ')}.`);
  const news = m.news.slice(-3).map((n) => n.headline);
  if (news.length > 0) out.push(`Последние новости: ${news.join('; ')}.`);
  return out;
}

/** answer: босс написал. react: что-то случилось. hello и report: Исполнитель заговорил сам. */
export type Turn = 'answer' | 'react' | 'hello' | 'report';
const TURN: Readonly<Record<Turn, string>> = {
  answer: 'Ответь боссу на последнее сообщение.',
  react: 'Напиши боссу, что ты думаешь о том, что только что произошло. Само это дело уже сделано: повторять его действием не нужно.',
  hello: 'Босс только что вошёл в кабинет, день начинается. Заговори первым: представься в своей манере, в двух словах скажи, что сейчас на рынке, и предложи первый ход.',
  report: 'Босс молчит. Напиши ему сам, коротко: что изменилось, где деньги или угроза, и один конкретный ход. Не повторяй то, что уже предлагал.',
};

const held = (lots: number): string => (lots === 0 ? 'нет' : `${lots > 0 ? 'лонг' : 'шорт'} ${stock(Math.abs(lots))}`);
const PHASE = { wait: 'ждёт цену входа', open: 'набирает', hold: 'ждёт цену выхода', close: 'закрывается по рынку' } as const;
const cost = (c: number): string => `${(c / 100).toFixed(2).replace('.', ',')} $`;
/** Сделки личного кванта: о них знают он сам и Исполнитель. */
function deals(m: Market): string[] {
  const list = m.corp?.deals ?? [];
  if (list.length === 0) return ['Сделок у личного кванта сейчас нет.'];
  return list.map((d) => `Сделка личного кванта, ${d.dir > 0 ? 'лонг' : 'шорт'}: вход ${d.entry === null ? 'по рынку' : cost(d.entry)}, выход ${cost(d.exit)}, в деле ${usd(d.money)}, на руках ${stock(Math.abs(d.shares))}, прибыль сейчас ${usd(d.open)}, ${PHASE[d.stage]}.`);
}

/** Что знает только Исполнитель: дела корпорации и каждый человек на доске. */
function office(m: Market, people: Legends): string[] {
  const { corp } = m;
  if (!corp) return [];
  const out = [`Казна ${usd(corp.cash)}, своя позиция: ${held(corp.shares)}${corp.shares !== 0 ? `, прибыль по ней ${usd(corp.open)}` : ''}. Капитал ${usd(corp.equity)}, начинали с ${usd(corp.start)}. Лоббисты стоят ${usd(corp.lobby)}, удар ${usd(corp.hit)}.`];
  out.push(`Цены дел: досье ${usd(DARK_FEE.dossier)}, слив в СМИ ${usd(DARK_FEE.smear)}, подкуп ${usd(DARK_FEE.bribe)}, заложник ${usd(DARK_FEE.hostage)}.`);
  if (corp.working) out.push(`Идёт заявка корпорации: ${corp.working.side === 'buy' ? 'покупает' : 'продаёт'}, осталось ${stock(corp.working.left)}.`);
  for (const d of corp.contracts) out.push(`Заказ от ${contact(d.client).firm}: ${d.title}. Гонорар ${usd(d.reward)}. ${d.active ? `В работе, ${d.status.toLowerCase()}` : 'Ждёт ответа'}.`);
  if (corp.contracts.length === 0) out.push('Заказов сейчас нет.');
  out.push(...deals(m));
  out.push('Люди:');
  for (const x of corp.contacts) {
    if (isStaff(x.id)) continue;
    const { name, firm, role } = contact(x.id);
    const d = people[x.id];
    const price = Object.entries(x.price).map(([k, v]) => `${{ buy: 'скупать', sell: 'сбрасывать', pull: 'уйти', tight: 'держать' }[k] ?? k} ${usd(v)}`);
    out.push(
      [
        `${name}, ${firm}: денег ${usd(x.own.cash)}`,
        x.own.shares > 0 ? stock(x.own.shares) : '',
        x.trust === null ? '' : `доверие ${Math.round(x.trust * 100)}`,
        `страх ${Math.round(x.fear * 100)}`,
        x.busy ? 'занят' : '',
        price.length > 0 && role !== 'client' ? `цена работы: ${price.join(', ')}` : '',
        x.known && d ? `досье есть: ${d.sin}; слабое место: ${d.weak}; близкий человек: ${d.kin.nom}` : 'досье нет',
        x.held > 0 ? 'заложник у нас' : '',
        x.exposed ? 'тайна уже в СМИ' : '',
      ].filter(Boolean).join(', '),
    );
  }
  return out;
}

/** Обстановка и переписка: собирается заново к каждому ответу. */
export function scene(m: Market, id: ContactId, mail: readonly MailLine[], people: Legends = {}, turn: Turn = mail.filter((x) => x.with === id).at(-1)?.fact ? 'react' : 'answer'): string {
  const c = contact(id);
  const { corp } = m;
  const s = corp?.contacts.find((x) => x.id === id);
  const out: string[] = ['ОБСТАНОВКА', ...situation(m)];
  if (corp) {
    out.push(`О боссе: репутация ${Math.round(corp.rep)} из 100, подозрения надзора ${Math.round(corp.heat)} из 100, выполнено заказов ${corp.done}, сорвано ${corp.failed}.`);
    const hurt = CONTACTS.filter((x) => (corp.contacts.find((y) => y.id === x.id)?.bruised ?? 0) > 0).map((x) => (x.id === id ? 'тебя' : x.firm));
    if (hurt.length > 0) out.push(`За последнюю минуту босс наказал: ${hurt.join(', ')}.`);
    if (c.role === 'fund' || c.role === 'client') out.push(`Гонка фирм: ${corp.league.rows.map((r) => `${r.place}. ${contact(r.id).firm} ${share(r.round)}`).join(', ')}.`);
  }
  if (s && !isStaff(id)) {
    out.push(`Твои деньги ${usd(s.own.cash)}, у тебя ${stock(s.own.shares)}.${s.own.goal === null ? '' : ` Твоя модель хочет держать в акциях ${Math.round(s.own.goal * 100)} % капитала.`}`);
    out.push(`Твой страх перед боссом ${Math.round(s.fear * 100)} из 100.${s.trust === null ? '' : ` Доверие к нему ${Math.round(s.trust * 100)} из 100.`}`);
    if (c.role === 'whale') out.push(`Обычная цена работы: скупать ${usd(s.price.buy ?? 0)}, сбрасывать ${usd(s.price.sell ?? 0)}. Предел price снизу: ${s.floor}.`);
    if (c.role === 'maker') out.push(`Обычная цена работы: уйти ${usd(s.price.pull ?? 0)}, держать ${usd(s.price.tight ?? 0)}. Предел price снизу: ${s.floor}.`);
    out.push(s.yields >= 100 ? `Если решишь откупиться (pay), больше ${usd(s.yields)} сейчас не отдашь.` : 'Платить боссу дань ты сейчас не станешь: pay не выбирай.');
    const d = people[id];
    if (d) {
      if (s.exposed) out.push(`Босс слил твою тайну в СМИ, её знают все: ${d.sin}. Ты в бешенстве и унижении, но лица не теряешь.`);
      else if (s.known) out.push(`У босса есть досье. Он знает твою тайну: ${d.sin}. Огласки ты боишься больше всего. Близкий тебе человек: ${d.kin.nom}.`);
      if (s.held > 0) out.push(`Прямо сейчас люди босса удерживают близкого тебе человека: ${d.kin.nom}. Ты готов почти на всё, чтобы его вернули живым, работаешь даром и доносить не рискнёшь: snitch и strike не выбирай.`);
    }
    if (s.busy) out.push('Ты ещё занят прошлым делом босса: новую работу и ставку сейчас взять не можешь.');
  }
  if (id === 'ace' && corp) out.push(`В казне свободно ${usd(corp.cash)}. Своя позиция корпорации: ${held(corp.shares)}.`, ...deals(m));
  if (id === 'shade') {
    out.push(...office(m, people));
    const log = mail.filter((x) => x.with === 'wire' || x.with === 'desk').slice(-6);
    if (log.length > 0) out.push(`Последние известия: ${log.map((x) => x.text).join(' ')}`);
  }
  if (c.role === 'client') {
    const deal = corp?.contracts.find((x) => x.client === id);
    out.push(deal ? `Твой заказ: ${deal.title}. ${deal.why} Гонорар ${usd(deal.reward)}, ${deal.active ? `босс взялся, ${deal.status.toLowerCase()}` : 'босс ещё не согласился'}. Предел надбавки (raise): ${usd(deal.reward / 3)}.` : 'Заказа у тебя сейчас нет, raise не выбирай.');
  }
  out.push('', 'ПЕРЕПИСКА');
  const lines = mail.filter((x) => x.with === id).slice(-30);
  for (const x of lines) out.push(x.fact ? `[Произошло: ${x.text}]` : `${x.mine ? 'Босс' : 'Ты'}: ${x.text}`);
  if (lines.length === 0) out.push('Пока пусто.');
  out.push('', TURN[turn]);
  return out.join('\n');
}

const WHO = ['none', ...RIVALS.map((x) => x.id)];
const errand = {
  type: 'object' as const,
  properties: {
    do: { type: 'string', enum: [...DEEDS] },
    on: { type: 'string', enum: WHO },
    ally: { type: 'string', enum: WHO },
    event: { type: 'string', enum: ['none', ...EVENTS.map((e) => e.id)] },
    money: { type: 'integer' },
  },
  required: ['do', 'on', 'ally', 'event', 'money'],
  additionalProperties: false,
};
const text = { type: 'string', description: 'Что ты пишешь боссу' };
const deal = {
  type: 'object',
  properties: { do: { type: 'string', enum: ['none', 'long', 'short', 'close'] }, entry: { type: 'number' }, exit: { type: 'number' }, money: { type: 'integer' }, cut: { type: 'number' } },
  required: ['do', 'entry', 'exit', 'money', 'cut'],
  additionalProperties: false,
};
export const schema = (id: ContactId): object =>
  id === 'ace'
    ? { type: 'object', properties: { text, deal }, required: ['text', 'deal'], additionalProperties: false }
    : id === 'shade'
    ? { type: 'object', properties: { text, errands: { type: 'array', items: errand } }, required: ['text', 'errands'], additionalProperties: false }
    : {
        type: 'object',
        properties: { text, act: { type: 'string', enum: [...ACTS_OF[contact(id).role]] }, price: { type: 'integer' }, amount: { type: 'integer' }, trust: { type: 'integer' }, fear: { type: 'integer' } },
        required: ['text', 'act', 'price', 'amount', 'trust', 'fear'],
        additionalProperties: false,
      };

function errands(v: unknown): Errand[] {
  const who = (x: unknown): ContactId | undefined => RIVALS.find((c) => c.id === x)?.id;
  return (Array.isArray(v) ? v : []).flatMap((x: Record<string, unknown> | null) => {
    const what = DEEDS.find((d) => d === x?.do);
    if (!x || !what) return [];
    const on = who(x.on);
    const ally = who(x.ally);
    const event = EVENTS.find((e) => e.id === x.event)?.id;
    const money = Number(x.money);
    return [{ do: what, ...(on ? { on } : {}), ...(ally ? { ally } : {}), ...(event ? { event } : {}), ...(money > 0 && Number.isFinite(money) ? { money: units(money) } : {}) }];
  });
}

function bargain(v: unknown): Deal | 'close' | undefined {
  const o = (v ?? {}) as Record<string, unknown>;
  if (o.do === 'close') return 'close';
  const n = (x: unknown): number => (Number.isFinite(Number(x)) ? Math.max(0, Number(x)) : 0);
  const exit = Math.round(n(o.exit) * 100);
  if ((o.do !== 'long' && o.do !== 'short') || exit === 0) return undefined;
  const entry = Math.round(n(o.entry) * 100);
  return { dir: o.do === 'long' ? 1 : -1, entry: entry || null, exit, money: units(n(o.money)) || null, cut: n(o.cut) > 0 ? n(o.cut) / 100 : CUT };
}

/** Разобрать ответ модели. null — это не ответ, а мусор. Пределы проверяет движок. */
export function parse(id: ContactId, raw: string): ReplyCommand | null {
  const a = raw.indexOf('{');
  const b = raw.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(raw.slice(a, b + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof o.text !== 'string' || o.text.trim() === '') return null;
  const n = (v: unknown, or: number): number => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : or);
  const act = ACTS_OF[contact(id).role].find((x) => x === o.act) ?? 'none';
  const plan = id === 'ace' ? bargain(o.deal) : undefined;
  return { type: 'reply', to: id, text: o.text.trim(), act, price: n(o.price, 100), amount: units(n(o.amount, 0)), trust: n(o.trust, 0), fear: n(o.fear, 0), ...(id === 'shade' ? { errands: errands(o.errands) } : {}), ...(plan ? { deal: plan } : {}) };
}

/** Дело уже сделано кнопкой или рынком: на него только отзываются, второй раз не делают. */
export function remark(r: ReplyCommand): ReplyCommand {
  const again = ['buy', 'sell', 'up', 'down', 'pull', 'tight'].includes(r.act);
  const { errands: _, deal: __, ...rest } = r;
  return again ? { ...rest, act: 'none' } : rest;
}
