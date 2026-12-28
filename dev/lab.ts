/** Стенд 3D-лаборатории на настоящем воркере: те же данные, что в игре. В сборку не входит. */
import '../src/styles/tokens.css';
import { Lab } from '../src/lab/lab';
import { Market } from '../src/ui/market';
import { applyTheme, type ThemeId } from '../src/ui/theme';
import { SimClient } from '../src/worker/client';
import type { FrameMsg, Speed, ToWorker } from '../src/worker/protocol';

const q = new URLSearchParams(location.search);
applyTheme((q.get('theme') as ThemeId | null) ?? 'graphite');

const market = new Market();
const client = new SimClient();
const lab = new Lab(market, (m) => client.send(m));
document.querySelector('#app')!.append(lab.el);

let bankrupt: number[] | null = null;
client.on((m) => {
  if (m.type === 'init') {
    market.begin(m);
    lab.reset();
  } else if (m.type === 'frame') {
    const f: FrameMsg = bankrupt ? { ...m, bankrupt } : m;
    market.push(f);
    lab.frame(f);
  } else if (m.type === 'roster') {
    for (const r of m.roster) market.names.set(r.id, r);
  } else if (m.type === 'error') console.error('воркер:', m.text);
});

const start = (mode: string): void => {
  const seed = q.get('seed') ?? 'lab';
  const m: ToWorker =
    mode === 'player' ? { type: 'start', mode, seed, level: 'normal' }
    : mode === 'replay' ? { type: 'start', mode, seed, url: new URL('../data/btc-march-2020.json', location.href).href }
    : { type: 'start', mode: 'god', seed };
  client.send(m);
  client.send({ type: 'speed', value: Number(q.get('speed') ?? 1) as Speed });
};
if (q.has('calm')) lab.setCalm(true);
if (q.has('quality')) lab.setQuality(q.get('quality') as 'high');
start(q.get('mode') ?? 'god');
if (!q.has('hidden')) lab.show();
const tab = q.get('tab');
if (tab) lab.open(tab as 'book');

const dev = {
  lab, market, client, start,
  theme: (t: ThemeId) => { applyTheme(t); lab.themeChanged(); },
  /** Только для стенда: проверить обрушение, не дожидаясь настоящего банкротства. */
  bust: (ids: number[] | null) => { bankrupt = ids; },
};
(window as unknown as { __lab: typeof dev }).__lab = dev;
