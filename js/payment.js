'use strict';
/* ==========================================================
   payment.js — pembayaran terhubung ke PHP & MySQL (payment.html)
   - QRIS & E-Wallet : langsung terverifikasi + terbit E-Ticket
   - Transfer Bank   : status "Menunggu Verifikasi" sampai admin
                       memverifikasi di Payment Verification
   ========================================================== */

const PAYMENT_METHODS = {
  bank: { label: 'Transfer Bank', providers: ['BCA', 'BNI', 'BRI', 'Mandiri'], auto: false, desc: 'Transfer ke virtual account. Perlu verifikasi admin.' },
  qris: { label: 'QRIS', providers: ['QRIS'], auto: true, desc: 'Scan kode QRIS dengan aplikasi apa pun. Terverifikasi otomatis.' },
  ewallet: { label: 'E-Wallet', providers: ['GoPay', 'OVO', 'DANA', 'ShopeePay'], auto: true, desc: 'Bayar lewat dompet digital. Terverifikasi otomatis.' }
};

function vaNumber(bookingId, provider) {
  const n = String(bookingId).replace(/\D/g, '').padStart(4, '0');
  const prefix = { BCA: '39012', BNI: '8808', BRI: '88810', Mandiri: '89508' }[provider] || '77001';
  return prefix + '0812' + n;
}

