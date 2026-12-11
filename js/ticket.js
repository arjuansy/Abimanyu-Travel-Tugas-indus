'use strict';
/* ==========================================================
   ticket.js — e-ticket (ticket.html) dan Booking Saya (my-bookings.html)
   Terhubung langsung ke api/tickets.php & api/bookings.php
   ========================================================== */

// QR ilustrasi: pola deterministik dari teks (bukan QR yang bisa dipindai)
function qrSVG(text) {
  const N = 25; let seed = 2166136261;
  for (let i = 0; i < text.length; i++) { seed ^= text.charCodeAt(i); seed = Math.imul(seed, 16777619) >>> 0; }
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const finder = (x, y) => (x < 8 && y < 8) || (x >= N - 8 && y < 8) || (x < 8 && y >= N - 8);
  let cells = '';
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    if (finder(x, y)) continue;
    if (rnd() > 0.5) cells += '<rect x="' + x + '" y="' + y + '" width="1" height="1"/>';
  }
  const eye = (ox, oy) => '<rect x="' + ox + '" y="' + oy + '" width="7" height="7" fill="#1f2933"/><rect x="' + (ox + 1) + '" y="' + (oy + 1) + '" width="5" height="5" fill="#fff"/><rect x="' + (ox + 2) + '" y="' + (oy + 2) + '" width="3" height="3" fill="#1f2933"/>';
  return '<svg viewBox="-1 -1 ' + (N + 2) + ' ' + (N + 2) + '" role="img" aria-label="QR code ilustrasi" shape-rendering="crispEdges"><rect x="-1" y="-1" width="' + (N + 2) + '" height="' + (N + 2) + '" fill="#fff"/>' +
    '<g fill="#1f2933">' + cells + '</g>' + eye(0, 0) + eye(N - 7, 0) + eye(0, N - 7) + '</svg>';
}

// Rincian booking (dipakai di Booking Saya dan admin)
function bookingDetailHTML(b) {
  const r = DB.find('routes', b.routeId); const s = DB.find('schedules', b.scheduleId);
  const v = DB.find('vehicles', b.vehicleId); const d = DB.find('drivers', b.driverId); const u = DB.find('users', b.userId);
  return '<div class="detail-grid">' +
    '<div><div class="lbl">Kode booking</div><div class="val">' + esc(b.code) + '</div></div>' +
    '<div><div class="lbl">Dipesan oleh</div><div class="val">' + esc(u ? u.name : '-') + '</div></div>' +
    '<div><div class="lbl">Rute</div><div class="val">' + esc(routeLabel(r)) + '</div></div>' +
    '<div><div class="lbl">Berangkat</div><div class="val">' + (s ? esc(fmtDate(s.date)) + ', ' + esc(s.time) : '-') + '</div></div>' +
    '<div><div class="lbl">Kendaraan</div><div class="val">' + esc(v ? v.name + ' (' + v.plate + ')' : '-') + '</div></div>' +
    '<div><div class="lbl">Driver</div><div class="val">' + esc(d ? d.name : '-') + '</div></div>' +
    '<div><div class="lbl">Status booking</div><div class="val">' + badge(b.status) + '</div></div>' +
    '<div><div class="lbl">Status pembayaran</div><div class="val">' + badge(b.paymentStatus) + '</div></div>' +
    '<div><div class="lbl">Tanggal booking</div><div class="val">' + esc(fmtDateTime(b.bookingDate)) + '</div></div>' +
    '<div><div class="lbl">Total</div><div class="val">' + fmtRupiah(b.totalPrice) + '</div></div></div>' +
    '<div class="table-wrap"><table><thead><tr><th>Penumpang</th><th>Telepon</th><th>Email</th><th>Kursi</th></tr></thead><tbody>' +
    b.passengers.map(p => '<tr><td>' + esc(p.name) + '</td><td>' + esc(p.phone) + '</td><td>' + esc(p.email || '-') + '</td><td><b>' + esc(p.seat) + '</b></td></tr>').join('') + '</tbody></table></div>';
}

