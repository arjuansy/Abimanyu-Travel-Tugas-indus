'use strict';
/* ==========================================================
   data.js — helper LocalStorage, format, data awal (seed)
   Abimanyu's Travel System (frontend-only)
   ========================================================== */

const Pages = {}; // diisi oleh tiap modul, dijalankan oleh app.js

const KEYS = {
  users: 'ats_users', vehicles: 'ats_vehicles', drivers: 'ats_drivers', routes: 'ats_routes',
  schedules: 'ats_schedules', bookings: 'ats_bookings', payments: 'ats_payments',
  session: 'ats_session', adminSession: 'ats_admin_session', flow: 'ats_flow',
  config: 'ats_config', seeded: 'ats_seeded_v1'
};

/* ---------- LocalStorage ---------- */
const _mem = {};
const Store = {
  get(k, fb) {
    try { const v = localStorage.getItem(k); return v === null ? fb : JSON.parse(v); }
    catch (e) { return (k in _mem) ? JSON.parse(_mem[k]) : fb; }
  },
  set(k, v) {
    const s = JSON.stringify(v);
    try { localStorage.setItem(k, s); } catch (e) { _mem[k] = s; }
  },
  remove(k) { try { localStorage.removeItem(k); } catch (e) { delete _mem[k]; } }
};

const DB = {
  all(name) { return Store.get(KEYS[name], []); },
  save(name, arr) { Store.set(KEYS[name], arr); },
  find(name, id) { return DB.all(name).find(x => x.id === id) || null; },
  insert(name, item) { const a = DB.all(name); a.push(item); DB.save(name, a); return item; },
  update(name, id, patch) {
    const a = DB.all(name); const i = a.findIndex(x => x.id === id);
    if (i < 0) return null;
    a[i] = Object.assign({}, a[i], patch); DB.save(name, a); return a[i];
  },
  remove(name, id) { DB.save(name, DB.all(name).filter(x => x.id !== id)); },
  nextId(prefix, name) {
    let max = 0;
    DB.all(name).forEach(x => { const n = parseInt(String(x.id).replace(/\D/g, ''), 10); if (n > max) max = n; });
    return prefix + (max + 1);
  }
};

/* ---------- Konfigurasi & waktu simulasi ---------- */
const DEFAULT_CONFIG = { resetDay: 1, resetHour: 0, simOffsetDays: 0, lastGenThrough: '' };
function getConfig() { return Object.assign({}, DEFAULT_CONFIG, Store.get(KEYS.config, {})); }
function saveConfig(patch) { Store.set(KEYS.config, Object.assign(getConfig(), patch)); }
function nowSim() { return new Date(Date.now() + getConfig().simOffsetDays * 86400000); }

/* ---------- Format & utilitas ---------- */
const DAYS_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const DAY_NAMES_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const FACILITY_OPTIONS = ['AC', 'Reclining Seat', 'Charger USB', 'WiFi', 'Bagasi Luas', 'Air Mineral', 'Snack', 'Hiburan Audio', 'Selimut'];

function $(id) { return document.getElementById(id); }
function pad(n) { return String(n).padStart(2, '0'); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function qs(name) { return new URLSearchParams(location.search).get(name); }
function go(url) { location.href = url; }
function toISODate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function parseDate(iso, time) {
  const [y, m, d] = iso.split('-').map(Number); const [hh, mm] = (time || '00:00').split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0);
}
function fmtDate(iso) { const d = parseDate(iso); return DAYS_ID[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS_ID[d.getMonth()] + ' ' + d.getFullYear(); }
function fmtDateTime(isoStr) { const d = new Date(isoStr); return d.getDate() + ' ' + MONTHS_ID[d.getMonth()] + ' ' + d.getFullYear() + ', ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function fmtRupiah(n) { return 'Rp ' + String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
function fmtDuration(min) { const h = Math.floor(min / 60), m = min % 60; return (h ? h + ' jam' : '') + (h && m ? ' ' : '') + (m ? m + ' menit' : ''); }
function addMinutes(time, mins) {
  const [h, m] = time.split(':').map(Number); const total = h * 60 + m + Number(mins || 0);
  const t = ((total % 1440) + 1440) % 1440;
  return { time: pad(Math.floor(t / 60)) + ':' + pad(t % 60), days: Math.floor(total / 1440) };
}
function routeLabel(r) { return r ? r.origin + ' → ' + r.destination : '(rute dihapus)'; }
function getCities() {
  const s = new Set(); DB.all('routes').forEach(r => { s.add(r.origin); s.add(r.destination); });
  return Array.from(s).sort((a, b) => a.localeCompare(b, 'id'));
}
function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const existing = DB.all('bookings').map(b => b.code); let c;
  do { c = 'ATS-'; for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)]; } while (existing.includes(c));
  return c;
}
function initials(name) { return String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase(); }

