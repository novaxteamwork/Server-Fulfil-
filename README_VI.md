# POD Order Manager — Quản lý đơn Poshmark (thay Google Sheets "Poshmark US T12")

Ứng dụng web chạy trên máy (localhost) để nhập và đi đơn POD nhanh như Google Sheets:
nhãn vận chuyển Poshmark gửi về Gmail → tự tạo dòng đơn → tải PDF lên Google Drive → seller điền phần còn lại.

## Khởi động nhanh

| Hệ điều hành | Cách chạy |
|---|---|
| macOS | Nhấp đúp `start.command` (hoặc `./start.sh` trong Terminal) |
| Windows | Nhấp đúp `start.bat` |

Script sẽ tự: cài thư viện (lần đầu) → tạo/migrate CSDL → tạo 30 đơn Demo → build giao diện → chạy server → mở trình duyệt.

Địa chỉ: **http://localhost:5178** (chỉ truy cập được từ chính máy này).

Yêu cầu: Node.js ≥ 22.13 (dùng SQLite tích hợp sẵn của Node, không cần cài database riêng).

Lệnh thủ công:
```bash
npm install --cache ./.npm-cache   # cài thư viện
npm run setup                      # migrate + seed Demo (nếu trống)
npm run build                      # build giao diện
npm start                          # chạy server
npm test                           # 17 test logic/pipeline/Excel
npm run test:e2e                   # 33 test nghiệm thu trên Chrome thật (cần server đang chạy; sẽ khôi phục dữ liệu Demo)
npm run seed                       # xoá & tạo lại dữ liệu Demo
```

## 4 trang

1. **Orders** (mặc định) — bảng tính chính.
1b. **Order 2027** — bảng theo mẫu SAN PM (A:AG) + đồng bộ một chiều lên Google Sheets. Xem `docs/ORDER_2027.md`.
2. **Label Inbox** — mọi nhãn nhận được: đã tạo đơn / trùng / cập nhật / cần duyệt / lỗi. Nhãn không rõ tài khoản → "Duyệt & tạo đơn".
3. **Accounts** — ánh xạ iCloud → alias Gmail → Team / Seller / Tên acc, bật/tắt, thời điểm kích hoạt.
4. **Settings** — chế độ Demo/Live, múi giờ, danh sách dropdown (Type, Size, Color, FF, Status + màu), bảng giá Cost, Google OAuth.

## Bảng Orders — 34 cột A:AH

Đúng thứ tự sheet gốc. Cột Y (trống) ẩn trên giao diện nhưng vẫn giữ vị trí khi xuất Excel.

| Cột | Tự động |
|---|---|
| A STT | Số thứ tự tự tăng (ID nội bộ riêng, bất biến) |
| B Month | `MONTH(C)` |
| C Date | Ngày nhận email theo múi giờ (mặc định Asia/Ho_Chi_Minh), sửa tay được, hiển thị DD/MM/YYYY |
| D/E/F Team/Seller/Tên acc | Từ trang Accounts |
| G ID Cus. | Chỉ lấy khi email/PDF ghi rõ (`Buyer: @username`) — không suy ra từ tên người nhận |
| H Mã đơn | `F&"_"&SUBSTITUTE(G,"_","")&"_"&TEXT(C,"DDMMYY")`, để trống + cảnh báo nếu thiếu dữ liệu |
| L Earning | Chỉ tự điền khi email ghi rõ "Your earnings: $…" |
| M Cost | Nhập tay; hoặc tự tra theo bảng giá bạn nhập trong Settings (không ghi đè giá nhập tay) |
| N Roi | `(L-M)/M`, hiển thị %, trống khi Cost trống/0 |
| O SL | Mặc định 1 |
| P Status | Mặc định "Chưa đi" (nhận nhãn không tự chuyển "Đã đi") |
| Q Label | Nút PDF: xem trong app, mở Drive, sao chép link, tải về, lịch sử phiên bản |
| AD Mockup / AE Design | Thumbnail tự lấy từ U / S (tương đương `IMAGE(…REGEXEXTRACT(…"[-\w]{25,}"))`) |
| AH Tracking | Trích từ text PDF (OCR dự phòng nếu cài tesseract + poppler), luôn lưu dạng chuỗi |

### 4 view (cùng một dữ liệu)
**ĐI ĐƠN** (mặc định) · **DESIGN** · **TÀI CHÍNH** · **TẤT CẢ**.

