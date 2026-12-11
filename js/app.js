'use strict';
/* ==========================================================
   app.js — layout (navbar, footer, sidebar admin), toast, modal,
   dan bootstrap halaman. Dimuat paling akhir.
   ========================================================== */

function toast(msg, type) {
  let root = $('toast-root');
  if (!root) { root = document.createElement('div'); root.id = 'toast-root'; root.setAttribute('aria-live', 'polite'); document.body.appendChild(root); }
  const t = document.createElement('div'); t.className = 'toast ' + (type || 'info'); t.textContent = msg;
  root.appendChild(t); setTimeout(() => t.remove(), 3800);
}

function openModal(title, bodyHTML, opts) {
  opts = opts || {};
  const el = document.createElement('div'); el.className = 'modal-backdrop';
  el.innerHTML = '<div class="modal' + (opts.wide ? ' wide' : '') + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><div class="modal-head"><h3>' + esc(title) + '</h3><button type="button" class="modal-x" aria-label="Tutup">×</button></div><div class="modal-body">' + bodyHTML + '</div></div>';
  document.body.appendChild(el);
  const onKey = e => { if (e.key === 'Escape') close(); };
  function close() { document.removeEventListener('keydown', onKey); el.remove(); if (opts.onClose) opts.onClose(); }
  el.addEventListener('mousedown', e => { if (e.target === el) close(); });
  el.querySelector('.modal-x').addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  return { el, body: el.querySelector('.modal-body'), close };
}

function confirmDialog(message, okLabel, danger) {
  return new Promise(resolve => {
    let done = false; const fin = v => { if (!done) { done = true; resolve(v); } };
    const m = openModal('Konfirmasi', '<p>' + esc(message) + '</p><div class="modal-actions"><button type="button" class="btn btn-ghost" data-r="0">Batal</button><button type="button" class="btn ' + (danger ? 'btn-danger' : 'btn-primary') + '" data-r="1">' + esc(okLabel || 'Ya, lanjutkan') + '</button></div>', { onClose: () => fin(false) });
    m.el.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => { fin(b.dataset.r === '1'); m.close(); }));
  });
}

/* ---------- Layout passenger ---------- */
function renderHeader() {
  const el = $('site-header'); if (!el) return;
  const page = document.body.dataset.page; const u = currentUser();
  const link = (href, label, pages) => '<a href="' + href + '"' + (pages.includes(page) ? ' class="active"' : '') + '>' + label + '</a>';
  el.className = 'navbar';
  el.innerHTML = '<div class="container"><a class="brand" href="index.html"><span class="brand-mark">A</span>Abimanyu\'s Travel</a>' +
    '<button class="nav-toggle" id="nav-toggle" aria-label="Menu">☰</button>' +
    '<nav class="nav-links" id="nav-links">' + link('index.html', 'Beranda', ['index']) + link('booking.html', 'Cari Travel', ['booking', 'vehicles', 'drivers', 'passenger', 'summary', 'payment', 'ticket']) +
    link('my-bookings.html', 'Booking Saya', ['my-bookings']) +
    (u ? '<span class="nav-user">Halo, ' + esc(u.name.split(' ')[0]) + '</span><a href="#" id="logout-link">Keluar</a>'
      : link('login.html', 'Masuk', ['login']) + '<a class="btn btn-primary btn-sm" href="register.html">Daftar</a>') + '</nav></div>';
  $('nav-toggle').addEventListener('click', () => $('nav-links').classList.toggle('open'));
  const lo = $('logout-link');
  if (lo) lo.addEventListener('click', e => { e.preventDefault(); Store.remove(KEYS.session); Flow.replace({}); toast('Anda telah keluar.', 'info'); setTimeout(() => go('index.html'), 400); });
}

function renderFooter() {
  const el = $('site-footer'); if (!el) return;
  el.className = 'site-footer';
  el.innerHTML = '<div class="container"><span>© ' + new Date().getFullYear() + ' Abimanyu\'s Travel System · Proyek praktikum</span><span><a href="admin/login.html">Login Admin</a></span></div>';
}

/* ---------- Layout admin ---------- */
const ADMIN_NAV = [
  ['dashboard', 'Dashboard', 'dashboard.html'], ['vehicles', 'Kendaraan', 'vehicles.html'], ['drivers', 'Driver', 'drivers.html'],
  ['quota', 'Kuota Driver', 'quota.html'], ['routes', 'Rute', 'routes.html'], ['schedules', 'Jadwal', 'schedules.html'],
  ['bookings', 'Booking', 'bookings.html'], ['payments', 'Verifikasi Pembayaran', 'payments.html']
];

function renderAdminShell(page) {
  if (page === 'admin-login') return;
  const adm = requireAdmin(); if (!adm) return;
  const cur = page.replace('admin-', '');
  $('admin-sidebar').innerHTML = '<a class="brand" href="dashboard.html"><span class="brand-mark">A</span>Admin Panel</a><div class="side-label">Menu</div>' +
    ADMIN_NAV.map(n => '<a class="side-link' + (n[0] === cur ? ' active' : '') + '" href="' + n[2] + '">' + n[1] + '</a>').join('') +
    '<div class="side-label">Lainnya</div><a class="side-link" href="../index.html">Lihat situs pelanggan</a>';
  $('admin-topbar').innerHTML = '<button class="side-toggle" id="side-toggle" aria-label="Menu">☰</button><span class="who">Masuk sebagai <b>' + esc(adm.name) + '</b></span><button class="btn btn-ghost btn-sm" id="admin-logout">Keluar</button>';
  $('side-toggle').addEventListener('click', () => $('admin-sidebar').classList.toggle('open'));
  $('admin-logout').addEventListener('click', () => { Store.remove(KEYS.adminSession); go('login.html'); });
}

/* ---------- Bootstrap ---------- */
document.addEventListener('DOMContentLoaded', async () => {
  const page = document.body.dataset.page;
  const isAdmin = page && page.indexOf('admin-') === 0;

  // 1. Render header & footer seketika dari cache lokal agar tidak ada delay tampilan
  if (!isAdmin) {
    renderHeader();
    renderFooter();
  }

  // 2. Sinkronisasi data terbaru dari database MySQL XAMPP
  try {
    await syncFromServer();
  } catch (e) {
    console.error('syncFromServer gagal', e);
    toast('Gagal memuat data dari database XAMPP.', 'danger');
  }

  // 3. Perbarui header/shell admin sesuai sesi terbaru lalu render konten utama halaman
  if (isAdmin) renderAdminShell(page);
  else renderHeader();

  if (Pages[page]) {
    try {
      Pages[page]();
    } catch (e) {
      console.error(e);
      toast('Terjadi kesalahan pada halaman ini.', 'danger');
    }
  }
});