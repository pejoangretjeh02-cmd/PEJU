'use strict';
/* Mission Control — backend tanpa dependensi eksternal.
   Node bawaan saja: http, fs, path, os, child_process. */
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const PORT = 3001;
const HOST = '127.0.0.1';
const HOME = os.homedir();
const PAGE_SIZE = os.cpus().length ? 4096 : 4096; // statm dalam satuan halaman; x86_64 = 4096

const ROSTER = [
  { id: 'Anca', role: 'Project Manager / General', skills: ['koordinasi', 'perencanaan', 'delegasi', 'laporan'] },
  { id: 'Mu',   role: 'Graphic Designer',          skills: ['desain grafis', 'cover & thumbnail', 'branding', 'ilustrasi'] },
  { id: 'Cipu', role: 'Video Editor',              skills: ['editing video', 'subtitle', 'render', 'shorts'] },
  { id: 'Jaka', role: 'QC Visual',                 skills: ['cek frame', 'proofread visual', 'konsistensi', 'approval gate'] },
  { id: 'Tono', role: 'Riset',                     skills: ['riset web', 'analisis channel', 'transkrip', 'pemetaan momen'] },
  { id: 'Dani', role: 'Coding',                    skills: ['javascript', 'otomasi', 'ffmpeg pipeline', 'debugging'] },
];

/* ---------------- util file ---------------- */
function readJSONSafe(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function readJSONL(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter(l => l.trim())
      .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}
function appendJSONL(file, obj) {
  fs.appendFileSync(file, JSON.stringify(obj) + '\n');
}
function nowWIB() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().replace('Z', '+07:00');
}

/* ---------------- system metrics dari /proc ---------------- */
let prevCpu = null;
function cpuTimes() {
  const line = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0];
  const p = line.trim().split(/\s+/).slice(1).map(Number);
  const idle = p[3] + p[4];
  const total = p.reduce((a, b) => a + b, 0);
  return { idle, total };
}
function cpuPercent() {
  try {
    const cur = cpuTimes();
    if (!prevCpu) { prevCpu = cur; return 0; }
    const dt = cur.total - prevCpu.total, di = cur.idle - prevCpu.idle;
    prevCpu = cur;
    return dt > 0 ? Math.max(0, Math.min(100, Math.round((1 - di / dt) * 1000) / 10)) : 0;
  } catch { return 0; }
}
function loadavg() {
  try { return fs.readFileSync('/proc/loadavg', 'utf8').trim().split(/\s+/).slice(0, 3).map(Number); }
  catch { return [0, 0, 0]; }
}
function uptimeSec() {
  try { return Math.floor(parseFloat(fs.readFileSync('/proc/uptime', 'utf8').split(' ')[0])); }
  catch { return Math.floor(os.uptime()); }
}
/* Memory container: jumlah RSS semua proses yang terlihat di /proc (statm resident x page size). */
function containerMemBytes() {
  let total = 0;
  try {
    for (const name of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(name)) continue;
      try {
        const parts = fs.readFileSync(`/proc/${name}/statm`, 'utf8').trim().split(/\s+/);
        total += (Number(parts[1]) || 0) * PAGE_SIZE;
      } catch { /* proses sudah mati — skip */ }
    }
  } catch { /* abaikan */ }
  return total;
}
function hostMem() {
  const info = {};
  try {
    for (const line of fs.readFileSync('/proc/meminfo', 'utf8').split('\n')) {
      const m = line.match(/^(\w+):\s+(\d+) kB/);
      if (m) info[m[1]] = Number(m[2]) * 1024;
    }
  } catch { /* abaikan */ }
  return { total: info.MemTotal || 0, available: info.MemAvailable || 0, free: info.MemFree || 0 };
}
function cpuModel() {
  try {
    const m = fs.readFileSync('/proc/cpuinfo', 'utf8').match(/model name\s*:\s*(.+)/);
    return m ? m[1].trim() : os.cpus()[0]?.model || 'unknown';
  } catch { return os.cpus()[0]?.model || 'unknown'; }
}
function osName() {
  try {
    const txt = fs.readFileSync('/etc/os-release', 'utf8');
    const m = txt.match(/PRETTY_NAME="([^"]+)"/);
    return m ? m[1] : os.type() + ' ' + os.release();
  } catch { return os.type() + ' ' + os.release(); }
}
let diskCache = { at: 0, data: { total: 0, free: 0, used: 0, pct: 0 } };
function diskInfo() {
  if (Date.now() - diskCache.at < 10000) return diskCache.data;
  try {
    const s = fs.statfsSync('/');
    const total = s.blocks * s.bsize, free = s.bavail * s.bsize;
    diskCache = { at: Date.now(), data: { total, free, used: total - free, pct: total ? Math.round((total - free) / total * 1000) / 10 : 0 } };
  } catch { /* abaikan */ }
  return diskCache.data;
}

