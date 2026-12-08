/**
 * What the lyrics show at a given lyric time. Pure: no DOM, no clock.
 *
 * LRCLIB lyrics are timed by line start only. A line's sweep runs from its
 * start to the next line's start, but never longer than the line could take
 * to sing (see `sungLength`), so a line followed by a long instrumental
 * doesn't crawl across the screen for twenty seconds.
 *
 *   intro         before the first line, intro ≤ 5 s or more than 3 s to go
 *   countdown     the last 3 s before the first line, when the intro is longer than 5 s;
 *                 also the last 3 s of an instrumental gap
 *   line          a line is being sung (progress 0 → 1)
 *   instrumental  a gap of more than 8 s between lines
 *   gap           a short pause between lines (the last line stays, fully swept)
 *   outro         after the last line
 */
import type { TimedLine } from '../shared/lrc.ts';

export type FrameKind = 'none' | 'intro' | 'countdown' | 'line' | 'gap' | 'instrumental' | 'outro';

export interface Frame {
  kind: FrameKind;
  /** The line on screen, or -1. */
  index: number;
  /** Sweep across the line on screen, 0 to 1. */
  progress: number;
  /** Countdown dots left (3, 2, 1), or 0. */
  dots: number;
  /** The next line to be sung, or -1. */
  next: number;
}

export const INTRO_COUNTDOWN_OVER = 5; // s: intros longer than this get a countdown
export const COUNTDOWN = 3; // s: dots, one per second
export const INSTRUMENTAL_OVER = 8; // s: gaps longer than this show the marker

/** Roughly how long a line takes to sing, in seconds. */
export function sungLength(text: string): number {
  return Math.min(10, Math.max(3, text.length * 0.12));
}

const sung = (line: TimedLine | undefined) => line !== undefined && line[1].trim() !== '';

/** The next sung (non-empty) line after `i`, or -1. */
export function nextSung(lines: TimedLine[], i: number): number {
  for (let k = i + 1; k < lines.length; k++) if (sung(lines[k])) return k;
  return -1;
}

/** When line `i`'s sweep ends: the next line's start, or sooner for a long gap. */
export function lineEnd(lines: TimedLine[], i: number): number {
  const [start, text] = lines[i]!;
  const nextStart = lines[i + 1]?.[0] ?? Infinity;
  return Math.min(nextStart, start + sungLength(text));
}

/** The last line starting at or before `t`, or -1. Binary search. */
export function lineAt(lines: TimedLine[], t: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]![0] <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

const dotsBefore = (start: number, t: number) => Math.min(COUNTDOWN, Math.ceil(start - t));

export function frameAt(lines: TimedLine[], t: number): Frame {
  const first = nextSung(lines, -1);
  if (first === -1) return { kind: 'none', index: -1, progress: 0, dots: 0, next: -1 };

  const i = lineAt(lines, t);
  const firstStart = lines[first]![0];

  // Before the first sung line (including any empty lines before it).
  if (i < first) {
    const countdown = firstStart > INTRO_COUNTDOWN_OVER && firstStart - t <= COUNTDOWN;
    return countdown
      ? { kind: 'countdown', index: -1, progress: 0, dots: dotsBefore(firstStart, t), next: first }
      : { kind: 'intro', index: -1, progress: 0, dots: 0, next: first };
  }

  const next = nextSung(lines, i);
  const nextStart = next === -1 ? Infinity : lines[next]![0];

  // An empty line marks a pause: treat it like the end of the line before it.
  let shown = i;
  while (shown >= 0 && !sung(lines[shown])) shown--;

  const [start] = lines[shown]!;
  const end = shown === i ? lineEnd(lines, shown) : Math.min(lines[i]![0], lineEnd(lines, shown));

  if (t < end) {
    const progress = end > start ? (t - start) / (end - start) : 1;
    return { kind: 'line', index: shown, progress: clamp01(progress), dots: 0, next };
  }

  if (next === -1) return { kind: 'outro', index: -1, progress: 0, dots: 0, next: -1 };

  if (nextStart - end > INSTRUMENTAL_OVER) {
    return nextStart - t <= COUNTDOWN
      ? { kind: 'countdown', index: -1, progress: 0, dots: dotsBefore(nextStart, t), next }
      : { kind: 'instrumental', index: -1, progress: 0, dots: 0, next };
  }

  return { kind: 'gap', index: shown, progress: 1, dots: 0, next };
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

// ---------------------------------------------------------------- the sweep inside a line

/**
 * How far through a line's text the sweep is, as a fractional character
 * index (0 to text.length), given the time progress through the line.
 *
 * LRCLIB only times line starts, so this is an estimate. Rather than move
 * at a steady pace across the letters, the sweep moves by syllables: each
 * word takes time in proportion to its vowel groups, spaces take none, and
 * a comma or similar holds the sweep for a moment.
 */
export function sweepIndex(text: string, progress: number): number {
  const weights = charWeights(text);
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return text.length * clamp01(progress);

  let target = clamp01(progress) * total;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i]!;
    if (target <= w) return w > 0 ? i + target / w : i;
    target -= w;
  }
  return text.length;
}

