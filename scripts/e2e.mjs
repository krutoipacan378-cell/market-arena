// Проходит игру как человек в настоящем Chrome. Запуск: npm run e2e (нужна собранная версия: npm run build && npm run preview).
import { mkdirSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
import { careerTour } from './e2e-career.mjs';
import { deskTour } from './e2e-desk.mjs';
import { interfaceTour } from './e2e-interface.mjs';

const URL_ = process.env.ARENA_URL ?? 'http://localhost:4180/';
const FULL = process.argv.includes('--full');
/** Только деск кванта. */
const DESK = process.argv.includes('--desk');
const OUT = '.shots/e2e';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
const report = {};

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
});

async function open(name, viewport) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport(viewport);
  // ai.test — подставной ИИ, который нарочно отвечает ошибкой.
  page.on('console', (m) => ['error', 'warn'].includes(m.type()) && !m.location().url?.includes('ai.test') && problems.push(`${name} ${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`${name} pageerror: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`${name} requestfailed: ${r.url()}`));
  page.on('response', (r) => r.status() >= 400 && !r.url().includes('ai.test') && problems.push(`${name} HTTP ${r.status()}: ${r.url()}`));
  await page.goto(URL_, { waitUntil: 'load' });
  const T = (id) => `[data-testid="${id}"]`;
  return {
    page,
    T,
    click: async (id) => {
      await page.waitForSelector(T(id), { visible: true, timeout: 8000 });
      await page.click(T(id));
    },
    /** Событие «Бога»: выбрать и запустить. */
    fire: async (id) => {
      for (const x of [id, 'god-run']) {
        await page.waitForSelector(T(x), { visible: true, timeout: 8000 });
        await page.click(T(x));
      }
    },
    text: (id) => page.$eval(T(id), (e) => e.innerText.trim()),
    visible: (id) => page.$eval(T(id), (e) => e.checkVisibility() && e.getBoundingClientRect().width > 0).catch(() => false),
    shot: async (s) => {
      await page.screenshot({ path: `${OUT}/${name}-${s}.png` });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (over > 0) problems.push(`${name}/${s}: горизонтальная прокрутка ${over}px`);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll('button, input')]
          .filter((e) => e.checkVisibility() && innerWidth < 500)
          // Ряд, который листается вбок, бегущая строка и то, что сейчас въезжает на экран, выходят за край нарочно.
          .filter((e) => {
            for (let p = e; p; p = p.parentElement) if (p.getAnimations().some((a) => a.playState === 'running') || (['auto', 'scroll'].includes(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth)) return false;
            return !e.closest('.wire');
          })
          .map((e) => ({ t: e.dataset.testid ?? e.textContent, r: e.getBoundingClientRect() }))
          .filter(({ r }) => r.width > 0 && (r.right > innerWidth + 1 || r.left < -1))
          .map(({ t }) => t),
      );
      if (small.length) problems.push(`${name}/${s}: за краем экрана ${small.join(', ')}`);
    },
    fps: () =>
      page.evaluate(
        () =>
          new Promise((done) => {
            const d = [];
            let p = performance.now();
            const f = (n) => {
              d.push(n - p);
              p = n;
              if (d.length < 240) requestAnimationFrame(f);
              else {
                d.sort((a, b) => a - b);
                done({ fps: Math.round(240000 / d.reduce((a, b) => a + b)), p95: +d[228].toFixed(1), max: +d[239].toFixed(1) });
              }
            };
            requestAnimationFrame(f);
          }),
      ),
    close: () => ctx.close(),
  };
}

const need = (ok, what) => {
  if (!ok) problems.push(what);
};