/* ---------------- tunnel (bore) ---------------- */
let tunnelCache = { at: 0, url: '', online: false };
function publicUrl() {
  try { return fs.readFileSync(path.join(ROOT, 'PUBLIC_URL.txt'), 'utf8').trim(); } catch { return ''; }
}
function checkTunnel(cb) {
  const url = publicUrl();
  if (!url) { tunnelCache = { at: Date.now(), url: '', online: false }; return cb(tunnelCache); }
  if (Date.now() - tunnelCache.at < 15000 && tunnelCache.url === url) return cb(tunnelCache);
  // Cek lewat curl: curl menghormati egress proxy (env https_proxy) sama seperti akses nyata dari luar.
  execFile('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '5', url], (err, stdout) => {
    tunnelCache = { at: Date.now(), url, online: !err && String(stdout).trim() === '200' };
    cb(tunnelCache);
  });
}
function watchdogLast() {
  const rows = readJSONL(path.join(ROOT, 'watchdog-history.jsonl'));
  return rows.length ? rows[rows.length - 1] : null;
}

/* ---------------- parser YAML sederhana untuk frontmatter cron ---------------- */
function parseFrontmatter(txt) {
  const m = txt.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const root = {};
  const stack = [{ indent: -1, obj: root }];
  for (const raw of m[1].split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    const kv = line.match(/^([^:]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].trim();
    let val = kv[2].trim();
    while (stack.length && indent <= stack[stack.length - 1].indent) stack.pop();
    const parent = stack[stack.length - 1].obj;
    if (val === '') {
      const child = {};
      parent[key] = child;
      stack.push({ indent, obj: child });
    } else {
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
      else if (val === 'true') val = true;
      else if (val === 'false') val = false;
      else if (/^-?\d+$/.test(val)) val = Number(val);
      parent[key] = val;
    }
  }
  return root;
}
function walkMd(dir, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '_archive' && e.name !== '_invalid') walkMd(p, out); }
    else if (e.name.endsWith('.md')) out.push(p);
  }
  return out;
}
const MONTH_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const DAY_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
function fmtWIB(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return null;
  const w = new Date(d.getTime() + 7 * 3600 * 1000);
  return { day: w.getUTCDate(), mon: MONTH_ID[w.getUTCMonth()], year: w.getUTCFullYear(),
           hh: String(w.getUTCHours()).padStart(2, '0'), mm: String(w.getUTCMinutes()).padStart(2, '0'),
           dow: DAY_ID[w.getUTCDay()] };
}
function parseEvery(every) {
  const m = String(every || '').match(/^(\d+)\s*([smh])$/);
  if (!m) return 0;
  return Number(m[1]) * (m[2] === 's' ? 1000 : m[2] === 'm' ? 60000 : 3600000);
}
function everyLabel(every) {
  const m = String(every || '').match(/^(\d+)\s*([smh])$/);
  if (!m) return 'interval';
  const n = Number(m[1]), u = m[2];
  if (u === 's') return n === 1 ? 'tiap detik' : `tiap ${n} detik`;
  if (u === 'm') return n === 1 ? 'tiap menit' : `tiap ${n} menit`;
  return n === 1 ? 'tiap jam' : `tiap ${n} jam`;
}
function scheduleLabel(sch) {
  if (!sch) return '';
  switch (sch.kind) {
    case 'runonce': { const f = fmtWIB(sch.at); return f ? `sekali • ${f.day} ${f.mon} ${f.year}, ${f.hh}:${f.mm}` : 'sekali'; }
    case 'interval': return everyLabel(sch.every);
    case 'daily': return `harian • ${(sch.time || '').slice(0, 5)}`;
    case 'weekly': return `mingguan • ${(sch.dow || []).join(', ')} ${(sch.time || '').slice(0, 5)}`;
    case 'monthly': return `bulanan • tgl ${(sch.dom || []).join(', ')} ${(sch.time || '').slice(0, 5)}`;
    case 'yearly': { const f = fmtWIB(`${sch.at || ''}`); return f ? `tahunan • ${f.day} ${f.mon}` : 'tahunan'; }
    default: return String(sch.kind || '');
  }
}
function nextIso(sch) {
  if (!sch) return null;
  const now = Date.now();
  if (sch.kind === 'runonce') return sch.at || null;
  if (sch.kind === 'interval') {
    const step = parseEvery(sch.every);
    if (!step) return null;
    const anchor = sch.at ? new Date(sch.at).getTime() : now;
    if (isNaN(anchor) || anchor >= now) return new Date(anchor || now + step).toISOString();
    const k = Math.ceil((now - anchor) / step);
    return new Date(anchor + k * step).toISOString();
  }
  if (sch.kind === 'daily' || sch.kind === 'weekly' || sch.kind === 'monthly') {
    const [hh, mm] = String(sch.time || '00:00').split(':').map(Number);
    const wibNow = new Date(now + 7 * 3600 * 1000);
    for (let add = 0; add < 370; add++) {
      const cand = new Date(Date.UTC(wibNow.getUTCFullYear(), wibNow.getUTCMonth(), wibNow.getUTCDate() + add, hh, mm, 0) - 7 * 3600 * 1000);
      if (cand.getTime() <= now) continue;
      const cw = new Date(cand.getTime() + 7 * 3600 * 1000);
      if (sch.kind === 'weekly') {
        const dowNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        if (!(sch.dow || []).includes(dowNames[cw.getUTCDay()])) continue;
      }
      if (sch.kind === 'monthly' && !(sch.dom || []).includes(cw.getUTCDate())) continue;
      return cand.toISOString();
    }
    return null;
  }
  return null;
}
let schedCache = { at: 0, data: [] };
function loadSchedules() {
  if (Date.now() - schedCache.at < 30000) return schedCache.data;
  const files = [];
  walkMd(path.join(HOME, 'workspace', 'cron.d'), files);
  walkMd(path.join(HOME, 'workspace', 'system-cron.d'), files);
  const goalsDir = path.join(HOME, 'workspace', 'goals');
  try {
    for (const g of fs.readdirSync(goalsDir)) walkMd(path.join(goalsDir, g, 'crons'), files);
  } catch { /* abaikan */ }
  const out = [];
  for (const f of files) {
    try {
      const fm = parseFrontmatter(fs.readFileSync(f, 'utf8'));
      if (!fm || !fm.id) continue;
      const sch = fm.schedule || {};
      const isSystem = f.includes('system-cron.d') || (fm.metadata && fm.metadata.created_by === 'system') || fm.mode === 'heartbeat';
      out.push({
        id: String(fm.id), title: String(fm.title || fm.id), enabled: fm.enabled !== false,
        owner: fm.owner ? String(fm.owner) : null, kind: sch.kind || null,
        label: scheduleLabel(sch), timezone: sch.timezone || 'Asia/Jakarta',
        next_iso: fm.enabled !== false ? nextIso(sch) : null, is_system: !!isSystem,
      });
    } catch { /* file rusak — skip */ }
  }
  out.sort((a, b) => String(a.title).localeCompare(String(b.title)));
  schedCache = { at: Date.now(), data: out };
  return out;
}

