# Kế hoạch: làm lại giao diện, trang admin, ô soạn thảo kiểu Notion

Trạng thái: **đã làm xong toàn bộ** G1–G8, A1–A9, E1–E9 (2026-12-13). Kết quả, chỗ làm khác kế hoạch và việc còn lại: xem mục 8. Các mục 1–7 giữ nguyên như lúc lập kế hoạch (mục 1 tả hiện trạng *trước* khi làm).

Ba việc người dùng yêu cầu:

1. Thiết kế lại giao diện cho đẹp, chia thành nhiều bước nhỏ.
2. Trang admin quản lý người dùng (hiện chưa có).
3. Ô soạn thảo nhật ký giống Notion: gõ `- ` thành gạch đầu dòng, có tiêu đề, in đậm, checklist, trích dẫn, đánh số…

Ảnh chụp và mockup nằm ngoài repo, trên máy chủ:
`/home/ubuntu/.openclaw/workspace/media/outbound/unplug-d0/` (`hien-trang/` và `mockup/`).

---

## 1. Hiện trạng

### 1.1 Kiến trúc

| Phần | Công nghệ | Ghi chú |
| --- | --- | --- |
| `CranberryAPI` | .NET 6, ASP.NET Identity, EF Core + Pomelo MySQL | DB thật là TiDB Cloud. Migration tự chạy khi API khởi động (`Database.Migrate()`). |
| `CranberryWeb` (`unplug-web`) | React 18, Vite 5, react-router 6, lucide-react | Không dùng thư viện UI. CSS thuần. |
| `transcriber` | Python, Whisper chạy CPU | Chỉ API gọi tới. |
| Triển khai | docker compose, nginx phục vụ web và proxy `/api` | Caddy dùng chung đứng trước. |
| CI | GitHub Actions: `test-api`, `test-web` (test + build), rồi `deploy` | **Mọi lần merge vào `main` là deploy thẳng lên bản đang chạy thật.** |

Hệ quả cho kế hoạch: mỗi PR phải tự nó chạy được trên bản thật. Tính năng làm dở không được lộ ra cho người dùng.

### 1.2 Web

- Các màn: `/signin`, `/register`, `/verify`, `/` (Hôm nay), `/journal` (danh sách), `/journal/new` và `/journal/:id` (cùng một màn viết), `/settings`.
- Không có màn chỉ đọc: bấm vào một bài là mở màn sửa.
- Không có luồng quên mật khẩu.
- CSS: `styles/tokens.css` (72 dòng, biến màu sáng/tối, phông, bo góc) và `styles/global.css` (**1609 dòng, một file cho cả app**). Hai điểm gãy: 960 px và 760 px.
- Phông: Be Vietnam Pro (chữ thường) và Lora (tiêu đề), tải từ Google Fonts.
- Đã có chế độ sáng/tối (theo hệ thống hoặc người dùng chọn), song ngữ vi/en (251 khoá mỗi ngôn ngữ), manifest PWA.
- Kích thước bản build hiện tại: JS 253,7 kB (**80,9 kB gzip**), CSS 23,7 kB (5,6 kB gzip).

### 1.3 Dữ liệu bài viết

Bảng `Journals`, mỗi người mỗi ngày một bài (chỉ mục duy nhất `UserId + Date`).

| Trường | Kiểu | Giới hạn ở API |
| --- | --- | --- |
| `Mood` 1–5, `UrgeLevel` 1–10, `StressLevel` 1–10 (có thể null), `Pickups` | số nguyên | theo `Range` |
| `DayReflection` | `longtext` | 4000 ký tự |
| `Gratitude`, `Win`, `Improvement` | `longtext` | 2000 ký tự mỗi trường |

Bốn trường chữ là **văn bản thuần**, xuống dòng bằng `\n`. Không có cột nào ghi định dạng. Các nơi đang đọc bốn trường này:

- Màn viết: bốn `<textarea>` tự giãn (`AutoTextarea`), mỗi ô một nút ghi âm.
- Ghi âm (`VoiceRecorder`): lời chép được nối thêm từng dòng vào cuối ô; trong lúc đang chép thì ô bị khoá.
- Danh sách và trang Hôm nay: lấy dòng đầu tiên làm trích đoạn (`firstLine`); thẻ "Biết ơn / Làm tốt" hiện nguyên văn.
- Tìm kiếm: so chuỗi con ngay trên trình duyệt.

### 1.4 Đăng nhập và phân quyền

- ASP.NET Identity với `IdentityRole`. Các bảng `AspNetRoles`, `AspNetUserRoles` **đã có sẵn trong DB nhưng đang trống**, chưa chỗ nào dùng.
- JWT sống 30 ngày, mang `userId`, `userName`, `stamp`. Không có claim vai trò.
- Mỗi request đều đối chiếu `stamp` với DB, nên đổi security stamp là thu hồi mọi phiên ngay. Cơ chế này dùng lại được cho việc khoá tài khoản.
- Quyền sở hữu: mọi endpoint so `userId` trong token với `id` trên đường dẫn, sai thì trả 404.
- Khoá tạm của Identity (`LockoutEnd`) đang dùng cho việc nhập sai mật khẩu 5 lần.
- `ApplicationUser` **không có** ngày tạo và lần hoạt động gần nhất.
- Xoá tài khoản (người dùng tự xoá) đã có sẵn đoạn xoá kèm bài viết và giờ ngủ trong một transaction.

