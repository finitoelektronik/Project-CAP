// Proses terpisah untuk memulai ulang CAP, memeriksa kesehatannya, dan memulihkan bila server baru gagal.
// Aturan utama: app.db tidak pernah ditimpa. Database hanya ditukar lewat ganti nama, sesudah semua server CAP berhenti
// dan salinan penggantinya lolos pemeriksaan. Database lama selalu disimpan.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { createHash, randomUUID } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const [nodePath, root, snapshotArgument = '', action = 'restart', pendingDatabase = '', token = ''] = process.argv.slice(2);
const PORT = Number(process.env.PORT || 3100), HEALTH_MS = Number(process.env.CAP_RECOVERY_HEALTH_MS || 90000);
const data = path.join(root, 'data'), recovery = path.join(data, 'recovery'), snapshots = path.join(recovery, 'snapshots');
const database = path.join(data, 'app.db'), lockFile = path.join(recovery, 'restart.lock'), errorLog = path.join(root, 'startup-error.log');
const SAFE_TARGET = /^(app\.mjs|CONTEXT\.md|public\/[A-Za-z0-9_./-]+|scripts\/[A-Za-z0-9_./-]+|modules\/[A-Za-z0-9_./-]+)$/;
const started = Date.now(), wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const alive = pid => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const log = message => { try { fs.appendFileSync(path.join(recovery, 'recovery.log'), `[${new Date().toLocaleString('sv-SE')}] ${action}: ${message}\r\n`); } catch {} };
// CAP-Recovery.ps1 mengirim nama snapshot saja, server mengirim path lengkap.
const snapshot = snapshotArgument ? path.join(snapshots, path.basename(snapshotArgument)) : '';

function report(result, detail = '') {
  log(`${result}${detail ? ` - ${detail}` : ''}`);
  try { fs.writeFileSync(path.join(recovery, 'last-restart.json'), JSON.stringify({ at: new Date().toISOString(), action, snapshot: path.basename(snapshot), result, detail, seconds: Math.round((Date.now() - started) / 1000) })); } catch {}
}
const health = () => new Promise(resolve => {
  const request = http.get(`http://127.0.0.1:${PORT}/`, response => { response.resume(); resolve(response.statusCode === 200); });
  request.on('error', () => resolve(false)); request.setTimeout(5000, () => { request.destroy(); resolve(false); });
});

// ---- Proses server -------------------------------------------------------------------------------------------------
function nodeProcesses() {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress"], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  try { const rows = JSON.parse(result.stdout); return (Array.isArray(rows) ? rows : [rows]).map(row => ({ pid: row.ProcessId, parent: row.ParentProcessId, command: String(row.CommandLine || '') })); } catch { return []; }
}
function listener() {
  const result = spawnSync('netstat.exe', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  for (const line of String(result.stdout || '').split(/\r?\n/)) {
    const part = line.trim().split(/\s+/);
    if (part.length >= 5 && part[1].endsWith(`:${PORT}`) && /:0$/.test(part[2])) return Number(part[4]);
  }
  return 0;
}
const isServer = row => row && /app\.mjs/.test(row.command);
const isWatcher = row => isServer(row) && /--watch/.test(row.command);
// Menghentikan server pada port ini beserta pengawas `node --watch` miliknya. Mengembalikan apakah server diawasi.
async function stopServers(known = []) {
  let watched = false;
  const limit = Date.now() + 45000;
  for (;;) {
    const rows = nodeProcesses(), byId = new Map(rows.map(row => [row.pid, row])), owner = listener(), targets = new Set();
    if (owner && !isServer(byId.get(owner))) { if (rows.length) throw new Error(`Port ${PORT} dipakai program lain (PID ${owner}).`); }
    for (const pid of [owner, ...known]) {
      const row = byId.get(pid); if (!isServer(row)) continue;
      const parent = byId.get(row.parent); if (isWatcher(parent)) targets.add(parent.pid);
      targets.add(pid);
      for (const child of rows) if (child.parent === pid && isServer(child)) targets.add(child.pid);
    }
    targets.delete(process.pid);
    const list = [...targets].map(pid => byId.get(pid)).sort((a, b) => Number(isWatcher(b)) - Number(isWatcher(a)));
    if (list.some(isWatcher)) watched = true;
    if (!list.length && !owner) return watched;
    for (const row of list) { try { process.kill(row.pid); } catch {} }
    if (Date.now() > limit) throw new Error('Server CAP tidak dapat dihentikan.');
    await wait(500);
  }
}
let logOffset = 0;
function start(watch) {
  const env = { ...process.env, PORT: String(PORT), CAP_RESTART_TOKEN: lock.token }; delete env.WATCH_REPORT_DEPENDENCIES;
  try { logOffset = fs.statSync(errorLog).size; } catch { logOffset = 0; }
  const child = spawn(nodePath, watch ? ['--watch', 'app.mjs'] : ['app.mjs'], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true, env });
  child.unref(); child.on('error', () => {}); return child;
}
const crashed = () => { try { const text = fs.readFileSync(errorLog, 'utf8'); return Buffer.byteLength(text) > logOffset && Buffer.from(text).subarray(logOffset).toString('utf8').includes('Server berhenti.'); } catch { return false; } };
async function healthy(child) {
  const limit = Date.now() + HEALTH_MS;
  while (Date.now() < limit) {
    if (await health()) { await wait(1500); if (await health() && child.exitCode === null) return true; }
    if (child.exitCode !== null || crashed()) return false;
    await wait(500);
  }
  return false;
}