/* ---------------- state ---------------- */
function buildState(tunnel) {
  const tasks = readJSONL(path.join(DATA, 'tasks.jsonl'));
  const queue = readJSONL(path.join(DATA, 'queue.jsonl'));
  const dispatch = readJSONSafe(path.join(DATA, 'dispatch.json'), { paused: false });
  const agentPause = readJSONSafe(path.join(DATA, 'agent-pause.json'), {});
  // task aktif per agent = event terakhir per task_id yang masih started/progress
  const byTask = new Map();
  for (const t of tasks) if (t && t.task_id) byTask.set(t.task_id, t);
  const activeByAgent = {};
  for (const t of byTask.values()) {
    if (t.status === 'started' || t.status === 'progress') (activeByAgent[t.agent] ||= []).push(t);
  }
  const agents = ROSTER.map(r => {
    const active = activeByAgent[r.id] || [];
    let status = 'idle';
    if (agentPause[r.id] || dispatch.paused) status = 'paused';
    else if (active.length) status = 'working';
    return { id: r.id, role: r.role, skills: r.skills, status, active_tasks: active,
             paused: !!agentPause[r.id] };
  });
  const hm = hostMem();
  const wd = watchdogLast();
  return {
    ts: nowWIB(),
    agents,
    queue,
    tasks: tasks.slice(-120).reverse(),
    dispatch_paused: !!dispatch.paused,
    system: {
      cpu_pct: cpuPercent(), load: loadavg(), cores: os.cpus().length,
      uptime_sec: uptimeSec(), mem_container: containerMemBytes(),
    },
    vps: {
      disk: diskInfo(), cpu_model: cpuModel(), load: loadavg(), cores: os.cpus().length,
      mem_container: containerMemBytes(),
      mem_host: { used: hm.total - hm.available, total: hm.total },
      uptime_sec: uptimeSec(), os: osName(),
      tunnel: { url: tunnel.url, online: tunnel.online },
      watchdog_last: wd,
    },
    schedules: loadSchedules(),
    token: readJSONSafe(path.join(DATA, 'token.json'), null), // null = belum tersambung (placeholder mudah disambung)
    log: tasks.slice(-40).reverse(),
  };
}

