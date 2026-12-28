import { FX_GLSL } from './fx';
import { HEIGHT_GLSL, R_IN, R_OUT, R_RIM } from './layout';

/*
 * Все цвета задаются сразу в экранном sRGB: сцена обязана точно совпадать с фоном интерфейса.
 * Смешивание везде с предумноженной альфой: ядро перекрывает, ореол складывается.
 */

const f = (v: number): string => v.toFixed(3);

const COMMON = /* glsl */ `
  uniform mat4 uVP;
  uniform vec2 uView;     // размер экрана, CSS px
  uniform float uStress;
  uniform float uTime;
  uniform float uRange;   // расстояние камеры до центра
  uniform vec3 uInk;
  uniform vec3 uEmber;
  uniform float uLit;     // 1 на светлой теме: свечения нет, цвет кроет
  uniform float uBreak;   // сбой биржи: пропадают куски
  uniform float uCold;    // торги остановлены
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
`;

/** Фон темы и пятно света под циферблатом: его цвет и силу задаёт погода рынка. */
export const BACK_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = position.xy; gl_Position = vec4(position.xy, 0.9999, 1.0); }
`;
export const BACK_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform vec2 uCenter;   // центр сцены, NDC
  uniform vec2 uPool;     // полуоси пятна, NDC
  uniform vec2 uView;
  uniform float uTime;
  uniform vec3 uBg;
  uniform vec3 uGlow;     // добавка света под циферблатом, может быть отрицательной
  uniform vec4 uAir;      // затемнение краёв, буря, луна, светлая тема
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float soft(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    vec2 p = (vUv - uCenter) / uPool;
    float d = dot(p, p);
    float pool = exp(-d * 1.5);
    vec3 c = uBg * (1.0 - uAir.x * smoothstep(0.2, 2.4, d));
    // Буря: по свету под циферблатом медленно ползут тени облаков.
    float cloud = 1.0;
    if (uAir.y > 0.01) cloud = 1.0 + uAir.y * (soft(p * 2.3 + vec2(uTime * 0.16, uTime * 0.05)) + 0.5 * soft(p * 5.1 - vec2(uTime * 0.22, 0.0)) - 0.75);
    c += uGlow * pool * cloud;
    if (uAir.z > 0.004) {
      // Луна висит за циферблатом и тянет за собой прилив.
      vec2 m = (vUv - uCenter - vec2(uPool.x * 0.42, uPool.y * 0.70)) * uView * 0.5;
      float R = min(uView.x, uView.y) * 0.085;
      float r = length(m) / R;
      float disc = 1.0 - smoothstep(1.0 - 1.5 / R, 1.0 + 1.5 / R, r);
      vec2 k = mat2(0.80, 0.60, -0.60, 0.80) * m / R;
      float seas = soft(k * 1.6 + 4.3 + 0.7 * soft(k * 2.9)) * 0.62 + soft(k.yx * 4.3 + 9.0) * 0.24 + soft(k * 9.0) * 0.14;
      vec3 face = mix(vec3(0.80, 0.79, 0.73), vec3(0.50, 0.50, 0.49), smoothstep(0.35, 0.75, seas));
      c = mix(c, uAir.w > 0.5 ? face * 0.92 : face * 0.74, disc * uAir.z);
      c += (1.0 - uAir.w) * vec3(0.10, 0.10, 0.09) * exp(-max(r - 1.0, 0.0) * 2.4) * (1.0 - disc) * uAir.z;
    }
    c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
    gl_FragColor = vec4(c, 1.0);
  }
`;

/**
 * Мембрана — циферблат, который цена продавливает: её высота в точке показывает,
 * сколько заработал бы тот, кто просто держал такую долю акций.
 */