// ---- Pemulihan -----------------------------------------------------------------------------------------------------
const snapshotState = () => { const state = snapshot && readJson(path.join(snapshot, 'file-state.json')); if (!state) throw new Error('Snapshot pemulihan tidak ditemukan atau tidak lengkap.'); return state; };
function restoreFiles() {
  for (const item of snapshotState().files || []) {
    if (!SAFE_TARGET.test(String(item.target)) || String(item.target).includes('..')) continue;
    const target = path.join(root, item.target), backup = path.join(snapshot, 'files', item.target);
    fs.rmSync(`${target}.cap-baru`, { force: true });
    if (item.exists) { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.copyFileSync(backup, target); }
    else fs.rmSync(target, { force: true });
  }
}
function checkDatabase(file) {
  const { DatabaseSync } = require('node:sqlite'); let connection;
  try { connection = new DatabaseSync(file, { readOnly: true }); const row = connection.prepare('PRAGMA quick_check(1)').get(); if (Object.values(row)[0] !== 'ok') throw new Error(String(Object.values(row)[0])); }
  catch (error) { throw new Error(`Database pengganti rusak (${error.message}); database aktif tidak diubah.`); }
  finally { try { connection?.close(); } catch {} }
}
async function rename(from, to) {
  // Windows menolak mengganti nama app.db selama masih ada proses yang membukanya, jadi langkah ini juga memastikan
  // tidak ada server yang tertinggal.
  for (let attempt = 0; ; attempt++) { try { fs.renameSync(from, to); return; } catch (error) { if (attempt >= 40) throw new Error(`Database masih dipakai proses lain (${error.code}); database aktif tidak diubah.`); await wait(500); } }
}
async function swapDatabase(source) {
  if (!fs.existsSync(source)) return false;
  const incoming = path.join(data, `app.db.masuk-${randomUUID()}`), keep = path.join(snapshots, `${stamp()}-sebelum-pemulihan`), moved = [];
  try {
    fs.copyFileSync(source, incoming);
    checkDatabase(incoming);
    if (fs.existsSync(database)) {
      fs.mkdirSync(keep, { recursive: true });
      await rename(database, path.join(keep, 'app.db')); moved.push('');
      // Jurnal lama harus ikut pindah: bila tertinggal, SQLite akan menerapkannya ke database pengganti dan merusaknya.
      for (const suffix of ['-journal', '-wal', '-shm']) if (fs.existsSync(database + suffix)) { await rename(database + suffix, path.join(keep, `app.db${suffix}`)); moved.push(suffix); }
      fs.writeFileSync(path.join(keep, 'file-state.json'), JSON.stringify({ module_id: 'sebelum_pemulihan', version: '', created_at: new Date().toISOString(), files: [] }));
    }
    await rename(incoming, database);
    return true;
  } catch (error) {
    if (moved.length && !fs.existsSync(database)) for (const suffix of moved) fs.renameSync(path.join(keep, `app.db${suffix}`), database + suffix);
    if (fs.existsSync(keep) && !fs.existsSync(path.join(keep, 'app.db'))) fs.rmSync(keep, { recursive: true, force: true });
    fs.rmSync(incoming, { force: true });
    throw error;
  }
}
// Database tidak dimundurkan, jadi catatan pemasangan yang batal harus diperbaiki agar paket dapat dipasang ulang.
function markRolledBack(message) {
  const { DatabaseSync } = require('node:sqlite'); const connection = new DatabaseSync(database);
  try { connection.exec('PRAGMA busy_timeout=15000'); connection.prepare("UPDATE module_installations SET status='rolled_back',message=? WHERE status='installed' AND snapshot_path=?").run(message, snapshot); }
  finally { connection.close(); }
}

