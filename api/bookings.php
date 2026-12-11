<?php
// C:\xampp\htdocs\abimanyu-travel\api\bookings.php
date_default_timezone_set('Asia/Jakarta');
require 'koneksi.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'Metode request harus POST.']);
    exit;
}

$input  = json_decode(file_get_contents('php://input'), true);
$action = $input['action'] ?? 'create';

// =========================================================================
// HELPER FUNCTIONS
// =========================================================================

// Menghitung kunci periode minggu (Senin YYYY-MM-DD) sesuai driver-quota.js
function getWeekKey($dateStr, $timeStr = '00:00') {
    $ts        = strtotime($dateStr . ' ' . $timeStr);
    $dayOfWeek = (int)date('N', $ts); // 1 = Senin ... 7 = Minggu
    $diff      = $dayOfWeek - 1;
    return date('Y-m-d', strtotime("-{$diff} days", $ts));
}

// Membuat kode booking unik ATS-XXXXXX
function generateBookingCode($conn) {
    $chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $len   = strlen($chars);
    do {
        $code = 'ATS-';
        for ($i = 0; $i < 6; $i++) {
            $code .= $chars[random_int(0, $len - 1)];
        }
        $stmt = mysqli_prepare($conn, "SELECT booking_id FROM booking WHERE booking_code = ? LIMIT 1");
        mysqli_stmt_bind_param($stmt, 's', $code);
        mysqli_stmt_execute($stmt);
        $exists = mysqli_fetch_assoc(mysqli_stmt_get_result($stmt));
    } while ($exists);
    return $code;
}

// Mengambil daftar nomor kursi yang sudah terisi pada jadwal tertentu
function getTakenSeats($conn, $scheduleId) {
    $stmt = mysqli_prepare($conn, "
        SELECT s.seat_number
        FROM booking_seat bs
        JOIN booking b ON bs.booking_id = b.booking_id
        JOIN seat s ON bs.seat_id = s.seat_id
        WHERE b.schedule_id = ?
          AND b.status IN ('Menunggu Pembayaran', 'Menunggu Verifikasi', 'Dikonfirmasi')
    ");
    mysqli_stmt_bind_param($stmt, 's', $scheduleId);
    mysqli_stmt_execute($stmt);
    $res   = mysqli_stmt_get_result($stmt);
    $taken = [];
    while ($row = mysqli_fetch_assoc($res)) {
        $taken[] = (string)$row['seat_number'];
    }
    return $taken;
}

// Menyinkronkan kunci armada/driver & sisa kursi pada tabel schedule
function syncScheduleState($conn, $scheduleId) {
    $stmtS = mysqli_prepare($conn, "SELECT * FROM schedule WHERE schedule_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtS, 's', $scheduleId);
    mysqli_stmt_execute($stmtS);
    $sched = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtS));
    if (!$sched) return;

    $stmtAct = mysqli_prepare($conn, "
        SELECT status FROM booking
        WHERE schedule_id = ?
          AND status IN ('Menunggu Pembayaran', 'Menunggu Verifikasi', 'Dikonfirmasi')
    ");
    mysqli_stmt_bind_param($stmtAct, 's', $scheduleId);
    mysqli_stmt_execute($stmtAct);
    $resAct    = mysqli_stmt_get_result($stmtAct);
    $actStatus = [];
    while ($r = mysqli_fetch_assoc($resAct)) {
        $actStatus[] = $r['status'];
    }

    // Jika tidak ada booking aktif lagi dan jadwal dikunci oleh booking, lepaskan armada & driver
    if (count($actStatus) === 0 && $sched['lock_source'] === 'booking') {
        if (!empty($sched['driver_id'])) {
            $stmtDelQ = mysqli_prepare($conn, "DELETE FROM driver_quota_usage WHERE driver_id = ? AND schedule_id = ?");
            mysqli_stmt_bind_param($stmtDelQ, 'ss', $sched['driver_id'], $scheduleId);
            mysqli_stmt_execute($stmtDelQ);
        }
        $stmtReset = mysqli_prepare($conn, "
            UPDATE schedule
            SET vehicle_id = NULL, driver_id = NULL, lock_source = NULL, available_seats = NULL
            WHERE schedule_id = ?
        ");
        mysqli_stmt_bind_param($stmtReset, 's', $scheduleId);
        mysqli_stmt_execute($stmtReset);
        return;
    }

    // Jika tidak ada booking yang Dikonfirmasi, pastikan kuota driver untuk jadwal ini tidak terpotong
    if (!empty($sched['driver_id']) && !in_array('Dikonfirmasi', $actStatus, true)) {
        $stmtDelQ = mysqli_prepare($conn, "DELETE FROM driver_quota_usage WHERE driver_id = ? AND schedule_id = ?");
        mysqli_stmt_bind_param($stmtDelQ, 'ss', $sched['driver_id'], $scheduleId);
        mysqli_stmt_execute($stmtDelQ);
    }

    // Hitung ulang sisa kursi tersedia
    if (!empty($sched['vehicle_id'])) {
        $stmtV = mysqli_prepare($conn, "SELECT capacity FROM vehicle WHERE vehicle_id = ? LIMIT 1");
        mysqli_stmt_bind_param($stmtV, 's', $sched['vehicle_id']);
        mysqli_stmt_execute($stmtV);
        $veh = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtV));

        if ($veh) {
            $takenCount = count(getTakenSeats($conn, $scheduleId));
            $avail      = max(0, (int)$veh['capacity'] - $takenCount);
            $stmtUpd    = mysqli_prepare($conn, "UPDATE schedule SET available_seats = ? WHERE schedule_id = ?");
            mysqli_stmt_bind_param($stmtUpd, 'is', $avail, $scheduleId);
            mysqli_stmt_execute($stmtUpd);
        }
    }
}

