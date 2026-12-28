// Скачивает историю BTC и ETH из публичного API Binance (без ключа) в public/data.
// Запуск: npm run data
import { mkdir, writeFile } from 'node:fs/promises';

const API = 'https://api.binance.com/api/v3/klines';
const STEP = { '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 };
const COINS = [
  { symbol: 'BTCUSDT', id: 'btc', lotsPerCoin: 1000 },
  { symbol: 'ETHUSDT', id: 'eth', lotsPerCoin: 100 },
];
const EPISODES = [
  { id: 'march-2020', title: 'Обвал марта 2020', interval: '15m', from: '2020-03-06', to: '2020-03-20' },
  { id: 'bull-2020', title: 'Большой рост 2020–2021', interval: '4h', from: '2020-10-01', to: '2021-03-01' },
  { id: 'may-2021', title: 'Обвал мая 2021', interval: '1h', from: '2021-04-20', to: '2021-06-10' },
  { id: 'ftx-2022', title: 'Крах FTX, ноябрь 2022', interval: '15m', from: '2022-11-03', to: '2022-11-17' },
  { id: 'daily', title: 'Вся история по дням', interval: '1d', from: '2017-08-17', to: '2026-12-01' },
];

const out = new URL('../public/data/', import.meta.url);
await mkdir(out, { recursive: true });
const index = [];

for (const coin of COINS) {
  for (const ep of EPISODES) {
    const start = Date.parse(`${ep.from}T00:00:00Z`);
    const end = Date.parse(`${ep.to}T00:00:00Z`);
    const step = STEP[ep.interval];
    const rows = [];
    for (let t = start; t < end; ) {
      const url = `${API}?symbol=${coin.symbol}&interval=${ep.interval}&startTime=${t}&endTime=${end - 1}&limit=1000`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      const part = await res.json();
      if (part.length === 0) break;
      for (const k of part) {
        const cents = [k[1], k[2], k[3], k[4]].map((v) => Math.round(Number(v) * 100));
        rows.push([k[0] / 1000, ...cents, Math.round(Number(k[5]) * coin.lotsPerCoin), Math.round(Number(k[9]) * coin.lotsPerCoin)]);
      }
      t = part.at(-1)[0] + step;
    }
    let gaps = 0;
    for (let i = 1; i < rows.length; i++) {
      if (rows[i][0] <= rows[i - 1][0]) throw new Error('Свечи не по порядку');
      gaps += (rows[i][0] - rows[i - 1][0]) / (step / 1000) - 1;
    }
    for (const [, o, h, l, c] of rows) if (l > Math.min(o, c) || h < Math.max(o, c) || l <= 0) throw new Error('Битая свеча');
    const file = `${coin.id}-${ep.id}.json`;
    const meta = {
      file,
      coin: coin.id.toUpperCase(),
      symbol: coin.symbol,
      episode: ep.id,
      title: ep.title,
      interval: ep.interval,
      from: new Date(rows[0][0] * 1000).toISOString(),
      to: new Date(rows.at(-1)[0] * 1000).toISOString(),
      candles: rows.length,
      gaps,
      lotsPerCoin: coin.lotsPerCoin,
      source: 'Binance, публичный API /api/v3/klines',
      downloaded: new Date().toISOString().slice(0, 10),
    };
    await writeFile(new URL(file, out), JSON.stringify({ ...meta, columns: ['unix', 'open¢', 'high¢', 'low¢', 'close¢', 'volumeLots', 'buyVolumeLots'], rows }));
    index.push(meta);
    console.log(file, rows.length, 'свечей, пропусков', gaps, 'мин', Math.min(...rows.map((r) => r[3])) / 100, 'макс', Math.max(...rows.map((r) => r[2])) / 100);
  }
}
await writeFile(new URL('index.json', out), JSON.stringify(index, null, 1));
