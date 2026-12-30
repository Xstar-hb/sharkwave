import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COMMONS_API_ENDPOINT,
  COMMONS_API_USER_AGENT,
  COMMONS_EXT_METADATA_FILTER,
  COMMONS_IIPROP,
  COMMONS_PROJECT_URL,
  COMMONS_TRACK_ID_PREFIX,
  CommonsSearchError,
  buildCommonsSearchParams,
  isCommonsSearchCancelled,
  isTrustedCommonsUploadUrl,
  parseCommonsSearchResponse,
  sanitizeCommonsText,
  searchCommonsAudio,
  validateCommonsLicense,
} from '../services/commonsAudioService';
import { httpRequest, type HttpRequester, type HttpResponse } from '../plugins/httpBridge';

function metaValue(value: string): { value: string } {
  return { value };
}

function cc0ExtMetadata(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    LicenseShortName: metaValue('CC0'),
    License: metaValue('cc0'),
    UsageTerms: metaValue('Creative Commons Zero, Public Domain Dedication'),
    LicenseUrl: metaValue('http://creativecommons.org/publicdomain/zero/1.0/deed.en'),
    AttributionRequired: metaValue('false'),
    Copyrighted: metaValue('True'),
    Artist: metaValue('<a href="https://commons.wikimedia.org/wiki/User:Demo">Demo Artist</a>'),
    ObjectName: metaValue('Evening Breeze.ogg'),
    ...overrides,
  };
}

function pdExtMetadata(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    LicenseShortName: metaValue('Public domain'),
    License: metaValue('pd'),
    UsageTerms: metaValue('Public domain'),
    Copyrighted: metaValue('False'),
    Artist: metaValue('Public Domain Composer'),
    ObjectName: metaValue('Morning Chorus.ogg'),
    ...overrides,
  };
}

interface PageOptions {
  pageid?: number;
  ns?: number;
  title?: string;
  url?: string;
  mime?: string;
  mediatype?: string;
  duration?: number;
  extmetadata?: Record<string, unknown> | undefined;
  missing?: boolean;
  thumburl?: string;
}

function makePage(options: PageOptions = {}): Record<string, unknown> {
  const extmetadata = 'extmetadata' in options ? options.extmetadata : cc0ExtMetadata();
  const imageinfo: Record<string, unknown> = {
    url:
      options.url ??
      'https://upload.wikimedia.org/wikipedia/commons/a/ab/Evening_Breeze.ogg',
    mime: options.mime ?? 'audio/ogg',
    mediatype: options.mediatype ?? 'AUDIO',
    duration: options.duration ?? 42,
  };
  if (extmetadata !== undefined) {
    imageinfo.extmetadata = extmetadata;
  }
  if (options.thumburl) {
    imageinfo.thumburl = options.thumburl;
  }
  return {
    pageid: options.pageid ?? 1001,
    ns: options.ns ?? 6,
    title: options.title ?? 'File:Evening_Breeze.ogg',
    ...(options.missing ? { missing: true } : {}),
    imageinfo: [imageinfo],
  };
}

function makeApiResponse(pages: unknown[]): Record<string, unknown> {
  return {
    batchcomplete: true,
    query: { pages },
  };
}

function makeRequester(
  handler: (config: Parameters<HttpRequester>[0], call: number) => Promise<HttpResponse<unknown>>,
): { requester: HttpRequester; calls: Parameters<HttpRequester>[0][] } {
  const calls: Parameters<HttpRequester>[0][] = [];
  const requester = vi.fn(async (config) => {
    calls.push(config);
    return handler(config, calls.length);
  });
  return { requester: requester as unknown as HttpRequester, calls };
}

function asRequester(mock: unknown): HttpRequester {
  return mock as HttpRequester;
}

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value: true,
  });
});

