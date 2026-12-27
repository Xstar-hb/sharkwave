import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {
  decodeProxyHeadersParam,
  headersToRecord,
  isValidHttpUrl,
  sanitizeHeaders,
} from './src/lib/proxyUtils';

const MAX_PROXY_BODY_BYTES = 2 * 1024 * 1024;
const HTTP_PROXY_TIMEOUT_MS = 15_000;
const MEDIA_FORWARDED_RESPONSE_HEADERS = [
  'content-type',
  'content-range',
  'accept-ranges',
  'content-length',
  'cache-control',
] as const;

interface HttpProxyPayload {
  url?: unknown;
  method?: unknown;
  headers?: unknown;
  body?: unknown;
  responseType?: unknown;
  followRedirects?: unknown;
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body exceeds 2 MB limit');
  }
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

function readRawBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new PayloadTooLargeError());
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleHttpProxy(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method Not Allowed' });
    return;
  }

  let payload: HttpProxyPayload;
  try {
    const raw = await readRawBody(req, MAX_PROXY_BODY_BYTES);
    payload = raw ? (JSON.parse(raw) as HttpProxyPayload) : {};
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      sendJson(res, 413, { error: err.message });
      return;
    }
    sendJson(res, 400, { error: 'Invalid JSON request body' });
    return;
  }

  if (!isValidHttpUrl(payload.url)) {
    sendJson(res, 400, { error: 'Invalid or missing http(s) url' });
    return;
  }

  const method =
    typeof payload.method === 'string' && payload.method.trim()
      ? payload.method.trim().toUpperCase()
      : 'GET';

  const rawHeaders =
    payload.headers && typeof payload.headers === 'object' && !Array.isArray(payload.headers)
      ? (payload.headers as Record<string, string | number | boolean | null | undefined>)
      : undefined;
  const headers = sanitizeHeaders(rawHeaders);

  const canHaveBody = method !== 'GET' && method !== 'HEAD';
  const body =
    canHaveBody && typeof payload.body === 'string' ? payload.body : undefined;

  const wantBase64 = payload.responseType === 'base64';
  const redirectMode: RequestRedirect =
    payload.followRedirects === false ? 'manual' : 'follow';

  try {
    const upstream = await fetch(payload.url, {
      method,
      headers,
      body,
      redirect: redirectMode,
      signal: AbortSignal.timeout(HTTP_PROXY_TIMEOUT_MS),
    });

    const getSetCookie = (
      upstream.headers as Headers & { getSetCookie?: () => string[] }
    ).getSetCookie;
    const setCookies =
      typeof getSetCookie === 'function'
        ? getSetCookie.call(upstream.headers)
        : upstream.headers.get('set-cookie')
          ? [upstream.headers.get('set-cookie') as string]
          : [];

    let data: unknown;
    if (wantBase64) {
      data = Buffer.from(await upstream.arrayBuffer()).toString('base64');
    } else {
      const text = await upstream.text();
      const contentType = upstream.headers.get('content-type') ?? '';
      data = text;
      if (contentType.toLowerCase().includes('application/json') && text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }
    }

    sendJson(res, 200, {
      status: upstream.status,
      headers: headersToRecord(upstream.headers),
      setCookies,
      data,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Upstream fetch failed';
    sendJson(res, 502, { error: message });
  }
}

async function handleMediaProxy(
  req: IncomingMessage,
  res: ServerResponse,
  requestUrl: URL,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method Not Allowed' });
    return;
  }

  const targetUrl = requestUrl.searchParams.get('url');
  if (!isValidHttpUrl(targetUrl)) {
    sendJson(res, 400, { error: 'Invalid or missing http(s) url parameter' });
    return;
  }

  const headers = decodeProxyHeadersParam(requestUrl.searchParams.get('headers'));
  const incomingRange = req.headers.range;
  if (typeof incomingRange === 'string' && incomingRange.trim()) {
    headers.Range = incomingRange.trim();
  }

  const abortController = new AbortController();
  let nodeStream: Readable | null = null;
  let streaming = false;
  const handleClose = () => {
    if (!res.writableEnded) {
      abortController.abort();
      nodeStream?.destroy();
    }
  };
  res.once('close', handleClose);

  try {
    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers,
      redirect: 'follow',
      signal: abortController.signal,
    });

    res.statusCode = upstream.status;
    for (const headerName of MEDIA_FORWARDED_RESPONSE_HEADERS) {
      const value = upstream.headers.get(headerName);
      if (value !== null) {
        res.setHeader(headerName, value);
      }
    }

    if (req.method === 'HEAD' || !upstream.body) {
      res.end();
      return;
    }

    nodeStream = Readable.fromWeb(
      upstream.body as unknown as NodeReadableStream,
    );
    streaming = true;
    nodeStream.once('error', () => {
      if (!res.writableEnded) {
        res.destroy();
      }
    });
    nodeStream.once('end', () => {
      res.off('close', handleClose);
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (abortController.signal.aborted) {
      return;
    }
    const message = err instanceof Error ? err.message : 'Media proxy fetch failed';
    if (!res.headersSent) {
      sendJson(res, 502, { error: message });
    } else if (!res.writableEnded) {
      res.destroy();
    }
  } finally {
    if (!streaming) {
      res.off('close', handleClose);
    }
  }
}

function attachVinylProxyMiddleware(
  middlewares: {
    use: (
      handler: (
        req: IncomingMessage,
        res: ServerResponse,
        next: () => void,
      ) => void,
    ) => void;
  },
): void {
  middlewares.use((req, res, next) => {
    const rawUrl = req.url ?? '/';
    const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');

    if (parsedUrl.pathname === '/api/http-proxy') {
      void handleHttpProxy(req, res);
      return;
    }

    if (parsedUrl.pathname === '/api/media-proxy') {
      void handleMediaProxy(req, res, parsedUrl);
      return;
    }

    next();
  });
}

function vinylProxyPlugin(): Plugin {
  return {
    name: 'vinyl-stage-proxy',
    configureServer(server) {
      attachVinylProxyMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachVinylProxyMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), vinylProxyPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
});
