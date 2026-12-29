# CinePulse — Backend API (`BE_Cinema`)

Hệ thống Backend REST API & WebSocket Realtime cho nền tảng đặt vé xem phim, bán vé tại quầy (POS), soát vé điện tử QR và quản trị chuỗi rạp chiếu phim **CinePulse**.

- **Website Production:** https://cinepulse-qlda.duckdns.org
- **Frontend Repository:** https://github.com/vanlh25/FE_Cinema
- **Backend Repository:** https://github.com/vanlh25/BE_Cinema

---

## 1. Tổng quan dự án

**CinePulse** là hệ thống quản lý và đặt vé xem phim trực tuyến phục vụ đầy đủ 3 nhóm người dùng (**Khách hàng / Khách vãng lai**, **Nhân viên rạp**, **Quản trị viên**) với các tính năng trọng tâm:

- **Đặt vé & giữ ghế realtime:** Giữ ghế theo suất chiếu với khóa phân tán trên Redis, đồng bộ trạng thái ghế tức thời qua Socket.IO (`/seat`), tự động nhả ghế & đóng đơn khi hết hạn.
- **Đặt vé không cần tài khoản (Guest Checkout):** Khách vãng lai đặt vé bằng email/SĐT, nhận vé điện tử QR qua email và tra cứu lại đơn vé trực tuyến.
- **Thanh toán đa cổng & đối soát tự động:** Hỗ trợ **Stripe**, **PayPal**, **MoMo**, **VNPay** cùng cron đối soát giao dịch định kỳ mỗi phút, xử lý hoàn tiền khi rạp hủy suất chiếu và thanh toán trực tiếp tại quầy (tiền mặt, chuyển khoản, quẹt thẻ).
- **Vé điện tử QR & soát vé tại rạp:** Sinh mã QR định danh từng vé, gửi email xác nhận tự động, soát vé kiểm tra hợp lệ theo rạp/suất chiếu và quản lý bàn giao bắp nước.
- **Bán vé tại quầy (POS) & quản lý ca làm việc:** Nhân viên mở/đóng ca bán vé, đối soát doanh thu theo ca, quản lý tồn kho bắp nước tách riêng theo từng rạp.
- **Khuyến mãi, tích điểm & tương tác:** Mã giảm giá theo điều kiện (phim, thời gian, giá trị tối thiểu, giới hạn lượt), tích điểm & đổi điểm thành viên (Loyalty), đánh giá phim, phim yêu thích, thông báo realtime (`/notification`).
- **Trợ lý phim AI (Gemini):** Gợi ý phim, lịch chiếu và giải đáp chính sách rạp dựa trên dữ liệu thực của hệ thống qua Google Gemini API.
- **Quản trị & vận hành:** Quản lý phim, rạp, phòng chiếu & sơ đồ ghế, suất chiếu, bảng giá vé theo loại ghế/khung giờ, bắp nước & kho, banner/tin tức, thống kê doanh thu, xuất báo cáo Excel và nhật ký kiểm toán (Audit Log).

---

## 2. Kiến trúc hệ thống

```mermaid
flowchart TB
    Client["Trình duyệt / FE_Cinema (React 19 + Vite)"]
    Nginx["Nginx Reverse Proxy (HTTPS :443)<br/>/api/* -> cinema-be:3000/*<br/>/socket.io/* -> WebSocket Upgrade"]
    BE["BE_Cinema (NestJS 11 + Socket.IO)<br/>Port 3000 | GET /health"]
    PG[("PostgreSQL (TypeORM + Migrations)")]
    Redis[("Redis (Seat Lock / Throttle / Cache)")]
    Ext["Dịch vụ bên ngoài<br/>Cloudinary · Gmail SMTP · Google OAuth<br/>Gemini AI · Stripe · PayPal · MoMo · VNPay"]

    Client --> Nginx --> BE
    BE --> PG
    BE --> Redis
    BE --> Ext
```

---

## 3. Công nghệ sử dụng

