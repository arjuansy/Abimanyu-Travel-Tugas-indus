'use strict';
/* ==========================================================
   booking.js — logika booking + halaman:
   booking.html (jadwal), vehicles.html, passenger.html, summary.html
   ========================================================== */

const ACTIVE_BOOKING = ['Menunggu Pembayaran', 'Menunggu Verifikasi', 'Dikonfirmasi'];
const Flow = {
  get() { return Store.get(KEYS.flow, {}); },
  set(p) { Store.set(KEYS.flow, Object.assign(Flow.get(), p)); },
  replace(o) { Store.set(KEYS.flow, o); }
};

/* ---------- Logika inti ---------- */
function activeBookings(sid) { return DB.all('bookings').filter(b => b.scheduleId === sid && ACTIVE_BOOKING.includes(b.status)); }
function takenSeats(sid, exceptBookingId) {
  const out = [];
  activeBookings(sid).forEach(b => { if (b.id !== exceptBookingId) (b.passengers || []).forEach(p => out.push(String(p.seat))); });
  return out;
}
function seatsLeft(s) {
  if (!s.vehicleId) return null; const v = DB.find('vehicles', s.vehicleId); if (!v) return null;
  return Math.max(0, v.capacity - takenSeats(s.id).length);
}
function vehicleBusy(vid, s) {
  return DB.all('schedules').some(o => o.id !== s.id && o.date === s.date && o.time === s.time && o.vehicleId === vid);
}
function vehicleAvailability(v, s, pax) {
  if (v.status !== 'Aktif') return { selectable: false, reason: 'Kendaraan sedang ' + v.status.toLowerCase() + '.' };
  if (s.vehicleId === v.id) {
    const left = seatsLeft(s);
    if (left < pax) return { selectable: false, reason: 'Sisa kursi ' + left + ', kurang untuk ' + pax + ' penumpang.' };
    return { selectable: true, reason: 'Sudah dipakai di jadwal ini · sisa ' + left + ' kursi.' };
  }
  if (s.vehicleId) return { selectable: false, reason: 'Jadwal ini sudah memakai kendaraan lain.' };
  if (vehicleBusy(v.id, s)) return { selectable: false, reason: 'Dipakai jadwal lain pada jam yang sama.' };
  if (v.capacity < pax) return { selectable: false, reason: 'Kapasitas ' + v.capacity + ' kursi, kurang untuk ' + pax + ' penumpang.' };
  return { selectable: true, reason: '' };
}

// Samakan kunci kendaraan/driver pada jadwal dan kuota driver dengan kondisi booking
function syncSchedule(sid) {
  const s = DB.find('schedules', sid); if (!s) return;
  const act = activeBookings(sid);
  if (!act.length && s.lockSource === 'booking') {
    if (s.driverId) unregisterTripEverywhere(s.driverId, sid);
    DB.update('schedules', sid, { vehicleId: null, driverId: null, lockSource: null, availableSeats: null });
    return;
  }
  if (s.driverId) {
    const confirmed = act.some(b => b.status === 'Dikonfirmasi');
    if (confirmed) registerTrip(s.driverId, sid, weekKeyOfSchedule(s), true);
    else unregisterTripEverywhere(s.driverId, sid);
  }
  const v = s.vehicleId ? DB.find('vehicles', s.vehicleId) : null;
  DB.update('schedules', sid, { availableSeats: v ? Math.max(0, v.capacity - takenSeats(sid).length) : null });
}