### 1.5 Test

- API: 57 test xUnit, chạy trên SQLite tạm, có hòm thư giả và transcriber giả.
- Web: 83 test Vitest + Testing Library (jsdom). Test màn viết đang dựa vào `<textarea>`.
- Chưa có test giao diện bằng ảnh, chưa có test đầu-cuối trên trình duyệt thật.
- Máy chủ không cài dotnet; build và test API phải qua image `mcr.microsoft.com/dotnet/sdk:6.0`. Các migration gần đây được viết tay.

### 1.6 Nhận xét từ ảnh chụp hiện trạng

Chụp ở 375 px và 1280 px, sáng và tối, trên một bản chạy tạm (DB và API riêng, dữ liệu mẫu).

- Nền tảng đã khá: màu kem + xanh rêu, có chế độ tối, bố cục hai cột trên máy tính và thanh tab trên điện thoại.
- Màn viết trên điện thoại **rất dài** (khoảng 3800 px): một thẻ check-in cao, rồi bốn ô chữ có viền nằm trong một thẻ có viền. Hộp lồng hộp làm màn nặng nề.
- Ô chọn tâm trạng: nhãn "Bình thường" bị xuống hai dòng ở 375 px.
- Biểu tượng tâm trạng là emoji của hệ điều hành, mỗi máy hiện một kiểu.
- Danh sách chỉ hiện một dòng trích đoạn cho mỗi bài.
- Trang Hôm nay có năm thẻ số liệu cùng cỡ, chưa có điểm nhấn rõ.

---

## 2. Mạch giao diện

### 2.1 Ba hướng thiết kế

Mỗi hướng có mockup HTML tĩnh của màn viết và màn danh sách (`mockup/mockup.html?d=a|b|c&v=editor|list`), đã chụp ở 375 px và 1280 px.

| | A — Giấy ấm | B — Sương sớm | C — Đêm tĩnh |
| --- | --- | --- | --- |
| Cảm giác | Trang giấy kem, ấm, gần với bản hiện tại | Trắng, mát, tối giản, giống Notion nhất | Tối, trầm, để viết buổi tối không chói |
| Nền / chữ | `#f7f3ec` / `#2b2521` | `#ffffff` / `#24292e` | `#12151c` / `#e6e1d6` |
| Màu nhấn | Xanh rêu `#2f6f62` | Xanh đá `#3f6c8f` | Hổ phách `#e0b062` |
| Phông | Lora cho tiêu đề và phần viết, Be Vietnam Pro cho giao diện | Một phông sans (Inter / Be Vietnam Pro) | Lora cho phần viết, Be Vietnam Pro cho giao diện |
| Hình khối | Trang viết là một "tờ giấy" bo 14 px, bóng nhẹ | Không thẻ, không bóng, chỉ đường kẻ mảnh, bo 8 px | Thẻ bo 18 px, viền mờ |
| Rủi ro | Thấp nhất, người dùng cũ không bỡ ngỡ | Mất nét riêng, dễ lạnh | Cần làm thêm bản sáng tương ứng |

Điểm chung của cả ba (đây là phần thay đổi chính so với hiện tại):

- Check-in (tâm trạng, mức thèm, stress) gọn thành một dải mỏng trên đầu, không còn là một thẻ cao.
- Bốn câu hỏi nằm trên **một trang viết liền mạch**, câu hỏi là tiêu đề mục, không còn bốn hộp có viền.
- Thanh định dạng: trên máy tính nằm đầu trang viết; trên điện thoại dính ngay trên bàn phím.
- Trạng thái "Đã lưu nháp" thay cho việc phải cuộn xuống cuối tìm nút lưu.
- Danh sách: trích đoạn hai dòng, nhãn nhỏ cho tâm trạng, thèm, stress, giờ ngủ.
- Biểu tượng tâm trạng vẽ bằng SVG riêng, không dùng emoji.

**Đã chốt:** A là giao diện mặc định (sáng). Chế độ tối dùng bảng màu của C, người dùng tự bật nếu muốn. B không làm.

Phông chữ (Lora, Be Vietnam Pro) **tự chứa trong app**, bỏ Google Fonts.

### 2.2 Các bước (mỗi bước một PR)

