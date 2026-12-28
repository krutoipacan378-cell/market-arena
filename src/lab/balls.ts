import { BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type PerspectiveCamera } from 'three';
import { type Bin, f32, material, type Shared, still } from './kit';
import type { Ray } from './diagram';

/** Матовые шарики: звёзды галактики и точки карты стратегий. */
export class Balls {
  readonly mesh: Mesh;
  /** xyz и радиус в мире. */
  readonly pos: Float32Array;
  /** rgb и свет: 1 — обычный, <1 — притушен. */
  readonly tint: Float32Array;
  /** Кольцо вокруг: 0…1. */
  readonly ring: Float32Array;
  private readonly attrs: InstancedBufferAttribute[];
  private readonly geo: InstancedBufferGeometry;
  count = 0;

  constructor(bin: Bin, s: Shared, readonly cap: number, order = 3) {
    const g = (this.geo = bin.add(new InstancedBufferGeometry()));
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    this.pos = f32(cap * 4);
    this.tint = f32(cap * 4);
    this.ring = f32(cap);
    const make = (name: string, a: Float32Array, n: number): InstancedBufferAttribute => {
      const at = new InstancedBufferAttribute(a, n);
      at.setUsage(DynamicDrawUsage);
      g.setAttribute(name, at);
      return at;
    };
    this.attrs = [make('aPos', this.pos, 4), make('aTint', this.tint, 4), make('aRing', this.ring, 1)];
    g.instanceCount = 0;
    this.mesh = new Mesh(
      g,
      material(
        bin,
        s,
        /* glsl */ `
        uniform vec2 uView;
        uniform float uGrow;
        attribute vec4 aPos;
        attribute vec4 aTint;
        attribute float aRing;
        varying vec2 vPx;
        varying float vR;
        varying vec4 vTint;
        varying float vRing;
        void main() {
          vec4 c = projectionMatrix * viewMatrix * vec4(aPos.xyz, 1.0);
          vR = max(aPos.w * uGrow * projectionMatrix[1][1] * uView.y * 0.5 / c.w, 1.5);
          vPx = position.xy * (vR + (aRing > 0.01 ? 9.0 : 2.0));
          c.xy += vPx / uView * 2.0 * c.w;
          vTint = aTint;
          vRing = aRing;
          gl_Position = c;
        }`,
        /* glsl */ `
        uniform vec3 uBg;
        uniform vec3 uInk;
        uniform float uLit;
        varying vec2 vPx;
        varying float vR;
        varying vec4 vTint;
        varying float vRing;
        void main() {
          float d = length(vPx);
          float core = 1.0 - smoothstep(vR - 0.7, vR + 0.7, d);
          vec2 q = vPx / vR;
          vec3 n = vec3(q, sqrt(max(1.0 - dot(q, q), 0.0)));
          float l = max(dot(n, normalize(vec3(-0.40, 0.75, 0.55))), 0.0);
          vec3 night = vTint.rgb * (0.30 + 0.62 * l + 0.22 * pow(n.z, 5.0));
          vec3 day = mix(vTint.rgb * (0.72 + 0.42 * l), vec3(1.0), 0.16 * l);
          vec3 c = mix(uBg, mix(night, day, uLit), 0.18 + 0.82 * vTint.a);
          float ring = (1.0 - smoothstep(0.5, 1.4, abs(d - vR - 5.0))) * vRing;
          float a = max(core, ring);
          if (a < 0.01) discard;
          gl_FragColor = vec4(mix(uInk, c, core) * a, a);
        }`,
        {},
        { transparent: true, depthWrite: true },
      ),
    );
    still(this.mesh, order);
  }

  flush(count: number): void {
    this.count = count;
    this.geo.instanceCount = count;
    if (count === 0) return;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, count * a.itemSize);
      a.needsUpdate = true;
    }
  }

  /** Ближайший к курсору шарик с допуском в px. */
  hit(r: Ray, slack = 8): number {
    const cam = r.camera as PerspectiveCamera;
    const p = cam.projectionMatrix.elements;
    const v = cam.matrixWorldInverse.elements;
    let best = -1;
    let bestD = slack;
    for (let i = 0; i < this.count; i++) {
      const x = this.pos[i * 4]!;
      const y = this.pos[i * 4 + 1]!;
      const z = this.pos[i * 4 + 2]!;
      const vx = v[0]! * x + v[4]! * y + v[8]! * z + v[12]!;
      const vy = v[1]! * x + v[5]! * y + v[9]! * z + v[13]!;
      const w = -(v[2]! * x + v[6]! * y + v[10]! * z + v[14]!);
      if (w <= 0.05) continue;
      const sx = ((p[0]! * vx) / w + 1) * 0.5 * r.w;
      const sy = (1 - (p[5]! * vy) / w) * 0.5 * r.h;
      const rad = (this.pos[i * 4 + 3]! * p[5]! * r.h * 0.5) / w;
      const c = Math.hypot(sx - r.x, sy - r.y);
      // При равенстве выигрывает та, что ближе к камере и к центру.
      const d = Math.max(0, c - rad) + c * 0.02 + w * 0.0005;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }
}