function createBooking(o) {
  const s = DB.find('schedules', o.scheduleId); if (!s) return { ok: false, error: 'Jadwal tidak ditemukan.' };
  const r = DB.find('routes', s.routeId); if (!r) return { ok: false, error: 'Rute tidak ditemukan.' };
  const v = DB.find('vehicles', o.vehicleId); const d = DB.find('drivers', o.driverId);
  if (!v || !d) return { ok: false, error: 'Kendaraan atau driver tidak valid.' };
  const people = o.passengers || [];
  if (!people.length) return { ok: false, error: 'Data penumpang belum diisi.' };
  if (parseDate(s.date, s.time) <= nowSim()) return { ok: false, error: 'Jadwal ini sudah lewat.' };
  const va = vehicleAvailability(v, s, people.length);
  if (!va.selectable) return { ok: false, error: 'Kendaraan tidak dapat dipakai: ' + va.reason };
  const da = driverAvailability(d, s);
  if (!da.selectable) return { ok: false, error: 'Driver ' + d.name + ' tidak dapat dipilih: ' + da.reason };
  const taken = takenSeats(s.id); const seen = new Set();
  for (const p of people) {
    const seat = String(p.seat); const n = Number(seat);
    if (!(n >= 1 && n <= v.capacity)) return { ok: false, error: 'Nomor kursi ' + seat + ' tidak valid.' };
    if (taken.includes(seat) || seen.has(seat)) return { ok: false, error: 'Kursi ' + seat + ' sudah terisi. Silakan pilih kursi lain.' };
    seen.add(seat);
  }
  if (!s.vehicleId) DB.update('schedules', s.id, { vehicleId: v.id, driverId: d.id, lockSource: 'booking' });
  const booking = DB.insert('bookings', {
    id: DB.nextId('BK', 'bookings'), code: genCode(), userId: o.userId, scheduleId: s.id, routeId: r.id,
    driverId: d.id, vehicleId: v.id,
    passengers: people.map(p => ({ name: p.name, phone: p.phone, email: p.email || '', seat: String(p.seat) })),
    bookingDate: new Date().toISOString(), status: 'Menunggu Pembayaran', paymentStatus: 'Belum Dibayar',
    totalPrice: r.price * people.length
  });
  syncSchedule(s.id);
  return { ok: true, booking };
}

function cancelBooking(id) {
  const b = DB.find('bookings', id); if (!b) return { ok: false, error: 'Booking tidak ditemukan.' };
  const ps = b.paymentStatus === 'Lunas' ? 'Dikembalikan' : (b.paymentStatus === 'Menunggu Verifikasi' ? 'Belum Dibayar' : b.paymentStatus);
  DB.update('bookings', id, { status: 'Dibatalkan', paymentStatus: ps });
  DB.all('payments').filter(p => p.bookingId === id).forEach(p => {
    if (p.status === 'Pending') DB.update('payments', p.id, { status: 'Dibatalkan', note: 'Booking dibatalkan.' });
    else if (p.status === 'Berhasil') DB.update('payments', p.id, { status: 'Dikembalikan', note: 'Booking dibatalkan (simulasi refund).' });
  });
  syncSchedule(b.scheduleId);
  return { ok: true };
}
function deleteBooking(id) {
  const b = DB.find('bookings', id); if (!b) return;
  DB.remove('bookings', id);
  DB.save('payments', DB.all('payments').filter(p => p.bookingId !== id));
  syncSchedule(b.scheduleId);
}
// Ubah status booking oleh admin
function setBookingStatus(id, status) {
  const b = DB.find('bookings', id); if (!b) return { ok: false, error: 'Booking tidak ditemukan.' };
  if (status === b.status) return { ok: true };
  if (status === 'Dibatalkan') return cancelBooking(id);
  const s = DB.find('schedules', b.scheduleId);
  if (!s) return { ok: false, error: 'Jadwal booking ini sudah dihapus.' };
  if (b.status === 'Dibatalkan') {
    if (s.vehicleId && (s.vehicleId !== b.vehicleId || s.driverId !== b.driverId)) return { ok: false, error: 'Jadwal sudah memakai kendaraan/driver lain.' };
    const taken = takenSeats(s.id);
    if (b.passengers.some(p => taken.includes(String(p.seat)))) return { ok: false, error: 'Kursi booking ini sudah dipakai booking lain.' };
    if (!s.vehicleId) DB.update('schedules', s.id, { vehicleId: b.vehicleId, driverId: b.driverId, lockSource: 'booking' });
  }
  if (status === 'Dikonfirmasi') return confirmBooking(id);
  DB.update('bookings', id, { status, paymentStatus: status === 'Menunggu Verifikasi' ? 'Menunggu Verifikasi' : 'Belum Dibayar' });
  syncSchedule(s.id);
  return { ok: true };
}

