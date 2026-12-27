import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import App from '../App';
import {
  MEDIA_ALLOWED_HEADER_NAMES,
  decodeProxyHeadersParam,
  isValidHttpUrl,
  sanitizeHeaders,
} from '../lib/proxyUtils';

describe('App smoke test', () => {
  it('renders the initial SHARKWAVE brand mark', () => {
    render(<App />);
    expect(screen.getByText('SHARKWAVE')).toBeInTheDocument();
  });
});

describe('proxyUtils', () => {
  it('strips hop-by-hop headers case-insensitively and preserves valid ASCII headers', () => {
    const cleaned = sanitizeHeaders({
      Host: 'music.example.com',
      'Content-Length': '123',
      Connection: 'keep-alive',
      'Transfer-Encoding': 'chunked',
      'Accept-Encoding': 'gzip, deflate',
      Referer: 'https://music.163.com/',
      'User-Agent': 'VinylStage/0.1',
      Cookie: 'os=pc; appver=2.9.7',
    });

    expect(cleaned).toEqual({
      Referer: 'https://music.163.com/',
      'User-Agent': 'VinylStage/0.1',
      Cookie: 'os=pc; appver=2.9.7',
    });
  });

  it('strips non-ASCII characters and CRLF injection from header values', () => {
    const cleaned = sanitizeHeaders({
      Referer: 'https://example.com/\r\nX-Injected: yes',
      'User-Agent': 'Player/1.0 音乐播放器',
      'X-Empty-After-Strip': '中文头值',
      'X-Null': null,
      'X-Undef': undefined,
      'Bad Header Name': 'value',
    });

    expect(cleaned).toEqual({
      Referer: 'https://example.com/ X-Injected: yes',
      'User-Agent': 'Player/1.0',
    });
  });

  it('filters headers when allowedNames is specified', () => {
    const cleaned = sanitizeHeaders(
      {
        Referer: 'https://y.qq.com/',
        'User-Agent': 'VinylStage/0.1',
        'X-Custom-Header': 'blocked',
      },
      { allowedNames: MEDIA_ALLOWED_HEADER_NAMES },
    );

    expect(cleaned).toEqual({
      Referer: 'https://y.qq.com/',
      'User-Agent': 'VinylStage/0.1',
    });
  });

  it('decodes base64 JSON media proxy headers and handles malformed input safely', () => {
    const raw = JSON.stringify({
      Referer: 'https://music.163.com/',
      Host: 'evil.example.com',
      'X-Not-Allowed': 'nope',
      Cookie: 'token=abc',
    });
    const base64Url = btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    expect(decodeProxyHeadersParam(base64Url)).toEqual({
      Referer: 'https://music.163.com/',
      Cookie: 'token=abc',
    });
    expect(decodeProxyHeadersParam('%%%not-base64%%%')).toEqual({});
    expect(decodeProxyHeadersParam('')).toEqual({});
    expect(decodeProxyHeadersParam(null)).toEqual({});
  });

  it('validates http and https URLs only', () => {
    expect(isValidHttpUrl('https://music.163.com/api/song/url')).toBe(true);
    expect(isValidHttpUrl('http://127.0.0.1:8080/audio.mp3')).toBe(true);
    expect(isValidHttpUrl('file:///etc/passwd')).toBe(false);
    expect(isValidHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isValidHttpUrl('')).toBe(false);
  });
});
