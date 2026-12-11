<?php
// C:\xampp\htdocs\abimanyu-travel\api\admin_routes.php
date_default_timezone_set('Asia/Jakarta');
require 'koneksi.php';

$method = $_SERVER['REQUEST_METHOD'];

// =========================================================================
// HELPER: Validasi & normalisasi daftar jam keberangkatan (HH:MM)
// =========================================================================
function parseDefaultTimes($raw) {
    if (is_array($raw)) {
        $items = $raw;
    } else {
        $items = explode(',', (string)$raw);
    }

    $valid = [];
    foreach ($items as $item) {
        $t = trim($item);
        if ($t === '') continue;
        if (!preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $t)) {
            return ['ok' => false, 'error' => 'Format jam "' . $t . '" tidak valid. Gunakan format HH:MM (contoh: 06:00, 14:30).'];
        }
        $valid[$t] = true;
    }

    if (count($valid) === 0) {
        return ['ok' => false, 'error' => 'Minimal harus ada 1 jam keberangkatan default.'];
    }

    $arr = array_keys($valid);
    sort($arr);
    return [
        'ok'     => true,
        'array'  => $arr,
        'string' => implode(', ', $arr)
    ];
}

// =========================================================================
// GET: Ambil daftar seluruh rute
// =========================================================================
if ($method === 'GET') {
    $routes = [];
    $q = mysqli_query($conn, "SELECT * FROM route ORDER BY CAST(SUBSTRING(route_id, 2) AS UNSIGNED) ASC");
    while ($r = mysqli_fetch_assoc($q)) {
        $timesArr = array_values(array_filter(array_map('trim', explode(',', $r['default_times'] ?? ''))));
        $routes[] = [
            'id'          => $r['route_id'],
            'origin'      => $r['origin'],
            'destination' => $r['destination'],
            'distance'    => (int)$r['distance'],
            'duration'    => (int)$r['duration'],
            'price'       => (float)$r['price'],
            'times'       => $timesArr
        ];
    }
    echo json_encode(['ok' => true, 'routes' => $routes]);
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
// 1. ACTION: CREATE (Tambah rute baru)
// =========================================================================
if ($action === 'create') {
    $origin      = trim($input['origin'] ?? '');
    $destination = trim($input['destination'] ?? '');
    $distance    = (int)($input['distance'] ?? 0);
    $duration    = (int)($input['duration'] ?? 0);
    $price       = (float)($input['price'] ?? 0);
    $parsedTimes = parseDefaultTimes($input['times'] ?? '');

    if ($origin === '' || $destination === '') {
        echo json_encode(['ok' => false, 'error' => 'Kota asal dan kota tujuan wajib diisi.']);
        exit;
    }
    if (strtolower($origin) === strtolower($destination)) {
        echo json_encode(['ok' => false, 'error' => 'Kota asal dan kota tujuan tidak boleh sama.']);
        exit;
    }
    if ($distance < 1 || $duration < 10 || $price < 1000) {
        echo json_encode(['ok' => false, 'error' => 'Jarak, durasi, dan tarif tiket harus bernilai positif.']);
        exit;
    }
    if (!$parsedTimes['ok']) {
        echo json_encode(['ok' => false, 'error' => $parsedTimes['error']]);
        exit;
    }

    // Cek duplikasi rute asal -> tujuan
    $origLow = strtolower($origin);
    $destLow = strtolower($destination);
    $stmtChk = mysqli_prepare($conn, "
        SELECT route_id FROM route
        WHERE LOWER(origin) = ? AND LOWER(destination) = ?
        LIMIT 1
    ");
    mysqli_stmt_bind_param($stmtChk, 'ss', $origLow, $destLow);
    mysqli_stmt_execute($stmtChk);
    if (mysqli_fetch_assoc(mysqli_stmt_get_result($stmtChk))) {
        echo json_encode(['ok' => false, 'error' => 'Rute ' . $origin . ' → ' . $destination . ' sudah terdaftar.']);
        exit;
    }

    // Generate route_id baru (R11, R12, ...)
    $qMax   = mysqli_query($conn, "SELECT MAX(CAST(SUBSTRING(route_id, 2) AS UNSIGNED)) AS max_id FROM route");
    $nextNo = ((int)(mysqli_fetch_assoc($qMax)['max_id'] ?? 0)) + 1;
    $newId  = 'R' . $nextNo;

    $stmtIns = mysqli_prepare($conn, "
        INSERT INTO route (route_id, origin, destination, distance, duration, price, default_times)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    ");
    mysqli_stmt_bind_param($stmtIns, 'sssiids', $newId, $origin, $destination, $distance, $duration, $price, $parsedTimes['string']);

    if (mysqli_stmt_execute($stmtIns)) {
        echo json_encode([
            'ok'    => true,
            'route' => [
                'id'          => $newId,
                'origin'      => $origin,
                'destination' => $destination,
                'distance'    => $distance,
                'duration'    => $duration,
                'price'       => $price,
                'times'       => $parsedTimes['array']
            ]
        ]);
    } else {
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal menyimpan rute baru ke database.']);
    }
    exit;
}

// =========================================================================
// 2. ACTION: UPDATE (Ubah data rute)
// =========================================================================
if ($action === 'update') {
    $id          = trim($input['id'] ?? '');
    $origin      = trim($input['origin'] ?? '');
    $destination = trim($input['destination'] ?? '');
    $distance    = (int)($input['distance'] ?? 0);
    $duration    = (int)($input['duration'] ?? 0);
    $price       = (float)($input['price'] ?? 0);
    $parsedTimes = parseDefaultTimes($input['times'] ?? '');

    if ($id === '' || $origin === '' || $destination === '') {
        echo json_encode(['ok' => false, 'error' => 'Data rute belum lengkap.']);
        exit;
    }
    if (strtolower($origin) === strtolower($destination)) {
        echo json_encode(['ok' => false, 'error' => 'Kota asal dan kota tujuan tidak boleh sama.']);
        exit;
    }
    if ($distance < 1 || $duration < 10 || $price < 1000) {
        echo json_encode(['ok' => false, 'error' => 'Jarak, durasi, dan tarif tiket harus bernilai positif.']);
        exit;
    }
    if (!$parsedTimes['ok']) {
        echo json_encode(['ok' => false, 'error' => $parsedTimes['error']]);
        exit;
    }

    // Pastikan rute ada
    $stmtOld = mysqli_prepare($conn, "SELECT route_id FROM route WHERE route_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtOld, 's', $id);
    mysqli_stmt_execute($stmtOld);
    if (!mysqli_fetch_assoc(mysqli_stmt_get_result($stmtOld))) {
        echo json_encode(['ok' => false, 'error' => 'Rute tidak ditemukan.']);
        exit;
    }

    // Cek duplikasi dengan rute lain
    $origLow = strtolower($origin);
    $destLow = strtolower($destination);
    $stmtChk = mysqli_prepare($conn, "
        SELECT route_id FROM route
        WHERE LOWER(origin) = ? AND LOWER(destination) = ? AND route_id != ?
        LIMIT 1
    ");
    mysqli_stmt_bind_param($stmtChk, 'sss', $origLow, $destLow, $id);
    mysqli_stmt_execute($stmtChk);
    if (mysqli_fetch_assoc(mysqli_stmt_get_result($stmtChk))) {
        echo json_encode(['ok' => false, 'error' => 'Rute ' . $origin . ' → ' . $destination . ' sudah dipakai rute lain.']);
        exit;
    }

    $stmtUpd = mysqli_prepare($conn, "
        UPDATE route
        SET origin = ?, destination = ?, distance = ?, duration = ?, price = ?, default_times = ?
        WHERE route_id = ?
    ");
    mysqli_stmt_bind_param($stmtUpd, 'ssiidss', $origin, $destination, $distance, $duration, $price, $parsedTimes['string'], $id);

    if (mysqli_stmt_execute($stmtUpd)) {
        echo json_encode(['ok' => true]);
    } else {
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal memperbarui data rute.']);
    }
    exit;
}

// =========================================================================
// 3. ACTION: DELETE (Hapus rute jika belum memiliki transaksi booking)
// =========================================================================
if ($action === 'delete') {
    $id = trim($input['id'] ?? '');
    if ($id === '') {
        echo json_encode(['ok' => false, 'error' => 'ID rute tidak valid.']);
        exit;
    }

    // Cek apakah ada booking pada jadwal milik rute ini
    $stmtBk = mysqli_prepare($conn, "
        SELECT COUNT(*) AS cnt
        FROM booking b
        JOIN schedule s ON b.schedule_id = s.schedule_id
        WHERE s.route_id = ?
    ");
    mysqli_stmt_bind_param($stmtBk, 's', $id);
    mysqli_stmt_execute($stmtBk);
    $bookingCount = (int)(mysqli_fetch_assoc(mysqli_stmt_get_result($stmtBk))['cnt'] ?? 0);

    if ($bookingCount > 0) {
        echo json_encode([
            'ok'    => false,
            'error' => 'Rute tidak dapat dihapus karena sudah memiliki ' . $bookingCount . ' riwayat booking.'
        ]);
        exit;
    }

    mysqli_begin_transaction($conn);
    try {
        // Bersihkan terlebih dahulu jadwal kosong (auto-generated) yang menempel pada rute ini
        $stmtDelSched = mysqli_prepare($conn, "DELETE FROM schedule WHERE route_id = ?");
        mysqli_stmt_bind_param($stmtDelSched, 's', $id);
        mysqli_stmt_execute($stmtDelSched);

        $stmtDelRoute = mysqli_prepare($conn, "DELETE FROM route WHERE route_id = ?");
        mysqli_stmt_bind_param($stmtDelRoute, 's', $id);
        mysqli_stmt_execute($stmtDelRoute);

        mysqli_commit($conn);
        echo json_encode(['ok' => true]);
    } catch (Exception $e) {
        mysqli_rollback($conn);
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal menghapus rute: ' . $e->getMessage()]);
    }
    exit;
}

echo json_encode(['ok' => false, 'error' => 'Aksi tidak dikenali.']);
?>