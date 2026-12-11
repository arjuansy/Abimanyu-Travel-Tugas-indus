<?php
// C:\xampp\htdocs\abimanyu-travel\api\tickets.php
date_default_timezone_set('Asia/Jakarta');
require 'koneksi.php';

// Mendukung parameter lewat GET (URL query) maupun POST (JSON body)
$input     = json_decode(file_get_contents('php://input'), true) ?: [];
$action    = $_GET['action'] ?? $input['action'] ?? 'detail';
$userId    = trim($_GET['userId'] ?? $input['userId'] ?? '');
$bookingId = trim($_GET['bookingId'] ?? $_GET['id'] ?? $input['bookingId'] ?? '');
$ticketId  = trim($_GET['ticketId'] ?? $input['ticketId'] ?? '');

// =========================================================================
// HELPER: Ambil daftar penumpang & nomor kursi per booking_id
// =========================================================================
function getBookingPassengers($conn, $bookingId) {
    $stmt = mysqli_prepare($conn, "
        SELECT bs.passenger_name, bs.passenger_phone, bs.passenger_email, s.seat_number
        FROM booking_seat bs
        JOIN seat s ON bs.seat_id = s.seat_id
        WHERE bs.booking_id = ?
        ORDER BY CAST(s.seat_number AS UNSIGNED) ASC
    ");
    mysqli_stmt_bind_param($stmt, 's', $bookingId);
    mysqli_stmt_execute($stmt);
    $res  = mysqli_stmt_get_result($stmt);
    $list = [];
    while ($row = mysqli_fetch_assoc($res)) {
        $list[] = [
            'name'  => $row['passenger_name'],
            'phone' => $row['passenger_phone'],
            'email' => $row['passenger_email'] ?? '',
            'seat'  => (string)$row['seat_number']
        ];
    }
    return $list;
}

// =========================================================================
// 1. ACTION: DETAIL E-TICKET (Untuk halaman ticket.html)
// =========================================================================
if ($action === 'detail') {
    if ($bookingId === '' && $ticketId === '') {
        echo json_encode(['ok' => false, 'error' => 'Parameter bookingId atau ticketId wajib diisi.']);
        exit;
    }

    if ($ticketId !== '') {
        $sql = "
            SELECT b.*, p.name AS user_name,
                   sc.route_id, sc.driver_id, sc.vehicle_id, sc.departure_date, SUBSTR(sc.departure_time, 1, 5) AS dep_time,
                   r.origin, r.destination, r.distance, r.duration, r.price AS route_price,
                   v.name AS vehicle_name, v.vehicle_type, v.plate_number,
                   d.name AS driver_name, d.phone AS driver_phone,
                   pay.payment_status, pay.method_payment, pay.provider, pay.paid_at,
                   et.ticket_id, et.issued_at
            FROM e_ticket et
            JOIN booking b ON et.booking_id = b.booking_id
            JOIN passenger p ON b.passenger_id = p.passenger_id
            JOIN schedule sc ON b.schedule_id = sc.schedule_id
            JOIN route r ON sc.route_id = r.route_id
            LEFT JOIN vehicle v ON sc.vehicle_id = v.vehicle_id
            LEFT JOIN driver d ON sc.driver_id = d.driver_id
            LEFT JOIN payment pay ON b.booking_id = pay.booking_id
            WHERE et.ticket_id = ?
            LIMIT 1
        ";
        $param = $ticketId;
    } else {
        $sql = "
            SELECT b.*, p.name AS user_name,
                   sc.route_id, sc.driver_id, sc.vehicle_id, sc.departure_date, SUBSTR(sc.departure_time, 1, 5) AS dep_time,
                   r.origin, r.destination, r.distance, r.duration, r.price AS route_price,
                   v.name AS vehicle_name, v.vehicle_type, v.plate_number,
                   d.name AS driver_name, d.phone AS driver_phone,
                   pay.payment_status, pay.method_payment, pay.provider, pay.paid_at,
                   et.ticket_id, et.issued_at
            FROM booking b
            JOIN passenger p ON b.passenger_id = p.passenger_id
            JOIN schedule sc ON b.schedule_id = sc.schedule_id
            JOIN route r ON sc.route_id = r.route_id
            LEFT JOIN vehicle v ON sc.vehicle_id = v.vehicle_id
            LEFT JOIN driver d ON sc.driver_id = d.driver_id
            LEFT JOIN payment pay ON b.booking_id = pay.booking_id
            LEFT JOIN e_ticket et ON b.booking_id = et.booking_id
            WHERE b.booking_id = ? OR b.booking_code = ?
            LIMIT 1
        ";
        $param = $bookingId;
    }

    $stmt = mysqli_prepare($conn, $sql);
    if ($ticketId !== '') {
        mysqli_stmt_bind_param($stmt, 's', $param);
    } else {
        mysqli_stmt_bind_param($stmt, 'ss', $param, $param);
    }
    mysqli_stmt_execute($stmt);
    $row = mysqli_fetch_assoc(mysqli_stmt_get_result($stmt));

    if (!$row) {
        echo json_encode(['ok' => false, 'error' => 'Tiket atau data booking tidak ditemukan.']);
        exit;
    }

    // Validasi kepemilikan tiket jika userId dikirim
    if ($userId !== '' && $row['passenger_id'] !== $userId) {
        echo json_encode(['ok' => false, 'error' => 'Tiket tidak ditemukan untuk akun ini.']);
        exit;
    }

    $mapPayStatus = [
        'Berhasil'     => 'Lunas',
        'Pending'      => 'Menunggu Verifikasi',
        'Gagal'        => 'Gagal',
        'Dikembalikan' => 'Dikembalikan'
    ];
    $payStatusLabel = $mapPayStatus[$row['payment_status'] ?? ''] ?? 'Belum Dibayar';

    // Pastikan e-ticket tercatat di tabel e_ticket jika booking sudah Dikonfirmasi & Lunas
    $finalTicketId = $row['ticket_id'];
    $finalIssuedAt = $row['issued_at'];
    if ($row['status'] === 'Dikonfirmasi' && $payStatusLabel === 'Lunas' && empty($finalTicketId)) {
        $finalTicketId = 'TKT-' . $row['booking_code'];
        $finalIssuedAt = date('Y-m-d H:i:s');
        $stmtIns = mysqli_prepare($conn, "INSERT IGNORE INTO e_ticket (ticket_id, booking_id, issued_at) VALUES (?, ?, ?)");
        mysqli_stmt_bind_param($stmtIns, 'sss', $finalTicketId, $row['booking_id'], $finalIssuedAt);
        mysqli_stmt_execute($stmtIns);
    }

    $passengers = getBookingPassengers($conn, $row['booking_id']);

    echo json_encode([
        'ok' => true,
        'ticket' => [
            'ticketId'      => $finalTicketId,
            'issuedAt'      => $finalIssuedAt ? date('c', strtotime($finalIssuedAt)) : null,
            'bookingId'     => $row['booking_id'],
            'code'          => $row['booking_code'],
            'userId'        => $row['passenger_id'],
            'userName'      => $row['user_name'],
            'scheduleId'    => $row['schedule_id'],
            'bookingDate'   => date('c', strtotime($row['booking_date'])),
            'status'        => $row['status'],
            'paymentStatus' => $payStatusLabel,
            'paymentMethod' => $row['method_payment'] ?? '-',
            'totalPrice'    => (float)$row['total_price'],
            'route' => [
                'id'          => $row['route_id'],
                'origin'      => $row['origin'],
                'destination' => $row['destination'],
                'distance'    => (int)$row['distance'],
                'duration'    => (int)$row['duration'],
                'price'       => (float)$row['route_price']
            ],
            'schedule' => [
                'id'   => $row['schedule_id'],
                'date' => $row['departure_date'],
                'time' => $row['dep_time']
            ],
            'vehicle' => $row['vehicle_id'] ? [
                'id'    => $row['vehicle_id'],
                'name'  => $row['vehicle_name'],
                'type'  => $row['vehicle_type'],
                'plate' => $row['plate_number']
            ] : null,
            'driver' => $row['driver_id'] ? [
                'id'    => $row['driver_id'],
                'name'  => $row['driver_name'],
                'phone' => $row['driver_phone']
            ] : null,
            'passengers' => $passengers
        ]
    ]);
    exit;
}

// =========================================================================
// 2. ACTION: LIST BOOKING PENUMPANG (Untuk halaman my-bookings.html)
// =========================================================================
if ($action === 'list') {
    if ($userId === '') {
        echo json_encode(['ok' => false, 'error' => 'Parameter userId wajib diisi.']);
        exit;
    }

    $stmt = mysqli_prepare($conn, "
        SELECT b.*, sc.route_id, sc.driver_id, sc.vehicle_id,
               pay.payment_status, et.ticket_id
        FROM booking b
        JOIN schedule sc ON b.schedule_id = sc.schedule_id
        LEFT JOIN payment pay ON b.booking_id = pay.booking_id
        LEFT JOIN e_ticket et ON b.booking_id = et.booking_id
        WHERE b.passenger_id = ?
        ORDER BY b.booking_date DESC
    ");
    mysqli_stmt_bind_param($stmt, 's', $userId);
    mysqli_stmt_execute($stmt);
    $res = mysqli_stmt_get_result($stmt);

    $mapPayStatus = [
        'Berhasil'     => 'Lunas',
        'Pending'      => 'Menunggu Verifikasi',
        'Gagal'        => 'Gagal',
        'Dikembalikan' => 'Dikembalikan'
    ];

    $bookings = [];
    while ($b = mysqli_fetch_assoc($res)) {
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
            'passengers'    => getBookingPassengers($conn, $bid),
            'bookingDate'   => date('c', strtotime($b['booking_date'])),
            'status'        => $b['status'],
            'paymentStatus' => $mapPayStatus[$b['payment_status'] ?? ''] ?? 'Belum Dibayar',
            'totalPrice'    => (float)$b['total_price']
        ];
    }

    echo json_encode(['ok' => true, 'bookings' => $bookings]);
    exit;
}

echo json_encode(['ok' => false, 'error' => 'Aksi tidak dikenali.']);
?>