/* ---------- Komponen tampilan bersama ---------- */
const STEP_LABELS = ['Jadwal', 'Kendaraan', 'Driver', 'Penumpang & Kursi', 'Ringkasan', 'Pembayaran', 'E-Ticket'];
function renderSteps(cur) {
  const el = $('steps'); if (!el) return;
  el.className = 'steps';
  el.innerHTML = STEP_LABELS.map((l, i) => '<li data-n="' + (i + 1) + '" class="' + (i < cur ? 'done' : (i === cur ? 'current' : '')) + '">' + l + '</li>').join('');
}

function scheduleBannerHTML(s, r, pax, v, d) {
  const arr = addMinutes(s.time, r.duration);
  let html = '<div><strong>' + esc(routeLabel(r)) + '</strong></div>' +
    '<div class="b-item">Tanggal <b>' + esc(fmtDate(s.date)) + '</b></div>' +
    '<div class="b-item">Berangkat <b>' + esc(s.time) + '</b> · tiba <b>' + esc(arr.time) + (arr.days ? ' (+' + arr.days + ')' : '') + '</b></div>' +
    '<div class="b-item">Harga <b>' + fmtRupiah(r.price) + '</b>/kursi</div>' +
    '<div class="b-item">Penumpang <b>' + pax + '</b></div>';
  if (v) html += '<div class="b-item">Kendaraan <b>' + esc(v.name) + '</b></div>';
  if (d) html += '<div class="b-item">Driver <b>' + esc(d.name) + '</b></div>';
  return html;
}

function seatMapHTML(v, taken, selected, readonly) {
  const wide = v.capacity >= 10; taken = taken || []; selected = selected || [];
  const btn = n => {
    n = String(n); const isTaken = taken.includes(n); const isSel = selected.includes(n);
    return '<button type="button" class="seat' + (isTaken ? ' taken' : '') + (isSel ? ' selected' : '') + '" data-seat="' + n + '"' +
      (isTaken || readonly ? ' disabled' : '') + ' aria-label="Kursi ' + n + (isTaken ? ' terisi' : (isSel ? ' dipilih' : ' tersedia')) + '" aria-pressed="' + isSel + '">' + n + '</button>';
  };
  let html = '<div class="seat-map' + (readonly ? ' readonly' : '') + '"><div class="seat-row">' + btn(1) + '<span class="seat-gap"></span><span class="seat driver">Driver</span></div>';
  for (let n = 2; n <= v.capacity; n += 3) {
    html += '<div class="seat-row">';
    for (let j = 0; j < 3 && n + j <= v.capacity; j++) {
      if (wide && j === 1) html += '<span class="seat-aisle"></span>';
      html += btn(n + j);
    }
    html += '</div>';
  }
  return html + '</div><div class="legend"><span><i></i>Tersedia</span><span><i class="sel"></i>Dipilih</span><span><i class="tk"></i>Terisi</span></div>';
}

// Muat alur booking dan pastikan langkah sebelumnya sudah dilengkapi
function loadFlow(need) {
  const f = Flow.get();
  const redirect = (url, msg) => { toast(msg, 'warn'); setTimeout(() => go(url), 700); return null; };
  const s = f.scheduleId ? DB.find('schedules', f.scheduleId) : null;
  if (!s) return redirect('booking.html', 'Pilih jadwal terlebih dahulu.');
  const r = DB.find('routes', s.routeId);
  if (!r) return redirect('booking.html', 'Rute jadwal ini sudah tidak tersedia.');
  const pax = Math.max(1, Number(f.pax) || 1);
  let v = null, d = null;
  if (need === 'vehicle' || need === 'driver') {
    v = f.vehicleId ? DB.find('vehicles', f.vehicleId) : null;
    if (!v) return redirect('vehicles.html', 'Pilih kendaraan terlebih dahulu.');
  }
  if (need === 'driver') {
    d = f.driverId ? DB.find('drivers', f.driverId) : null;
    if (!d) return redirect('drivers.html', 'Pilih driver terlebih dahulu.');
  }
  return { f, s, r, v, d, pax };
}