const BADGE_MAP = {
  'Available': 'success', 'Aktif': 'success', 'Lunas': 'success', 'Dikonfirmasi': 'success', 'Berhasil': 'success',
  'Full': 'danger', 'Unavailable': 'danger', 'Gagal': 'danger', 'Dibatalkan': 'danger',
  'Nonaktif': 'muted', 'Perawatan': 'warn', 'Cuti': 'warn',
  'Menunggu Pembayaran': 'warn', 'Menunggu Verifikasi': 'warn', 'Pending': 'warn', 'Belum Dibayar': 'warn',
  'Dikembalikan': 'info'
};
function badge(t) { return '<span class="badge ' + (BADGE_MAP[t] || 'muted') + '">' + esc(t) + '</span>'; }

/* ---------- Jadwal otomatis ---------- */
function generateSchedules(fromISO, toISO) {
  const routes = DB.all('routes'); const sch = DB.all('schedules');
  const keys = new Set(sch.map(s => s.routeId + '|' + s.date + '|' + s.time));
  let max = 0; sch.forEach(s => { const k = parseInt(String(s.id).replace(/\D/g, ''), 10); if (k > max) max = k; });
  const end = parseDate(toISO); let n = 0;
  for (const d = parseDate(fromISO); d <= end; d.setDate(d.getDate() + 1)) {
    const iso = toISODate(d);
    routes.forEach(r => (r.times || []).forEach(t => {
      const k = r.id + '|' + iso + '|' + t; if (keys.has(k)) return;
      keys.add(k); max++; n++;
      sch.push({ id: 'S' + max, routeId: r.id, date: iso, time: t, vehicleId: null, driverId: null, lockSource: null, availableSeats: null });
    }));
  }
  DB.save('schedules', sch); return n;
}
function ensureSchedules() {
  const cfg = getConfig(); const now = nowSim();
  const start = toISODate(now);
  const end = toISODate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 10));
  let from = start;
  if (cfg.lastGenThrough) {
    const nx = parseDate(cfg.lastGenThrough); nx.setDate(nx.getDate() + 1);
    const nxi = toISODate(nx); if (nxi > from) from = nxi;
  }
  if (from > end) return;
  generateSchedules(from, end); saveConfig({ lastGenThrough: end });
}

