// 20 минут работы: память страницы и воркера, FPS, ошибки. Запуск: node scripts/endurance.mjs [минут] (нужен npm run preview)
import { writeFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const URL_ = process.env.ARENA_URL ?? 'http://localhost:4180/';
const MIN = Number(process.argv[2] ?? 20);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--js-flags=--expose-gc'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.evaluateOnNewDocument(() => {
  localStorage.setItem('market-arena:v1', JSON.stringify({ settings: { quality: 'medium', theme: 'graphite', sound: false, calm: false, fps: false }, taught: true }));
});
await page.goto(URL_);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (id) => page.evaluate((id) => (document.querySelector(`[data-testid="${id}"]`)?.click(), !!document.querySelector(`[data-testid="${id}"]`)), id);
await wait(2000);
await click('mode-god');
await wait(1500);
const cdp = await page.createCDPSession();
const heap = async () => {
  await page.evaluate(() => globalThis.gc?.());
  const main = (await cdp.send('Runtime.getHeapUsage')).usedSize / 1e6;
  let worker = 0;
  for (const w of page.workers()) {
    await w.evaluate(() => void globalThis.gc?.());
    worker += (await w.client.send('Runtime.getHeapUsage')).usedSize / 1e6;
  }
  const { metrics } = await cdp.send('Performance.getMetrics');
  const get = (n) => metrics.find((m) => m.name === n)?.value ?? 0;
  return { main: +main.toFixed(1), worker: +worker.toFixed(1), nodes: get('Nodes'), listeners: get('JSEventListeners') };
};
await cdp.send('Performance.enable');
const fps = () =>
  page.evaluate(
    () =>
      new Promise((ok) => {
        const d = [];
        let last = performance.now();
        const t0 = last;
        const f = (now) => {
          d.push(now - last);
          last = now;
          if (now - t0 < 4000) requestAnimationFrame(f);
          else {
            d.sort((a, b) => a - b);
            ok({ fps: Math.round((1000 * d.length) / d.reduce((a, b) => a + b, 0)), p95: +d[Math.floor(d.length * 0.95)].toFixed(1) });
          }
        };
        requestAnimationFrame(f);
      }),
  );
const EVENTS = ['crash', 'bubble', 'aliens', 'hackers', 'newbies', 'whale-buy', 'pump-dump', 'drought', 'bankruptcy', 'full-moon', 'recession', 'stimulus'];
const LABS = ['book', 'city', 'galaxy', 'vol', 'map', 'flow'];
const rows = [];
const t0 = Date.now();
let k = 0;
while (Date.now() - t0 < MIN * 60_000) {
  const speed = [1, 5, 20][k % 3];
  await click(`speed-${speed}`);
  // Любое событие запускается через список: кнопок скрытой категории на экране нет.
  const fired = await page.evaluate((id) => {
    const s = document.querySelector('[data-testid="god-pick"]');
    const go = document.querySelector('[data-testid="god-run"]');
    if (!s || !go) return false;
    s.value = id;
    s.dispatchEvent(new Event('change', { bubbles: true }));
    s.dispatchEvent(new Event('input', { bubbles: true }));
    go.click();
    return s.value === id;
  }, EVENTS[k % EVENTS.length]);
  if (!fired) errors.push(`событие ${EVENTS[k % EVENTS.length]} не запустилось`);
  const arena = await fps();
  await click('btn-lab');
  await wait(1200);
  await click(`lab-tab-${LABS[k % LABS.length]}`);
  await wait(1200);
  const lab = await fps();
  await click('btn-arena').then((ok) => ok || click('btn-lab'));
  await wait(16_000);
  const row = { min: +((Date.now() - t0) / 60_000).toFixed(1), speed, arena, lab, labTab: LABS[k % LABS.length], ...(await heap()) };
  rows.push(row);
  console.log(JSON.stringify(row));
  k++;
}
console.log('Ошибки:', errors.length ? errors : 'нет');
writeFileSync('.shots/endurance.json', JSON.stringify({ rows, errors }, null, 1));
await browser.close();
