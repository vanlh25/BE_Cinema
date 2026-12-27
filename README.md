# BE_Cinema

API đặt vé xem phim và soát vé trực tuyến CinePulse: NestJS 11, PostgreSQL, Redis, Socket.IO.

## Chạy khi phát triển

Cần Node.js 24, PostgreSQL và Redis.

```bash
npm install
cp .env.example .env   # rồi điền thông tin kết nối và khóa
npm run start:dev
```

Lần chạy đầu tự tạo bảng, dữ liệu mẫu và tài khoản quản lý theo `ADMIN_MAIL`, `ADMIN_PASSWORD`.
Dịch vụ nào chưa có khóa thì chỉ tính năng đó không dùng được.

## Chạy cả hệ thống bằng Docker

Đặt `BE_Cinema` và `FE_Cinema` cạnh nhau, tạo `BE_Cinema/.env`, rồi chạy trong `BE_Cinema`:

```bash
docker compose up --build
```

Trang web ở http://localhost:5173, API ở http://localhost:3000. Database và Redis nằm riêng trong Docker.
Đổi cổng bằng biến `WEB_PORT` và `API_PORT`.

## Lệnh thường dùng

| Lệnh | Việc |
|---|---|
| `npm test` | Chạy test |
| `npm run lint:check` | Kiểm tra quy tắc code |
| `npm run build` | Build bản chính thức |
| `npm run start:prod` | Chạy bản đã build |
| `npm run migration:run` | Cập nhật cấu trúc database |

## Khi đưa lên máy chủ thật (AWS EC2 & CI/CD 4 bước)

- Đặt `NODE_ENV=production` và chạy qua HTTPS, vì cookie đăng nhập chỉ gửi qua HTTPS.
- `FRONTEND_URL` là địa chỉ trang web, nhiều địa chỉ cách nhau bằng dấu phẩy.
- `TRUST_PROXY` là địa chỉ proxy đứng trước API (`uniquelocal` khi chạy sau container Nginx trong mạng Docker). Đặt sai thì giới hạn truy cập tính nhầm IP khách.
- Dùng `JWT_ACCESS_SECRET` và `JWT_REFRESH_SECRET` dài, ngẫu nhiên và khác nhau.
- Đã cấu hình sẵn `docker-compose.prod.yml`, `deploy/nginx/default.conf`, `.env.prod.example`, endpoint `GET /health` và workflow CI/CD 4 bước `.github/workflows/deploy-be.yml`.
- Xem hướng dẫn triển khai thủ công từng bước tại [DEPLOY_AWS_EC2_README.md](../DEPLOY_AWS_EC2_README.md).

Danh sách API kèm ví dụ nằm trong thư mục `postman`.
