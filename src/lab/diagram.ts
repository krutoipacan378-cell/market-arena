import type { Camera, Object3D, Vector3 } from 'three';
import type { Market } from '../ui/market';
import type { FrameMsg } from '../worker/protocol';
import type { LabStore } from './data';
import type { Bin, Shared } from './kit';
import type { LabelLayer } from './labels';
import type { QuantId } from './quant/models';
import type { View } from './orbit';

export type DiagramId = 'book' | 'city' | 'galaxy' | 'vol' | 'map' | 'flow' | QuantId;

/** Подсказка и карточка: одна форма, карточка просто длиннее. */
export interface Info {
  readonly key: string;
  readonly title: string;
  readonly color?: string;
  readonly text?: string;
  readonly rows: readonly (readonly [string, string])[];
}

export interface Context {
  readonly market: Market;
  readonly store: LabStore;
  readonly s: Shared;
  readonly bin: Bin;
  readonly labels: LabelLayer;
  readonly add: (o: Object3D) => void;
  readonly narrow: () => boolean;
  calm: boolean;
  /** С какой стороны камера: к зрителю обращены грани z = front и x = right (±1). */
  front: 1 | -1;
  right: 1 | -1;
}

export interface Ray {
  readonly o: Vector3;
  readonly d: Vector3;
  /** Точка курсора в px холста: для мелких целей. */
  readonly x: number;
  readonly y: number;
  readonly camera: Camera;
  readonly w: number;
  readonly h: number;
}

/** Одна диаграмма. Живёт, пока открыта её вкладка. */
export interface Diagram {
  readonly view: View;
  /** Новый кадр рынка. rich — пришли данные лаборатории. */
  data(f: FrameMsg, rich: boolean): void;
  /** Возвращает true, если картинка изменилась. */
  tick(dt: number): boolean;
  /** Почему диаграммы нет или что ещё копится; null — всё на месте. blank — рисовать нечего. */
  status(): { readonly text: string; readonly blank: boolean } | null;
  /** Ключ того, что под курсором, или null. */
  pick(r: Ray): string | null;
  highlight(key: string | null, pinned: string | null): void;
  tip(key: string): Info | null;
  /** Подробности по клику; null — у этой цели их нет. */
  detail(key: string): Info | null;
  themeChanged(): void;
  /** Числа под формулой модели. */
  params?(): readonly (readonly [string, string])[];
  /** Камера перешла в другую четверть: оси переезжают на ближние к зрителю грани. */
  turned?(): void;
}
