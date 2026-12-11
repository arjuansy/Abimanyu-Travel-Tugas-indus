<?php
// C:\xampp\htdocs\abimanyu-travel\api\payments.php
date_default_timezone_set('Asia/Jakarta');
require 'koneksi.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'Metode request harus POST.']);
    exit;
}

$input  = json_decode(file_get_contents('php://input'), true);
$action = $input['action'] ?? 'submit';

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

// Konfirmasi booking lunas, potong kuota mingguan driver, dan terbitkan e-ticket
function confirmBookingAndIssueTicket($conn, $booking) {
    $bookingId  = $booking['booking_id'];
    $scheduleId = $booking['schedule_id'];

    // Ambil data jadwal & driver
    $stmtS = mysqli_prepare($conn, "SELECT * FROM schedule WHERE schedule_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtS, 's', $scheduleId);
    mysqli_stmt_execute($stmtS);
    $sched = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtS));

    if (!$sched) {
        return ['ok' => false, 'error' => 'Jadwal tidak ditemukan.'];
    }

    $driverId = $sched['driver_id'];
    if (!empty($driverId)) {
        $stmtD = mysqli_prepare($conn, "SELECT * FROM driver WHERE driver_id = ? LIMIT 1");
        mysqli_stmt_bind_param($stmtD, 's', $driverId);
        mysqli_stmt_execute($stmtD);
        $drv = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtD));

        if (!$drv) {
            return ['ok' => false, 'error' => 'Driver tidak ditemukan.'];
        }

        $wk = getWeekKey($sched['departure_date'], substr($sched['departure_time'], 0, 5));

        // Cek apakah jadwal ini sudah pernah dihitung ke kuota driver pada minggu tersebut
        $stmtChkQ = mysqli_prepare($conn, "
            SELECT usage_id FROM driver_quota_usage
            WHERE driver_id = ? AND schedule_id = ? AND week_key = ?
            LIMIT 1
        ");
        mysqli_stmt_bind_param($stmtChkQ, 'sss', $driverId, $scheduleId, $wk);
        mysqli_stmt_execute($stmtChkQ);
        $alreadyCounted = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtChkQ));

        if (!$alreadyCounted) {
            // Hitung total perjalanan terpakai driver pada minggu tersebut
            $stmtCntQ = mysqli_prepare($conn, "
                SELECT COUNT(*) AS used FROM driver_quota_usage
                WHERE driver_id = ? AND week_key = ?
            ");
            mysqli_stmt_bind_param($stmtCntQ, 'ss', $driverId, $wk);
            mysqli_stmt_execute($stmtCntQ);
            $used = (int)(mysqli_fetch_assoc(mysqli_stmt_get_result($stmtCntQ))['used'] ?? 0);

            if ($used >= (int)$drv['trip_quota']) {
                return ['ok' => false, 'error' => 'Kuota mingguan driver ' . $drv['name'] . ' sudah penuh.'];
            }

            // Catat pemakaian kuota perjalanan (1 perjalanan = 1 jadwal + 1 driver)
            $stmtInsQ = mysqli_prepare($conn, "
                INSERT INTO driver_quota_usage (driver_id, schedule_id, week_key)
                VALUES (?, ?, ?)
            ");
            mysqli_stmt_bind_param($stmtInsQ, 'sss', $driverId, $scheduleId, $wk);
            mysqli_stmt_execute($stmtInsQ);
        }
    }

    // 1. Update status booking menjadi Dikonfirmasi
    $stmtUpdB = mysqli_prepare($conn, "UPDATE booking SET status = 'Dikonfirmasi' WHERE booking_id = ?");
    mysqli_stmt_bind_param($stmtUpdB, 's', $bookingId);
    mysqli_stmt_execute($stmtUpdB);

    // 2. Terbitkan E-Ticket ke tabel e_ticket jika belum ada
    $ticketId = 'TKT-' . $booking['booking_code'];
    $issuedAt = date('Y-m-d H:i:s');
    $stmtInsT = mysqli_prepare($conn, "
        INSERT IGNORE INTO e_ticket (ticket_id, booking_id, issued_at)
        VALUES (?, ?, ?)
    ");
    mysqli_stmt_bind_param($stmtInsT, 'sss', $ticketId, $bookingId, $issuedAt);
    mysqli_stmt_execute($stmtInsT);

    return ['ok' => true, 'ticketId' => $ticketId];
}

// =========================================================================
// 1. ACTION: SUBMIT PAYMENT (Dari halaman payment.html)
// =========================================================================
if ($action === 'submit') {
    $bookingId    = trim($input['bookingId'] ?? '');
    $methodKey    = trim($input['method'] ?? '');
    $provider     = trim($input['provider'] ?? '');
    $simulateFail = !empty($input['simulateFail']);

    $methodMap = [
        'bank'    => ['label' => 'Transfer Bank', 'auto' => false],
        'qris'    => ['label' => 'QRIS',          'auto' => true],
        'ewallet' => ['label' => 'E-Wallet',      'auto' => true]
    ];

    if ($bookingId === '' || !isset($methodMap[$methodKey]) || $provider === '') {
        echo json_encode(['ok' => false, 'status' => 'Gagal', 'error' => 'Data pembayaran tidak valid.']);
        exit;
    }

    $stmtB = mysqli_prepare($conn, "SELECT * FROM booking WHERE booking_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtB, 's', $bookingId);
    mysqli_stmt_execute($stmtB);
    $booking = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtB));

    if (!$booking) {
        echo json_encode(['ok' => false, 'status' => 'Gagal', 'error' => 'Booking tidak ditemukan.']);
        exit;
    }
    if ($booking['status'] === 'Dibatalkan') {
        echo json_encode(['ok' => false, 'status' => 'Gagal', 'error' => 'Booking sudah dibatalkan.']);
        exit;
    }
    if ($booking['status'] === 'Dikonfirmasi') {
        echo json_encode(['ok' => false, 'status' => 'Gagal', 'error' => 'Booking ini sudah lunas.']);
        exit;
    }

    // Cek apakah sudah pernah ada catatan pembayaran untuk booking_id ini
    $stmtOldP = mysqli_prepare($conn, "SELECT * FROM payment WHERE booking_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtOldP, 's', $bookingId);
    mysqli_stmt_execute($stmtOldP);
    $existingPay = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtOldP));

    if ($existingPay && $existingPay['payment_status'] === 'Berhasil') {
        echo json_encode(['ok' => false, 'status' => 'Gagal', 'error' => 'Pembayaran booking ini sudah berhasil sebelumnya.']);
        exit;
    }

    $methodLabel = $methodMap[$methodKey]['label'];
    $isAuto      = $methodMap[$methodKey]['auto'];
    $amount      = (float)$booking['total_price'];
    $paidAt      = date('Y-m-d H:i:s');

    mysqli_begin_transaction($conn);
    try {
        if ($existingPay) {
            $paymentId = $existingPay['payment_id'];
            $stmtSaveP = mysqli_prepare($conn, "
                UPDATE payment
                SET admin_id = NULL, method_payment = ?, provider = ?, amount = ?, payment_status = 'Pending', paid_at = ?, note = ''
                WHERE payment_id = ?
            ");
            mysqli_stmt_bind_param($stmtSaveP, 'ssdss', $methodLabel, $provider, $amount, $paidAt, $paymentId);
            mysqli_stmt_execute($stmtSaveP);
        } else {
            $qMaxP = mysqli_query($conn, "SELECT MAX(CAST(SUBSTRING(payment_id, 2) AS UNSIGNED)) AS max_id FROM payment");
            $nextP = ((int)(mysqli_fetch_assoc($qMaxP)['max_id'] ?? 0)) + 1;
            $paymentId = 'P' . $nextP;

            $stmtSaveP = mysqli_prepare($conn, "
                INSERT INTO payment (payment_id, booking_id, admin_id, method_payment, provider, amount, payment_status, paid_at, note)
                VALUES (?, ?, NULL, ?, ?, ?, 'Pending', ?, '')
            ");
            mysqli_stmt_bind_param($stmtSaveP, 'ssssds', $paymentId, $bookingId, $methodLabel, $provider, $amount, $paidAt);
            mysqli_stmt_execute($stmtSaveP);
        }

        // Kasus 1: Simulasi pembayaran gagal dicentang
        if ($simulateFail) {
            $failNote  = 'Pembayaran ditolak (simulasi gagal).';
            $stmtFailP = mysqli_prepare($conn, "UPDATE payment SET payment_status = 'Gagal', note = ? WHERE payment_id = ?");
            mysqli_stmt_bind_param($stmtFailP, 'ss', $failNote, $paymentId);
            mysqli_stmt_execute($stmtFailP);

            $stmtFailB = mysqli_prepare($conn, "UPDATE booking SET status = 'Menunggu Pembayaran' WHERE booking_id = ?");
            mysqli_stmt_bind_param($stmtFailB, 's', $bookingId);
            mysqli_stmt_execute($stmtFailB);

            mysqli_commit($conn);
            echo json_encode(['ok' => false, 'status' => 'Gagal', 'error' => $failNote]);
            exit;
        }

        // Kasus 2: Verifikasi otomatis (QRIS & E-Wallet)
        if ($isAuto) {
            $confirm = confirmBookingAndIssueTicket($conn, $booking);
            if (!$confirm['ok']) {
                $failNote  = $confirm['error'] . ' Silakan pilih driver/jadwal lain.';
                $stmtFailP = mysqli_prepare($conn, "UPDATE payment SET payment_status = 'Gagal', note = ? WHERE payment_id = ?");
                mysqli_stmt_bind_param($stmtFailP, 'ss', $failNote, $paymentId);
                mysqli_stmt_execute($stmtFailP);

                $stmtFailB = mysqli_prepare($conn, "UPDATE booking SET status = 'Menunggu Pembayaran' WHERE booking_id = ?");
                mysqli_stmt_bind_param($stmtFailB, 's', $bookingId);
                mysqli_stmt_execute($stmtFailB);

                mysqli_commit($conn);
                echo json_encode(['ok' => false, 'status' => 'Gagal', 'error' => $failNote]);
                exit;
            }

            $stmtOkP = mysqli_prepare($conn, "UPDATE payment SET payment_status = 'Berhasil', paid_at = ?, note = '' WHERE payment_id = ?");
            mysqli_stmt_bind_param($stmtOkP, 'ss', $paidAt, $paymentId);
            mysqli_stmt_execute($stmtOkP);

            mysqli_commit($conn);
            echo json_encode([
                'ok'       => true,
                'status'   => 'Berhasil',
                'ticketId' => $confirm['ticketId']
            ]);
            exit;
        }

        // Kasus 3: Transfer Bank -> Menunggu Verifikasi Admin
        $stmtWaitB = mysqli_prepare($conn, "UPDATE booking SET status = 'Menunggu Verifikasi' WHERE booking_id = ?");
        mysqli_stmt_bind_param($stmtWaitB, 's', $bookingId);
        mysqli_stmt_execute($stmtWaitB);

        mysqli_commit($conn);
        echo json_encode([
            'ok'     => true,
            'status' => 'Pending'
        ]);
    } catch (Exception $e) {
        mysqli_rollback($conn);
        http_response_code(500);
        echo json_encode(['ok' => false, 'status' => 'Gagal', 'error' => 'Gagal memproses pembayaran: ' . $e->getMessage()]);
    }
    exit;
}

// =========================================================================
// 2. ACTION: VERIFY PAYMENT (Dari halaman admin/payments.html)
// =========================================================================
if ($action === 'verify') {
    $paymentId = trim($input['paymentId'] ?? '');
    $approve   = !empty($input['approve']);
    $adminId   = trim($input['adminId'] ?? '');

    $stmtP = mysqli_prepare($conn, "SELECT * FROM payment WHERE payment_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtP, 's', $paymentId);
    mysqli_stmt_execute($stmtP);
    $pay = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtP));

    if (!$pay) {
        echo json_encode(['ok' => false, 'error' => 'Pembayaran tidak ditemukan.']);
        exit;
    }
    if ($pay['payment_status'] !== 'Pending') {
        echo json_encode(['ok' => false, 'error' => 'Pembayaran ini sudah diproses.']);
        exit;
    }

    $stmtB = mysqli_prepare($conn, "SELECT * FROM booking WHERE booking_id = ? LIMIT 1");
    mysqli_stmt_bind_param($stmtB, 's', $pay['booking_id']);
    mysqli_stmt_execute($stmtB);
    $booking = mysqli_fetch_assoc(mysqli_stmt_get_result($stmtB));

    if (!$booking) {
        echo json_encode(['ok' => false, 'error' => 'Booking tidak ditemukan.']);
        exit;
    }

    $adminIdParam = ($adminId !== '') ? $adminId : null;

    mysqli_begin_transaction($conn);
    try {
        if ($approve) {
            $confirm = confirmBookingAndIssueTicket($conn, $booking);
            if (!$confirm['ok']) {
                $failNote  = $confirm['error'] . ' Pembayaran ditandai gagal.';
                $stmtFailP = mysqli_prepare($conn, "UPDATE payment SET payment_status = 'Gagal', admin_id = ?, note = ? WHERE payment_id = ?");
                mysqli_stmt_bind_param($stmtFailP, 'sss', $adminIdParam, $failNote, $paymentId);
                mysqli_stmt_execute($stmtFailP);

                $stmtFailB = mysqli_prepare($conn, "UPDATE booking SET status = 'Menunggu Pembayaran' WHERE booking_id = ?");
                mysqli_stmt_bind_param($stmtFailB, 's', $booking['booking_id']);
                mysqli_stmt_execute($stmtFailB);

                mysqli_commit($conn);
                echo json_encode(['ok' => false, 'error' => $failNote]);
                exit;
            }

            $paidAt  = date('Y-m-d H:i:s');
            $stmtOkP = mysqli_prepare($conn, "UPDATE payment SET payment_status = 'Berhasil', admin_id = ?, paid_at = ?, note = '' WHERE payment_id = ?");
            mysqli_stmt_bind_param($stmtOkP, 'sss', $adminIdParam, $paidAt, $paymentId);
            mysqli_stmt_execute($stmtOkP);

            mysqli_commit($conn);
            echo json_encode(['ok' => true]);
            exit;
        }

        // Admin menolak pembayaran transfer
        $rejectNote = 'Ditolak admin: bukti pembayaran tidak sesuai.';
        $stmtRejP   = mysqli_prepare($conn, "UPDATE payment SET payment_status = 'Gagal', admin_id = ?, note = ? WHERE payment_id = ?");
        mysqli_stmt_bind_param($stmtRejP, 'sss', $adminIdParam, $rejectNote, $paymentId);
        mysqli_stmt_execute($stmtRejP);

        $stmtRejB   = mysqli_prepare($conn, "UPDATE booking SET status = 'Menunggu Pembayaran' WHERE booking_id = ?");
        mysqli_stmt_bind_param($stmtRejB, 's', $booking['booking_id']);
        mysqli_stmt_execute($stmtRejB);

        mysqli_commit($conn);
        echo json_encode(['ok' => true]);
    } catch (Exception $e) {
        mysqli_rollback($conn);
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal memverifikasi pembayaran: ' . $e->getMessage()]);
    }
    exit;
}

echo json_encode(['ok' => false, 'error' => 'Aksi tidak dikenali.']);
?>