| Bước | Nội dung | Cách kiểm |
| --- | --- | --- |
| G1 | Tách `global.css` thành các file theo màn và component. Không đổi hình. Đưa script chụp ảnh (Playwright, chạy tay, không chạy trong CI) vào repo. | Chụp mọi màn trước và sau, so ảnh phải trùng. Test và build qua. |
| G2 | Đổi `tokens.css`: A cho sáng (mặc định), C cho tối; thang cỡ chữ, khoảng cách, bo góc, bóng. Tự chứa phông Lora và Be Vietnam Pro, bỏ Google Fonts. | Ảnh chụp mọi màn 375/1280, sáng/tối. Kiểm độ tương phản chữ đạt AA. Không còn request nào tới Google Fonts. |
| G3 | Khung app và component nền: sidebar, topbar, thanh tab, nút, ô nhập, thẻ, hộp thoại, toast. | Ảnh chụp. Đi bằng bàn phím thấy rõ vòng focus. |
| G4 | Màn viết: dải check-in gọn, trang viết liền mạch. Vẫn dùng `<textarea>`, chưa đổi editor. | Ảnh chụp. Test màn viết qua. Thử lưu, sửa, xoá, ghi âm trên bản tạm. |
| G5 | Danh sách và thẻ bài viết: trích đoạn hai dòng, nhãn, trạng thái rỗng, tìm kiếm. | Ảnh chụp với 0, 1 và nhiều bài. |
| G6 | Trang Hôm nay: khối số ngày, thẻ số liệu, biểu đồ theo màu mới. | Ảnh chụp với tài khoản mới và tài khoản có dữ liệu. |
| G7 | Đăng nhập, đăng ký, xác minh email, cài đặt. | Ảnh chụp. Test các màn này qua. |
| G8 | Biểu tượng tâm trạng SVG. Rà soát cuối: tương phản, `prefers-reduced-motion`, vùng chạm tối thiểu 44 px. | Ảnh chụp cuối cùng toàn bộ màn. |

---

## 3. Mạch admin

### 3.1 Nguyên tắc riêng tư

**Admin không đọc được nội dung nhật ký của người khác.** Cụ thể:

- API admin chỉ trả về một DTO riêng, liệt kê từng trường được phép. Không trả `DayReflection`, `Gratitude`, `Win`, `Improvement`, cũng không trả tâm trạng, mức thèm, stress, giờ ngủ của từng ngày.
- Với bài viết, admin chỉ thấy **số bài** và **ngày của bài gần nhất**.
- Không có chức năng "đăng nhập thay người dùng".
- Các endpoint nhật ký hiện có giữ nguyên luật sở hữu: admin gọi vào bài của người khác vẫn nhận 404.
- Có test khẳng định: phản hồi của API admin không chứa chuỗi nội dung của một bài viết mẫu.

Giới hạn cần nói rõ: nhật ký không được mã hoá ở phía người dùng. Người có quyền truy cập thẳng vào cơ sở dữ liệu về mặt kỹ thuật vẫn đọc được. Mã hoá đầu-cuối nằm ngoài phạm vi kế hoạch này.

### 3.2 Phân quyền

- Dùng vai trò của Identity: một role tên `Admin` (bảng đã có sẵn).
- **Admin đầu tiên là một tài khoản tạo sẵn.** Email và mật khẩu ban đầu lấy từ biến môi trường `Admin__Email` và `Admin__InitialPassword`, đặt trong `.env` trên máy chủ. Mật khẩu không nằm trong repo và không viết cứng trong code. Email mặc định đề xuất: `admin@unplug.datnguyen.site`.
- Khi API khởi động: tạo role nếu chưa có. **Chỉ khi chưa có admin nào** và cả hai biến đều có giá trị thì mới tạo tài khoản này, đánh dấu email đã xác minh và gán role. Đã có admin thì không làm gì, kể cả khi biến môi trường đổi.
- Tài khoản tạo sẵn mang cờ **bắt buộc đổi mật khẩu** (`MustChangePassword`). Chừng nào cờ còn bật, mọi API đều trả 403 với mã `PasswordChangeRequired`, trừ: xem profile, đổi mật khẩu, đăng xuất. Đổi xong thì tắt cờ và thu hồi mọi phiên cũ.
- Mật khẩu ban đầu có thể không đạt luật mật khẩu của Identity (mặc định đòi chữ thường và ký tự đặc biệt). Bước tạo sẵn ghi thẳng mật khẩu đã băm, bỏ qua luật này; **mật khẩu mới thì phải đạt luật**.
- App hiện chưa có chức năng đổi mật khẩu. Phải làm thêm: endpoint đổi mật khẩu, màn đổi mật khẩu bắt buộc, và mục đổi mật khẩu trong Cài đặt.
- Bản đầu không có nút "cấp quyền admin" trên giao diện.
- Endpoint admin kiểm vai trò **từ DB ở mỗi request**, không tin claim trong token (token sống 30 ngày). Gỡ quyền là có hiệu lực ngay.
- `GET /api/users/profile` trả thêm `isAdmin` để web biết có hiện mục Admin hay không. Việc chặn thật sự luôn ở phía API.

### 3.3 Phạm vi đề xuất

