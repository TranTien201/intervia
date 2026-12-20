# Bản đồ chức năng (tools/progress)

Công cụ xem tiến độ cho nhóm phát triển, **chỉ đọc**. Không phải một phần của sản phẩm (`web/`).

```
docs/tasks/backend.md ─┐
docs/tasks/ui.md      ─┼─► scripts/build-data.mjs ─► public/progress.json ─► giao diện (React Flow)
docs/features.yaml    ─┘
```

- **Tiến độ** lấy từ các ô `[x]` trong `docs/tasks/backend.md` và `docs/tasks/ui.md`. Chỉ hai file này được đọc;
  `backend-llm.md` và `backend-cv-jd.md` là bản đặc tả, không tick ở đó.
- **Chức năng ↔ task** khai báo trong `docs/features.yaml` (cách viết và quy tắc tô sáng ở đầu file đó).

## Lệnh (chạy từ gốc repo)

| Lệnh | Việc |
|---|---|
| `make progress-dev` | Dựng dữ liệu rồi mở giao diện ở http://localhost:5174 |
| `make progress` | Dựng lại `public/progress.json` (bấm "Làm mới" trên giao diện để đọc lại) |
| `make progress-check` | Báo task mồ côi, mã task sai, `needs` sai; thoát mã 1 nếu có |

Trong `tools/progress/`: `npm test` (bộ phân tích), `npm run typecheck`.

## Giao diện

- **Hành trình:** một trang web bình thường, cuộn dọc, không zoom. Ba tầng (người dùng, hệ thống, vận hành), mỗi tầng chia
  thành các **bước** (tên bước khai báo ở `stages:` trong `docs/features.yaml`), tự xuống hàng theo độ rộng màn hình.
  Màu theo bảng "Sương lam" của `web/` (import thẳng `web/src/styles/tokens.css` nên không lệch).
  Đặc màu = xong, tô một phần = đang làm, xám nhạt = chưa làm, nét đứt = chưa có task,
  viền vàng = sẵn sàng làm (mọi thứ nó cần đã xong).
- **Theo mốc:** cùng dữ liệu, xếp theo MVP-1 / MVP-2 / Sau.
- Bấm một ô: panel bên phải (không che nội dung) cho task và các mục của nó, những gì nó **cần**, ai **dùng** nó, và việc tiếp theo.
  Nút "Chỉ hiện các chức năng liên quan" lọc trang về đúng chức năng đó, những gì nó cần và những gì dùng nó.
- Nhãn **API giả**: chức năng người dùng có giao diện xong nhưng backend chưa xong.
