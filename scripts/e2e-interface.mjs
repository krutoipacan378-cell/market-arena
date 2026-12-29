// Вторая часть сквозной проверки: новости, события, сценарии, «Что если», ползунки, лаборатория, темы, раскладка, график.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LABS = ['book', 'city', 'galaxy', 'vol', 'map', 'flow'];
const MODELS = ['smile', 'cone', 'garch', 'spectrum', 'call', 'delta', 'gamma', 'vega', 'theta', 'mc', 'var', 'kelly', 'ou', 'trend', 'quotes', 'exec', 'corr'];
const THEMES = ['graphite', 'midnight', 'terminal', 'paper'];

export async function interfaceTour({ name, mobile, need, report, open }) {
  const part = async (what, run) => {
    // PART=«живой ИИ» — только одна часть.
    if (process.env.PART && process.env.PART !== what) return;
    const g = await open();
    try {
      await run(g, tools(g));
    } catch (e) {
      need(false, `${name}, ${what}: ${e.message.split('\n')[0]}`);
      await g.shot(`fail-${what}`).catch(() => undefined);
    }
    await g.close();
  };
  const say = (ok, what) => need(ok, `${name}: ${what}`);

  const tools = (g) => {
    const { page, T } = g;
    const pane = async (id) => mobile && g.click(`tab-${id}`);
    const god = async () => {
      await g.click('mode-god');
      await sleep(1200);
    };
    const box = (sel) => page.$eval(sel, (e) => e.getBoundingClientRect().toJSON());
    const press = async (key, n) => {
      for (let i = 0; i < n; i++) await page.keyboard.press(key);
    };
    const count = (id) => page.$$eval(T(id), (e) => e.length);
    const gone = (id) => page.waitForFunction((s) => !document.querySelector(s)?.checkVisibility(), { timeout: 5000 }, T(id));
    /** Картинка холста: меняется, когда на графике что-то изменилось. */
    const ink = (id) => page.$eval(T(id), (c) => c.toDataURL());
    return { page, T, pane, god, box, press, count, gone, ink };
  };

  await part('новости', async (g, { page, T, god, count, gone, box }) => {
    await god();
    await g.fire('god-good');
    if (!mobile) {
      // Сначала новость рассказывает телевизор, карточки выходят, когда он выключен.
      await page.waitForFunction((s) => /[А-Я]/.test(document.querySelector(s)?.textContent ?? '') && document.querySelector(s).textContent.length > 20, { timeout: 8000 }, T('tv-words'));
      say((await count('toast')) === 0, 'карточки новостей закрывают телевизор');
      await g.click('tv-power');
      say(!(await g.visible('tv-words')), 'телевизор не выключается');
    }
    await g.fire('god-crash');
    await page.waitForSelector(T('toast'), { visible: true, timeout: 8000 });
    await sleep(700);
    say((await count('toast')) <= 3, 'карточек новостей больше трёх');
    const covered = await page.evaluate(() => {
      const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      const boxes = (s) => [...document.querySelectorAll(s)].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect());
      const cards = boxes('.toast');
      return boxes('.book, .dock, .tabs, .top, .chart__head').some((b) => cards.some((c) => hit(c, b)));
    });
    say(!covered, 'карточка новости закрывает стакан или кнопки');
    say((await g.text('news-wire')).length > 10, 'строка новостей пуста');
    await g.shot('news');
    const n = await count('toast');
    await g.click('toast-close');
    await sleep(400);
    say(n > 1 || (await count('toast')) <= n, 'карточка не закрывается');

    await sleep(6000);
    await g.click('btn-news');
    await page.waitForSelector(T('feed-item'), { visible: true, timeout: 5000 });
    await g.shot('feed');
    const all = await count('feed-item');
    say(all >= 2, `в ленте ${all} новостей вместо двух`);
    await g.click('feed-weight-3');
    await sleep(150);
    say((await count('feed-item')) <= all, 'фильтр важности добавил новостей');
    await g.click('feed-weight-1');
    await g.click('feed-rumors');
    await sleep(150);
    const rumors = await page.$$eval(T('feed-item'), (e) => e.every((x) => /Слух|Опроверг|Подтверд/i.test(x.textContent)));
    say(rumors, '«Только слухи» показывает обычные новости');
    await g.click('feed-rumors');
    await page.type(T('feed-search'), 'йцукен');
    await sleep(200);
    say((await count('feed-item')) === 0, 'поиск не фильтрует');
    await page.$eval(T('feed-search'), (e) => {
      e.value = '';
      e.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(200);
    await page.click(T('feed-item'));
    await gone('news-feed');
    await page.waitForSelector(T('mark-card'), { visible: true, timeout: 5000 });
    say((await box(T('chart-canvas'))).width > 100, 'лента не привела к графику');
    say((await g.text('mark-title')).length > 5, 'карточка метки пуста');
    await g.shot('feed-focus');
  });

  if (!mobile)
    await part('корпорация', async (g, { page, T, god }) => {
      await god();
      // «213,4 млн $» → 213.4
      const cash = async () => Number((await g.text('corp-cash')).replace(/[^\d,]/g, '').replace(',', '.'));
      const lines = () => page.$$eval(`${T('mail-list')} li`, (e) => e.map((x) => x.textContent));
      const talked = async (n, what) => {
        await page.waitForFunction((s, k) => document.querySelectorAll(`${s} li`).length >= k, { timeout: 5000 }, T('mail-list'), n).catch(() => say(false, what));
      };
      await page.waitForFunction((s) => /\d/.test(document.querySelector(s)?.textContent), { timeout: 5000 }, T('corp-cash'));
      const start = await cash();
      say(start === 250, `в казне на старте ${start}`);
      await g.click('mail-to-lange');
      const n0 = (await lines()).length;
      await g.click('mail-buy');
      await talked(n0 + 1, 'заказ киту не виден в переписке');
      await sleep(900);
      say((await cash()) < start, 'кит работает бесплатно');
      await g.shot('corp-whale');
      await g.click('mail-back');
      await g.click('mail-maker');
      await g.click('mail-to-toros');
      await g.click('mail-pull');
      await talked(2, 'маркет-мейкер не ушёл из стакана');
      await g.click('mail-back');
      await g.click('mail-fund');
      await g.click('mail-to-quant-trend');
      await page.select(T('mail-topic'), 'bad-news');
      await g.click('mail-truth');
      await talked(2, 'наводка не видна в переписке');
      await g.shot('corp-fund');
      const news = await page.$$eval(`${T('event-log')} li`, (e) => e.length);
      await g.click('corp-buy');
      await page.waitForFunction((s) => /^[1-9]/.test(document.querySelector(s).textContent), { timeout: 15_000 }, T('corp-shares')).catch(() => say(false, 'корпорация не купила акции'));
      await g.click('speed-5');
      await page.waitForFunction((s, k) => document.querySelectorAll(`${s} li`).length > k, { timeout: 12_000 }, T('event-log'), news).catch(() => say(false, 'обещанное событие не началось'));
      await g.click('god-tab-orders');
      await page.waitForSelector(T('order-accept'), { visible: true, timeout: 20_000 });
      await g.click('order-accept');
      await page.waitForSelector('.ord[data-active]', { visible: true, timeout: 5000 });
      await g.shot('corp-orders');
      await page.select(T('offer-kind'), 'volume');
      await page.select(T('offer-size'), '4');
      say(/около .+\$/.test(await page.$eval(T('offer-hint'), (e) => e.textContent)) || (await new Promise((r) => setTimeout(r, 1200)), /около .+\$/.test(await page.$eval(T('offer-hint'), (e) => e.textContent))), 'нет подсказки, сколько платят');
      await page.$eval(T('offer-price'), (e) => (e.value = '5'));
      await g.click('offer-send');
      await page.waitForFunction(() => [...document.querySelectorAll('.ord[data-active]')].some((e) => /Эту услугу предложил ты сам/.test(e.textContent)), { timeout: 15_000 }).catch(() => say(false, 'своё предложение не стало заказом'));
      await g.shot('corp-offer');
      await g.click('corp-flat');
      await page.waitForFunction((s) => document.querySelector(s).textContent === '0', { timeout: 20_000 }, T('corp-shares')).catch(() => say(false, '«Закрыть» не продала'));
      await g.click('corp-short');
      await page.waitForFunction(() => /Шорт, акций/.test(document.querySelector('.hud__trade').textContent), { timeout: 15_000 }).catch(() => say(false, 'шорт не открылся'));
      await g.shot('corp-short');
      await g.click('corp-flat');
      await page.waitForFunction((s) => document.querySelector(s).textContent === '0', { timeout: 20_000 }, T('corp-shares')).catch(() => say(false, 'шорт не закрылся'));
      await g.click('god-tab-mail');
      await g.click('mail-back');
      await g.click('mail-to-ace');
      await g.click('ace-long');
      await g.click('mail-send');
      await page.waitForSelector(T('deal'), { visible: true, timeout: 5000 }).catch(() => say(false, 'квант не взял приказ'));
      say(/Приказ принят, лонг/.test((await lines()).join()), 'квант не подтвердил приказ');
      await g.shot('corp-ace');
      await page.type(T('mail-input'), 'закрой всё');
      await g.click('mail-send');
      await page.waitForFunction((s) => !document.querySelector(s), { timeout: 20_000 }, T('deal')).catch(() => say(false, 'квант не закрыл сделку'));
      await g.click('god-tab-quants');
      say((await page.$$eval('.qf__place', (e) => e.map((x) => x.textContent).sort().join(''))) === '12345', 'в гонке фирм нет пяти мест');
      await g.click('speed-20');
      await page.waitForFunction((s) => !/Раунд 1,/.test(document.querySelector(s).textContent), { timeout: 15_000 }, T('league-round')).catch(() => say(false, 'раунд гонки не кончается'));
      await g.shot('corp-firms');
    });

  if (!mobile)
    await part('без ИИ люди молчат', async (g, { page, T, god }) => {
      await god();
      await g.click('mail-to-ross');
      await page.type(T('mail-input'), 'ты кто такой');
      await g.click('mail-send');
      await page.waitForSelector(T('ai-key'), { visible: true, timeout: 5000 });
      await page.keyboard.press('Escape');
      say((await page.$$('.mail__room .msg[data-from="them"]')).length === 0, 'без ИИ кто-то ответил');
      say((await page.$eval(T('mail-input'), (e) => e.value)) === 'ты кто такой', 'слова игрока пропали');
      say(/подключи ИИ/.test(await g.text('mail-status')), 'не сказано, почему человек молчит');
      await g.shot('mail-plain');
    });

    await part('живой ИИ', async (g, { page, T, god }) => {
      // Настоящий ИИ стоит денег: на проверке за него отвечает подставной сервер.
      const asked = [];
      let fail = 0;
      let legends = 0;
      let aide = 0;
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, x-api-key, anthropic-version, anthropic-beta, anthropic-dangerous-direct-browser-access, content-type', 'access-control-allow-methods': '*' };
      const json = (r, body, status = 200) => r.respond({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
      const line = (o) => JSON.stringify({ text: 'Не ори. Уйду даром, только отстань.', act: 'none', price: 100, amount: 0, trust: -3, fear: 15, ...o });
      await page.setRequestInterception(true);
      page.on('request', (r) => {
        const u = r.url();
        if (!/api\.anthropic\.com|ai\.test/.test(u)) return r.continue();
        if (r.method() === 'OPTIONS') return r.respond({ status: 204, headers: cors });
        if (/\/models/.test(u)) return json(r, { data: [{ type: 'model', id: 'claude-opus-5-6', display_name: 'x', created_at: '2026-01-01T00:00:00Z' }, { type: 'model', id: 'claude-haiku-5-5', display_name: 'y', created_at: '2026-01-01T00:00:00Z' }], has_more: false, first_id: null, last_id: null });
        const body = JSON.parse(r.postData());
        const who = JSON.stringify(body).includes("kinNom");
        const reply = (t) => (u.includes('ai.test') ? json(r, { choices: [{ message: { content: t } }] }) : json(r, { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: t }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }));
        // Запрос на придумывание людей: у каждого своя тайна.
        if (who) {
          legends++;
          const ids = ['quant-book', 'quant-flow', 'quant-revert', 'quant-trend', 'quant-mix', 'lange', 'sun', 'ross', 'toros', 'lattice', 'aurora', 'orion', 'northbridge', 'blackmoor', 'larsen', 'vesper', 'shade', 'ace'];
          return reply(JSON.stringify(Object.fromEntries(ids.map((id) => [id, { about: `Проверочный человек ${id}`, bio: 'Вырос в порту', habits: 'говорит коротко', mood: `Проверочный человек ${id}`, fears: 'бедности', press: 'долгами', nerve: 0.4, kinNom: 'брат Тест', kinAcc: 'брата Теста', sin: `тайна номер ${id}`, headline: `Раскрыта тайна ${id}` }]))));
        }
        const all = JSON.stringify(body);
        if (all.includes('правая рука босса')) {
          aide++;
          const deed = /Босс: Устрой хорошую новость[^]*Ответь боссу/.test(all);
          return reply(JSON.stringify({ text: deed ? 'Берусь, босс.' : 'Я твой человек. Начни с Ланге.', errands: deed ? [{ do: 'event', on: 'none', ally: 'none', event: 'good-news', money: 0 }] : [] }));
        }
        asked.push({ u, h: r.headers(), body });
        if (fail-- > 0) return json(r, { error: { message: 'bad key' } }, 401);
        if (u.includes('ai.test')) return json(r, { choices: [{ message: { content: `Вот: ${line({ act: 'pull', price: 100 })}` } }] });
        return json(r, { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: line({ act: 'sell' }) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
      });
      const lines = () => page.$$eval(`${T('mail-list')} li`, (e) => e.map((x) => x.textContent));
      const heard = (n, what) => page.waitForFunction((s, k) => [...document.querySelectorAll(`${s} li`)].filter((x) => x.textContent.includes('Не ори')).length >= k, { timeout: 15_000 }, T('mail-list'), n).catch(() => say(false, what));
      const write = async (text) => {
        await page.type(T('mail-input'), text);
        await g.click('mail-send');
      };
      await god();
      await g.click('mail-ai');
      await g.click('ai-check');
      say(/Вставь ключ/.test(await g.text('ai-status')), 'пустой ключ не отклонён');
      await page.type(T('ai-key'), 'test-key');
      await g.click('ai-check');
      await page.waitForSelector(T('ai-save'), { visible: true, timeout: 15_000 });
      say((await page.$eval(T('ai-model'), (e) => e.value)) === 'claude-opus-5-6', 'модель по умолчанию не выбрана');
      await g.shot('ai-setup');
      await g.click('ai-save');
      await page.waitForFunction(() => /Проверочный человек lange/.test(document.body.textContent), { timeout: 10_000 }).catch(() => say(false, 'истории людей не появились'));
      await page.waitForFunction((s) => /Я твой человек/.test(document.querySelector(s)?.textContent), { timeout: 10_000 }, T('mail-list')).catch(() => say(false, 'Исполнитель не заговорил первым'));
      await write('Устрой хорошую новость');
      await page.waitForFunction((s) => /Устроено: хорошая новость/.test(document.querySelector(s)?.textContent), { timeout: 10_000 }, T('mail-list')).catch(() => say(false, 'Исполнитель не выполнил приказ'));
      await g.shot('ai-aide');
      say(!/newsroom|редакция новостей|прямой эфир/.test(JSON.stringify(asked)), 'ИИ снова пишет новости или эфир');
      say(aide > 1 && aide < 6, `запросов к Исполнителю ${aide}`);
      await g.click('mail-back');
      await g.shot('ai-people');
      await g.click('mail-to-lange');
      await write('Продавай даром, или завтра тебя найдут в реке');
      await heard(1, 'ИИ не ответил');
      await sleep(400);
      const all = (await lines()).join(' | ');
      say(/сбрасывает акции/.test(all) && /Страх \+15/.test(all), `ответ ИИ не подействовал: ${all}`);
      const threat = asked.find((x) => x.body.messages[0].content.includes('найдут в реке'));
      say(/test-key/.test(`${threat?.h['x-api-key']} ${threat?.h.authorization}`), 'ИИ не получил ключ или слова игрока');
      say(threat?.body.system.includes('Виктор Ланге') && threat.body.system.includes('тайна номер lange'), 'ИИ не знает, кого играет');
      say(legends === 2, `запросов на истории ${legends}, а не 2`);
      await g.shot('ai-whale');
      await g.click('mail-more');
      await g.shot('ai-orders');
      await g.click('mail-dirt');
      await g.click('dark-dossier');
      await page.waitForFunction((s) => /тайна номер lange/.test(document.querySelector(s).textContent), { timeout: 5000 }, T('mail-list')).catch(() => say(false, 'в досье нет придуманной тайны'));
      await g.shot('ai-dossier');
      await g.click('mail-back');
      await g.click('mail-whale');
      await g.click('mail-to-sun');
      await g.click('mail-hit');
      await heard(1, 'ИИ не отозвался на исполненную угрозу');
      say(/Ты исполнил угрозу/.test((await lines()).join()), 'угроза не исполнена');
      await g.shot('ai-hit');
      // Пауза рынка разговору не мешает.
      await g.click('speed-0');
      await write('Ну что, поняла?');
      await heard(2, 'на паузе ИИ молчит');
      await g.click('speed-1');
      await g.click('mail-back');
      await g.click('mail-ai');
      await page.select(T('ai-provider'), 'custom');
      await page.$eval(T('ai-url'), (e) => (e.value = ''));
      await page.type(T('ai-url'), 'https://ai.test/v1');
      await g.click('ai-check');
      await page.waitForSelector(T('ai-save'), { visible: true, timeout: 15_000 });
      await g.click('ai-save');
      await g.click('mail-maker');
      await g.click('mail-to-toros');
      await write('Уходи из стакана, живо');
      await heard(1, 'ИИ в формате OpenAI не ответил');
      await sleep(400);
      say(/уходит из стакана/.test((await lines()).join()), 'маркет-мейкер не ушёл');
      fail = 1;
      await write('И не возвращайся');
      await page.waitForFunction((s) => /Ключ не подошёл/.test(document.querySelector(s).textContent), { timeout: 10_000 }, T('mail-status')).catch(() => say(false, 'ошибка ключа не показана'));
      await g.shot('ai-error');
      await page.reload();
      await god();
      say(/Отвечает/.test(await page.$eval('.mail__mind', (e) => e.textContent)), 'ключ не пережил перезагрузку');
      await g.click('mail-back');
      await g.click('mail-ai');
      await g.click('ai-off');
      say((await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).includes('ai.test') === false, 'ключ не забыт');
    });

  await part('события', async (g, { page, T, god }) => {
    await god();
    await g.click('speed-5');
    const cats = await page.$$eval('[data-testid^="god-cat-"]', (b) => b.map((x) => x.dataset.testid));
    const tried = new Set();
    const mute = [];
    const early = [];
    for (const cat of cats) {
      await g.click(cat);
      await sleep(80);
      const ids = await page.$$eval('.god__events button', (b) => b.filter((x) => x.checkVisibility()).map((x) => x.dataset.testid));
      for (const id of ids) {
        if (tried.has(id)) continue;
        tried.add(id);
        const was = await page.$$eval(`${T('event-log')} li`, (e) => e.length);
        await g.click(id);
        await sleep(120);
        if (await page.$eval(T(id), (e) => e.hasAttribute('data-live'))) early.push(id);
        await g.click('god-run');
        await sleep(350);
        const live = await page.$eval(T(id), (e) => e.hasAttribute('data-live'));
        const log = await page.$$eval(`${T('event-log')} li`, (e) => e.length);
        if (!live && log <= was) mute.push(id);
      }
    }
    say(tried.size === 30, `кнопок событий ${tried.size}, а не 30`);
    say(early.length === 0, `события начались до «Запустить»: ${early.join(', ')}`);
    say(mute.length === 0, `события без отклика: ${mute.join(', ')}`);
    await g.shot('god-all');
    const c = await g.text('clock');
    await sleep(1500);
    say(c !== (await g.text('clock')), 'после всех событий часы стоят');
    say(/\d/.test(await g.text('last-price')), 'после всех событий пропала цена');
    report[`${name} fps, все события сразу`] = await g.fps();
  });

  await part('сценарии', async (g, { page, T, god, count, press, gone }) => {
    await god();
    await g.click('btn-scenarios');
    say((await page.$$eval('.scn__list .chipbtn', (e) => e.length)) >= 7, 'нет шести готовых сценариев');
    await g.click('scenario-new');
    await page.select(T('scenario-event'), 'crash');
    await g.click('scenario-add');
    await page.select(T('scenario-event'), 'bubble');
    await g.click('scenario-add');
    say((await count('scenario-step')) === 2, 'событие не встало на таймлайн');
    const at = () => page.$eval('.tl__step[aria-pressed="true"]', (e) => e.style.left);
    const from = await at();
    await page.focus('.tl__step[aria-pressed="true"]');
    await press('ArrowRight', 15);
    say(from !== (await at()), 'стрелки не двигают событие');
    await page.$eval(T('scenario-name'), (e) => (e.value = ''));
    await page.type(T('scenario-name'), 'Проверка');
    await g.click('scenario-save');
    await g.shot('scenario');
    await page.reload();
    await god();
    await g.click('btn-scenarios');
    const mine = await page.evaluateHandle(() => [...document.querySelectorAll('.scn__list .chipbtn')].find((b) => b.textContent === 'Проверка') ?? null);
    say(mine.asElement() !== null, 'свой сценарий не пережил перезагрузку');
    await mine.asElement()?.click();
    say((await count('scenario-step')) === 2, 'в сохранённом сценарии другие события');
    await g.click('scenario-run');
    await gone('scenarios');
    await page.waitForSelector(T('scenario-progress'), { visible: true, timeout: 5000 });
    await g.click('speed-5');
    const now = () => page.$eval('.run__now', (e) => e.style.cssText);
    const p0 = await now();
    await sleep(1500);
    say(p0 !== (await now()), 'указатель сценария стоит');
    await g.shot('scenario-run');
  });

  await part('что если', async (g, { page, T, god, pane, ink }) => {
    await god();
    await pane('chart');
    await g.click('btn-twin');
    await page.waitForSelector(T('twin-bar'), { visible: true, timeout: 5000 });
    await sleep(1200);
    say(/^\D*0,00/.test(await g.text('twin-diff')), `до событий копии разошлись: ${await g.text('twin-diff')}`);
    await g.fire('god-crash');
    await sleep(5000);
    say(!/^\D*0,00/.test(await g.text('twin-diff')), 'обвал не развёл копии');
    report[`${name} «Что если», разница после обвала`] = await g.text('twin-diff');
    await g.click('speed-0');
    await sleep(500);
    const a = await ink('chart-canvas-copy');
    await g.click('chart-indicators');
    await g.click('ind-boll');
    await page.keyboard.press('Escape');
    await sleep(400);
    say(a !== (await ink('chart-canvas-copy')), 'индикатор не появился на втором графике');
    const sizes = await page.evaluate(() => ['chart-canvas', 'chart-canvas-copy'].map((i) => document.querySelector(`[data-testid="${i}"]`).getBoundingClientRect()).map((r) => [Math.round(r.width), Math.round(r.height)]));
    say(Math.abs(sizes[0][1] - sizes[1][1]) <= 2 && Math.abs(sizes[0][0] - sizes[1][0]) <= 2, `поля графиков разного размера: ${JSON.stringify(sizes)}`);
    await g.shot('twin');
  });

  await part('ползунки', async (g, { page, T, god, pane, press }) => {
    await god();
    await pane('detail');
    await g.click('god-tab-market');
    const sliders = await page.$$('.detail input[type="range"]');
    let moved = 0;
    for (const s of sliders) {
      if (!(await s.evaluate((e) => e.checkVisibility()))) continue;
      const was = await s.evaluate((e) => e.value);
      await s.focus();
      await press('ArrowRight', 3);
      if (was !== (await s.evaluate((e) => e.value))) moved++;
    }
    say(moved >= 4, `во вкладке «Условия» двигаются ${moved} ползунка из 4`);
    await g.shot('climate');
    await g.click('god-tab-mix');
    const strategies = () => page.$$eval('.mix__share', (e) => e.map((x) => x.textContent).join());
    const before = await strategies();
    const first = await page.$('.mix input[type="range"]');
    await first.focus();
    await press('ArrowRight', 12);
    await sleep(900);
    say(before !== (await strategies()), 'доли стратегий не меняются');
    say(/100\s%/.test(await g.text('mix-total')) && /300/.test(await g.text('mix-total')), `итог долей: ${await g.text('mix-total')}`);
    await g.shot('mix');
    await g.click('mix-reset');
    await sleep(700);
    say(before === (await strategies()), '«Как было» не вернуло доли');
    // Сила и длительность события
    if (mobile) await g.click('god-more');
    const tune = await page.$(`${T('god-tune')} input[type="range"]`);
    const v = await tune.evaluate((e) => e.value);
    await tune.focus();
    await press('ArrowLeft', 2);
    say(v !== (await tune.evaluate((e) => e.value)), 'сила события не меняется');
  });

  await part('лаборатория', async (g, { page, T, god }) => {
    await god();
    await g.click('speed-5');
    await g.click('btn-lab');
    await page.waitForSelector(T('lab'), { visible: true, timeout: 10_000 });
    await sleep(3000);
    for (const id of LABS) {
      await page.$eval(T(`lab-tab-${id}`), (e) => e.scrollIntoView({ inline: 'center', block: 'nearest' }));
      await g.click(`lab-tab-${id}`);
      await sleep(1500);
      say((await g.text('lab-about')).length > 30, `у диаграммы ${id} нет объяснения`);
      say(await page.$eval(T('lab-stage'), (e) => [...e.querySelectorAll('canvas')].some((c) => c.width > 100 && c.height > 100)), `диаграмма ${id} не нарисована`);
      await g.shot(`lab-${id}`);
    }
    for (const id of MODELS) {
      await page.$eval(T(`lab-tab-${id}`), (e) => e.scrollIntoView({ inline: 'center', block: 'nearest' }));
      await g.click(`lab-tab-${id}`);
      await page.waitForFunction((s) => document.querySelector(s).childElementCount >= 3, { timeout: 30_000 }, T('lab-params')).catch(() => say(false, `модель ${id} не посчитана`));
      say((await g.text('lab-formula')).length > 10, `у модели ${id} нет формулы`);
      say(!/NaN|undefined|Infinity/.test(await g.text('lab-params')), `у модели ${id} мусор в числах`);
      await sleep(700);
      await g.shot(`lab-${id}`);
    }
    report[`${name} fps, лаборатория`] = await g.fps();
    await g.click('btn-arena');
    await sleep(300);
    say(!(await g.visible('lab')), 'лаборатория не закрылась');
  });

  await part('темы', async (g, { page, god, gone }) => {
    await god();
    for (const t of THEMES) {
      await g.click('btn-settings');
      await g.click(`theme-${t}`);
      await page.keyboard.press('Escape');
      await gone('settings');
      await sleep(500);
      say((await page.evaluate(() => document.documentElement.dataset.theme)) === t, `тема ${t} не включилась`);
      await g.shot(`theme-${t}`);
    }
    await page.reload();
    await god();
    say((await page.evaluate(() => document.documentElement.dataset.theme)) === 'paper', 'тема не пережила перезагрузку');
    if (mobile) return;
    await page.keyboard.press('?');
    await page.waitForSelector('[data-testid="keys"]', { visible: true, timeout: 3000 });
    say((await page.$$eval('.keylist dt', (e) => e.length)) >= 8, 'список горячих клавиш короткий');
    await g.shot('keys');
  });

  if (!mobile)
    await part('раскладка', async (g, { page, T, god, box, press, gone }) => {
      await god();
      const place = (id) => page.$eval(`[data-panel="${id}"]`, (e) => e.parentElement.className);
      const from = await box(T('grip-book'));
      const to = await box('[data-panel="control"]');
      await page.mouse.move(from.x + 60, from.y + 10);
      await page.mouse.down();
      await page.mouse.move(700, 300, { steps: 5 });
      await page.mouse.move(to.x + 100, to.y + 8, { steps: 8 });
      await page.mouse.up();
      await sleep(300);
      say((await place('book')).includes('left'), 'стакан не переехал влево');
      const edge = await box('.col--right .split--v');
      const wide = (await box('.col--right')).width;
      await page.mouse.move(edge.x + 4, edge.y + 200);
      await page.mouse.down();
      await page.mouse.move(edge.x - 50, edge.y + 200, { steps: 4 });
      await page.mouse.up();
      say((await box('.col--right')).width > wide + 30, 'граница колонки не тянется');
      const high = (await box('[data-panel="chart"]')).height;
      await page.focus('.col--mid .split--h');
      await press('ArrowUp', 3);
      await sleep(200);
      say((await box('[data-panel="chart"]')).height > high + 10, 'граница не слушается стрелок');
      await g.click('fold-flow');
      await sleep(200);
      say((await box('[data-panel="flow"]')).height < 45, 'панель не свернулась');
      await g.shot('layout');
      await page.reload();
      await god();
      say((await place('book')).includes('left') && (await box('[data-panel="flow"]')).height < 45, 'раскладка не пережила перезагрузку');
      await g.click('btn-settings');
      await g.click('layout-reset');
      await page.keyboard.press('Escape');
      await gone('settings');
      say((await place('book')).includes('right') && (await box('[data-panel="flow"]')).height > 100, 'сброс раскладки не сработал');
    });

  await part('график', async (g, { page, T, god, pane, box, ink, press }) => {
    await god();
    await pane('chart');
    await g.click('speed-20');
    await sleep(4000);
    await g.click('speed-0');
    await sleep(500);
    const c = await box(T('chart-canvas'));
    const x = c.x + c.width * 0.45;
    const y = c.y + (mobile ? 75 : c.height * 0.4);
    let was = await ink('chart-canvas');
    const changed = async (what) => {
      await sleep(350);
      const is = await ink('chart-canvas');
      say(is !== was, what);
      was = is;
    };
    if (mobile) {
      await page.focus(T('chart-canvas'));
      await press('+', 3);
    } else {
      await page.mouse.move(x, y);
      await page.mouse.wheel({ deltaY: -400 });
    }
    await changed('зум не меняет график');
    // Тянем в прошлое: график отрывается от текущей цены и умеет вернуться.
    if (mobile) {
      const t = await page.touchscreen.touchStart(c.x + 60, y);
      for (let i = 1; i <= 8; i++) await t.move(c.x + 60 + i * 25, y);
      await t.end();
    } else {
      await page.mouse.down();
      await page.mouse.move(x + 260, y, { steps: 8 });
      await page.mouse.up();
    }
    await sleep(900);
    was = await ink('chart-canvas');
    await page.waitForSelector(T('chart-now'), { visible: true, timeout: 3000 });
    await g.click('chart-now');
    await sleep(300);
    say(!(await g.visible('chart-now')), '«К текущей цене» не вернула график');
    was = await ink('chart-canvas');
    await g.click('chart-indicators');
    for (const i of ['sma', 'ema', 'vwap', 'boll', 'rsi', 'macd']) await g.click(`ind-${i}`);
    await page.keyboard.press('Escape');
    await changed('индикаторы не нарисовались');
    await g.shot('indicators');
    for (const k of ['line', 'heikin', 'candles']) {
      await g.click('chart-kind');
      await g.click(`kind-${k}`);
      await changed(`вид «${k}» не меняет график`);
    }
    for (const t of ['trend', 'level', 'ruler', 'fib']) {
      await g.click('chart-draw');
      await g.click(`draw-${t}`);
      await sleep(100);
      const tap = (dx, dy) => (mobile ? page.touchscreen.tap(x + dx, y + dy) : page.mouse.click(x + dx, y + dy));
      await tap(-70, 12);
      if (t !== 'level') {
        await sleep(400);
        await tap(50, -12);
      }
      await changed(`рисунок «${t}» не появился`);
    }
    await g.shot('drawings');
    await g.click('chart-draw');
    say(!(await page.$eval(T('draw-clear'), (e) => e.disabled)), 'рисунки не запомнились');
    await g.click('draw-clear');
    await changed('«Стереть всё» не стёрло');
    await g.click('interval-15');
    await changed('интервал не меняет график');
    await g.click('chart-full');
    await sleep(400);
    const full = await box(T('chart'));
    const [w, h] = await page.evaluate(() => [innerWidth, innerHeight]);
    say(Math.abs(full.width - w) < 2 && Math.abs(full.height - h) < 2, 'полный экран не на весь экран');
    await g.shot('chart-full');
    await g.click('chart-full');
    await sleep(300);
    say((await box(T('chart'))).height < h - 100, 'полный экран не закрылся');
  });
}