### Thao tác bảng tính
- Bấm chọn ô, kéo chuột / Shift+mũi tên để chọn vùng; Ctrl/Cmd+A chọn tất cả.
- Gõ trực tiếp, Enter / F2 / nhấp đúp để sửa; Enter lưu và xuống dòng, Tab sang phải, Esc huỷ.
- Dropdown có tìm kiếm (gõ "san" → Sand); gõ giá trị mới để dùng giá trị tuỳ chỉnh (trừ Status).
- Ctrl/Cmd+C sao chép vùng (TSV); Ctrl/Cmd+V dán nhiều ô từ Google Sheets/Excel. Dán 1 giá trị vào vùng chọn → điền cả vùng.
  Dán luôn ghi theo dòng **đang hiển thị** (an toàn khi đang sắp xếp/lọc), không tự tạo dòng mới, bỏ qua cột tự động.
- Delete xoá nội dung vùng chọn. Ctrl/Cmd+Z hoàn tác (tối đa 100 bước).
- Bấm cột STT để chọn dòng (Shift/Ctrl để chọn nhiều) → "Sửa hàng loạt", "Xoá dòng", "Xuất dòng đã chọn".
- Bấm tiêu đề cột để sắp xếp; kéo mép tiêu đề để đổi độ rộng (nhấp đúp để đặt lại).
- "Cài đặt cột": ẩn/hiện cột, số cột cố định bên trái, thu phóng, hiện chữ cột A/B/C.
- Mọi thay đổi tự lưu ngay (góc phải hiện "Đang lưu…/Đã lưu/Lỗi lưu"). Tuỳ chọn giao diện được nhớ trong trình duyệt.

### Ảnh thiết kế (S–X, Z–AC)
Dán link Google Drive, kéo thả ảnh PNG/JPG vào ô, dán ảnh từ clipboard, hoặc menu **⋯**: xem ảnh, mở Drive, mở link gốc,
sao chép, tải lên/thay, thay link, chọn từ Google Drive (Live), xoá link.
Ảnh được tải qua backend bằng quyền OAuth của bạn và lưu cache trên máy; **không đổi quyền chia sẻ file**,
**không tải URL tuỳ ý** (chỉ ID Google Drive). Ảnh không truy cập được hiện 🔒.

## Xuất Excel / Google Sheets
"Export Excel": tất cả / dòng đang lọc / dòng đã chọn. File `.xlsx` có sheet "Poshmark US T12", đúng 34 cột A:AH,
cột Y trống, link giữ hyperlink, Date là ô ngày, Tracking là text, Roi định dạng %, B/H/N/AD/AE là công thức (kèm giá trị tính sẵn).
"Sao chép cho Google Sheets": copy dòng theo đúng 34 cột để dán thẳng vào ô A của sheet. Ứng dụng **không** ghi vào Google Sheets gốc.

## Demo và Live
- **Demo** (mặc định): dữ liệu hư cấu, không cần Google. Drive được mô phỏng tại `data/demo/drive/POD MANAGEMENT/…`.
  Nút: Mô phỏng nhận Label · Mô phỏng Label trùng · Mô phỏng Label cập nhật · Upload PDF thủ công · Khôi phục dữ liệu Demo.
- **Live**: Gmail + Google Drive thật. Dữ liệu ở `data/live/` — tách biệt hoàn toàn với Demo.

### Bật Live
1. Google Cloud Console → tạo project → bật **Gmail API**, **Google Drive API** (và **Google Picker API** nếu muốn chọn ảnh từ Drive).
2. OAuth consent screen (External, thêm email của bạn vào Test users).
3. Credentials → OAuth client ID → loại **Web application**, Authorized redirect URI: `http://127.0.0.1:5178/oauth/callback`.
4. Settings → chuyển sang **Live** → nhập Client ID / Client Secret (API key nếu dùng Picker) → Lưu → **Kết nối Google**.
5. Accounts → nhập email iCloud, alias Gmail (vd. `central+s001@gmail.com`), Team, Seller, Tên acc, thời điểm kích hoạt → bật.
6. Cấu hình iCloud Mail chuyển tiếp email nhãn tới alias tương ứng.

Scope: `gmail.readonly`, `drive.file`. Tự đồng bộ mỗi 5 phút (đổi trong Settings) hoặc bấm "Sync Now".
Chỉ email nhận **sau** thời điểm kích hoạt mới được xử lý — không nhập email cũ.

