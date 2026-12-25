# Order 2027 — Hướng dẫn sử dụng

Module **Order 2027** (tab `Order 2027`, địa chỉ `http://localhost:5178/orders-2027`) hiển thị đơn theo đúng mẫu
worksheet **SAN PM** (33 cột A:AG) và **đồng bộ một chiều** đơn mới từ ứng dụng lên Google Sheets:

> Ứng dụng (Order 2027) → Google Sheets `SAN PM`. Người bán sửa trên Google Sheets **không** được đọc ngược về ứng dụng.

Trang **Orders** cũ giữ nguyên (cột A:AH, xuất Excel "Poshmark US T12"). Hai trang dùng **chung** một đơn gốc:
không tạo đơn trùng, không đọc Gmail hai lần, không tải nhãn lên Drive hai lần.

---

## 1. Bật lần đầu (làm một lần)

1. **Cấp quyền Google Sheets**: `Settings` → nút **"Kết nối lại Google (cấp quyền Google Sheets cho Order 2027)"**.
   Client ID/Secret được giữ nguyên; Google sẽ hỏi thêm quyền *"Xem, chỉnh sửa… bảng tính Google Sheets"*.
   Tài khoản Google đã kết nối phải có quyền **chỉnh sửa** bảng tính SAN PM.
2. `Order 2027` → **Cấu hình Order 2027** → **Kiểm tra kết nối** (chỉ đọc).
3. **Đọc mẫu SAN PM** (chỉ đọc): đọc tiêu đề, độ rộng cột, màu/kiểu chữ tiêu đề, định dạng số/ngày, dropdown,
   công thức, định dạng có điều kiện, vùng bảo vệ, ô gộp, cột ẩn, cột/dòng cố định, và sheet **RULE ĐIỀN FORM**.
   Kết quả lưu ở `config/order_2027_template.json` (bản cũ giữ trong `config/order_2027_template.history/`).
   Thao tác này **không** đổi đơn và **không** ghi gì lên Google Sheets.
4. Ở tab **Bảng đơn**, chọn một đơn (bấm ô cột "Đồng bộ" đầu dòng) → **Đồng bộ Google Sheets** → cửa sổ **Xem trước**:
   kiểm tra bảng tính, worksheet, **số dòng sẽ ghi**, từng cột: *Hiện có / Đề xuất / Nguồn / Loại*.
5. Bấm **Xác nhận nơi ghi** → **Đồng bộ N đơn**. Kiểm tra dòng mới trên Google Sheets.
6. Khi đã yên tâm: **Cấu hình Order 2027** → bật **Tự động đồng bộ**. Thời điểm bật = *thời điểm kích hoạt*:
   chỉ đơn **tạo sau** thời điểm này mới tự đồng bộ (đơn cũ không tự lên Sheets; muốn đưa lên thì chọn và đồng bộ tay).

Trước khi xác nhận nơi ghi, ứng dụng **không ghi bất cứ thứ gì** lên Google Sheets.

## 2. Luồng tự động

Email nhãn mới → nhận diện tài khoản → trích xuất (tracking từ mã vạch, ID Cus., Earning, **Order Date**, sản phẩm/size
trong email) → tải nhãn đã cắt lên Drive → tạo đơn → hiện ở Orders **và** Order 2027 → hàng đợi đồng bộ (bền vững, chạy
mỗi 3 giây) → đọc lại SAN PM, chọn dòng an toàn → ghi các ô đã biết → đọc lại để xác minh → "Đã đồng bộ".
Thường mất vài giây sau khi đơn được tạo.

**Bấm "Đồng bộ" (thủ công)** cũng chỉ đưa đơn vào **hàng chờ**; bộ chạy nền ghi lần lượt theo ngày bán, kể cả khi
"Tự động đồng bộ" đang tắt. Google giới hạn ~60 lần đọc/phút cho mỗi tài khoản (mỗi đơn cần khoảng 3–4 lần đọc),
nên ứng dụng tự giãn nhịp (khoảng 12 đơn/phút). Gặp lỗi 429 hoặc mất mạng → đơn ở trạng thái **Chờ đồng bộ** và tự thử
lại; thanh thông báo màu vàng hiện số đơn còn chờ, lý do và giờ thử lại; khi xong có thông báo tổng kết.

