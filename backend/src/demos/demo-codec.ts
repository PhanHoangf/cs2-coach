// Maps a DemoMeta to and from the columns of the `demos` table. Pure, no database access.
import {
  Check,
  fromColumns,
  isDate,
  isInteger,
  isObject,
  isOneOf,
  isString,
  isStrings,
  toColumns,
} from '../db/checks';
import { DEMO_SOURCE, DEMO_STATUS } from '../db/enums';
import { ShapeError } from '../db/errors';
import type { DemoMeta } from './demos.service';

/** The properties of a `demos` row. An absent optional field of DemoMeta is null here. */
export interface DemoColumns {
  id: string;
  fileName: string;
  size: number;
  uploadedAt: string;
  status: DemoMeta['status'];
  error: string | null;
  parseMs: number | null;
  map: string | null;
  rounds: number | null;
  scoreA: number | null;
  scoreB: number | null;
  teamA: string[] | null;
  teamB: string[] | null;
  source: NonNullable<DemoMeta['source']> | null;
  shareCode: string | null;
  playedAt: string | null;
  rankType: number | null;
}

const REQUIRED = {
  id: isString,
  fileName: isString,
  size: (v: unknown) => isInteger(v) && (v as number) >= 0,
  uploadedAt: isDate,
  status: isOneOf(DEMO_STATUS),
};

const OPTIONAL = {
  error: isString,
  parseMs: isInteger,
  map: isString,
  rounds: isInteger,
  scoreA: isInteger,
  scoreB: isInteger,
  teamA: isStrings,
  teamB: isStrings,
  source: isOneOf(DEMO_SOURCE),
  shareCode: isString,
  playedAt: isDate,
  rankType: isInteger,
};

// In the key order of the DemoMeta interface.
const CHECKS: Record<keyof DemoColumns, Check> = { ...REQUIRED, ...OPTIONAL };
const KEYS = Object.keys(CHECKS) as (keyof DemoColumns)[];

export function toDemoRow(meta: DemoMeta): DemoColumns {
  return toColumns<DemoColumns>(KEYS, meta);
}

export function fromDemoRow(row: DemoColumns): DemoMeta {
  return fromColumns<DemoMeta>(KEYS, row);
}

/** Validates a stored or imported DemoMeta. `dropped` lists the keys that have no column. */
export function checkDemoMeta(id: string, v: unknown): { meta: DemoMeta; dropped: string[] } {
  if (!isObject(v)) throw new ShapeError('meta');
  const source: Record<string, unknown> = v;
  const meta: Record<string, unknown> = {};
  for (const key of KEYS) {
    const value = source[key];
    if (value === undefined && key in OPTIONAL) continue;
    if (!CHECKS[key](value) || (key === 'id' && value !== id)) throw new ShapeError(key);
    meta[key] = value;
  }
  const dropped = Object.keys(source).filter((k) => !(KEYS as string[]).includes(k));
  return { meta: meta as unknown as DemoMeta, dropped };
}