/* ---------- Halaman: Cari & pilih jadwal ---------- */
function searchSchedules(q) {
  const routes = DB.all('routes'); const now = nowSim();
  return DB.all('schedules').map(s => ({ s, r: routes.find(r => r.id === s.routeId) })).filter(x => x.r)
    .filter(x => !q.origin || x.r.origin === q.origin)
    .filter(x => !q.destination || x.r.destination === q.destination)
    .filter(x => !q.date || x.s.date === q.date)
    .filter(x => parseDate(x.s.date, x.s.time) > now)
    .sort((a, b) => (a.s.date + a.s.time).localeCompare(b.s.date + b.s.time));
}
function fillCitySelects(withAll) {
  const cities = getCities(); const f = Flow.get();
  const opts = (withAll ? '<option value="">Semua kota</option>' : '<option value="">Pilih kota</option>') + cities.map(c => '<option>' + esc(c) + '</option>').join('');
  $('origin').innerHTML = opts; $('destination').innerHTML = opts;
  if (f.origin && cities.includes(f.origin)) $('origin').value = f.origin;
  if (f.destination && cities.includes(f.destination)) $('destination').value = f.destination;
  const today = toISODate(nowSim()); $('date').min = today;
  $('date').value = (f.date && f.date >= today) ? f.date : today;
  $('pax').value = Math.min(8, Math.max(1, Number(f.pax) || 1));
}
function readSearchForm(requireAll) {
  const q = { origin: $('origin').value, destination: $('destination').value, date: $('date').value, pax: Math.max(1, parseInt($('pax').value, 10) || 1) };
  let err = '';
  if (requireAll && (!q.origin || !q.destination)) err = 'Pilih kota asal dan kota tujuan.';
  else if (q.origin && q.origin === q.destination) err = 'Kota asal dan tujuan tidak boleh sama.';
  else if (q.date && q.date < toISODate(nowSim())) err = 'Tanggal keberangkatan tidak boleh sebelum hari ini.';
  else if (q.pax < 1 || q.pax > 8) err = 'Jumlah penumpang antara 1 sampai 8.';
  return { q, err };
}

Pages.booking = function () {
  fillCitySelects(true);
  const f = Flow.get();
  let sortBy = 'time', onlyAvail = false;

  function scheduleCard(x, pax) {
    const { s, r } = x; const arr = addMinutes(s.time, r.duration);
    let note = '<span class="muted">Kendaraan dan driver dipilih di langkah berikutnya.</span>', ok = true;
    if (s.vehicleId) {
      const v = DB.find('vehicles', s.vehicleId); const left = seatsLeft(s);
      ok = left >= pax;
      note = 'Kendaraan: <b>' + esc(v ? v.name : '-') + '</b> · sisa <b>' + left + '</b> kursi ' + (ok ? badge('Available') : badge('Full'));
    }
    return { ok, html: '<article class="schedule-card"><div><div class="sc-route"><strong>' + esc(r.origin) + '</strong> → <strong>' + esc(r.destination) + '</strong></div>' +
      '<div class="sc-meta">' + esc(fmtDate(s.date)) + ' · ' + esc(s.time) + ' – ' + esc(arr.time) + (arr.days ? ' (+' + arr.days + ')' : '') + ' · ' + r.distance + ' km · ' + esc(fmtDuration(r.duration)) + '</div>' +
      '<div class="sc-note">' + note + '</div></div>' +
      '<div class="sc-side"><div class="price">' + fmtRupiah(r.price) + '<small> /kursi</small></div>' +
      '<button class="btn btn-primary mt-1" data-id="' + s.id + '"' + (ok ? '' : ' disabled') + '>' + (ok ? 'Pilih Jadwal' : 'Kursi Tidak Cukup') + '</button></div></article>' };
  }

  function render() {
    const { q } = readSearchForm(false);
    let rows = searchSchedules(q).map(x => Object.assign(x, scheduleCard(x, q.pax)));
    if (onlyAvail) rows = rows.filter(x => x.ok);
    if (sortBy === 'price') rows.sort((a, b) => a.r.price - b.r.price || (a.s.date + a.s.time).localeCompare(b.s.date + b.s.time));
    const total = rows.length; rows = rows.slice(0, 40);
    $('result-count').textContent = total ? total + ' jadwal ditemukan' + (total > 40 ? ' (menampilkan 40 pertama, persempit pencarian)' : '') : '';
    $('results').innerHTML = rows.map(x => x.html).join('') ||
      '<div class="empty card">Tidak ada jadwal yang cocok. Coba ubah tanggal, kota, atau jumlah penumpang.</div>';
  }

  $('search-form').addEventListener('submit', e => {
    e.preventDefault();
    const { q, err } = readSearchForm(false);
    if (err) { $('form-error').textContent = err; $('form-error').classList.remove('hidden'); return; }
    $('form-error').classList.add('hidden');
    Flow.set({ origin: q.origin, destination: q.destination, date: q.date, pax: q.pax });
    render();
  });
  $('swap').addEventListener('click', () => { const o = $('origin').value; $('origin').value = $('destination').value; $('destination').value = o; render(); });
  $('sort').addEventListener('change', e => { sortBy = e.target.value; render(); });
  $('only-available').addEventListener('change', e => { onlyAvail = e.target.checked; render(); });
  ['origin', 'destination', 'date', 'pax'].forEach(id => $(id).addEventListener('change', () => {
    const { q, err } = readSearchForm(false);
    if (!err) { $('form-error').classList.add('hidden'); Flow.set({ origin: q.origin, destination: q.destination, date: q.date, pax: q.pax }); render(); }
    else { $('form-error').textContent = err; $('form-error').classList.remove('hidden'); }
  }));

  $('results').addEventListener('click', e => {
    const btn = e.target.closest('button[data-id]'); if (!btn || btn.disabled) return;
    const { q } = readSearchForm(false);
    Flow.set({ origin: q.origin, destination: q.destination, date: q.date, pax: q.pax });
    if (!currentUser()) { toast('Silakan login dulu untuk memesan.', 'warn'); setTimeout(() => go('login.html?next=booking.html'), 700); return; }
    Flow.set({ scheduleId: btn.dataset.id, vehicleId: null, driverId: null, passengers: null, seats: null, bookingId: null });
    go('vehicles.html');
  });
  render();
};