/* ---------- Halaman: E-Ticket (Mengambil langsung dari api/tickets.php) ---------- */
Pages.ticket = async function () {
  const user = requirePassenger(); if (!user) return;
  renderSteps(6);
  const id = qs('id') || Flow.get().bookingId;
  const root = $('ticket-body');

  if (!id) {
    root.innerHTML = '<div class="empty card">Tiket tidak ditemukan. <a href="my-bookings.html">Lihat Booking Saya</a>.</div>';
    return;
  }

  root.innerHTML = '<div class="card pay-status"><div class="spinner"></div><p class="muted">Memuat E-Ticket dari database...</p></div>';

  try {
    const response = await fetch('api/tickets.php?action=detail&bookingId=' + encodeURIComponent(id) + '&userId=' + encodeURIComponent(user.id));
    const res = await response.json();

    if (!res.ok || !res.ticket) {
      root.innerHTML = '<div class="empty card">' + esc(res.error || 'Tiket tidak ditemukan.') + ' <a href="my-bookings.html">Lihat Booking Saya</a>.</div>';
      return;
    }

    const t = res.ticket;
    if (t.status !== 'Dikonfirmasi' || t.paymentStatus !== 'Lunas') {
      root.innerHTML = '<div class="empty card">E-ticket baru tersedia setelah pembayaran berhasil.<br>Status saat ini: ' + badge(t.status) + '<div class="mt-2"><a class="btn btn-primary" href="payment.html?id=' + esc(t.bookingId) + '">Ke Halaman Pembayaran</a></div></div>';
      return;
    }

    const r = t.route;
    const s = t.schedule;
    const v = t.vehicle;
    const d = t.driver;
    const arr = r && s ? addMinutes(s.time, r.duration) : null;
    const ticketLabel = t.ticketId ? esc(t.ticketId) + ' (' + esc(t.code) + ')' : esc(t.code);

    root.innerHTML = '<div class="ticket"><div class="ticket-head"><h2>Abimanyu\'s Travel System · E-Ticket</h2><div class="ticket-code">' + ticketLabel + '</div></div>' +
      '<div class="ticket-body"><div>' +
      '<div class="ticket-route"><div><div class="lbl small muted">Asal</div><div class="city">' + esc(r ? r.origin : '-') + '</div></div><div class="arrow">→</div><div><div class="lbl small muted">Tujuan</div><div class="city">' + esc(r ? r.destination : '-') + '</div></div></div>' +
      '<div class="ticket-grid">' +
      '<div><div class="lbl">Tanggal berangkat</div><div class="val">' + (s ? esc(fmtDate(s.date)) : '-') + '</div></div>' +
      '<div><div class="lbl">Jam berangkat</div><div class="val">' + (s ? esc(s.time) : '-') + (arr ? ' <span class="muted small">(tiba ±' + esc(arr.time) + ')</span>' : '') + '</div></div>' +
      '<div><div class="lbl">Kendaraan</div><div class="val">' + esc(v ? v.name : '-') + '<br><span class="muted small">' + esc(v ? v.plate : '') + '</span></div></div>' +
      '<div><div class="lbl">Driver</div><div class="val">' + esc(d ? d.name : '-') + '<br><span class="muted small">' + esc(d ? d.phone : '') + '</span></div></div>' +
      '<div><div class="lbl">Status pembayaran</div><div class="val">' + badge(t.paymentStatus) + '</div></div>' +
      '<div><div class="lbl">Total dibayar</div><div class="val">' + fmtRupiah(t.totalPrice) + '</div></div></div>' +
      '<div class="table-wrap pax-table"><table><thead><tr><th>Nama penumpang</th><th>Telepon</th><th>No. kursi</th></tr></thead><tbody>' +
      t.passengers.map(p => '<tr><td>' + esc(p.name) + '</td><td>' + esc(p.phone) + '</td><td><b>' + esc(p.seat) + '</b></td></tr>').join('') + '</tbody></table></div></div>' +
      '<div class="ticket-qr">' + qrSVG((t.ticketId || t.code) + '|' + t.scheduleId) + '<div class="small muted mt-1">Tunjukkan kode ini kepada driver.<br>(QR ilustrasi)</div></div></div>' +
      '<div class="ticket-foot">Harap tiba 15 menit sebelum keberangkatan dan bawa identitas diri. Tiket dipesan pada ' + esc(fmtDateTime(t.bookingDate)) + '.</div></div>' +
      '<div class="center mt-3 no-print"><button class="btn btn-primary" id="print-btn">Cetak / Simpan PDF</button> <a class="btn btn-ghost" href="my-bookings.html">Booking Saya</a></div>';

    $('print-btn').addEventListener('click', () => window.print());
  } catch (err) {
    console.error('Error fetch ticket:', err);
    root.innerHTML = '<div class="empty card">Gagal memuat E-Ticket dari server XAMPP.</div>';
  }
};