// ---- Arsip snapshot ------------------------------------------------------------------------------------------------
const hash = file => new Promise((resolve, reject) => { const sum = createHash('sha256'); fs.createReadStream(file).on('error', reject).on('data', chunk => sum.update(chunk)).on('end', () => resolve(sum.digest('hex'))); });
async function archive() {
  const busy = path.join(recovery, 'archive.lock'), other = readJson(busy);
  if (other && alive(other.pid) && other.pid !== process.pid) return;
  const { DatabaseSync } = require('node:sqlite'); let folder = '', keep = 3;
  const connection = new DatabaseSync(database, { readOnly: true });
  try { connection.exec('PRAGMA busy_timeout=15000'); const get = key => connection.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value || ''; folder = get('snapshot_archive_dir'); keep = Math.min(20, Math.max(2, Number(get('snapshot_keep')) || 3)); }
  finally { connection.close(); }
  if (!folder) return;
  const status = { at: new Date().toISOString(), moved: 0, error: '' };
  fs.writeFileSync(busy, JSON.stringify({ pid: process.pid }));
  try {
    if (!fs.existsSync(folder)) throw new Error(`Folder arsip ${folder} tidak terhubung. Snapshot lama tetap disimpan di komputer ini.`);
    const list = fs.readdirSync(snapshots).filter(name => fs.existsSync(path.join(snapshots, name, 'app.db'))).sort().reverse().slice(keep);
    for (const name of list) {
      const source = path.join(snapshots, name, 'app.db'), target = path.join(folder, 'snapshots', name), file = path.join(target, 'app.db'), partial = `${file}.sebagian`;
      const size = fs.statSync(source).size, space = fs.statfsSync(folder);
      if (Number(space.bavail) * Number(space.bsize) < size + 500 * 1048576) throw new Error('Ruang di folder arsip tidak cukup. Snapshot lama tetap disimpan di komputer ini.');
      fs.mkdirSync(target, { recursive: true });
      const original = await hash(source);
      if (!fs.existsSync(file) || await hash(file) !== original) {
        if (fs.existsSync(file)) throw new Error(`Arsip ${name} sudah ada dengan isi berbeda. Tidak ada yang ditimpa.`);
        fs.copyFileSync(source, partial);
        if (await hash(partial) !== original) { fs.rmSync(partial, { force: true }); throw new Error(`Salinan ${name} tidak sama dengan aslinya. Snapshot tetap disimpan di komputer ini.`); }
        fs.renameSync(partial, file);
      }
      const extra = ['file-state.json', 'app.db-journal', 'app.db-wal', 'app.db-shm'];
      for (const item of extra) if (fs.existsSync(path.join(snapshots, name, item))) fs.copyFileSync(path.join(snapshots, name, item), path.join(target, item));
      fs.rmSync(source); status.moved++; log(`diarsipkan ${name}`);
    }
  } catch (error) { status.error = error.message; log(`arsip: ${error.message}`); }
  finally { fs.rmSync(busy, { force: true }); fs.writeFileSync(path.join(recovery, 'archive-status.json'), JSON.stringify(status)); }
}