for (const [name, vp] of [
  ['desktop', { width: 1440, height: 900 }],
  // Телефон проверяется отдельно: --phone.
  ...(process.argv.includes('--phone') ? [['mobile', { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }]] : []),
]) {
  const mobile = name === 'mobile';
  await deskTour({ name, mobile, need, report, open: () => open(name, vp), full: FULL });
  if (DESK) continue;
  let g = await open(name, vp);
  await sleep(2500);
  await g.shot('menu');

  // Обучение
  await g.click('mode-tutorial');
  await sleep(1500);
  await g.shot('tutorial');
  await g.page.keyboard.press('Escape');
  await sleep(500);
  await g.close();

  // Бог
  g = await open(name, vp);
  await g.click('mode-god');
  await sleep(1500);
  need(/Симуляция/i.test(await g.text('data-badge')), `${name}: нет плашки «Симуляция»`);
  report[`${name} fps, «Бог» x1`] = await g.fps();
  await g.click('speed-20');
  report[`${name} fps, «Бог» x20`] = await g.fps();
  await g.click('speed-5');
  await sleep(600);
  await g.shot('god');
  if (mobile) await g.click('tab-detail').catch(() => undefined);
  const quote = async () => parseFloat((await g.text('last-price')).replace(/[^\d,]/g, '').replace(',', '.'));
  const before = await quote();
  // Квант-фонды: прогнозы идут, рычаги доходят до рынка, проверка отвечает.
  await g.click('god-tab-quants');
  await g.page.waitForSelector(`${g.T('quant-book')} summary`);
  await g.page.click(`${g.T('quant-book')} summary`);
  await g.click('flip-quant-book');
  await sleep(1500);
  if (!(await g.page.$eval(g.T('flip-quant-book'), (e) => e.checked))) problems.push(`${name}: «Сломать модель» не держится`);
  await g.click('check-book');
  await g.page.waitForFunction(() => document.querySelector('[data-testid="test-verdict"]')?.innerText.includes('Объём 100 тыс. акций'), { timeout: 5000 });
  await g.shot('god-quant-lab');
  await g.click('quant-lab-close');
  await g.click('flip-quant-book');
  await g.shot('god-quants');
  await g.click('god-tab-log');
  await g.fire('god-crash');
  // Дно ищем по ходу обвала: к его концу цена на x5 уже успевает отскочить.
  let after = before;
  for (let i = 0; i < 18; i++) {
    await sleep(250);
    after = Math.min(after, await quote());
  }
  report[`${name} обвал`] = `${before} → ${after}`;
  need(after < before * 0.95, `${name}: обвал не уронил цену (${before} → ${after})`);
  await g.shot('god-crash');
  for (const id of ['god-good', 'god-bad', 'god-whale-buy', 'god-whale-sell', 'god-panic']) {
    await g.fire(id);
    await sleep(250);
    need((await g.text('notice').catch(() => '')).length > 5, `${name}: кнопка ${id} без отклика`);
  }
  await g.click('speed-0');
  await sleep(300);
  const c1 = await g.text('clock');
  await sleep(700);
  need(c1 === (await g.text('clock')), `${name}: пауза не останавливает часы`);
  await g.close();

  // Игрок
  g = await open(name, vp);
  await g.click('mode-player');
  await sleep(500);
  await g.shot('levels');
  await g.click('level-normal');
  await sleep(1200);
  await g.click('round-start');
  await sleep(600);
  await g.click('btn-quote');
  await g.click('btn-follow');
  await sleep(FULL ? 303_000 : 30_000);
  if (!FULL) {
    await g.shot('player');
    report[`${name} игрок, 30 с`] = await g.text('pnl');
    await g.click('btn-flatten');
    await sleep(300);
    if (!(await g.visible('btn-finish'))) await g.click('tab-detail');
    await g.click('btn-finish');
  }
  await g.page.waitForSelector(g.T('debrief'), { visible: true, timeout: 8000 });
  await sleep(600);
  await g.shot('debrief');
  report[`${name} разбор`] = { pnl: await g.text('debrief-pnl'), advice: await g.text('debrief-advice') };
  await g.click('debrief-again');
  await sleep(800);
  need(await g.visible('round-start'), `${name}: «Ещё раз» не начал новый раунд`);
  await g.close();

  // Эволюция
  g = await open(name, vp);
  await g.click('mode-evolution');
  await sleep(24_000);
  await g.shot('evolution');
  await g.close();

  // Реплей
  g = await open(name, vp);
  await g.click('mode-replay');
  await sleep(700);
  await g.shot('replay-pick');
  await g.click('story-btc-march-2020');
  await sleep(2000);
  need(/Реальная история/i.test(await g.text('data-badge')), `${name}: нет плашки «Реальная история»`);
  await g.click('side-buy');
  await g.click('share-50');
  await g.click('btn-order');
  await sleep(500);
  await g.click('speed-20');
  await sleep(9000);
  await g.shot('replay');
  await sleep(25_000);
  await g.page.waitForSelector(g.T('replay-result'), { visible: true, timeout: 15_000 });
  await sleep(500);
  await g.shot('replay-end');
  await g.close();

  await interfaceTour({ name, mobile, need, report, open: () => open(name, vp) });
  await careerTour({ name, mobile, need, report, open: () => open(name, vp) });
}

await browser.close();
console.log(JSON.stringify(report, null, 1));
console.log(problems.length ? `ПРОБЛЕМЫ:\n${problems.join('\n')}` : 'Проблем не найдено');
process.exit(problems.length ? 1 : 0);