export const DIAL_VERT = /* glsl */ `
  ${COMMON}
  ${HEIGHT_GLSL}
  ${FX_GLSL}
  uniform float uPriceRet;
  uniform float uRipple;
  varying vec2 vPolar;    // радиус, не нормированный угол
  varying vec2 vXZ;
  varying float vH;
  varying float vLift;
  varying float vDepth;
  void main() {
    float r = position.x;
    float a = position.z;
    float share = clamp((${f(R_OUT)} - r) / ${f(R_OUT - R_IN)}, 0.0, 1.0);
    float h = returnToHeight(share * uPriceRet);
    h += uRipple * sin(r * 1.9 - uTime * 5.2) * smoothstep(${f(R_RIM)}, ${f(R_IN)}, r);
    vec3 p = vec3(cos(a) * r, h, sin(a) * r);
    vLift = fxLift(p.xz, r, a);
    p.y += vLift;
    vPolar = vec2(r, a);
    vXZ = p.xz;
    vH = h;
    gl_Position = uVP * vec4(p, 1.0);
    vDepth = gl_Position.w;
  }
`;
export const DIAL_FRAG = /* glsl */ `
  ${COMMON}
  uniform sampler2D uSectors;
  uniform vec4 uSweep;    // угол луча новостей, сила, направление, сдвиг тонких колец
  uniform vec3 uSweepCol;
  uniform vec2 uSpiral;   // сила, фаза
  uniform float uMinor;   // яркость тонких колец
  varying vec2 vPolar;
  varying vec2 vXZ;
  varying float vH;
  varying float vLift;
  varying float vDepth;
  // Линия шириной w px. Сумма покрытия по строкам постоянна, поэтому пологие дуги не распадаются на штрихи.
  // d — изменение v на пиксель; считается от непрерывной величины, иначе рвётся на перескоке floor.
  float line(float v, float d, float w) {
    float k = max(w, 1.0);
    return clamp((k + 1.0) * 0.5 - abs(v) / d, 0.0, 1.0) * min(w, 1.0);
  }
  void main() {
    float r = vPolar.x;
    float share = (${f(R_OUT)} - r) / ${f(R_OUT - R_IN)};
    float a = atan(vXZ.y, vXZ.x) / 6.2831853;
    vec4 sec = texture2D(uSectors, vec2(a < 0.0 ? a + 1.0 : a, 0.5));
    float px = length(vec2(dFdx(share), dFdy(share)));
    // Кольца долей акций: 0, 25, 50, 75, 100 %; между ними — тонкие через 5 %.
    float q = share * 4.0;
    float major = line(q - floor(q + 0.5), px * 4.0, 1.0);
    // Инфляция: тонкие кольца уползают наружу, основные деления стоят.
    float m = share * 20.0 + uSweep.w;
    float minor = line(m - floor(m + 0.5), px * 20.0, 1.0) * smoothstep(0.5, 0.2, px * 20.0);
    float inside = step(-0.02, share) * step(share, 1.02);
    float edge = line(share, px, 1.6);
    float near = clamp(1.35 - 0.75 * (vDepth / uRange - 0.8) / 0.4, 0.35, 1.0);
    vec3 ink = mix(uInk, uEmber, uStress * (0.35 + 0.65 * smoothstep(${f(R_OUT)}, ${f(R_IN)}, r)));
    float crest = min(1.0, abs(vLift) * 1.1);
    float lines = inside * (major * (0.21 + 0.30 * crest) + minor * (uMinor + 0.16 * crest)) + edge * 0.16;
    float turn = a < 0.0 ? a + 1.0 : a;
    if (uSpiral.x > 0.004) {
      float s = share * 2.5 + turn * 3.0 - uSpiral.y;
      float ds = length(vec2(dFdx(share), dFdy(share))) * 2.5 + 0.02;
      lines += inside * uSpiral.x * mix(0.42, 0.20, uLit) * (1.0 - smoothstep(0.0, ds * 2.0, abs(s - floor(s + 0.5))));
    }
    // Сектор стратегии подкрашен едва заметно, чтобы группа читалась как область.
    float body = inside * sec.a;
    float slope = smoothstep(0.0, 3.0, abs(vH + vLift));
    float sweep = 0.0;
    if (uSweep.y > 0.004) {
      float da = mod((uSweep.x - turn * 6.2831853) * uSweep.z, 6.2831853);
      sweep = inside * uSweep.y * exp(-da * 1.9);
    }
    if (uBreak > 0.004) {
      // Сбой: клетки циферблата гаснут и возвращаются, плавно и не чаще раза в секунду.
      vec2 cell = vec2(floor(turn * 40.0), floor(share * 7.0));
      float t = uTime * 0.7;
      float n = mix(hash(cell + floor(t)), hash(cell + floor(t) + 1.0), smoothstep(0.3, 0.7, fract(t)));
      float off = smoothstep(0.0, 0.12, n - (1.0 - 0.5 * uBreak));
      lines *= 1.0 - 0.95 * off;
      body *= 1.0 - off;
      near *= 1.0 - 0.5 * off;
    }
    vec3 hue = mix(sec.rgb, uInk, uCold * 0.8);
    if (uLit > 0.5) {
      float la = min(1.0, lines * 1.9) * near;
      float ta = body * (0.12 + 0.07 * slope);
      float sa = sweep * 0.34;
      vec4 o = vec4(hue * ta, ta);
      o = vec4(uSweepCol * sa, sa) + o * (1.0 - sa);
      gl_FragColor = vec4(ink * la, la) + o * (1.0 - la);
      return;
    }
    vec3 tint = hue * body * (0.042 + 0.030 * slope);
    vec3 lit = ink * inside * slope * mix(0.03, 0.10, uStress);
    vec3 c = (ink * lines + tint + lit + uSweepCol * sweep * 0.26) * near;
    gl_FragColor = vec4(c, inside * 0.10);
  }
`;

