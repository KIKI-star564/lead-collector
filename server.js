import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, 'public');
const DATA_DIR = join(__dirname, 'data');
if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Yws123456';
const SESSION_TTL = 1000 * 60 * 60 * 12; // 12 小时

// ---------- 数据库 ----------
const db = new DatabaseSync(join(DATA_DIR, 'leads.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    source TEXT DEFAULT '',
    ip TEXT DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_leads_created ON leads(created_at);
  CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone);
`);
const stmtInsert = db.prepare(
  'INSERT INTO leads (name, phone, source, ip, created_at) VALUES (?, ?, ?, ?, ?)'
);
const stmtStats = db.prepare(
  'SELECT COUNT(*) AS c FROM leads'
);
const stmtUnique = db.prepare(
  'SELECT COUNT(DISTINCT phone) AS c FROM leads'
);

// ---------- 会话 ----------
const sessions = new Map(); // sid -> expireAt
function newSession() {
  const sid = randomBytes(24).toString('hex');
  sessions.set(sid, Date.now() + SESSION_TTL);
  return sid;
}
function validSession(sid) {
  if (!sid) return false;
  const exp = sessions.get(sid);
  if (!exp) return false;
  if (Date.now() > exp) {
    sessions.delete(sid);
    return false;
  }
  return true;
}

// ---------- 工具 ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function sendJson(res, code, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let tooBig = false;
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) { tooBig = true; req.destroy(); }
    });
    req.on('end', () => {
      if (tooBig) return reject(new Error('body too large'));
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { reject(new Error('invalid json')); }
    });
    req.on('error', reject);
  });
}

function getCookie(req, name) {
  const raw = req.headers.cookie || '';
  const m = raw.match(new RegExp('(?:^|; )' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : null;
}

function getQuery(req) {
  const u = new URL(req.url, 'http://localhost');
  return Object.fromEntries(u.searchParams.entries());
}

function requireAuth(req, res) {
  const sid = getCookie(req, 'sid');
  if (!validSession(sid)) {
    sendJson(res, 401, { ok: false, error: '未登录或登录已过期' });
    return false;
  }
  return true;
}

const PHONE_RE = /^1[3-9]\d{9}$/;

// ---------- 路由 ----------
const server = createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://localhost');
    const method = req.method;

    // ---- 静态页面 ----
    if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      return serveFile(res, join(PUBLIC_DIR, 'index.html'));
    }
    if (method === 'GET' && (pathname === '/admin' || pathname === '/admin.html')) {
      return serveFile(res, join(PUBLIC_DIR, 'admin.html'));
    }
    if (method === 'GET' && pathname.startsWith('/static/')) {
      return serveFile(res, join(PUBLIC_DIR, pathname.replace('/static/', '/')));
    }

    // ---- 提交客户信息 ----
    if (method === 'POST' && pathname === '/api/leads') {
      let body;
      try { body = await readBody(req); }
      catch { return sendJson(res, 400, { ok: false, error: '请求格式错误' }); }

      const name = String(body.name || '').trim();
      const phone = String(body.phone || '').trim();
      const source = String(body.source || '').trim().slice(0, 100);

      if (!name) return sendJson(res, 400, { ok: false, error: '请填写姓名' });
      if (name.length > 50) return sendJson(res, 400, { ok: false, error: '姓名过长' });
      if (!PHONE_RE.test(phone)) return sendJson(res, 400, { ok: false, error: '手机号格式不正确' });

      const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '')
        .toString().split(',')[0].trim();
      const created_at = Date.now();
      const info = stmtInsert.run(name, phone, source, ip, created_at);

      return sendJson(res, 200, { ok: true, id: info.lastInsertRowid });
    }

    // ---- 管理员登录 ----
    if (method === 'POST' && pathname === '/api/login') {
      let body;
      try { body = await readBody(req); }
      catch { return sendJson(res, 400, { ok: false, error: '请求格式错误' }); }
      const pwd = String(body.password || '');
      const ok = pwd.length === ADMIN_PASSWORD.length &&
        timingSafeEqual(Buffer.from(pwd), Buffer.from(ADMIN_PASSWORD));
      if (!ok) return sendJson(res, 401, { ok: false, error: '密码错误' });
      const sid = newSession();
      res.setHeader('Set-Cookie',
        `sid=${sid}; HttpOnly; Path=/; Max-Age=${SESSION_TTL / 1000}; SameSite=Lax`);
      return sendJson(res, 200, { ok: true });
    }

    // ---- 退出登录 ----
    if (method === 'POST' && pathname === '/api/logout') {
      const sid = getCookie(req, 'sid');
      if (sid) sessions.delete(sid);
      return sendJson(res, 200, { ok: true });
    }

    // 以下接口需要登录
    if (pathname.startsWith('/api/') && pathname !== '/api/login') {
      if (!requireAuth(req, res)) return;
    }

    // ---- 统计 ----
    if (method === 'GET' && pathname === '/api/stats') {
      const total = stmtStats.get().c;
      const uniquePhones = stmtUnique.get().c;
      const dayMs = 86400000;
      // 用本地时区计算当天 00:00
      const d = new Date(); d.setHours(0, 0, 0, 0);
      const todayStart = d.getTime();
      const weekStart = todayStart - 6 * dayMs;

      const today = db.prepare('SELECT COUNT(*) AS c FROM leads WHERE created_at >= ?').get(todayStart).c;
      const week = db.prepare('SELECT COUNT(*) AS c FROM leads WHERE created_at >= ?').get(weekStart).c;

      // 最近 30 天每日数量（使用本地时区的日期作为 key）
      const localKey = (ts) => {
        const x = new Date(ts);
        const m = String(x.getMonth() + 1).padStart(2, '0');
        const day = String(x.getDate()).padStart(2, '0');
        return `${x.getFullYear()}-${m}-${day}`;
      };
      const dailyRows = db.prepare(
        'SELECT created_at FROM leads WHERE created_at >= ?'
      ).all(todayStart - 29 * dayMs);
      const daily = {};
      for (let i = 0; i < 30; i++) {
        const t = todayStart - i * dayMs;
        daily[localKey(t)] = 0;
      }
      for (const r of dailyRows) {
        const key = localKey(r.created_at);
        if (daily[key] !== undefined) daily[key]++;
      }
      const dailyArray = Object.entries(daily).map(([date, count]) => ({ date, count }))
        .sort((a, b) => a.date.localeCompare(b.date));

      // 来源分布
      const sourceRows = db.prepare(
        'SELECT source, COUNT(*) AS c FROM leads GROUP BY source ORDER BY c DESC'
      ).all();

      return sendJson(res, 200, {
        ok: true,
        total, uniquePhones, today, week, daily: dailyArray, sources: sourceRows
      });
    }

    // ---- 列表（支持搜索 / 分页）----
    if (method === 'GET' && pathname === '/api/leads') {
      const q = getQuery(req);
      const keyword = String(q.q || '').trim();
      const page = Math.max(1, parseInt(q.page || '1', 10));
      const pageSize = 50;
      const offset = (page - 1) * pageSize;

      let where = '';
      let params = [];
      if (keyword) {
        where = 'WHERE name LIKE ? OR phone LIKE ?';
        params = [`%${keyword}%`, `%${keyword}%`];
      }
      const totalRows = db.prepare(`SELECT COUNT(*) AS c FROM leads ${where}`)
        .get(...params).c;
      const rows = db.prepare(
        `SELECT id, name, phone, source, ip, created_at
         FROM leads ${where} ORDER BY id DESC LIMIT ? OFFSET ?`
      ).all(...params, pageSize, offset);

      const list = rows.map(r => ({
        ...r,
        created_at: new Date(r.created_at).toLocaleString('zh-CN')
      }));
      return sendJson(res, 200, {
        ok: true, list, total: totalRows,
        page, pageSize, totalPages: Math.ceil(totalRows / pageSize)
      });
    }

    // ---- 导出 CSV ----
    if (method === 'GET' && pathname === '/api/export') {
      const rows = db.prepare(
        'SELECT id, name, phone, source, ip, created_at FROM leads ORDER BY id DESC'
      ).all();
      const header = ['编号', '姓名', '手机号', '来源', 'IP', '提交时间'];
      const esc = (v) => {
        const s = String(v ?? '');
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      };
      let csv = '﻿' + header.join(',') + '\n';
      for (const r of rows) {
        csv += [r.id, r.name, r.phone, r.source, r.ip,
          new Date(r.created_at).toLocaleString('zh-CN')].map(esc).join(',') + '\n';
      }
      const fname = '客户数据_' + new Date().toISOString().slice(0, 10) + '.csv';
      const asciiName = 'leads_export.csv';
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fname)}`
      });
      return res.end(csv);
    }

    // ---- 404 ----
    sendJson(res, 404, { ok: false, error: 'Not Found' });
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { ok: false, error: '服务器错误' });
  }
});

async function serveFile(res, filePath) {
  try {
    const data = await readFile(filePath);
    const mime = MIME[extname(filePath)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
  }
}

server.listen(PORT, () => {
  console.log(`\n✅ 地推客户收集系统已启动`);
  console.log(`   提交页面:  http://localhost:${PORT}/`);
  console.log(`   后台管理:  http://localhost:${PORT}/admin`);
  console.log(`   管理员密码: ${ADMIN_PASSWORD}  (可用环境变量 ADMIN_PASSWORD 修改)\n`);
});
