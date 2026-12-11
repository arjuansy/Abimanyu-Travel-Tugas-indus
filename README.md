# Abimanyu's Travel System

## Menjalankan dengan XAMPP

1. Di XAMPP Control Panel, jalankan **Apache** dan **MySQL**.
2. Buka `http://localhost/abimanyu-travel/` di browser. Jangan membuka `index.html` dengan klik dua kali.
3. Uji koneksi PHP ke database dengan membuka `http://localhost/abimanyu-travel/api/koneksi.php`. Jika berhasil, halaman menampilkan JSON dengan `"ok": true`.

Pengaturan koneksi database berada di `api/koneksi.php`. Saat ini nilainya adalah host `127.0.0.1`, port `3307`, user `root`, password kosong, dan database `db_abimanyu_travel`. Sesuaikan jika pengaturan MySQL XAMPP berbeda.

> Endpoint di atas hanya menguji koneksi. Fitur aplikasi saat ini masih menyimpan data di LocalStorage browser, belum membaca atau menulis ke tabel MySQL. Agar data login, booking, pembayaran, dan admin tersimpan di database, aplikasi perlu API PHP dan perubahan pada kode frontend.

Akun demo
- Admin (buka admin/login.html atau tautan "Login Admin" di footer): admin / admin123
- Penumpang: dewi@example.com / dewi123, rizky@example.com / rizky123

Data demo saat ini tersimpan di LocalStorage. Untuk mengembalikan data awal, hapus data situs (site data) di browser.
Reset kuota mingguan default: Senin 00.00, bisa diubah di admin > Kuota Driver (ada tombol simulasi "Majukan 1 minggu").