| Nhóm | Công nghệ / Thư viện |
| :--- | :--- |
| **Runtime & Framework** | Node.js 24, NestJS 11, TypeScript 5.9, Express |
| **Cơ sở dữ liệu & ORM** | PostgreSQL (hỗ trợ SSL Cloud), TypeORM 0.3 (Migrations + Seed tự động) |
| **Bộ nhớ đệm & Khóa phân tán** | Redis (`ioredis` 5, hỗ trợ TLS Cloud) |
| **Realtime** | Socket.IO 4.8 (`@nestjs/platform-socket.io`, `@nestjs/websockets`) |
| **Xác thực & Bảo mật** | JWT Access/Refresh Token (HttpOnly Cookie), Passport, Google OAuth (`google-auth-library`), `bcrypt`, `helmet`, `compression`, `@nestjs/throttler`, `class-validator`, `zod` |
| **Thanh toán** | Stripe Checkout (Test Mode), PayPal Sandbox, MoMo Sandbox, VNPay Sandbox |
| **Lưu trữ, Email & Tiện ích** | Cloudinary, Nodemailer (SMTP), `qrcode`, `exceljs`, `@nestjs/schedule`, `@nestjs/event-emitter`, `date-fns` |
| **AI** | Google GenAI SDK (`@google/genai`) — Gemini |
| **Kiểm thử & Chất lượng mã** | Jest 30, `@nestjs/testing`, ESLint 9, Prettier |
| **Đóng gói & Triển khai** | Docker (Multi-stage), Docker Compose, Nginx, GitHub Actions (CI/CD 4 chặng + GHCR) trên AWS EC2 |

---

## 4. Cấu trúc thư mục

```text
BE_Cinema/
├── .github/
│   └── workflows/
│       └── deploy-be.yml          # CI/CD 4 chặng (Lint/Build -> Jest -> Docker GHCR -> Deploy EC2 & Health Check)
├── deploy/
│   └── nginx/
│       └── default.conf           # Cấu hình Nginx Reverse Proxy HTTPS + WebSocket + cookie path rewrite
├── postman/                       # Bộ Postman Collection & Environment mẫu để test API
├── src/
│   ├── constants/                 # Hằng số biến môi trường (env.constants.ts)
│   ├── core/                      # ApiResponse, CustomException, Filters, Interceptors, Security/Guards/Throttler
│   ├── database/                  # TypeORM DataSource & DatabaseSeedService
│   ├── migrations/                # Các PostgreSQL migrations & dữ liệu mẫu (data/seed-catalog.ts)
│   ├── module/
│   │   ├── ai-advisor/            # Trợ lý gợi ý phim AI (Gemini)
│   │   ├── audit/                 # Nhật ký thao tác quản trị (Audit Log)
│   │   ├── auth/                  # Đăng nhập, đăng ký, JWT refresh cookie, Google OAuth, quên mật khẩu
│   │   ├── booking/               # Giữ ghế realtime (/seat), báo giá, tạo đơn, bàn giao bắp nước
│   │   ├── cinema/                # Quản lý cụm rạp, phòng chiếu, sơ đồ ghế
│   │   ├── cloudinary/            # Upload & tối ưu hình ảnh Cloudinary
│   │   ├── concession/            # Quản lý sản phẩm bắp nước, combo & tồn kho theo từng rạp
│   │   ├── content/               # Banner trang chủ & bài viết tin tức
│   │   ├── favorite/              # Danh sách phim yêu thích
│   │   ├── health/                # Endpoint công khai GET /health kiểm tra PostgreSQL + Redis
│   │   ├── home/                  # API tổng hợp dữ liệu trang chủ
│   │   ├── loyalty/               # Lịch sử tích điểm & đổi điểm thành viên
│   │   ├── mails/                 # Gửi email xác thực, quên mật khẩu, vé điện tử QR
│   │   ├── movie/                 # Quản lý phim, thể loại, trạng thái công chiếu
│   │   ├── notification/          # Thông báo người dùng & Socket.IO /notification
│   │   ├── payment/               # Stripe, PayPal, MoMo, VNPay, IPN/Return, Cron đối soát, hoàn tiền
│   │   ├── pricing/               # Quy tắc giá vé theo loại phòng, loại ghế, khung giờ
│   │   ├── promotion/             # Quản lý mã khuyến mãi & kiểm tra điều kiện áp dụng
│   │   ├── redis/                 # Kết nối Redis & distributed lock
│   │   ├── review/                # Đánh giá & chấm điểm phim
│   │   ├── shift/                 # Mở/đóng ca bán vé quầy POS & đối soát ca
│   │   ├── showtime/              # Quản lý suất chiếu & tự động cập nhật trạng thái
│   │   ├── statistics/            # Thống kê doanh thu, phim, xuất báo cáo Excel
│   │   ├── ticket/                # Sinh vé QR, tra cứu vé, soát vé Check-in
│   │   └── users/                 # Quản lý người dùng & phân quyền (CUSTOMER, STAFF, ADMIN)
│   ├── app.module.ts
│   └── main.ts
├── .env.example                   # Mẫu biến môi trường chạy Local
├── .env.prod.example              # Mẫu biến môi trường Production cho AWS EC2
├── Dockerfile                     # Multi-stage Docker build (Node 24 slim)
├── docker-compose.yml             # Chạy trọn bộ BE + FE + PostgreSQL + Redis ở Local
├── docker-compose.prod.yml        # Chạy cụm Production (Nginx + BE + FE) trên EC2
└── package.json
```