/** Шпиндель — стакан заявок: диски вокруг оси, внизу покупатели, вверху продавцы. */
export const BOOK_VERT = /* glsl */ `
  ${COMMON}
  attribute vec4 aLevel;  // высота, радиус, сторона (−1 bid, +1 ask), вспышка
  varying vec3 vN;
  varying vec3 vP;
  varying float vSide;
  varying float vFlash;
  varying float vR;
  void main() {
    vec3 p = vec3(position.x * aLevel.y, aLevel.x + position.y * 0.055, position.z * aLevel.y);
    vN = normal;
    vP = p;
    vSide = aLevel.z;
    vFlash = aLevel.w;
    vR = length(position.xz);
    gl_Position = uVP * vec4(p, 1.0);
  }
`;
export const BOOK_FRAG = /* glsl */ `
  ${COMMON}
  uniform vec3 uEye;
  uniform vec3 uBid;
  uniform vec3 uAsk;
  uniform float uDry;     // засуха ликвидности
  uniform vec3 uBg;
  varying vec3 vN;
  varying vec3 vP;
  varying float vSide;
  varying float vFlash;
  varying float vR;
  void main() {
    vec3 n = normalize(vN);
    vec3 v = normalize(uEye - vP);
    vec3 base = mix(vSide < 0.0 ? uBid : uAsk, uInk, uCold * 0.7);
    // Спокойно свет падает сверху; в обвал — снизу, из воронки.
    vec3 l = normalize(mix(vec3(0.35, 0.9, 0.25), vec3(0.1, -0.9, 0.3), uStress));
    float diff = max(dot(n, l), 0.0);
    float spec = pow(max(dot(reflect(-l, n), v), 0.0), 18.0);
    float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    if (uLit > 0.5) {
      vec3 p = base * (0.82 + 0.30 * diff) * mix(1.0, 0.74, smoothstep(0.9, 1.0, vR)) + base * vFlash * 0.25;
      gl_FragColor = vec4(mix(p, uBg * 0.9, uDry * 0.65), 1.0);
      return;
    }
    vec3 c = base * (0.06 + 0.24 * diff) + uInk * spec * 0.16 + base * fres * 0.22;
    // Кромка диска чуть светлее: видно каждый уровень.
    c += base * 0.38 * smoothstep(0.93, 1.0, vR) + base * 0.06 * smoothstep(0.0, 0.9, vR);
    c = mix(c, c * vec3(1.15, 0.62, 0.5), uStress * 0.6);
    c += base * vFlash * 0.38 * smoothstep(0.2, 1.0, vR);
    c = mix(c, uBg * 1.15, uDry * 0.62);
    gl_FragColor = vec4(c, 1.0);
  }
`;

