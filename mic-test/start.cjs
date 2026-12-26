/**
 * Talk to the campaign's assistant through this Mac's microphone.
 *   node mic-test/start.cjs      (or double-click mic-test/start.command)
 *
 * Runs the real API and its voice line with a private database in mic-test/.data.
 * The page takes the place of the phone bridge. No Asterisk, no SIP, no phone
 * number: nothing here can answer or place a phone call.
 */
const { spawn, spawnSync } = require('child_process');
const { randomBytes } = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const HERE = __dirname;
const ROOT = path.join(HERE, '..');
// MIC_TEST_DIR: another folder for the keys and the data, for checking this test itself.
const PRIVATE = process.env.MIC_TEST_DIR || HERE;
const DATA = path.join(PRIVATE, '.data');
const KEYS = path.join(PRIVATE, 'keys.env');
const PAGE = 4600, API = 4610, AUDIO = 4611, DB = 4612;
const ORG = 'campaign-mic-test';
// Not a line anybody owns to us: only a label on this Mac's own records.
const LINE = '+2348000009000';

const stop = (message) => { console.error(`\n${message}\n`); process.exit(1); };

// ── The keys ────────────────────────────────────────────────────────────────
if (!fs.existsSync(KEYS)) fs.copyFileSync(path.join(HERE, 'keys.env.example'), KEYS);
fs.chmodSync(KEYS, 0o600);
const keys = {};
for (const line of fs.readFileSync(KEYS, 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Z_]+)\s*=(.*)$/.exec(line);
  // TextEdit may turn quotes curly; none belong here.
  if (m) keys[m[1]] = m[2].trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '');
}
const missing = ['DEEPGRAM_API_KEY', 'OPENAI_API_KEY', 'CAMPAIGN_LINE_NAME'].filter((k) => !keys[k]);
if (missing.length) stop(`Not started. Still empty in mic-test/keys.env: ${missing.join(', ')}\nFill them in, save the file, and start again.`);

// The API reads the nearest .env above it. One there could belong to another project.
for (let d = path.join(ROOT, 'apps/api/dist/config'); ; d = path.dirname(d)) {
  if (fs.existsSync(path.join(d, '.env'))) stop(`Not started: ${path.join(d, '.env')} exists, and its settings could connect this test to a live service.`);
  if (d === path.dirname(d)) break;
}

// ── Database ────────────────────────────────────────────────────────────────
const PG = [process.env.PG_BIN, '/usr/local/opt/postgresql@16/bin', '/opt/homebrew/opt/postgresql@16/bin'].find((d) => d && fs.existsSync(path.join(d, 'initdb')));
if (!PG) stop('PostgreSQL 16 is not on this Mac. Install it with: brew install postgresql@16');
const API_MAIN = path.join(ROOT, 'apps/api/dist/main.js');
if (!fs.existsSync(API_MAIN)) stop('The app is not built yet. Run: npm run build --workspace=@ace/api');
const cleanEnv = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR ?? '/tmp', LC_ALL: 'C', LANG: 'C' };
const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { cwd: ROOT, env: { ...cleanEnv, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) { shutdown(); stop(`${path.basename(cmd)} failed:\n${(r.stderr || r.stdout || String(r.error)).slice(-1500)}`); }
  return r.stdout;
};
const pgdata = path.join(DATA, 'postgres');
const DATABASE_URL = `postgresql://mictest@127.0.0.1:${DB}/mictest`;
let api = null, dbUp = false, stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  if (api && api.exitCode === null) { api.kill('SIGTERM'); spawnSync('sleep', ['2']); if (api.exitCode === null) api.kill('SIGKILL'); }
  if (dbUp) spawnSync(path.join(PG, 'pg_ctl'), ['-D', pgdata, '-m', 'fast', '-w', 'stop'], { env: cleanEnv });
}
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { console.log('\nStopping...'); shutdown(); process.exit(0); });

const portFree = (port) => new Promise((resolve) => {
  const s = net.createServer().once('error', () => resolve(false)).once('listening', () => s.close(() => resolve(true))).listen(port, '127.0.0.1');
});

