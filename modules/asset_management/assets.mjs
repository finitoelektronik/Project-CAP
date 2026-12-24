// Logika Aset Perusahaan: antrian barang dari jurnal Accounting, register aset, alokasi, serah terima, dan kerusakan.
// Jurnal Accounting (accounting_journal_*) hanya dibaca; modul ini hanya menulis tabel asset* miliknya sendiri.

const FIXED_ASSET_ACCOUNT = '01.02.001.000.000.0000';
const INSERT_ASSET = 'INSERT INTO assets(asset_code,source_kind,asset_class,asset_name,quantity,brand,model,serial_number,supplier_reference,acquisition_date,in_service_date,acquisition_cost,useful_life_months,condition,lifecycle_status,current_user,current_location,notes,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)';

function assetAge(start, months) {
  const unknown = label => ({ age_months: null, age_label: label, remaining_life_months: null, age_overdue: false });
  if (!start) return unknown('Tanggal belum diisi');
  const date = new Date(`${start}T00:00:00`);
  if (Number.isNaN(date.getTime())) return unknown('Tanggal belum valid');
  const now = new Date();
  const age = Math.max(0, (now.getFullYear() - date.getFullYear()) * 12 + now.getMonth() - date.getMonth() - (now.getDate() < date.getDate() ? 1 : 0));
  const years = Math.floor(age / 12);
  const remaining = months === null || months === undefined ? null : Number(months) - age;
  return { age_months: age, age_label: years ? `${years} thn ${age % 12} bln` : `${age} bln`, remaining_life_months: remaining, age_overdue: remaining !== null && remaining < 0 };
}

function assetLineValues(line, source = {}) {
  const name = String(line.asset_name || '').trim(), assetClass = String(line.asset_class || '').trim();
  const amount = line.amount === '' || line.amount === undefined ? null : Number(line.amount);
  if (!name || !assetClass) throw new Error('Kelas dan nama aset wajib diisi.');
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) throw new Error('Nilai perolehan tidak valid.');
  const life = line.useful_life_months === '' || line.useful_life_months === undefined ? null : Number(line.useful_life_months);
  if (life !== null && (!Number.isInteger(life) || life <= 0)) throw new Error('Target umur pakai harus berupa jumlah bulan positif.');
  return {
    name, assetClass, amount,
    acquisitionDate: String(line.acquisition_date || source.transaction_date || '') || null,
    inServiceDate: String(line.in_service_date || '') || null,
    brand: String(line.brand || '').trim(),
    model: String(line.model || '').trim(),
    serialNumber: String(line.serial_number || '').trim(),
    supplierReference: String(line.supplier_reference || source.voucher_number || '').trim(),
    usefulLife: life,
    condition: String(line.condition || 'good'),
    lifecycleStatus: String(line.lifecycle_status || 'stored'),
    currentUser: String(line.current_user || '').trim(),
    currentLocation: String(line.current_location || '').trim(),
    notes: String(line.notes || '').trim(),
  };
}

