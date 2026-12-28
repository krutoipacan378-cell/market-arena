/** Стенд графика: выдуманный ряд цен подаётся вручную, чтобы проверять жесты по точным числам. В сборку игры не входит. */
import '../src/styles/tokens.css';
import '../src/styles/controls.css';
import '../src/styles/layout.css';
import '../src/styles/panels.css';
import { Rng } from '../src/core/rng';
import { PriceChart } from '../src/ui/chart/price-chart';
import { Market } from '../src/ui/market';
import { applyTheme } from '../src/ui/theme';
import type { ActiveEvent, Bar, FrameMsg, InitMsg, NewsItem, PlayerFill, PlayerOrder } from '../src/worker/protocol';

const rng = new Rng('chart');
const market = new Market();
let price = 10_000;
let next = 0;

function bar(): Bar {
  const open = price;
  let high = open;
  let low = open;
  for (let i = 0; i < 6; i++) {
    price = Math.max(200, Math.round(price + (rng.next() - 0.5) * 14 + (10_000 - price) * 0.0006));
    high = Math.max(high, price);
    low = Math.min(low, price);
  }
  const volume = Math.round(20 + rng.next() * 260);
  return { i: next++, open, high, low, close: price, volume, buyVolume: volume / 2 };
}

function begin(bars: number): void {
  price = 10_000;
  next = 0;
  const list = Array.from({ length: bars }, bar);
  market.begin({
    type: 'init', mode: 'god', real: false, seed: '1', scale: { price: 100, qty: 1 }, roster: [], bars: list, t0: next * 1000, takerPpm: 500, makerPpm: 100,
  } as InitMsg);
  chart.reset();
  push({});
}

let fills: PlayerFill[] = [];
/** Один кадр рынка: n закрытых баров и что ещё случилось. */
function push(o: { bars?: number; news?: NewsItem[]; started?: ActiveEvent[]; fills?: PlayerFill[]; orders?: PlayerOrder[] }): void {
  const closed = Array.from({ length: o.bars ?? 0 }, bar);
  const current: Bar = { i: next, open: price, high: price, low: price, close: price, volume: 5, buyVolume: 2 };
  if (o.fills) fills = [...o.fills, ...fills];
  market.push({
    type: 'frame', now: next * 1000, last: price, closed, current, trades: [], news: o.news ?? [], started: o.started ?? [], events: [],
    ...(o.fills || o.orders ? { player: { fills, fillCount: fills.length, orders: o.orders ?? [] } } : {}),
  } as unknown as FrameMsg);
  chart.invalidate();
}

async function replay(file: string): Promise<void> {
  const r = (await (await fetch(`/data/${file}`)).json()) as { meta?: InitMsg['history']; rows: number[][] };
  const list = (await (await fetch('/data/index.json')).json()) as NonNullable<InitMsg['history']>[];
  const history = list.find((x) => x.file === file)!;
  const bars = r.rows.map((q, i) => ({ i, open: q[1]!, high: q[2]!, low: q[3]!, close: q[4]!, volume: q[5]!, buyVolume: 0 }));
  market.begin({
    type: 'init', mode: 'replay', real: true, seed: '1', scale: { price: 100, qty: history.lotsPerCoin }, roster: [], bars, t0: 0, takerPpm: 1000, makerPpm: 200, history,
    times: r.rows.map((q) => q[0]!),
  } as InitMsg);
  chart.reset();
}

const chart = new PriceChart(market);
document.querySelector('#box')!.append(chart.el);
begin(600);

const cost: number[] = [];
const loop = (): void => {
  requestAnimationFrame(loop);
  const t = performance.now();
  chart.draw();
  const d = performance.now() - t;
  if (d > 0.02) cost.push(d);
  if (cost.length > 2000) cost.splice(0, 1000);
};
loop();
Object.assign(window, { chart, market, begin, push, replay, applyTheme, cost });
