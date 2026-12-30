const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const DEFAULT_SETTINGS = { rounds: 5, reps: 15, restSeconds: 60 };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    rounds: clampInt(src.rounds, 1, 30, DEFAULT_SETTINGS.rounds),
    reps: clampInt(src.reps, 1, 200, DEFAULT_SETTINGS.reps),
    restSeconds: clampInt(src.restSeconds, 10, 600, DEFAULT_SETTINGS.restSeconds)
  };
}

function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return {
      settings: normalizeSettings(raw.settings),
      records: raw.records && typeof raw.records === 'object' ? raw.records : {},
      active: raw.active && typeof raw.active === 'object' ? raw.active : null
    };
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('读取数据失败，使用默认状态:', err.message);
    return { settings: { ...DEFAULT_SETTINGS }, records: {}, active: null };
  }
}

let state = loadState();

function saveState() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DATA_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}

function isValidDate(date) {
  if (typeof date !== 'string' || !DATE_RE.test(date)) return false;
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

function buildRecord(session, completed, updatedAt) {
  return {
    date: session.date,
    rounds: session.rounds,
    reps: session.reps,
    restSeconds: session.restSeconds,
    completedRounds: session.completedRounds,
    totalReps: session.completedRounds * session.reps,
    completed,
    startedAt: session.startedAt,
    finishedAt: completed ? updatedAt : null,
    updatedAt
  };
}

function discardStaleSession(date) {
  if (state.active && state.active.date !== date) {
    // 往日未完成的训练已经按轮次写入记录，新的一天不再沿用旧会话。
    state.active = null;
    saveState();
  }
}

function computeStreak(today) {
  const cursor = new Date(`${today}T00:00:00Z`);
  let streak = 0;
  const first = state.records[today] && state.records[today].completed ? 0 : 1;
  for (let i = first; i < 3660; i += 1) {
    const key = cursor.toISOString().slice(0, 10);
    const rec = state.records[key];
    if (rec && rec.completed) streak += 1;
    else break;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

function payload(date) {
  discardStaleSession(date);
  const records = Object.values(state.records)
    .filter((r) => r && isValidDate(r.date))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  const totalDays = records.filter((r) => r.completedRounds > 0).length;
  const totalReps = records.reduce((sum, r) => sum + (Number(r.totalReps) || 0), 0);

  return {
    date,
    settings: state.settings,
    active: state.active,
    record: state.records[date] || null,
    records: records.slice(0, 90),
    stats: {
      streak: computeStreak(date),
      totalDays,
      totalReps
    }
  };
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) reject(new Error('请求体过大'));
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error('无效的 JSON 请求'));
      }
    });
    req.on('error', reject);
  });
}

function ensureSession(date) {
  if (state.active && state.active.date === date) return state.active;
  return null;
}

function handlePost(req, res, url) {
  return readBody(req).then((body) => {
    const date = body.date;
    if (!isValidDate(date)) return sendJson(res, 400, { error: '日期格式无效' });
    discardStaleSession(date);

    if (url.pathname === '/api/settings') {
      state.settings = normalizeSettings(body);
      saveState();
      return sendJson(res, 200, payload(date));
    }

    if (url.pathname === '/api/start') {
      const existing = ensureSession(date);
      if (existing) return sendJson(res, 200, payload(date));
      const rec = state.records[date];
      if (rec && rec.completed) return sendJson(res, 409, { error: '今日训练已完成' });

      const now = new Date().toISOString();
      const snapshot = { ...state.settings };
      state.active = {
        date,
        rounds: snapshot.rounds,
        reps: snapshot.reps,
        restSeconds: snapshot.restSeconds,
        completedRounds: rec && rec.completedRounds < snapshot.rounds ? rec.completedRounds : 0,
        restEndsAt: null,
        startedAt: (rec && rec.startedAt) || now,
        finishedAt: null
      };
      saveState();
      return sendJson(res, 200, payload(date));
    }

    if (url.pathname === '/api/round') {
      const session = ensureSession(date);
      if (!session) return sendJson(res, 400, { error: '请先开始今日打卡' });
      if (session.completedRounds >= session.rounds) {
        return sendJson(res, 400, { error: '今日全部轮次已完成' });
      }
      if (session.restEndsAt && session.restEndsAt > Date.now() + 500) {
        return sendJson(res, 409, { error: '休息倒计时尚未结束', restEndsAt: session.restEndsAt });
      }

      session.restEndsAt = null;
      session.completedRounds += 1;
      const now = new Date().toISOString();
      const isDone = session.completedRounds >= session.rounds;
      if (isDone) {
        session.finishedAt = now;
        state.records[date] = buildRecord(session, true, now);
        state.active = null;
      } else {
        session.restEndsAt = Date.now() + session.restSeconds * 1000;
        state.records[date] = buildRecord(session, false, now);
      }
      saveState();
      return sendJson(res, 200, payload(date));
    }

    if (url.pathname === '/api/reset') {
      delete state.records[date];
      if (state.active && state.active.date === date) state.active = null;
      saveState();
      return sendJson(res, 200, payload(date));
    }

    return sendJson(res, 404, { error: '接口不存在' });
  }).catch((err) => sendJson(res, 400, { error: err.message }));
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};

function serveStatic(res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(PUBLIC_DIR, `.${rel}`);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== PUBLIC_DIR) {
    return sendJson(res, 403, { error: '禁止访问' });
  }
  fs.readFile(filePath, (err, data) => {
    if (err) return sendJson(res, 404, { error: '文件不存在' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'GET' && url.pathname === '/api/state') {
    const date = url.searchParams.get('date');
    if (!isValidDate(date)) return sendJson(res, 400, { error: '日期格式无效' });
    return sendJson(res, 200, payload(date));
  }
  if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
    return handlePost(req, res, url);
  }
  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStatic(res, url.pathname);
  }
  return sendJson(res, 405, { error: '不支持的请求方法' });
});

server.listen(PORT, HOST, () => {
  console.log(`健腹轮打卡服务已启动: http://${HOST}:${PORT} (数据目录: ${DATA_DIR})`);
});