// =========================================================================
// 1. ACTION: CREATE BOOKING (Dari summary.html -> payment.html)
// =========================================================================
if ($action === 'create') {
    $userId     = trim($input['userId'] ?? '');
    $scheduleId = trim($input['scheduleId'] ?? '');
    $vehicleId  = trim($input['vehicleId'] ?? '');
    $driverId   = trim($input['driverId'] ?? '');
    $passengers = $input['passengers'] ?? [];

    if ($userId === '' || $scheduleId === '' || $vehicleId === '' || $driverId === '' || !is_array($passengers) || count($passengers) === 0) {
        echo json_encode(['ok' => false, 'error' => 'Data booking belum lengkap.']);
        exit;
    }

    // Validasi user/penumpang
    $stmtU = mysqli_prepare($conn, "SELECT passenger_id FROM passenger WHERE passenger_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtU, 's', $userId);
    mysqli_stmt_execute($stmtU);
    if (!mysqli_fetch_assoc(mysqli_stmt_get_result($stmtU))) {
        echo json_encode(['ok' => false, 'error' => 'Akun penumpang tidak ditemukan.']);
        exit;
    }

    // Validasi jadwal & rute
    $stmtS = mysqli_prepare($conn, "
        SELECT s.*, r.price
        FROM schedule s
        JOIN route r ON s.route_id = r.route_id
        WHERE s.schedule_id = ? LIMIT 1
    ");
    mysqli_stmt_bind_param($stmtS, 's', $scheduleId);
    mysqli_stmt_execute($stmtS);
    $sched = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtS));
    if (!$sched) {
        echo json_encode(['ok' => false, 'error' => 'Jadwal tidak ditemukan.']);
        exit;
    }

    // Validasi kendaraan
    $stmtV = mysqli_prepare($conn, "SELECT * FROM vehicle WHERE vehicle_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtV, 's', $vehicleId);
    mysqli_stmt_execute($stmtV);
    $veh = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtV));
    if (!$veh || $veh['status'] !== 'Aktif') {
        echo json_encode(['ok' => false, 'error' => 'Kendaraan tidak tersedia atau sedang perawatan.']);
        exit;
    }
    if (!empty($sched['vehicle_id']) && $sched['vehicle_id'] !== $vehicleId) {
        echo json_encode(['ok' => false, 'error' => 'Jadwal ini sudah memakai kendaraan lain.']);
        exit;
    }
    if (empty($sched['vehicle_id'])) {
        // Cek apakah kendaraan dipakai jadwal lain di tanggal dan jam yang sama
        $stmtVBusy = mysqli_prepare($conn, "
            SELECT schedule_id FROM schedule
            WHERE schedule_id != ? AND vehicle_id = ? AND departure_date = ? AND departure_time = ?
            LIMIT 1
        ");
        mysqli_stmt_bind_param($stmtVBusy, 'ssss', $scheduleId, $vehicleId, $sched['departure_date'], $sched['departure_time']);
        mysqli_stmt_execute($stmtVBusy);
        if (mysqli_fetch_assoc(mysqli_stmt_get_result($stmtVBusy))) {
            echo json_encode(['ok' => false, 'error' => 'Kendaraan sudah dipakai jadwal lain pada jam yang sama.']);
            exit;
        }
    }

    // Validasi driver & kuota mingguan
    $stmtD = mysqli_prepare($conn, "SELECT * FROM driver WHERE driver_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtD, 's', $driverId);
    mysqli_stmt_execute($stmtD);
    $drv = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtD));
    if (!$drv) {
        echo json_encode(['ok' => false, 'error' => 'Driver tidak valid.']);
        exit;
    }
    if (!empty($sched['driver_id']) && $sched['driver_id'] !== $driverId) {
        echo json_encode(['ok' => false, 'error' => 'Jadwal ini sudah memakai driver lain.']);
        exit;
    }
    if (empty($sched['driver_id'])) {
        if ($drv['status'] !== 'Aktif') {
            echo json_encode(['ok' => false, 'error' => 'Driver sedang ' . $drv['status'] . '.']);
            exit;
        }
        $stmtDBusy = mysqli_prepare($conn, "
            SELECT schedule_id FROM schedule
            WHERE schedule_id != ? AND driver_id = ? AND departure_date = ? AND departure_time = ?
            LIMIT 1
        ");
        mysqli_stmt_bind_param($stmtDBusy, 'ssss', $scheduleId, $driverId, $sched['departure_date'], $sched['departure_time']);
        mysqli_stmt_execute($stmtDBusy);
        if (mysqli_fetch_assoc(mysqli_stmt_get_result($stmtDBusy))) {
            echo json_encode(['ok' => false, 'error' => 'Driver bertugas di jadwal lain pada jam yang sama.']);
            exit;
        }
        // Cek kuota mingguan driver
        $wk = getWeekKey($sched['departure_date'], substr($sched['departure_time'], 0, 5));
        $stmtQ = mysqli_prepare($conn, "SELECT COUNT(*) AS used FROM driver_quota_usage WHERE driver_id = ? AND week_key = ?");
        mysqli_stmt_bind_param($stmtQ, 'ss', $driverId, $wk);
        mysqli_stmt_execute($stmtQ);
        $usedTrips = (int)(mysqli_fetch_assoc(mysqli_stmt_get_result($stmtQ))['used'] ?? 0);
        if ($usedTrips >= (int)$drv['trip_quota']) {
            echo json_encode(['ok' => false, 'error' => 'Kuota mingguan driver ' . $drv['name'] . ' sudah penuh.']);
            exit;
        }
    }

    // Validasi kursi yang dipilih
    $takenSeats = getTakenSeats($conn, $scheduleId);
    $seenSeats  = [];
    $capacity   = (int)$veh['capacity'];

    foreach ($passengers as $p) {
        $seatNum = trim((string)($p['seat'] ?? ''));
        $seatInt = (int)$seatNum;
        if ($seatInt < 1 || $seatInt > $capacity) {
            echo json_encode(['ok' => false, 'error' => 'Nomor kursi ' . $seatNum . ' tidak valid.']);
            exit;
        }
        if (in_array($seatNum, $takenSeats, true) || isset($seenSeats[$seatNum])) {
            echo json_encode(['ok' => false, 'error' => 'Kursi ' . $seatNum . ' sudah terisi. Silakan pilih kursi lain.']);
            exit;
        }
        $seenSeats[$seatNum] = true;
    }

    // Mulai transaksi simpan ke database
    mysqli_begin_transaction($conn);
    try {
        // Kunci armada & driver pada jadwal jika belum ditentukan
        if (empty($sched['vehicle_id'])) {
            $stmtLock = mysqli_prepare($conn, "
                UPDATE schedule
                SET vehicle_id = ?, driver_id = ?, lock_source = 'booking'
                WHERE schedule_id = ?
            ");
            mysqli_stmt_bind_param($stmtLock, 'sss', $vehicleId, $driverId, $scheduleId);
            mysqli_stmt_execute($stmtLock);
        }

        // Buat booking_id otomatis (BK1, BK2, ...)
        $qMaxB = mysqli_query($conn, "SELECT MAX(CAST(SUBSTRING(booking_id, 3) AS UNSIGNED)) AS max_id FROM booking");
        $nextB = ((int)(mysqli_fetch_assoc($qMaxB)['max_id'] ?? 0)) + 1;
        $bookingId   = 'BK' . $nextB;
        $bookingCode = generateBookingCode($conn);
        $bookingDate = date('Y-m-d H:i:s');
        $status      = 'Menunggu Pembayaran';
        $totalPrice  = (float)$sched['price'] * count($passengers);

        $stmtInsB = mysqli_prepare($conn, "
            INSERT INTO booking (booking_id, booking_code, passenger_id, schedule_id, booking_date, status, total_price)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        ");
        mysqli_stmt_bind_param($stmtInsB, 'ssssssd', $bookingId, $bookingCode, $userId, $scheduleId, $bookingDate, $status, $totalPrice);
        mysqli_stmt_execute($stmtInsB);

        // Simpan tiap penumpang & kursi ke tabel booking_seat
        $stmtFindSeat = mysqli_prepare($conn, "SELECT seat_id FROM seat WHERE vehicle_id = ? AND seat_number = ? LIMIT 1");
        $stmtInsSeat  = mysqli_prepare($conn, "
            INSERT INTO booking_seat (booking_id, seat_id, passenger_name, passenger_phone, passenger_email)
            VALUES (?, ?, ?, ?, ?)
        ");

        $cleanPassengers = [];
        foreach ($passengers as $p) {
            $pName  = trim($p['name'] ?? '');
            $pPhone = trim($p['phone'] ?? '');
            $pEmail = trim($p['email'] ?? '');
            $pSeat  = trim((string)$p['seat']);

            mysqli_stmt_bind_param($stmtFindSeat, 'ss', $vehicleId, $pSeat);
            mysqli_stmt_execute($stmtFindSeat);
            $seatRow = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtFindSeat));

            if (!$seatRow) {
                throw new Exception("Data kursi $pSeat pada kendaraan tidak ditemukan.");
            }
            $seatId = (int)$seatRow['seat_id'];

            mysqli_stmt_bind_param($stmtInsSeat, 'sisss', $bookingId, $seatId, $pName, $pPhone, $pEmail);
            mysqli_stmt_execute($stmtInsSeat);

            $cleanPassengers[] = [
                'name'  => $pName,
                'phone' => $pPhone,
                'email' => $pEmail,
                'seat'  => $pSeat
            ];
        }

        syncScheduleState($conn, $scheduleId);
        mysqli_commit($conn);

        echo json_encode([
            'ok'      => true,
            'booking' => [
                'id'            => $bookingId,
                'code'          => $bookingCode,
                'userId'        => $userId,
                'scheduleId'    => $scheduleId,
                'routeId'       => $sched['route_id'],
                'driverId'      => $driverId,
                'vehicleId'     => $vehicleId,
                'passengers'    => $cleanPassengers,
                'bookingDate'   => date('c', strtotime($bookingDate)),
                'status'        => $status,
                'paymentStatus' => 'Belum Dibayar',
                'totalPrice'    => $totalPrice
            ]
        ]);
    } catch (Exception $e) {
        mysqli_rollback($conn);
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal menyimpan booking: ' . $e->getMessage()]);
    }
    exit;
}

// =========================================================================
// 2. ACTION: CANCEL BOOKING (Dari my-bookings.html)
// =========================================================================
if ($action === 'cancel') {
    $bookingId = trim($input['bookingId'] ?? '');
    $userId    = trim($input['userId'] ?? '');

    $stmtB = mysqli_prepare($conn, "SELECT * FROM booking WHERE booking_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtB, 's', $bookingId);
    mysqli_stmt_execute($stmtB);
    $booking = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtB));

    if (!$booking) {
        echo json_encode(['ok' => false, 'error' => 'Booking tidak ditemukan.']);
        exit;
    }
    if ($userId !== '' && $booking['passenger_id'] !== $userId) {
        echo json_encode(['ok' => false, 'error' => 'Anda tidak berhak membatalkan booking ini.']);
        exit;
    }

    mysqli_begin_transaction($conn);
    try {
        $stmtUpdB = mysqli_prepare($conn, "UPDATE booking SET status = 'Dibatalkan' WHERE booking_id = ?");
        mysqli_stmt_bind_param($stmtUpdB, 's', $bookingId);
        mysqli_stmt_execute($stmtUpdB);

        // Sesuaikan status pembayaran jika sudah ada data di tabel payment
        $stmtP = mysqli_prepare($conn, "SELECT payment_id, payment_status FROM payment WHERE booking_id = ?");
        mysqli_stmt_bind_param($stmtP, 's', $bookingId);
        mysqli_stmt_execute($stmtP);
        $resP = mysqli_stmt_get_result($stmtP);
        while ($p = mysqli_fetch_assoc($resP)) {
            if ($p['payment_status'] === 'Pending') {
                $stmtUpdP = mysqli_prepare($conn, "UPDATE payment SET payment_status = 'Dibatalkan', note = 'Booking dibatalkan.' WHERE payment_id = ?");
                mysqli_stmt_bind_param($stmtUpdP, 's', $p['payment_id']);
                mysqli_stmt_execute($stmtUpdP);
            } elseif ($p['payment_status'] === 'Berhasil') {
                $stmtUpdP = mysqli_prepare($conn, "UPDATE payment SET payment_status = 'Dikembalikan', note = 'Booking dibatalkan (simulasi refund).' WHERE payment_id = ?");
                mysqli_stmt_bind_param($stmtUpdP, 's', $p['payment_id']);
                mysqli_stmt_execute($stmtUpdP);
            }
        }

        syncScheduleState($conn, $booking['schedule_id']);
        mysqli_commit($conn);

        echo json_encode(['ok' => true]);
    } catch (Exception $e) {
        mysqli_rollback($conn);
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal membatalkan booking: ' . $e->getMessage()]);
    }
    exit;
}

// =========================================================================
// 3. ACTION: DELETE DRAFT BOOKING (Saat ubah kursi/penumpang sebelum bayar)
// =========================================================================
if ($action === 'delete') {
    $bookingId = trim($input['bookingId'] ?? '');

    $stmtB = mysqli_prepare($conn, "SELECT schedule_id, status FROM booking WHERE booking_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtB, 's', $bookingId);
    mysqli_stmt_execute($stmtB);
    $booking = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtB));

    if (!$booking) {
        echo json_encode(['ok' => true]); // Sudah terhapus
        exit;
    }

    mysqli_begin_transaction($conn);
    try {
        $stmtDel = mysqli_prepare($conn, "DELETE FROM booking WHERE booking_id = ?");
        mysqli_stmt_bind_param($stmtDel, 's', $bookingId);
        mysqli_stmt_execute($stmtDel);

        syncScheduleState($conn, $booking['schedule_id']);
        mysqli_commit($conn);

        echo json_encode(['ok' => true]);
    } catch (Exception $e) {
        mysqli_rollback($conn);
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal menghapus draf booking.']);
    }
    exit;
}

echo json_encode(['ok' => false, 'error' => 'Aksi tidak dikenali.']);
?>