/* ---------------- HTTP ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.txt': 'text/plain' };
function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req, cb) {
  let b = '';
  req.on('data', c => { b += c; if (b.length > 1e6) req.destroy(); });
  req.on('end', () => { try { cb(JSON.parse(b || '{}')); } catch { cb({}); } });
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  if (url.pathname === '/api/state' && req.method === 'GET') {
    return checkTunnel(t => sendJson(res, 200, buildState(t)));
  }
  if (url.pathname === '/api/queue' && req.method === 'POST') {
    return readBody(req, body => {
      if (!body.prompt || !String(body.prompt).trim()) return sendJson(res, 400, { error: 'prompt kosong' });
      const item = { ts: nowWIB(), prompt: String(body.prompt), agent: String(body.agent || 'Anca'), status: 'queued' };
      appendJSONL(path.join(DATA, 'queue.jsonl'), item);
      sendJson(res, 200, { ok: true, item });
    });
  }
  if (url.pathname === '/api/dispatch' && req.method === 'POST') {
    return readBody(req, body => {
      const paused = !!body.paused;
      fs.writeFileSync(path.join(DATA, 'dispatch.json'), JSON.stringify({ paused }) + '\n');
      sendJson(res, 200, { ok: true, paused });
    });
  }
  if (url.pathname === '/api/agent' && req.method === 'POST') {
    return readBody(req, body => {
      const id = String(body.id || '');
      if (!ROSTER.some(r => r.id === id)) return sendJson(res, 400, { error: 'agent tidak dikenal' });
      const ap = readJSONSafe(path.join(DATA, 'agent-pause.json'), {});
      ap[id] = !!body.paused;
      fs.writeFileSync(path.join(DATA, 'agent-pause.json'), JSON.stringify(ap) + '\n');
      sendJson(res, 200, { ok: true, id, paused: ap[id] });
    });
  }
  // statis
  let p = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
});
server.listen(PORT, HOST, () => console.log(`Mission Control di http://${HOST}:${PORT}`));
