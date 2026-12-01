// เซิร์ฟเวอร์แดชบอร์ด + proxy (Node.js 18 ขึ้นไป ไม่ต้องติดตั้งไลบรารีเพิ่ม)
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');

// โดเมนที่อนุญาตให้ดึงผ่าน proxy (กันคนอื่นแอบใช้เซิร์ฟเวอร์เราเป็น proxy ฟรี)
// เพิ่มโดเมนได้ผ่านตัวแปร ALLOW_HOSTS เช่น ALLOW_HOSTS=tmd.go.th,example.com
const ALLOW = (process.env.ALLOW_HOSTS ||
  'tmd.go.th,hatyaicityclimate.org,bbci.co.uk,open-meteo.com,er-api.com')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp'
};

const allowed = host => ALLOW.some(d => host === d || host.endsWith('.' + d));

function send(res, code, text) {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

// แปลงลิงก์ในหน้าเว็บที่ดึงมา: ลิงก์ http:// ให้วิ่งผ่าน proxy (กัน Mixed Content)
function rewriteHtml(html, pageUrl, origin) {
  return html.replace(/(\s(?:src|href|action)\s*=\s*)(["'])(.*?)\2/gi, (m, pre, q, v) => {
    const val = v.trim();
    if (!val || /^(data:|javascript:|mailto:|tel:|#)/i.test(val)) return m;
    try {
      const abs = new URL(val.replace(/&amp;/g, '&'), pageUrl);
      if (abs.protocol === 'http:' && allowed(abs.hostname))
        return `${pre}${q}${origin}/proxy?url=${encodeURIComponent(abs.href)}${q}`;
      return `${pre}${q}${abs.href}${q}`;
    } catch { return m; }
  });
}

async function proxy(req, res, target) {
  let u;
  try { u = new URL(target); } catch { return send(res, 400, 'URL ไม่ถูกต้อง'); }
  if (!/^https?:$/.test(u.protocol)) return send(res, 400, 'รองรับเฉพาะ http/https');
  if (!allowed(u.hostname))
    return send(res, 403, `โดเมนนี้ไม่ได้รับอนุญาต: ${u.hostname} (เพิ่มใน ALLOW_HOSTS)`);

  try {
    const r = await fetch(u, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Multi-Web Dashboard Proxy)',
        'Accept': req.headers.accept || '*/*'
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(20000)
    });
    const finalHost = new URL(r.url).hostname;
    if (!allowed(finalHost)) return send(res, 403, `ถูก redirect ไปโดเมนที่ไม่อนุญาต: ${finalHost}`);

    const type = r.headers.get('content-type') || 'application/octet-stream';
    // ไม่ส่งต่อ X-Frame-Options / CSP ของต้นทาง จึงฝังในแผงได้
    const headers = { 'Content-Type': type, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };

    if (type.includes('text/html')) {
      const proto = req.headers['x-forwarded-proto'] || 'http';
      const origin = `${proto}://${req.headers.host}`;
      let html = rewriteHtml(await r.text(), r.url, origin);
      const base = `<base href="${r.url.replace(/"/g, '&quot;')}">`;
      html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, h => h + base) : base + html;
      res.writeHead(r.status, headers);
      return res.end(html);
    }

    res.writeHead(r.status, headers);
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    send(res, 502, 'ดึงข้อมูลไม่สำเร็จ: ' + e.message);
  }
}

function serveStatic(res, pathname) {
  let file;
  try { file = path.normalize(path.join(PUBLIC, decodeURIComponent(pathname))); }
  catch { return send(res, 400, 'Bad request'); }
  if (!file.startsWith(PUBLIC)) return send(res, 403, 'Forbidden');
  if (pathname.endsWith('/')) file = path.join(file, 'index.html');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/api/health') return send(res, 200, 'ok');
  if (u.pathname === '/proxy') return proxy(req, res, u.searchParams.get('url'));
  serveStatic(res, u.pathname);
}).listen(PORT, () => {
  console.log(`✅ แดชบอร์ดพร้อมใช้งาน: http://localhost:${PORT}`);
  console.log(`🔒 โดเมนที่อนุญาตให้ proxy: ${ALLOW.join(', ')}`);
});