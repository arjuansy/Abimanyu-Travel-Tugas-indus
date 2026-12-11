<?php
// C:\xampp\htdocs\abimanyu-travel\api\sync.php
date_default_timezone_set('Asia/Jakarta');
require 'koneksi.php';

// Mendukung simulasi geser hari dari fitur Kuota Driver (opsional)
$simOffsetDays = isset($_GET['simOffsetDays']) ? (int)$_GET['simOffsetDays'] : 0;
$nowTimestamp  = strtotime(($simOffsetDays >= 0 ? "+{$simOffsetDays}" : $simOffsetDays) . " days");

// =========================================================================
// 1. PASTIKAN DATA KURSI (TABEL SEAT) TERSEDIA (Hanya jalan jika masih kosong)
// =========================================================================
$qSeatCount = mysqli_query($conn, "SELECT COUNT(*) AS total FROM seat");
$seatTotal  = (int)(mysqli_fetch_assoc($qSeatCount)['total'] ?? 0);

if ($seatTotal === 0) {
    mysqli_begin_transaction($conn);
    $qVeh = mysqli_query($conn, "SELECT vehicle_id, capacity FROM vehicle");
    while ($v = mysqli_fetch_assoc($qVeh)) {
        $vid = mysqli_real_escape_string($conn, $v['vehicle_id']);
        $cap = (int)$v['capacity'];
        for ($s = 1; $s <= $cap; $s++) {
            mysqli_query($conn, "INSERT IGNORE INTO seat (vehicle_id, seat_number) VALUES ('$vid', '$s')");
        }
    }
    mysqli_commit($conn);
}

// =========================================================================
// 2. AUTO-GENERATE JADWAL 10 HARI KE DEPAN (DENGAN TRANSAKSI CEPAT)
// =========================================================================
$routesRaw = [];
$qRoutes = mysqli_query($conn, "SELECT * FROM route");
while ($r = mysqli_fetch_assoc($qRoutes)) {
    $routesRaw[] = $r;
}

$existingKeys = [];
$maxSchedNum  = 0;
$qSchedCheck  = mysqli_query($conn, "SELECT schedule_id, route_id, departure_date, SUBSTR(departure_time, 1, 5) AS dep_time FROM schedule");
while ($row = mysqli_fetch_assoc($qSchedCheck)) {
    $key = $row['route_id'] . '|' . $row['departure_date'] . '|' . $row['dep_time'];
    $existingKeys[$key] = true;
    $num = (int)preg_replace('/\D/', '', $row['schedule_id']);
    if ($num > $maxSchedNum) {
        $maxSchedNum = $num;
    }
}

mysqli_begin_transaction($conn);
for ($d = 0; $d <= 10; $d++) {
    $dateISO = date('Y-m-d', strtotime("+{$d} days", $nowTimestamp));
    foreach ($routesRaw as $r) {
        $times = array_filter(array_map('trim', explode(',', $r['default_times'] ?? '')));
        foreach ($times as $t) {
            $key = $r['route_id'] . '|' . $dateISO . '|' . $t;
            if (!isset($existingKeys[$key])) {
                $maxSchedNum++;
                $newSid = 'S' . $maxSchedNum;
                $ridEsc = mysqli_real_escape_string($conn, $r['route_id']);
                $tEsc   = mysqli_real_escape_string($conn, $t . ':00');
                mysqli_query($conn, "INSERT INTO schedule (schedule_id, route_id, departure_date, departure_time) VALUES ('$newSid', '$ridEsc', '$dateISO', '$tEsc')");
                $existingKeys[$key] = true;
            }
        }
    }
}
mysqli_commit($conn);

// =========================================================================
// 3. AMBIL DATA USERS (ADMIN & PASSENGER)
// =========================================================================
$users = [];
$qAdmin = mysqli_query($conn, "SELECT admin_id AS id, name, username, email, phone FROM admin");
while ($u = mysqli_fetch_assoc($qAdmin)) {
    $u['role'] = 'Admin';
    $users[] = $u;
}
$qPass = mysqli_query($conn, "SELECT passenger_id AS id, name, username, email, phone FROM passenger");
while ($u = mysqli_fetch_assoc($qPass)) {
    $u['role'] = 'Passenger';
    $users[] = $u;
}

