import type { LyricLine } from '../types/music';

const LEADING_TIMESTAMP_RE = /^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/;
const MERGE_TOLERANCE_SEC = 0.05 + 1e-9;

interface RawLyricEntry {
  time: number;
  text: string;
  order: number;
}

function parseLeadingTimestamps(line: string): { times: number[]; text: string } {
  const times: number[] = [];
  let rest = line;

  while (true) {
    const match = LEADING_TIMESTAMP_RE.exec(rest);
    if (!match) {
      break;
    }

    const minutes = Number.parseInt(match[1], 10);
    const seconds = Number.parseInt(match[2], 10);
    const fractionStr = match[3];

    if (seconds >= 60 || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
      return { times: [], text: '' };
    }

    const fraction = fractionStr ? Number(`0.${fractionStr}`) : 0;
    times.push(minutes * 60 + seconds + fraction);
    rest = rest.slice(match[0].length);
  }

  return { times, text: rest.trim() };
}

/**
 * Parses LRC text into sorted LyricLine entries, expanding multi-timestamp lines,
 * stripping metadata/malformed lines, and merging bilingual lines within 0.05s.
 */
export function parseLrc(raw: string): LyricLine[] {
  if (!raw || typeof raw !== 'string') {
    return [];
  }

  const lines = raw.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const entries: RawLyricEntry[] = [];
  let order = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      continue;
    }

    const { times, text } = parseLeadingTimestamps(trimmed);
    if (times.length === 0 || !text) {
      continue;
    }

    for (const time of times) {
      entries.push({ time, text, order });
      order += 1;
    }
  }

  entries.sort((a, b) => a.time - b.time || a.order - b.order);

  const merged: LyricLine[] = [];
  for (const entry of entries) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(entry.time - prev.time) <= MERGE_TOLERANCE_SEC) {
      if (!prev.translation && entry.text !== prev.text) {
        prev.translation = entry.text;
      }
      continue;
    }

    merged.push({
      time: Number(entry.time.toFixed(3)),
      text: entry.text,
    });
  }

  return merged;
}

/**
 * Returns the index of the latest lyric line whose time <= timeSec,
 * or -1 when lines are empty or timeSec precedes the first lyric line.
 */
export function findActiveLyricIndex(lines: LyricLine[], timeSec: number): number {
  if (lines.length === 0 || !Number.isFinite(timeSec) || timeSec < lines[0].time) {
    return -1;
  }

  let low = 0;
  let high = lines.length - 1;
  let result = 0;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].time <= timeSec) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return result;
}
