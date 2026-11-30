// Bingkai Accounting Lite 2: menyiapkan sesi CAP (token dan window.capUser) seperti public/app.js,
// lalu memuat accounting-lite.js (salinan Accounting Lite yang memakai /api/accounting-lite-2).
(async () => {
  const nativeFetch = window.fetch.bind(window);
  const token = localStorage.getItem('cap-auth-token');
  const message = text => {
    const view = document.querySelector('#testDbView');
    view.hidden = false;
    view.innerHTML = '';
    const note = document.createElement('p');
    note.className = 'accounting-lite-2-message';
    note.textContent = text;
    view.append(note);
  };
  // Sesi berakhir: halaman CAP induk dimuat ulang agar layar masuk tampil.
  const sessionEnded = () => { try { window.top.location.reload(); } catch { message('Sesi berakhir. Silakan masuk kembali.'); } };
  if (!token) return sessionEnded();
  let user;
  try {
    const response = await nativeFetch('/api/auth/me', { headers: { 'X-Cap-Token': token }, cache: 'no-store' });
    if (response.status === 401) return sessionEnded();
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Sesi tidak dapat diperiksa.');
    user = body.user;
  } catch (error) {
    return message(error.message || 'Accounting Lite 2 tidak dapat dimuat.');
  }
  window.fetch = async (input, init = {}) => {
    const headers = new Headers(init.headers || {});
    headers.set('X-Cap-Token', token);
    const response = await nativeFetch(input, { ...init, cache: 'no-store', headers });
    if (response.status === 401) sessionEnded();
    return response;
  };
  window.capUser = user;
  const version = new URLSearchParams(location.search).get('v') || '1';
  const script = document.createElement('script');
  script.src = 'accounting-lite.js?v=' + encodeURIComponent(version);
  script.onerror = () => message('Tampilan Accounting Lite 2 tidak dapat dimuat.');
  document.body.append(script);
})();