// ---- Alur utama ----------------------------------------------------------------------------------------------------
let lock = null;
const release = () => { const now = readJson(lockFile); if (now && lock && now.token === lock.token) fs.rmSync(lockFile, { force: true }); };
async function main() {
  fs.mkdirSync(snapshots, { recursive: true });
  if (action === 'archive') { await archive(); return 0; }
  if (action === 'find-healthy') {
    for (const name of fs.readdirSync(snapshots).filter(item => !item.endsWith('-sebelum-pemulihan')).sort().reverse()) {
      const file = path.join(snapshots, name, 'app.db');
      if (!fs.existsSync(file) || !readJson(path.join(snapshots, name, 'file-state.json'))) continue;
      try { checkDatabase(file); console.log(name); return 0; } catch { log(`${name} dilewati: databasenya rusak`); }
    }
    return 1;
  }
  lock = readJson(lockFile);
  let incomplete = false;
  if (token) {
    // Tunggu server selesai mengganti berkas. Kunci yang hilang berarti pemasangan dibatalkan sebelum ada yang berubah.
    const limit = Date.now() + 120000;
    while (lock && lock.token === token && lock.phase === 'installing' && alive(lock.server_pid) && Date.now() < limit) { await wait(200); lock = readJson(lockFile); }
    for (let attempt = 0; !lock && attempt < 5; attempt++) { await wait(200); lock = readJson(lockFile); }
    if (!lock || lock.token !== token) return 0;
    incomplete = lock.phase !== 'restart';
  } else {
    // Dipanggil server versi lama atau CAP-Recovery.ps1.
    if (lock && alive(lock.runner_pid)) { log('dibatalkan: pemulihan lain masih berjalan'); return 1; }
    lock = { token: randomUUID(), phase: 'restart', server_pid: 0, runner_pid: 0 };
  }
  lock.runner_pid = process.pid; fs.writeFileSync(lockFile, JSON.stringify(lock));
  await wait(token ? 1200 : 1800);
  let watched = false, problem = '';
  try {
    watched = await stopServers([lock.server_pid].filter(Boolean));
    if (!watched && lock.parent_pid) { const parent = nodeProcesses().find(row => row.pid === lock.parent_pid); if (isWatcher(parent)) { try { process.kill(parent.pid); } catch {} watched = true; } }
    if (action === 'restore') { snapshotState(); await swapDatabase(path.join(snapshot, 'app.db')); restoreFiles(); }
    if (action === 'database-restore') { if (!fs.existsSync(pendingDatabase)) throw new Error('Cadangan database sementara tidak ditemukan.'); await swapDatabase(pendingDatabase); }
    if (incomplete && snapshot) { restoreFiles(); markRolledBack('Pemasangan terhenti sebelum selesai; kode dikembalikan.'); problem = 'Pemasangan terhenti sebelum selesai; kode dikembalikan.'; }
  } catch (error) { problem = error.message; }
  finally { if (action === 'database-restore' && pendingDatabase) fs.rmSync(pendingDatabase, { force: true }); }
  let child = start(watched);
  if (await healthy(child)) { report(problem ? 'gagal' : 'sehat', problem); release(); await archive(); return problem ? 1 : 0; }
  if (action !== 'restart' || !snapshot || incomplete) { report('gagal', problem || 'Server belum menyala. Lihat startup-error.log.'); release(); return 1; }
  try {
    await stopServers([child.pid]);
    const migrations = Number(snapshotState().migrations) > 0;
    // Tanpa migrasi, database aktif dibiarkan supaya data yang masuk sesudah snapshot tidak hilang.
    markRolledBack('Server tidak sehat setelah pemasangan; kode dikembalikan.');
    if (migrations) await swapDatabase(path.join(snapshot, 'app.db'));
    restoreFiles();
    child = start(watched);
    const ok = await healthy(child);
    report(ok ? 'dikembalikan' : 'gagal', ok ? 'Server tidak sehat setelah pemasangan. Kode dikembalikan ke versi sebelumnya; ' + (migrations ? 'database dikembalikan ke salinan sebelum pemasangan.' : 'data tidak diubah.') : 'Server belum menyala setelah kode dikembalikan. Lihat startup-error.log.');
  } catch (error) { report('gagal', error.message); if (!await health()) start(watched); }
  release();
  return 1;
}
main().then(code => process.exit(code)).catch(error => { report('gagal', error.message); release(); process.exit(1); });