| Chức năng | Chi tiết |
| --- | --- |
| Danh sách người dùng | Tên, email, đã xác minh chưa, ngày tạo, lần hoạt động gần nhất, số bài, ngày bài gần nhất, trạng thái khoá, có phải admin. Có phân trang và tìm theo tên hoặc email. |
| Khoá / mở khoá | Cột riêng `DisabledAt`, không dùng chung `LockoutEnd` (cột đó dành cho nhập sai mật khẩu và tự hết hạn). Khoá thì đổi security stamp để đá mọi phiên. Đăng nhập trả mã `AccountDisabled` với thông báo riêng. |
| Đăng xuất mọi thiết bị | Đổi security stamp của người đó. |
| Xoá tài khoản | **Phải khoá trước rồi mới xoá được.** Chỉ tài khoản đã bị khoá liên tục ít nhất 30 ngày mới xoá hẳn được (cấu hình bằng `Admin__DeleteAfterLockedDays`, mặc định 30). Mở khoá thì đếm lại từ đầu. Dùng lại đoạn xoá kèm bài viết và giờ ngủ. Trên web phải gõ lại email để xác nhận; danh sách hiện rõ còn bao nhiêu ngày nữa mới xoá được. |
| Đặt lại mật khẩu | Admin **không tự đặt** mật khẩu cho người khác. Admin bấm "gửi email đặt lại mật khẩu". Việc này dùng luồng quên mật khẩu tự phục vụ (đã chốt là có làm). |
| Gửi lại mã xác minh | Cho tài khoản đăng ký xong chưa xác minh. |

Chốt chặn:

- Admin không khoá và không xoá được chính mình.
- Không xoá hoặc khoá admin cuối cùng.
- Mỗi thao tác admin ghi một dòng vào bảng nhật ký thao tác: ai, làm gì, với ai, lúc nào.

Cột mới trên `AspNetUsers`: `CreatedAt` (null với tài khoản cũ), `LastActiveAt` (ghi tối đa một lần mỗi giờ để không ghi DB ở mọi request), `DisabledAt`, `MustChangePassword`.

### 3.4 Các bước

| Bước | Nội dung | Cách kiểm |
| --- | --- | --- |
| A1 | API: thêm `CreatedAt`, `LastActiveAt`, `DisabledAt`, `MustChangePassword` + migration. Ghi `LastActiveAt`. | Test: đăng ký có `CreatedAt`; gọi API làm `LastActiveAt` nhích lên, không nhích quá một lần mỗi giờ. |
| A2 | API: role `Admin`, tạo sẵn admin từ `Admin__Email` + `Admin__InitialPassword`, `isAdmin` và `mustChangePassword` trong profile, policy kiểm vai trò từ DB, endpoint đổi mật khẩu, chặn mọi API khác khi cờ còn bật. | Test: chưa có admin thì tạo, có rồi thì không tạo thêm; thiếu biến thì không tạo; admin mới bị 403 `PasswordChangeRequired` ở mọi nơi cho tới khi đổi; đổi xong token cũ hết hiệu lực; người thường gọi `/api/admin/*` bị từ chối. |
| A3 | Web: màn đổi mật khẩu bắt buộc (hiện ngay sau đăng nhập khi cờ bật, không đi đâu khác được) và mục đổi mật khẩu trong Cài đặt. | Test component. Trên bản tạm: đăng nhập bằng tài khoản tạo sẵn, bị ép đổi, đổi xong vào được app. |
| A4 | API: `GET /api/admin/users` có phân trang và tìm kiếm. | Test: số bài đúng; **không lộ nội dung bài viết**; người thường bị từ chối. |
| A5 | Web: trang `/admin` với danh sách và ô tìm. Chỉ hiện mục Admin khi `isAdmin`. Tải lười. | Test component. Ảnh chụp 375/1280. |
| A6 | API + web: khoá, mở khoá, đăng xuất mọi thiết bị. | Test: tài khoản bị khoá không đăng nhập được, token cũ bị từ chối; không tự khoá mình được. |
| A7 | API + web: xoá tài khoản sau khi đã khoá đủ số ngày, bảng nhật ký thao tác admin. | Test: chưa khoá hoặc khoá chưa đủ ngày thì bị từ chối; mở khoá rồi khoá lại thì đếm lại; bài viết và giờ ngủ bị xoá theo; không xoá được admin cuối cùng; có dòng nhật ký. |
| A8 | Quên mật khẩu tự phục vụ: gửi mã qua email, đặt mật khẩu mới, thu hồi mọi phiên. | Test API theo mẫu của xác minh email (hết hạn, sai quá số lần, chờ giữa hai lần gửi). Test web. |
| A9 | Nút admin "gửi email đặt lại mật khẩu" và "gửi lại mã xác minh". | Test: thư được gửi vào hòm thư giả; admin không nhìn thấy mã. |

---

## 4. Mạch editor

### 4.1 So sánh các giải pháp có sẵn

Số đo thật: dựng một trang React 18 tối thiểu cho từng thư viện bằng Vite 5, cấu hình đủ tiêu đề, đậm/nghiêng, danh sách, checklist, trích dẫn và phím tắt kiểu Markdown. Cột "thêm vào bundle" là phần gzip tăng so với trang React trống (45,5 kB). Giấy phép lấy từ npm.

