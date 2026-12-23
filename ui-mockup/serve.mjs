// ui-mockup 静态预览服务（像素电台原型）
// 用法: node ui-mockup/serve.mjs  →  http://localhost:21371
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2', '.css': 'text/css', '.png': 'image/png' };

http.createServer((req, res) => {
  const f = req.url === '/' ? 'pixel-radio.html' : decodeURIComponent(req.url).replace(/^\//, '');
  try {
    const data = fs.readFileSync(path.join(__dirname, f));
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('404');
  }
}).listen(21371, '127.0.0.1', () => console.log('pixel mockup: http://localhost:21371/pixel-radio.html'));