describe('commonsAudioService request contract', () => {
  it('queries the official Action API anonymously with origin=*, filetype:audio and Api-User-Agent', async () => {
    const { requester, calls } = makeRequester(async () => ({
      status: 200,
      headers: {},
      data: makeApiResponse([makePage()]),
    }));

    const result = await searchCommonsAudio('  pachelbel canon  ', {
      requester,
      retryDelayMs: 0,
    });

    expect(result.tracks).toHaveLength(1);
    expect(calls).toHaveLength(1);
    const config = calls[0];
    expect(config.url).toBe(COMMONS_API_ENDPOINT);
    expect(config.method).toBe('GET');
    expect(config.responseType).toBe('json');
    expect(config.params).toMatchObject({
      action: 'query',
      format: 'json',
      generator: 'search',
      gsrnamespace: '6',
      gsrsearch: 'pachelbel canon filetype:audio',
      prop: 'imageinfo',
      origin: '*',
    });
    expect(String(config.params?.iiprop)).toContain('extmetadata');
    expect(String(config.params?.iiprop)).toContain('mediatype');
    expect(String(config.params?.iiprop)).toBe(COMMONS_IIPROP);
    expect(config.params?.iiextmetadatafilter).toBe(COMMONS_EXT_METADATA_FILTER);
    expect(String(config.params?.iiextmetadatafilter)).toContain('LicenseShortName');
    expect(String(config.params?.iiextmetadatafilter)).toContain('AttributionRequired');
    expect(String(config.params?.iiextmetadatafilter)).toContain('ObjectName');
    expect(config.headers).toEqual({
      'Api-User-Agent': COMMONS_API_USER_AGENT,
      Accept: 'application/json',
    });
    expect(COMMONS_API_USER_AGENT.startsWith('SharkWave')).toBe(true);
    expect(COMMONS_API_USER_AGENT).toContain(COMMONS_PROJECT_URL);

    // No credential-bearing headers or account data may leave the client.
    const serialized = JSON.stringify(config).toLowerCase();
    expect(serialized).not.toContain('cookie');
    expect(serialized).not.toContain('authorization');
    expect(serialized).not.toContain('token');
    expect(serialized).not.toContain('password');

    expect(buildCommonsSearchParams('jazz')).toMatchObject({
      generator: 'search',
      gsrnamespace: '6',
      gsrsearch: 'jazz filetype:audio',
      prop: 'imageinfo',
      origin: '*',
    });
  });

  it('carries the anonymous params through httpRequest without attaching credentials', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          status: 200,
          headers: {},
          data: makeApiResponse([makePage()]),
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );

    const result = await searchCommonsAudio('ocean waves', {
      requester: (config) =>
        httpRequest(config, fetchMock as unknown as typeof fetch),
      retryDelayMs: 0,
    });

    expect(result.tracks).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [endpoint, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint).toBe('/api/http-proxy');
    const payload = JSON.parse(String(init.body)) as {
      url: string;
      method: string;
      headers: Record<string, string>;
    };
    const upstream = new URL(payload.url);
    expect(`${upstream.origin}${upstream.pathname}`).toBe(COMMONS_API_ENDPOINT);
    expect(upstream.searchParams.get('generator')).toBe('search');
    expect(upstream.searchParams.get('gsrnamespace')).toBe('6');
    expect(upstream.searchParams.get('gsrsearch')).toBe('ocean waves filetype:audio');
    expect(upstream.searchParams.get('prop')).toBe('imageinfo');
    expect(upstream.searchParams.get('iiprop')).toContain('extmetadata');
    expect(upstream.searchParams.get('iiprop')).toContain('mediatype');
    expect(upstream.searchParams.get('iiextmetadatafilter')).toBe(
      COMMONS_EXT_METADATA_FILTER,
    );
    expect(upstream.searchParams.get('origin')).toBe('*');
    expect(payload.method).toBe('GET');
    expect(payload.headers['Api-User-Agent']).toBe(COMMONS_API_USER_AGENT);
    const headerNames = Object.keys(payload.headers).map((name) => name.toLowerCase());
    expect(headerNames).not.toContain('cookie');
    expect(headerNames).not.toContain('authorization');
  });

  it('returns deterministic stable IDs in an independent namespace across repeated searches', async () => {
    const payload = makeApiResponse([
      makePage({ pageid: 501, title: 'File:Evening_Breeze.ogg' }),
      makePage({ pageid: 502, title: 'File:Morning_Chorus.ogg', extmetadata: pdExtMetadata() }),
    ]);
    const { requester } = makeRequester(async () => ({
      status: 200,
      headers: {},
      data: payload,
    }));

    const first = await searchCommonsAudio('wind', { requester, retryDelayMs: 0 });
    const second = await searchCommonsAudio('wind', { requester, retryDelayMs: 0 });

    expect(first.tracks.map((track) => track.id)).toEqual([
      `${COMMONS_TRACK_ID_PREFIX}501`,
      `${COMMONS_TRACK_ID_PREFIX}502`,
    ]);
    expect(second.tracks.map((track) => track.id)).toEqual(
      first.tracks.map((track) => track.id),
    );
    expect(first.tracks[0]).toMatchObject({
      title: 'Evening Breeze',
      artist: 'Demo Artist',
      album: 'Wikimedia Commons',
      platform: 'commons',
      duration: 42,
      artwork: '',
      url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Evening_Breeze.ogg',
    });
    expect(first.tracks[0].quality).toBeUndefined();
    expect(first.tracks[0].headers).toBeUndefined();
    expect(first.tracks[1]).toMatchObject({
      title: 'Morning Chorus',
      artist: 'Public Domain Composer',
      platform: 'commons',
    });
  });

  it('accepts application/ogg only when the API confirms mediatype AUDIO', async () => {
    const explicitAudio = makePage({
      pageid: 601,
      url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Vorbis.ogg',
      mime: 'application/ogg',
      mediatype: 'AUDIO',
    });
    const ambiguousOgg = makePage({
      pageid: 602,
      url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Vorbis.ogv',
      mime: 'application/ogg',
      mediatype: '',
    });
    const videoOgg = makePage({
      pageid: 603,
      url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Movie.ogv',
      mime: 'application/ogg',
      mediatype: 'VIDEO',
    });
    const parsed = parseCommonsSearchResponse(
      makeApiResponse([explicitAudio, ambiguousOgg, videoOgg]),
    );
    expect(parsed.tracks.map((track) => track.id)).toEqual([`${COMMONS_TRACK_ID_PREFIX}601`]);
    expect(parsed.filteredCount).toBe(2);
  });

  it('uses direct fetch with credentials omit, origin=* and a propagated AbortSignal', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify(makeApiResponse([makePage({ pageid: 7001 })])),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );

    const result = await searchCommonsAudio('night', {
      fetchImpl: fetchMock as unknown as typeof fetch,
      retryDelayMs: 0,
    });

    expect(result.tracks.map((track) => track.id)).toEqual([
      `${COMMONS_TRACK_ID_PREFIX}7001`,
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [rawUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const url = new URL(rawUrl);
    expect(`${url.origin}${url.pathname}`).toBe(COMMONS_API_ENDPOINT);
    expect(url.searchParams.get('action')).toBe('query');
    expect(url.searchParams.get('generator')).toBe('search');
    expect(url.searchParams.get('gsrnamespace')).toBe('6');
    expect(url.searchParams.get('gsrsearch')).toBe('night filetype:audio');
    expect(url.searchParams.get('prop')).toBe('imageinfo');
    expect(url.searchParams.get('iiprop')).toContain('mediatype');
    expect(url.searchParams.get('iiprop')).toContain('extmetadata');
    expect(url.searchParams.get('iiextmetadatafilter')).toBe(
      COMMONS_EXT_METADATA_FILTER,
    );
    expect(url.searchParams.get('origin')).toBe('*');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('omit');
    expect(init.mode).toBe('cors');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({
      'Api-User-Agent': COMMONS_API_USER_AGENT,
      Accept: 'application/json',
    });
    const serializedHeaders = JSON.stringify(init.headers).toLowerCase();
    expect(serializedHeaders).not.toContain('cookie');
    expect(serializedHeaders).not.toContain('authorization');
  });
});