/* ---------- Data awal ---------- */
const SEED_USERS = [
  { id: 'U1', name: 'Admin Abimanyu', username: 'admin', email: 'admin@abimanyu.test', phone: '081200000001', password: 'admin123', role: 'Admin' },
  { id: 'U2', name: 'Dewi Lestari', username: 'dewi', email: 'dewi@example.com', phone: '081234567801', password: 'dewi123', role: 'Passenger' },
  { id: 'U3', name: 'Rizky Ramadhan', username: 'rizky', email: 'rizky@example.com', phone: '081234567802', password: 'rizky123', role: 'Passenger' }
];
const SEED_VEHICLES = [
  { id: 'V1', name: 'Toyota Hiace Premio', type: 'Minibus Premium', plate: 'N 7123 AB', capacity: 12, facilities: ['AC', 'Reclining Seat', 'Charger USB', 'WiFi', 'Bagasi Luas', 'Air Mineral'], status: 'Aktif' },
  { id: 'V2', name: 'Toyota Hiace Commuter', type: 'Minibus', plate: 'N 7456 CD', capacity: 14, facilities: ['AC', 'Charger USB', 'Bagasi Luas'], status: 'Aktif' },
  { id: 'V3', name: 'Toyota Innova Reborn', type: 'MPV', plate: 'N 1288 EF', capacity: 6, facilities: ['AC', 'Charger USB', 'Air Mineral'], status: 'Aktif' },
  { id: 'V4', name: 'Toyota Innova Zenix', type: 'MPV Premium', plate: 'N 1902 GH', capacity: 6, facilities: ['AC', 'Reclining Seat', 'Charger USB', 'WiFi', 'Air Mineral', 'Snack'], status: 'Aktif' },
  { id: 'V5', name: 'Toyota Avanza Veloz', type: 'MPV', plate: 'N 1650 JK', capacity: 6, facilities: ['AC', 'Charger USB'], status: 'Aktif' },
  { id: 'V6', name: 'Isuzu Elf Long', type: 'Minibus', plate: 'N 7788 LM', capacity: 14, facilities: ['AC', 'Bagasi Luas', 'Hiburan Audio'], status: 'Aktif' },
  { id: 'V7', name: 'Hyundai H-1 Royale', type: 'Minibus Premium', plate: 'N 7011 PQ', capacity: 9, facilities: ['AC', 'Reclining Seat', 'WiFi', 'Selimut'], status: 'Perawatan' }
];
const SEED_DRIVERS = [
  { id: 'D1', name: 'Budi Santoso', phone: '081331110001', licenseType: 'SIM B1 Umum', licenseNo: '9012-3456-7801', licenseExp: '2028-05-14', experience: 9, rating: 4.8, weeklyLimit: 10, status: 'Aktif' },
  { id: 'D2', name: 'Agus Prasetyo', phone: '081331110002', licenseType: 'SIM B1 Umum', licenseNo: '9012-3456-7802', licenseExp: '2027-11-02', experience: 12, rating: 4.9, weeklyLimit: 10, status: 'Aktif' },
  { id: 'D3', name: 'Rudi Hartono', phone: '081331110003', licenseType: 'SIM A Umum', licenseNo: '9012-3456-7803', licenseExp: '2029-01-20', experience: 6, rating: 4.7, weeklyLimit: 8, status: 'Aktif' },
  { id: 'D4', name: 'Slamet Riyadi', phone: '081331110004', licenseType: 'SIM A Umum', licenseNo: '9012-3456-7804', licenseExp: '2028-09-09', experience: 15, rating: 4.6, weeklyLimit: 8, status: 'Aktif' },
  { id: 'D5', name: 'Dedi Kurniawan', phone: '081331110005', licenseType: 'SIM B1 Umum', licenseNo: '9012-3456-7805', licenseExp: '2030-03-30', experience: 4, rating: 4.5, weeklyLimit: 10, status: 'Aktif' },
  { id: 'D6', name: 'Eko Wahyudi', phone: '081331110006', licenseType: 'SIM A Umum', licenseNo: '9012-3456-7806', licenseExp: '2027-07-18', experience: 8, rating: 4.7, weeklyLimit: 10, status: 'Aktif' },
  { id: 'D7', name: 'Hendra Gunawan', phone: '081331110007', licenseType: 'SIM B1 Umum', licenseNo: '9012-3456-7807', licenseExp: '2028-12-01', experience: 7, rating: 4.6, weeklyLimit: 8, status: 'Cuti' }
];
// jumlah perjalanan yang sudah terpakai di awal (untuk demo kuota)
const SEED_USED = { D1: 7, D2: 10, D3: 5, D4: 8, D5: 2, D6: 4, D7: 0 };
const SEED_ROUTES = [
  { id: 'R1', origin: 'Malang', destination: 'Surabaya', distance: 95, duration: 150, price: 85000, times: ['05:00', '09:00', '15:00'] },
  { id: 'R2', origin: 'Surabaya', destination: 'Malang', distance: 95, duration: 150, price: 85000, times: ['06:00', '10:00', '16:00'] },
  { id: 'R3', origin: 'Malang', destination: 'Bandara Juanda', distance: 110, duration: 165, price: 110000, times: ['03:00', '08:00', '13:00'] },
  { id: 'R4', origin: 'Bandara Juanda', destination: 'Malang', distance: 110, duration: 165, price: 110000, times: ['07:00', '12:00', '18:00'] },
  { id: 'R5', origin: 'Malang', destination: 'Banyuwangi', distance: 330, duration: 480, price: 250000, times: ['06:00', '19:00'] },
  { id: 'R6', origin: 'Surabaya', destination: 'Yogyakarta', distance: 320, duration: 400, price: 220000, times: ['07:00', '20:00'] },
  { id: 'R7', origin: 'Malang', destination: 'Kediri', distance: 110, duration: 150, price: 90000, times: ['08:00', '14:00'] },
  { id: 'R8', origin: 'Kediri', destination: 'Malang', distance: 110, duration: 150, price: 90000, times: ['09:00', '15:00'] },
  { id: 'R9', origin: 'Banyuwangi', destination: 'Malang', distance: 330, duration: 480, price: 250000, times: ['07:00', '20:00'] },
  { id: 'R10', origin: 'Yogyakarta', destination: 'Surabaya', distance: 320, duration: 400, price: 220000, times: ['08:00', '21:00'] }
];

