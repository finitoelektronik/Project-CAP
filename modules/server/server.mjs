// Modul ERP CAP: menyiapkan form login ERP agar akun CAP dapat diteruskan ke ERP.
// Dipindahkan dari app.mjs. Inti memeriksa login dan hak akses "server" sebelum rute ini dijalankan.
// Kata sandi tidak pernah melewati modul ini; browser mengirimnya langsung ke ERP.
const ERP_URL = process.env.ERP_URL || 'http://192.168.1.2/';

// Input tersembunyi (misalnya token login) pada halaman login ERP.
function hiddenFields(html) {
  const hidden = [];
  for (const tag of html.match(/<input\b[^>]*>/gi) || []) {
    if (!/\btype\s*=\s*["']hidden["']/i.test(tag)) continue;
    const name = tag.match(/\bname\s*=\s*["']([^"']+)["']/i)?.[1];
    const value = tag.match(/\bvalue\s*=\s*["']([^"']*)["']/i)?.[1] || '';
    if (name) hidden.push({ name, value });
  }
  return hidden;
}

async function loginForm() {
  const response = await fetch(ERP_URL, { redirect: 'follow' });
  if (!response.ok) throw new Error('Halaman login ERP tidak dapat dihubungi.');
  return { action: ERP_URL, hidden: hiddenFields(await response.text()) };
}

export async function register(ctx) {
  return {
    async routes({ req, res, path }) {
      if (path === '/login-form' && req.method === 'GET') {
        // Galat dijawab di sini agar bentuknya sama dengan jawaban app.mjs ({ error } saja).
        try {
          ctx.json(res, 200, await loginForm());
        } catch (error) {
          ctx.json(res, 400, { error: error.message || 'Terjadi kesalahan.' });
        }
        return true;
      }
      ctx.json(res, 404, { error: 'Endpoint tidak ditemukan.' });
      return true;
    },
  };
}