| | TipTap 3.35 | Lexical 0.54 | Milkdown 7.25 | BlockNote 0.57 |
| --- | --- | --- | --- | --- |
| Giấy phép | MIT | MIT | MIT | MPL-2.0 cho lõi; các gói `xl-*` là GPL-3.0 hoặc trả phí |
| Thêm vào bundle (gzip) | +132 kB; +153 kB khi kèm `@tiptap/markdown` | +116 kB | +153 kB | **+1349 kB** JS (tính mọi chunk, kể cả chunk tải lười) + 38 kB CSS |
| Nền | ProseMirror | Lõi riêng của Meta | ProseMirror + remark | TipTap/ProseMirror + Mantine |
| Gõ `- `, `1. `, `# `, `> `, `[ ] ` | Có sẵn | Có sẵn | Có sẵn | Có sẵn |
| Giao diện đi kèm | Không, tự dựng | Không, tự dựng | Không (bản `crepe` có) | Đầy đủ kiểu Notion: menu `/`, kéo thả khối |
| Định dạng lưu | JSON, HTML, Markdown | JSON, Markdown | Markdown | JSON theo khối; xuất Markdown có mất mát |
| Tự chỉnh giao diện theo app | Dễ, CSS của mình | Dễ | Trung bình | Khó hơn, kéo theo Mantine |

Để so: toàn bộ app hiện nay là 80,9 kB gzip.

Nhận xét:

- **BlockNote** giống Notion nhất ngay từ đầu, nhưng nặng gấp nhiều lần cả app, mang theo một bộ UI riêng khó hoà vào thiết kế mới, và mô hình "khối" của nó thừa so với một trang nhật ký.
- **Lexical** nhẹ nhất, nhưng phần React và Markdown phải tự ráp nhiều hơn.
- **Milkdown** lấy Markdown làm gốc, hợp về dữ liệu, nhưng cộng đồng và tài liệu nhỏ hơn TipTap.
- **TipTap** là điểm cân bằng: MIT, nền ProseMirror đã dùng rộng rãi, đủ extension cho mọi thứ được yêu cầu, giao diện tự dựng nên khớp với thiết kế mới.

### 4.2 Lựa chọn: TipTap, lưu Markdown (đã chốt)

Đã thử nhanh trên Chrome headless ở 375 px:

- Gõ `# `, `**đậm**`, `- `, `1. `, `[ ] `, `> ` đều ra đúng khối.
- Xuất Markdown rồi nạp lại cho ra đúng chuỗi cũ.
- Nạp nội dung có `<img onerror>`, `<script>` và liên kết `javascript:`: không đoạn mã nào chạy, liên kết bị xoá địa chỉ.

**Chưa thử trên điện thoại thật.** Đây là rủi ro lớn nhất của mạch này, xem bước E1.

Vì sao lưu Markdown, không lưu JSON hay HTML:

- Vẫn là văn bản trong đúng bốn cột `longtext` hiện có. Không đổi kiểu cột.
- Người đọc được bằng mắt, xuất ra ngoài dễ, không khoá vào một thư viện.
- Ghi âm vẫn nối thêm theo dòng được.
- Không lưu HTML nên bề mặt XSS nhỏ.
- Mọi thứ được yêu cầu (tiêu đề, đậm, nghiêng, gạch ngang, gạch đầu dòng, đánh số, checklist, trích dẫn) đều có trong Markdown.

Đánh đổi: không có màu chữ hay gạch chân; Markdown có thể bị chuẩn hoá nhẹ khi lưu lại.

Cấu trúc (đã chốt): **giữ bốn trường** như hiện nay. Trên giao diện chúng hiện thành một trang liền với bốn tiêu đề cố định, mỗi mục là một editor nhỏ dùng chung một thanh công cụ. Lý do: trang Hôm nay và các số liệu đang đọc riêng "Biết ơn" và "Làm tốt"; gộp thành một trang tự do thì phải làm lại cả những chỗ đó.

### 4.3 Chuyển dữ liệu cũ, không mất gì

Phát hiện khi thử: **không được nạp bài cũ như Markdown.** Với một bài văn bản thuần:

- Hai dòng liền nhau bị nhập thành một đoạn.
- Một dòng thường nằm ngay sau dòng `- …` bị kéo vào trong mục danh sách.
- Khi lưu lại, các ký tự `*`, `_`, `#` trong bài bị thêm dấu `\`.

Cách làm:

1. Thêm cột `TextFormat` cho `Journals`: bài hiện có là `plain`, bài lưu từ editor mới là `md`.
2. **Không chạy lệnh sửa hàng loạt nào trên DB.** Bài cũ nằm nguyên cho tới khi chính người dùng mở ra và bấm lưu.
3. Mở bài `plain`: web dựng tài liệu trực tiếp, mỗi dòng thành một đoạn văn, chữ giữ nguyên từng ký tự, không qua bộ đọc Markdown.
4. Lưu: ghi Markdown và đặt `TextFormat = md`.
5. Trích đoạn và tìm kiếm dùng một hàm `mdToPlain` để bỏ ký hiệu Markdown trước khi hiện hoặc so chuỗi.
6. Nâng giới hạn độ dài ở API, vì Markdown thêm ký tự so với chữ thuần.
7. Sao lưu DB trước khi merge bước thêm cột.

Test đi kèm: một bộ bài mẫu gồm nhiều dòng, dòng bắt đầu bằng `-`, có `*`, `_`, `#`, có dấu tiếng Việt chồng. Mở rồi lưu mà không sửa gì thì chữ người dùng nhìn thấy phải y nguyên.