---

## 5. Hướng dẫn cài đặt & chạy dự án

### Yêu cầu môi trường

- **Node.js** `>= 24` và `npm`
- **PostgreSQL** `>= 16` (local hoặc cloud như Neon/Supabase)
- **Redis** `>= 7` (local hoặc cloud như Aiven/Upstash)
- *(Tùy chọn)* **Docker Desktop** nếu chạy cả hệ thống bằng Docker Compose

### Cách 1: Chạy trực tiếp ở môi trường phát triển (Local)

```bash
# 1. Clone dự án
git clone https://github.com/vanlh25/BE_Cinema.git
cd BE_Cinema

# 2. Cài đặt dependencies
npm install

# 3. Tạo file biến môi trường từ file mẫu và điền thông tin kết nối
cp .env.example .env

# 4. Khởi chạy server phát triển (hot-reload)
npm run start:dev
```

- API chạy mặc định tại `http://localhost:3000`.
- Lần khởi chạy đầu tiên hệ thống tự động chạy toàn bộ **TypeORM migrations**, nạp dữ liệu mẫu và tạo tài khoản quản trị theo `ADMIN_MAIL` / `ADMIN_PASSWORD`.
- Các dịch vụ bên thứ ba (Cloudinary, SMTP, Gemini AI, Google OAuth, cổng thanh toán) nếu chưa điền khóa thì chỉ tính năng tương ứng chưa khả dụng, phần còn lại vẫn chạy bình thường.

### Cách 2: Chạy trọn bộ hệ thống bằng Docker Compose (Local)

Đặt hai thư mục `BE_Cinema` và `FE_Cinema` cạnh nhau, tạo file `BE_Cinema/.env`, sau đó chạy trong thư mục `BE_Cinema`:

```bash
docker compose up --build
```

- **Frontend Web:** `http://localhost:5173` (đổi cổng bằng `WEB_PORT`)
- **Backend API:** `http://localhost:3000` (đổi cổng bằng `API_PORT`)
- PostgreSQL 17 và Redis 8 chạy tách biệt hoàn toàn trong Docker, không ảnh hưởng dữ liệu cloud.

---

## 6. Biến môi trường chính

Xem đầy đủ tại `.env.example` (local) và `.env.prod.example` (production):

| Nhóm biến | Biến chính | Mô tả |
| :--- | :--- | :--- |
| **Server & CORS** | `PORT`, `NODE_ENV`, `TRUST_PROXY`, `FRONTEND_URL` | Cổng chạy, chế độ môi trường, cấu hình proxy (`loopback` ở local, `uniquelocal` sau Nginx Docker) và danh sách origin được phép CORS |
| **PostgreSQL** | `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASS`, `DB_NAME`, `DB_SSL`, `DB_SYNCHRONIZE` | Thông tin kết nối DB (mặc định tắt `DB_SYNCHRONIZE=false`, dùng migrations) |
| **Redis** | `REDIS_HOST`, `REDIS_PORT`, `REDIS_USER`, `REDIS_PASS`, `REDIS_DB`, `REDIS_TLS` | Kết nối Redis cho khóa giữ ghế, throttle và đối soát thanh toán |
| **JWT & OAuth** | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `GOOGLE_CLIENT_ID` | Khóa ký Access/Refresh Token và Google OAuth Client ID (dùng chung với `VITE_GOOGLE_CLIENT_ID` ở FE) |
| **Admin Seed** | `ADMIN_MAIL`, `ADMIN_PASSWORD` | Tài khoản quản trị viên khởi tạo lần đầu |
| **Cloudinary & Mail** | `CLOUDINARY_*`, `MAIL_HOST`, `MAIL_PORT`, `MAIL_USER`, `MAIL_PASS`, `MAIL_FROM` | Lưu trữ ảnh và gửi email vé điện tử QR / OTP |
| **Thanh toán** | `STRIPE_*`, `PAYPAL_*`, `MOMO_*`, `VNP_*`, `NGROK_URL` | Cấu hình sandbox các cổng thanh toán (local dùng `ngrok` cho IPN; production trỏ trực tiếp `https://<domain>/api/payments/...`) |
| **AI Advisor** | `GEMINI_API_KEY`, `AI_MODEL` | Khóa API và model Google Gemini cho trợ lý gợi ý phim |

