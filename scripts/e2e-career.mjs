// Третья часть сквозной проверки: карьера, боссы, испытание дня, разбор с повтором, карточка PNG, достижения.
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KEY = 'market-arena:profile';

export async function careerTour({ name, mobile, need, report, open }) {
  const say = (ok, what) => need(ok, `${name}: ${what}`);
  const g = await open();
  const { page, T } = g;
  const ink = () => page.$eval('.rr__canvas', (c) => c.toDataURL());
  /** Видно ли целиком в окне браузера и не накрыто ли другим элементом. */
  const reachable = (id) =>
    page.$eval(T(id), (e) => {
      const r = e.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth + 1 && (hit === e || e.contains(hit));
    });
  try {
    await g.click('mode-career');
    await g.click('round-career-3');
    say((await g.text('round-locked')).includes('Сначала пройди'), 'закрытая ступень не объясняет, как её открыть');
    say(!(await g.visible('round-go')), 'закрытую ступень можно начать');
    await g.shot('career');
    await g.click('career-tab-boss');
    say(/Откроется после/.test(await g.text('round-locked')), 'первый босс открыт без карьеры');
    await g.click('career-tab-awards');
    say(/0 из 30/.test(await g.text('awards-count')), `достижения у новичка: ${await g.text('awards-count')}`);
    await g.click('career-tab-daily');
    say((await page.$$('.brief__goals li')).length >= 2, 'у испытания дня нет условий');
    await g.shot('daily');
    await g.click('round-go');
    await page.waitForSelector(T('round-ready'), { visible: true, timeout: 8000 });
    say((await g.text('round-ready')).includes('Испытание дня'), 'карточка старта не называет испытание дня');
    say((await g.text('clock')).startsWith('4:00'), `у испытания дня на часах ${await g.text('clock')}`);
    say((await page.$$(`${T('goals')} .goal`)).length >= 2, 'условий испытания нет на экране');
    await g.click('btn-menu');

    // Первая ступень до конца: две минуты, как у человека.
    await g.click('mode-career');
    await g.click('round-go');
    await page.waitForSelector(T('round-ready'), { visible: true, timeout: 8000 });
    say((await g.text('clock')).startsWith('2:00'), `у первой ступени на часах ${await g.text('clock')}`);
    say((await g.text('goals')).includes('Сделок от 8'), 'условие ступени не на экране');
    say((await reachable('btn-quote')) && (await reachable('goals')), 'условия или «Выставить» не видны на старте');
    await g.click('round-start');
    await g.click('btn-quote');
    await g.click('btn-follow');
    await sleep(20_000);
    say((await reachable('btn-quote')) && (await reachable('btn-pull')), '«Выставить» или «Снять» не видны во время раунда');
    say(/\d+ из 8/.test(await g.text('goals')), 'условие не считает сделки');
    await g.shot('career-play');
    await page.waitForSelector(T('debrief'), { visible: true, timeout: 125_000 });
    await sleep(600);
    report[`${name} карьера 1`] = { итог: await g.text('round-verdict'), прибыль: await g.text('debrief-pnl') };
    say(/Пройдено/.test(await g.text('round-verdict')), `ступень 1 не пройдена: ${await g.text('round-verdict')}`);
    say((await g.text('debrief-awards')).includes('Первая сделка'), 'в разборе нет новых достижений');
    say(await g.visible('debrief-next'), 'нет кнопки «Следующая ступень»');
    await g.shot('career-debrief');

    // Повтор: ползунок, проигрывание, метка сделки.
    await page.$eval(T('round-replay'), (e) => e.scrollIntoView({ block: 'center' }));
    const end = await ink();
    await page.$eval(T('rr-slider'), (e) => {
      e.value = '30000';
      e.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(100);
    say((await g.text('rr-facts')).startsWith('0:30') && end !== (await ink()), 'ползунок повтора не работает');
    await g.click('rr-play');
    await sleep(900);
    say(!(await g.text('rr-facts')).startsWith('0:30'), 'повтор не проигрывается');
    await g.click('rr-play');
    const stood = await g.text('rr-facts');
    await sleep(400);
    say(stood === (await g.text('rr-facts')), 'повтор не ставится на паузу');
    await page.click('.rr__mark');
    await sleep(100);
    say((await page.$eval('.rr__mark', (e) => e.getAttribute('aria-pressed'))) === 'true' && (await g.text('rr-story')).length > 20, 'метка сделки не рассказывает о ней');
    await g.shot('round-replay');

    // Карточка PNG настоящим скачиванием.
    const dir = resolve('.shots/e2e/files', name);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const cdp = await page.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', browserContextId: page.browserContext().id, downloadPath: dir });
    await g.click('debrief-png');
    let file;
    for (let i = 0; i < 30 && !file; i++) {
      await sleep(100);
      file = readdirSync(dir).find((f) => f.endsWith('.png'));
    }
    const png = file ? readFileSync(`${dir}/${file}`) : null;
    say(png !== null && png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630, 'карточка PNG не скачалась');

    // Дальше по карьере: открылись вторая ступень и первый босс, прогресс переживает перезагрузку.
    await g.click('debrief-next');
    await page.waitForSelector(T('round-ready'), { visible: true, timeout: 8000 });
    say((await g.text('round-ready')).includes('Помощник'), '«Следующая ступень» открыла не вторую');
    await page.reload();
    await g.click('mode-career');
    say((await page.$eval(T('round-career-1'), (e) => e.dataset.state)) === 'done', 'пройденная ступень забылась после перезагрузки');
    await g.click('career-tab-awards');
    say(!/^\D*0 из/.test(await g.text('awards-count')), 'достижения забылись после перезагрузки');
    report[`${name} достижения`] = await g.text('awards-count');
    await g.shot('awards');
    await g.click('career-tab-boss');
    await g.click('round-boss-crowd');
    await g.click('round-go');
    await page.waitForSelector(T('round-ready'), { visible: true, timeout: 8000 });
    say((await g.text('goals')).includes('Обогнать босса'), 'в раунде с боссом нет счёта с ним');
    await g.click('round-start');
    await g.click('btn-quote');
    await sleep(6000);
    say((await reachable('btn-quote')) && (await reachable('btn-pull')), 'с тремя условиями «Выставить» или «Снять» не видны');
    say(/(впереди|позади) на/.test(await g.text('goals')), 'счёт с боссом не обновляется');
    await g.shot('boss');
    if (!(await g.visible('btn-finish'))) await g.click('tab-detail');
    await g.click('btn-finish');
    await page.waitForSelector(T('debrief'), { visible: true, timeout: 8000 });
    say(/досрочно/.test(await g.text('round-verdict')), 'досрочный конец засчитан');
    await g.click('debrief-career');
    await page.waitForSelector(T('career'), { visible: true, timeout: 5000 });
    say((await page.$eval(T('career-tab-boss'), (e) => e.getAttribute('aria-pressed'))) === 'true', '«К карьере» после босса открыла не боссов');

    // Испорченный прогресс не ломает меню.
    await page.evaluate((k) => localStorage.setItem(k, '{"rounds":7,"unlocked":[1'), KEY);
    await page.reload();
    await g.click('mode-career');
    say(await g.visible('round-go'), 'испорченное сохранение сломало карьеру');
  } catch (e) {
    need(false, `${name}, карьера: ${e.message.split('\n')[0]}`);
    await g.shot('fail-career').catch(() => undefined);
  }
  await g.close();
}
