/**
 * 로컬 확인용 간이 서버 (Vercel을 흉내 낸다) — 배포에는 쓰이지 않는다.
 *   node scripts/dev-server.mjs [port]
 *   → http://localhost:8787/  (public/ 정적 파일 + /api/*.mjs 실행)
 */
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, '..', 'public');
const PORT = Number(process.argv[2] || process.env.PORT || 8787);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const routes = new Map();

function makeRes(nodeRes) {
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(obj) {
      const body = JSON.stringify(obj);
      nodeRes.writeHead(this.statusCode, {
        ...this.headers,
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
      });
      nodeRes.end(body);
      return this;
    },
    send(body) {
      nodeRes.writeHead(this.statusCode, this.headers);
      nodeRes.end(body);
      return this;
    },
    end(body) {
      nodeRes.writeHead(this.statusCode, this.headers);
      nodeRes.end(body);
      return this;
    },
  };
  return res;
}

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.join(PUBLIC, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC)) {
    res.status(403).send('forbidden');
    return;
  }
  try {
    const s = await stat(file);
    if (!s.isFile()) throw new Error('not a file');
    const body = await readFile(file);
    const ext = path.extname(file).toLowerCase();
    const cache = ext === '.html' || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=60';
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', cache);
    res.status(200).send(body);
  } catch {
    // 앱 셸 라우팅
    try {
      const body = await readFile(path.join(PUBLIC, 'index.html'));
      res.setHeader('Content-Type', MIME['.html']);
      res.status(200).send(body);
    } catch {
      res.status(404).send('not found');
    }
  }
}

const server = http.createServer(async (req, res0) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const res = makeRes(res0);
  if (url.pathname.startsWith('/api/')) {
    const name = url.pathname.slice(5).replace(/[^a-z0-9_-]/gi, '');
    try {
      let mod = routes.get(name);
      if (!mod) {
        mod = await import(path.join(here, '..', 'api', `${name}.mjs`));
        routes.set(name, mod);
      }
      await mod.default(req, res);
    } catch (err) {
      console.error('[dev] api error', name, err);
      if (!res0.headersSent) res.status(500).json({ ok: false, error: String(err && err.message) });
    }
    return;
  }
  await serveStatic(req, res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`dev server → http://localhost:${PORT}`);
});
