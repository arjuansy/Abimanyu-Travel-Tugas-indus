'use strict';
/* ==========================================================
   driver-quota.js — kuota perjalanan mingguan driver
   - Periode minggu ditentukan oleh config (resetDay, resetHour)
     default: Senin 00.00. Ubah di halaman admin "Kuota Driver".
   - Kuota dicatat per periode: driver.usage[weekKey] = {count, schedules[]}
     sehingga minggu baru otomatis mulai dari 0 (reset mingguan).
   - 1 perjalanan = 1 jadwal + 1 driver; dihitung saat booking pertama
     di jadwal itu lunas/terverifikasi.
   ========================================================== */

function periodStart(dt) {
  const cfg = getConfig();
  const base = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), cfg.resetHour, 0, 0, 0);
  const diff = (dt.getDay() - cfg.resetDay + 7) % 7;
  base.setDate(base.getDate() - diff);
  if (base.getTime() > dt.getTime()) base.setDate(base.getDate() - 7);
  return base;
}
function weekKeyOf(dt) { return toISODate(periodStart(dt)); }
function weekKeyOfSchedule(s) { return weekKeyOf(parseDate(s.date, s.time)); }
function currentWeekKey() { return weekKeyOf(nowSim()); }
function weekLabel(wk) {
  const s = parseDate(wk); const e = new Date(s); e.setDate(e.getDate() + 6);
  return s.getDate() + ' ' + MONTHS_ID[s.getMonth()] + ' – ' + e.getDate() + ' ' + MONTHS_ID[e.getMonth()] + ' ' + e.getFullYear();
}
function upcomingWeekKeys(n) {
  const out = []; const d = nowSim();
  for (let i = 0; i < n; i++) { out.push(weekKeyOf(d)); d.setDate(d.getDate() + 7); }
  return out;
}
function resetRuleText() {
  const c = getConfig();
  return 'Setiap ' + DAY_NAMES_ID[c.resetDay] + ' pukul ' + pad(c.resetHour) + '.00';
}

function getUsage(driver, wk) {
  const u = driver.usage && driver.usage[wk];
  return u ? { count: u.count || 0, schedules: u.schedules || [] } : { count: 0, schedules: [] };
}
function quotaInfo(driver, wk) {
  const used = getUsage(driver, wk).count; const limit = Number(driver.weeklyLimit) || 0;
  const remaining = Math.max(0, limit - used);
  return { limit, used, remaining, full: remaining <= 0, percent: limit ? Math.min(100, Math.round(used / limit * 100)) : 100 };
}
function setDriverUsage(driverId, wk, count) {
  const d = DB.find('drivers', driverId); if (!d) return;
  const usage = Object.assign({}, d.usage || {}); const cur = getUsage(d, wk);
  usage[wk] = { count: Math.max(0, Number(count) || 0), schedules: cur.schedules };
  DB.update('drivers', driverId, { usage });
}
function registerTrip(driverId, scheduleId, wk, force) {
  const d = DB.find('drivers', driverId); if (!d) return { ok: false, error: 'Driver tidak ditemukan.' };
  const usage = Object.assign({}, d.usage || {}); const cur = getUsage(d, wk);
  if (cur.schedules.includes(scheduleId)) return { ok: true, already: true };
  if (!force && cur.count >= Number(d.weeklyLimit)) return { ok: false, error: 'Kuota mingguan driver ' + d.name + ' sudah penuh.' };
  usage[wk] = { count: cur.count + 1, schedules: cur.schedules.concat(scheduleId) };
  DB.update('drivers', driverId, { usage }); return { ok: true };
}
function unregisterTripEverywhere(driverId, scheduleId) {
  const d = DB.find('drivers', driverId); if (!d || !d.usage) return;
  const usage = Object.assign({}, d.usage); let changed = false;
  Object.keys(usage).forEach(wk => {
    const u = usage[wk];
    if ((u.schedules || []).includes(scheduleId)) {
      usage[wk] = { count: Math.max(0, u.count - 1), schedules: u.schedules.filter(x => x !== scheduleId) }; changed = true;
    }
  });
  if (changed) DB.update('drivers', driverId, { usage });
}
function resetWeekQuota(wk) {
  DB.all('drivers').forEach(d => {
    const usage = Object.assign({}, d.usage || {}); usage[wk] = { count: 0, schedules: [] };
    DB.update('drivers', d.id, { usage });
  });
}

