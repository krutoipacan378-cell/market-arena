/// <reference lib="webworker" />
import type { FromWorker, Incoming, Outgoing, Speed, ToWorker } from './protocol';
import { DeskSession } from './desk-session';
import { type HistoryFile, LiveSession, ReplaySession, type Session } from './sessions';

declare const self: DedicatedWorkerGlobalScope;

const FRAME_MS = 80;
const RICH_EVERY = 6;
/** Сколько времени за один проход можно тратить на симуляцию, чтобы не копить отставание. */
const BUDGET_MS = 40;

let session: Session | null = null;
let speed: Speed = 1;
let last = performance.now();
let debt = 0;
let lastFrame = 0;
let frames = 0;
let dirty = false;
let request = 0;

const send = (m: FromWorker): void => {
  const out: Incoming = { run: request, msg: m };
  if (m.type === 'frame') self.postMessage(out, [m.bots.buffer]);
  else self.postMessage(out);
};

const fail = (e: unknown): void => {
  session = null;
  send({ type: 'error', text: e instanceof Error ? e.message : String(e) });
};

function begin(s: Session): void {
  session = s;
  debt = 0;
  frames = 0;
  last = performance.now();
  send(s.init());
  const evo = s instanceof LiveSession ? s.evolutionState() : null;
  if (evo) send(evo);
  dirty = true;
}

async function start(m: Extract<ToWorker, { type: 'start' }>, mine: number): Promise<void> {
  request = mine;
  session = null;
  speed = 1;
  if (m.mode === 'desk') {
    begin(new DeskSession(m.seed, send, m.bonds));
    return;
  }
  if (m.mode !== 'replay') {
    begin(new LiveSession(m.mode, m.seed, m.mode === 'player' ? m.level : 'normal', send, m.mode === 'god' ? { twin: m.twin, scenario: m.scenario } : m.mode === 'player' ? { round: m.round } : {}));
    return;
  }
  const res = await fetch(m.url);
  if (!res.ok) throw new Error(`Файл истории не загрузился (${res.status})`);
  const file = (await res.json()) as HistoryFile;
  // Пока файл грузился, игрок мог открыть другой режим.
  if (mine !== request) return;
  begin(new ReplaySession(file, m.seed, send));
}

self.onmessage = (e: MessageEvent<Outgoing>): void => {
  const { run, msg: m } = e.data;
  if (m.type === 'start') {
    start(m, run).catch((err: unknown) => {
      // Файл прошлого запуска не загрузился, а игрок уже в другом режиме.
      if (run === request) fail(err);
    });
    return;
  }
  if (m.type === 'speed') {
    speed = m.value;
    debt = 0;
    last = performance.now();
    dirty = true;
    return;
  }
  if (m.type === 'stop') {
    request = run;
    session = null;
    return;
  }
  try {
    session?.handle(m);
    dirty = true;
  } catch (err) {
    fail(err);
  }
};

setInterval(() => {
  const now = performance.now();
  const dt = Math.min(250, now - last);
  last = now;
  if (!session) return;
  try {
    if (speed > 0 && !session.finished) {
      debt += dt * speed;
      const until = now + BUDGET_MS;
      while (debt >= session.stepMs && !session.finished) {
        session.step();
        debt -= session.stepMs;
        dirty = true;
        if (performance.now() > until) {
          debt = 0;
          break;
        }
      }
    }
    if (dirty && now - lastFrame >= FRAME_MS - 4) {
      lastFrame = now;
      dirty = false;
      send(session.frame(speed, frames++ % RICH_EVERY === 0 || speed === 0));
    }
  } catch (err) {
    fail(err);
  }
}, 20);