// =========================================================================
// 4. AMBIL DATA ROUTES
// =========================================================================
$routes = [];
foreach ($routesRaw as $r) {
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

// =========================================================================
// 5. AMBIL DATA VEHICLES
// =========================================================================
$vehicles = [];
$qVehicles = mysqli_query($conn, "SELECT * FROM vehicle");
while ($v = mysqli_fetch_assoc($qVehicles)) {
    $facArr = array_values(array_filter(array_map('trim', explode(',', $v['facilities'] ?? ''))));
    $vehicles[] = [
        'id'         => $v['vehicle_id'],
        'name'       => $v['name'],
        'type'       => $v['vehicle_type'],
        'plate'      => $v['plate_number'],
        'capacity'   => (int)$v['capacity'],
        'facilities' => $facArr,
        'status'     => $v['status']
    ];
}

// =========================================================================
// 6. AMBIL DATA DRIVERS & KUOTA MINGGUAN (driver_quota_usage)
// =========================================================================
$usageMap = [];
$qUsage = mysqli_query($conn, "SELECT driver_id, schedule_id, week_key FROM driver_quota_usage");
while ($u = mysqli_fetch_assoc($qUsage)) {
    $did = $u['driver_id'];
    $wk  = $u['week_key'];
    if (!isset($usageMap[$did][$wk])) {
        $usageMap[$did][$wk] = ['count' => 0, 'schedules' => []];
    }
    $usageMap[$did][$wk]['count']++;
    $usageMap[$did][$wk]['schedules'][] = $u['schedule_id'];
}

$drivers = [];
$qDrivers = mysqli_query($conn, "SELECT * FROM driver");
while ($d = mysqli_fetch_assoc($qDrivers)) {
    $did = $d['driver_id'];
    $drivers[] = [
        'id'          => $did,
        'name'        => $d['name'],
        'phone'       => $d['phone'],
        'licenseType' => $d['license_type'],
        'licenseNo'   => $d['license_no'],
        'licenseExp'  => $d['license_exp'],
        'experience'  => (int)$d['experience'],
        'rating'      => (float)$d['rating'],
        'weeklyLimit' => (int)$d['trip_quota'],
        'status'      => $d['status'],
        'usage'       => $usageMap[$did] ?? new stdClass()
    ];
}

// =========================================================================
// 7. AMBIL DATA SCHEDULES
// =========================================================================
$schedules = [];
$qSchedules = mysqli_query($conn, "SELECT schedule_id, route_id, driver_id, vehicle_id, departure_date, SUBSTR(departure_time, 1, 5) AS dep_time, lock_source, available_seats FROM schedule");
while ($s = mysqli_fetch_assoc($qSchedules)) {
    $schedules[] = [
        'id'             => $s['schedule_id'],
        'routeId'        => $s['route_id'],
        'date'           => $s['departure_date'],
        'time'           => $s['dep_time'],
        'vehicleId'      => $s['vehicle_id'],
        'driverId'       => $s['driver_id'],
        'lockSource'     => $s['lock_source'],
        'availableSeats' => $s['available_seats'] !== null ? (int)$s['available_seats'] : null
    ];
}

// =========================================================================
// 8. AMBIL DATA PAYMENTS & MAPPING STATUS PEMBAYARAN BOOKING
// =========================================================================
$payments = [];
$paymentStatusByBooking = [];
$qPayments = mysqli_query($conn, "SELECT p.*, a.name AS admin_name FROM payment p LEFT JOIN admin a ON p.admin_id = a.admin_id");
while ($p = mysqli_fetch_assoc($qPayments)) {
    $verifiedBy = '';
    if (!empty($p['admin_name'])) {
        $verifiedBy = $p['admin_name'];
    } elseif ($p['payment_status'] === 'Berhasil') {
        $verifiedBy = 'Sistem';
    }

    $payments[] = [
        'id'         => $p['payment_id'],
        'bookingId'  => $p['booking_id'],
        'method'     => $p['method_payment'],
        'provider'   => $p['provider'],
        'amount'     => (float)$p['amount'],
        'date'       => $p['paid_at'] ? date('c', strtotime($p['paid_at'])) : date('c'),
        'status'     => $p['payment_status'],
        'verifiedBy' => $verifiedBy,
        'note'       => $p['note'] ?? ''
    ];

    $mapStatus = [
        'Berhasil'     => 'Lunas',
        'Pending'      => 'Menunggu Verifikasi',
        'Gagal'        => 'Gagal',
        'Dikembalikan' => 'Dikembalikan'
    ];
    $paymentStatusByBooking[$p['booking_id']] = $mapStatus[$p['payment_status']] ?? 'Belum Dibayar';
}

// =========================================================================
// 9. AMBIL DATA BOOKINGS BESERTA DAFTAR PENUMPANG & KURSI (booking_seat)
// =========================================================================
$passengersByBooking = [];
$qBookingSeats = mysqli_query($conn, "
    SELECT bs.booking_id, bs.passenger_name, bs.passenger_phone, bs.passenger_email, s.seat_number
    FROM booking_seat bs
    JOIN seat s ON bs.seat_id = s.seat_id
    ORDER BY CAST(s.seat_number AS UNSIGNED) ASC
");
while ($bs = mysqli_fetch_assoc($qBookingSeats)) {
    $passengersByBooking[$bs['booking_id']][] = [
        'name'  => $bs['passenger_name'],
        'phone' => $bs['passenger_phone'],
        'email' => $bs['passenger_email'] ?? '',
        'seat'  => (string)$bs['seat_number']
    ];
}

$bookings = [];
$qBookings = mysqli_query($conn, "
    SELECT b.*, sc.route_id, sc.driver_id, sc.vehicle_id, et.ticket_id
    FROM booking b
    JOIN schedule sc ON b.schedule_id = sc.schedule_id
    LEFT JOIN e_ticket et ON b.booking_id = et.booking_id
");
while ($b = mysqli_fetch_assoc($qBookings)) {
    $bid = $b['booking_id'];
    $bookings[] = [
        'id'            => $bid,
        'code'          => $b['booking_code'],
        'userId'        => $b['passenger_id'],
        'scheduleId'    => $b['schedule_id'],
        'routeId'       => $b['route_id'],
        'driverId'      => $b['driver_id'],
        'vehicleId'     => $b['vehicle_id'],
        'ticketId'      => $b['ticket_id'] ?? null,
        'passengers'    => $passengersByBooking[$bid] ?? [],
        'bookingDate'   => date('c', strtotime($b['booking_date'])),
        'status'        => $b['status'],
        'paymentStatus' => $paymentStatusByBooking[$bid] ?? 'Belum Dibayar',
        'totalPrice'    => (float)$b['total_price']
    ];
}

// =========================================================================
// 10. KIRIM RESPONS JSON KE FRONTEND
// =========================================================================
echo json_encode([
    'ok'        => true,
    'users'     => $users,
    'routes'    => $routes,
    'vehicles'  => $vehicles,
    'drivers'   => $drivers,
    'schedules' => $schedules,
    'bookings'  => $bookings,
    'payments'  => $payments
]);
?>