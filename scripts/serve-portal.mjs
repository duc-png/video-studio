import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const studioRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const portalDir = join(studioRoot, 'portal');
const port = Number.parseInt(process.argv[2] || process.env.PORT || '4173', 10);
const host = '127.0.0.1';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8',
};

function safeResolve(baseDir, rawSubPath) {
  const cleaned = decodeURIComponent(rawSubPath.split('?')[0]).replace(/^\/+/, '');
  const target = resolve(baseDir, cleaned || 'index.html');
  const rel = relative(baseDir, target);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return target;
}

function serveFile(req, res, filePath) {
  if (!existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
    return;
  }
  const info = statSync(filePath);
  if (info.isDirectory()) {
    return serveFile(req, res, join(filePath, 'index.html'));
  }
  const contentType = MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream';
  const rangeHeader = req.headers.range;

  if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
    const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
    const start = startStr ? Number.parseInt(startStr, 10) : 0;
    const end = endStr ? Number.parseInt(endStr, 10) : info.size - 1;
    if (start >= info.size || end >= info.size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${info.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      'Content-Type': contentType,
      'Content-Range': `bytes ${start}-${end}/${info.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Cache-Control': 'no-cache',
    });
    createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': info.size,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  });
  createReadStream(filePath).pipe(res);
}

const server = createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/api/portal-health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, mode: 'local-loopback', portalDir }));
    return;
  }
  if (urlPath.startsWith('/outputs/')) {
    const file = safeResolve(join(studioRoot, 'outputs'), urlPath.slice('/outputs/'.length));
    if (!file) { res.writeHead(403); res.end('Forbidden'); return; }
    return serveFile(req, res, file);
  }
  if (urlPath.startsWith('/exports/')) {
    const file = safeResolve(join(studioRoot, 'exports'), urlPath.slice('/exports/'.length));
    if (!file) { res.writeHead(403); res.end('Forbidden'); return; }
    return serveFile(req, res, file);
  }
  const file = safeResolve(portalDir, urlPath === '/' ? 'index.html' : urlPath);
  if (!file) { res.writeHead(403); res.end('Forbidden'); return; }
  return serveFile(req, res, file);
});

server.listen(port, host, () => {
  console.log(`AI Creative Studio Portal đang chạy tại: http://${host}:${port}`);
  console.log('Nhấn Ctrl+C để dừng máy chủ cục bộ.');
});
