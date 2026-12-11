<?php
// C:\xampp\htdocs\abimanyu-travel\api\admin_schedules.php
date_default_timezone_set('Asia/Jakarta');
require 'koneksi.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'Metode request harus POST.']);
    exit;
}

$input  = json_decode(file_get_contents('php://input'), true) ?: [];
$action = trim($input['action'] ?? 'assign');

// Menghitung kunci periode minggu (Senin YYYY-MM-DD)
function getWeekKey($dateStr, $timeStr = '00:00') {
    $ts        = strtotime($dateStr . ' ' . $timeStr);
    $dayOfWeek = (int)date('N', $ts);
    $diff      = $dayOfWeek - 1;
    return date('Y-m-d', strtotime("-{$diff} days", $ts));
}

// =========================================================================
// ACTION: ASSIGN (Atur atau lepas kendaraan & driver pada jadwal)
// =========================================================================
if ($action === 'assign') {
    $scheduleId = trim($input['scheduleId'] ?? '');
    $vehicleId  = trim($input['vehicleId'] ?? '');
    $driverId   = trim($input['driverId'] ?? '');

    if ($scheduleId === '') {
        echo json_encode(['ok' => false, 'error' => 'ID jadwal wajib diisi.']);
        exit;
    }

    // Ambil data jadwal
    $stmtS = mysqli_prepare($conn, "SELECT * FROM schedule WHERE schedule_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtS, 's', $scheduleId);
    mysqli_stmt_execute($stmtS);
    $sched = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtS));

    if (!$sched) {
        echo json_encode(['ok' => false, 'error' => 'Jadwal tidak ditemukan.']);
        exit;
    }

    // Cek booking aktif pada jadwal ini
    $stmtActB = mysqli_prepare($conn, "
        SELECT status FROM booking
        WHERE schedule_id = ?
          AND status IN ('Menunggu Pembayaran', 'Menunggu Verifikasi', 'Dikonfirmasi')
    ");
    mysqli_stmt_bind_param($stmtActB, 's', $scheduleId);
    mysqli_stmt_execute($stmtActB);
    $resActB   = mysqli_stmt_get_result($stmtActB);
    $actStatus = [];
    while ($row = mysqli_fetch_assoc($resActB)) {
        $actStatus[] = $row['status'];
    }
    $hasActiveBooking    = count($actStatus) > 0;
    $hasConfirmedBooking = in_array('Dikonfirmasi', $actStatus, true);

    if ($hasActiveBooking && ($vehicleId === '' || $driverId === '')) {
        echo json_encode([
            'ok'    => false,
            'error' => 'Jadwal ini sudah memiliki booking aktif sehingga kendaraan dan driver tidak boleh dikosongkan.'
        ]);
        exit;
    }

    // Validasi Kendaraan
    $veh = null;
    if ($vehicleId !== '') {
        $stmtV = mysqli_prepare($conn, "SELECT * FROM vehicle WHERE vehicle_id = ? LIMIT 1");
        mysqli_stmt_bind_param($stmtV, 's', $vehicleId);
        mysqli_stmt_execute($stmtV);
        $veh = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtV));

        if (!$veh) {
            echo json_encode(['ok' => false, 'error' => 'Kendaraan tidak ditemukan.']);
            exit;
        }
        if ($veh['status'] !== 'Aktif' && $sched['vehicle_id'] !== $vehicleId) {
            echo json_encode(['ok' => false, 'error' => 'Kendaraan sedang berstatus ' . $veh['status'] . '.']);
            exit;
        }

        // Cek bentrok jadwal kendaraan pada tanggal & jam yang sama
        $stmtVBusy = mysqli_prepare($conn, "
            SELECT schedule_id FROM schedule
            WHERE schedule_id != ? AND vehicle_id = ? AND departure_date = ? AND departure_time = ?
            LIMIT 1
        ");
        mysqli_stmt_bind_param($stmtVBusy, 'ssss', $scheduleId, $vehicleId, $sched['departure_date'], $sched['departure_time']);
        mysqli_stmt_execute($stmtVBusy);
        if (mysqli_fetch_assoc(mysqli_stmt_get_result($stmtVBusy))) {
            echo json_encode(['ok' => false, 'error' => 'Kendaraan ' . $veh['name'] . ' sudah dipakai jadwal lain pada tanggal dan jam yang sama.']);
            exit;
        }

        // Pastikan kapasitas kendaraan mencukupi jika sudah ada kursi yang dipesan
        $stmtSeatStat = mysqli_prepare($conn, "
            SELECT COUNT(*) AS taken_count, MAX(CAST(s.seat_number AS UNSIGNED)) AS max_seat
            FROM booking_seat bs
            JOIN seat s ON bs.seat_id = s.seat_id
            JOIN booking b ON bs.booking_id = b.booking_id
            WHERE b.schedule_id = ?
              AND b.status IN ('Menunggu Pembayaran', 'Menunggu Verifikasi', 'Dikonfirmasi')
        ");
        mysqli_stmt_bind_param($stmtSeatStat, 's', $scheduleId);
        mysqli_stmt_execute($stmtSeatStat);
        $seatStat = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtSeatStat));
        $takenCount = (int)($seatStat['taken_count'] ?? 0);
        $maxSeat    = (int)($seatStat['max_seat'] ?? 0);

        if ((int)$veh['capacity'] < $takenCount || (int)$veh['capacity'] < $maxSeat) {
            echo json_encode([
                'ok'    => false,
                'error' => 'Kapasitas ' . $veh['name'] . ' (' . $veh['capacity'] . ' kursi) tidak mencukupi untuk kursi yang sudah dipesan.'
            ]);
            exit;
        }
    }

    // Validasi Driver
    $drv = null;
    if ($driverId !== '') {
        $stmtD = mysqli_prepare($conn, "SELECT * FROM driver WHERE driver_id = ? LIMIT 1");
        mysqli_stmt_bind_param($stmtD, 's', $driverId);
        mysqli_stmt_execute($stmtD);
        $drv = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtD));

        if (!$drv) {
            echo json_encode(['ok' => false, 'error' => 'Driver tidak ditemukan.']);
            exit;
        }
        if ($drv['status'] !== 'Aktif' && $sched['driver_id'] !== $driverId) {
            echo json_encode(['ok' => false, 'error' => 'Driver sedang berstatus ' . $drv['status'] . '.']);
            exit;
        }

        // Cek bentrok jadwal driver pada tanggal & jam yang sama
        $stmtDBusy = mysqli_prepare($conn, "
            SELECT schedule_id FROM schedule
            WHERE schedule_id != ? AND driver_id = ? AND departure_date = ? AND departure_time = ?
            LIMIT 1
        ");
        mysqli_stmt_bind_param($stmtDBusy, 'ssss', $scheduleId, $driverId, $sched['departure_date'], $sched['departure_time']);
        mysqli_stmt_execute($stmtDBusy);
        if (mysqli_fetch_assoc(mysqli_stmt_get_result($stmtDBusy))) {
            echo json_encode(['ok' => false, 'error' => 'Driver ' . $drv['name'] . ' sudah bertugas pada jadwal lain di jam yang sama.']);
            exit;
        }

        // Cek kuota mingguan driver (kecualikan jadwal ini jika memang sudah dihitung)
        $wk = getWeekKey($sched['departure_date'], substr($sched['departure_time'], 0, 5));
        $stmtQ = mysqli_prepare($conn, "
            SELECT COUNT(*) AS used FROM driver_quota_usage
            WHERE driver_id = ? AND week_key = ? AND schedule_id != ?
        ");
        mysqli_stmt_bind_param($stmtQ, 'sss', $driverId, $wk, $scheduleId);
        mysqli_stmt_execute($stmtQ);
        $usedTrips = (int)(mysqli_fetch_assoc(mysqli_stmt_get_result($stmtQ))['used'] ?? 0);

        if ($usedTrips >= (int)$drv['trip_quota']) {
            echo json_encode(['ok' => false, 'error' => 'Kuota mingguan driver ' . $drv['name'] . ' sudah penuh.']);
            exit;
        }
    }

    mysqli_begin_transaction($conn);
    try {
        $oldDriverId = $sched['driver_id'] ?? '';
        $wk = getWeekKey($sched['departure_date'], substr($sched['departure_time'], 0, 5));

        // Sinkronkan pemakaian kuota jika driver berubah pada jadwal yang sudah memiliki booking Dikonfirmasi
        if ($oldDriverId !== '' && $oldDriverId !== $driverId) {
            $stmtDelOldQ = mysqli_prepare($conn, "DELETE FROM driver_quota_usage WHERE driver_id = ? AND schedule_id = ?");
            mysqli_stmt_bind_param($stmtDelOldQ, 'ss', $oldDriverId, $scheduleId);
            mysqli_stmt_execute($stmtDelOldQ);
        }
        if ($driverId !== '' && $hasConfirmedBooking) {
            $stmtChkNewQ = mysqli_prepare($conn, "SELECT usage_id FROM driver_quota_usage WHERE driver_id = ? AND schedule_id = ? LIMIT 1");
            mysqli_stmt_bind_param($stmtChkNewQ, 'ss', $driverId, $scheduleId);
            mysqli_stmt_execute($stmtChkNewQ);
            if (!mysqli_fetch_assoc(mysqli_stmt_get_result($stmtChkNewQ))) {
                $stmtInsNewQ = mysqli_prepare($conn, "INSERT INTO driver_quota_usage (driver_id, schedule_id, week_key) VALUES (?, ?, ?)");
                mysqli_stmt_bind_param($stmtInsNewQ, 'sss', $driverId, $scheduleId, $wk);
                mysqli_stmt_execute($stmtInsNewQ);
            }
        }

        // Hitung sisa kursi tersedia jika kendaraan ditetapkan
        $availSeats = null;
        if ($veh !== null) {
            $stmtTaken = mysqli_prepare($conn, "
                SELECT COUNT(*) AS taken
                FROM booking_seat bs
                JOIN booking b ON bs.booking_id = b.booking_id
                WHERE b.schedule_id = ?
                  AND b.status IN ('Menunggu Pembayaran', 'Menunggu Verifikasi', 'Dikonfirmasi')
            ");
            mysqli_stmt_bind_param($stmtTaken, 's', $scheduleId);
            mysqli_stmt_execute($stmtTaken);
            $taken = (int)(mysqli_fetch_assoc(mysqli_stmt_get_result($stmtTaken))['taken'] ?? 0);
            $availSeats = max(0, (int)$veh['capacity'] - $taken);
        }

        $vehParam  = ($vehicleId !== '') ? $vehicleId : null;
        $drvParam  = ($driverId !== '') ? $driverId : null;
        $lockParam = ($vehParam !== null || $drvParam !== null) ? 'admin' : null;

        $stmtUpd = mysqli_prepare($conn, "
            UPDATE schedule
            SET vehicle_id = ?, driver_id = ?, lock_source = ?, available_seats = ?
            WHERE schedule_id = ?
        ");
        mysqli_stmt_bind_param($stmtUpd, 'sssis', $vehParam, $drvParam, $lockParam, $availSeats, $scheduleId);
        mysqli_stmt_execute($stmtUpd);

        mysqli_commit($conn);
        echo json_encode(['ok' => true]);
    } catch (Exception $e) {
        mysqli_rollback($conn);
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal memperbarui jadwal: ' . $e->getMessage()]);
    }
    exit;
}

echo json_encode(['ok' => false, 'error' => 'Aksi tidak dikenali.']);
?>