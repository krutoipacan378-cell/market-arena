import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  FloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LineSegments,
  Mesh,
  NearestFilter,
  RGBAFormat,
  ShaderMaterial,
  Vector2,
  Vector3,
  type IUniform,
  type Object3D,
  type ShaderMaterialParameters,
} from 'three';
import { palette, type Palette, type Rgb } from '../render/colors';

/*
 * Общий материал всех диаграмм: графитовый стол, гравированные линии, матовые тела.
 * Цвета сразу в экранном sRGB, как в арене, чтобы фон совпадал с интерфейсом.
 */

export interface Shared {
  readonly u: {
    uView: IUniform<Vector2>;
    uBg: IUniform<Vector3>;
    uInk: IUniform<Vector3>;
    uLit: IUniform<number>;
    /** Диаграмма вырастает из стола при открытии, 0…1. */
    uGrow: IUniform<number>;
  };
  pal: Palette;
}

export function shared(): Shared {
  const s: Shared = {
    u: {
      uView: { value: new Vector2(1, 1) },
      uBg: { value: new Vector3() },
      uInk: { value: new Vector3() },
      uLit: { value: 0 },
      uGrow: { value: 0 },
    },
    pal: palette(),
  };
  retheme(s);
  return s;
}

export function retheme(s: Shared): void {
  s.pal = palette();
  s.u.uBg.value.set(...s.pal.bg);
  s.u.uInk.value.set(...s.pal.ink);
  s.u.uLit.value = s.pal.light ? 1 : 0;
}

export const f32 = (n: number): Float32Array => new Float32Array(n);
const dyn = <T extends BufferAttribute>(a: T): T => {
  a.setUsage(DynamicDrawUsage);
  return a;
};
const push = (a: BufferAttribute, count: number): void => {
  a.clearUpdateRanges();
  a.addUpdateRange(0, count * a.itemSize);
  a.needsUpdate = true;
};

/** Собирает всё, что надо освободить при переключении вкладки. */
export class Bin {
  private readonly items: { dispose(): void }[] = [];
  add<T extends { dispose(): void }>(x: T): T {
    this.items.push(x);
    return x;
  }
  dispose(): void {
    for (const x of this.items) x.dispose();
    this.items.length = 0;
  }
}

export function material(bin: Bin, s: Shared, vert: string, frag: string, uniforms: Record<string, IUniform> = {}, over: ShaderMaterialParameters = {}): ShaderMaterial {
  return bin.add(
    new ShaderMaterial({
      uniforms: { ...s.u, ...uniforms },
      vertexShader: vert,
      fragmentShader: frag,
      premultipliedAlpha: true,
      side: DoubleSide,
      forceSinglePass: true,
      ...over,
    }),
  );
}

export function still(o: Object3D, order = 0): void {
  o.frustumCulled = false;
  o.matrixAutoUpdate = false;
  o.renderOrder = order;
}

const HEAD = /* glsl */ `
  uniform vec2 uView;
  uniform vec3 uBg;
  uniform vec3 uInk;
  uniform float uLit;
  uniform float uGrow;
`;

/** Матовое тело: ключевой свет сверху-слева, мягкая подсветка снизу. На бумаге тени светлее. */
export const SHADE = /* glsl */ `
  vec3 shade(vec3 col, vec3 n) {
    vec3 l = normalize(vec3(0.42, 0.80, 0.44));
    float d = max(dot(n, l), 0.0);
    float sky = 0.5 + 0.5 * n.y;
    vec3 dark = col * (0.20 + 0.20 * sky + 0.66 * d);
    vec3 pale = mix(col, vec3(1.0), 0.16) * (0.60 + 0.12 * sky + 0.34 * d);
    return mix(dark, pale, uLit);
  }
`;

/** Тонкие линии в 1 px. Буфер один, перезаписывается по мере надобности. */
export class Lines {
  readonly mesh: LineSegments;
  private readonly pos: BufferAttribute;
  private readonly col: BufferAttribute;
  private readonly geo: BufferGeometry;
  private n = 0;

