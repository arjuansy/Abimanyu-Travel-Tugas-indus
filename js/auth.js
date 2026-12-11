'use strict';
/* ==========================================================
   auth.js — login, registrasi, sesi (terhubung ke PHP & MySQL)
   ========================================================== */

function currentUser() {
  const id = Store.get(KEYS.session, null);
  const u = id ? DB.find('users', id) : null;
  return u && u.role === 'Passenger' ? u : null;
}

function currentAdmin() {
  const id = Store.get(KEYS.adminSession, null);
  const u = id ? DB.find('users', id) : null;
  return u && u.role === 'Admin' ? u : null;
}

function requirePassenger() {
  const u = currentUser();
  if (!u) {
    const next = (location.pathname.split('/').pop() || 'index.html') + location.search;
    location.replace('login.html?next=' + encodeURIComponent(next));
    return null;
  }
  return u;
}

function requireAdmin() {
  const u = currentAdmin();
  if (!u) {
    location.replace('login.html');
    return null;
  }
  return u;
}

function safeNext(n) {
  return /^[a-z0-9\-]+\.html(\?[\w=&%.\-]*)?$/i.test(n || '') ? n : 'index.html';
}

function showFormError(msg) {
  const b = $('form-error');
  if (!b) return;
  b.textContent = msg;
  b.classList.remove('hidden');
}

function setInvalid(ids) {
  ids.forEach(id => $(id) && $(id).classList.add('invalid'));
}

function clearInvalid() {
  document.querySelectorAll('.invalid').forEach(x => x.classList.remove('invalid'));
}

/* ---------- 1. Login Penumpang (login.html -> api/login.php) ---------- */
Pages.login = function () {
  if (currentUser()) { go(safeNext(qs('next'))); return; }
  const email = qs('email');
  if (email) $('identifier').value = email;
  if (qs('registered')) {
    const ok = $('form-ok');
    ok.textContent = 'Akun berhasil dibuat. Silakan login.';
    ok.classList.remove('hidden');
  }

  $('login-form').addEventListener('submit', async e => {
    e.preventDefault();
    clearInvalid();
    $('form-error').classList.add('hidden');

    const id = $('identifier').value.trim();
    const pw = $('password').value;
    if (!id || !pw) {
      setInvalid([!id ? 'identifier' : 'password']);
      showFormError('Email/username dan password wajib diisi.');
      return;
    }

    try {
      const response = await fetch('api/login.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: id,
          password: pw,
          role: 'Passenger'
        })
      });
      const res = await response.json();

      if (!res.ok) {
        setInvalid(['identifier', 'password']);
        showFormError(res.error || 'Email/username atau password salah.');
        return;
      }

      // Pastikan data user dari MySQL tercatat di cache lokal sesi
      if (!DB.find('users', res.user.id)) {
        DB.insert('users', res.user);
      }
      Store.set(KEYS.session, res.user.id);

      toast('Selamat datang, ' + res.user.name + '!', 'success');
      setTimeout(() => go(safeNext(qs('next'))), 500);
    } catch (err) {
      console.error('Error fetch login:', err);
      showFormError('Gagal terhubung ke server XAMPP.');
    }
  });
};

/* ---------- 2. Registrasi Penumpang (register.html -> api/register.php) ---------- */
Pages.register = function () {
  if (currentUser()) { go('index.html'); return; }

  $('register-form').addEventListener('submit', async e => {
    e.preventDefault();
    clearInvalid();
    $('form-error').classList.add('hidden');

    const name  = $('name').value.trim();
    const email = $('email').value.trim();
    const phone = $('phone').value.replace(/[\s-]/g, '');
    const pw    = $('password').value;
    const pw2   = $('confirm').value;

    const bad = [];
    if (name.length < 3) bad.push(['name', 'Nama minimal 3 karakter.']);
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) bad.push(['email', 'Format email tidak valid.']);
    else if (!/^(\+62|62|0)8\d{7,12}$/.test(phone)) bad.push(['phone', 'Nomor telepon tidak valid (contoh 081234567890).']);
    else if (pw.length < 6) bad.push(['password', 'Password minimal 6 karakter.']);
    else if (pw !== pw2) bad.push(['confirm', 'Konfirmasi password tidak sama.']);

    if (bad.length) {
      setInvalid([bad[0][0]]);
      showFormError(bad[0][1]);
      return;
    }

    try {
      const response = await fetch('api/register.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name,
          email: email,
          phone: phone,
          password: pw,
          confirm: pw2
        })
      });
      const res = await response.json();

      if (!res.ok) {
        if (res.field) setInvalid([res.field]);
        showFormError(res.error || 'Registrasi gagal.');
        return;
      }

      toast('Registrasi berhasil disimpan ke database.', 'success');
      setTimeout(() => go('login.html?registered=1&email=' + encodeURIComponent(email)), 600);
    } catch (err) {
      console.error('Error fetch register:', err);
      showFormError('Gagal terhubung ke server XAMPP.');
    }
  });
};

/* ---------- 3. Login Admin (admin/login.html -> ../api/login.php) ---------- */
Pages['admin-login'] = function () {
  if (currentAdmin()) { go('dashboard.html'); return; }

  $('admin-login-form').addEventListener('submit', async e => {
    e.preventDefault();
    clearInvalid();
    $('form-error').classList.add('hidden');

    const id = $('identifier').value.trim();
    const pw = $('password').value;
    if (!id || !pw) {
      showFormError('Username dan password wajib diisi.');
      return;
    }

    try {
      const response = await fetch('../api/login.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: id,
          password: pw,
          role: 'Admin'
        })
      });
      const res = await response.json();

      if (!res.ok) {
        setInvalid(['identifier', 'password']);
        showFormError(res.error || 'Username atau password admin salah.');
        return;
      }

      if (!DB.find('users', res.user.id)) {
        DB.insert('users', res.user);
      }
      Store.set(KEYS.adminSession, res.user.id);
      go('dashboard.html');
    } catch (err) {
      console.error('Error fetch admin login:', err);
      showFormError('Gagal terhubung ke server XAMPP.');
    }
  });
};