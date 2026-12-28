// Рабочий день кванта: роботы, модели, киты, сделки, итог, следующий день. Отдельно от остального: npm run e2e:desk
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function deskTour({ name, mobile, need, report, open, full = false }) {
  const g = await open();
  const { page } = g;
  const say = (ok, what) => need(ok, `${name}, деск: ${what}`);
  // У скрытой арены под деском есть кнопки с теми же id.
  const D = (id) => `.desk [data-testid="${id}"]`;
  const click = async (id) => {
    await page.waitForSelector(D(id), { visible: true, timeout: 8000 });
    await page.click(D(id));
  };
  const text = (id) => page.$eval(D(id), (e) => e.innerText.trim());
  const go = async (p) => mobile && click(`page-${p}`);
  const own = () => page.$$(`${D('ladder')} [data-mine]`);
  /** Знак позиции: 1, 0 или -1. */
  const position = async () => {
    const s = await text('desk-position');
    return s === '0' ? 0 : s.startsWith('+') ? 1 : -1;
  };
  try {
    await g.click('mode-desk');
    await page.waitForSelector(g.T('desk-brief'), { visible: true, timeout: 20_000 });
    await g.shot('desk-brief');
    await g.click('brief-go');
    await sleep(1500);
    say((await text('desk-left')) !== '10:00', 'день не начался');

    // Руками: купить, закрыть, поставить заявку в стакан и снять её.
    await go('book');
    await click('size-100');
    await click('desk-buy');
    await sleep(700);
    say((await position()) === 1, 'покупка не изменила позицию');
    await click('desk-flat');
    await sleep(700);
    say((await position()) === 0, 'после «Закрыть всё» позиция осталась');
    const seen = [];
    for (const r of await page.$$(`${D('ladder')} .lad__bids button`)) {
      const inside = await r.evaluate((e) => {
        const b = e.getBoundingClientRect();
        const p = e.parentElement.getBoundingClientRect();
        return b.left < p.right - 1 && b.bottom <= p.bottom + 1;
      });
      if (inside) seen.push(r);
    }
    await seen.at(-1).click();
    await sleep(500);
    // Рынок мог уйти, и цена с заявкой уехала за край стакана: верим и ответу деска.
    const told = await page.evaluate(() => document.querySelector('.desk').innerText.includes('Заявка стоит в стакане'));
    say(told || (await own()).length > 0 || (await position()) === 1, 'нажатие на цену не поставило заявку');
    await click('desk-cancel');
    await sleep(500);
    say((await own()).length === 0, 'заявка не снялась');
    await g.shot('desk-book');

    // Роботы и модели.
    await go('quant');
    await click('dtab-robots');
    await click('maker-on');
    await click('alpha-on');
    await sleep(900);
    say(/Стоит/.test(await text('maker-says')), 'маркет-мейкер не поставил цены');
    await g.shot('desk-robots');
    await click('dtab-models');
    say((await page.$$('.desk .mdl tbody tr')).length === 5, 'не все модели в таблице');
    await sleep(400);
    await g.shot('desk-models');
    await click('dtab-test');
    for (const m of ['flow', 'revert', 'trend', 'book']) {
      await page.select(D('test-model'), m);
      await sleep(350);
      say(/минут/.test(await text('test-verdict')), `проверка модели ${m} не ответила`);
    }
    await g.shot('desk-test');

    // Чат: вопрос киту и цена на блок.
    await go('chat');
    await click('chat-sun');
    await page.type(D('chat-input'), 'Какие планы?');
    await click('chat-send');
    await sleep(600);
    say((await page.$$(`${D('chat-list')} .msg`)).length >= 2, 'кит не ответил');
    await click('speed-5');
    await page.waitForFunction((s) => document.querySelector(s)?.checkVisibility(), { timeout: 60_000 }, D('rfq'));
    say((await page.$eval(D('speed-1'), (e) => e.getAttribute('aria-pressed'))) === 'true', 'запрос кита не снизил скорость');
    await g.shot('desk-rfq');
    await click('rfq-send');
    await sleep(700);
    say(!(await page.$eval(D('rfq'), (e) => e.checkVisibility())), 'запрос цены остался после ответа');

    await go('quant');
    await click('dtab-pnl');
    await sleep(400);
    await g.shot('desk-pnl');
    await click('dtab-deals');
    await sleep(300);
    await g.shot('desk-deals');
    await go('chart');
    await g.shot('desk-chart');
    report[`${name} деск`] = { pnl: await text('desk-pnl'), risk: await text('desk-risk'), fps: await g.fps() };

    if (full) {
      const till = Date.now() + 300_000;
      while (Date.now() < till && !(await page.$(g.T('desk-report')))) {
        // Запрос кита сбрасывает скорость, возвращаем её.
        await page.$eval(D('speed-5'), (e) => e.click()).catch(() => undefined);
        await sleep(1500);
      }
    } else {
      await click('desk-exit');
      await sleep(300);
      await g.click('leave-finish');
    }
    await page.waitForSelector(g.T('desk-report'), { visible: true, timeout: 8000 });
    await sleep(500);
    await g.shot('desk-report');
    report[`${name} итог дня`] = await g.text('report-pnl');
    await g.click('report-next');
    await page.waitForFunction((s) => document.querySelector(s)?.textContent === 'День 2', { timeout: 20_000 }, '.desk .dtop__day');
    await sleep(500);
    await click('desk-exit');
    await g.click('leave-quit');
    await sleep(900);
    say(await g.visible('menu'), 'выход не вернул меню');
    say(/За 1.день/.test(await g.text('menu-past')), 'меню не помнит прошлый день');
    say(/день 2/i.test(await g.text('mode-desk')), 'меню не предлагает второй день');
    await g.shot('desk-menu');
  } catch (e) {
    say(false, e.message.split('\n')[0]);
    await g.shot('desk-fail').catch(() => undefined);
  }
  await g.close();
}
