/** Картинка канала: студия с ведущей и аналитиками и репортёр у биржи. Плоский рисунок, весь в SVG. */
const NS = 'http://www.w3.org/2000/svg';
type Attrs = Readonly<Record<string, string | number>>;

export function s(tag: string, a: Attrs = {}, ...kids: (SVGElement | null)[]): SVGElement {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(a)) el.setAttribute(k, String(v));
  for (const k of kids) if (k) el.append(k);
  return el;
}

interface Look {
  readonly skin: string;
  readonly shade: string;
  readonly hair: string;
  readonly suit: string;
  readonly shirt: string;
  readonly tie?: string;
  readonly cut: 'bob' | 'short' | 'bun' | 'bald';
  readonly glasses?: boolean;
  readonly beard?: boolean;
}

export interface Person {
  readonly el: SVGElement;
  talk(on: boolean): void;
}

/** Человек по пояс: начало координат — низ шеи, высота головы около 34. */
export function person(x: number, y: number, k: number, l: Look): Person {
  const hair: Record<Look['cut'], SVGElement[]> = {
    bob: [s('path', { d: 'M-18 -16C-20 -46 20 -46 18 -16C18 -6 16 -2 13 0L11 -22C4 -28 -6 -27 -11 -23L-13 0C-16 -2 -18 -6 -18 -16Z', fill: l.hair })],
    bun: [s('circle', { cx: 0, cy: -43, r: 7, fill: l.hair }), s('path', { d: 'M-15 -20C-17 -43 17 -43 15 -20C10 -30 -8 -31 -15 -20Z', fill: l.hair })],
    short: [s('path', { d: 'M-15 -18C-18 -44 18 -46 15 -18L13 -24C8 -32 -6 -33 -12 -26Z', fill: l.hair })],
    bald: [s('path', { d: 'M-15 -18C-16 -24 -15 -28 -13 -30L-12 -20ZM15 -18C16 -24 15 -28 13 -30L12 -20Z', fill: l.hair })],
  };
  const mouth = s('ellipse', { class: 'tv__mouth', cx: 0, cy: -8, rx: 4, ry: 1.1, fill: '#7a3030' });
  const eyes = s('g', { class: 'tv__eyes' }, s('ellipse', { cx: -5.5, cy: -18, rx: 1.5, ry: 2, fill: '#20242b' }), s('ellipse', { cx: 5.5, cy: -18, rx: 1.5, ry: 2, fill: '#20242b' }));
  const head = s(
    'g',
    { class: 'tv__head' },
    l.cut === 'bob' ? s('path', { d: 'M-18 -18C-20 -46 20 -46 18 -18L16 4H-16Z', fill: l.hair }) : null,
    s('path', { d: 'M-5 -8H5V5H-5Z', fill: l.shade }),
    s('path', { d: 'M-14 -22C-14 -40 14 -40 14 -22C14 -8 7 0 0 0C-7 0 -14 -8 -14 -22Z', fill: l.skin }),
    l.beard ? s('path', { d: 'M-13 -15C-12 -4 -6 1 0 1C6 1 12 -4 13 -15C9 -10 5 -12 0 -12C-5 -12 -9 -10 -13 -15Z', fill: l.hair }) : null,
    ...hair[l.cut],
    s('path', { d: 'M-8.5 -23H-3M3 -23H8.5', stroke: l.hair, 'stroke-width': 1.3, 'stroke-linecap': 'round', fill: 'none' }),
    eyes,
    l.glasses ? s('path', { d: 'M-10 -21H-2V-14.5H-10ZM2 -21H10V-14.5H2ZM-2 -19H2', stroke: '#2a2f38', 'stroke-width': 1.1, fill: 'none' }) : null,
    s('path', { d: 'M0 -17L-1.6 -12.5H1', stroke: l.shade, 'stroke-width': 1.1, fill: 'none', 'stroke-linecap': 'round' }),
    mouth,
  );
  const el = s(
    'g',
    { class: 'tv__person', transform: `translate(${x} ${y}) scale(${k})` },
    s('path', { d: 'M-32 60C-34 22 -28 10 -10 4H10C28 10 34 22 32 60Z', fill: l.suit }),
    s('path', { d: 'M-8 3L0 26L8 3Z', fill: l.shirt }),
    l.tie ? s('path', { d: 'M-2.4 7H2.4L3.6 24L0 29L-3.6 24Z', fill: l.tie }) : null,
    s('path', { d: 'M-10 4L-14 12L-1 34L-8 4ZM10 4L14 12L1 34L8 4Z', fill: l.suit, stroke: 'rgb(0 0 0 / 0.28)', 'stroke-width': 0.8 }),
    head,
  );
  return { el, talk: (on) => el.classList.toggle('tv__person--talks', on) };
}