function driverBusy(driverId, s) {
  return DB.all('schedules').some(o => o.id !== s.id && o.date === s.date && o.time === s.time && o.driverId === driverId);
}
// Apakah driver boleh dipilih untuk jadwal ini?
function driverAvailability(driver, s) {
  const wk = weekKeyOfSchedule(s); const info = quotaInfo(driver, wk);
  const base = { info, wk };
  if (s.driverId && s.driverId !== driver.id) return Object.assign(base, { selectable: false, label: 'Unavailable', reason: 'Jadwal ini sudah memakai driver lain.' });
  if (s.driverId === driver.id) return Object.assign(base, { selectable: true, label: 'Available', reason: 'Sudah bertugas di jadwal ini.', already: true });
  if (driver.status !== 'Aktif') return Object.assign(base, { selectable: false, label: 'Unavailable', reason: 'Status driver: ' + driver.status + '.' });
  if (info.remaining <= 0) return Object.assign(base, { selectable: false, label: 'Full', reason: 'Kuota perjalanan minggu ini sudah penuh.' });
  if (driverBusy(driver.id, s)) return Object.assign(base, { selectable: false, label: 'Unavailable', reason: 'Bertugas di jadwal lain pada jam yang sama.' });
  return Object.assign(base, { selectable: true, label: 'Available', reason: '' });
}
// Label status untuk tabel admin (berdasarkan minggu tertentu)
function driverQuotaLabel(driver, wk) {
  if (driver.status !== 'Aktif') return driver.status;
  return quotaInfo(driver, wk).full ? 'Full' : 'Available';
}

/* ---------- Halaman: Pilih Driver ---------- */
Pages.drivers = function () {
  const user = requirePassenger(); if (!user) return;
  renderSteps(2);
  const ctx = loadFlow('vehicle'); if (!ctx) return;
  const { s, r, v, pax } = ctx;
  $('schedule-banner').innerHTML = scheduleBannerHTML(s, r, pax, v);
  const wk = weekKeyOfSchedule(s);
  $('week-note').innerHTML = 'Kuota dihitung untuk minggu keberangkatan <b>' + esc(weekLabel(wk)) + '</b>. Reset kuota: ' + esc(resetRuleText()) + '.';

  let list = DB.all('drivers');
  if (s.driverId) list = list.filter(d => d.id === s.driverId);
  const rows = list.map(d => ({ d, a: driverAvailability(d, s) }))
    .sort((x, y) => (y.a.selectable - x.a.selectable) || x.d.name.localeCompare(y.d.name));

  $('driver-list').innerHTML = rows.map(({ d, a }) => {
    const i = a.info; const cls = i.full ? 'full' : (i.percent >= 70 ? 'warn' : '');
    return '<article class="driver-card' + (a.selectable ? '' : ' disabled') + '">' +
      '<div class="dc-head"><div class="dc-person"><div class="avatar">' + esc(initials(d.name)) + '</div>' +
      '<div><div class="dc-name">' + esc(d.name) + '</div><div class="vc-meta">' + esc(d.experience) + ' tahun pengalaman · ★ ' + esc(d.rating) + '</div></div></div>' +
      badge(a.label) + '</div>' +
      '<div class="vc-meta">' + esc(d.licenseType) + ' · berlaku s.d. ' + esc(fmtDate(d.licenseExp)) + '</div>' +
      '<div><div class="quota-nums"><span>Batas mingguan <b>' + i.limit + '</b></span><span>Terpakai <b>' + i.used + '</b></span><span>Sisa <b>' + i.remaining + '</b></span></div>' +
      '<div class="bar ' + cls + '" style="margin-top:6px"><span style="width:' + i.percent + '%"></span></div></div>' +
      (a.reason ? '<div class="' + (a.selectable ? 'hint' : 'reason') + '">' + esc(a.reason) + '</div>' : '') +
      '<div class="card-foot"><button class="btn ' + (a.selectable ? 'btn-primary' : 'btn-ghost') + ' btn-block" data-id="' + d.id + '"' + (a.selectable ? '' : ' disabled') + '>' +
      (a.selectable ? 'Pilih Driver' : (a.label === 'Full' ? 'Kuota Penuh' : 'Tidak Tersedia')) + '</button></div></article>';
  }).join('') || '<div class="empty">Belum ada driver.</div>';

  $('driver-list').addEventListener('click', e => {
    const btn = e.target.closest('button[data-id]'); if (!btn || btn.disabled) return;
    const d = DB.find('drivers', btn.dataset.id);
    const fresh = DB.find('schedules', s.id);
    const a = driverAvailability(d, fresh);
    if (!a.selectable) { toast('Driver ini tidak dapat dipilih: ' + a.reason, 'danger'); return; }
    Flow.set({ driverId: d.id, passengers: null, seats: null, bookingId: null });
    go('passenger.html');
  });
};
