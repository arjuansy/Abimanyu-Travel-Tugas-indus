<?php
// C:\xampp\htdocs\abimanyu-travel\api\login.php
require 'koneksi.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'Metode request harus POST.']);
    exit;
}

$input      = json_decode(file_get_contents('php://input'), true);
$identifier = trim($input['identifier'] ?? '');
$password   = $input['password'] ?? '';
$role       = $input['role'] ?? 'Passenger'; // 'Passenger' atau 'Admin'

if ($identifier === '' || $password === '') {
    echo json_encode([
        'ok'    => false,
        'error' => ($role === 'Admin')
            ? 'Username dan password wajib diisi.'
            : 'Email/username dan password wajib diisi.'
    ]);
    exit;
}

$idLower = strtolower($identifier);

// =========================================================================
// 1. LOGIN ADMIN (Dipanggil dari admin/login.html)
// =========================================================================
if ($role === 'Admin') {
    $stmt = mysqli_prepare($conn, "
        SELECT admin_id AS id, name, username, email, phone, password
        FROM admin
        WHERE LOWER(email) = ? OR LOWER(username) = ?
        LIMIT 1
    ");
    mysqli_stmt_bind_param($stmt, 'ss', $idLower, $idLower);
    mysqli_stmt_execute($stmt);
    $res  = mysqli_stmt_get_result($stmt);
    $user = mysqli_fetch_assoc($res);

    // Mendukung password plain-text (data seed) maupun password_hash()
    $validPass = $user && ($password === $user['password'] || password_verify($password, $user['password']));

    if (!$validPass) {
        echo json_encode(['ok' => false, 'error' => 'Username atau password admin salah.']);
        exit;
    }

    unset($user['password']);
    $user['role'] = 'Admin';

    echo json_encode(['ok' => true, 'user' => $user]);
    exit;
}

// =========================================================================
// 2. LOGIN PENUMPANG (Dipanggil dari login.html)
// =========================================================================
$stmt = mysqli_prepare($conn, "
    SELECT passenger_id AS id, name, username, email, phone, password
    FROM passenger
    WHERE LOWER(email) = ? OR LOWER(username) = ?
    LIMIT 1
");
mysqli_stmt_bind_param($stmt, 'ss', $idLower, $idLower);
mysqli_stmt_execute($stmt);
$res  = mysqli_stmt_get_result($stmt);
$user = mysqli_fetch_assoc($res);

if ($user) {
    $validPass = ($password === $user['password'] || password_verify($password, $user['password']));
    if (!$validPass) {
        echo json_encode(['ok' => false, 'error' => 'Email/username atau password salah.']);
        exit;
    }

    unset($user['password']);
    $user['role'] = 'Passenger';

    echo json_encode(['ok' => true, 'user' => $user]);
    exit;
}

// Cek apakah akun tersebut ternyata milik Admin yang salah masuk lewat form pelanggan
$stmtAdm = mysqli_prepare($conn, "
    SELECT admin_id, password
    FROM admin
    WHERE LOWER(email) = ? OR LOWER(username) = ?
    LIMIT 1
");
mysqli_stmt_bind_param($stmtAdm, 'ss', $idLower, $idLower);
mysqli_stmt_execute($stmtAdm);
$resAdm = mysqli_stmt_get_result($stmtAdm);
$adm    = mysqli_fetch_assoc($resAdm);

if ($adm && ($password === $adm['password'] || password_verify($password, $adm['password']))) {
    echo json_encode(['ok' => false, 'error' => 'Akun admin masuk lewat halaman Login Admin.']);
    exit;
}

echo json_encode(['ok' => false, 'error' => 'Email/username atau password salah.']);
?>