export interface Studio {
  readonly el: SVGSVGElement;
  readonly people: { readonly anchor: Person; readonly field: Person; readonly macro: Person; readonly quant: Person };
  readonly inside: SVGElement;
  readonly outside: SVGElement;
  /** Экран за спиной ведущей: линия настоящей цены. */
  readonly line: SVGElement;
  readonly area: SVGElement;
  readonly rain: SVGElement;
}

/** Экран за ведущей в координатах картинки. */
export const WALL = { x: 104, y: 16, w: 112, h: 58 } as const;

export function studio(): Studio {
  const anchor = person(76, 106, 1.12, { skin: '#e8b897', shade: '#c98f6d', hair: '#5a2f22', suit: '#8f2738', shirt: '#f3ece4', cut: 'bob' });
  const macro = person(214, 112, 0.92, { skin: '#d9a27c', shade: '#b67d58', hair: '#20222a', suit: '#24476b', shirt: '#eef2f5', cut: 'bun', glasses: true });
  const quant = person(272, 112, 0.94, { skin: '#c68a63', shade: '#9f6844', hair: '#3a3433', suit: '#3b3f4a', shirt: '#d7e0ea', tie: '#c69a3a', cut: 'bald', beard: true });
  const field = person(118, 122, 1.5, { skin: '#e2b08c', shade: '#bd8560', hair: '#8a5a2c', suit: '#35506a', shirt: '#f1efe9', tie: '#a8443c', cut: 'short' });

  const line = s('polyline', { fill: 'none', stroke: '#7cc4ff', 'stroke-width': 1.8, 'stroke-linejoin': 'round' });
  const area = s('polygon', { fill: '#7cc4ff', 'fill-opacity': 0.16 });
  const rows = (x: number, y: number, w: number, h: number, dx: number, dy: number, fill: string): SVGElement => {
    let d = '';
    for (let a = x; a < x + w; a += dx) for (let b = y; b < y + h; b += dy) if ((Math.round(a) * 7 + Math.round(b) * 13) % 5 !== 0) d += `M${a} ${b}h2v2.4h-2z`;
    return s('path', { d, fill });
  };
  const laptop = (x: number): SVGElement => s('g', {}, s('path', { d: `M${x - 15} 128h30l2.5 15h-35z`, fill: '#aab4c0' }), s('circle', { cx: x, cy: 135, r: 2, fill: '#dfe5ec' }));
  const inside = s(
    'g',
    {},
    s('rect', { width: 320, height: 180, fill: '#0e2036' }),
    // Город за стеклом
    s('path', { d: 'M0 96V58h14V40h16v22h10V30h18v34h12V48h14v48zM226 96V44h12V26h16v30h12V38h18v26h10V50h26v46z', fill: '#17324f' }),
    rows(3, 60, 92, 34, 6, 7, '#e6c069'),
    rows(228, 46, 90, 46, 6, 7, '#e6c069'),
    s('path', { d: 'M0 96H320V116H0Z', fill: '#132a44' }),
    s('path', { d: 'M100 0V96M220 0V96', stroke: '#28486a', 'stroke-width': 3 }),
    // Экран с ценой
    s('rect', { x: WALL.x - 4, y: WALL.y - 4, width: WALL.w + 8, height: WALL.h + 8, rx: 2, fill: '#2b4b6d' }),
    s('rect', { x: WALL.x, y: WALL.y, width: WALL.w, height: WALL.h, fill: '#07131f' }),
    s('path', { d: [1, 2, 3].map((i) => `M${WALL.x} ${WALL.y + (WALL.h * i) / 4}h${WALL.w}`).join(''), stroke: '#1d3650', 'stroke-width': 0.7 }),
    area,
    line,
    // Софиты
    s('path', { d: 'M40 0L20 96H96L56 0ZM264 0L232 96H312L280 0Z', fill: '#fff', 'fill-opacity': 0.045 }),
    macro.el,
    quant.el,
    anchor.el,
    // Стол
    s('path', { d: 'M14 142C60 130 270 130 316 142V180H14Z', fill: '#1a3350' }),
    s('path', { d: 'M14 142C60 130 270 130 316 142L312 147C268 136 62 136 18 147Z', fill: '#d9e2ec' }),
    s('path', { d: 'M30 160H300', stroke: '#c8364a', 'stroke-width': 3 }),
    laptop(214),
    laptop(272),
    s('path', { d: 'M58 131l28 -2 4 9 -30 2z', fill: '#f4f1ea' }),
    s('path', { d: 'M108 126h7v10h-7zM115 128c4 0 4 6 0 6', fill: '#f4f1ea', stroke: '#c9c2b4', 'stroke-width': 0.8 }),
  );

  const column = (x: number): SVGElement => s('g', {}, s('rect', { x, y: 62, width: 11, height: 66, fill: '#cfc7b6' }), s('rect', { x: x + 7, y: 62, width: 4, height: 66, fill: '#a9a08d' }), s('rect', { x: x - 2, y: 58, width: 15, height: 4, fill: '#ded7c8' }));
  let drops = '';
  for (let i = 0; i < 46; i++) drops += `M${(i * 53) % 330} ${(i * 37) % 190}l-3 9`;
  const rain = s('path', { class: 'tv__rain', d: drops, stroke: '#cfe0f0', 'stroke-width': 0.9, 'stroke-opacity': 0.55, fill: 'none' });
  const outside = s(
    'g',
    {},
    s('rect', { class: 'tv__sky', width: 320, height: 180, fill: '#6f8fae' }),
    s('path', { d: 'M0 128V70h20V50h26v78zM274 128V44h22v20h24v64z', fill: '#4f6a86' }),
    rows(4, 74, 38, 50, 7, 8, '#dbe6ef'),
    rows(278, 50, 38, 70, 7, 8, '#dbe6ef'),
    s('path', { d: 'M130 54L212 26L294 54Z', fill: '#d8d0bf' }),
    s('path', { d: 'M146 51L212 30L278 51Z', fill: '#b9b09d' }),
    s('rect', { x: 130, y: 54, width: 164, height: 6, fill: '#ece6d9' }),
    s('rect', { x: 138, y: 60, width: 148, height: 70, fill: '#8d8574' }),
    ...[142, 166, 190, 214, 238, 262].map(column),
    s('path', { d: 'M122 128H302V134H122ZM114 134H310V141H114Z', fill: '#c4bcaa' }),
    s('path', { d: 'M212 26V6', stroke: '#e8e2d5', 'stroke-width': 1.6 }),
    s('path', { class: 'tv__flag', d: 'M212 6C220 3 226 10 236 6V17C226 21 220 14 212 17Z', fill: '#c8364a' }),
    s('path', { d: 'M0 141H320V180H0Z', fill: '#59636c' }),
    s('g', { class: 'tv__walk' }, s('path', { d: 'M250 120c3 0 5 2 5 5v12h-3v14h-4v-14h-3v-12c0 -3 2 -5 5 -5z', fill: '#2f3a45' }), s('circle', { cx: 250, cy: 115, r: 4, fill: '#caa184' })),
    rain,
    field.el,
    // Микрофон с кубиком канала
    s('path', { d: 'M146 180L133 146', stroke: '#20262d', 'stroke-width': 5, 'stroke-linecap': 'round' }),
    s('rect', { x: 125, y: 136, width: 14, height: 11, rx: 1.5, fill: '#c8364a', transform: 'rotate(-20 132 141)' }),
    s('circle', { cx: 128, cy: 132, r: 6, fill: '#2a3038' }),
    s('path', { d: 'M150 184c-8 -12 -14 -14 -14 -20c0 -5 8 -6 12 0l14 20z', fill: '#e2b08c' }),
  );
  outside.style.display = 'none';
  const el = s('svg', { class: 'tv__pic', viewBox: '0 0 320 180', preserveAspectRatio: 'xMidYMid slice', 'aria-hidden': 'true' }, inside, outside) as SVGSVGElement;
  return { el, people: { anchor, field, macro, quant }, inside, outside, line, area, rain };
}
