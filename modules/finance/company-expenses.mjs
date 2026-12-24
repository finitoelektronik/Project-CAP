// Dashboard pengeluaran perusahaan: ringkasan Kas Kecil per hari, minggu, bulan, atau tahun. Hanya membaca.
const MODES = ['daily', 'weekly', 'monthly', 'yearly'];
const isoDate = date => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
const localDate = value => new Date(`${value}T00:00:00`);

// Titik grafik dan kunci pengelompokan untuk tiap mode.
const POINT_KEY = {
  daily: date => String(date.getDate()),
  weekly: date => String(Math.floor((date.getDate() - 1) / 7)),
  monthly: date => String(date.getMonth()),
  yearly: date => String(date.getFullYear()),
};

function monthRange(date) {
  return { start: new Date(date.getFullYear(), date.getMonth(), 1), end: new Date(date.getFullYear(), date.getMonth() + 1, 0) };
}

function periodOf(db, mode, date) {
  const year = date.getFullYear();
  if (mode === 'daily') {
    const { start, end } = monthRange(date);
    return { start, end, points: Array.from({ length: end.getDate() }, (_, index) => ({ key: String(index + 1), label: String(index + 1) })) };
  }
  if (mode === 'weekly') {
    const { start, end } = monthRange(date);
    const points = Array.from({ length: Math.ceil(end.getDate() / 7) }, (_, week) => ({ key: String(week), label: `${week * 7 + 1}–${Math.min(week * 7 + 7, end.getDate())}` }));
    return { start, end, points };
  }
  if (mode === 'monthly') {
    const points = Array.from({ length: 12 }, (_, month) => ({ key: String(month), label: new Date(year, month, 1).toLocaleDateString('id-ID', { month: 'short' }) }));
    return { start: new Date(year, 0, 1), end: new Date(year, 11, 31), points };
  }
  const recorded = db.prepare("SELECT DISTINCT substr(transaction_date,1,4) AS year FROM petty_cash_transactions WHERE transaction_date<>'' ORDER BY year").all().map(row => row.year).filter(Boolean);
  const years = recorded.length ? recorded : [String(year)];
  return { start: localDate(`${years[0]}-01-01`), end: localDate(`${years.at(-1)}-12-31`), points: years.map(item => ({ key: item, label: item })) };
}

export function createCompanyExpenses(db) {
  function dashboard(mode = 'weekly', anchor = '', category = '') {
    const selected = MODES.includes(mode) ? mode : 'weekly';
    const value = /^\d{4}-\d{2}-\d{2}$/.test(anchor) ? anchor : new Date().toISOString().slice(0, 10);
    const { start, end, points } = periodOf(db, selected, localDate(value));
    const rows = db.prepare('SELECT transaction_date,category,other_category,amount FROM petty_cash_transactions WHERE transaction_date>=? AND transaction_date<=?').all(isoDate(start), isoDate(end))
      .map(row => ({ ...row, label: row.category === 'lainnya' ? row.other_category || 'Lainnya' : row.category }))
      .filter(row => !category || row.label === category);
    const totals = new Map(points.map(point => [point.key, 0])), categories = new Map();
    let total = 0;
    for (const row of rows) {
      const key = POINT_KEY[selected](localDate(row.transaction_date)), amount = Number(row.amount || 0);
      totals.set(key, (totals.get(key) || 0) + amount);
      categories.set(row.label, (categories.get(row.label) || 0) + amount);
      total += amount;
    }
    const largest = [...categories.entries()].map(([name, sum]) => ({ name, total: sum })).sort((a, b) => b.total - a.total)[0] || null;
    const choices = db.prepare("SELECT DISTINCT CASE WHEN category='lainnya' THEN coalesce(nullif(other_category,''),'Lainnya') ELSE category END AS name FROM petty_cash_transactions ORDER BY name COLLATE NOCASE").all().map(row => row.name);
    return {
      mode: selected, anchor: value, category, range: { start: isoDate(start), end: isoDate(end) },
      summary: { total, count: rows.length, largest },
      points: points.map(point => ({ ...point, total: totals.get(point.key) || 0 })),
      categories: choices,
    };
  }
  return { dashboard };
}