---

## 7. Các lệnh thường dùng

| Lệnh | Mô tả |
| :--- | :--- |
| `npm run start:dev` | Chạy API ở chế độ phát triển có watch/reload |
| `npm run build` | Biên dịch TypeScript sang thư mục `dist/` |
| `npm run start:prod` | Chạy bản production từ `dist/main.js` |
| `npm test` | Chạy toàn bộ unit test với Jest |
| `npm run test:cov` | Chạy unit test kèm báo cáo độ phủ (coverage) |
| `npm run lint:check` | Kiểm tra lỗi ESLint (nghiêm ngặt `--max-warnings 0`) |
| `npm run lint` | Kiểm tra và tự động sửa lỗi ESLint |
| `npm run format` | Định dạng mã nguồn bằng Prettier |
| `npm run migration:run` | Chạy các database migration chưa thực thi |
| `npm run migration:revert` | Hoàn tác migration gần nhất |
| `npm run migration:generate` | Sinh migration mới từ thay đổi entity |

---

## 8. API, WebSocket & Kiểm thử

- **Postman Collection:** Toàn bộ danh sách API kèm payload mẫu được lưu trong thư mục `postman/`.
- **Health Check:** `GET /health` (trên production qua Nginx: `GET /api/health`) kiểm tra trực tiếp kết nối PostgreSQL và Redis, trả HTTP `200` (`status: "UP"`) hoặc `503` (`status: "DOWN"`).
- **WebSocket Namespaces (Socket.IO):**
  - `/seat` — Đồng bộ giữ ghế / nhả ghế / ghế đã đặt theo từng suất chiếu realtime.
  - `/notification` — Đẩy thông báo trạng thái đơn vé và thông báo hệ thống tới người dùng theo thời gian thực.

---

## 9. Triển khai Production & CI/CD

Dự án đã tích hợp sẵn **GitHub Actions CI/CD 4 chặng** tại `.github/workflows/deploy-be.yml`:

1. **Build & Lint:** Cài đặt dependencies, chạy `npm run lint:check` và `npm run build`.
2. **Unit Tests:** Chạy toàn bộ bộ test Jest (`npm test`).
3. **Docker Build & Push:** Đóng gói multi-stage Docker image và đẩy lên GHCR (`ghcr.io/vanlh25/cinema-be:latest`) khi merge/push vào `main`.
4. **Auto Deploy & Health Check:** Tự động đồng bộ `docker-compose.prod.yml` & `deploy/nginx/default.conf` sang AWS EC2, kéo image mới, reload Nginx và xác minh `GET https://cinepulse-qlda.duckdns.org/api/health` trả về `"status":"UP"`.

> **Lưu ý khi cấu hình Production:**
> - Bắt buộc bật `NODE_ENV=production` và chạy qua HTTPS để trình duyệt gửi `Secure` HttpOnly Cookie (`refreshToken`, `guest_session`).
> - Đặt `TRUST_PROXY=uniquelocal` khi chạy sau container Nginx để rate-limit và ghi nhận IP thanh toán chính xác.
> - Dùng `JWT_ACCESS_SECRET` và `JWT_REFRESH_SECRET` ngẫu nhiên, khác nhau (`>= 32` ký tự).
> - Đường dẫn callback cổng thanh toán đi qua Nginx cần có tiền tố `/api` (ví dụ `https://cinepulse-qlda.duckdns.org/api/payments/stripe/return`).