/* ---------- Halaman: Pilih kendaraan ---------- */
Pages.vehicles = function () {
  const user = requirePassenger(); if (!user) return;
  renderSteps(1);
  const ctx = loadFlow('schedule'); if (!ctx) return;
  const { s, r, pax } = ctx;
  $('schedule-banner').innerHTML = scheduleBannerHTML(s, r, pax);

  const all = DB.all('vehicles').filter(v => !s.vehicleId || v.id === s.vehicleId);
  const types = Array.from(new Set(all.map(v => v.type))).sort();
  $('ftype').innerHTML = '<option value="">Semua tipe</option>' + types.map(t => '<option>' + esc(t) + '</option>').join('');
  const facs = Array.from(new Set(all.reduce((a, v) => a.concat(v.facilities || []), []))).sort();
  $('ffac').innerHTML = facs.map(f => '<label class="check"><input type="checkbox" value="' + esc(f) + '"> ' + esc(f) + '</label>').join('');
  if (s.vehicleId) $('lock-note').classList.remove('hidden');

  function render() {
    const t = $('ftype').value; const need = Array.from($('ffac').querySelectorAll('input:checked')).map(i => i.value);
    const rows = all.filter(v => (!t || v.type === t) && need.every(f => (v.facilities || []).includes(f)))
      .map(v => ({ v, a: vehicleAvailability(v, s, pax) }))
      .sort((x, y) => (y.a.selectable - x.a.selectable) || x.v.name.localeCompare(y.v.name));
    $('vehicle-list').innerHTML = rows.map(({ v, a }) =>
      '<article class="vehicle-card' + (a.selectable ? '' : ' disabled') + '">' +
      '<div class="vc-head"><div><div class="vc-name">' + esc(v.name) + '</div><div class="vc-meta">' + esc(v.type) + ' · ' + esc(v.plate) + '</div></div>' + badge(a.selectable ? 'Available' : 'Unavailable') + '</div>' +
      '<div class="vc-meta">Kapasitas <b>' + v.capacity + '</b> kursi</div>' +
      '<div>' + (v.facilities || []).map(f => '<span class="chip">' + esc(f) + '</span>').join('') + '</div>' +
      (a.reason ? '<div class="' + (a.selectable ? 'hint' : 'reason') + '">' + esc(a.reason) + '</div>' : '') +
      '<div class="card-foot"><button class="btn ' + (a.selectable ? 'btn-primary' : 'btn-ghost') + ' btn-block" data-id="' + v.id + '"' + (a.selectable ? '' : ' disabled') + '>' + (a.selectable ? 'Pilih Kendaraan' : 'Tidak Tersedia') + '</button></div></article>'
    ).join('') || '<div class="empty card">Tidak ada kendaraan yang cocok dengan filter.</div>';
  }
  $('ftype').addEventListener('change', render);
  $('ffac').addEventListener('change', render);
  $('vehicle-list').addEventListener('click', e => {
    const btn = e.target.closest('button[data-id]'); if (!btn || btn.disabled) return;
    const v = DB.find('vehicles', btn.dataset.id); const fresh = DB.find('schedules', s.id);
    const a = vehicleAvailability(v, fresh, pax);
    if (!a.selectable) { toast('Kendaraan tidak dapat dipilih: ' + a.reason, 'danger'); return; }
    Flow.set({ vehicleId: v.id, driverId: null, passengers: null, seats: null, bookingId: null });
    go('drivers.html');
  });
  render();
};

