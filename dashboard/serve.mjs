// Adapted from ASCS/dashboard/serve.mjs. Local, dependency-free static service.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT ?? 8080);
const mime = { '.html':'text/html', '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.png':'image/png', '.ico':'image/x-icon', '.ttf':'font/ttf' };

export function resolveRequest(raw) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(raw, 'http://localhost').pathname); }
  catch { return { status: 400 }; }
  if (pathname.includes('\0') || pathname.includes('\\') || !pathname.startsWith('/')) return { status: 400 };
  if (['/', '/dashboard', '/dashboard/'].includes(pathname)) pathname = '/dashboard/index.html';
  if (!pathname.startsWith('/dashboard/') && !pathname.startsWith('/simulation/')) return { status: 404 };
  const file = resolve(project, '.' + pathname);
  const rel = relative(project, file);
  if (rel.startsWith('..' + sep) || rel === '..' || isAbsolute(rel)) return { status: 403 };
  if (!['.html','.js','.mjs','.css','.svg','.png','.ico','.ttf'].includes(extname(file))) return { status: 404 };
  return { file, status: 200 };
}

// Content-Security-Policy: same-origin only, no eval, no inline handlers or
// styles. Inline <script> blocks (the Three.js import map) are allowed by
// SHA-256 hash, computed from the page itself so the policy follows edits.
export function contentSecurityPolicy(html = '') {
  // The HTML parser normalizes CR/CRLF to LF before the browser hashes a script.
  const hashes = [...html.replace(/\r\n?/g, '\n')
    .matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map(([, body]) => `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);
  return ["default-src 'self'", `script-src 'self'${hashes.map(hash => ` ${hash}`).join('')}`,
    "style-src 'self'", "img-src 'self' data: blob:", "font-src 'self'", "connect-src 'self'",
    "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join('; ');
}

export function createDashboardServer() {
  return createServer(async (req,res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    const target = resolveRequest(req.url);
    if (target.status !== 200) { res.writeHead(target.status, {'Content-Type':'text/plain; charset=utf-8'}).end(String(target.status)); return; }
    try {
      const data = await readFile(target.file);
      const html = extname(target.file) === '.html';
      res.writeHead(200, { 'Content-Type': `${mime[extname(target.file)]}; charset=utf-8`, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff',
        'Content-Security-Policy': contentSecurityPolicy(html ? data.toString('utf8') : ''),
        'Referrer-Policy': 'no-referrer' });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (error) { res.writeHead(error.code === 'ENOENT' ? 404 : 500).end(error.code === 'ENOENT' ? 'Not found' : 'Server error'); }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createDashboardServer();
  server.on('error', e => { console.error(`Dashboard server: ${e.message}`); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`ASRACS cockpit: http://127.0.0.1:${port}/`));
}