## 3. Ánh xạ cột (A:AG)

| Cột | Tiêu đề | Ứng dụng làm gì |
|---|---|---|
| A | Month | Tính từ B (nếu bảng không có công thức riêng ở A). Không có ngày → trống |
| B | Date (*) | **Ngày bán thật** (Order Date trong email Poshmark), ghi dạng ngày gốc của Sheets. Không có → trống (có tuỳ chọn dùng ngày nhận email) |
| C | Team (*) | `Team` + tên team của tài khoản (không thêm "Team" hai lần). Không có trong dropdown → trống + cảnh báo |
| D | Seller (*) | Seller của tài khoản |
| E | Tên acc (*) | Tên acc của tài khoản nguồn |
| F | ID POSHMARK/DEPOP (*) | **Tracking** đã chuẩn hoá (theo RULE ĐIỀN FORM), ghi dạng chữ (không mất số 0, không 9.4E+21). Có tuỳ chọn dùng mã đơn Poshmark |
| G | ID Cus.(*) | Username người mua Poshmark |
| H | ID Order | **Không ghi** (tự động của bảng/Apps Script) |
| I–L | Loại áo, Size, Số mặt, Color | Người bán nhập; chỉ ghi khi đã có và khớp dropdown. Size được điền sẵn nếu size trong email khớp đúng dropdown |
| M | Số lượng (*) | Số món trong email cho dòng đó; không biết → trống (có tuỳ chọn số lượng mặc định, mặc định tắt) |
| N | Earning (*) | "Your Earnings" trong email, ghi số (không có $), **chỉ dòng đầu** của đơn |
| O, P, R, S | Base Cost, handle fee, Total cost, ROI | **Không bao giờ ghi** — ARRAYFORMULA/MAP của bảng tự tính |
| Q | Phí phát sinh | Dành cho bộ phận fulfill; chỉ ghi nếu đã nhập trong ứng dụng |
| T, U, V | Trạng Thái, Công Nghệ IN, Nhà in | Chỉ ghi khi đã chọn đúng dropdown. **Không tự đặt "Đã đi"** |
| W | Key | **Không ghi** (tự động theo ID POSHMARK) |
| X | Mã code | **Không ghi** — ARRAYFORMULA |
| Y | Label (*) | `=HYPERLINK("<link Google Drive>","PDF")` — chỉ hiện chữ **PDF** đỏ #C81E1E, đậm, căn giữa (giữ màu nền); bấm để mở nhãn. Không có nhãn → trống. Cột rộng 70px trên Sheets. URL gốc và quyền Drive giữ nguyên; chống trùng đọc URL thật bên trong công thức |
| Z–AE | Design/Mockup/Image MT/MS | Ghi nếu đã có link; MS để trống với đơn 1 mặt. Cột nào có công thức trên bảng thì giữ nguyên |
| AF | Variant | Ghi nếu đã có |
| AG | Tracking | Tracking đã chuẩn hoá, dạng chữ (giống F) |

Ô không có dữ liệu đáng tin cậy được **để trống** (không ghi "N/A", "Unknown", 0, hay chọn bừa dropdown).
Thiếu thông tin **không chặn** đồng bộ: đơn có thể vừa "Đã đồng bộ" vừa "Thiếu thông tin" — người bán điền tiếp trên Sheets.

## 4. An toàn khi ghi

- Chỉ ghi `userEnteredValue` vào **từng ô** được phép (`UpdateCellsRequest` + field mask) trong **một** `batchUpdate`
  (nguyên tử). Không bao giờ ghi cả dòng A:AG, không chép công thức, không đổi định dạng/validation/ghi chú.
- **Dòng đích**: dòng ngay sau dòng đơn cuối, xác định bằng các cột nhập liệu (B, C, D, E, F, G, I…AG) — bỏ qua cột công thức
  (MAP/ARRAYFORMULA có thể trả 0 cho hàng nghìn dòng trống). Không chèn vào khoảng trống giữa bảng, không sắp xếp lại bảng.