/* ---------- Halaman: Booking Saya ---------- */
Pages['my-bookings'] = function () {
  const user = requirePassenger(); if (!user) return;
  const root = $('bookings-list');

  function render() {
    const f = $('fstatus').value;
    const rows = DB.all('bookings')
      .filter(b => b.userId === user.id && (!f || b.status === f))
      .sort((a, b) => b.bookingDate.localeCompare(a.bookingDate));

    root.innerHTML = rows.map(b => {
      const r = DB.find('routes', b.routeId);
      const s = DB.find('schedules', b.scheduleId);
      const acts = ['<button class="btn btn-ghost btn-sm" data-act="detail" data-id="' + b.id + '">Detail</button>'];
      if (b.status === 'Dikonfirmasi') acts.push('<a class="btn btn-primary btn-sm" href="ticket.html?id=' + b.id + '">E-Ticket</a>');
      if (b.status === 'Menunggu Pembayaran' || b.status === 'Menunggu Verifikasi') {
        acts.push('<a class="btn btn-primary btn-sm" href="payment.html?id=' + b.id + '">' + (b.status === 'Menunggu Verifikasi' ? 'Cek Pembayaran' : 'Bayar') + '</a>');
      }
      if (b.status !== 'Dibatalkan' && b.status !== 'Dikonfirmasi') {
        acts.push('<button class="btn btn-outline btn-sm" data-act="cancel" data-id="' + b.id + '">Batalkan</button>');
      }
      return '<article class="booking-card"><div class="bc-top"><div><span class="bc-code">' + esc(b.code) + '</span> <span class="muted small">· dipesan ' + esc(fmtDateTime(b.bookingDate)) + '</span></div><div>' + badge(b.status) + ' ' + badge(b.paymentStatus) + '</div></div>' +
        '<div><strong>' + esc(routeLabel(r)) + '</strong></div>' +
        '<div class="muted">' + (s ? esc(fmtDate(s.date)) + ' · ' + esc(s.time) : '-') + ' · kursi ' + b.passengers.map(p => esc(p.seat)).join(', ') + ' · ' + fmtRupiah(b.totalPrice) + '</div>' +
        '<div class="bc-actions">' + acts.join('') + '</div></article>';
    }).join('') || '<div class="empty card">Belum ada booking. <a href="booking.html">Cari jadwal</a> untuk mulai memesan.</div>';
  }

  $('fstatus').addEventListener('change', render);
  root.addEventListener('click', async e => {
    const btn = e.target.closest('button[data-act]'); if (!btn) return;
    const b = DB.find('bookings', btn.dataset.id); if (!b) return;
    if (btn.dataset.act === 'detail') {
      openModal('Detail booking', bookingDetailHTML(b), { wide: true });
      return;
    }
    if (btn.dataset.act === 'cancel') {
      if (await confirmDialog('Batalkan booking ' + b.code + '? Kursi akan dilepas.', 'Ya, batalkan', true)) {
        try {
          const response = await fetch('api/bookings.php', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'cancel', bookingId: b.id, userId: user.id })
          });
          const res = await response.json();
          if (!res.ok) {
            toast(res.error || 'Gagal membatalkan booking.', 'danger');
            return;
          }
          await syncFromServer();
          toast('Booking dibatalkan.', 'success');
          render();
        } catch (err) {
          toast('Gagal terhubung ke server XAMPP.', 'danger');
        }
      }
    }
  });

  render();
};