/**
 * Duets and group songs: which part sings which bit of each line, and how
 * that shows. A song file's `lineParts` has one entry per LRCLIB line:
 *   0, 1, …            one part sings the line
 *   "all"              everyone
 *   [[0, 0], [9, 1]]   split mid-line: from character 0 part 0, from character 9 part 1
 */
import type { LinePart } from './schema.ts';

export const MAX_PARTS = 4;

/** Part colours, picked to stay apart from each other and readable over video. */
export const PART_COLOURS = ['#5ad1ff', '#ff7ac8', '#a6e35a', '#ffa14a'] as const;
/** Lines for everyone. */
export const ALL_COLOUR = '#ffcc1a';

export type Who = number | 'all';

export function colourOf(who: Who): string {
  return who === 'all' ? ALL_COLOUR : (PART_COLOURS[who % PART_COLOURS.length] ?? ALL_COLOUR);
}

export interface Segment {
  /** Characters [start, end) of the line's text. */
  start: number;
  end: number;
  who: Who;
}

/**
 * The stretches of a line and who sings each. Split points past the end of
 * the text are dropped and out-of-order ones ignored, so a stale split can't
 * break the display.
 */
export function segmentsOf(text: string, part: LinePart | undefined): Segment[] {
  const length = text.length;
  if (part === undefined) return [{ start: 0, end: length, who: 'all' }];
  if (!Array.isArray(part)) return [{ start: 0, end: length, who: part }];

  const points: { at: number; who: Who }[] = [];
  for (const [at, who] of part) {
    if (at < 0 || at >= length) continue;
    if (points.length && at <= points[points.length - 1]!.at) continue;
    if (points.length && points[points.length - 1]!.who === who) continue; // same singer: no change
    points.push({ at, who });
  }
  if (!points.length) points.push({ at: 0, who: 0 });
  else points[0]!.at = 0; // whoever sings first sings from the start
  return points.map((p, i) => ({ start: p.at, end: points[i + 1]?.at ?? length, who: p.who }));
}

/** Who sings at the end of a line (for deciding whether the next one needs a name tag). */
export function lastWho(part: LinePart | undefined): Who | null {
  if (part === undefined) return null;
  if (!Array.isArray(part)) return part;
  return part.length ? part[part.length - 1]![1] : null;
}

export function firstWho(part: LinePart | undefined): Who | null {
  if (part === undefined) return null;
  if (!Array.isArray(part)) return part;
  return part.length ? part[0]![1] : null;
}

/** Which segments start a new singer, given who sang last: those get a name tag. */
export function tagged(segments: Segment[], before: Who | null): boolean[] {
  let previous = before;
  return segments.map((s) => {
    const changed = s.who !== previous;
    previous = s.who;
    return changed;
  });
}

/** The name to show for a part (or everyone). */
export function nameOf(who: Who, parts: { name: string }[]): string {
  return who === 'all' ? 'All' : (parts[who]?.name ?? `Part ${who + 1}`);
}

/**
 * A split's character positions for a line, from the word index where each
 * new singer starts (the parts editor works in words).
 */
export function wordStarts(text: string): number[] {
  const starts: number[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) starts.push(m.index);
  return starts;
}

/** Normalises a line's part: a split with one singer becomes that singer. */
export function simplify(part: LinePart): LinePart {
  if (!Array.isArray(part)) return part;
  const kept = part.filter((p, i) => i === 0 || p[1] !== part[i - 1]![1]);
  if (kept.length === 1) return kept[0]![1];
  return kept;
}

/** How many lines each part has (and everyone), for the editor's summary. */
export function countLines(lineParts: LinePart[], partCount: number): { who: Who; lines: number }[] {
  const counts = new Map<Who, number>();
  for (const p of lineParts) {
    for (const who of Array.isArray(p) ? [...new Set(p.map(([, w]) => w))] : [p]) {
      counts.set(who, (counts.get(who) ?? 0) + 1);
    }
  }
  const order: Who[] = [...Array.from({ length: partCount }, (_, i) => i), 'all'];
  return order.map((who) => ({ who, lines: counts.get(who) ?? 0 }));
}