async function main() {
  for (const p of [PAGE, API, AUDIO]) if (!(await portFree(p))) stop(`Not started: port ${p} is in use. The microphone test may already be running in another window.`);
  fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(path.join(pgdata, 'PG_VERSION'))) {
    console.log('First start: making a private database...');
    run(path.join(PG, 'initdb'), ['-D', pgdata, '-U', 'mictest', '--auth=trust', '-E', 'UTF8']);
  }
  if (spawnSync(path.join(PG, 'pg_ctl'), ['-D', pgdata, 'status'], { env: cleanEnv }).status !== 0) {
    // stdio ignored: the server keeps an inherited pipe open and the call would never return.
    const r = spawnSync(path.join(PG, 'pg_ctl'), ['-D', pgdata, '-w', '-l', path.join(DATA, 'postgres.log'), '-o', `-p ${DB} -h 127.0.0.1 -k ''`, 'start'], { env: cleanEnv, stdio: 'ignore' });
    if (r.status !== 0) stop('The private database did not start. See mic-test/.data/postgres.log');
  }
  dbUp = true;
  const psql = (db, sql) => run(path.join(PG, 'psql'), ['-h', '127.0.0.1', '-p', String(DB), '-U', 'mictest', '-d', db, '-Atc', sql]);
  if (!psql('postgres', "select 1 from pg_database where datname='mictest'").trim()) psql('postgres', 'create database mictest');
  run(process.execPath, [require.resolve('prisma/build/index.js', { paths: [ROOT] }), 'db', 'push', '--skip-generate', '--schema', 'packages/database/prisma/schema.prisma'], { DATABASE_URL, DIRECT_URL: DATABASE_URL });

  process.env.DATABASE_URL = DATABASE_URL;
  const { PrismaClient } = require(require.resolve('@prisma/client', { paths: [path.join(ROOT, 'packages/database')] }));
  const prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
  const org = await prisma.organization.upsert({ where: { slug: ORG }, update: {}, create: { slug: ORG, name: 'Campaign microphone test' } });

  // ── The API ───────────────────────────────────────────────────────────────
  const secret = randomBytes(24).toString('hex');
  const random = () => randomBytes(32).toString('hex');
  const logFile = path.join(DATA, 'api.log');
  const log = fs.openSync(logFile, 'w', 0o600);
  const preload = ['-r', path.join(HERE, 'local-only.cjs')];
  if (process.env.MIC_TEST_PRELOAD) preload.push('-r', process.env.MIC_TEST_PRELOAD); // tests: stand-in speech services
  api = spawn(process.execPath, [...preload, API_MAIN], {
    cwd: ROOT,
    stdio: ['ignore', log, log],
    env: {
      ...cleanEnv, TZ: 'Africa/Lagos', NODE_ENV: 'development', PORT: String(API), DATABASE_URL, DIRECT_URL: DATABASE_URL,
      JWT_SECRET: random(), JWT_REFRESH_SECRET: random(), WHATSAPP_APP_SECRET: random(), WHATSAPP_VERIFY_TOKEN: random(),
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      DEEPGRAM_API_KEY: keys.DEEPGRAM_API_KEY, OPENAI_API_KEY: keys.OPENAI_API_KEY, SPITCH_API_KEY: keys.SPITCH_API_KEY ?? '',
      CAMPAIGN_LINE_NAME: keys.CAMPAIGN_LINE_NAME,
      LOCAL_VOICE_PIPELINE: '1', LOCAL_VOICE_SECRET: secret, LOCAL_VOICE_ORGANIZATION_SLUG: ORG, LOCAL_VOICE_MAX_CALLS: '1',
      AUDIOSOCKET_HOST: '127.0.0.1', AUDIOSOCKET_PORT: String(AUDIO), STORAGE_DIR: path.join(DATA, 'files'), CORS_ORIGIN: `http://localhost:${PAGE}`,
      SPITCH_MAX_CONCURRENCY: '2',
      // Nobody is ever rung from here.
      CALLBACK_AUTO_DIAL: '', CALLBACK_AUTO_DIAL_ONLY: '', OUTREACH_CAMPAIGN_NAME: '',
    },
  });
  api.on('exit', (code) => { if (!stopping) { shutdown(); stop(`The app stopped (${code}). The last lines of mic-test/.data/api.log:\n${tail(logFile, 12)}`); } });
  console.log('Starting the assistant...');
  const until = Date.now() + 90_000;
  while (await portFree(AUDIO) || await portFree(API)) {
    if (Date.now() > until) { shutdown(); stop(`The app did not start in 90 seconds. See ${logFile}`); }
    await new Promise((r) => setTimeout(r, 300));
  }

  // ── The page, and the microphone's way to the voice line ──────────────────
  const page = fs.readFileSync(path.join(HERE, 'index.html'));
  const origins = new Set([`http://localhost:${PAGE}`, `http://127.0.0.1:${PAGE}`]);
  const hosts = new Set([`localhost:${PAGE}`, `127.0.0.1:${PAGE}`]);
  const server = http.createServer((req, res) => {
    if (!hosts.has(req.headers.host ?? '') || req.url !== '/') { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' }).end(page);
  });
  const { WebSocketServer } = require(require.resolve('ws', { paths: [ROOT] }));
  // Only this page may open a conversation: another website could otherwise spend the credit.
  const wss = new WebSocketServer({ server, maxPayload: 4096, verifyClient: ({ origin, req }) => origins.has(origin) && hosts.has(req.headers.host ?? '') });
  wss.on('connection', (ws, req) => conversation(ws, req, { prisma, orgId: org.id, secret, logFile }).catch((e) => { say(ws, { type: 'error', message: String(e.message) }); ws.close(); }));
  server.listen(PAGE, '127.0.0.1', () => {
    console.log(`\nReady: http://localhost:${PAGE}\nKeep this window open while you test. Press Control-C to stop.\n`);
    if (!process.env.MIC_TEST_NO_OPEN) spawn('open', [`http://localhost:${PAGE}`], { stdio: 'ignore' });
  });
}