### 4.4 Bảo mật khi hiển thị

- Không dùng `dangerouslySetInnerHTML` ở bất kỳ đâu.
- Nội dung chỉ hiện qua TipTap (bỏ mọi thẻ không thuộc lược đồ) hoặc qua `mdToPlain` thành chữ thuần.
- Liên kết: chỉ cho `http`, `https`, `mailto`; hoặc tắt hẳn extension liên kết ở bản đầu.
- API tiếp tục coi nội dung là văn bản, không dựng HTML ở máy chủ.
- Thêm header Content-Security-Policy ở nginx làm lớp chặn thứ hai.

### 4.5 Các bước

| Bước | Nội dung | Cách kiểm |
| --- | --- | --- |
| E1 | Thử nghiệm trên máy thật: một trang ẩn `/lab/editor` (không có liên kết tới, tải lười) với TipTap + Markdown. | Gõ trên iPhone Safari và Android Chrome với bàn phím Telex/VNI và Gboard: dấu tiếng Việt, `- `, `1. `, `[ ] `, xoá lùi, dán, hoàn tác, bàn phím che nội dung. Không đạt thì chuyển sang Lexical trước khi làm tiếp. |
| E2 | API: cột `TextFormat` (mặc định `plain`), DTO nhận và trả, nâng giới hạn độ dài. Web chưa đổi. | Test: bài cũ trả `plain`; lưu với `md` đọc lại đúng; giá trị lạ bị từ chối. |
| E3 | Web: hàm `plainToDoc` và `mdToPlain`. Thẻ bài viết, trang Hôm nay và tìm kiếm dùng `mdToPlain`. Chưa đổi giao diện. | Test với bộ bài mẫu ở mục 4.3. |
| E4 | Web: component `RichEditor` (đoạn, tiêu đề, đậm, nghiêng, gạch ngang, gạch đầu dòng, đánh số, checklist, trích dẫn, hoàn tác, chữ gợi ý). Mới chỉ dùng ở trang lab. | Test: lệnh định dạng cho ra Markdown mong đợi; nạp rồi xuất giữ nguyên; nội dung độc không chạy. Đo bundle: trang chính không nặng thêm. |
| E5 | Web: màn viết dùng `RichEditor` cho bốn trường, lưu `md`. Bài `plain` mở bằng `plainToDoc`. | Test màn viết viết lại theo editor mới. Trên bản tạm: mở bài cũ, lưu, mở lại, so chữ. |
| E6 | Thanh công cụ: trên máy tính nằm đầu trang viết; trên điện thoại dính trên bàn phím. | Thử trên máy thật: thanh không bị bàn phím che, không nhảy khi cuộn. Ảnh chụp. |
| E7 | Ghi âm nối vào editor: chèn đoạn mới ở cuối, khoá ô khi đang chép, huỷ thì trả lại nội dung cũ. | Test theo các ca ghi âm hiện có. Thử một lần ghi âm thật. |
| E8 | Menu `/` và thanh nổi khi bôi đen chữ. | Thử bằng bàn phím và cảm ứng. |
| E9 | Dọn dẹp: bỏ `AutoTextarea` nếu không còn dùng, bỏ trang lab, thêm CSP ở nginx. | Test và build qua. Mở app không có lỗi CSP trong console. |

---

## 5. Thứ tự đề xuất

Ba mạch gần như độc lập. Chỗ chạm nhau duy nhất là màn viết: G4 (bố cục) nên xong trước E5 (thay editor).

1. **G1, G2** — nền giao diện, thấy thay đổi ngay.
2. **E1** — thử editor trên máy thật sớm, vì đây là rủi ro lớn nhất và có thể đổi lựa chọn thư viện.
3. **A1, A2, A3, A4, A5** — tài khoản admin tạo sẵn, đổi mật khẩu, xem được danh sách người dùng.
4. **G3, G4, G5** — khung app, màn viết, danh sách.
5. **E2, E3, E4, E5** — editor mới vào màn viết.
6. **E6, E7** — thanh công cụ và ghi âm.
7. **A6, A7** — khoá, rồi xoá sau khi khoá đủ ngày.
8. **G6, G7, G8** — các màn còn lại và rà soát cuối.
9. **A8, A9, E8, E9** — quên mật khẩu, menu `/`, dọn dẹp.

Tổng cộng 26 PR nhỏ. Có thể dừng sau bất kỳ bước nào mà app vẫn chạy đúng.

---

## 6. Rủi ro