- Trước khi ghi đọc lại bảng: ô đích có dữ liệu/ghi chú/công thức, vùng bảo vệ, ô gộp → **Cần kiểm tra**, không ghi đè.
- Ghi tuần tự cho một nơi ghi; đơn nhiều sản phẩm được giữ **các dòng liền kề**.
- Tiêu đề SAN PM đổi / worksheet bị đổi tên → **tạm dừng** đồng bộ, không ghi sai cột. Đọc lại mẫu rồi bỏ tạm dừng.
- Sau khi ghi, đọc lại để xác minh. Mất phản hồi (timeout, mất mạng, máy ngủ) → trạng thái "chờ xác minh":
  lần sau **đọc bảng trước** — thấy đã ghi → đánh dấu xong; ô vẫn trống → ghi lại; không chắc → **Cần kiểm tra**.
  Không bao giờ tạo thêm dòng chỉ vì chưa xác minh được.
- Lỗi tạm thời (mạng, 429, 5xx) tự thử lại với thời gian chờ tăng dần; hàng đợi lưu trong CSDL nên tắt/mở lại server không mất đơn.
- Chế độ **Demo** luôn dùng **bảng giả lập** (`data/demo/fake_san_pm.json`) — không thể ghi vào bảng thật.

## 5. Chống trùng

Bản ghi đồng bộ riêng cho từng *dòng sản phẩm* × *spreadsheet* × *GID* × module `ORDER_2027`, cùng các tín hiệu:
Gmail Message ID, attachment, SHA-256 PDF/nhãn, Drive File ID, mã đơn Poshmark, tracking (chỉ là tín hiệu, không phải khoá duy nhất).
Tracking đã có trên SAN PM (đơn nhập tay/lịch sử) → **Trùng đơn**, không ghi. Nhiều dòng sản phẩm cùng tracking của **một** đơn là hợp lệ.

## 6. Nhiều sản phẩm trong một đơn

- Nút **+ Dòng sản phẩm** (chọn một đơn) để thêm dòng; mỗi dòng có Loại áo/Size/Số mặt/Color/Số lượng… riêng.
- RULE 1: dòng cùng loại/size/màu/số mặt (cùng design) → ứng dụng cảnh báo "nên gộp" và cộng số lượng.
- Mọi dòng của đơn có cùng F (ID POSHMARK) và AG; Earning chỉ ở dòng đầu; nhãn chỉ tải lên Drive một lần.

## 7. Nhãn cập nhật

Khi một đơn đã đồng bộ nhận nhãn mới (tracking khác), dòng hiện **"Label cập nhật"**. Chọn đơn →
**Cập nhật Label & Tracking**: xem tracking/nhãn cũ – mới, dòng trên SAN PM, cảnh báo nếu đơn đã có Trạng Thái
→ xác nhận → chỉ cập nhật **F, Y, AG**; không đổi sản phẩm, design, earning, trạng thái hay thông tin người bán.
Phiên bản nhãn cũ vẫn giữ trong lịch sử.

## 8. Trạng thái đồng bộ (tách biệt với cột T "Trạng Thái")

Chưa đồng bộ · Chờ đồng bộ · Đã đồng bộ · Thiếu thông tin · Lỗi đồng bộ · Trùng đơn · Cần kiểm tra · Label cập nhật.
Dòng đã đồng bộ bị khoá sửa trong ứng dụng (Google Sheets là nơi người bán chỉnh sửa tiếp).
**Mở dòng trên Google Sheets** tìm lại dòng theo tracking (dòng có thể đã bị chèn/sắp xếp) trước khi mở.

## 9. Cột tự động A / H / W và Apps Script

Ứng dụng kiểm tra công thức của các cột này khi đọc mẫu. Nếu không thấy công thức, có thể bảng dùng **Apps Script (onEdit)**.
Lưu ý: **ghi qua Google Sheets API không kích hoạt onEdit**. Vì vậy:
- **A (Month)**: ứng dụng tự điền tháng từ ngày bán (chỉ khi bảng không có công thức ở A).
- **H (ID Order)** và **W (Key)**: ứng dụng **không ghi** và không tự đặt ra công thức mới. Nếu bảng dựa vào Apps Script
  onEdit, hai cột này sẽ trống với dòng do ứng dụng ghi — cần chuyển script sang trigger khác (ví dụ chạy định kỳ) hoặc
  cung cấp quy tắc chính xác để bật cách tính tương thích. Ứng dụng không xem/sửa/triển khai Apps Script.