export const LINE_VERT = /* glsl */ `
  ${COMMON}
  attribute vec4 aColor;
  varying vec4 vColor;
  void main() {
    vColor = aColor;
    gl_Position = uVP * vec4(position, 1.0);
  }
`;
export const LINE_FRAG = /* glsl */ `
  uniform float uLit;
  varying vec4 vColor;
  void main() { gl_FragColor = vec4(vColor.rgb * vColor.a, vColor.a * mix(0.6, 1.0, uLit)); }
`;

/** Дуга сделки: лента постоянной толщины в пикселях, по ней идёт светлая голова с хвостом. */
export const ARC_VERT = /* glsl */ `
  ${COMMON}
  attribute vec3 aFrom;
  attribute vec3 aCtrl;
  attribute vec3 aTo;
  attribute vec3 aColFrom;
  attribute vec3 aColTo;
  attribute vec4 aFx;     // ход 0…1, толщина px, яркость, след
  varying float vT;
  varying float vS;
  varying vec3 vCol;
  varying vec4 vFx;
  varying float vSeed;
  vec3 at(float t) { float u = 1.0 - t; return aFrom * u * u + aCtrl * 2.0 * u * t + aTo * t * t; }
  void main() {
    float t = position.x;
    vec4 c0 = uVP * vec4(at(t), 1.0);
    vec4 c1 = uVP * vec4(at(t + 0.02), 1.0);
    vec2 d = (c1.xy / c1.w - c0.xy / c0.w) * uView;
    vec2 n = normalize(vec2(-d.y, d.x) + 1e-5);
    float w = aFx.y + 1.5;
    c0.xy += n * position.y * w * 2.0 / uView * c0.w;
    vT = t;
    vS = position.y * w;
    vCol = mix(aColFrom, aColTo, smoothstep(0.15, 0.85, t));
    vFx = aFx;
    vSeed = fract(aFrom.x * 7.31 + aTo.z * 3.17);
    gl_Position = c0;
  }
`;
export const ARC_FRAG = /* glsl */ `
  ${COMMON}
  varying float vT;
  varying float vS;
  varying vec3 vCol;
  varying vec4 vFx;
  varying float vSeed;
  void main() {
    float edge = 1.0 - smoothstep(max(vFx.y - 0.75, 0.0), vFx.y + 0.75, abs(vS));
    float head = vFx.x * 1.35;
    float back = head - vT;
    float tail = step(0.0, back) * exp(-back * 4.2);
    float tip = exp(-back * back * 900.0);
    float fade = 1.0 - smoothstep(0.72, 1.0, vFx.x);
    float a = (tail * 0.85 + step(0.0, back) * 0.20) * fade * vFx.z;
    a = mix(a, vFx.z * fade * 0.32, vFx.w);
    vec3 c = mix(vCol, uInk, 0.18 + 0.5 * tip * (1.0 - vFx.w));
    a *= edge;
    // Сбой: нить рвётся на куски, часть сделок не долетает.
    if (uBreak > 0.004) {
      a *= step(uBreak * 0.55, hash(vec2(floor(vT * 13.0), vSeed)));
      a *= 1.0 - step(1.0 - uBreak * 0.6, vSeed) * smoothstep(0.42, 0.55, vT);
    }
    a = mix(a, min(1.0, a * 1.35), uLit);
    gl_FragColor = vec4(c * a, a * mix(0.35, 1.0, uLit));
  }
`;