/* ---------- Halaman: Data penumpang & kursi ---------- */
Pages.passenger = function () {
  const user = requirePassenger(); if (!user) return;
  renderSteps(3);
  const ctx = loadFlow('driver'); if (!ctx) return;
  const { s, r, v, d, f } = ctx;
  $('schedule-banner').innerHTML = scheduleBannerHTML(s, r, ctx.pax, v, d);

  const taken = takenSeats(s.id);
  const free = v.capacity - taken.length;
  if (free <= 0) { $('passenger-form').innerHTML = '<div class="empty">Semua kursi pada perjalanan ini sudah terisi. <a href="booking.html">Pilih jadwal lain</a>.</div>'; return; }
  let pax = Math.min(ctx.pax, free, 8);
  let selected = (f.seats || []).map(String).filter(x => !taken.includes(x)).slice(0, pax);
  let people = (f.passengers || []).map(p => ({ name: p.name, phone: p.phone, email: p.email }));
  if (!people.length) people = [{ name: user.name, phone: user.phone, email: user.email }];

  const paxInput = $('pax-count'); paxInput.max = Math.min(free, 8); paxInput.value = pax;
  $('free-note').textContent = 'Sisa ' + free + ' kursi pada perjalanan ini.';

  function collect() {
    for (let i = 0; i < pax; i++) {
      const n = $('name' + i); if (!n) continue;
      people[i] = { name: n.value, phone: $('phone' + i).value, email: $('email' + i).value };
    }
  }
  function renderPeople() {
    $('passenger-fields').innerHTML = Array.from({ length: pax }, (_, i) => {
      const p = people[i] || {};
      return '<fieldset class="person"><legend>Penumpang ' + (i + 1) + '<span class="seat-tag" id="tag' + i + '"></span></legend>' +
        '<div class="form-row"><div class="form-group"><label for="name' + i + '">Nama lengkap</label><input type="text" id="name' + i + '" value="' + esc(p.name || '') + '" autocomplete="off"></div>' +
        '<div class="form-group"><label for="phone' + i + '">Nomor telepon</label><input type="tel" id="phone' + i + '" value="' + esc(p.phone || '') + '" placeholder="08xxxxxxxxxx"></div></div>' +
        '<div class="form-group"><label for="email' + i + '">Email' + (i === 0 ? '' : ' (opsional)') + '</label><input type="email" id="email' + i + '" value="' + esc(p.email || '') + '"></div></fieldset>';
    }).join('');
    updateTags();
  }
  function updateTags() {
    for (let i = 0; i < pax; i++) { const t = $('tag' + i); if (t) t.textContent = selected[i] ? 'Kursi ' + selected[i] : 'Kursi belum dipilih'; }
    $('seat-summary').textContent = selected.length + ' dari ' + pax + ' kursi dipilih' + (selected.length ? ': ' + selected.join(', ') : '');
  }
  function renderSeats() { $('seat-map').innerHTML = seatMapHTML(v, taken, selected, false); }

  paxInput.addEventListener('change', () => {
    collect();
    let n = parseInt(paxInput.value, 10); if (!(n >= 1)) n = 1; n = Math.min(n, free, 8);
    paxInput.value = n; pax = n; selected = selected.slice(0, pax);
    Flow.set({ pax });
    renderPeople(); renderSeats();
  });
  $('seat-map').addEventListener('click', e => {
    const b = e.target.closest('button.seat[data-seat]'); if (!b || b.disabled) return;
    const n = b.dataset.seat; const i = selected.indexOf(n);
    if (i >= 0) selected.splice(i, 1);
    else if (selected.length >= pax) { toast('Jumlah kursi harus sama dengan jumlah penumpang (' + pax + '). Lepas satu kursi atau tambah penumpang.', 'warn'); return; }
    else selected.push(n);
    renderSeats(); updateTags();
  });

  $('passenger-form').addEventListener('submit', e => {
    e.preventDefault(); collect();
    const errs = []; document.querySelectorAll('#passenger-form .invalid').forEach(x => x.classList.remove('invalid'));
    const mark = (id, msg) => { $(id).classList.add('invalid'); errs.push(msg); };
    for (let i = 0; i < pax; i++) {
      const p = people[i]; const label = 'Penumpang ' + (i + 1) + ': ';
      if (!p.name || p.name.trim().length < 3) mark('name' + i, label + 'nama minimal 3 karakter.');
      if (!/^(\+62|62|0)8\d{7,12}$/.test(String(p.phone || '').replace(/[\s-]/g, ''))) mark('phone' + i, label + 'nomor telepon tidak valid (contoh 081234567890).');
      const em = String(p.email || '').trim();
      if (i === 0 && !em) mark('email' + i, label + 'email wajib diisi.');
      else if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) mark('email' + i, label + 'format email tidak valid.');
    }
    if (selected.length !== pax) errs.push('Pilih tepat ' + pax + ' kursi (saat ini ' + selected.length + ').');
    const box = $('form-error');
    if (errs.length) { box.innerHTML = errs.map(esc).join('<br>'); box.classList.remove('hidden'); box.scrollIntoView({ block: 'center' }); return; }
    box.classList.add('hidden');
    const fresh = takenSeats(s.id);
    if (selected.some(x => fresh.includes(x))) { toast('Ada kursi yang baru saja terisi. Silakan pilih ulang.', 'danger'); return; }
    Flow.set({
      pax, seats: selected.slice(), bookingId: f.bookingId || null,
      passengers: people.slice(0, pax).map((p, i) => ({ name: p.name.trim(), phone: p.phone.replace(/[\s-]/g, ''), email: (p.email || '').trim(), seat: selected[i] }))
    });
    go('summary.html');
  });
  renderPeople(); renderSeats();
};

