<?php
// C:\xampp\htdocs\abimanyu-travel\api\admin_vehicles.php
date_default_timezone_set('Asia/Jakarta');
require 'koneksi.php';

$method = $_SERVER['REQUEST_METHOD'];

// =========================================================================
// HELPER: Normalisasi fasilitas (menerima Array dari JS maupun String)
// =========================================================================
function parseFacilities($raw) {
    if (is_array($raw)) {
        $arr = array_values(array_filter(array_map('trim', $raw)));
    } else {
        $arr = array_values(array_filter(array_map('trim', explode(',', (string)$raw))));
    }
    return [
        'array'  => $arr,
        'string' => implode(', ', $arr)
    ];
}

// =========================================================================
// GET: Ambil daftar seluruh kendaraan (opsional jika dipanggil langsung)
// =========================================================================
if ($method === 'GET') {
    $vehicles = [];
    $q = mysqli_query($conn, "SELECT * FROM vehicle ORDER BY CAST(SUBSTRING(vehicle_id, 2) AS UNSIGNED) ASC");
    while ($v = mysqli_fetch_assoc($q)) {
        $fac = parseFacilities($v['facilities'] ?? '');
        $vehicles[] = [
            'id'         => $v['vehicle_id'],
            'name'       => $v['name'],
            'type'       => $v['vehicle_type'],
            'plate'      => $v['plate_number'],
            'capacity'   => (int)$v['capacity'],
            'facilities' => $fac['array'],
            'status'     => $v['status']
        ];
    }
    echo json_encode(['ok' => true, 'vehicles' => $vehicles]);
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
// 1. ACTION: CREATE (Tambah kendaraan baru + generate kursi di tabel seat)
// =========================================================================
if ($action === 'create') {
    $name     = trim($input['name'] ?? '');
    $type     = trim($input['type'] ?? '');
    $plate    = strtoupper(preg_replace('/\s+/', ' ', trim($input['plate'] ?? '')));
    $capacity = (int)($input['capacity'] ?? 0);
    $status   = trim($input['status'] ?? 'Aktif');
    $fac      = parseFacilities($input['facilities'] ?? []);

    if ($name === '' || $type === '' || $plate === '') {
        echo json_encode(['ok' => false, 'error' => 'Nama kendaraan, tipe, dan nomor plat wajib diisi.']);
        exit;
    }
    if ($capacity < 1 || $capacity > 60) {
        echo json_encode(['ok' => false, 'error' => 'Kapasitas kursi harus antara 1 sampai 60.']);
        exit;
    }
    $allowedStatus = ['Aktif', 'Perawatan', 'Nonaktif'];
    if (!in_array($status, $allowedStatus, true)) {
        $status = 'Aktif';
    }

    // Cek duplikasi nomor plat (abaikan spasi dan huruf besar/kecil)
    $plateNormalized = str_replace(' ', '', $plate);
    $stmtChk = mysqli_prepare($conn, "
        SELECT vehicle_id FROM vehicle
        WHERE UPPER(REPLACE(plate_number, ' ', '')) = ?
        LIMIT 1
    ");
    mysqli_stmt_bind_param($stmtChk, 's', $plateNormalized);
    mysqli_stmt_execute($stmtChk);
    if (mysqli_fetch_assoc(mysqli_stmt_get_result($stmtChk))) {
        echo json_encode(['ok' => false, 'error' => 'Nomor plat ' . $plate . ' sudah terdaftar pada kendaraan lain.']);
        exit;
    }

    // Generate vehicle_id baru (V8, V9, ...)
    $qMax   = mysqli_query($conn, "SELECT MAX(CAST(SUBSTRING(vehicle_id, 2) AS UNSIGNED)) AS max_id FROM vehicle");
    $nextNo = ((int)(mysqli_fetch_assoc($qMax)['max_id'] ?? 0)) + 1;
    $newId  = 'V' . $nextNo;

    mysqli_begin_transaction($conn);
    try {
        $stmtIns = mysqli_prepare($conn, "
            INSERT INTO vehicle (vehicle_id, name, vehicle_type, plate_number, capacity, facilities, status)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        ");
        mysqli_stmt_bind_param($stmtIns, 'ssssiss', $newId, $name, $type, $plate, $capacity, $fac['string'], $status);
        mysqli_stmt_execute($stmtIns);

        // Generate baris kursi 1..capacity ke tabel seat
        $stmtSeat = mysqli_prepare($conn, "INSERT IGNORE INTO seat (vehicle_id, seat_number) VALUES (?, ?)");
        for ($s = 1; $s <= $capacity; $s++) {
            $seatStr = (string)$s;
            mysqli_stmt_bind_param($stmtSeat, 'ss', $newId, $seatStr);
            mysqli_stmt_execute($stmtSeat);
        }

        mysqli_commit($conn);

        echo json_encode([
            'ok'      => true,
            'vehicle' => [
                'id'         => $newId,
                'name'       => $name,
                'type'       => $type,
                'plate'      => $plate,
                'capacity'   => $capacity,
                'facilities' => $fac['array'],
                'status'     => $status
            ]
        ]);
    } catch (Exception $e) {
        mysqli_rollback($conn);
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal menambah kendaraan: ' . $e->getMessage()]);
    }
    exit;
}

// =========================================================================
// 2. ACTION: UPDATE (Ubah data kendaraan & sinkronkan kursi)
// =========================================================================
if ($action === 'update') {
    $id       = trim($input['id'] ?? '');
    $name     = trim($input['name'] ?? '');
    $type     = trim($input['type'] ?? '');
    $plate    = strtoupper(preg_replace('/\s+/', ' ', trim($input['plate'] ?? '')));
    $capacity = (int)($input['capacity'] ?? 0);
    $status   = trim($input['status'] ?? 'Aktif');
    $fac      = parseFacilities($input['facilities'] ?? []);

    if ($id === '' || $name === '' || $type === '' || $plate === '') {
        echo json_encode(['ok' => false, 'error' => 'Data kendaraan belum lengkap.']);
        exit;
    }
    if ($capacity < 1 || $capacity > 60) {
        echo json_encode(['ok' => false, 'error' => 'Kapasitas kursi harus antara 1 sampai 60.']);
        exit;
    }
    $allowedStatus = ['Aktif', 'Perawatan', 'Nonaktif'];
    if (!in_array($status, $allowedStatus, true)) {
        echo json_encode(['ok' => false, 'error' => 'Status kendaraan tidak valid.']);
        exit;
    }

    // Pastikan kendaraan ada
    $stmtOld = mysqli_prepare($conn, "SELECT * FROM vehicle WHERE vehicle_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtOld, 's', $id);
    mysqli_stmt_execute($stmtOld);
    $oldVeh = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtOld));
    if (!$oldVeh) {
        echo json_encode(['ok' => false, 'error' => 'Kendaraan tidak ditemukan.']);
        exit;
    }

    // Cek duplikasi nomor plat dengan kendaraan lain
    $plateNormalized = str_replace(' ', '', $plate);
    $stmtChk = mysqli_prepare($conn, "
        SELECT vehicle_id FROM vehicle
        WHERE UPPER(REPLACE(plate_number, ' ', '')) = ? AND vehicle_id != ?
        LIMIT 1
    ");
    mysqli_stmt_bind_param($stmtChk, 'ss', $plateNormalized, $id);
    mysqli_stmt_execute($stmtChk);
    if (mysqli_fetch_assoc(mysqli_stmt_get_result($stmtChk))) {
        echo json_encode(['ok' => false, 'error' => 'Nomor plat ' . $plate . ' sudah dipakai kendaraan lain.']);
        exit;
    }

    // Cek jika status diubah menjadi non-aktif sementara ada booking aktif
    if ($status !== 'Aktif') {
        $stmtActB = mysqli_prepare($conn, "
            SELECT COUNT(*) AS total
            FROM booking b
            JOIN schedule sc ON b.schedule_id = sc.schedule_id
            WHERE sc.vehicle_id = ?
              AND b.status IN ('Menunggu Pembayaran', 'Menunggu Verifikasi', 'Dikonfirmasi')
              AND sc.departure_date >= CURDATE()
        ");
        mysqli_stmt_bind_param($stmtActB, 's', $id);
        mysqli_stmt_execute($stmtActB);
        $activeBookings = (int)(mysqli_fetch_assoc(mysqli_stmt_get_result($stmtActB))['total'] ?? 0);

        if ($activeBookings > 0) {
            echo json_encode([
                'ok'    => false,
                'error' => 'Kendaraan masih memiliki ' . $activeBookings . ' booking aktif. Selesaikan atau pindahkan jadwal terlebih dahulu.'
            ]);
            exit;
        }
    }

    // Cek nomor kursi tertinggi yang sedang dipesan agar kapasitas tidak dipangkas di bawahnya
    $stmtMaxSeat = mysqli_prepare($conn, "
        SELECT MAX(CAST(s.seat_number AS UNSIGNED)) AS max_booked_seat
        FROM booking_seat bs
        JOIN seat s ON bs.seat_id = s.seat_id
        JOIN booking b ON bs.booking_id = b.booking_id
        WHERE s.vehicle_id = ?
          AND b.status IN ('Menunggu Pembayaran', 'Menunggu Verifikasi', 'Dikonfirmasi')
    ");
    mysqli_stmt_bind_param($stmtMaxSeat, 's', $id);
    mysqli_stmt_execute($stmtMaxSeat);
    $maxBookedSeat = (int)(mysqli_fetch_assoc(mysqli_stmt_get_result($stmtMaxSeat))['max_booked_seat'] ?? 0);

    if ($capacity < $maxBookedSeat) {
        echo json_encode([
            'ok'    => false,
            'error' => 'Kapasitas tidak boleh kurang dari nomor kursi yang sudah dipesan (kursi nomor ' . $maxBookedSeat . ').'
        ]);
        exit;
    }

    mysqli_begin_transaction($conn);
    try {
        $stmtUpd = mysqli_prepare($conn, "
            UPDATE vehicle
            SET name = ?, vehicle_type = ?, plate_number = ?, capacity = ?, facilities = ?, status = ?
            WHERE vehicle_id = ?
        ");
        mysqli_stmt_bind_param($stmtUpd, 'sssisss', $name, $type, $plate, $capacity, $fac['string'], $status, $id);
        mysqli_stmt_execute($stmtUpd);

        // Tambahkan kursi baru jika kapasitas bertambah
        $stmtSeat = mysqli_prepare($conn, "INSERT IGNORE INTO seat (vehicle_id, seat_number) VALUES (?, ?)");
        for ($s = 1; $s <= $capacity; $s++) {
            $seatStr = (string)$s;
            mysqli_stmt_bind_param($stmtSeat, 'ss', $id, $seatStr);
            mysqli_stmt_execute($stmtSeat);
        }

        // Hapus kursi berlebih yang belum pernah dipakai di booking_seat jika kapasitas berkurang
        $stmtDelSeat = mysqli_prepare($conn, "
            DELETE FROM seat
            WHERE vehicle_id = ?
              AND CAST(seat_number AS UNSIGNED) > ?
              AND seat_id NOT IN (SELECT DISTINCT seat_id FROM booking_seat)
        ");
        mysqli_stmt_bind_param($stmtDelSeat, 'si', $id, $capacity);
        mysqli_stmt_execute($stmtDelSeat);

        // Perbarui available_seats pada jadwal yang memakai kendaraan ini
        $qScheds = mysqli_prepare($conn, "SELECT schedule_id FROM schedule WHERE vehicle_id = ?");
        mysqli_stmt_bind_param($qScheds, 's', $id);
        mysqli_stmt_execute($qScheds);
        $resScheds = mysqli_stmt_get_result($qScheds);

        $stmtTaken = mysqli_prepare($conn, "
            SELECT COUNT(*) AS taken
            FROM booking_seat bs
            JOIN booking b ON bs.booking_id = b.booking_id
            WHERE b.schedule_id = ?
              AND b.status IN ('Menunggu Pembayaran', 'Menunggu Verifikasi', 'Dikonfirmasi')
        ");
        $stmtUpdAvail = mysqli_prepare($conn, "UPDATE schedule SET available_seats = ? WHERE schedule_id = ?");

        while ($sc = mysqli_fetch_assoc($resScheds)) {
            $sid = $sc['schedule_id'];
            mysqli_stmt_bind_param($stmtTaken, 's', $sid);
            mysqli_stmt_execute($stmtTaken);
            $taken = (int)(mysqli_fetch_assoc(mysqli_stmt_get_result($stmtTaken))['taken'] ?? 0);
            $avail = max(0, $capacity - $taken);

            mysqli_stmt_bind_param($stmtUpdAvail, 'is', $avail, $sid);
            mysqli_stmt_execute($stmtUpdAvail);
        }

        mysqli_commit($conn);

        echo json_encode([
            'ok'      => true,
            'vehicle' => [
                'id'         => $id,
                'name'       => $name,
                'type'       => $type,
                'plate'      => $plate,
                'capacity'   => $capacity,
                'facilities' => $fac['array'],
                'status'     => $status
            ]
        ]);
    } catch (Exception $e) {
        mysqli_rollback($conn);
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal memperbarui kendaraan: ' . $e->getMessage()]);
    }
    exit;
}

// =========================================================================
// 3. ACTION: DELETE (Hapus kendaraan jika tidak terikat jadwal/booking)
// =========================================================================
if ($action === 'delete') {
    $id = trim($input['id'] ?? '');
    if ($id === '') {
        echo json_encode(['ok' => false, 'error' => 'ID kendaraan tidak valid.']);
        exit;
    }

    // Cek apakah kendaraan terpasang pada jadwal
    $stmtSched = mysqli_prepare($conn, "SELECT COUNT(*) AS cnt FROM schedule WHERE vehicle_id = ?");
    mysqli_stmt_bind_param($stmtSched, 's', $id);
    mysqli_stmt_execute($stmtSched);
    $schedCount = (int)(mysqli_fetch_assoc(mysqli_stmt_get_result($stmtSched))['cnt'] ?? 0);

    if ($schedCount > 0) {
        echo json_encode([
            'ok'    => false,
            'error' => 'Kendaraan tidak dapat dihapus karena masih terpasang pada ' . $schedCount . ' jadwal. Lepas dari jadwal terlebih dahulu atau ubah status menjadi Nonaktif.'
        ]);
        exit;
    }

    mysqli_begin_transaction($conn);
    try {
        $stmtDelSeats = mysqli_prepare($conn, "DELETE FROM seat WHERE vehicle_id = ?");
        mysqli_stmt_bind_param($stmtDelSeats, 's', $id);
        mysqli_stmt_execute($stmtDelSeats);

        $stmtDelVeh = mysqli_prepare($conn, "DELETE FROM vehicle WHERE vehicle_id = ?");
        mysqli_stmt_bind_param($stmtDelVeh, 's', $id);
        mysqli_stmt_execute($stmtDelVeh);

        mysqli_commit($conn);
        echo json_encode(['ok' => true]);
    } catch (Exception $e) {
        mysqli_rollback($conn);
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal menghapus kendaraan: ' . $e->getMessage()]);
    }
    exit;
}

echo json_encode(['ok' => false, 'error' => 'Aksi tidak dikenali.']);
?>