/** Участник: освещённый шарик и ореол одним прямоугольником. Всё считается в пикселях, поэтому края чёткие. */
export const BEAD_VERT = /* glsl */ `
  ${COMMON}
  attribute vec4 aPos;    // xyz, радиус в мире
  attribute vec4 aTint;   // rgb, непрозрачность
  attribute vec4 aState;  // вспышка, тревога, кольцо (1 — выбран, 2 — игрок, 3 — оба), свет 0…1
  uniform float uFocal;
  varying vec2 vPx;
  varying float vR;
  varying vec4 vTint;
  varying vec4 vState;
  varying float vFar;
  void main() {
    vec4 c = uVP * vec4(aPos.xyz, 1.0);
    vR = max(aPos.w * uFocal / c.w, 1.6);
    float ext = max(vR * 3.4 + 2.0, aState.z > 0.5 ? vR + 16.0 : 0.0);
    vPx = position.xy * ext;
    c.xy += vPx / uView * 2.0 * c.w;
    vTint = aTint;
    vState = aState;
    vFar = clamp((c.w / uRange - 0.82) / 0.36, 0.0, 1.0);
    gl_Position = c;
  }
`;
export const BEAD_FRAG = /* glsl */ `
  ${COMMON}
  varying vec2 vPx;
  varying float vR;
  varying vec4 vTint;
  varying vec4 vState;
  varying float vFar;
  uniform float uHack;    // взломанные частицы становятся квадратными пикселями
  void main() {
    float square = step(0.3, vState.y) * uHack;
    float d = mix(length(vPx), max(abs(vPx.x), abs(vPx.y)) * 1.12, square);
    float core = 1.0 - smoothstep(vR - 0.7, vR + 0.7, d);
    vec2 q = vPx / vR;
    float z = mix(sqrt(max(1.0 - dot(q, q), 0.0)), 0.85, square);
    vec3 n = vec3(q, z);
    vec3 l = normalize(mix(vec3(-0.35, 0.75, 0.55), vec3(0.0, -0.85, 0.45), uStress));
    float diff = 0.5 + 0.5 * dot(n, l);
    vec3 col = mix(vTint.rgb, uInk * dot(vTint.rgb, vec3(0.34, 0.5, 0.16)) * 1.2, uCold * 0.7);
    vec3 aura = mix(col, uEmber, vState.y * 0.85);
    col = mix(col, uEmber, vState.y * 0.18);
    // Светится само тело: горячая середина, к краю темнее — соседние частицы не сливаются в пятно.
    float kernel = pow(z, 5.0);
    vec3 body = col * (0.14 + 0.36 * diff + 0.50 * z);
    body += mix(col, vec3(1.0, 0.97, 0.90), 0.55) * kernel * (0.30 + 0.50 * vState.x);
    float far = mix(1.0, 0.60, vFar) * vState.w;
    // Ореол: слабый всегда, яркий в момент сделки или тревоги.
    float h = max(d / vR - 0.85, 0.0);
    float halo = exp(-h * 2.4) * smoothstep(3.3, 1.6, d / vR);
    float power = 0.20 + 0.50 * vState.x + 0.34 * vState.y;
    // Кольца: у игрока постоянное, у выбранного — внешнее.
    float ring = 0.0;
    if (vState.z > 1.5 && vState.z < 3.5) ring += (1.0 - smoothstep(0.4, 1.3, abs(d - vR - 4.0))) * 0.95;
    // Босс: двойной обод своего цвета, его видно с любого расстояния.
    float crown = step(3.5, vState.z);
    float mark = vState.z - 4.0 * crown;
    vec3 rim = mix(uInk, mix(vTint.rgb, uInk, 0.35), crown);
    if (crown > 0.5) ring += (1.0 - smoothstep(0.7, 1.7, abs(d - vR - 4.5))) + 0.55 * (1.0 - smoothstep(0.4, 1.3, abs(d - vR - 8.5)));
    if (mark > 0.5 && (mark < 1.5 || mark > 2.5)) {
      ring += 1.0 - smoothstep(0.4, 1.3, abs(d - vR - (mark > 2.5 ? 9.0 : crown > 0.5 ? 12.0 : 6.0)));
    }
    if (uLit > 0.5) {
      // На бумаге частица это плотная капля чернил, а сделка — тень вокруг неё.
      vec3 ball = mix(vec3(dot(col, vec3(0.34, 0.5, 0.16))), col, 0.86) * (0.70 + 0.38 * diff) + 0.13 * pow(z, 6.0);
      ball *= mix(1.0, 0.62, smoothstep(0.72, 1.0, d / vR));
      float ha = halo * (0.55 * vState.x + 0.5 * vState.y) * far * (1.0 - core) * vTint.a;
      float ba = core * vTint.a * mix(0.35, 1.0, far);
      vec4 o = vec4(ball * ba, ba) + vec4(aura * ha, ha);
      gl_FragColor = vec4(rim * ring, ring) + o * (1.0 - ring);
      return;
    }
    vec3 glow = aura * halo * power;
    float a = core * vTint.a;
    vec3 c = body * far * a + glow * far * (1.0 - core) * vTint.a;
    // Ореол немного перекрывает то, что под ним: толпа ярких частиц не выгорает в белое.
    a = max(a, halo * power * 0.75 * vTint.a);
    c += rim * ring;
    a = max(a, ring);
    gl_FragColor = vec4(c, a);
  }
`;