| Rủi ro | Cách giảm |
| --- | --- |
| Merge là deploy thẳng lên bản thật. | PR nhỏ, tự chạy được. Tính năng dở để ở đường dẫn ẩn. Thử trên bản tạm trước khi mở PR. |
| Migration chạy trên TiDB Cloud lúc API khởi động. | Chỉ thêm cột cho phép null hoặc có mặc định. Sao lưu DB trước A1 và E2. Chạy thử migration trên DB tạm. |
| Bàn phím tiếng Việt trên điện thoại xung đột với phím tắt Markdown. | E1 thử trên máy thật trước khi đầu tư. Phương án dự phòng: Lexical. |
| Mất chữ hoặc đổi nghĩa khi chuyển bài cũ. | Cột `TextFormat`, không sửa hàng loạt, test "mở rồi lưu không đổi chữ". |
| Bundle tăng từ 81 kB lên khoảng 235 kB gzip. | Tải lười editor, chỉ nạp khi vào màn viết. |
| `@tiptap/markdown` còn mới, có thể chuẩn hoá Markdown khác đi giữa các bản. | Ghim phiên bản. Test nạp-rồi-xuất với bộ bài mẫu. |
| jsdom mô phỏng `contenteditable` kém, test editor dễ giả. | Test qua lệnh của editor, không giả lập gõ phím. Phần gõ thật kiểm bằng trình duyệt headless và máy thật. |
| Admin là quyền mạnh: xoá nhầm, lộ dữ liệu. | Kiểm vai trò từ DB mỗi request, DTO liệt kê từng trường, phải khoá đủ 30 ngày mới xoá được, gõ lại email khi xoá, chặn tự xoá và xoá admin cuối, nhật ký thao tác. |
| Tài khoản admin tạo sẵn có mật khẩu ban đầu yếu và ai biết cũng đăng nhập được trước khi chủ đổi. | Mật khẩu chỉ nằm trong `.env` trên máy chủ. Cờ bắt buộc đổi chặn mọi API khác. Đăng nhập và đổi mật khẩu **ngay sau khi deploy A2 và A3**. Chỉ tạo khi chưa có admin, nên không ai tạo lại được bằng cách đổi biến môi trường. Xoá `Admin__InitialPassword` khỏi `.env` sau khi đổi xong. |
| Làm lại giao diện gây lỗi hiển thị mà test không bắt được. | Chụp ảnh mọi màn trước và sau ở mỗi bước, cả sáng và tối. |
| Phông tự chứa làm bản build nặng thêm. | Chỉ lấy các độ đậm đang dùng, định dạng woff2, chia theo bảng chữ (latin, vietnamese) để trình duyệt chỉ tải phần cần. |

---

## 7. Quyết định (2026-12-13)

| # | Câu hỏi | Quyết định |
| --- | --- | --- |
| 1 | Hướng thiết kế | **A (Giấy ấm) là mặc định, sáng.** Chế độ tối dùng bảng màu **C (Đêm tĩnh)**, người dùng tự bật. |
| 2 | Cấu trúc bài viết | **Giữ bốn mục** như hiện tại. |
| 3 | Định dạng lưu | **Markdown.** Chấp nhận không có màu chữ và gạch chân. |
| 4 | Admin đầu tiên | **Tạo sẵn một tài khoản admin** từ biến môi trường (`Admin__Email`, `Admin__InitialPassword`), chỉ khi chưa có admin nào. **Bắt buộc đổi mật khẩu ở lần đăng nhập đầu.** |
| 5 | Quên mật khẩu tự phục vụ | **Có làm.** |
| 6 | Admin xoá tài khoản | **Phải khoá trước.** Khoá đủ 30 ngày (cấu hình được) mới xoá hẳn được. |
| 7 | Thứ tự | Theo mục 5, xen kẽ ba mạch. |
| 8 | Phông chữ | **Tự chứa trong app**, bỏ Google Fonts. |

---

## 8. Kết quả và việc còn lại (2026-12-13)

### 8.1 Đã xong

| Mạch | Bước | Ghi chú |
| --- | --- | --- |
| Giao diện | G1 ✅ G2 ✅ G3 ✅ G4 ✅ G5 ✅ G6 ✅ G7 ✅ G8 ✅ | Hướng A cho sáng, C cho tối; phông tự chứa; mặt tâm trạng vẽ SVG. |
| Admin | A1 ✅ A2 ✅ A3 ✅ A4 ✅ A5 ✅ A6 ✅ A7 ✅ A8 ✅ A9 ✅ | Kể cả quên mật khẩu tự phục vụ và hai nút gửi thư của admin. |
| Editor | E1 ✅ E2 ✅ E3 ✅ E4 ✅ E5 ✅ E6 ✅ E7 ✅ E8 ✅ E9 ✅ | TipTap + Markdown, đúng lựa chọn ban đầu. |
| Ngoài kế hoạch | Tự động lưu ✅ | Màn viết tự lưu khi gõ, có nháp trên máy và hộp chọn khi bản trên máy chủ khác bản đang gõ. |

### 8.2 Chỗ làm khác kế hoạch