### Quy trình xử lý một nhãn
email → xác định tài khoản (alias ở To/Delivered-To, sau đó email iCloud nguồn) → tải PDF → trích ID Cus., Tracking, Poshmark Order ID
→ tính Mã đơn → tải PDF lên `POD MANAGEMENT/LABELS/DD-MM-YYYY/{MaDon}_V1.pdf` (mỗi ngày một thư mục, mọi tài khoản để chung)
→ tạo dòng (SL=1, Chưa đi). Lỗi và nhãn không rõ tài khoản → Label Inbox.
  Email lỗi do mạng/Google tạm thời (vd. "fetch failed") được **tự thử lại** ở mỗi lần đồng bộ, tối đa 3 lần trong 3 ngày; vẫn qua đủ bước chống trùng nên không tạo đơn hai lần. Hết 3 lần mà vẫn lỗi → bấm "Duyệt & tạo đơn" trong Label Inbox.

Chống trùng: Gmail Message ID + Attachment, SHA-256 của PDF, Poshmark Order ID (cùng Order ID + PDF mới → phiên bản V2, giữ V1),
Tracking (tín hiệu phụ → báo trùng để kiểm tra). Mã đơn **không** dùng làm khoá chống trùng.
Trùng tên file (cùng khách, cùng ngày) → thêm mã nội bộ: `FD01_userabc123_011226_K3F9Q2XA_V1.pdf`. Không bao giờ ghi đè file nhãn.

## Bảo mật
- Server chỉ lắng nghe `127.0.0.1`, kiểm tra Host (chống DNS rebinding), mọi request ghi cần header riêng + Origin hợp lệ (chống CSRF), CSP chặt.
- Token Google, CSDL, PDF lưu trong `data/` với quyền chỉ chủ sở hữu (0600/0700). Không đưa thư mục `data/` lên Git.
- Không lưu địa chỉ khách vào bảng; PDF gốc lưu cục bộ để xem/xử lý lại.
- Upload kiểm tra chữ ký file (PDF / PNG / JPG), giới hạn 25 MB.

## Cấu trúc thư mục
```
server/   index.js (API) · pipeline.js (xử lý nhãn) · logic.js (công thức) · pdf.js · drive.js · google.js · sync.js · excel.js · demo.js · migrations.js
web/src/  Grid.jsx (lưới bảng tính) · OrdersPage.jsx · InboxPage.jsx · AccountsPage.jsx · SettingsPage.jsx
test/     unit/ (node:test) · e2e/acceptance.mjs (Chrome)
data/     demo/ · live/ (CSDL SQLite, nhãn PDF, Drive mô phỏng, cache ảnh)
```

## Giới hạn hiện tại
- Chưa kiểm thử với tài khoản Google thật (Gmail/Drive/Picker được viết theo REST API chính thức; Demo được kiểm thử đầy đủ).
- Mẫu trích xuất (Buyer, Order ID, Earning) dựa trên định dạng phổ biến; nếu email Poshmark thực tế khác, cần chỉnh regex trong `server/pdf.js`.
- Đọc mã vạch từ ảnh chưa hỗ trợ; OCR chỉ chạy khi máy có `tesseract` và `pdftoppm` (`brew install tesseract poppler`).
- Không gửi đơn sang API nhà in (theo yêu cầu phiên bản này).

- Đồng bộ trang Order → Google Sheets "Poshmark US T12": xem [docs/ORDER_T12.md](docs/ORDER_T12.md)
- **POD Central — quản trị nhiều Team** (Dashboard, Teams, Sellers, Accounts, All Orders, Sync Center): xem [docs/MULTI_TEAM_GUIDE.md](docs/MULTI_TEAM_GUIDE.md), [docs/TEAM_SETUP.md](docs/TEAM_SETUP.md), [docs/ACCOUNT_MAPPING.md](docs/ACCOUNT_MAPPING.md), [docs/GOOGLE_SHEETS_ROUTING.md](docs/GOOGLE_SHEETS_ROUTING.md), [docs/SYNC_CENTER.md](docs/SYNC_CENTER.md), [docs/MIGRATION_AND_BACKUP.md](docs/MIGRATION_AND_BACKUP.md), [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)
- E2E giao diện Multi-Team (chỉ server Demo cô lập): `BASE_URL=http://localhost:5190 node test/e2e/multiteam.mjs`