  constructor(
    bin: Bin,
    s: Shared,
    private readonly cap: number,
    order = 1,
    depthTest = true,
  ) {
    this.geo = bin.add(new BufferGeometry());
    this.pos = dyn(new BufferAttribute(f32(cap * 3), 3));
    this.col = dyn(new BufferAttribute(f32(cap * 4), 4));
    this.geo.setAttribute('position', this.pos);
    this.geo.setAttribute('aCol', this.col);
    this.geo.setDrawRange(0, 0);
    this.mesh = new LineSegments(
      this.geo,
      material(
        bin,
        s,
        `attribute vec4 aCol; varying vec4 vCol; void main() { vCol = aCol; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
        `varying vec4 vCol; void main() { gl_FragColor = vec4(vCol.rgb * vCol.a, vCol.a); }`,
        {},
        { transparent: true, depthWrite: false, depthTest },
      ),
    );
    still(this.mesh, order);
  }

  begin(): void {
    this.n = 0;
  }
  line(ax: number, ay: number, az: number, bx: number, by: number, bz: number, c: Rgb, a: number, a2 = a): void {
    if (this.n + 2 > this.cap) return;
    const p = this.pos.array as Float32Array;
    const q = this.col.array as Float32Array;
    let i = this.n * 3;
    let j = this.n * 4;
    p[i++] = ax;
    p[i++] = ay;
    p[i++] = az;
    p[i++] = bx;
    p[i++] = by;
    p[i] = bz;
    q[j++] = c[0];
    q[j++] = c[1];
    q[j++] = c[2];
    q[j++] = a;
    q[j++] = c[0];
    q[j++] = c[1];
    q[j++] = c[2];
    q[j] = a2;
    this.n += 2;
  }
  end(): void {
    this.geo.setDrawRange(0, this.n);
    if (this.n > 0) {
      push(this.pos, this.n);
      push(this.col, this.n);
    }
  }
}

/** Отрезки заданной толщины в пикселях: линия цены, ножки, связи. Одна отрисовка на всё. */
export class Ribbons {
  readonly mesh: Mesh;
  private readonly a: InstancedBufferAttribute;
  private readonly b: InstancedBufferAttribute;
  private readonly ca: InstancedBufferAttribute;
  private readonly cb: InstancedBufferAttribute;
  private readonly geo: InstancedBufferGeometry;
  private n = 0;

  constructor(
    bin: Bin,
    s: Shared,
    private readonly cap: number,
    order = 2,
    depthTest = true,
  ) {
    const g = (this.geo = bin.add(new InstancedBufferGeometry()));
    g.setAttribute('position', new BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    this.a = dyn(new InstancedBufferAttribute(f32(cap * 4), 4));
    this.b = dyn(new InstancedBufferAttribute(f32(cap * 4), 4));
    this.ca = dyn(new InstancedBufferAttribute(f32(cap * 4), 4));
    this.cb = dyn(new InstancedBufferAttribute(f32(cap * 4), 4));
    g.setAttribute('aA', this.a);
    g.setAttribute('aB', this.b);
    g.setAttribute('aCa', this.ca);
    g.setAttribute('aCb', this.cb);
    g.instanceCount = 0;
    this.mesh = new Mesh(
      g,
      material(
        bin,
        s,
        /* glsl */ `
        ${HEAD}
        attribute vec4 aA;  // xyz, толщина px
        attribute vec4 aB;
        attribute vec4 aCa;
        attribute vec4 aCb;
        varying vec4 vCol;
        varying float vS;
        varying float vW;
        void main() {
          mat4 vp = projectionMatrix * viewMatrix;
          vec4 a = vp * vec4(aA.xyz, 1.0);
          vec4 b = vp * vec4(aB.xyz, 1.0);
          vec2 d = (b.xy / b.w - a.xy / a.w) * uView;
          float len = length(d);
          d = len > 0.001 ? d / len : vec2(1.0, 0.0);
          float w = mix(aA.w, aB.w, position.x) * 0.5;
          float e = w + 1.0;
          vec4 c = position.x < 0.5 ? a : b;
          // Стыки перекрываются на полтолщины: ломаная не рвётся на изгибах.
          vec2 off = vec2(-d.y, d.x) * position.y * e + d * (position.x * 2.0 - 1.0) * min(w * 0.5, 1.5);
          c.xy += off / uView * 2.0 * c.w;
          vCol = mix(aCa, aCb, position.x);
          vS = position.y * e;
          vW = w;
          gl_Position = c;
        }`,
        /* glsl */ `
        varying vec4 vCol;
        varying float vS;
        varying float vW;
        void main() {
          float k = clamp(vW + 0.5 - abs(vS), 0.0, 1.0) * min(1.0, vW * 2.0);
          float a = vCol.a * k;
          if (a < 0.003) discard;
          gl_FragColor = vec4(vCol.rgb * a, a);
        }`,
        {},
        { transparent: true, depthWrite: false, depthTest },
      ),
    );
    still(this.mesh, order);
  }

  begin(): void {
    this.n = 0;
  }
  seg(ax: number, ay: number, az: number, bx: number, by: number, bz: number, wa: number, wb: number, ca: Rgb, aa: number, cb: Rgb, ab: number): void {
    if (this.n >= this.cap) return;
    const i = this.n++ * 4;
    const a = this.a.array as Float32Array;
    const b = this.b.array as Float32Array;
    const p = this.ca.array as Float32Array;
    const q = this.cb.array as Float32Array;
    a[i] = ax;
    a[i + 1] = ay;
    a[i + 2] = az;
    a[i + 3] = wa;
    b[i] = bx;
    b[i + 1] = by;
    b[i + 2] = bz;
    b[i + 3] = wb;
    p[i] = ca[0];
    p[i + 1] = ca[1];
    p[i + 2] = ca[2];
    p[i + 3] = aa;
    q[i] = cb[0];
    q[i + 1] = cb[1];
    q[i + 2] = cb[2];
    q[i + 3] = ab;
  }
  end(): void {
    this.geo.instanceCount = this.n;
    if (this.n === 0) return;
    push(this.a, this.n);
    push(this.b, this.n);
    push(this.ca, this.n);
    push(this.cb, this.n);
  }
}

/** Дуги заданной толщины в пикселях с переходом цвета от начала к концу. */
export class Curves {
  readonly mesh: Mesh;
  private readonly at: readonly InstancedBufferAttribute[];
  private readonly geo: InstancedBufferGeometry;
  private n = 0;

  constructor(
    bin: Bin,
    s: Shared,
    private readonly cap: number,
    order = 2,
  ) {
    const steps = 28;
    const g = (this.geo = bin.add(new InstancedBufferGeometry()));
    const pos = f32((steps + 1) * 6);
    const idx: number[] = [];
    for (let i = 0; i <= steps; i++) {
      pos.set([i / steps, -1, 0, i / steps, 1, 0], i * 6);
      if (i < steps) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    }
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setIndex(idx);
    this.at = ['aA', 'aM', 'aB', 'aCa', 'aCb'].map((name) => {
      const a = dyn(new InstancedBufferAttribute(f32(cap * 4), 4));
      g.setAttribute(name, a);
      return a;
    });
    g.instanceCount = 0;
    this.mesh = new Mesh(
      g,
      material(
        bin,
        s,
        /* glsl */ `
        uniform vec2 uView;
        uniform float uGrow;
        attribute vec4 aA;  // начало, толщина px
        attribute vec4 aM;  // точка изгиба, непрозрачность
        attribute vec4 aB;
        attribute vec4 aCa;
        attribute vec4 aCb;
        varying vec4 vCol;
        varying float vS;
        varying float vW;
        vec3 at(float t) { float u = 1.0 - t; return aA.xyz * u * u + aM.xyz * 2.0 * u * t + aB.xyz * t * t; }
        void main() {
          mat4 vp = projectionMatrix * viewMatrix;
          float t = position.x * uGrow;
          vec4 c = vp * vec4(at(t), 1.0);
          vec4 a = vp * vec4(at(t - 0.02), 1.0);
          vec4 b = vp * vec4(at(t + 0.02), 1.0);
          vec2 d = (b.xy / b.w - a.xy / a.w) * uView + vec2(1e-5, 0.0);
          vec2 n = normalize(vec2(-d.y, d.x));
          float w = aA.w * 0.5;
          c.xy += n * position.y * (w + 1.0) / uView * 2.0 * c.w;
          vCol = vec4(mix(aCa.rgb, aCb.rgb, position.x), aM.w);
          vS = position.y * (w + 1.0);
          vW = w;
          gl_Position = c;
        }`,
        /* glsl */ `
        varying vec4 vCol;
        varying float vS;
        varying float vW;
        void main() {
          float a = vCol.a * clamp(vW + 0.5 - abs(vS), 0.0, 1.0) * min(1.0, vW * 2.0);
          gl_FragColor = vec4(vCol.rgb * a, a);
        }`,
        {},
        { transparent: true, depthWrite: false },
      ),
    );
    still(this.mesh, order);
  }

  begin(): void {
    this.n = 0;
  }
  curve(ax: number, ay: number, az: number, mx: number, my: number, mz: number, bx: number, by: number, bz: number, w: number, alpha: number, ca: Rgb, cb: Rgb): void {
    if (this.n >= this.cap) return;
    const i = this.n++;
    this.at[0]!.setXYZW(i, ax, ay, az, w);
    this.at[1]!.setXYZW(i, mx, my, mz, alpha);
    this.at[2]!.setXYZW(i, bx, by, bz, 0);
    this.at[3]!.setXYZW(i, ca[0], ca[1], ca[2], 1);
    this.at[4]!.setXYZW(i, cb[0], cb[1], cb[2], 1);
  }
  end(): void {
    this.geo.instanceCount = this.n;
    if (this.n > 0) for (const a of this.at) push(a, this.n);
  }
}

/** Столбики и здания: один куб, размноженный на все участки. */
export class Boxes {
  readonly mesh: Mesh;
  /** x, z, ширина, глубина. */
  readonly at: Float32Array;
  /** Высота, низ, наклон, доля светящихся окон (−1 — без окон). */
  readonly form: Float32Array;
  /** Цвет и подсветка (0 — обычный, 1 — выделен, −1 — притушен). */
  readonly tint: Float32Array;
  private readonly attrs: InstancedBufferAttribute[];
  private readonly geo: InstancedBufferGeometry;

  constructor(bin: Bin, s: Shared, cap: number, order = 0) {
    const src = new BoxGeometry(1, 1, 1);
    const g = (this.geo = bin.add(new InstancedBufferGeometry()));
    g.setAttribute('position', src.getAttribute('position'));
    g.setAttribute('normal', src.getAttribute('normal'));
    g.setIndex(src.getIndex());
    src.dispose();
    this.at = f32(cap * 4);
    this.form = f32(cap * 4);
    this.tint = f32(cap * 4);
    this.attrs = [this.at, this.form, this.tint].map((a, i) => {
      const at = dyn(new InstancedBufferAttribute(a, 4));
      g.setAttribute(['aAt', 'aForm', 'aTint'][i] as string, at);
      return at;
    });
    g.instanceCount = 0;
    this.mesh = new Mesh(
      g,
      material(
        bin,
        s,
        /* glsl */ `
        ${HEAD}
        attribute vec4 aAt;
        attribute vec4 aForm;
        attribute vec4 aTint;
        varying vec3 vN;
        varying vec3 vP;     // в долях грани: край рисуется в пикселях
        varying vec3 vSize;
        varying vec4 vTint;
        varying float vWin;
        varying float vSeed;
        void main() {
          float h = max(aForm.x * uGrow, 0.0);
          vec3 size = vec3(aAt.z, h, aAt.w);
          vec3 p = position * size;
          p.y += h * 0.5;
          float a = aForm.z;
          float dir = fract(aAt.x * 3.17 + aAt.y * 5.31) * 6.2831;
          // Наклон вокруг основания: падающее здание.
          vec2 t = vec2(cos(dir), sin(dir));
          float along = dot(p.xz, t);
          float ca = cos(a), sa = sin(a);
          float na = along * ca + p.y * sa;
          float ny = -along * sa + p.y * ca;
          p.xz += t * (na - along);
          p.y = ny;
          vec3 n = normal;
          float nl = dot(n.xz, t);
          n.xz += t * (nl * ca + n.y * sa - nl);
          n.y = -nl * sa + n.y * ca;
          vN = n;
          vP = position + 0.5;
          vSize = size;
          vTint = aTint;
          vWin = aForm.w;
          vSeed = fract(aAt.x * 12.9898 + aAt.y * 78.233);
          gl_Position = projectionMatrix * viewMatrix * vec4(p + vec3(aAt.x, aForm.y, aAt.y), 1.0);
        }`,
        /* glsl */ `
        ${HEAD}
        ${SHADE}
        varying vec3 vN;
        varying vec3 vP;
        varying vec3 vSize;
        varying vec4 vTint;
        varying float vWin;
        varying float vSeed;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1)) + vSeed * 91.7) * 43758.5453); }
        float rim(vec2 q, vec2 size) {
          vec2 d = min(q, 1.0 - q) / max(fwidth(q), vec2(1e-5));
          return 1.0 - clamp(min(d.x, d.y) - 0.3, 0.0, 1.0);
        }
        void main() {
          vec3 an = abs(vN);
          bool top = an.y > 0.7;
          vec3 col = vTint.rgb;
          float lift = max(vTint.a, 0.0);
          float mute = max(-vTint.a, 0.0);
          vec3 c;
          vec2 q = top ? vP.xz : (an.x > an.z ? vP.zy : vP.xy);
          vec2 sz = top ? vSize.xz : (an.x > an.z ? vSize.zy : vSize.xy);
          if (vWin >= 0.0 && !top) {
            // Стена: бетон с оттенком стратегии, на ней окна. Светящихся окон столько, какова доля акций.
            vec3 wall = shade(mix(mix(col * 0.34, vec3(0.11, 0.12, 0.13), 0.35), mix(col, vec3(0.93, 0.91, 0.87), 0.62), uLit), normalize(vN));
            vec2 cell = vec2(max(1.0, floor(sz.x / 0.085)), max(1.0, floor(sz.y / 0.125)));
            vec2 g = q * cell;
            vec2 fw = fwidth(g);
            vec2 w = smoothstep(vec2(0.18, 0.22), vec2(0.18, 0.22) + fw, fract(g)) * (1.0 - smoothstep(vec2(0.82, 0.74) - fw, vec2(0.82, 0.74), fract(g)));
            float open = w.x * w.y;
            float on = step(hash(floor(g)), vWin);
            vec3 night = mix(col * 0.15, mix(col, vec3(1.0, 0.93, 0.80), 0.62) * (0.72 + 0.28 * hash(floor(g) + 7.0)), on);
            vec3 day = mix(mix(col, vec3(1.0), 0.72), col * 0.62, on);
            vec3 pane = mix(night, day, uLit);
            vec3 near = mix(wall, pane, open);
            // Издали окна мельче пикселя: показываем среднее, а не рябь.
            vec3 avgOn = mix(mix(col, vec3(1.0, 0.93, 0.80), 0.62) * 0.86, col * 0.62, uLit);
            vec3 avgOff = mix(col * 0.15, mix(col, vec3(1.0), 0.72), uLit);
            vec3 far = mix(wall, mix(avgOff, avgOn, vWin), 0.34);
            c = mix(near, far, smoothstep(0.35, 0.8, max(fw.x, fw.y)));
          } else {
            c = shade(col, normalize(vN));
          }
          float e = rim(q, sz) * step(0.02, min(sz.x, sz.y));
          c = mix(c, mix(mix(col, uInk, 0.35), col * 0.55, uLit), e * (top ? 0.55 : 0.22));
          c += (mix(col, uInk, 0.5) * 0.30) * lift * (1.0 - uLit);
          c = mix(c, col * 0.75, lift * 0.55 * uLit);
          c = mix(c, uBg, mute * 0.72);
          gl_FragColor = vec4(c, 1.0);
        }`,
      ),
    );
    still(this.mesh, order);
  }

  set(i: number, x: number, z: number, w: number, d: number): void {
    const o = i * 4;
    this.at[o] = x;
    this.at[o + 1] = z;
    this.at[o + 2] = w;
    this.at[o + 3] = d;
  }

  flush(count: number): void {
    this.geo.instanceCount = count;
    if (count > 0) for (const a of this.attrs) push(a, count);
  }
}

/** Луч против стоящих на столе коробок. Возвращает номер ближайшей или −1. */
export function hitBoxes(b: Boxes, count: number, o: Vector3, d: Vector3, minH = 0, grow = 0): number {
  let best = -1;
  let bestT = Infinity;
  for (let i = 0; i < count; i++) {
    const k = i * 4;
    const hw = b.at[k + 2]! / 2 + grow;
    const hd = b.at[k + 3]! / 2 + grow;
    const y0 = b.form[k + 1]!;
    const h = Math.max(minH, b.form[k]!);
    let near = 0;
    let far = Infinity;
    for (let ax = 0; ax < 3; ax++) {
      const p = ax === 0 ? o.x : ax === 1 ? o.y : o.z;
      const v = ax === 0 ? d.x : ax === 1 ? d.y : d.z;
      const lo = ax === 0 ? b.at[k]! - hw : ax === 1 ? y0 : b.at[k + 1]! - hd;
      const hi = ax === 0 ? b.at[k]! + hw : ax === 1 ? y0 + h : b.at[k + 1]! + hd;
      if (Math.abs(v) < 1e-9) {
        if (p < lo || p > hi) far = -1;
        continue;
      }
      const t1 = (lo - p) / v;
      const t2 = (hi - p) / v;
      near = Math.max(near, Math.min(t1, t2));
      far = Math.min(far, Math.max(t1, t2));
    }
    if (far >= near && near < bestT) {
      bestT = near;
      best = i;
    }
  }
  return best;
}

/** Поверхность высот cols × rows. Высоты лежат в текстуре, вершины неподвижны. */
export class HeightField {
  readonly mesh: Mesh;
  /** На ячейку: высота в мире, цветовой параметр, есть ли данные, добавка. */
  readonly data: Float32Array;
  readonly u: {
    uGrid: IUniform<DataTexture>;
    uDim: IUniform<Vector2>;
    uOrigin: IUniform<Vector2>;
    uCell: IUniform<Vector2>;
    uYScale: IUniform<number>;
    uStep: IUniform<number>;
  };
  private readonly tex: DataTexture;

  constructor(
    bin: Bin,
    s: Shared,
    readonly cols: number,
    readonly rows: number,
    /** Функция GLSL: vec3 paint(float raw, float p, float h, vec3 n, vec2 cell). */
    paint: string,
    uniforms: Record<string, IUniform> = {},
  ) {
    this.data = f32(cols * rows * 4);
    this.tex = bin.add(new DataTexture(this.data, cols, rows, RGBAFormat, FloatType));
    this.tex.minFilter = this.tex.magFilter = NearestFilter;
    this.tex.generateMipmaps = false;
    this.u = {
      uGrid: { value: this.tex },
      uDim: { value: new Vector2(cols, rows) },
      uOrigin: { value: new Vector2() },
      uCell: { value: new Vector2(1, 1) },
      uYScale: { value: 1 },
      uStep: { value: 1 },
    };
    const g = bin.add(new BufferGeometry());
    const pos = f32(cols * rows * 3);
    const idx = new Uint32Array((cols - 1) * (rows - 1) * 6);
    let k = 0;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        pos.set([i, j, 0], (j * cols + i) * 3);
        if (i === cols - 1 || j === rows - 1) continue;
        const a = j * cols + i;
        idx.set([a, a + 1, a + cols, a + cols, a + 1, a + cols + 1], k);
        k += 6;
      }
    }
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setIndex(new BufferAttribute(idx, 1));
    this.mesh = new Mesh(
      g,
      material(
        bin,
        s,
        /* glsl */ `
        ${HEAD}
        precision highp sampler2D;
        uniform sampler2D uGrid;
        uniform vec2 uDim, uOrigin, uCell;
        uniform float uYScale;
        varying vec3 vN;
        varying float vRaw;
        varying float vParam;
        varying float vOk;
        varying float vExtra;
        varying vec2 vCell;
        vec4 cell(vec2 p) { return texelFetch(uGrid, ivec2(clamp(p, vec2(0.0), uDim - 1.0)), 0); }
        void main() {
          vec2 p = position.xy;
          vec4 c = cell(p);
          float k = uYScale * uGrow;
          float hx = cell(p + vec2(1.0, 0.0)).x - cell(p - vec2(1.0, 0.0)).x;
          float hz = cell(p + vec2(0.0, 1.0)).x - cell(p - vec2(0.0, 1.0)).x;
          vN = normalize(vec3(-hx * k / (2.0 * uCell.x), 1.0, -hz * k / (2.0 * uCell.y)));
          vRaw = c.x;
          vParam = c.y;
          vOk = c.z;
          vExtra = c.w;
          vCell = p;
          gl_Position = projectionMatrix * viewMatrix * vec4(uOrigin.x + p.x * uCell.x, c.x * k, uOrigin.y + p.y * uCell.y, 1.0);
        }`,
        /* glsl */ `
        ${HEAD}
        ${SHADE}
        uniform float uStep;
        uniform float uYScale;
        varying vec3 vN;
        varying float vRaw;
        varying float vParam;
        varying float vOk;
        varying float vExtra;
        varying vec2 vCell;
        /** Горизонталь: линия толщиной w px там, где v проходит через целое. */
        float iso(float v, float w) {
          float d = fwidth(v);
          float q = abs(v - floor(v + 0.5)) / max(d, 1e-5);
          return clamp(w * 0.5 + 0.5 - q, 0.0, 1.0) * smoothstep(0.55, 0.2, d);
        }
        ${paint}
        void main() {
          if (vOk < 0.999) discard;
          vec3 n = normalize(vN);
          if (!gl_FrontFacing) n = -n;
          gl_FragColor = vec4(paint(vRaw, vParam, vRaw * uYScale, n, vCell), 1.0);
        }`,
        { ...this.u, ...uniforms },
      ),
    );
    still(this.mesh, 0);
  }

  upload(): void {
    this.tex.needsUpdate = true;
  }

  /** Идёт вдоль луча и возвращает ячейку, где он вошёл в поверхность. */
  hit(o: Vector3, d: Vector3, out: Vector2): boolean {
    const { uOrigin: q, uCell: c, uYScale: k } = this.u;
    const w = (this.cols - 1) * c.value.x;
    const h = (this.rows - 1) * c.value.y;
    const reach = Math.hypot(w, h) * 1.2;
    const mid = -((o.x - q.value.x - w / 2) * d.x + o.y * d.y + (o.z - q.value.y - h / 2) * d.z);
    const steps = 420;
    let last = 1;
    for (let s = 0; s <= steps; s++) {
      const t = mid - reach + (2 * reach * s) / steps;
      if (t < 0) continue;
      const i = (o.x + d.x * t - q.value.x) / c.value.x;
      const j = (o.z + d.z * t - q.value.y) / c.value.y;
      const y = o.y + d.y * t;
      if (i < -0.5 || j < -0.5 || i > this.cols - 0.5 || j > this.rows - 0.5) {
        last = 1;
        if (y < 0) return false;
        continue;
      }
      const a = (Math.min(this.rows - 1, Math.max(0, Math.round(j))) * this.cols + Math.min(this.cols - 1, Math.max(0, Math.round(i)))) * 4;
      if (this.data[a + 2]! < 0.999) continue;
      const gap = y - this.data[a]! * k.value;
      if (gap <= 0 && (last > 0 || y >= 0)) {
        out.set(Math.min(this.cols - 1, Math.max(0, Math.round(i))), Math.min(this.rows - 1, Math.max(0, Math.round(j))));
        return true;
      }
      last = gap;
    }
    return false;
  }
}

export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