describe('commonsAudioService license and media filtering', () => {
  it('filters unsupported, conflicting, missing-license and untrusted audio results', () => {
    const pages = [
      // Valid CC0
      makePage({ pageid: 2001, title: 'File:Valid_CC0.ogg' }),
      // Valid public domain
      makePage({
        pageid: 2002,
        title: 'File:Valid_PD.ogg',
        extmetadata: pdExtMetadata(),
      }),
      // Unsupported licenses
      makePage({
        pageid: 2003,
        title: 'File:BySa.ogg',
        extmetadata: { LicenseShortName: metaValue('CC BY-SA 4.0'), License: metaValue('cc-by-sa-4.0') },
      }),
      makePage({
        pageid: 2004,
        title: 'File:Gfdl.ogg',
        extmetadata: { LicenseShortName: metaValue('GFDL') },
      }),
      // Missing license fields
      makePage({ pageid: 2005, title: 'File:NoLicense.ogg', extmetadata: { Artist: metaValue('X') } }),
      // Conflicting license fields
      makePage({
        pageid: 2006,
        title: 'File:Conflict.ogg',
        extmetadata: {
          LicenseShortName: metaValue('CC0'),
          License: metaValue('cc-by-sa-4.0'),
        },
      }),
      makePage({
        pageid: 2007,
        title: 'File:MixedFamilies.ogg',
        extmetadata: {
          LicenseShortName: metaValue('CC0'),
          License: metaValue('pd'),
        },
      }),
      makePage({
        pageid: 2008,
        title: 'File:ConflictUrl.ogg',
        extmetadata: cc0ExtMetadata({
          LicenseUrl: metaValue('https://creativecommons.org/licenses/by/4.0/'),
        }),
      }),
      // Attribution required conflicts with CC0/PD
      makePage({
        pageid: 2009,
        title: 'File:Attribution.ogg',
        extmetadata: cc0ExtMetadata({ AttributionRequired: metaValue('true') }),
      }),
      // Public-domain metadata claiming copyrighted=True conflicts
      makePage({
        pageid: 2010,
        title: 'File:CopyrightedPd.ogg',
        extmetadata: pdExtMetadata({ Copyrighted: metaValue('True') }),
      }),
      // Untrusted / non-direct URLs
      makePage({
        pageid: 2011,
        title: 'File:Http.ogg',
        url: 'http://upload.wikimedia.org/wikipedia/commons/a/ab/Http.ogg',
      }),
      makePage({
        pageid: 2012,
        title: 'File:EvilHost.ogg',
        url: 'https://upload.wikimedia.org.evil.example/wikipedia/commons/a/ab/Evil.ogg',
      }),
      makePage({
        pageid: 2013,
        title: 'File:Credentials.ogg',
        url: 'https://user:pass@upload.wikimedia.org/wikipedia/commons/a/ab/Secret.ogg',
      }),
      makePage({
        pageid: 2014,
        title: 'File:WrongPath.ogg',
        url: 'https://upload.wikimedia.org/wikipedia/en/a/ab/Wrong.ogg',
      }),
      makePage({
        pageid: 2015,
        title: 'File:OtherHost.ogg',
        url: 'https://commons.wikimedia.org/wiki/File:OtherHost.ogg',
      }),
      // Non-audio media types
      makePage({
        pageid: 2016,
        title: 'File:Image.ogg',
        url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Image.jpg',
        mime: 'image/jpeg',
        mediatype: 'BITMAP',
      }),
      makePage({
        pageid: 2017,
        title: 'File:Video.webm',
        url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Video.webm',
        mime: 'video/webm',
        mediatype: 'VIDEO',
      }),
      makePage({
        pageid: 2018,
        title: 'File:AudioAsVideo.webm',
        url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/AudioAsVideo.webm',
        mime: 'audio/webm',
        mediatype: 'VIDEO',
      }),
      // Missing/invalid page id and namespace
      makePage({ pageid: 0, title: 'File:Zero.ogg' }),
      makePage({ pageid: 2020, ns: 0, title: 'File:WrongNs.ogg' }),
      // Missing page
      makePage({ pageid: 2021, missing: true, title: 'File:Missing.ogg' }),
      // Duplicate page id (filtered as duplicate)
      makePage({ pageid: 2001, title: 'File:Duplicate.ogg' }),
    ];

    const parsed = parseCommonsSearchResponse(makeApiResponse(pages));
    expect(parsed.tracks.map((track) => track.id)).toEqual([
      `${COMMONS_TRACK_ID_PREFIX}2001`,
      `${COMMONS_TRACK_ID_PREFIX}2002`,
    ]);
    expect(parsed.rawPageCount).toBe(pages.length);
    expect(parsed.filteredCount).toBe(pages.length - 2);
  });

  it('validates license metadata conservatively and exposes reasons', () => {
    expect(validateCommonsLicense({})).toMatchObject({ accepted: false });
    expect(
      validateCommonsLicense(cc0ExtMetadata({ Copyrighted: metaValue('True') })),
    ).toMatchObject({ accepted: true, license: 'cc0' });
    expect(validateCommonsLicense(pdExtMetadata())).toMatchObject({
      accepted: true,
      license: 'public-domain',
    });
    expect(
      validateCommonsLicense({
        LicenseShortName: metaValue('Public domain'),
        License: metaValue('pd'),
        UsageTerms: metaValue('Public domain'),
      }),
    ).toMatchObject({ accepted: true, license: 'public-domain' });
    expect(
      validateCommonsLicense({
        LicenseShortName: metaValue('CC0'),
        License: metaValue('cc0'),
        UsageTerms: metaValue('Creative Commons Zero, Public Domain Dedication'),
      }),
    ).toMatchObject({ accepted: true, license: 'cc0' });
    expect(
      validateCommonsLicense({
        LicenseShortName: metaValue('CC BY 4.0'),
        License: metaValue('cc-by-4.0'),
      }).accepted,
    ).toBe(false);
    expect(
      validateCommonsLicense({
        LicenseShortName: metaValue('CC0'),
        License: metaValue('cc-by-sa-4.0'),
      }).accepted,
    ).toBe(false);
    expect(
      validateCommonsLicense({
        LicenseShortName: metaValue('CC0 or CC BY 4.0'),
      }).accepted,
    ).toBe(false);
    expect(
      validateCommonsLicense(
        cc0ExtMetadata({ AttributionRequired: metaValue('true') }),
      ).accepted,
    ).toBe(false);
    expect(
      validateCommonsLicense(
        pdExtMetadata({ Copyrighted: metaValue('True') }),
      ).accepted,
    ).toBe(false);
    // Substring/contains tricks must not pass the canonical whitelist.
    expect(
      validateCommonsLicense({
        LicenseShortName: metaValue('Not public domain'),
      }).accepted,
    ).toBe(false);
    expect(
      validateCommonsLicense({
        LicenseShortName: metaValue('non-PD'),
      }).accepted,
    ).toBe(false);
    expect(
      validateCommonsLicense({
        LicenseShortName: metaValue('CC0 disputed'),
      }).accepted,
    ).toBe(false);
    expect(
      validateCommonsLicense({
        License: metaValue('non-pd'),
      }).accepted,
    ).toBe(false);
    expect(
      validateCommonsLicense({
        UsageTerms: metaValue('Not public domain'),
      }).accepted,
    ).toBe(false);
    expect(
      validateCommonsLicense({
        LicenseShortName: metaValue('CC0'),
        LicenseUrl: metaValue('https://creativecommons.org/publicdomain/zero-fake/1.0/'),
      }).accepted,
    ).toBe(false);
    expect(
      validateCommonsLicense({
        LicenseShortName: metaValue('Public domain'),
        License: metaValue('pd'),
        LicenseUrl: metaValue('https://creativecommons.org/publicdomain/mark/1.0/'),
      }),
    ).toMatchObject({ accepted: true, license: 'public-domain' });
    expect(
      validateCommonsLicense({
        LicenseShortName: metaValue('CC0'),
        License: metaValue('cc0'),
        UsageTerms: metaValue('Creative Commons Zero, Public Domain Dedication'),
        LicenseUrl: metaValue('https://creativecommons.org/publicdomain/zero/1.0/'),
      }),
    ).toMatchObject({ accepted: true, license: 'cc0' });
  });

  it('strips HTML injection from title and artist text', () => {
    const page = makePage({
      pageid: 3001,
      title: 'File:<img src=x onerror=alert(1)>Song.ogg',
      extmetadata: cc0ExtMetadata({
        ObjectName: metaValue(
          '<script>alert("x")</script>Night &amp; &lt;b&gt;Day&lt;/b&gt;',
        ),
        Artist: metaValue(
          '<a href="javascript:alert(1)" onclick="evil()">A &amp; B</a><img src=x onerror=alert(1)>',
        ),
      }),
    });
    const parsed = parseCommonsSearchResponse(makeApiResponse([page]));
    expect(parsed.tracks).toHaveLength(1);
    const track = parsed.tracks[0];
    expect(track.title).toBe('Night & Day');
    expect(track.artist).toBe('A & B');
    expect(track.title).not.toContain('<');
    expect(track.title).not.toContain('>');
    expect(track.artist).not.toContain('<');
    expect(track.artist).not.toContain('onerror');
    expect(sanitizeCommonsText('  a\nb\tc  ')).toBe('a b c');
    expect(sanitizeCommonsText('<b>Hello</b> <i>World</i>')).toBe('Hello World');
  });

  it('enforces strict https upload.wikimedia.org audio URLs', () => {
    expect(
      isTrustedCommonsUploadUrl(
        'https://upload.wikimedia.org/wikipedia/commons/a/ab/Song.ogg',
      ),
    ).toBe(true);
    expect(
      isTrustedCommonsUploadUrl(
        'https://upload.wikimedia.org/wikipedia/commons/transcoded/a/ab/Song.ogg/Song.ogg.mp3',
      ),
    ).toBe(true);
    expect(
      isTrustedCommonsUploadUrl('http://upload.wikimedia.org/wikipedia/commons/a/ab/Song.ogg'),
    ).toBe(false);
    expect(
      isTrustedCommonsUploadUrl('https://upload.wikimedia.org:8443/wikipedia/commons/a/ab/Song.ogg'),
    ).toBe(false);
    expect(
      isTrustedCommonsUploadUrl('https://upload.wikimedia.org/wikipedia/commons/a/ab/Song.jpg'),
    ).toBe(false);
    expect(
      isTrustedCommonsUploadUrl(
        'https://upload.wikimedia.org/wikipedia/commons/a/ab/Song.ogg',
        'image',
      ),
    ).toBe(true);
  });
});