## 10. Giới hạn đã biết

- Một số thuộc tính hiển thị không lấy được qua API hoặc chỉ tái tạo gần đúng: màu "chip" của dropdown, định dạng có
  điều kiện dạng công thức tuỳ biến/thang màu, viền chi tiết. Bảng web dùng font/màu/độ rộng/căn lề/ngắt dòng của mẫu.
- Kiểm tra kết nối là **chỉ đọc**: quyền **ghi** chỉ được xác nhận ở lần ghi đầu tiên (lỗi 403 sẽ hiện rõ).
- Đơn đến muộn có ngày bán sớm hơn dòng cuối vẫn được ghi **ở cuối** bảng (kèm cảnh báo), không chèn vào giữa.
- Dòng sản phẩm thêm sau khi đơn đã đồng bộ sẽ ghi ở cuối bảng (không liền kề) — có cảnh báo trong Xem trước.
- Đơn tạo trước khi có module chỉ có ngày bán nếu email gốc còn trong Gmail đang kết nối.

## 11. Tệp liên quan

`server/o27/` (template.js — đọc mẫu, sheets.js — Google Sheets/bảng giả lập, model.js — dữ liệu & ánh xạ,
engine.js — đồng bộ, routes.js — API), `web/src/Order2027Page.jsx`, `config/order_2027_template.json`,
migration v3 trong `server/migrations.js`, test: `test/unit/o27.test.js`, `test/e2e/order2027.mjs`
(`npm run test:e2e:o27` với server **Demo**).

## 12. Mockup MT tự động (ảnh sản phẩm trong email Poshmark)

- **Đơn mới** tạo từ email: ứng dụng đọc HTML email gốc (Gmail API, chỉ đọc), lấy **đúng ảnh đứng cạnh Tên sản phẩm / Size / Giá**
  của từng sản phẩm (không lấy ảnh đầu tiên; logo, avatar, icon, pixel theo dõi bị loại; alt của ảnh phải khớp tên sản phẩm).
  Hỗ trợ ảnh từ CDN Poshmark (src/srcset), ảnh nhúng CID/đính kèm MIME, email chuyển tiếp và multipart lồng nhau.
- Chỉ tải từ CDN Poshmark (`https://di2ponv0v5otw.cloudfront.net/posts/...`); không truy cập localhost/IP nội bộ/URL lạ;
  kiểm tra định dạng thật (JPG/PNG/WEBP), dung lượng ≤ 15 MB, thời gian tải ≤ 20 giây. Chọn bản **độ phân giải cao nhất**
  CDN cung cấp (thử `l_`, bản gốc, bản trong email); không crop/resize/nén.
- Upload Drive: `POD MANAGEMENT/MOCKUPS/<DD-MM-YYYY>/` (cùng cấu trúc và cùng ngày với `LABELS`), tên `{Tracking}_MT.jpg`
  hoặc `{Tracking}_MT_01.jpg`, `_MT_02`… cho đơn nhiều sản phẩm. Không đổi quyền chia sẻ.
- Cột **AB**: `=HYPERLINK("<link Drive>","Mockup")`, chữ xanh #1A73E8, đậm, căn giữa, giữ màu nền. Đơn chưa đồng bộ → ghi
  cùng lúc đồng bộ; dòng đã đồng bộ → chỉ ghi ô AB **nếu còn trống** (ô người bán đã nhập được giữ nguyên).
- Không chắc chắn ảnh/khối đơn → để trống, ghi cảnh báo. Lỗi mạng/Drive tạm thời → tự thử lại; URL hết hạn → "Failed" kèm lý do.
  Không bao giờ chặn xử lý nhãn hay tạo dòng mới.
- Trang Order 2027: cột Mockup MT hiện thumbnail 50×50 (bấm xem lớn, mở/sao chép link Drive).
- **Bổ sung Mockup MT** (thanh công cụ): chọn đơn cũ → tìm email gốc theo Message ID → lấy ảnh → Drive → chỉ điền ô AB còn trống.
  Đơn cũ không tự bổ sung khi chưa bấm.
