<?php
// C:\xampp\htdocs\abimanyu-travel\api\register.php
require 'koneksi.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'Metode request harus POST.']);
    exit;
}

$input    = json_decode(file_get_contents('php://input'), true);
$name     = trim($input['name'] ?? '');
$email    = trim($input['email'] ?? '');
$phone    = preg_replace('/[\s-]/', '', trim($input['phone'] ?? ''));
$password = $input['password'] ?? '';
$confirm  = $input['confirm'] ?? null;

// =========================================================================
// 1. VALIDASI INPUT (Menyesuaikan aturan validasi pada auth.js)
// =========================================================================
if (mb_strlen($name) < 3) {
    echo json_encode(['ok' => false, 'field' => 'name', 'error' => 'Nama minimal 3 karakter.']);
    exit;
}

if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
    echo json_encode(['ok' => false, 'field' => 'email', 'error' => 'Format email tidak valid.']);
    exit;
}

if (!preg_match('/^(\+62|62|0)8\d{7,12}$/', $phone)) {
    echo json_encode(['ok' => false, 'field' => 'phone', 'error' => 'Nomor telepon tidak valid (contoh 081234567890).']);
    exit;
}

if (strlen($password) < 6) {
    echo json_encode(['ok' => false, 'field' => 'password', 'error' => 'Password minimal 6 karakter.']);
    exit;
}

if ($confirm !== null && $password !== $confirm) {
    echo json_encode(['ok' => false, 'field' => 'confirm', 'error' => 'Konfirmasi password tidak sama.']);
    exit;
}

$emailLower = strtolower($email);

// =========================================================================
// 2. CEK DUPLIKASI EMAIL (Di tabel passenger maupun admin)
// =========================================================================
$stmtCheck = mysqli_prepare($conn, "
    SELECT email FROM passenger WHERE LOWER(email) = ?
    UNION ALL
    SELECT email FROM admin WHERE LOWER(email) = ?
    LIMIT 1
");
mysqli_stmt_bind_param($stmtCheck, 'ss', $emailLower, $emailLower);
mysqli_stmt_execute($stmtCheck);
$resCheck = mysqli_stmt_get_result($stmtCheck);

if (mysqli_fetch_assoc($resCheck)) {
    echo json_encode(['ok' => false, 'field' => 'email', 'error' => 'Email sudah terdaftar. Silakan login.']);
    exit;
}

// =========================================================================
// 3. BUAT USERNAME UNIK & PASSENGER_ID OTOMATIS (U4, U5, ...)
// =========================================================================
$baseUsername = strtolower(explode('@', $emailLower)[0]);
$username     = $baseUsername;

while (true) {
    $stmtUser = mysqli_prepare($conn, "
        SELECT username FROM passenger WHERE LOWER(username) = ?
        UNION ALL
        SELECT username FROM admin WHERE LOWER(username) = ?
        LIMIT 1
    ");
    mysqli_stmt_bind_param($stmtUser, 'ss', $username, $username);
    mysqli_stmt_execute($stmtUser);
    $resUser = mysqli_stmt_get_result($stmtUser);

    if (!mysqli_fetch_assoc($resUser)) {
        break; // Username tersedia
    }
    $username = $baseUsername . rand(10, 99);
}

// Cari nomor urut tertinggi dari tabel passenger dan admin agar tidak bentrok
$qMax = mysqli_query($conn, "
    SELECT MAX(CAST(SUBSTRING(id, 2) AS UNSIGNED)) AS max_id
    FROM (
        SELECT passenger_id AS id FROM passenger
        UNION ALL
        SELECT admin_id AS id FROM admin
    ) AS all_users
");
$rowMax  = mysqli_fetch_assoc($qMax);
$nextNum = ((int)($rowMax['max_id'] ?? 0)) + 1;
$newId   = 'U' . $nextNum;

// Enkripsi password (sudah kompatibel dengan password_verify di login.php)
$hashedPassword = password_hash($password, PASSWORD_DEFAULT);

// =========================================================================
// 4. SIMPAN DATA PENUMPANG BARU KE DATABASE
// =========================================================================
$stmtInsert = mysqli_prepare($conn, "
    INSERT INTO passenger (passenger_id, name, username, email, phone, password)
    VALUES (?, ?, ?, ?, ?, ?)
");
mysqli_stmt_bind_param($stmtInsert, 'ssssss', $newId, $name, $username, $emailLower, $phone, $hashedPassword);

if (mysqli_stmt_execute($stmtInsert)) {
    echo json_encode([
        'ok'   => true,
        'user' => [
            'id'       => $newId,
            'name'     => $name,
            'username' => $username,
            'email'    => $emailLower,
            'phone'    => $phone,
            'role'     => 'Passenger'
        ]
    ]);
} else {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'Gagal menyimpan data registrasi ke database.']);
}
?>