/* ---------- Halaman: Ringkasan booking ---------- */
Pages.summary = function () {
  const user = requirePassenger(); if (!user) return;
  renderSteps(4);
  const ctx = loadFlow('driver'); if (!ctx) return;
  const { f, s, r, v, d } = ctx;
  const people = f.passengers || [];
  if (!people.length || people.length !== (f.seats || []).length) { toast('Lengkapi data penumpang dan kursi terlebih dahulu.', 'warn'); setTimeout(() => go('passenger.html'), 700); return; }
  const arr = addMinutes(s.time, r.duration); const total = r.price * people.length;
  $('summary-body').innerHTML =
    '<div class="two-col"><div class="card"><h3 class="card-title">Detail perjalanan</h3><dl class="summary-list">' +
    '<dt>Rute</dt><dd>' + esc(routeLabel(r)) + '</dd>' +
    '<dt>Tanggal</dt><dd>' + esc(fmtDate(s.date)) + '</dd>' +
    '<dt>Jadwal</dt><dd>' + esc(s.time) + ' – ' + esc(arr.time) + (arr.days ? ' (+' + arr.days + ')' : '') + ' (' + esc(fmtDuration(r.duration)) + ')</dd>' +
    '<dt>Kendaraan</dt><dd>' + esc(v.name) + ' · ' + esc(v.type) + '<br><span class="muted small">' + esc(v.plate) + '</span></dd>' +
    '<dt>Driver</dt><dd>' + esc(d.name) + '</dd>' +
    '<dt>Penumpang</dt><dd>' + people.map(p => esc(p.name) + ' (kursi ' + esc(p.seat) + ')').join('<br>') + '</dd></dl>' +
    '<div class="mt-2"><a class="btn btn-ghost btn-sm" href="passenger.html">Ubah penumpang / kursi</a></div></div>' +
    '<div class="card"><h3 class="card-title">Rincian harga</h3>' +
    '<dl class="summary-list"><dt>Harga per kursi</dt><dd>' + fmtRupiah(r.price) + '</dd><dt>Jumlah kursi</dt><dd>' + people.length + '</dd></dl>' +
    '<div class="total-row"><span>Total pembayaran</span><span class="price">' + fmtRupiah(total) + '</span></div>' +
    '<div id="form-error" class="form-error hidden mt-2"></div>' +
    '<button class="btn btn-primary btn-block mt-2" id="confirm-btn">Lanjut ke Pembayaran</button></div></div>';

 $('confirm-btn').addEventListener('click', async () => {
  const btn = $('confirm-btn');
  btn.disabled = true;
  btn.textContent = 'Menyimpan pesanan...';

  try {
    // Hapus draf booking lama jika user kembali mengubah penumpang/kursi
    const old = f.bookingId ? DB.find('bookings', f.bookingId) : null;
    if (old && old.status === 'Menunggu Pembayaran') {
      await fetch('api/bookings.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', bookingId: old.id })
      });
    }

    // Buat booking baru di database MySQL XAMPP
    const response = await fetch('api/bookings.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create',
        userId: user.id,
        scheduleId: s.id,
        vehicleId: v.id,
        driverId: d.id,
        passengers: people
      })
    });
    const res = await response.json();

    if (!res.ok) {
      const b = $('form-error');
      b.textContent = res.error;
      b.classList.remove('hidden');
      toast(res.error, 'danger');
      btn.disabled = false;
      btn.textContent = 'Lanjut ke Pembayaran';
      return;
    }

    Flow.set({ bookingId: res.booking.id });
    go('payment.html');
  } catch (err) {
    console.error(err);
    toast('Gagal terhubung ke server XAMPP.', 'danger');
    btn.disabled = false;
    btn.textContent = 'Lanjut ke Pembayaran';
  }
});
};