function seedBookings() {
  const day = n => { const d = nowSim(); d.setDate(d.getDate() + n); return toISODate(d); };
  const find = (rid, date, t) => DB.all('schedules').find(s => s.routeId === rid && s.date === date && s.time === t);
  const P = (name, phone, email, seat) => ({ name, phone, email, seat });
  let s, r;

  // 1) Dewi — Malang → Surabaya, bayar QRIS (langsung lunas)
  s = find('R1', day(1), '09:00');
  r = createBooking({ userId: 'U2', scheduleId: s.id, vehicleId: 'V1', driverId: 'D3', passengers: [P('Dewi Lestari', '081234567801', 'dewi@example.com', '1'), P('Ayu Lestari', '081234567899', '', '2')] });
  submitPayment(r.booking.id, 'qris', 'QRIS', false);
  // 2) Rizky — jadwal yang sama (ikut driver yang sama), transfer bank → menunggu verifikasi admin
  r = createBooking({ userId: 'U3', scheduleId: s.id, vehicleId: 'V1', driverId: 'D3', passengers: [P('Rizky Ramadhan', '081234567802', 'rizky@example.com', '5')] });
  submitPayment(r.booking.id, 'bank', 'BCA', false);
  // 3) Rizky — Malang → Bandara Juanda, e-wallet
  s = find('R3', day(2), '08:00');
  r = createBooking({ userId: 'U3', scheduleId: s.id, vehicleId: 'V3', driverId: 'D5', passengers: [P('Rizky Ramadhan', '081234567802', 'rizky@example.com', '2')] });
  submitPayment(r.booking.id, 'ewallet', 'GoPay', false);
  // 4) Dewi — Surabaya → Malang, belum dibayar
  s = find('R2', day(2), '10:00');
  createBooking({ userId: 'U2', scheduleId: s.id, vehicleId: 'V2', driverId: 'D6', passengers: [P('Dewi Lestari', '081234567801', 'dewi@example.com', '3')] });
  // 5) Rizky — Malang → Kediri, dibatalkan
  s = find('R7', day(3), '08:00');
  r = createBooking({ userId: 'U3', scheduleId: s.id, vehicleId: 'V5', driverId: 'D1', passengers: [P('Rizky Ramadhan', '081234567802', 'rizky@example.com', '1')] });
  cancelBooking(r.booking.id);
}

function initData() {
  if (!Store.get(KEYS.seeded, false)) {
    DB.save('users', SEED_USERS);
    DB.save('vehicles', SEED_VEHICLES);
    DB.save('routes', SEED_ROUTES);
    DB.save('schedules', []); DB.save('bookings', []); DB.save('payments', []);
    saveConfig({});
    // kuota awal untuk minggu berjalan + 3 minggu ke depan
    const weeks = [0, 1, 2, 3].map(i => { const d = nowSim(); d.setDate(d.getDate() + 7 * i); return weekKeyOf(d); });
    DB.save('drivers', SEED_DRIVERS.map(d => {
      const usage = {}; weeks.forEach(w => { usage[w] = { count: SEED_USED[d.id] || 0, schedules: [] }; });
      return Object.assign({}, d, { usage });
    }));
    ensureSchedules();
    seedBookings();
    Store.set(KEYS.seeded, true);
  } else {
    ensureSchedules();
  }
}

function resetAllData() {
  Object.keys(KEYS).forEach(k => Store.remove(KEYS[k]));
}

async function syncFromServer() {
  const url = location.pathname.includes('/admin/') ? '../api/sync.php' : 'api/sync.php';
  const response = await fetch(url + '?simOffsetDays=' + (getConfig().simOffsetDays || 0));
  const data = await response.json();
  if (!data.ok) throw new Error(data.error || 'Gagal sinkronisasi data');

  DB.save('users', data.users);
  DB.save('routes', data.routes);
  DB.save('vehicles', data.vehicles);
  DB.save('drivers', data.drivers);
  DB.save('schedules', data.schedules);
  DB.save('bookings', data.bookings);
  DB.save('payments', data.payments);
}