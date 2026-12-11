<?php
// C:\xampp\htdocs\abimanyu-travel\api\admin_drivers.php
date_default_timezone_set('Asia/Jakarta');
require 'koneksi.php';

$method = $_SERVER['REQUEST_METHOD'];

// =========================================================================
// GET: Ambil daftar seluruh driver
// =========================================================================
if ($method === 'GET') {
    $drivers = [];
    $q = mysqli_query($conn, "SELECT * FROM driver ORDER BY CAST(SUBSTRING(driver_id, 2) AS UNSIGNED) ASC");
    while ($d = mysqli_fetch_assoc($q)) {
        $drivers[] = [
            'id'          => $d['driver_id'],
            'name'        => $d['name'],
            'phone'       => $d['phone'],
            'licenseType' => $d['license_type'],
            'licenseNo'   => $d['license_no'],
            'licenseExp'  => $d['license_exp'],
            'experience'  => (int)$d['experience'],
            'rating'      => (float)$d['rating'],
            'weeklyLimit' => (int)$d['trip_quota'],
            'status'      => $d['status']
        ];
    }
    echo json_encode(['ok' => true, 'drivers' => $drivers]);
    exit;
}

if ($method !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'Metode request harus GET atau POST.']);
    exit;
}

$input  = json_decode(file_get_contents('php://input'), true) ?: [];
$action = trim($input['action'] ?? '');

