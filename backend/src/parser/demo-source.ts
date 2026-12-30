import { parseEvents, parseHeader, parseTicks } from '@laihoe/demoparser2';
import type { PoseColumns } from './los/sight';

export type Row = Record<string, any>;

/** What `parseDemo` reads from a demo. Later reads depend on earlier ones: the events say which ticks to sample. */
export interface DemoSource {
  header(): Row;
  events(names: string[], playerProps: string[], otherProps: string[]): Row[];
  /** One row per player and tick. */
  ticks(props: string[], ticks: number[]): Row[];
  /** The same as columns, for the visibility grid, which is too large for rows. Null when there is nothing. */
  columns(props: string[], ticks: number[]): PoseColumns | null;
}

/** A demo starts with a 16-byte header. The native parser aborts the whole process on anything shorter. */
const MIN_DEMO_BYTES = 16;

/** Reads a `.dem` file through demoparser2. Each call is one pass over the file. */
export function demoparserSource(buf: Buffer): DemoSource {
  if (buf.length < MIN_DEMO_BYTES) throw new Error('File is too small to be a CS2 demo');
  return {
    header: () => parseHeader(buf) ?? {},
    events: (names, playerProps, otherProps) => parseEvents(buf, names, playerProps, otherProps) ?? [],
    ticks: (props, ticks) => parseTicks(buf, props, ticks) ?? [],
    columns: (props, ticks) => parseTicks(buf, props, ticks, undefined, true) as PoseColumns | null,
  };
}
