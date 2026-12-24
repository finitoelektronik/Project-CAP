// Stok kebutuhan kantor: daftar barang dan mutasi masuk/keluar.
const text = (value, max) => String(value || '').trim().slice(0, max);

export function createOfficeStock(db) {
  // Saldo tiap barang dari seluruh mutasi; satu mutasi dapat dikecualikan saat mutasi itu sedang diubah.
  function balances(excludedId = 0) {
    const items = db.prepare('SELECT * FROM office_stock_items ORDER BY item_name COLLATE NOCASE').all();
    const transactions = db.prepare('SELECT * FROM office_stock_transactions WHERE id<>? ORDER BY transaction_date,id').all(Number(excludedId) || 0);
    const state = new Map(items.map(item => [item.id, { quantity: 0, value: 0, last_unit_price: Number(item.default_unit_price) || 0 }]));
    for (const transaction of transactions) {
      const item = state.get(transaction.item_id);
      if (!item) continue;
      const quantity = Number(transaction.quantity) || 0, price = Number(transaction.unit_price) || 0, direction = transaction.transaction_type === 'in' ? 1 : -1;
      item.quantity += direction * quantity;
      item.value += direction * (quantity * price);
      if (transaction.transaction_type === 'in') item.last_unit_price = price;
    }
    return { items, state };
  }

  function report(start = '', end = '') {
    const { items, state } = balances(), running = new Map(items.map(item => [item.id, 0]));
    // Stok sebelum/sesudah dihitung dari seluruh riwayat, baru kemudian disaring menurut periode.
    const history = db.prepare('SELECT t.*,i.item_name FROM office_stock_transactions t JOIN office_stock_items i ON i.id=t.item_id ORDER BY t.transaction_date,t.id').all().map(row => {
      const quantity = Number(row.quantity) || 0, unitPrice = Number(row.unit_price), before = Number(running.get(row.item_id) || 0);
      const after = before + (row.transaction_type === 'in' ? quantity : -quantity);
      running.set(row.item_id, after);
      return { ...row, quantity, unit_price: unitPrice, amount: quantity * unitPrice, stock_before: before, stock_after: after };
    });
    const transactions = history.filter(row => (!start || row.transaction_date >= start) && (!end || row.transaction_date <= end))
      .sort((left, right) => right.transaction_date.localeCompare(left.transaction_date) || right.id - left.id);
    const stockItems = items.map(item => {
      const balance = state.get(item.id);
      return { ...item, current_quantity: balance.quantity, current_value: balance.value, last_unit_price: balance.last_unit_price };
    });
    return {
      summary: {
        item_count: stockItems.length,
        total_quantity: stockItems.reduce((sum, item) => sum + item.current_quantity, 0),
        total_value: stockItems.reduce((sum, item) => sum + item.current_value, 0),
        low_stock_count: stockItems.filter(item => item.current_quantity <= 2).length,
      },
      items: stockItems,
      transactions,
    };
  }

  function createItem(input) {
    const name = String(input.item_name || '').trim().replace(/\s+/g, ' ').slice(0, 160), price = Number(input.default_unit_price || 0);
    if (!name) throw new Error('Nama barang wajib diisi.');
    if (!Number.isFinite(price) || price < 0) throw new Error('Harga satuan tidak valid.');
    if (db.prepare('SELECT id FROM office_stock_items WHERE lower(item_name)=lower(?)').get(name)) throw new Error('Barang dengan nama tersebut sudah ada.');
    const item = { item_name: name, default_unit_price: Math.round(price) };
    const result = db.prepare('INSERT INTO office_stock_items (item_name,default_unit_price) VALUES (?,?)').run(item.item_name, item.default_unit_price);
    return { id: Number(result.lastInsertRowid), ...item };
  }

  function transactionInput(input) {
    const item = {
      item_id: Number(input.item_id), transaction_date: String(input.transaction_date || '').trim(), transaction_type: String(input.transaction_type || ''),
      quantity: Number(input.quantity), unit_price: Number(input.unit_price), person_name: text(input.person_name, 120), notes: text(input.notes, 1000),
    };
    if (!Number.isInteger(item.item_id) || !db.prepare('SELECT id FROM office_stock_items WHERE id=?').get(item.item_id)) throw new Error('Pilih barang yang valid.');
    if (!['in', 'out'].includes(item.transaction_type)) throw new Error('Jenis mutasi stok tidak valid.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(item.transaction_date)) throw new Error('Tanggal transaksi wajib diisi.');
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) throw new Error('Jumlah barang harus lebih dari nol.');
    if (!Number.isFinite(item.unit_price) || item.unit_price < 0) throw new Error('Harga satuan tidak valid.');
    if (item.transaction_type === 'out' && !item.person_name) throw new Error('Nama pengambil wajib diisi untuk penggunaan barang.');
    return item;
  }

  function assertAvailable(item, excludedId = 0) {
    if (item.transaction_type !== 'out') return;
    const available = Number(balances(excludedId).state.get(item.item_id)?.quantity || 0);
    if (available + 0.00001 < item.quantity) throw new Error(`Stok tidak mencukupi. Tersedia ${available} unit.`);
  }

  const values = item => [item.item_id, item.transaction_date, item.transaction_type, item.quantity, item.unit_price, item.person_name, item.notes];
  // Harga barang mengikuti pembelian yang terakhir disimpan.
  function rememberPrice(item) {
    if (item.transaction_type === 'in') db.prepare('UPDATE office_stock_items SET default_unit_price=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(item.unit_price, item.item_id);
  }

  function createTransaction(input) {
    const item = transactionInput(input);
    assertAvailable(item);
    const result = db.prepare('INSERT INTO office_stock_transactions (item_id,transaction_date,transaction_type,quantity,unit_price,person_name,notes) VALUES (?,?,?,?,?,?,?)').run(...values(item));
    rememberPrice(item);
    return { id: Number(result.lastInsertRowid), ...item };
  }

  function updateTransaction(id, input) {
    if (!db.prepare('SELECT id FROM office_stock_transactions WHERE id=?').get(id)) throw new Error('Transaksi stok tidak ditemukan.');
    const item = transactionInput(input);
    assertAvailable(item, id);
    db.prepare('UPDATE office_stock_transactions SET item_id=?,transaction_date=?,transaction_type=?,quantity=?,unit_price=?,person_name=?,notes=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(...values(item), id);
    rememberPrice(item);
    return { id: Number(id), ...item };
  }

  return { report, createItem, createTransaction, updateTransaction };
}
