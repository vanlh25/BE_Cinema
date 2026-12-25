export enum EAuditArea {
  MOVIE = 'MOVIE',
  CINEMA = 'CINEMA',
  SHOWTIME = 'SHOWTIME',
  PRICING = 'PRICING',
  CONCESSION = 'CONCESSION',
  PROMOTION = 'PROMOTION',
  BOOKING = 'BOOKING',
  TICKET = 'TICKET',
  SHIFT = 'SHIFT',
  USER = 'USER',
  REVIEW = 'REVIEW',
  CONTENT = 'CONTENT',
}

interface IAuditAction {
  area: EAuditArea;
  label: string;
}

const action = (area: EAuditArea, label: string): IAuditAction => ({
  area,
  label,
});

/**
 * Tên thao tác theo "PHƯƠNG THỨC đường dẫn". Thêm API ghi dữ liệu mới cho quản lý hoặc nhân viên
 * thì phải thêm vào đây hoặc vào UNAUDITED_ROUTES, audit-actions.spec.ts sẽ báo lỗi nếu thiếu.
 */
export const AUDIT_ACTIONS: Readonly<Record<string, IAuditAction>> = {
  'POST /movies/create-movie': action(EAuditArea.MOVIE, 'Thêm phim'),
  'PUT /movies/update-movie/:id': action(EAuditArea.MOVIE, 'Sửa phim'),
  'DELETE /movies/delete-movie/:id': action(EAuditArea.MOVIE, 'Xóa phim'),

  'POST /cinemas': action(EAuditArea.CINEMA, 'Thêm rạp'),
  'PUT /cinemas/:id': action(EAuditArea.CINEMA, 'Sửa rạp'),
  'DELETE /cinemas/:id': action(EAuditArea.CINEMA, 'Xóa rạp'),
  'POST /cinemas/:id/image': action(EAuditArea.CINEMA, 'Đổi ảnh rạp'),
  'POST /cinemas/:cinemaId/rooms': action(EAuditArea.CINEMA, 'Thêm phòng'),
  'PUT /cinemas/rooms/:roomId': action(EAuditArea.CINEMA, 'Sửa phòng'),
  'DELETE /cinemas/rooms/:roomId': action(EAuditArea.CINEMA, 'Xóa phòng'),
  'POST /cinemas/rooms/:roomId/generate-seats': action(
    EAuditArea.CINEMA,
    'Tạo ghế cho phòng',
  ),
  'PUT /cinemas/rooms/:roomId/layout': action(
    EAuditArea.CINEMA,
    'Sửa sơ đồ ghế',
  ),
  'PATCH /cinemas/rooms/:roomId/seats/:seatId/status': action(
    EAuditArea.CINEMA,
    'Đổi trạng thái ghế',
  ),

  'POST /showtimes': action(EAuditArea.SHOWTIME, 'Thêm suất chiếu'),
  'POST /showtimes/bulk': action(EAuditArea.SHOWTIME, 'Thêm nhiều suất chiếu'),
  'PUT /showtimes/:id': action(EAuditArea.SHOWTIME, 'Sửa suất chiếu'),
  'DELETE /showtimes/:id': action(EAuditArea.SHOWTIME, 'Xóa suất chiếu'),

  'POST /tickets/prices': action(EAuditArea.PRICING, 'Thêm giá vé'),
  'POST /tickets/prices/bulk': action(EAuditArea.PRICING, 'Thêm nhiều giá vé'),
  'PUT /tickets/prices/:id': action(EAuditArea.PRICING, 'Sửa giá vé'),
  'DELETE /tickets/prices/:id': action(EAuditArea.PRICING, 'Xóa giá vé'),
  'PUT /pricing/rules': action(EAuditArea.PRICING, 'Sửa phụ thu và giảm giá'),
  'POST /pricing/holidays': action(EAuditArea.PRICING, 'Thêm ngày lễ'),
  'DELETE /pricing/holidays/:id': action(EAuditArea.PRICING, 'Xóa ngày lễ'),

  'POST /concessions': action(EAuditArea.CONCESSION, 'Thêm bắp nước'),
  'PUT /concessions/:id': action(EAuditArea.CONCESSION, 'Sửa bắp nước'),
  'DELETE /concessions/:id': action(EAuditArea.CONCESSION, 'Xóa bắp nước'),
  'POST /concessions/:id/stocks': action(
    EAuditArea.CONCESSION,
    'Điều chỉnh tồn kho',
  ),

  'POST /promotions': action(EAuditArea.PROMOTION, 'Thêm khuyến mãi'),
  'PUT /promotions/:id': action(EAuditArea.PROMOTION, 'Sửa khuyến mãi'),
  'DELETE /promotions/:id': action(EAuditArea.PROMOTION, 'Xóa khuyến mãi'),

  'POST /bookings/staff': action(EAuditArea.BOOKING, 'Tạo đơn tại quầy'),
  'PUT /bookings/:id/concessions': action(
    EAuditArea.BOOKING,
    'Đổi bắp nước của đơn',
  ),
  'POST /bookings/:id/cancel': action(EAuditArea.BOOKING, 'Hủy đơn'),
  'POST /bookings/:id/deliver-concessions': action(
    EAuditArea.BOOKING,
    'Giao bắp nước',
  ),
  'POST /bookings/:id/schedule-choice': action(
    EAuditArea.BOOKING,
    'Chọn giữ vé hoặc hoàn tiền giúp khách',
  ),
  'POST /payments/checkout': action(EAuditArea.BOOKING, 'Thu tiền đơn'),
  'POST /payments/bookings/:bookingId/resend-tickets': action(
    EAuditArea.BOOKING,
    'Gửi lại email vé',
  ),
  'POST /refunds/:id/complete': action(
    EAuditArea.BOOKING,
    'Xác nhận đã hoàn tiền',
  ),

  'POST /tickets/:qrCode/checkin': action(EAuditArea.TICKET, 'Soát vé'),
  'POST /tickets/orders/:bookingCode/checkin': action(
    EAuditArea.TICKET,
    'Soát cả đơn',
  ),

  'POST /shifts/open': action(EAuditArea.SHIFT, 'Mở ca'),
  'POST /shifts/:id/close': action(EAuditArea.SHIFT, 'Chốt ca'),

  'POST /users/staff': action(EAuditArea.USER, 'Tạo tài khoản nhân viên'),
  'PUT /users/:id/status': action(EAuditArea.USER, 'Khóa hoặc mở tài khoản'),
  'PUT /users/:id/role': action(EAuditArea.USER, 'Đổi vai trò'),
  'PUT /users/:id/cinema': action(EAuditArea.USER, 'Phân công rạp'),
  'PUT /users/:id/date-of-birth': action(EAuditArea.USER, 'Sửa ngày sinh'),

  'PUT /reviews/:id/hidden': action(EAuditArea.REVIEW, 'Ẩn hoặc hiện đánh giá'),

  'POST /banners': action(EAuditArea.CONTENT, 'Thêm banner'),
  'PUT /banners/:id': action(EAuditArea.CONTENT, 'Sửa banner'),
  'DELETE /banners/:id': action(EAuditArea.CONTENT, 'Xóa banner'),
  'POST /news': action(EAuditArea.CONTENT, 'Thêm tin tức'),
  'PUT /news/:id': action(EAuditArea.CONTENT, 'Sửa tin tức'),
  'DELETE /news/:id': action(EAuditArea.CONTENT, 'Xóa tin tức'),
};

// Không đổi dữ liệu lâu dài: giữ ghế tạm, xem trước giá, tải ảnh lên trước khi lưu
export const UNAUDITED_ROUTES: readonly string[] = [
  'POST /bookings/staff/hold-seats',
  'POST /bookings/staff/quote',
  'POST /content/images',
];