const tail = (file, n) => fs.readFileSync(file, 'utf8').trimEnd().split('\n').slice(-n).join('\n');
const say = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
const frame = (kind, payload) => { const h = Buffer.alloc(3); h[0] = kind; h.writeUInt16BE(payload.length, 1); return Buffer.concat([h, payload]); };

/** One conversation: what the phone bridge does for a call (register, then AudioSocket frames both ways). */
async function conversation(ws, req, { prisma, orgId, secret, logFile }) {
  const caller = new URL(req.url, 'http://localhost').searchParams.get('caller') ?? '';
  if (!/^\+2348000009[1-9]\d{2}$/.test(caller)) throw new Error('Reload the page and try again.');
  const logFrom = fs.statSync(logFile).size;
  const warnings = () => {
    const text = fs.readFileSync(logFile, 'utf8').slice(logFrom);
    const reasons = [...text.matchAll(/voice_local_failed_over [^\n]*?"reason":"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
    const others = [...text.matchAll(/voice_local_(?:setup_failed [^\n]*?error=|not_ready )([^\n\x1b]*)/g)].map((m) => m[1]);
    return [...new Set([...reasons, ...others])].slice(-2).map((l) => l.slice(0, 200));
  };
  const reply = await fetch(`http://127.0.0.1:${API}/api/voice-local/register`, { method: 'POST', body: new URLSearchParams({ secret, from: caller, to: LINE }) }).then((r) => r.text());
  if (!reply.startsWith('ok ')) return say(ws, { type: 'error', message: `The assistant could not take the call: ${reply}`, details: warnings() }), ws.close();
  const uuid = reply.slice(3).trim();
  const line = net.connect(AUDIO, '127.0.0.1');
  line.setNoDelay(true);
  line.write(frame(0x01, Buffer.from(uuid.replace(/-/g, ''), 'hex')));
  say(ws, { type: 'connected' });
  let pending = Buffer.alloc(0), over = false;
  const finish = async () => {
    if (over) return;
    over = true;
    line.destroy();
    const outcome = await fetch(`http://127.0.0.1:${API}/api/voice-local/outcome/${uuid}?secret=${secret}`).then((r) => r.text()).catch(() => 'unknown');
    // The transcript is written just after the call ends.
    let row = null;
    for (let i = 0; i < 40 && !row?.transcript; i++) {
      row = await prisma.callLog.findUnique({ where: { callSid: `local-${uuid}` }, select: { transcript: true, startedAt: true } });
      if (!row?.transcript) await new Promise((r) => setTimeout(r, 250));
    }
    const [callbacks, stopped] = await Promise.all([
      prisma.callbackRequest.findMany({ where: { organizationId: orgId, phoneNumber: caller }, orderBy: { createdAt: 'desc' }, take: 3, select: { reason: true, promisedText: true, status: true } }),
      prisma.doNotCallEntry.count({ where: { organizationId: orgId, phoneNumber: caller } }),
    ]);
    say(ws, { type: 'ended', failed: outcome === 'fallback', transcript: row?.transcript ?? '', callbacks, stopped: stopped > 0, details: outcome === 'fallback' ? warnings() : [] });
    ws.close();
  };
  line.on('data', (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 3) {
      const len = pending.readUInt16BE(1);
      if (pending.length < 3 + len) break;
      if (pending[0] === 0x10 && ws.readyState === 1) ws.send(pending.subarray(3, 3 + len));
      if (pending[0] === 0x00) void finish();
      pending = pending.subarray(3 + len);
    }
  });
  line.on('close', () => void finish());
  line.on('error', () => void finish());
  ws.on('message', (data, binary) => {
    if (over) return;
    if (binary && data.length === 320) line.write(frame(0x10, data));
    else if (!binary && String(data) === 'hangup') { line.write(frame(0x00, Buffer.alloc(0))); line.end(); setTimeout(() => void finish(), 1500); }
  });
  ws.on('close', () => { if (!over) line.end(); });
}

main().catch((e) => { shutdown(); stop(e.stack ?? String(e)); });