/** Подписи секторов: всегда лицом к зрителю и постоянного размера. */
export const LABEL_VERT = /* glsl */ `
  ${COMMON}
  attribute vec3 aAnchor;
  attribute vec4 aRect;   // u0, v0, u1, v1
  attribute vec4 aBox;    // ширина, высота, сдвиг x, сдвиг y (px)
  attribute float aAlpha;
  varying vec2 vUv;
  varying float vA;
  void main() {
    vec4 c = uVP * vec4(aAnchor, 1.0);
    vec2 px = (c.xy / c.w * 0.5 + 0.5) * uView + aBox.zw;
    px = floor(px - aBox.xy * 0.5 + 0.5) + (position.xy * 0.5 + 0.5) * aBox.xy;
    vUv = mix(aRect.xw, aRect.zy, position.xy * 0.5 + 0.5);
    vA = aAlpha;
    gl_Position = vec4((px / uView * 2.0 - 1.0), aAlpha > 0.004 ? 0.0 : 2.0, 1.0);
  }
`;
export const LABEL_FRAG = /* glsl */ `
  uniform sampler2D uAtlas;
  varying vec2 vUv;
  varying float vA;
  void main() {
    vec4 t = texture2D(uAtlas, vUv);
    gl_FragColor = vec4(t.rgb, t.a) * vA;
  }
`;

/**
 * Пылинки: ветер рынка. Место каждой — функция её номера и трёх фаз (вращение, подъём, ход от оси),
 * поэтому на процессоре двигать нечего. На скорости пылинка вытягивается в штрих.
 */