// =========================================================================
// 1. ACTION: CREATE (Tambah driver baru)
// =========================================================================
if ($action === 'create') {
    $name        = trim($input['name'] ?? '');
    $phone       = preg_replace('/[\s-]/', '', trim($input['phone'] ?? ''));
    $licenseType = trim($input['licenseType'] ?? 'SIM A Umum');
    $licenseNo   = strtoupper(trim($input['licenseNo'] ?? ''));
    $licenseExp  = trim($input['licenseExp'] ?? '');
    $experience  = (int)($input['experience'] ?? 0);
    $rating      = (float)($input['rating'] ?? 4.8);
    $weeklyLimit = (int)($input['weeklyLimit'] ?? 10);
    $status      = trim($input['status'] ?? 'Aktif');

    if ($name === '' || $phone === '' || $licenseNo === '' || $licenseExp === '') {
        echo json_encode(['ok' => false, 'error' => 'Nama, telepon, nomor SIM, dan masa berlaku SIM wajib diisi.']);
        exit;
    }
    if ($experience < 0 || $experience > 60) {
        echo json_encode(['ok' => false, 'error' => 'Pengalaman mengemudi tidak valid.']);
        exit;
    }
    if ($rating < 1.0 || $rating > 5.0) {
        echo json_encode(['ok' => false, 'error' => 'Rating harus bernilai antara 1.0 sampai 5.0.']);
        exit;
    }
    if ($weeklyLimit < 1 || $weeklyLimit > 50) {
        echo json_encode(['ok' => false, 'error' => 'Batas kuota mingguan harus antara 1 sampai 50 trip.']);
        exit;
    }
    if (!in_array($status, ['Aktif', 'Cuti', 'Nonaktif'], true)) {
        $status = 'Aktif';
    }

    // Cek duplikasi nomor SIM
    $licNormalized = str_replace([' ', '-'], '', $licenseNo);
    $stmtChk = mysqli_prepare($conn, "
        SELECT driver_id FROM driver
        WHERE UPPER(REPLACE(REPLACE(license_no, ' ', ''), '-', '')) = ?
        LIMIT 1
    ");
    mysqli_stmt_bind_param($stmtChk, 's', $licNormalized);
    mysqli_stmt_execute($stmtChk);
    if (mysqli_fetch_assoc(mysqli_stmt_get_result($stmtChk))) {
        echo json_encode(['ok' => false, 'error' => 'Nomor SIM ' . $licenseNo . ' sudah terdaftar pada driver lain.']);
        exit;
    }

    // Generate driver_id baru (D8, D9, ...)
    $qMax   = mysqli_query($conn, "SELECT MAX(CAST(SUBSTRING(driver_id, 2) AS UNSIGNED)) AS max_id FROM driver");
    $nextNo = ((int)(mysqli_fetch_assoc($qMax)['max_id'] ?? 0)) + 1;
    $newId  = 'D' . $nextNo;

    $stmtIns = mysqli_prepare($conn, "
        INSERT INTO driver (driver_id, name, phone, license_type, license_no, license_exp, experience, rating, trip_quota, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ");
    mysqli_stmt_bind_param($stmtIns, 'ssssssidis', $newId, $name, $phone, $licenseType, $licenseNo, $licenseExp, $experience, $rating, $weeklyLimit, $status);

    if (mysqli_stmt_execute($stmtIns)) {
        echo json_encode([
            'ok'     => true,
            'driver' => [
                'id'          => $newId,
                'name'        => $name,
                'phone'       => $phone,
                'licenseType' => $licenseType,
                'licenseNo'   => $licenseNo,
                'licenseExp'  => $licenseExp,
                'experience'  => $experience,
                'rating'      => $rating,
                'weeklyLimit' => $weeklyLimit,
                'status'      => $status
            ]
        ]);
    } else {
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal menyimpan data driver ke database.']);
    }
    exit;
}

// =========================================================================
// 2. ACTION: UPDATE (Ubah data driver)
// =========================================================================
if ($action === 'update') {
    $id          = trim($input['id'] ?? '');
    $name        = trim($input['name'] ?? '');
    $phone       = preg_replace('/[\s-]/', '', trim($input['phone'] ?? ''));
    $licenseType = trim($input['licenseType'] ?? 'SIM A Umum');
    $licenseNo   = strtoupper(trim($input['licenseNo'] ?? ''));
    $licenseExp  = trim($input['licenseExp'] ?? '');
    $experience  = (int)($input['experience'] ?? 0);
    $rating      = (float)($input['rating'] ?? 4.8);
    $weeklyLimit = (int)($input['weeklyLimit'] ?? 10);
    $status      = trim($input['status'] ?? 'Aktif');

    if ($id === '' || $name === '' || $phone === '' || $licenseNo === '' || $licenseExp === '') {
        echo json_encode(['ok' => false, 'error' => 'Data driver belum lengkap.']);
        exit;
    }
    if ($rating < 1.0 || $rating > 5.0 || $weeklyLimit < 1 || $weeklyLimit > 50) {
        echo json_encode(['ok' => false, 'error' => 'Nilai rating atau kuota mingguan tidak valid.']);
        exit;
    }
    if (!in_array($status, ['Aktif', 'Cuti', 'Nonaktif'], true)) {
        echo json_encode(['ok' => false, 'error' => 'Status driver tidak valid.']);
        exit;
    }

    // Pastikan driver ada
    $stmtOld = mysqli_prepare($conn, "SELECT driver_id FROM driver WHERE driver_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtOld, 's', $id);
    mysqli_stmt_execute($stmtOld);
    if (!mysqli_fetch_assoc(mysqli_stmt_get_result($stmtOld))) {
        echo json_encode(['ok' => false, 'error' => 'Driver tidak ditemukan.']);
        exit;
    }

    // Cek duplikasi nomor SIM dengan driver lain
    $licNormalized = str_replace([' ', '-'], '', $licenseNo);
    $stmtChk = mysqli_prepare($conn, "
        SELECT driver_id FROM driver
        WHERE UPPER(REPLACE(REPLACE(license_no, ' ', ''), '-', '')) = ? AND driver_id != ?
        LIMIT 1
    ");
    mysqli_stmt_bind_param($stmtChk, 'ss', $licNormalized, $id);
    mysqli_stmt_execute($stmtChk);
    if (mysqli_fetch_assoc(mysqli_stmt_get_result($stmtChk))) {
        echo json_encode(['ok' => false, 'error' => 'Nomor SIM ' . $licenseNo . ' sudah dipakai driver lain.']);
        exit;
    }

    // Cegah ubah status ke Cuti/Nonaktif jika masih ada booking aktif mendatang
    if ($status !== 'Aktif') {
        $stmtActB = mysqli_prepare($conn, "
            SELECT COUNT(*) AS total
            FROM booking b
            JOIN schedule sc ON b.schedule_id = sc.schedule_id
            WHERE sc.driver_id = ?
              AND b.status IN ('Menunggu Pembayaran', 'Menunggu Verifikasi', 'Dikonfirmasi')
              AND sc.departure_date >= CURDATE()
        ");
        mysqli_stmt_bind_param($stmtActB, 's', $id);
        mysqli_stmt_execute($stmtActB);
        $activeBookings = (int)(mysqli_fetch_assoc(mysqli_stmt_get_result($stmtActB))['total'] ?? 0);

        if ($activeBookings > 0) {
            echo json_encode([
                'ok'    => false,
                'error' => 'Driver masih bertugas pada ' . $activeBookings . ' booking aktif. Pindahkan jadwal terlebih dahulu.'
            ]);
            exit;
        }
    }

    $stmtUpd = mysqli_prepare($conn, "
        UPDATE driver
        SET name = ?, phone = ?, license_type = ?, license_no = ?, license_exp = ?, experience = ?, rating = ?, trip_quota = ?, status = ?
        WHERE driver_id = ?
    ");
    mysqli_stmt_bind_param($stmtUpd, 'sssssidiss', $name, $phone, $licenseType, $licenseNo, $licenseExp, $experience, $rating, $weeklyLimit, $status, $id);

    if (mysqli_stmt_execute($stmtUpd)) {
        echo json_encode(['ok' => true]);
    } else {
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal memperbarui data driver.']);
    }
    exit;
}

// =========================================================================
// 3. ACTION: DELETE (Hapus driver jika tidak terikat jadwal)
// =========================================================================
if ($action === 'delete') {
    $id = trim($input['id'] ?? '');
    if ($id === '') {
        echo json_encode(['ok' => false, 'error' => 'ID driver tidak valid.']);
        exit;
    }

    $stmtSched = mysqli_prepare($conn, "SELECT COUNT(*) AS cnt FROM schedule WHERE driver_id = ?");
    mysqli_stmt_bind_param($stmtSched, 's', $id);
    mysqli_stmt_execute($stmtSched);
    $schedCount = (int)(mysqli_fetch_assoc(mysqli_stmt_get_result($stmtSched))['cnt'] ?? 0);

    if ($schedCount > 0) {
        echo json_encode([
            'ok'    => false,
            'error' => 'Driver tidak dapat dihapus karena masih terpasang pada ' . $schedCount . ' jadwal. Lepas dari jadwal terlebih dahulu atau ubah status menjadi Nonaktif.'
        ]);
        exit;
    }

    mysqli_begin_transaction($conn);
    try {
        $stmtDelQ = mysqli_prepare($conn, "DELETE FROM driver_quota_usage WHERE driver_id = ?");
        mysqli_stmt_bind_param($stmtDelQ, 's', $id);
        mysqli_stmt_execute($stmtDelQ);

        $stmtDelD = mysqli_prepare($conn, "DELETE FROM driver WHERE driver_id = ?");
        mysqli_stmt_bind_param($stmtDelD, 's', $id);
        mysqli_stmt_execute($stmtDelD);

        mysqli_commit($conn);
        echo json_encode(['ok' => true]);
    } catch (Exception $e) {
        mysqli_rollback($conn);
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal menghapus driver: ' . $e->getMessage()]);
    }
    exit;
}

echo json_encode(['ok' => false, 'error' => 'Aksi tidak dikenali.']);
?>