- **Thanh nổi khi bôi đen (E8) chỉ bật trên máy tính** (thiết bị có chuột: `(hover: hover) and (pointer: fine)`). Trên điện thoại, bôi đen chữ làm hệ điều hành hiện menu riêng (sao chép / dán / tra cứu) đúng chỗ thanh nổi sẽ nằm: phía trên vùng chọn, hoặc phía dưới khi hết chỗ. Trang web không nhìn thấy, không dời được menu đó và không biết nó nằm bên nào, nên hai thanh sẽ đè nhau. Trên điện thoại ba nút đậm / nghiêng / gạch ngang vốn đã có trên thanh công cụ dính trên bàn phím. Lý do cũng ghi ở `src/editor/SelectionBar.tsx`.
- **Menu `/` có năm khối**: tiêu đề, gạch đầu dòng, đánh số, việc cần làm, trích dẫn. Chỉ mở khi `/` vừa được gõ ở đầu dòng hoặc sau khoảng trắng (`1/2`, `km/h`, `và/hoặc`, `http://` không mở), không mở khi chỉ đặt con trỏ cạnh một dấu `/` có sẵn. Lọc không phân biệt dấu, nên mọi trạng thái gõ dở của Telex / VNI vẫn tìm ra. Khi bộ gõ đang ghép chữ, phím Enter thuộc về bộ gõ, không chọn mục trong menu.
- **`AutoTextarea` đã bị bỏ từ E5**, E9 không còn gì để xoá. Trang `/lab/editor` đã bỏ.
- **CSP đặt ở `CranberryWeb/nginx.conf`.** Để không cần `'unsafe-inline'` cho script và thẻ `<style>`:
  - đoạn script chọn giao diện sáng/tối trong `index.html` chuyển thành file `public/theme-init.js`;
  - TipTap không còn tự chèn thẻ `<style>` (`injectCSS: false`); các luật đó nằm trong `src/editor/RichEditor.css`, **nâng cấp TipTap thì phải so lại**.
  - Có một ngoại lệ: `style-src-attr 'unsafe-inline'` (chỉ thuộc tính `style=""`, không phải thẻ `<style>`). Thiếu nó thì dán chữ có định dạng từ nơi khác vào editor sẽ mất đậm / nghiêng, vì editor đọc định dạng từ thuộc tính `style` của nội dung dán (đã thử cả hai cách trên Chrome).
  - Kiểm bằng `npm run screenshots -- --csp <url>` trên image nginx thật; cách chạy ghi ở đầu mục "Content-Security-Policy" trong `scripts/screenshots.mjs`. Lệnh này chạy tay, không chạy trong CI.
- **Thư xác minh email viết bằng tiếng Việt**, cùng mẫu với thư đặt lại mật khẩu.

### 8.3 Chưa kiểm được trên máy chủ, cần thử trên máy thật

- Menu `/` trên iPhone Safari và Android Chrome với bàn phím Telex / VNI và Gboard: mở, lọc khi gõ có dấu, chạm để chọn, vị trí menu khi bàn phím đang mở (menu lật lên trên dòng đang gõ nếu phía dưới hết chỗ). Chrome headless chỉ giả lập được việc ghép chữ, không giả lập được bàn phím ảo.
- Chọn một mục trong menu **khi bộ gõ còn đang gạch chân chữ**: thao tác này xoá đoạn `/…` đang ghép dở. Nếu trên máy nào đó chữ bị lặp hoặc sót, cách sửa là kết thúc việc ghép chữ trước khi xoá.
- CSP trên Safari (iOS và macOS) và Firefox: mới kiểm bằng Chrome. Safari cũ hơn 15.4 không hiểu `style-src-attr`; ở đó chỉ mất định dạng khi dán, các phần khác vẫn chạy.

### 8.4 Việc còn lại, ngoài phạm vi kế hoạch này

| Việc | Vì sao chưa làm |
| --- | --- |
| Chống ghi đè khi hai máy cùng mở một bài và cùng gõ lúc đang online | Tự động lưu hiện chỉ so với bản trên máy chủ khi khôi phục một bản nháp cũ; hai máy cùng gõ trực tiếp thì bản lưu sau thắng. Chặn hẳn cần một cột phiên bản (hoặc `UpdatedAt`) trên `Journals` và API từ chối bản ghi dựa trên bản cũ: thay đổi dữ liệu và API, không thuộc phần giao diện. |
| Dò email qua màn đăng ký | Đăng ký bằng một email đã có tài khoản trả lời khác với email chưa có, nên người ngoài dò được email nào đã đăng ký. Màn quên mật khẩu đã không lộ điều này. Sửa thì phải đổi luồng đăng ký (luôn trả "đã gửi thư"). |
| Thanh nổi khi bôi đen trên điện thoại | Xem 8.2. Chỉ nên làm nếu tìm được chỗ đặt không đụng menu của hệ điều hành. |
| CSP: địa chỉ nhận báo cáo vi phạm (`report-to`) | Chưa có nơi nhận. Hiện vi phạm chỉ hiện trong console của trình duyệt. |
| Các header bảo mật khác (`X-Content-Type-Options`, `Referrer-Policy`, HSTS) | Không thuộc E9; HSTS nên đặt ở Caddy dùng chung. |
| Thư gửi theo ngôn ngữ người dùng chọn | Thư hiện chỉ có tiếng Việt; máy chủ chưa lưu ngôn ngữ của từng tài khoản. |
| Liên kết trong bài viết | Tắt có chủ ý (mục 4.4). |
| Mã hoá nhật ký đầu-cuối | Ngoài phạm vi từ đầu (mục 3.1). |
| Kiểm giao diện và CSP tự động trong CI | Các script Playwright chạy tay; CI chỉ chạy test API, test web và build. |