export function createAssets(db) {
  const actor = user => String(user?.username || '');

  function audit(action, type, id, user, detail = {}) {
    db.prepare('INSERT INTO asset_audit_log(action,entity_type,entity_id,detail_json,actor) VALUES (?,?,?,?,?)').run(action, type, id || null, JSON.stringify(detail), actor(user));
  }

  function nextCode(assetClass) {
    const key = String(assetClass || 'AST').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'AST', prefix = `AST-${key}-`;
    const row = db.prepare('SELECT asset_code FROM assets WHERE asset_code LIKE ? ORDER BY asset_code DESC LIMIT 1').get(`${prefix}%`);
    const next = (Number(String(row?.asset_code || '').split('-').pop()) || 0) + 1;
    return `${prefix}${String(next).padStart(4, '0')}`;
  }

  function insertAsset(kind, line, user) {
    return Number(db.prepare(INSERT_ASSET).run(nextCode(line.assetClass), kind, line.assetClass, line.name, 1, line.brand, line.model, line.serialNumber, line.supplierReference, line.acquisitionDate, line.inServiceDate, line.amount, line.usefulLife, line.condition, line.lifecycleStatus, line.currentUser, line.currentLocation, line.notes, actor(user)).lastInsertRowid);
  }

  // Menyalin baris debit rekening aset tetap dari jurnal Accounting ke antrian. Voucher saldo awal (SA...) dilewati.
  function sync(user) {
    const rows = db.prepare(`SELECT j.id journal_id,l.id journal_line_id,j.transaction_date,j.voucher_number,coalesce(nullif(l.description,''),j.description,'') description,l.debit FROM accounting_journal_lines l JOIN accounting_journal_entries j ON j.id=l.journal_id WHERE l.account_code=? AND l.debit>0 AND upper(j.voucher_number) NOT LIKE 'SA%' ORDER BY j.transaction_date,j.id,l.id`).all(FIXED_ASSET_ACCOUNT);
    const find = db.prepare('SELECT * FROM asset_source_lines WHERE journal_line_id=?');
    const insert = db.prepare('INSERT INTO asset_source_lines(journal_id,journal_line_id,transaction_date,voucher_number,description,debit_amount,source_hash) VALUES (?,?,?,?,?,?,?)');
    const update = db.prepare("UPDATE asset_source_lines SET transaction_date=?,voucher_number=?,description=?,debit_amount=?,source_hash=?,status=CASE WHEN status IN ('allocated','partial','review') THEN 'review' ELSE status END,synced_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?");
    let added = 0, changed = 0;
    for (const row of rows) {
      const hash = JSON.stringify([row.transaction_date, row.voucher_number, row.description, Number(row.debit)]), old = find.get(row.journal_line_id);
      if (!old) {
        insert.run(row.journal_id, row.journal_line_id, row.transaction_date, row.voucher_number, row.description, Number(row.debit), hash);
        added++;
      } else if (old.source_hash !== hash) {
        update.run(row.transaction_date, row.voucher_number, row.description, Number(row.debit), hash, old.id);
        changed++;
      }
    }
    const result = { added, changed, source_rows: rows.length };
    audit('sync', 'asset_source', null, user, result);
    return result;
  }

  function sources(mode = 'open') {
    const where = mode === 'review' ? "s.status='review'" : mode === 'all' ? '1=1' : "s.status IN ('unallocated','partial')";
    const allocated = "coalesce(sum(CASE WHEN a.status='active' THEN a.allocated_amount ELSE 0 END),0)";
    return db.prepare(`SELECT s.*,${allocated} allocated_amount FROM asset_source_lines s LEFT JOIN asset_allocations a ON a.source_line_id=s.id GROUP BY s.id HAVING ${where} AND (s.status='unallocated' OR s.status='partial' OR s.status='review' OR s.status='not_asset' OR s.debit_amount-${allocated}>0.004) ORDER BY s.transaction_date DESC,s.id DESC`).all()
      .map(row => ({ ...row, debit_amount: Number(row.debit_amount), allocated_amount: Number(row.allocated_amount), remaining_amount: Number(row.debit_amount) - Number(row.allocated_amount) }));
  }

  function register() {
    return db.prepare(`SELECT a.*,coalesce(sum(CASE WHEN al.status='active' THEN al.allocated_amount ELSE 0 END),0) allocated_value,replace_asset.asset_code replacement_asset_code,replace_asset.asset_name replacement_asset_name FROM assets a LEFT JOIN asset_allocations al ON al.asset_id=a.id LEFT JOIN assets replace_asset ON replace_asset.id=a.replacement_asset_id GROUP BY a.id ORDER BY a.created_at DESC,a.id DESC`).all()
      .map(row => ({
        ...row,
        acquisition_cost: row.acquisition_cost === null ? null : Number(row.acquisition_cost),
        allocated_value: Number(row.allocated_value),
        ...assetAge(row.in_service_date || row.acquisition_date, row.useful_life_months),
        replacement_missing: row.damage_state === 'needs_replacement' && !row.replacement_asset_id,
      }));
  }

  function replacementCandidates(assetId) {
    const id = Number(assetId);
    return db.prepare(`SELECT a.id,a.asset_code,a.asset_name,a.asset_class,a.current_location,a.current_user FROM assets a WHERE a.id<>? AND a.lifecycle_status='stored' AND NOT EXISTS (SELECT 1 FROM assets damaged WHERE damaged.replacement_asset_id=a.id AND damaged.id<>?) ORDER BY CASE WHEN a.asset_class=(SELECT asset_class FROM assets WHERE id=?) THEN 0 ELSE 1 END,a.asset_class,a.asset_name`).all(id, id, id);
  }

  // Memasangkan aset pengganti yang belum digunakan untuk aset rusak.
  function assignReplacement(asset, requested, nextUser, nextLocation, user) {
    const replacement = db.prepare("SELECT * FROM assets WHERE id=? AND lifecycle_status='stored'").get(requested);
    if (!replacement || replacement.id === asset.id) throw new Error('Aset pengganti harus berasal dari aset belum digunakan.');
    const used = db.prepare('SELECT id FROM assets WHERE replacement_asset_id=? AND id<>?').get(replacement.id, asset.id);
    if (used) throw new Error('Aset pengganti tersebut sudah dipakai oleh aset rusak lain.');
    db.prepare("UPDATE assets SET current_user=?,current_location=?,lifecycle_status='active',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(nextUser, nextLocation, replacement.id);
    audit('replacement_assign', 'asset', replacement.id, user, { replaces_asset_id: asset.id, location: nextLocation, user: nextUser });
  }

  function updateOperational(id, input, user) {
    const asset = db.prepare('SELECT * FROM assets WHERE id=?').get(Number(id));
    if (!asset) throw new Error('Aset tidak ditemukan.');
    const previousUser = String(asset.current_user || ''), previousLocation = String(asset.current_location || '');
    const nextUser = String(input.current_user ?? asset.current_user ?? '').trim();
    const nextLocation = String(input.current_location ?? asset.current_location ?? '').trim();
    const transferDate = String(input.transfer_date || new Date().toISOString().slice(0, 10));
    const notes = String(input.transfer_notes || '').trim();
    const damageAction = String(input.damage_action || ''), requestedLifecycle = String(input.lifecycle_status || '');
    if (!['', 'in_repair', 'needs_replacement', 'disposed'].includes(damageAction)) throw new Error('Proses kerusakan tidak valid.');
    if (!['', 'stored', 'active'].includes(requestedLifecycle)) throw new Error('Status penggunaan tidak valid.');
    db.exec('BEGIN IMMEDIATE');
    try {
      let lifecycle = requestedLifecycle || asset.lifecycle_status;
      let condition = String(input.condition || asset.condition || 'good');
      let damageState = asset.damage_state || '', damageReason = asset.damage_reason || '', damageDate = asset.damage_reported_at || null;
      let replacementId = asset.replacement_asset_id || null;
      if (damageAction) {
        const reason = String(input.damage_reason || '').trim();
        if (!reason) throw new Error('Keterangan kerusakan wajib diisi.');
        damageReason = reason;
        damageDate = String(input.damage_reported_at || transferDate);
        damageState = damageAction;
        if (damageAction === 'in_repair') {
          lifecycle = 'in_repair'; condition = 'needs_repair'; replacementId = null;
        } else if (damageAction === 'needs_replacement') {
          lifecycle = 'in_repair'; condition = 'damaged';
          const requested = Number(input.replacement_asset_id || 0);
          replacementId = requested || null;
          if (requested) assignReplacement(asset, requested, nextUser, nextLocation, user);
        } else {
          lifecycle = 'disposed'; condition = 'damaged'; replacementId = null;
        }
      }
      db.prepare('UPDATE assets SET current_user=?,current_location=?,condition=?,lifecycle_status=?,damage_state=?,damage_reason=?,damage_reported_at=?,replacement_asset_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(nextUser, nextLocation, condition, lifecycle, damageState, damageReason, damageDate, replacementId, asset.id);
      if (nextUser !== previousUser || nextLocation !== previousLocation) {
        db.prepare('INSERT INTO asset_transfer_history(asset_id,transfer_date,previous_user,new_user,previous_location,new_location,notes,created_by) VALUES (?,?,?,?,?,?,?,?)').run(asset.id, transferDate, previousUser, nextUser, previousLocation, nextLocation, notes, actor(user));
        audit('transfer', 'asset', asset.id, user, { from_user: previousUser, to_user: nextUser, from_location: previousLocation, to_location: nextLocation, transfer_date: transferDate });
      }
      if (damageAction) audit('damage_process', 'asset', asset.id, user, { action: damageAction, replacement_asset_id: replacementId, reason: damageReason });
      if (lifecycle !== asset.lifecycle_status) audit('usage_status', 'asset', asset.id, user, { from: asset.lifecycle_status, to: lifecycle });
      db.exec('COMMIT');
      return { ok: true };
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
  }

  function allocate(input, user) {
    const sourceId = Number(input.source_id), source = db.prepare('SELECT * FROM asset_source_lines WHERE id=?').get(sourceId);
    if (!source) throw new Error('Barang sumber tidak ditemukan.');
    const lines = Array.isArray(input.assets) ? input.assets : [];
    if (!lines.length) throw new Error('Pilih minimal satu aset.');
    const prepared = lines.map(line => assetLineValues(line, source));
    const already = Number(db.prepare("SELECT coalesce(sum(allocated_amount),0) v FROM asset_allocations WHERE source_line_id=? AND status='active'").get(sourceId).v);
    const total = prepared.reduce((sum, line) => sum + Number(line.amount || 0), 0);
    if (!Number.isFinite(total) || total <= 0 || prepared.some(line => line.amount === null) || already + total > Number(source.debit_amount) + 0.004) throw new Error('Total alokasi harus diisi dan tidak boleh melebihi sisa nilai barang sumber.');
    db.exec('BEGIN IMMEDIATE');
    try {
      const insertAllocation = db.prepare('INSERT INTO asset_allocations(source_line_id,asset_id,allocated_amount,allocated_quantity,notes,created_by) VALUES (?,?,?,?,?,?)');
      for (const line of prepared) {
        const assetId = insertAsset('accounting', line, user);
        insertAllocation.run(sourceId, assetId, line.amount, 1, line.notes, actor(user));
        audit('allocate', 'asset', assetId, user, { source_id: sourceId, amount: line.amount });
      }
      const remaining = Number(source.debit_amount) - already - total, status = remaining <= 0.004 ? 'allocated' : 'partial';
      db.prepare('UPDATE asset_source_lines SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(status, sourceId);
      db.exec('COMMIT');
      return { status, remaining: Math.max(0, remaining) };
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
  }

  function createManual(input, user) {
    const id = insertAsset('manual', assetLineValues(input), user);
    audit('manual_create', 'asset', id, user, {});
    return { id };
  }

  function markNotAsset(id, reason, user) {
    const row = db.prepare('SELECT * FROM asset_source_lines WHERE id=?').get(Number(id));
    if (!row) throw new Error('Barang sumber tidak ditemukan.');
    if (!String(reason || '').trim()) throw new Error('Alasan wajib diisi.');
    db.prepare("UPDATE asset_source_lines SET status='not_asset',not_asset_reason=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(String(reason).trim(), row.id);
    audit('not_asset', 'asset_source', row.id, user, { reason });
    return { ok: true };
  }

  const auditLog = () => db.prepare('SELECT * FROM asset_audit_log ORDER BY id DESC LIMIT 200').all();

  return { sync, sources, register, replacementCandidates, updateOperational, allocate, createManual, markNotAsset, auditLog };
}