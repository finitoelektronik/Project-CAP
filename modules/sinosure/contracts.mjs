// Perusahaan penandatangan, kontrak, dan dokumen persyaratan Sinosure.
import { extname } from 'node:path';
import { safeName, text } from './text.mjs';

const DOCUMENT_TYPES = ['mou', 'nib', 'npwp', 'tt_proof', 'power_of_attorney'];
const STATUSES = ['active', 'complete', 'revision', 'cancelled', 'replaced'];
const RELATIONS = ['', 'addition', 'replacement'];

export function createContracts(db, { syncLog }) {
  function savePartner(data) {
    const name = text(data.name);
    if (!name) throw new Error('Nama perusahaan penandatangan wajib diisi.');
    const result = db.prepare('INSERT INTO sinosure_partners(name,short_code) VALUES (?,?) ON CONFLICT(name) DO UPDATE SET short_code=excluded.short_code').run(name, text(data.short_code).slice(0, 30));
    return Number(result.lastInsertRowid) || Number(db.prepare('SELECT id FROM sinosure_partners WHERE name=?').get(name).id);
  }

  // Surat kuasa hanya wajib bila pembayar TT bukan perusahaan yang sama.
  function isComplete(contract) {
    const found = new Set(db.prepare('SELECT DISTINCT document_type FROM sinosure_documents WHERE contract_id=?').all(contract.id).map(row => row.document_type));
    const required = ['mou', 'nib', 'npwp', 'tt_proof', ...(contract.tt_same_entity ? [] : ['power_of_attorney'])];
    return required.every(type => found.has(type));
  }

  function latestDocuments(contractId) {
    return db.prepare(`SELECT d.* FROM sinosure_documents d JOIN (SELECT document_type,MAX(version) version FROM sinosure_documents WHERE contract_id=? GROUP BY document_type) latest ON latest.document_type=d.document_type AND latest.version=d.version WHERE d.contract_id=?`).all(contractId, contractId)
      .map(row => ({ id: Number(row.id), document_type: row.document_type, original_name: row.original_name, version: Number(row.version), uploaded_at: row.uploaded_at }));
  }

  function overview() {
    const partners = db.prepare('SELECT * FROM sinosure_partners WHERE active=1 ORDER BY name').all();
    const contracts = db.prepare('SELECT c.*,p.name AS partner_name FROM sinosure_contracts c LEFT JOIN sinosure_partners p ON p.id=c.partner_id ORDER BY c.updated_at DESC,c.id DESC').all().map(contract => ({
      ...contract,
      id: Number(contract.id),
      tt_same_entity: Boolean(contract.tt_same_entity),
      lines: db.prepare('SELECT * FROM sinosure_contract_lines WHERE contract_id=? ORDER BY id').all(contract.id),
      documents: latestDocuments(contract.id),
      complete: isComplete(contract),
    }));
    const incomplete = contracts.filter(contract => !contract.complete && ['active', 'revision'].includes(contract.status));
    return {
      partners, contracts, incomplete_count: incomplete.length, incomplete: incomplete.slice(0, 10),
      snapshots: db.prepare('SELECT id,file_name,row_count,is_active,imported_at FROM sinosure_snapshots ORDER BY id DESC').all(),
      conflicts: db.prepare('SELECT * FROM sinosure_import_conflicts WHERE resolved_at IS NULL ORDER BY created_at DESC').all(),
    };
  }

  function saveContract(data, user, id = '') {
    const so = text(data.so_number);
    if (!so) throw new Error('Nomor SO wajib diisi.');
    const partnerId = Number(data.partner_id) || null, parent = Number(data.parent_contract_id) || null;
    const relation = RELATIONS.includes(data.relation_type) ? data.relation_type : '';
    if (parent === Number(id)) throw new Error('Kontrak tidak dapat menjadi induknya sendiri.');
    const status = STATUSES.includes(data.status) ? data.status : 'active';
    const values = [so, text(data.contract_number), text(data.buyer_name), text(data.brand), partnerId, status, relation, parent, data.tt_same_entity === false || data.tt_same_entity === 'false' ? 0 : 1, text(data.notes)];
    if (!values[2]) throw new Error('Nama buyer wajib diisi.');
    const lines = Array.isArray(data.lines) ? data.lines : [];
    db.exec('BEGIN');
    try {
      let contractId = Number(id);
      if (contractId) {
        if (!db.prepare('SELECT id FROM sinosure_contracts WHERE id=?').get(contractId)) throw new Error('Kontrak tidak ditemukan.');
        db.prepare('UPDATE sinosure_contracts SET so_number=?,contract_number=?,buyer_name=?,brand=?,partner_id=?,status=?,relation_type=?,parent_contract_id=?,tt_same_entity=?,notes=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(...values, contractId);
        db.prepare('DELETE FROM sinosure_contract_lines WHERE contract_id=?').run(contractId);
      } else {
        contractId = Number(db.prepare('INSERT INTO sinosure_contracts(so_number,contract_number,buyer_name,brand,partner_id,status,relation_type,parent_contract_id,tt_same_entity,notes,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(...values, user.username).lastInsertRowid);
      }
      const insert = db.prepare('INSERT INTO sinosure_contract_lines(contract_id,category,factory_model,customer_model,quantity,remaining_quantity,unit_price,notes) VALUES (?,?,?,?,?,?,?,?)');
      for (const line of lines.filter(item => text(item.category) || text(item.factory_model) || text(item.customer_model))) {
        insert.run(contractId, text(line.category), text(line.factory_model), text(line.customer_model), Number(line.quantity) || 0, Number(line.remaining_quantity) || 0, Number(line.unit_price) || 0, text(line.notes));
      }
      if (parent && relation === 'replacement') db.prepare("UPDATE sinosure_contracts SET status='replaced',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(parent);
      db.exec('COMMIT');
      return contractId;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  // Menyimpan versi baru dokumen dan mengantrekannya untuk diekspor ke WeDrive.
  function saveDocument(contractId, type, file, name, mime, user) {
    if (!DOCUMENT_TYPES.includes(type)) throw new Error('Jenis dokumen tidak valid.');
    const contract = db.prepare('SELECT id,so_number,contract_number FROM sinosure_contracts WHERE id=?').get(contractId);
    if (!contract) throw new Error('Kontrak tidak ditemukan.');
    const version = Number(db.prepare('SELECT COALESCE(MAX(version),0)+1 AS version FROM sinosure_documents WHERE contract_id=? AND document_type=?').get(contractId, type).version);
    const original = String(name || 'dokumen').replace(/[\\/]/g, '_').slice(0, 180);
    const id = Number(db.prepare('INSERT INTO sinosure_documents(contract_id,document_type,original_name,mime_type,file_data,version,uploaded_by) VALUES (?,?,?,?,?,?,?)').run(contractId, type, original, String(mime || 'application/octet-stream').slice(0, 100), file, version, user.username).lastInsertRowid);
    const extension = (extname(original) || '.bin').toLowerCase(), date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
    const targetName = `${safeName(contract.so_number || contract.contract_number)}_${safeName(type)}_${date}_v${version}${extension}`;
    db.prepare('INSERT INTO sinosure_document_exports(document_id,target_name) VALUES (?,?)').run(id, targetName);
    db.prepare('UPDATE sinosure_contracts SET updated_at=CURRENT_TIMESTAMP WHERE id=?').run(contractId);
    try { syncLog('requirement_documents', 'export', user, { source_type: 'wecom', file_name: targetName, status: 'pending', message: 'Dokumen menunggu ekspor ke WeDrive.' }); } catch {}
    return id;
  }

  const documentFile = id => db.prepare('SELECT original_name,mime_type,file_data FROM sinosure_documents WHERE id=?').get(id);

  return { savePartner, overview, saveContract, saveDocument, documentFile };
}
