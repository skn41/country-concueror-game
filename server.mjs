import http from 'node:http';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CONFIG, GameError, GameService } from './engine.mjs';

const VERSION = '1.0.0';
const ROOT = new URL('./', import.meta.url);
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};

function readJSON(req) {
  return new Promise((resolve, reject) => {
    if (!(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
      req.resume(); reject(new GameError('Send application/json.', 415)); return;
    }
    let size = 0, chunks = [], settled = false;
    const fail = error => { if (!settled) { settled = true; chunks = []; reject(error); } };
    req.on('data', chunk => {
      if (settled) return;
      size += chunk.length;
      if (size > 8192) { fail(new GameError('Request body is too large.', 413)); return; }
      chunks.push(chunk);
    });
    req.on('aborted', () => fail(new GameError('Request interrupted.', 400)));
    req.on('error', () => fail(new GameError('Request interrupted.', 400)));
    req.on('end', () => {
      if (settled) return;
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object expected');
        settled = true; resolve(value);
      } catch { fail(new GameError('Send a valid JSON object.', 400)); }
    });
  });
}
function bearer(req) {
  const value = req.headers.authorization;
  return typeof value === 'string' && value.startsWith('Bearer ') ? value.slice(7) : '';
}
function send(req, res, status, content, type = 'application/json; charset=utf-8', cache = 'no-store') {
  if (res.destroyed) return;
  let bytes = Buffer.isBuffer(content) ? content : Buffer.from(type.startsWith('application/json') ? JSON.stringify(content) : content);
  const headers = { ...HEADERS, 'Content-Type': type, 'Cache-Control': cache, Vary: 'Accept-Encoding' };
  if (bytes.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
    bytes = gzipSync(bytes); headers['Content-Encoding'] = 'gzip';
  }
  headers['Content-Length'] = bytes.length;
  res.writeHead(status, headers); res.end(req.method === 'HEAD' ? undefined : bytes);
}

export function createApplication(options = {}) {
  const service = new GameService(options);
  const assets = new Map([
    ['/', [readFileSync(new URL('templates/index.html', ROOT)), 'text/html; charset=utf-8']],
    ['/static/style.css', [readFileSync(new URL('static/style.css', ROOT)), 'text/css; charset=utf-8']],
    ['/static/game.js', [readFileSync(new URL('static/game.js', ROOT)), 'text/javascript; charset=utf-8']],
    ['/static/world-countries.geojson', [readFileSync(new URL('static/world-countries.geojson', ROOT)), 'application/geo+json; charset=utf-8']],
  ]);
  let creationAt = Date.now(), creations = 0;
  const server = http.createServer({ maxHeaderSize: 16_384, requestTimeout: 15_000, headersTimeout: 10_000, keepAliveTimeout: 5000 }, async (req, res) => {
    try {
      if ((req.url?.length ?? 0) > 2048) throw new GameError('URL too long.', 414);
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (assets.has(path)) { const [content, type] = assets.get(path); send(req, res, 200, content, type, 'no-cache'); return; }
        if (path === '/health') { send(req, res, 200, { status: 'ok', game: 'WORLD CONQUEROR', version: VERSION }); return; }
        if (path === '/api/config') { send(req, res, 200, CONFIG); return; }
        if (path === '/favicon.ico') { res.writeHead(204, HEADERS); res.end(); return; }
        if (path === '/robots.txt') { send(req, res, 200, 'User-agent: *\nDisallow: /api/\n', 'text/plain; charset=utf-8'); return; }
        const match = path.match(/^\/api\/rooms\/([A-Z2-9]{8})$/);
        if (match) { send(req, res, 200, service.state(match[1], bearer(req))); return; }
      }
      if (req.method === 'POST') {
        // Same-origin JSON plus bearer tokens; no cross-site cookies or public state endpoints.
        if (req.headers.origin) {
          let origin;
          try { origin = new URL(req.headers.origin); } catch { throw new GameError('Invalid origin.', 403); }
          if (!['http:', 'https:'].includes(origin.protocol) || origin.host !== req.headers.host) throw new GameError('Cross-origin requests are not allowed.', 403);
        }
        const data = await readJSON(req);
        if (path === '/api/rooms') {
          if (Date.now() - creationAt > 60_000) { creationAt = Date.now(); creations = 0; }
          if (++creations > 30) throw new GameError('Room creation is temporarily busy. Try again shortly.', 429);
          send(req, res, 201, service.create(data)); return;
        }
        const match = path.match(/^\/api\/rooms\/([A-Z2-9]{8})\/(join|action)$/);
        if (match) {
          const result = match[2] === 'join' ? service.join(match[1], data) : service.action(match[1], bearer(req), data);
          send(req, res, 200, result); return;
        }
      }
      throw new GameError('Not found.', 404);
    } catch (error) {
      const status = error instanceof GameError ? error.status : 500;
      if (status === 500) console.error('Request failed:', error.stack);
      send(req, res, status, { error: status === 500 ? 'The server could not complete that request.' : error.message });
    }
  });
  server.maxHeadersCount = 50;
  server.maxRequestsPerSocket = 100;
  return { server, service };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fileURLToPath(pathToFileURL(process.argv[1]))) {
  const port = Number(process.env.PORT ?? 5000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535.');
  const { server, service } = createApplication();
  const cleanup = setInterval(() => service.cleanup(), 60_000); cleanup.unref();
  server.listen(port, '0.0.0.0', () => console.log(`WORLD CONQUEROR is listening on port ${port}.`));
  const shutdown = () => { clearInterval(cleanup); server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 8000).unref(); };
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
}
