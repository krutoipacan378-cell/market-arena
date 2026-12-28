import '../src/styles/tokens.css';
import '../src/styles/controls.css';
import '../src/styles/screens.css';
import '../src/styles/career.css';
import { Profile } from '../src/game/profile';
import { drawCard } from '../src/ui/career/card';
import { roundStats, verdict } from '../src/ui/career/results';
import { RoundReplay } from '../src/ui/career/round-replay';
import { type CareerTab, openCareer } from '../src/ui/career/screen';
import { Fmt } from '../src/ui/format';
import { sheet } from '../src/ui/screens/dialog';
import { applyTheme, type ThemeId } from '../src/ui/theme';
import { DECENT, NAIVE, play } from '../tests/tools/play';

// Стенд: ?view=career|boss|daily|awards|debrief|card&theme=paper. Разбор настоящий, его сыграл скрипт.
const q = new URLSearchParams(location.search);
applyTheme((q.get('theme') as ThemeId | null) ?? 'graphite');
const profile = new Profile(null);
const fmt = new Fmt({ price: 100, qty: 1 });
const view = q.get('view') ?? 'career';
const first = play('career-1', 'p0', NAIVE);
const out1 = profile.finishRound(first, null);
if (view === 'debrief' || view === 'card') {
  const d = play(q.get('round') ?? 'career-7', q.get('seed') ?? 'p1', DECENT);
  const out = profile.finishRound(d, null);
  if (view === 'card') document.body.append(drawCard(d, fmt, 'Риск-менеджер: Пережить обвал', '2026-12-24'));
  else {
    const s = sheet({ id: 'debrief', title: 'Разбор раунда', wide: true });
    const rr = new RoundReplay(d, fmt);
    const v = verdict(d, out.unlocked.length > 0 ? out : out1);
    if (v) s.body.append(v);
    s.body.append(roundStats(d, fmt));
    const box = document.createElement('section');
    box.className = 'wide';
    box.append(rr.el);
    s.body.append(box);
    Object.assign(window, { rr });
  }
} else openCareer(profile, (id) => (document.title = id), view as CareerTab);
