/** Стенд 3D-сцены на настоящем воркере: погода, события и зрители такие же, как в игре. В сборку не входит. */
import '../src/styles/tokens.css';
import { ArenaScene, type Quality } from '../src/render/scene';
import { applyTheme, type ThemeId } from '../src/ui/theme';
import { SimClient } from '../src/worker/client';
import type { EventId, FrameMsg, RosterItem, Speed, ToWorker, Weather } from '../src/worker/protocol';

const q = new URLSearchParams(location.search);
applyTheme((q.get('theme') as ThemeId | null) ?? 'graphite');
const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
const scene = new ArenaScene(canvas, {
  quality: (q.get('quality') as Quality | null) ?? 'auto',
  ...(q.has('calm') ? { reducedMotion: true } : {}),
});
const client = new SimClient();
let roster: readonly RosterItem[] = [];
let weather: Weather | null = null;
let bankrupt: number[] | null = null;
let frame: FrameMsg | null = null;
let frames = 0;
client.on((m) => {
  if (m.type === 'init') {
    roster = m.roster;
    scene.setScale(m.scale);
    scene.setRoster(m.roster);
  } else if (m.type === 'roster') {
    roster = m.roster;
    scene.setRoster(m.roster);
  } else if (m.type === 'frame') {
    frame = { ...m, ...(weather ? { weather } : {}), ...(bankrupt ? { bankrupt } : {}) };
    frames++;
    scene.update(frame);
  } else if (m.type === 'error') console.error('воркер:', m.text);
});
const start = (mode: string, round?: string): void => {
  const seed = q.get('seed') ?? 'arena';
  const m: ToWorker =
    mode === 'player' ? { type: 'start', mode, seed, level: 'normal', ...(round ? { round } : {}) }
    : mode === 'replay' ? { type: 'start', mode, seed, url: new URL('../data/btc-march-2020.json', location.href).href }
    : mode === 'evolution' ? { type: 'start', mode, seed }
    : { type: 'start', mode: 'god', seed };
  client.send(m);
  client.send({ type: 'speed', value: Number(q.get('speed') ?? 1) as Speed });
};
start(q.get('mode') ?? 'god', q.get('round') ?? undefined);
scene.onPick((id) => {
  dev.picked = id;
  scene.setSelected(id);
});
scene.start();

const dev = {
  scene, client, start,
  picked: undefined as number | null | undefined,
  get roster() { return roster; },
  get frame() { return frame; },
  get frames() { return frames; },
  theme: (t: ThemeId) => { applyTheme(t); scene.setTheme(); },
  event: (type: EventId, power = 1, seconds?: number) => client.send({ type: 'event', event: { type, power, ...(seconds ? { seconds } : {}) } }),
  mix: (mix: Record<string, number>) => client.send({ type: 'mix', mix }),
  /** Только для стенда: показать погоду или банкротов, не дожидаясь их на рынке. */
  weather: (kind: Weather['kind'] | null, level = 1) => { weather = kind ? { kind, level } : null; },
  bust: (ids: number[] | null) => { bankrupt = ids; },
  speed: (value: Speed) => client.send({ type: 'speed', value }),
  insets: (top: number, right: number, bottom: number, left: number) => scene.setInsets({ top, right, bottom, left }),
  /** Время кадра вместе с GPU: readPixels заставляет дождаться отрисовки. */
  bench: (n = 200) => {
    const gl = canvas.getContext('webgl2')!;
    const px = new Uint8Array(4);
    const cpu: number[] = [];
    const all: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = performance.now();
      scene.renderFrame(1 / 60);
      const b = performance.now();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      cpu.push(b - a);
      all.push(performance.now() - a);
    }
    const med = (v: number[], p: number) => +[...v].sort((x, y) => x - y)[Math.floor(v.length * p)]!.toFixed(2);
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      cpuMedian: med(cpu, 0.5), cpuP95: med(cpu, 0.95), fullMedian: med(all, 0.5), fullP95: med(all, 0.95),
      gpu: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '?', ...scene.stats(),
    };
  },
};
(window as unknown as { __dev: typeof dev }).__dev = dev;