/* ---------- Halaman: Pembayaran ---------- */
Pages.payment = function () {
  const user = requirePassenger(); if (!user) return;
  renderSteps(5);
  const bid = qs('id') || Flow.get().bookingId;
  const b = bid ? DB.find('bookings', bid) : null;
  const root = $('payment-body');
  if (!b || b.userId !== user.id) {
    root.innerHTML = '<div class="empty card">Belum ada booking untuk dibayar. <a href="booking.html">Cari jadwal</a>.</div>';
    return;
  }
  const r = DB.find('routes', b.routeId);
  const s = DB.find('schedules', b.scheduleId);
  const v = DB.find('vehicles', b.vehicleId);
  const d = DB.find('drivers', b.driverId);
  let method = 'qris', provider = 'QRIS';

  function summaryCard() {
    return '<div class="card"><h3 class="card-title">Ringkasan pembayaran</h3><dl class="summary-list">' +
      '<dt>Kode booking</dt><dd>' + esc(b.code) + '</dd><dt>Rute</dt><dd>' + esc(routeLabel(r)) + '</dd>' +
      '<dt>Berangkat</dt><dd>' + (s ? esc(fmtDate(s.date)) + ', ' + esc(s.time) : '-') + '</dd>' +
      '<dt>Kendaraan</dt><dd>' + esc(v ? v.name : '-') + '</dd><dt>Driver</dt><dd>' + esc(d ? d.name : '-') + '</dd>' +
      '<dt>Kursi</dt><dd>' + b.passengers.map(p => esc(p.seat)).join(', ') + ' (' + b.passengers.length + ' penumpang)</dd></dl>' +
      '<div class="total-row"><span>Total</span><span class="price">' + fmtRupiah(b.totalPrice) + '</span></div>' +
      '<div class="mt-2">Status pembayaran: ' + badge(b.paymentStatus) + '</div></div>';
  }

  function resultView(kind, title, text, extra) {
    const icon = { ok: '✓', bad: '!', wait: '…' }[kind];
    root.innerHTML = '<div class="two-col"><div class="card pay-status"><div class="icon ' + kind + '">' + icon + '</div><h2>' + esc(title) + '</h2><p class="muted">' + esc(text) + '</p>' + (extra || '') + '</div>' + summaryCard() + '</div>';
  }

  function render() {
    const cur = DB.find('bookings', b.id);
    if (cur) Object.assign(b, cur);

    if (b.status === 'Dikonfirmasi') {
      resultView('ok', 'Pembayaran berhasil', 'Booking Anda sudah terkonfirmasi dan e-ticket siap digunakan.',
        '<a class="btn btn-primary" href="ticket.html?id=' + b.id + '">Lihat E-Ticket</a>');
      renderSteps(6);
      return;
    }
    if (b.status === 'Dibatalkan') {
      resultView('bad', 'Booking dibatalkan', 'Booking ini sudah dibatalkan, sehingga tidak dapat dibayar.',
        '<a class="btn btn-primary" href="booking.html">Cari Jadwal Baru</a>');
      return;
    }
    if (b.status === 'Menunggu Verifikasi') {
      resultView('wait', 'Menunggu verifikasi admin', 'Pembayaran transfer Anda sudah tercatat dan sedang diperiksa admin. Halaman ini bisa dicek ulang kapan saja.',
        '<div class="no-print"><button class="btn btn-outline" id="recheck">Cek Status</button> <a class="btn btn-ghost" href="my-bookings.html">Booking Saya</a></div>');
      $('recheck').addEventListener('click', async () => {
        try {
          await syncFromServer();
          render();
          toast('Status diperbarui dari database.', 'info');
        } catch (err) {
          toast('Gagal mengecek status ke server.', 'danger');
        }
      });
      return;
    }

    const failedNote = b.paymentStatus === 'Gagal' ? '<div class="form-error">Pembayaran sebelumnya gagal. Silakan coba lagi.</div>' : '';
    root.innerHTML = '<div class="two-col"><div class="card"><h3 class="card-title">Metode pembayaran</h3>' + failedNote +
      Object.keys(PAYMENT_METHODS).map(k => '<label class="pay-option' + (k === method ? ' active' : '') + '"><input type="radio" name="method" value="' + k + '"' + (k === method ? ' checked' : '') + '><span><b>' + PAYMENT_METHODS[k].label + '</b><br><span class="muted small">' + PAYMENT_METHODS[k].desc + '</span></span></label>').join('') +
      '<div id="pay-detail" class="pay-detail"></div>' +
      '<label class="check mt-2"><input type="checkbox" id="sim-fail"> Simulasikan pembayaran gagal (untuk demo)</label>' +
      '<button class="btn btn-primary btn-block mt-2" id="pay-btn">Bayar ' + fmtRupiah(b.totalPrice) + '</button></div>' + summaryCard() + '</div>';

    renderDetail();
    root.querySelectorAll('input[name=method]').forEach(i => i.addEventListener('change', () => {
      method = i.value;
      provider = PAYMENT_METHODS[method].providers[0];
      root.querySelectorAll('.pay-option').forEach(o => o.classList.toggle('active', o.querySelector('input').checked));
      renderDetail();
    }));
    $('pay-btn').addEventListener('click', doPay);
  }

  function renderDetail() {
    const m = PAYMENT_METHODS[method];
    let html = '';
    if (method === 'bank') {
      html = '<div class="form-group"><label for="provider">Pilih bank</label><select id="provider">' + m.providers.map(p => '<option' + (p === provider ? ' selected' : '') + '>' + p + '</option>').join('') + '</select></div>' +
        '<div class="muted small">Nomor virtual account</div><div class="va" id="va">' + vaNumber(b.id, provider) + '</div><div class="hint">Transfer sesuai nominal: <b>' + fmtRupiah(b.totalPrice) + '</b></div>';
    } else if (method === 'qris') {
      html = '<div class="center">' + qrSVG('QRIS-' + b.code + '-' + b.totalPrice) + '<div class="hint">Kode QRIS ilustrasi untuk simulasi.</div></div>';
    } else {
      html = '<div class="form-group"><label for="provider">Pilih e-wallet</label><select id="provider">' + m.providers.map(p => '<option' + (p === provider ? ' selected' : '') + '>' + p + '</option>').join('') + '</select></div>' +
        '<div class="hint">Anda akan diarahkan ke aplikasi ' + esc(provider) + ' (simulasi).</div>';
    }
    $('pay-detail').innerHTML = html;
    const sel = $('provider');
    if (sel) sel.addEventListener('change', () => { provider = sel.value; renderDetail(); });
  }

  async function doPay() {
    const fail = $('sim-fail').checked;
    const m = method;
    const pv = provider;
    root.innerHTML = '<div class="card pay-status"><div class="spinner"></div><h3>Memproses pembayaran…</h3><p class="muted">Menyimpan transaksi ke database XAMPP.</p></div>';

    try {
      const response = await fetch('api/payments.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'submit',
          bookingId: b.id,
          method: m,
          provider: pv,
          simulateFail: fail
        })
      });
      const res = await response.json();

      // Sinkronkan ulang data terbaru dari MySQL agar status booking, kuota driver, dan e-ticket terbarui
      await syncFromServer();

      if (res.status === 'Berhasil') {
        toast('Pembayaran berhasil & e-ticket diterbitkan.', 'success');
        render();
      } else if (res.status === 'Pending') {
        toast('Pembayaran tercatat, menunggu verifikasi admin.', 'info');
        render();
      } else {
        resultView('bad', 'Pembayaran gagal', res.error || 'Pembayaran tidak dapat diproses.', '<button class="btn btn-primary" id="retry">Coba Lagi</button>');
        $('retry').addEventListener('click', render);
      }
    } catch (err) {
      console.error('Error fetch payment:', err);
      resultView('bad', 'Koneksi gagal', 'Gagal terhubung ke server XAMPP.', '<button class="btn btn-primary" id="retry">Coba Lagi</button>');
      $('retry').addEventListener('click', render);
    }
  }

  render();
};