export const MOTE_VERT = /* glsl */ `
  ${COMMON}
  attribute vec4 aSeed;
  uniform vec3 uPhase;
  uniform vec3 uFlowV;    // скорости тех же фаз
  uniform vec2 uMote;     // непрозрачность, длина штриха (с)
  varying vec2 vQ;
  varying float vA;
  varying float vLen;
  varying float vHot;
  vec3 at(vec3 ph, out float edge) {
    float u = fract(aSeed.x + ph.z * (0.6 + 0.8 * aSeed.y));
    float w = fract(aSeed.w + ph.y * (0.6 + 0.8 * aSeed.x));
    float r = mix(2.6, 17.0, sqrt(u));
    float a = aSeed.y * 6.2831853 + ph.x * (0.6 + 0.8 * aSeed.z) * 11.0 / (r + 2.0);
    edge = smoothstep(0.0, 0.12, u) * smoothstep(1.0, 0.86, u) * smoothstep(0.0, 0.15, w) * smoothstep(1.0, 0.8, w);
    return vec3(cos(a) * r, mix(-3.6, 6.8, w) + 0.25 * sin(aSeed.z * 40.0 + ph.x * 3.0), sin(a) * r);
  }
  void main() {
    float e0; float e1;
    vec4 c = uVP * vec4(at(uPhase, e0), 1.0);
    vec4 b = uVP * vec4(at(uPhase - uFlowV * uMote.y, e1), 1.0);
    vec2 s = c.xy / c.w * uView * 0.5;
    vec2 d = s - b.xy / b.w * uView * 0.5;
    float len = min(length(d), 46.0);
    vec2 dir = len > 0.5 ? d / max(length(d), 1e-3) : vec2(1.0, 0.0);
    float rad = (0.8 + 1.9 * aSeed.z * aSeed.z) * clamp(uRange / c.w, 0.6, 1.8);
    vec2 px = dir * (position.x * (rad + 1.0) - (position.x < 0.0 ? len : 0.0)) + vec2(-dir.y, dir.x) * position.y * (rad + 1.0);
    vQ = vec2(position.x < 0.0 ? -len - rad - 1.0 : rad + 1.0, position.y * (rad + 1.0));
    vLen = len;
    vA = uMote.x * min(e0, e1) * (0.35 + 0.65 * aSeed.x) * smoothstep(0.3, 0.6, c.w / uRange) / (1.0 + len * 0.02);
    vHot = rad;
    gl_Position = vec4((s + px) / uView * 2.0, c.z / c.w, 1.0);
  }
`;
export const MOTE_FRAG = /* glsl */ `
  uniform vec3 uDust;
  uniform float uLit;
  varying vec2 vQ;
  varying float vA;
  varying float vLen;
  varying float vHot;
  void main() {
    float x = clamp(vQ.x, -vLen, 0.0);
    float d = length(vQ - vec2(x, 0.0));
    float a = (1.0 - smoothstep(vHot - 0.6, vHot + 0.7, d)) * vA * (vLen > 0.5 ? 1.0 + x / vLen * 0.85 : 1.0);
    gl_FragColor = vec4(uDust * a, a * mix(0.3, 0.8, uLit));
  }
`;

/** Луч и диск инопланетян. */
export const BEAM_VERT = /* glsl */ `
  ${COMMON}
  uniform vec4 uBeam;     // x, z, сила, высота диска
  varying vec3 vP;
  varying vec3 vN;
  varying float vPart;
  void main() {
    vec3 p = position;
    vPart = uv.x;
    if (vPart < 0.5) p.y = mix(-4.2, uBeam.w, position.y);
    else p.y = uBeam.w + position.y;
    p.xz = p.xz * (vPart < 0.5 ? 0.4 + 0.6 * uBeam.z : 1.0) + uBeam.xy;
    vP = vec3(position.x, position.y, position.z);
    vN = normal;
    gl_Position = uVP * vec4(p, 1.0);
  }
`;
export const BEAM_FRAG = /* glsl */ `
  ${COMMON}
  uniform vec4 uBeam;
  uniform vec3 uEye;
  varying vec3 vP;
  varying vec3 vN;
  varying float vPart;
  void main() {
    vec3 cold = mix(vec3(0.72, 0.88, 0.84), vec3(0.20, 0.42, 0.44), uLit);
    if (vPart < 0.5) {
      vec3 v = normalize(vec3(uEye.x, 0.0, uEye.z));
      float face = abs(dot(normalize(vec3(vN.x, 0.0, vN.z)), v));
      float up = vP.y;
      float rung = 0.75 + 0.25 * sin(up * 38.0 - uTime * 3.0);
      float a = uBeam.z * (0.06 + 0.17 * face * face) * smoothstep(0.0, 0.25, up) * (0.5 + 0.5 * up) * rung;
      gl_FragColor = vec4(cold * a, a * mix(0.4, 1.0, uLit));
      return;
    }
    float a = smoothstep(0.05, 0.5, uBeam.z);
    float lamp = smoothstep(0.80, 0.97, cos(atan(vP.z, vP.x) * 10.0 + uTime * 1.4)) * smoothstep(1.35, 1.7, length(vP.xz));
    vec3 hull = mix(vec3(0.16, 0.19, 0.20), vec3(0.42, 0.46, 0.46), uLit) * (0.6 + 0.8 * max(vN.y, 0.0)) + cold * max(-vN.y, 0.0) * 0.5;
    gl_FragColor = vec4((hull + cold * lamp * 0.7) * a, a);
  }
`;