const PAUSE = 0.35; // a comma-like pause, in syllables
const WORD = /[\p{L}\p{N}'’]+/gu;
const VOWELS = /[aeiouyàáâäãåæèéêëìíîïòóôöõøœùúûüýÿ]+/giu;

/** Time weight of each character, in syllables. */
export function charWeights(text: string): number[] {
  const weights = new Array<number>(text.length).fill(0);
  for (const match of text.matchAll(WORD)) {
    const word = match[0];
    const syllables = Math.max(1, (word.match(VOWELS) ?? []).length - (/[^aeiouy]e$/i.test(word) && word.length > 3 ? 1 : 0));
    for (let k = 0; k < word.length; k++) weights[match.index + k] = syllables / word.length;
  }
  for (let i = 0; i < text.length; i++) {
    if (/[,;:.!?…—–]/.test(text[i]!) && i < text.length - 1) weights[i] = PAUSE;
  }
  return weights;
}

// ---------------------------------------------------------------- the chorus

const normalise = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Where the chorus starts, in lyric seconds, for the outro between songs.
 *
 * The hook is the repeated line that scores highest on repeats × words
 * (only lines sung 3 or more times count, when there are any, so a short
 * ad-lib can't win). Its first full occurrence, skipping the opening 10%
 * (usually an intro), is the chorus; the outro starts up to two repeated
 * lines earlier, so it builds into the hook rather than starting on it.
 * Null when no line repeats.
 *
 * Checked by hand against the first five songs: each starts in or just
 * before its chorus and reaches the hook within about 6 s.
 */
export function chorusStart(lines: TimedLine[]): number | null {
  const sungLines = lines.map(([t, text]) => ({ t, key: normalise(text) })).filter((l) => l.key.length > 0);
  if (sungLines.length < 4) return null;

  const counts = new Map<string, number>();
  for (const l of sungLines) counts.set(l.key, (counts.get(l.key) ?? 0) + 1);
  const floor = [...counts.values()].some((n) => n >= 3) ? 3 : 2;

  let hook = '';
  let best = 0;
  for (const [key, n] of counts) {
    if (n < floor) continue;
    const score = n * key.split(' ').length;
    if (score > best) {
      hook = key;
      best = score;
    }
  }
  if (!hook) return null;

  const end = sungLines[sungLines.length - 1]!.t;
  const occurrences = sungLines.filter((l) => l.key === hook);
  const first = occurrences.find((l) => l.t >= end * 0.1) ?? occurrences[0]!;

  let at = sungLines.indexOf(first);
  for (let steps = 0; steps < 2 && at > 0; steps++) {
    const before = sungLines[at - 1]!;
    if ((counts.get(before.key) ?? 0) < 2) break;
    if (sungLines[at]!.t - before.t > 8) break;
    at--;
  }
  return sungLines[at]!.t;
}
