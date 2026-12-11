'use strict';
/* ==========================================================
   admin.js — Seluruh halaman Panel Admin terhubung ke PHP & MySQL
   ========================================================== */

function admRoot(preferredId) {
  return (preferredId && $(preferredId))
    || $('admin-content')
    || $('admin-body')
    || document.querySelector('.admin-content')
    || document.querySelector('main.admin-main')
    || document.querySelector('main');
}

function admWeekKey(dateStr, timeStr) {
  const parts = String(dateStr || '').split('-').map(Number);
  if (parts.length < 3) return dateStr || '';
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  const day = dt.getDay(); // 0 = Minggu, 1 = Senin ... 6 = Sabtu
  const diff = (day === 0 ? -6 : 1 - day);
  dt.setDate(dt.getDate() + diff);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function admTodayISO() {
  const offset = (typeof getConfig === 'function' && getConfig().simOffsetDays) ? Number(getConfig().simOffsetDays) : 0;
  const dt = new Date();
  dt.setDate(dt.getDate() + offset);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function admPost(endpoint, payload) {
  try {
    const response = await fetch('../api/' + endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (response.status === 404) {
      toast('File api/' + endpoint + ' belum dibuat di folder api/.', 'danger');
      return null;
    }
    const res = await response.json();
    if (!res.ok) {
      toast(res.error || 'Operasi gagal diproses server.', 'danger');
      return null;
    }
    await syncFromServer();
    return res;
  } catch (err) {
    console.error('Error admPost (' + endpoint + '):', err);
    toast('Gagal terhubung ke server XAMPP.', 'danger');
    return null;
  }
}

/* =========================================================================
   1. DASHBOARD ADMIN (admin/dashboard.html)
   ========================================================================= */
Pages['admin-dashboard'] = function () {
  const adm = requireAdmin(); if (!adm) return;
  const root = admRoot('dashboard-body'); if (!root) return;

  const bookings  = DB.all('bookings');
  const payments  = DB.all('payments');
  const vehicles  = DB.all('vehicles');
  const drivers   = DB.all('drivers');
  const routes    = DB.all('routes');

  const confirmedBookings = bookings.filter(b => b.status === 'Dikonfirmasi');
  const pendingPayments   = payments.filter(p => p.status === 'Pending');
  const totalRevenue      = payments
    .filter(p => p.status === 'Berhasil')
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const activeVehicles    = vehicles.filter(v => v.status === 'Aktif').length;
  const activeDrivers     = drivers.filter(d => d.status === 'Aktif').length;

  const recentBookings = [...bookings]
    .sort((a, b) => String(b.bookingDate).localeCompare(String(a.bookingDate)))
    .slice(0, 6);

  root.innerHTML = `
    <div class="page-head">
      <div>
        <h1>Dashboard Admin</h1>
        <p class="muted">Ringkasan operasional Abimanyu's Travel dari database MySQL.</p>
      </div>
      <div class="btn-group">
        <a class="btn btn-outline btn-sm" href="schedules.html">Kelola Jadwal</a>
        <a class="btn btn-primary btn-sm" href="payments.html">Verifikasi Pembayaran (${pendingPayments.length})</a>
      </div>
    </div>

    <div class="stats-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:1rem;margin-bottom:1.5rem;">
      <div class="card">
        <div class="muted small">Total Pendapatan Lunas</div>
        <div style="font-size:1.4rem;font-weight:700;margin-top:.25rem;">${fmtRupiah(totalRevenue)}</div>
        <div class="small muted mt-1">${confirmedBookings.length} booking terkonfirmasi</div>
      </div>
      <div class="card">
        <div class="muted small">Menunggu Verifikasi Bayar</div>
        <div style="font-size:1.4rem;font-weight:700;margin-top:.25rem;">${pendingPayments.length}</div>
        <div class="small mt-1"><a href="payments.html">Periksa transfer masuk →</a></div>
      </div>
      <div class="card">
        <div class="muted small">Armada Aktif</div>
        <div style="font-size:1.4rem;font-weight:700;margin-top:.25rem;">${activeVehicles} / ${vehicles.length}</div>
        <div class="small muted mt-1">${routes.length} rute perjalanan aktif</div>
      </div>
      <div class="card">
        <div class="muted small">Driver Aktif</div>
        <div style="font-size:1.4rem;font-weight:700;margin-top:.25rem;">${activeDrivers} / ${drivers.length}</div>
        <div class="small mt-1"><a href="quota.html">Cek kuota mingguan →</a></div>
      </div>
    </div>

    <div class="card mb-3">
      <div class="card-head" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem;">
        <h3 class="card-title" style="margin:0;">Pembayaran Menunggu Verifikasi</h3>
        <a class="btn btn-ghost btn-sm" href="payments.html">Semua Pembayaran</a>
      </div>
      ${pendingPayments.length === 0
        ? '<p class="muted">Tidak ada pembayaran transfer yang menunggu verifikasi saat ini.</p>'
        : `<div class="table-wrap"><table>
            <thead><tr><th>ID Bayar</th><th>Kode Booking</th><th>Metode</th><th>Nominal</th><th>Waktu</th><th>Aksi</th></tr></thead>
            <tbody>
              ${pendingPayments.map(p => {
                const b = DB.find('bookings', p.bookingId);
                return `<tr>
                  <td><b>${esc(p.id)}</b></td>
                  <td>${esc(b ? b.code : p.bookingId)}</td>
                  <td>${esc(p.method)} (${esc(p.provider)})</td>
                  <td>${fmtRupiah(p.amount)}</td>
                  <td>${esc(fmtDateTime(p.date))}</td>
                  <td><a class="btn btn-primary btn-sm" href="payments.html">Verifikasi</a></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table></div>`
      }
    </div>

    <div class="card">
      <div class="card-head" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem;">
        <h3 class="card-title" style="margin:0;">Booking Terbaru</h3>
        <a class="btn btn-ghost btn-sm" href="bookings.html">Semua Booking</a>
      </div>
      ${recentBookings.length === 0
        ? '<p class="muted">Belum ada data booking di database.</p>'
        : `<div class="table-wrap"><table>
            <thead><tr><th>Kode</th><th>Pemesan</th><th>Rute</th><th>Jadwal</th><th>Total</th><th>Status</th><th>Aksi</th></tr></thead>
            <tbody>
              ${recentBookings.map(b => {
                const u = DB.find('users', b.userId);
                const r = DB.find('routes', b.routeId);
                const s = DB.find('schedules', b.scheduleId);
                return `<tr>
                  <td><b>${esc(b.code)}</b></td>
                  <td>${esc(u ? u.name : '-')}</td>
                  <td>${esc(routeLabel(r))}</td>
                  <td>${s ? esc(fmtDate(s.date)) + ' ' + esc(s.time) : '-'}</td>
                  <td>${fmtRupiah(b.totalPrice)}</td>
                  <td>${badge(b.status)} ${badge(b.paymentStatus)}</td>
                  <td><button class="btn btn-ghost btn-sm" data-detail="${esc(b.id)}">Detail</button></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table></div>`
      }
    </div>
  `;

  root.querySelectorAll('[data-detail]').forEach(btn => {
    btn.addEventListener('click', () => {
      const b = DB.find('bookings', btn.dataset.detail);
      if (b && typeof bookingDetailHTML === 'function') {
        openModal('Detail Booking ' + b.code, bookingDetailHTML(b), { wide: true });
      }
    });
  });
};

/* =========================================================================
   2. MANAJEMEN KENDARAAN (admin/vehicles.html -> api/admin_vehicles.php)
   ========================================================================= */
Pages['admin-vehicles'] = function () {
  const adm = requireAdmin(); if (!adm) return;
  const root = admRoot('vehicles-body'); if (!root) return;

  let filterStatus = '';
  let searchQuery  = '';

  function openVehicleModal(veh) {
    const isEdit = !!veh;
    const m = openModal(isEdit ? 'Edit Kendaraan (' + veh.id + ')' : 'Tambah Kendaraan Baru', `
      <form id="veh-form">
        <div class="form-group">
          <label for="v-name">Nama Kendaraan</label>
          <input id="v-name" type="text" required placeholder="Contoh: Toyota Hiace Premio" value="${esc(isEdit ? veh.name : '')}">
        </div>
        <div class="form-group">
          <label for="v-type">Tipe Kendaraan</label>
          <input id="v-type" type="text" required placeholder="Contoh: Minibus Premium / MPV" value="${esc(isEdit ? veh.type : '')}">
        </div>
        <div class="form-group">
          <label for="v-plate">Nomor Plat</label>
          <input id="v-plate" type="text" required placeholder="Contoh: N 7123 AB" value="${esc(isEdit ? veh.plate : '')}">
        </div>
        <div class="form-group">
          <label for="v-cap">Kapasitas Kursi</label>
          <input id="v-cap" type="number" min="1" max="60" required value="${esc(isEdit ? veh.capacity : 6)}">
        </div>
        <div class="form-group">
          <label for="v-fac">Fasilitas (pisahkan dengan koma)</label>
          <input id="v-fac" type="text" placeholder="AC, Reclining Seat, Charger USB, WiFi" value="${esc(isEdit ? (veh.facilities || []).join(', ') : 'AC, Charger USB')}">
        </div>
        <div class="form-group">
          <label for="v-status">Status Operasional</label>
          <select id="v-status">
            ${['Aktif', 'Perawatan', 'Nonaktif'].map(st => `<option value="${st}"${(isEdit ? veh.status : 'Aktif') === st ? ' selected' : ''}>${st}</option>`).join('')}
          </select>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" id="v-cancel">Batal</button>
          <button type="submit" class="btn btn-primary" id="v-save">${isEdit ? 'Simpan Perubahan' : 'Tambah Kendaraan'}</button>
        </div>
      </form>
    `);

    m.el.querySelector('#v-cancel').addEventListener('click', m.close);
    m.el.querySelector('#veh-form').addEventListener('submit', async e => {
      e.preventDefault();
      const saveBtn = m.el.querySelector('#v-save');
      saveBtn.disabled = true;
      saveBtn.textContent = 'Menyimpan...';

      const payload = {
        action: isEdit ? 'update' : 'create',
        name: m.el.querySelector('#v-name').value.trim(),
        type: m.el.querySelector('#v-type').value.trim(),
        plate: m.el.querySelector('#v-plate').value.trim(),
        capacity: Number(m.el.querySelector('#v-cap').value),
        facilities: m.el.querySelector('#v-fac').value,
        status: m.el.querySelector('#v-status').value
      };
      if (isEdit) payload.id = veh.id;

      const res = await admPost('admin_vehicles.php', payload);
      if (res) {
        m.close();
        toast(isEdit ? 'Data kendaraan diperbarui.' : 'Kendaraan baru ditambahkan ke database.', 'success');
        render();
      } else {
        saveBtn.disabled = false;
        saveBtn.textContent = isEdit ? 'Simpan Perubahan' : 'Tambah Kendaraan';
      }
    });
  }

  function render() {
    const list = DB.all('vehicles').filter(v => {
      if (filterStatus && v.status !== filterStatus) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const hay = `${v.id} ${v.name} ${v.type} ${v.plate}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    root.innerHTML = `
      <div class="page-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:1rem;margin-bottom:1rem;">
        <div>
          <h1>Manajemen Kendaraan</h1>
          <p class="muted">Kelola armada dan kapasitas kursi di tabel <code>vehicle</code> &amp; <code>seat</code>.</p>
        </div>
        <button class="btn btn-primary" id="btn-add-veh">+ Tambah Kendaraan</button>
      </div>

      <div class="card mb-3" style="display:flex;gap:.75rem;flex-wrap:wrap;align-items:center;">
        <input type="text" id="veh-search" placeholder="Cari nama, tipe, atau plat..." value="${esc(searchQuery)}" style="max-width:260px;">
        <select id="veh-filter" style="max-width:180px;">
          <option value="">Semua Status</option>
          ${['Aktif', 'Perawatan', 'Nonaktif'].map(st => `<option value="${st}"${filterStatus === st ? ' selected' : ''}>${st}</option>`).join('')}
        </select>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Kendaraan</th><th>Plat Nomor</th><th>Kapasitas</th><th>Fasilitas</th><th>Status</th><th>Aksi</th></tr>
            </thead>
            <tbody>
              ${list.length === 0
                ? '<tr><td colspan="7" class="center muted">Tidak ada data kendaraan yang cocok.</td></tr>'
                : list.map(v => `<tr>
                    <td><b>${esc(v.id)}</b></td>
                    <td><b>${esc(v.name)}</b><br><span class="small muted">${esc(v.type)}</span></td>
                    <td><code>${esc(v.plate)}</code></td>
                    <td>${v.capacity} kursi</td>
                    <td><span class="small">${esc((v.facilities || []).join(', ') || '-')}</span></td>
                    <td>${badge(v.status)}</td>
                    <td>
                      <button class="btn btn-outline btn-sm" data-edit="${esc(v.id)}">Edit</button>
                      <button class="btn btn-danger btn-sm" data-del="${esc(v.id)}">Hapus</button>
                    </td>
                  </tr>`).join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    root.querySelector('#btn-add-veh').addEventListener('click', () => openVehicleModal(null));
    root.querySelector('#veh-search').addEventListener('input', e => { searchQuery = e.target.value; render(); });
    root.querySelector('#veh-filter').addEventListener('change', e => { filterStatus = e.target.value; render(); });

    root.querySelectorAll('[data-edit]').forEach(btn => {
      btn.addEventListener('click', () => {
        const v = DB.find('vehicles', btn.dataset.edit);
        if (v) openVehicleModal(v);
      });
    });

    root.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const v = DB.find('vehicles', btn.dataset.del);
        if (!v) return;
        if (await confirmDialog(`Hapus kendaraan "${v.name} (${v.plate})" dari database?`, 'Ya, hapus', true)) {
          const res = await admPost('admin_vehicles.php', { action: 'delete', id: v.id });
          if (res) {
            toast('Kendaraan berhasil dihapus.', 'success');
            render();
          }
        }
      });
    });
  }

  render();
};

/* =========================================================================
   3. MANAJEMEN DRIVER (admin/drivers.html -> api/admin_drivers.php)
   ========================================================================= */
Pages['admin-drivers'] = function () {
  const adm = requireAdmin(); if (!adm) return;
  const root = admRoot('drivers-body'); if (!root) return;

  let filterStatus = '';
  let searchQuery  = '';

  function openDriverModal(drv) {
    const isEdit = !!drv;
    const m = openModal(isEdit ? 'Edit Driver (' + drv.id + ')' : 'Tambah Driver Baru', `
      <form id="drv-form">
        <div class="form-group">
          <label for="d-name">Nama Lengkap</label>
          <input id="d-name" type="text" required value="${esc(isEdit ? drv.name : '')}">
        </div>
        <div class="form-group">
          <label for="d-phone">Nomor Telepon</label>
          <input id="d-phone" type="text" required placeholder="081234567890" value="${esc(isEdit ? drv.phone : '')}">
        </div>
        <div class="form-group">
          <label for="d-lic-type">Jenis SIM</label>
          <select id="d-lic-type">
            ${['SIM A Umum', 'SIM B1 Umum', 'SIM B2 Umum'].map(t => `<option value="${t}"${(isEdit ? drv.licenseType : 'SIM A Umum') === t ? ' selected' : ''}>${t}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="d-lic-no">Nomor SIM</label>
          <input id="d-lic-no" type="text" required value="${esc(isEdit ? drv.licenseNo : '')}">
        </div>
        <div class="form-group">
          <label for="d-lic-exp">Masa Berlaku SIM</label>
          <input id="d-lic-exp" type="date" required value="${esc(isEdit ? drv.licenseExp : '2028-12-31')}">
        </div>
        <div class="form-group">
          <label for="d-exp">Pengalaman (Tahun)</label>
          <input id="d-exp" type="number" min="0" max="50" required value="${esc(isEdit ? drv.experience : 3)}">
        </div>
        <div class="form-group">
          <label for="d-rating">Rating (1.0 - 5.0)</label>
          <input id="d-rating" type="number" step="0.1" min="1" max="5" required value="${esc(isEdit ? drv.rating : 4.8)}">
        </div>
        <div class="form-group">
          <label for="d-quota">Batas Kuota Perjalanan / Minggu</label>
          <input id="d-quota" type="number" min="1" max="30" required value="${esc(isEdit ? drv.weeklyLimit : 10)}">
        </div>
        <div class="form-group">
          <label for="d-status">Status</label>
          <select id="d-status">
            ${['Aktif', 'Cuti', 'Nonaktif'].map(st => `<option value="${st}"${(isEdit ? drv.status : 'Aktif') === st ? ' selected' : ''}>${st}</option>`).join('')}
          </select>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" id="d-cancel">Batal</button>
          <button type="submit" class="btn btn-primary" id="d-save">${isEdit ? 'Simpan Perubahan' : 'Tambah Driver'}</button>
        </div>
      </form>
    `);

    m.el.querySelector('#d-cancel').addEventListener('click', m.close);
    m.el.querySelector('#drv-form').addEventListener('submit', async e => {
      e.preventDefault();
      const btn = m.el.querySelector('#d-save');
      btn.disabled = true;
      btn.textContent = 'Menyimpan...';

      const payload = {
        action: isEdit ? 'update' : 'create',
        name: m.el.querySelector('#d-name').value.trim(),
        phone: m.el.querySelector('#d-phone').value.trim(),
        licenseType: m.el.querySelector('#d-lic-type').value,
        licenseNo: m.el.querySelector('#d-lic-no').value.trim(),
        licenseExp: m.el.querySelector('#d-lic-exp').value,
        experience: Number(m.el.querySelector('#d-exp').value),
        rating: Number(m.el.querySelector('#d-rating').value),
        weeklyLimit: Number(m.el.querySelector('#d-quota').value),
        status: m.el.querySelector('#d-status').value
      };
      if (isEdit) payload.id = drv.id;

      const res = await admPost('admin_drivers.php', payload);
      if (res) {
        m.close();
        toast(isEdit ? 'Data driver diperbarui.' : 'Driver baru ditambahkan.', 'success');
        render();
      } else {
        btn.disabled = false;
        btn.textContent = isEdit ? 'Simpan Perubahan' : 'Tambah Driver';
      }
    });
  }

  function render() {
    const list = DB.all('drivers').filter(d => {
      if (filterStatus && d.status !== filterStatus) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const hay = `${d.id} ${d.name} ${d.phone} ${d.licenseNo}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    root.innerHTML = `
      <div class="page-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:1rem;margin-bottom:1rem;">
        <div>
          <h1>Manajemen Driver</h1>
          <p class="muted">Kelola data pengemudi, lisensi SIM, dan batas trip mingguan.</p>
        </div>
        <button class="btn btn-primary" id="btn-add-drv">+ Tambah Driver</button>
      </div>

      <div class="card mb-3" style="display:flex;gap:.75rem;flex-wrap:wrap;align-items:center;">
        <input type="text" id="drv-search" placeholder="Cari nama, telepon, atau SIM..." value="${esc(searchQuery)}" style="max-width:260px;">
        <select id="drv-filter" style="max-width:180px;">
          <option value="">Semua Status</option>
          ${['Aktif', 'Cuti', 'Nonaktif'].map(st => `<option value="${st}"${filterStatus === st ? ' selected' : ''}>${st}</option>`).join('')}
        </select>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Nama Driver</th><th>SIM</th><th>Pengalaman</th><th>Rating</th><th>Kuota/Minggu</th><th>Status</th><th>Aksi</th></tr>
            </thead>
            <tbody>
              ${list.length === 0
                ? '<tr><td colspan="8" class="center muted">Tidak ada data driver.</td></tr>'
                : list.map(d => `<tr>
                    <td><b>${esc(d.id)}</b></td>
                    <td><b>${esc(d.name)}</b><br><span class="small muted">${esc(d.phone)}</span></td>
                    <td>${esc(d.licenseType)}<br><span class="small muted">${esc(d.licenseNo)} (s.d. ${esc(d.licenseExp)})</span></td>
                    <td>${d.experience} tahun</td>
                    <td>★ ${Number(d.rating).toFixed(1)}</td>
                    <td>${d.weeklyLimit} trip</td>
                    <td>${badge(d.status)}</td>
                    <td>
                      <button class="btn btn-outline btn-sm" data-edit="${esc(d.id)}">Edit</button>
                      <button class="btn btn-danger btn-sm" data-del="${esc(d.id)}">Hapus</button>
                    </td>
                  </tr>`).join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    root.querySelector('#btn-add-drv').addEventListener('click', () => openDriverModal(null));
    root.querySelector('#drv-search').addEventListener('input', e => { searchQuery = e.target.value; render(); });
    root.querySelector('#drv-filter').addEventListener('change', e => { filterStatus = e.target.value; render(); });

    root.querySelectorAll('[data-edit]').forEach(btn => {
      btn.addEventListener('click', () => {
        const d = DB.find('drivers', btn.dataset.edit);
        if (d) openDriverModal(d);
      });
    });

    root.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const d = DB.find('drivers', btn.dataset.del);
        if (!d) return;
        if (await confirmDialog(`Hapus driver "${d.name}" dari database?`, 'Ya, hapus', true)) {
          const res = await admPost('admin_drivers.php', { action: 'delete', id: d.id });
          if (res) {
            toast('Driver berhasil dihapus.', 'success');
            render();
          }
        }
      });
    });
  }

  render();
};

/* =========================================================================
   4. KUOTA MINGGUAN DRIVER (admin/quota.html -> api/admin_quota.php)
   ========================================================================= */
Pages['admin-quota'] = function () {
  const adm = requireAdmin(); if (!adm) return;
  const root = admRoot('quota-body'); if (!root) return;

  function render() {
    const todayISO = admTodayISO();
    const weekKey  = admWeekKey(todayISO, '00:00');
    const offset   = (typeof getConfig === 'function' && getConfig().simOffsetDays) ? Number(getConfig().simOffsetDays) : 0;
    const drivers  = DB.all('drivers');

    root.innerHTML = `
      <div class="page-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:1rem;margin-bottom:1rem;">
        <div>
          <h1>Kuota Perjalanan Mingguan Driver</h1>
          <p class="muted">Periode minggu aktif mulai Senin <b>${esc(fmtDate(weekKey))}</b> (tanggal simulasi: ${esc(fmtDate(todayISO))}${offset ? `, +${offset} hari` : ''}).</p>
        </div>
        <div class="btn-group">
          <button class="btn btn-outline btn-sm" id="sim-plus-1">+1 Hari</button>
          <button class="btn btn-outline btn-sm" id="sim-plus-7">+7 Hari (Reset Minggu)</button>
          ${offset !== 0 ? '<button class="btn btn-ghost btn-sm" id="sim-reset">Reset Tanggal</button>' : ''}
        </div>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Driver</th><th>Status</th><th>Batas Mingguan</th><th>Terpakai</th><th>Sisa Kuota</th><th>Jadwal Terambil</th><th>Aksi</th></tr>
            </thead>
            <tbody>
              ${drivers.map(d => {
                const uObj  = (d.usage && d.usage[weekKey]) ? d.usage[weekKey] : { count: 0, schedules: [] };
                const used  = Number(uObj.count || 0);
                const limit = Number(d.weeklyLimit || 0);
                const rem   = Math.max(0, limit - used);
                const pct   = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
                return `<tr>
                  <td><b>${esc(d.name)}</b><br><span class="small muted">${esc(d.id)} · ${esc(d.licenseType)}</span></td>
                  <td>${badge(d.status)}</td>
                  <td><b>${limit}</b> trip</td>
                  <td>${used} trip (${pct}%)</td>
                  <td>${rem === 0 ? '<span class="badge badge-danger">Penuh (0)</span>' : `<b>${rem}</b> trip`}</td>
                  <td><span class="small muted">${(uObj.schedules && uObj.schedules.length) ? esc(uObj.schedules.join(', ')) : '-'}</span></td>
                  <td><button class="btn btn-outline btn-sm" data-quota="${esc(d.id)}">Ubah Batas</button></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    const shiftDays = async delta => {
      if (typeof Store !== 'undefined' && typeof KEYS !== 'undefined' && KEYS.config) {
        const cfg = getConfig();
        cfg.simOffsetDays = (Number(cfg.simOffsetDays) || 0) + delta;
        Store.set(KEYS.config, cfg);
        await syncFromServer();
        toast('Simulasi hari digeser +' + delta + ' hari.', 'info');
        render();
      }
    };

    root.querySelector('#sim-plus-1').addEventListener('click', () => shiftDays(1));
    root.querySelector('#sim-plus-7').addEventListener('click', () => shiftDays(7));
    const rst = root.querySelector('#sim-reset');
    if (rst) {
      rst.addEventListener('click', async () => {
        const cfg = getConfig();
        cfg.simOffsetDays = 0;
        Store.set(KEYS.config, cfg);
        await syncFromServer();
        toast('Tanggal simulasi dikembalikan ke hari ini.', 'info');
        render();
      });
    }

    root.querySelectorAll('[data-quota]').forEach(btn => {
      btn.addEventListener('click', () => {
        const d = DB.find('drivers', btn.dataset.quota);
        if (!d) return;
        const m = openModal('Ubah Batas Kuota Mingguan — ' + d.name, `
          <form id="q-form">
            <div class="form-group">
              <label for="q-limit">Maksimal Trip per Minggu</label>
              <input id="q-limit" type="number" min="1" max="50" required value="${d.weeklyLimit}">
            </div>
            <div class="modal-actions">
              <button type="button" class="btn btn-ghost" id="q-cancel">Batal</button>
              <button type="submit" class="btn btn-primary" id="q-save">Simpan</button>
            </div>
          </form>
        `);
        m.el.querySelector('#q-cancel').addEventListener('click', m.close);
        m.el.querySelector('#q-form').addEventListener('submit', async e => {
          e.preventDefault();
          const newLimit = Number(m.el.querySelector('#q-limit').value);
          const res = await admPost('admin_quota.php', { action: 'update_limit', driverId: d.id, weeklyLimit: newLimit });
          if (res) {
            m.close();
            toast('Batas kuota driver diperbarui.', 'success');
            render();
          }
        });
      });
    });
  }

  render();
};

/* =========================================================================
   5. MANAJEMEN RUTE (admin/routes.html -> api/admin_routes.php)
   ========================================================================= */
Pages['admin-routes'] = function () {
  const adm = requireAdmin(); if (!adm) return;
  const root = admRoot('routes-body'); if (!root) return;

  function openRouteModal(route) {
    const isEdit = !!route;
    const m = openModal(isEdit ? 'Edit Rute (' + route.id + ')' : 'Tambah Rute Baru', `
      <form id="rt-form">
        <div class="form-group">
          <label for="r-orig">Kota Asal</label>
          <input id="r-orig" type="text" required placeholder="Contoh: Malang" value="${esc(isEdit ? route.origin : '')}">
        </div>
        <div class="form-group">
          <label for="r-dest">Kota Tujuan</label>
          <input id="r-dest" type="text" required placeholder="Contoh: Surabaya" value="${esc(isEdit ? route.destination : '')}">
        </div>
        <div class="form-group">
          <label for="r-dist">Jarak (km)</label>
          <input id="r-dist" type="number" min="1" required value="${esc(isEdit ? route.distance : 100)}">
        </div>
        <div class="form-group">
          <label for="r-dur">Estimasi Durasi (menit)</label>
          <input id="r-dur" type="number" min="10" required value="${esc(isEdit ? route.duration : 150)}">
        </div>
        <div class="form-group">
          <label for="r-price">Harga Tiket per Kursi (Rp)</label>
          <input id="r-price" type="number" min="1000" step="1000" required value="${esc(isEdit ? route.price : 90000)}">
        </div>
        <div class="form-group">
          <label for="r-times">Jam Keberangkatan Default (pisahkan koma, format HH:MM)</label>
          <input id="r-times" type="text" required placeholder="06:00, 10:00, 16:00" value="${esc(isEdit ? (route.times || []).join(', ') : '07:00, 14:00')}">
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" id="r-cancel">Batal</button>
          <button type="submit" class="btn btn-primary" id="r-save">${isEdit ? 'Simpan Perubahan' : 'Tambah Rute'}</button>
        </div>
      </form>
    `);

    m.el.querySelector('#r-cancel').addEventListener('click', m.close);
    m.el.querySelector('#rt-form').addEventListener('submit', async e => {
      e.preventDefault();
      const btn = m.el.querySelector('#r-save');
      btn.disabled = true;

      const payload = {
        action: isEdit ? 'update' : 'create',
        origin: m.el.querySelector('#r-orig').value.trim(),
        destination: m.el.querySelector('#r-dest').value.trim(),
        distance: Number(m.el.querySelector('#r-dist').value),
        duration: Number(m.el.querySelector('#r-dur').value),
        price: Number(m.el.querySelector('#r-price').value),
        times: m.el.querySelector('#r-times').value
      };
      if (isEdit) payload.id = route.id;

      const res = await admPost('admin_routes.php', payload);
      if (res) {
        m.close();
        toast(isEdit ? 'Rute diperbarui.' : 'Rute baru ditambahkan.', 'success');
        render();
      } else {
        btn.disabled = false;
      }
    });
  }

  function render() {
    const routes = DB.all('routes');
    root.innerHTML = `
      <div class="page-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:1rem;margin-bottom:1rem;">
        <div>
          <h1>Manajemen Rute Perjalanan</h1>
          <p class="muted">Atur asal, tujuan, tarif, dan jam keberangkatan default.</p>
        </div>
        <button class="btn btn-primary" id="btn-add-rt">+ Tambah Rute</button>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Asal → Tujuan</th><th>Jarak</th><th>Durasi</th><th>Tarif</th><th>Jam Default</th><th>Aksi</th></tr>
            </thead>
            <tbody>
              ${routes.map(r => `<tr>
                <td><b>${esc(r.id)}</b></td>
                <td><b>${esc(r.origin)}</b> → <b>${esc(r.destination)}</b></td>
                <td>${r.distance} km</td>
                <td>${r.duration} menit</td>
                <td>${fmtRupiah(r.price)}</td>
                <td><span class="small">${esc((r.times || []).join(', '))}</span></td>
                <td>
                  <button class="btn btn-outline btn-sm" data-edit="${esc(r.id)}">Edit</button>
                  <button class="btn btn-danger btn-sm" data-del="${esc(r.id)}">Hapus</button>
                </td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    root.querySelector('#btn-add-rt').addEventListener('click', () => openRouteModal(null));
    root.querySelectorAll('[data-edit]').forEach(btn => {
      btn.addEventListener('click', () => {
        const r = DB.find('routes', btn.dataset.edit);
        if (r) openRouteModal(r);
      });
    });
    root.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const r = DB.find('routes', btn.dataset.del);
        if (!r) return;
        if (await confirmDialog(`Hapus rute "${r.origin} → ${r.destination}"?`, 'Ya, hapus', true)) {
          const res = await admPost('admin_routes.php', { action: 'delete', id: r.id });
          if (res) {
            toast('Rute berhasil dihapus.', 'success');
            render();
          }
        }
      });
    });
  }

  render();
};

/* =========================================================================
   6. MANAJEMEN JADWAL (admin/schedules.html -> api/admin_schedules.php)
   ========================================================================= */
Pages['admin-schedules'] = function () {
  const adm = requireAdmin(); if (!adm) return;
  const root = admRoot('schedules-body'); if (!root) return;

  let filterDate  = admTodayISO();
  let filterRoute = '';

  function openAssignModal(s) {
    const vehicles = DB.all('vehicles').filter(v => v.status === 'Aktif' || v.id === s.vehicleId);
    const drivers  = DB.all('drivers').filter(d => d.status === 'Aktif' || d.id === s.driverId);
    const r = DB.find('routes', s.routeId);

    const m = openModal('Atur Armada & Driver — ' + s.id, `
      <p class="muted small mb-2">${esc(routeLabel(r))} · ${esc(fmtDate(s.date))} pukul ${esc(s.time)}</p>
      <form id="asg-form">
        <div class="form-group">
          <label for="s-veh">Kendaraan</label>
          <select id="s-veh">
            <option value="">-- Belum Ditentukan (Fleksibel) --</option>
            ${vehicles.map(v => `<option value="${esc(v.id)}"${s.vehicleId === v.id ? ' selected' : ''}>${esc(v.name)} (${esc(v.plate)} · ${v.capacity} kursi)</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="s-drv">Driver</label>
          <select id="s-drv">
            <option value="">-- Belum Ditentukan (Fleksibel) --</option>
            ${drivers.map(d => `<option value="${esc(d.id)}"${s.driverId === d.id ? ' selected' : ''}>${esc(d.name)} (${esc(d.licenseType)})</option>`).join('')}
          </select>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" id="s-cancel">Batal</button>
          <button type="submit" class="btn btn-primary" id="s-save">Simpan Penugasan</button>
        </div>
      </form>
    `);

    m.el.querySelector('#s-cancel').addEventListener('click', m.close);
    m.el.querySelector('#asg-form').addEventListener('submit', async e => {
      e.preventDefault();
      const res = await admPost('admin_schedules.php', {
        action: 'assign',
        scheduleId: s.id,
        vehicleId: m.el.querySelector('#s-veh').value,
        driverId: m.el.querySelector('#s-drv').value
      });
      if (res) {
        m.close();
        toast('Penugasan jadwal diperbarui.', 'success');
        render();
      }
    });
  }

  function render() {
    const routes = DB.all('routes');
    const list = DB.all('schedules')
      .filter(s => (!filterDate || s.date === filterDate) && (!filterRoute || s.routeId === filterRoute))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));

    root.innerHTML = `
      <div class="page-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:1rem;margin-bottom:1rem;">
        <div>
          <h1>Jadwal Keberangkatan</h1>
          <p class="muted">Pantau jadwal harian dan penugasan armada serta driver.</p>
        </div>
      </div>

      <div class="card mb-3" style="display:flex;gap:.75rem;flex-wrap:wrap;align-items:center;">
        <input type="date" id="sc-date" value="${esc(filterDate)}" style="max-width:180px;">
        <select id="sc-route" style="max-width:240px;">
          <option value="">Semua Rute</option>
          ${routes.map(r => `<option value="${esc(r.id)}"${filterRoute === r.id ? ' selected' : ''}>${esc(routeLabel(r))}</option>`).join('')}
        </select>
        ${filterDate ? '<button class="btn btn-ghost btn-sm" id="sc-all-dates">Tampilkan Semua Tanggal</button>' : ''}
      </div>

      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Rute</th><th>Tanggal &amp; Jam</th><th>Kendaraan</th><th>Driver</th><th>Sisa Kursi</th><th>Aksi</th></tr>
            </thead>
            <tbody>
              ${list.length === 0
                ? '<tr><td colspan="7" class="center muted">Tidak ada jadwal pada filter ini.</td></tr>'
                : list.map(s => {
                    const r = DB.find('routes', s.routeId);
                    const v = s.vehicleId ? DB.find('vehicles', s.vehicleId) : null;
                    const d = s.driverId ? DB.find('drivers', s.driverId) : null;
                    return `<tr>
                      <td><b>${esc(s.id)}</b></td>
                      <td>${esc(routeLabel(r))}</td>
                      <td>${esc(fmtDate(s.date))} · <b>${esc(s.time)}</b></td>
                      <td>${v ? `${esc(v.name)} <span class="small muted">(${esc(v.plate)})</span>` : '<span class="muted small">Belum dikunci</span>'}</td>
                      <td>${d ? esc(d.name) : '<span class="muted small">Belum dikunci</span>'}</td>
                      <td>${s.availableSeats !== null && s.availableSeats !== undefined ? `${s.availableSeats} kursi` : '-'}</td>
                      <td><button class="btn btn-outline btn-sm" data-assign="${esc(s.id)}">Atur Armada/Driver</button></td>
                    </tr>`;
                  }).join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    root.querySelector('#sc-date').addEventListener('change', e => { filterDate = e.target.value; render(); });
    root.querySelector('#sc-route').addEventListener('change', e => { filterRoute = e.target.value; render(); });
    const allBtn = root.querySelector('#sc-all-dates');
    if (allBtn) allBtn.addEventListener('click', () => { filterDate = ''; render(); });

    root.querySelectorAll('[data-assign]').forEach(btn => {
      btn.addEventListener('click', () => {
        const s = DB.find('schedules', btn.dataset.assign);
        if (s) openAssignModal(s);
      });
    });
  }

  render();
};

/* =========================================================================
   7. DAFTAR BOOKING (admin/bookings.html -> api/bookings.php)
   ========================================================================= */
Pages['admin-bookings'] = function () {
  const adm = requireAdmin(); if (!adm) return;
  const root = admRoot('bookings-body'); if (!root) return;

  let filterStatus = '';
  let searchQuery  = '';

  function render() {
    const list = DB.all('bookings')
      .filter(b => {
        if (filterStatus && b.status !== filterStatus) return false;
        if (searchQuery) {
          const u = DB.find('users', b.userId);
          const q = searchQuery.toLowerCase();
          const hay = `${b.id} ${b.code} ${u ? u.name : ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => String(b.bookingDate).localeCompare(String(a.bookingDate)));

    root.innerHTML = `
      <div class="page-head" style="margin-bottom:1rem;">
        <h1>Manajemen Booking Penumpang</h1>
        <p class="muted">Pantau seluruh transaksi pemesanan tiket dan rincian kursi penumpang.</p>
      </div>

      <div class="card mb-3" style="display:flex;gap:.75rem;flex-wrap:wrap;align-items:center;">
        <input type="text" id="bk-search" placeholder="Cari kode booking atau pemesan..." value="${esc(searchQuery)}" style="max-width:260px;">
        <select id="bk-filter" style="max-width:220px;">
          <option value="">Semua Status Booking</option>
          ${['Menunggu Pembayaran', 'Menunggu Verifikasi', 'Dikonfirmasi', 'Dibatalkan'].map(st => `<option value="${st}"${filterStatus === st ? ' selected' : ''}>${st}</option>`).join('')}
        </select>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Kode</th><th>Pemesan</th><th>Rute &amp; Jadwal</th><th>Kursi</th><th>Total</th><th>Status</th><th>Aksi</th></tr>
            </thead>
            <tbody>
              ${list.length === 0
                ? '<tr><td colspan="7" class="center muted">Tidak ada data booking.</td></tr>'
                : list.map(b => {
                    const u = DB.find('users', b.userId);
                    const r = DB.find('routes', b.routeId);
                    const s = DB.find('schedules', b.scheduleId);
                    return `<tr>
                      <td><b>${esc(b.code)}</b><br><span class="small muted">${esc(fmtDateTime(b.bookingDate))}</span></td>
                      <td>${esc(u ? u.name : '-')}<br><span class="small muted">${esc(u ? u.phone : '')}</span></td>
                      <td>${esc(routeLabel(r))}<br><span class="small muted">${s ? esc(fmtDate(s.date)) + ' ' + esc(s.time) : '-'}</span></td>
                      <td>${b.passengers.map(p => esc(p.seat)).join(', ')} (${b.passengers.length})</td>
                      <td>${fmtRupiah(b.totalPrice)}</td>
                      <td>${badge(b.status)}<br>${badge(b.paymentStatus)}</td>
                      <td>
                        <button class="btn btn-ghost btn-sm" data-detail="${esc(b.id)}">Detail</button>
                        ${b.status !== 'Dibatalkan' ? `<button class="btn btn-danger btn-sm" data-cancel="${esc(b.id)}">Batalkan</button>` : ''}
                      </td>
                    </tr>`;
                  }).join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    root.querySelector('#bk-search').addEventListener('input', e => { searchQuery = e.target.value; render(); });
    root.querySelector('#bk-filter').addEventListener('change', e => { filterStatus = e.target.value; render(); });

    root.querySelectorAll('[data-detail]').forEach(btn => {
      btn.addEventListener('click', () => {
        const b = DB.find('bookings', btn.dataset.detail);
        if (b && typeof bookingDetailHTML === 'function') {
          openModal('Detail Booking ' + b.code, bookingDetailHTML(b), { wide: true });
        }
      });
    });

    root.querySelectorAll('[data-cancel]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const b = DB.find('bookings', btn.dataset.cancel);
        if (!b) return;
        if (await confirmDialog(`Batalkan booking ${b.code}? Kursi akan otomatis dilepas kembali.`, 'Ya, batalkan', true)) {
          const res = await admPost('bookings.php', { action: 'cancel', bookingId: b.id });
          if (res) {
            toast('Booking berhasil dibatalkan.', 'success');
            render();
          }
        }
      });
    });
  }

  render();
};

/* =========================================================================
   8. VERIFIKASI PEMBAYARAN (admin/payments.html -> api/payments.php)
   ========================================================================= */
Pages['admin-payments'] = function () {
  const adm = requireAdmin(); if (!adm) return;
  const root = admRoot('payments-body'); if (!root) return;

  let filterStatus = '';

  function render() {
    const list = DB.all('payments')
      .filter(p => !filterStatus || p.status === filterStatus)
      .sort((a, b) => {
        if (a.status === 'Pending' && b.status !== 'Pending') return -1;
        if (a.status !== 'Pending' && b.status === 'Pending') return 1;
        return String(b.date).localeCompare(String(a.date));
      });

    root.innerHTML = `
      <div class="page-head" style="margin-bottom:1rem;">
        <h1>Verifikasi Pembayaran</h1>
        <p class="muted">Setujui atau tolak pembayaran Transfer Bank. Pembayaran QRIS &amp; E-Wallet terverifikasi otomatis.</p>
      </div>

      <div class="card mb-3" style="display:flex;gap:.75rem;flex-wrap:wrap;align-items:center;">
        <select id="pay-filter" style="max-width:220px;">
          <option value="">Semua Status Pembayaran</option>
          ${['Pending', 'Berhasil', 'Gagal', 'Dikembalikan'].map(st => `<option value="${st}"${filterStatus === st ? ' selected' : ''}>${st}</option>`).join('')}
        </select>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>ID Bayar</th><th>Booking</th><th>Metode</th><th>Nominal</th><th>Waktu Bayar</th><th>Status</th><th>Verifikator</th><th>Aksi</th></tr>
            </thead>
            <tbody>
              ${list.length === 0
                ? '<tr><td colspan="8" class="center muted">Belum ada data pembayaran.</td></tr>'
                : list.map(p => {
                    const b = DB.find('bookings', p.bookingId);
                    const u = b ? DB.find('users', b.userId) : null;
                    return `<tr>
                      <td><b>${esc(p.id)}</b></td>
                      <td>
                        <b>${esc(b ? b.code : p.bookingId)}</b>
                        <br><span class="small muted">${esc(u ? u.name : '-')}</span>
                      </td>
                      <td>${esc(p.method)}<br><span class="small muted">${esc(p.provider)}</span></td>
                      <td><b>${fmtRupiah(p.amount)}</b></td>
                      <td>${esc(fmtDateTime(p.date))}</td>
                      <td>${badge(p.status)}${p.note ? `<br><span class="small muted">${esc(p.note)}</span>` : ''}</td>
                      <td>${esc(p.verifiedBy || '-')}</td>
                      <td>
                        ${b ? `<button class="btn btn-ghost btn-sm" data-detail="${esc(b.id)}">Booking</button>` : ''}
                        ${p.status === 'Pending'
                          ? `<button class="btn btn-primary btn-sm" data-approve="${esc(p.id)}">Setujui</button>
                             <button class="btn btn-danger btn-sm" data-reject="${esc(p.id)}">Tolak</button>`
                          : ''
                        }
                      </td>
                    </tr>`;
                  }).join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    root.querySelector('#pay-filter').addEventListener('change', e => { filterStatus = e.target.value; render(); });

    root.querySelectorAll('[data-detail]').forEach(btn => {
      btn.addEventListener('click', () => {
        const b = DB.find('bookings', btn.dataset.detail);
        if (b && typeof bookingDetailHTML === 'function') {
          openModal('Detail Booking ' + b.code, bookingDetailHTML(b), { wide: true });
        }
      });
    });

    root.querySelectorAll('[data-approve]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const pid = btn.dataset.approve;
        if (await confirmDialog('Setujui pembayaran ' + pid + '? E-Ticket akan otomatis diterbitkan.', 'Ya, setujui', false)) {
          const res = await admPost('payments.php', {
            action: 'verify',
            paymentId: pid,
            approve: true,
            adminId: adm.id
          });
          if (res) {
            toast('Pembayaran disetujui & E-Ticket diterbitkan.', 'success');
            render();
          }
        }
      });
    });

    root.querySelectorAll('[data-reject]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const pid = btn.dataset.reject;
        if (await confirmDialog('Tolak pembayaran ' + pid + '?', 'Ya, tolak', true)) {
          const res = await admPost('payments.php', {
            action: 'verify',
            paymentId: pid,
            approve: false,
            adminId: adm.id
          });
          if (res) {
            toast('Pembayaran ditolak.', 'info');
            render();
          }
        }
      });
    });
  }

  render();
};