/* ---------- Halaman: Beranda (form pencarian + rute populer) ---------- */
Pages.index = function () {
  fillCitySelects(false);
  $('swap').addEventListener('click', () => { const o = $('origin').value; $('origin').value = $('destination').value; $('destination').value = o; });
  $('search-form').addEventListener('submit', e => {
    e.preventDefault();
    const { q, err } = readSearchForm(true);
    if (err) { $('form-error').textContent = err; $('form-error').classList.remove('hidden'); return; }
    Flow.set({ origin: q.origin, destination: q.destination, date: q.date, pax: q.pax });
    go('booking.html');
  });
  const pop = DB.all('routes').filter(r => ['R1', 'R2', 'R3', 'R5', 'R6', 'R7'].includes(r.id));
  $('popular-routes').innerHTML = pop.map(r =>
    '<button type="button" class="route-card" data-id="' + r.id + '"><div class="rc-route">' + esc(r.origin) + ' → ' + esc(r.destination) + '</div>' +
    '<div class="rc-meta">' + r.distance + ' km · ' + esc(fmtDuration(r.duration)) + '</div><div class="rc-price">Mulai ' + fmtRupiah(r.price) + '</div></button>').join('');
  $('popular-routes').addEventListener('click', e => {
    const b = e.target.closest('button[data-id]'); if (!b) return; const r = DB.find('routes', b.dataset.id);
    Flow.set({ origin: r.origin, destination: r.destination, date: toISODate(nowSim()), pax: Math.max(1, parseInt($('pax').value, 10) || 1) });
    go('booking.html');
  });
};
