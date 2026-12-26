import { describe, expect, it } from 'vitest';
import { findActiveLyricIndex, parseLrc } from '../lib/lrcParser';

describe('lrcParser', () => {
  it('parses standard LRC lines with CRLF, LF, and CR endings and strips metadata tags', () => {
    const raw = [
      '\uFEFF[ti:Amber Dusk]',
      '[ar:VinylStage]',
      '[al:Nocturne]',
      '[by:Tester]',
      '[offset:200]',
      '[00:01.25]First line',
      '[00:05.500]Second line',
      '[00:09]Third line',
    ].join('\r\n') + '\r[00:12.5]Fourth line\n';

    const lines = parseLrc(raw);
    expect(lines).toEqual([
      { time: 1.25, text: 'First line' },
      { time: 5.5, text: 'Second line' },
      { time: 9, text: 'Third line' },
      { time: 12.5, text: 'Fourth line' },
    ]);
  });

  it('expands multi-timestamp chorus lines and sorts entries chronologically', () => {
    const raw = [
      '[01:05.50][00:12.00]Chorus echoes in glass',
      '[00:04.00]Intro verse',
      '[00:30.25]Bridge softly fades',
    ].join('\n');

    const lines = parseLrc(raw);
    expect(lines).toEqual([
      { time: 4, text: 'Intro verse' },
      { time: 12, text: 'Chorus echoes in glass' },
      { time: 30.25, text: 'Bridge softly fades' },
      { time: 65.5, text: 'Chorus echoes in glass' },
    ]);
  });

  it('merges duplicate-timestamp lines within 0.05s into bilingual translation entries', () => {
    const raw = [
      '[00:10.00]暮色落在唱片边缘',
      '[00:10.04]Dusk settles on the vinyl edge',
      '[00:20.00]灯影穿过透明玻璃',
      '[00:20.05]Lantern light drifts through clear glass',
      '[00:30.00]Same line twice',
      '[00:30.01]Same line twice',
      '[00:40.00]Too far apart original',
      '[00:40.08]Too far apart second',
    ].join('\n');

    const lines = parseLrc(raw);
    expect(lines).toEqual([
      {
        time: 10,
        text: '暮色落在唱片边缘',
        translation: 'Dusk settles on the vinyl edge',
      },
      {
        time: 20,
        text: '灯影穿过透明玻璃',
        translation: 'Lantern light drifts through clear glass',
      },
      { time: 30, text: 'Same line twice' },
      { time: 40, text: 'Too far apart original' },
      { time: 40.08, text: 'Too far apart second' },
    ]);
  });

  it('safely ignores malformed lines, invalid timestamps, and blank lyrics', () => {
    const raw = [
      '',
      'plain text without timestamps',
      '[bad:tag]something',
      '[00:ab]broken seconds',
      '[00:75.00]out of range seconds',
      '[00:15.00]   ',
      '[00:18.20]Valid lyric survives',
    ].join('\n');

    expect(parseLrc(raw)).toEqual([{ time: 18.2, text: 'Valid lyric survives' }]);
    expect(parseLrc('')).toEqual([]);
  });

  it('finds the active lyric index accurately including empty and pre-first-line cases', () => {
    const lines = parseLrc('[00:05.00]A\n[00:10.00]B\n[00:20.50]C');

    expect(findActiveLyricIndex([], 10)).toBe(-1);
    expect(findActiveLyricIndex(lines, -1)).toBe(-1);
    expect(findActiveLyricIndex(lines, 4.99)).toBe(-1);
    expect(findActiveLyricIndex(lines, 5)).toBe(0);
    expect(findActiveLyricIndex(lines, 9.99)).toBe(0);
    expect(findActiveLyricIndex(lines, 10)).toBe(1);
    expect(findActiveLyricIndex(lines, 15)).toBe(1);
    expect(findActiveLyricIndex(lines, 20.5)).toBe(2);
    expect(findActiveLyricIndex(lines, 999)).toBe(2);
    expect(findActiveLyricIndex(lines, Number.NaN)).toBe(-1);
  });
});
