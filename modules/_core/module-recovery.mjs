// Pengaman pemasangan modul: kunci satu-pemasangan, snapshot, cek ruang disk, dan arsip snapshot.
// Menyalakan ulang, memeriksa kesehatan, dan memulihkan dikerjakan proses terpisah: scripts/cap_recovery_runner.cjs.
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync, statSync, statfsSync, copyFileSync, renameSync } from 'node:fs';
import { join, dirname, isAbsolute, parse, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import * as sqlite from 'node:sqlite';

const MB = 1024 * 1024, GB = 1024 * MB;
const gigabytes = bytes => (bytes / GB).toLocaleString('id-ID', { maximumFractionDigits: 1 });
const readJsonFile = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
const alive = pid => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
const lockPath = DATA => join(DATA, 'recovery', 'restart.lock');

// Kunci dianggap berlaku selama pemasang (server) atau pemulihnya masih hidup.
export function activeRestartLock(DATA) {
  const lock = readJsonFile(lockPath(DATA));
  if (!lock) return null;
  return alive(lock.runner_pid) || (lock.phase === 'installing' && alive(lock.server_pid)) ? lock : null;
}

// Dipanggil sebelum database dibuka. `node --watch` dapat menyalakan server kedua saat berkas diganti; server itu tidak
// boleh membuka database selama pemulih bekerja atau selama server lain masih melayani port yang sama.
export async function startupConflict(DATA, port) {
  const lock = activeRestartLock(DATA);
  if (lock && process.env.CAP_RESTART_TOKEN !== lock.token) return 'Pemasangan atau pemulihan modul sedang berjalan; server tambahan ini tidak dinyalakan.';
  const free = () => new Promise(done => { const probe = createServer(); probe.once('error', error => done(error.code !== 'EADDRINUSE')); probe.listen(port, '0.0.0.0', () => probe.close(() => done(true))); });
  for (let attempt = 0; attempt < 20; attempt++) { if (await free()) return ''; await new Promise(done => setTimeout(done, 250)); }
  return `Port ${port} sudah dipakai server lain; server tambahan ini tidak dinyalakan.`;
}

export function createModuleRecovery({ db, ROOT, DATA }) {
  const folder = join(DATA, 'recovery'), snapshots = join(folder, 'snapshots'), database = join(DATA, 'app.db');
  const runner = join(ROOT, 'scripts', 'cap_recovery_runner.cjs');
  mkdirSync(snapshots, { recursive: true });
  const setting = key => db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value || '';
  const save = (key, value) => db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
  const keepCount = () => Math.min(20, Math.max(2, Number(setting('snapshot_keep')) || 3));
  // Ditulis lewat ganti nama supaya pemulih tidak pernah membaca kunci yang baru separuh tertulis.
  const writeLock = lock => { const file = lockPath(DATA), next = `${file}.baru`; writeFileSync(next, JSON.stringify(lock)); for (let attempt = 0; ; attempt++) { try { renameSync(next, file); return; } catch (error) { if (attempt > 50) throw error; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } } };
  const freeBytes = path => { const info = statfsSync(path); return Number(info.bavail) * Number(info.bsize); };
  let current = null;
  // Pemasang hanya boleh menulis ke scripts/, public/, dan modules/; salinan CAP Recovery di folder utama disamakan di sini.
  try {
    const source = readFileSync(join(ROOT, 'scripts', 'CAP-Recovery.ps1')), shortcut = join(ROOT, 'CAP-Recovery.ps1');
    if (!existsSync(shortcut) || !source.equals(readFileSync(shortcut))) writeFileSync(shortcut, source);
  } catch {}

  // Hanya satu pemasangan, pencabutan, atau pemulihan pada satu waktu, sampai server baru dinyatakan sehat.
  function begin() {
    if (current || activeRestartLock(DATA)) throw new Error('Pemasangan atau mulai ulang sebelumnya masih berjalan. Tunggu sampai CAP sehat kembali, lalu coba lagi.');
    current = { token: randomUUID(), phase: 'installing', server_pid: process.pid, parent_pid: process.ppid, runner_pid: 0, started_at: new Date().toISOString() };
    writeLock(current);
  }
  function cancel() { current = null; rmSync(lockPath(DATA), { force: true }); }

  function ensureSpace() {
    const size = statSync(database).size, needed = size * 2 + 500 * MB, free = freeBytes(DATA);
    if (free < needed) throw new Error(`Ruang disk tidak cukup untuk memasang dengan aman: tersisa ${gigabytes(free)} GB, diperlukan ${gigabytes(needed)} GB. Pindahkan snapshot lama atau kosongkan disk, lalu coba lagi. Tidak ada yang diubah.`);
  }

  // Salinan lewat SQLite tetap konsisten walaupun ada tulisan yang sedang berjalan.
  async function copyDatabase(target) {
    if (typeof sqlite.backup === 'function') await sqlite.backup(db, target, { rate: 2000 });
    else db.prepare('VACUUM INTO ?').run(target);
  }

  async function snapshot(manifest) {
    ensureSpace();
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${manifest.id}-${manifest.version}`, target = join(snapshots, name);
    const state = { module_id: manifest.id, version: manifest.version, created_at: new Date().toISOString(), migrations: (manifest.migrations || []).length, files: [] };
    mkdirSync(join(target, 'files'), { recursive: true });
    try {
      for (const item of new Set(manifest.files.map(file => file.target))) {
        const original = join(ROOT, item), exists = existsSync(original);
        state.files.push({ target: item, exists });
        if (exists) { const backup = join(target, 'files', item); mkdirSync(dirname(backup), { recursive: true }); copyFileSync(original, backup); }
      }
      await copyDatabase(join(target, 'app.db'));
      state.database_bytes = statSync(join(target, 'app.db')).size;
      writeFileSync(join(target, 'file-state.json'), JSON.stringify(state, null, 2));
      return target;
    } catch (error) { rmSync(target, { recursive: true, force: true }); throw error; }
  }

  // Pemulih dijalankan sebelum berkas diganti, karena `node --watch` dapat mematikan server ini begitu app.mjs berubah.
  function launch(snapshotPath = '', action = 'restart', pending = '') {
    if (!existsSync(runner) || process.env.CAP_DISABLE_AUTO_RESTART === '1') return false;
    const helper = spawn(process.execPath, [runner, process.execPath, ROOT, snapshotPath, action, pending, current?.token || ''], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true });
    helper.unref();
    if (current) { current.runner_pid = helper.pid; writeLock(current); }
    return true;
  }
  // Semua berkas dan catatan sudah tersimpan: serahkan ke pemulih, lalu server ini berhenti.
  function finish(launched) {
    if (!launched) { cancel(); return false; }
    current.phase = 'restart'; writeLock(current);
    setTimeout(() => process.exit(0), 800);
    return true;
  }

  // `node --watch` mematikan server ini sekitar 0,2 detik sesudah app.mjs berubah. Berkas disalin dulu di samping tujuannya,
  // lalu diganti nama sekaligus, supaya pemasangan paket besar tidak terpotong di tengah.
  function stageFiles(files) {
    const ready = [];
    const clean = () => { for (const [staged] of ready) rmSync(staged, { force: true }); };
    try { for (const file of files) { const target = join(ROOT, file.target), staged = `${target}.cap-baru`; mkdirSync(dirname(target), { recursive: true }); ready.push([staged, target]); copyFileSync(file.from, staged); } } catch (error) { clean(); throw error; }
    return { clean, apply() { for (const [staged, target] of ready) renameSync(staged, target); } };
  }

  function archiveFolder() { return setting('snapshot_archive_dir'); }
  function archiveReady() { const path = archiveFolder(); return Boolean(path) && existsSync(parse(path).root) && existsSync(path); }
  function details() {
    return readdirSync(snapshots, { withFileTypes: true }).filter(item => item.isDirectory()).map(item => {
      const file = join(snapshots, item.name, 'app.db'), has = existsSync(file);
      return { name: item.name, has_database: has, database_bytes: has ? statSync(file).size : 0 };
    }).sort((a, b) => b.name.localeCompare(a.name));
  }
  function status() {
    const list = details(), withDatabase = list.filter(item => item.has_database);
    return {
      snapshot_details: list, busy: Boolean(activeRestartLock(DATA)), last_restart: readJsonFile(join(folder, 'last-restart.json')),
      storage: {
        free_bytes: freeBytes(DATA), database_bytes: statSync(database).size, snapshot_bytes: withDatabase.reduce((sum, item) => sum + item.database_bytes, 0),
        with_database: withDatabase.length, keep: keepCount(), archive_dir: archiveFolder(), archive_ready: archiveReady(), archive_status: readJsonFile(join(folder, 'archive-status.json')),
      },
    };
  }
  function saveStorage(input) {
    const path = String(input?.archive_dir || '').trim(), keep = Number(input?.keep);
    if (!Number.isInteger(keep) || keep < 2 || keep > 20) throw new Error('Jumlah snapshot di komputer ini harus 2 sampai 20.');
    if (path) {
      if (!isAbsolute(path) || !/^([a-z]:[\\/]|\\\\)/i.test(path)) throw new Error('Tulis folder lengkap dengan huruf drive, misalnya E:\\CAP Analytics Backup.');
      const full = resolve(path);
      if (full.toLowerCase() === resolve(DATA).toLowerCase() || `${full}${sep}`.toLowerCase().startsWith(`${resolve(ROOT)}${sep}`.toLowerCase())) throw new Error('Folder arsip harus berada di luar folder aplikasi.');
      if (!existsSync(parse(full).root)) throw new Error(`Drive ${parse(full).root} tidak terhubung.`);
      try { mkdirSync(join(full, 'snapshots'), { recursive: true }); } catch { throw new Error('Folder arsip tidak dapat dibuat. Periksa nama folder dan izinnya.'); }
      save('snapshot_archive_dir', full);
    } else save('snapshot_archive_dir', '');
    save('snapshot_keep', keep);
    if (path && !activeRestartLock(DATA)) launch('', 'archive');
    return status();
  }
  return { begin, cancel, snapshot, stageFiles, launch, finish, status, saveStorage, ensureSpace, busy: () => Boolean(current || activeRestartLock(DATA)) };
}