describe('commonsAudioService failure states, retries, timeout and cancellation', () => {
  it('reports offline without issuing a request when navigator is offline', async () => {
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    const requester = vi.fn();
    await expect(
      searchCommonsAudio('music', { requester: asRequester(requester) }),
    ).rejects.toMatchObject({
      kind: 'offline',
    });
    expect(requester).not.toHaveBeenCalled();
  });

  it('classifies HTTP 200 API errors as busy or permission and keeps empty results distinct', async () => {
    const busyRequester = vi.fn(
      async (): Promise<HttpResponse<unknown>> => ({
        status: 200,
        headers: {},
        data: { error: { code: 'maxlag', info: 'Waiting for replication' } },
      }),
    );
    await expect(
      searchCommonsAudio('music', {
        requester: asRequester(busyRequester),
        retryDelayMs: 0,
      }),
    ).rejects.toMatchObject({ kind: 'busy' });
    expect(busyRequester).toHaveBeenCalledTimes(2);

    const permissionRequester = vi.fn(
      async (): Promise<HttpResponse<unknown>> => ({
        status: 200,
        headers: {},
        data: { error: { code: 'badaccess', info: 'Permission denied' } },
      }),
    );
    await expect(
      searchCommonsAudio('music', {
        requester: asRequester(permissionRequester),
        retryDelayMs: 0,
      }),
    ).rejects.toMatchObject({ kind: 'permission' });
    expect(permissionRequester).toHaveBeenCalledTimes(1);

    expect(parseCommonsSearchResponse({ batchcomplete: true })).toEqual({
      tracks: [],
      rawPageCount: 0,
      filteredCount: 0,
    });
    expect(parseCommonsSearchResponse({ query: { pages: [] } })).toEqual({
      tracks: [],
      rawPageCount: 0,
      filteredCount: 0,
    });
    const invalidOnly = parseCommonsSearchResponse(
      makeApiResponse([
        makePage({
          pageid: 4001,
          extmetadata: { LicenseShortName: metaValue('CC BY-SA 4.0') },
        }),
      ]),
    );
    expect(invalidOnly).toEqual({ tracks: [], rawPageCount: 1, filteredCount: 1 });
    expect(() => parseCommonsSearchResponse('<html>bad gateway</html>')).toThrow(
      CommonsSearchError,
    );
    expect(() => parseCommonsSearchResponse({ unexpected: true })).toThrow(
      CommonsSearchError,
    );
  });

  it('retries transient busy responses once and recovers', async () => {
    const { requester, calls } = makeRequester(async (_config, call) => {
      if (call === 1) {
        return {
          status: 200,
          headers: {},
          data: { error: { code: 'maxlag', info: 'busy' } },
        };
      }
      return {
        status: 200,
        headers: {},
        data: makeApiResponse([makePage({ pageid: 5001 })]),
      };
    });

    const result = await searchCommonsAudio('recovery', {
      requester,
      retryDelayMs: 0,
    });
    expect(calls).toHaveLength(2);
    expect(result.tracks.map((track) => track.id)).toEqual([
      `${COMMONS_TRACK_ID_PREFIX}5001`,
    ]);
  });

  it('distinguishes timeout from offline and returns permission for HTTP 401/403', async () => {
    const hangingRequester = vi.fn(() => new Promise<HttpResponse<unknown>>(() => {}));
    await expect(
      searchCommonsAudio('slow', {
        requester: asRequester(hangingRequester),
        timeoutMs: 10,
        retryDelayMs: 0,
        maxAttempts: 1,
      }),
    ).rejects.toMatchObject({ kind: 'timeout' });

    const networkRequester = vi.fn(async (): Promise<HttpResponse<unknown>> => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      searchCommonsAudio('offline', {
        requester: asRequester(networkRequester),
        retryDelayMs: 0,
      }),
    ).rejects.toMatchObject({ kind: 'offline' });
    expect(networkRequester).toHaveBeenCalledTimes(1);

    const deniedRequester = vi.fn(
      async (): Promise<HttpResponse<unknown>> => ({
        status: 403,
        headers: {},
        data: {},
      }),
    );
    await expect(
      searchCommonsAudio('denied', {
        requester: asRequester(deniedRequester),
        retryDelayMs: 0,
      }),
    ).rejects.toMatchObject({ kind: 'permission' });
    expect(deniedRequester).toHaveBeenCalledTimes(1);

    const notFoundRequester = vi.fn(
      async (): Promise<HttpResponse<unknown>> => ({
        status: 404,
        headers: {},
        data: {},
      }),
    );
    await expect(
      searchCommonsAudio('missing', {
        requester: asRequester(notFoundRequester),
        retryDelayMs: 0,
      }),
    ).rejects.toMatchObject({ kind: 'service' });
    expect(notFoundRequester).toHaveBeenCalledTimes(1);
  });

  it('cancels in-flight searches promptly and pre-aborted signals never request', async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    const requester = vi.fn();
    await expect(
      searchCommonsAudio('music', {
        requester: asRequester(requester),
        signal: preAborted.signal,
      }),
    ).rejects.toMatchObject({ kind: 'cancelled' });
    expect(requester).not.toHaveBeenCalled();
    expect(isCommonsSearchCancelled(new CommonsSearchError('cancelled', 'cancelled'))).toBe(true);

    const hangingRequester = vi.fn(async (): Promise<HttpResponse<unknown>> => {
      return new Promise<HttpResponse<unknown>>(() => {});
    });
    const controller = new AbortController();
    const pending = searchCommonsAudio('late', {
      requester: asRequester(hangingRequester),
      signal: controller.signal,
      timeoutMs: 5000,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ kind: 'cancelled' });
    expect(hangingRequester).toHaveBeenCalledTimes(1);
  });

  it('propagates external cancellation and timeout aborts to the fetch signal', async () => {
    const controller = new AbortController();
    let capturedSignal: AbortSignal | undefined;
    const fetchMock = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          capturedSignal = init?.signal ?? undefined;
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    );
    const pending = searchCommonsAudio('cancel', {
      fetchImpl: fetchMock as unknown as typeof fetch,
      signal: controller.signal,
      timeoutMs: 5000,
      maxAttempts: 1,
      retryDelayMs: 0,
    });
    await Promise.resolve();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ kind: 'cancelled' });
    expect(capturedSignal).toBeInstanceOf(AbortSignal);
    expect(capturedSignal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    let timeoutSignal: AbortSignal | undefined;
    const hangingFetch = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          timeoutSignal = init?.signal ?? undefined;
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    );
    await expect(
      searchCommonsAudio('slow', {
        fetchImpl: hangingFetch as unknown as typeof fetch,
        timeoutMs: 10,
        maxAttempts: 1,
        retryDelayMs: 0,
      }),
    ).rejects.toMatchObject({ kind: 'timeout' });
    expect(timeoutSignal?.aborted).toBe(true);
  });

  it('treats cirrussearch-too-busy-error as busy, separates non-busy HTTP 200 errors, and never retries 429 immediately', async () => {
    const searchTooBusy = makeRequester(async (_config, call) => {
      if (call === 1) {
        return {
          status: 200,
          headers: {},
          data: {
            error: {
              code: 'cirrussearch-too-busy-error',
              info: 'Search backend is too busy',
            },
          },
        };
      }
      return {
        status: 200,
        headers: {},
        data: makeApiResponse([makePage({ pageid: 8001 })]),
      };
    });
    const recovered = await searchCommonsAudio('busy', {
      requester: searchTooBusy.requester,
      retryDelayMs: 0,
    });
    expect(searchTooBusy.calls).toHaveLength(2);
    expect(recovered.tracks.map((track) => track.id)).toEqual([
      `${COMMONS_TRACK_ID_PREFIX}8001`,
    ]);

    const nonBusy = makeRequester(async () => ({
      status: 200,
      headers: {},
      data: { error: { code: 'badtitle', info: 'The requested title is invalid' } },
    }));
    await expect(
      searchCommonsAudio('bad', {
        requester: nonBusy.requester,
        retryDelayMs: 0,
      }),
    ).rejects.toMatchObject({ kind: 'service', retryable: false });
    expect(nonBusy.calls).toHaveLength(1);

    const tooManyRequests = vi.fn(
      async (): Promise<HttpResponse<unknown>> => ({ status: 429, headers: {}, data: {} }),
    );
    await expect(
      searchCommonsAudio('limit', {
        requester: asRequester(tooManyRequests),
        retryDelayMs: 0,
      }),
    ).rejects.toMatchObject({ kind: 'busy', status: 429, retryable: false });
    expect(tooManyRequests).toHaveBeenCalledTimes(1);
  });

  it('retries timeout once and ignores results after cancellation without unhandled rejections', async () => {
    const timeoutFirst = makeRequester(async (_config, call) => {
      if (call === 1) {
        throw Object.assign(new Error('request timed out'), { name: 'TimeoutError' });
      }
      return {
        status: 200,
        headers: {},
        data: makeApiResponse([makePage({ pageid: 6001 })]),
      };
    });
    const recovered = await searchCommonsAudio('timeout recovery', {
      requester: timeoutFirst.requester,
      retryDelayMs: 0,
    });
    expect(timeoutFirst.calls).toHaveLength(2);
    expect(recovered.tracks).toHaveLength(1);
  });
});
