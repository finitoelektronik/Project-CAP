// Pembersih teks bersama untuk isian modul Sinosure.
export const text = value => String(value || '').trim().slice(0, 500);

// Nama berkas/folder WeDrive: karakter terlarang menjadi "-", spasi menjadi "_".
export const safeName = value => String(value || '').replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, '_');
