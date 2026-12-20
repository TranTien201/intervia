# Task: Backend + AI (`backend/`)

- Cập nhật: 2026-10-12
- Mức chi tiết: đầu việc. Chi tiết hóa từng nhóm (tiêu chí "Xong khi", task con) khi bắt đầu làm nhóm đó.
- Thiết kế: `CLAUDE.md`, `docs/design/agents.md`. Hợp đồng API dùng chung với web: `docs/design/api.md` (task `UI-0.3`).

## BE-0. Khung dự án
- [x] `backend/` với `uv`, Python 3.11, FastAPI, Pydantic v2, cấu hình qua biến môi trường (`pydantic-settings`).
- [x] Kết nối MongoDB có sẵn qua `MONGODB_URI` (container Docker `mongo` có sẵn, standalone, không dùng transaction).
- [x] PyMongo async (`AsyncMongoClient`), không dùng ODM; document map sang/từ Pydantic. Tạo index khi khởi động (thay cho migration). pytest + DB test (database riêng cho test).
- [x] Dependency `current_user()` trả người dùng mặc định.
- [x] Logging thường, không log PII ở mức INFO.
- [x] Bật CORS cho `web/` ở môi trường dev; xuất OpenAPI cho web sinh type.
- **Đã xong (2026-10-12):** khung `backend/app/` (`main.py` với `create_app()` + lifespan, `config.py`, `api/deps.py`, `api/errors.py`, `api/health.py`, `db/mongo.py`). `GET /api/health` ping MongoDB. Lỗi theo định dạng `api.md` (`AppError`, `validation_error` kèm `fields`). ID là UUID chuỗi ở `_id`; mỗi collection đăng ký hàm tạo index vào `INDEX_SETUPS` (chưa có collection nào, làm ở BE-1). Dùng container `mongo` có sẵn (MongoDB 9.0, standalone). Test: `tests/test_errors.py` (không cần DB), `tests/test_db.py` (bỏ qua nếu không có MongoDB). Lệnh: `backend/README.md`.

## BE-1. Mô hình dữ liệu
- [x] Collection `users`: `_id` (UUID chuỗi) là `user_id` mà mọi collection khác trỏ tới; `email` lưu chữ thường, **unique index** `email_unique` (chặn trùng email kể cả khi hai lần đăng ký chạy cùng lúc); `password_hash`, `created_at`, `updated_at`, `schema_version`. Repository `app/db/users.py`: `create_user` (trùng email → `email_taken` 409), `get_user`, `get_user_by_email`. Index đăng ký trong `app/db/__init__.py`. Test: `tests/test_users.py`. (2026-10-12)
- [x] Collection `cvs`, `cv_versions`, `jds`, `jd_versions`, GridFS `cv_files` (BE-2.1, 2026-10-13). Index: `cvs`/`jds` `user_updated` (`user_id`, `updated_at` giảm dần), `analysis_status`; `cv_versions`/`jd_versions` **unique** `cv_version_unique`/`jd_version_unique` (`cv_id`/`jd_id`, `version`), `user_id`. **Quy tắc `latest_version`:** nguồn sự thật là `max(version)` trong `*_versions`; `cvs.latest_version` / `jds.latest_version` (và `jds.requirement_count`) là bản sao, chỉ tăng, cập nhật **sau khi** chèn phiên bản. Bản ghi `deleting = true` bị ẩn khỏi mọi lần đọc.
- [ ] Collection `sessions` (tham chiếu bản CV/JD, trạng thái, bước hiện tại), `blueprints`, `questions`, `answers` (bản STT gốc + bản sửa + segment có timestamp), `session_events`, `llm_calls`; file audio lưu bằng GridFS. Mọi document gắn `user_id` (có index). (`cvs`, `cv_versions`, `jds`, `jd_versions`: xem BE-2.1.)
- [ ] Khóa đầu vào khi phiên đã bắt đầu; xóa CV/JD xóa kèm phiên và file audio.

## BE-2. Thư viện CV & JD (chưa cần AI)
**Chi tiết từng task (việc, file, quy tắc, test, output): `backend-cv-jd.md`.** Thứ tự làm cả nhóm CV/JD ở mục 1 của file đó. BE-3 không chặn nhóm này (A1, A2 dùng LlamaExtract).
- [x] BE-2.1. Schema và collection CV/JD (`cvs`, `cv_versions`, `jds`, `jd_versions`, GridFS `cv_files`)
  - **Đã xong (2026-10-13):** schema `app/schemas/analysis.py` (dùng chung: `AnalysisState`, `VersionInfo`, `AnalysisProgress`, giới hạn chuỗi 1 000 ký tự), `cv.py`, `jd.py` (type API + bản ghi DB `CvRecord`, `CvVersionRecord`, `JdRecord`, `JdVersionRecord`); repository `app/db/cvs.py`, `jds.py` (kèm các bước xóa cho BE-2.5); `utcnow()` trong `app/db/mongo.py` (cắt về ms). `analysis` có thêm `mode` (chế độ trích xuất). File GridFS dùng UUID chuỗi làm `_id`. Test: `tests/test_cvs_repo.py`, `test_jds_repo.py`.
- [x] BE-2.2. API tải lên và quản lý CV
  - **Đã xong (2026-10-13):** `app/api/cvs.py`: `POST /api/cvs` (multipart `file`, `name`, `mode?`; đọc từng khối 1 MB, > 5 MB → 413; loại file theo nội dung, sai → 415), `GET /api/cvs`, `GET/PATCH /api/cvs/{id}`, `GET /api/cvs/{id}/file` (stream GridFS, `filename*=UTF-8''…`, `nosniff`). `app/domain/files.py` (nhận dạng PDF/DOCX, làm sạch tên file), `app/domain/library.py` (kiểm tra tên, `mode`). Thêm `python-multipart`. Lỗi 422 gom mọi trường sai (`name`, `mode`, `file`) vào một lần trả. Fixture `client` dùng chung trong `tests/conftest.py`. Test: `tests/test_cvs_api.py`. Đã thử tải một CV PDF thật qua server chạy thật.
- [x] BE-2.3. API thêm và quản lý JD (dán text)
  - **Đã xong (2026-10-13):** `app/api/jds.py`: `POST /api/jds` (đọc `Content-Type`: JSON `{name, text, mode?}`; multipart tạm trả 415 tới BE-4.6; body tự parse nên Swagger lấy schema từ `openapi_extra`), `GET /api/jds`, `GET /api/jds/{id}` (`JdDetail`), `PATCH /api/jds/{id}`. Text: `\r\n` → `\n`, bỏ khoảng trắng đầu cuối, 1–20 000 ký tự **sau khi** chuẩn hóa. `mode` của JD chỉ nhận `standard` / `precise`. Test: `tests/test_jds_api.py`.
- [x] BE-2.4. Phiên bản hồ sơ và yêu cầu
  - **Đã xong (2026-10-13):** `app/domain/versions.py` (`save_cv_version`, `save_jd_version`, kiểm tra id trùng, quy tắc `quote_status`); route trong `app/api/cvs.py`, `jds.py`: `GET …/versions`, `GET …/versions/{v}` (`v` ≥ 1 hoặc `latest`, sai → 404), `POST …/versions` (201; `base_version` khác bản mới nhất hoặc chưa có bản nào → 409 `version_conflict`; chạy song song thì unique index quyết định), `GET …/sessions` (tạm `[]`). Thêm ngoài đặc tả: `source_quote` của yêu cầu JD cũng chỉ giữ khi có trong bản gốc (giống claim). `api.md`: thêm `version_conflict` vào bảng mã lỗi và quy tắc lưu phiên bản. Test: `tests/test_versions_api.py`.
- [x] BE-2.5. Xóa CV và JD
  - **Đã xong (2026-10-13):** `DELETE /api/cvs/{id}`, `DELETE /api/jds/{id}` → 204 (không có / của người khác / đã xóa → 404). `app/domain/library.py` `delete_cv`, `delete_jd`: đánh dấu `deleting` → (BE-8: phiên) → `*_versions` → file GridFS → document chính cuối cùng; đứt giữa chừng thì gọi xóa lại sẽ hoàn tất. Chỗ chèn bước xóa phiên (BE-8) và `llm_calls` (BE-4.4) đã ghi chú trong code. Test: `tests/test_delete_api.py`.

## BE-3. Lớp provider LLM (AI)
**Chi tiết: `backend-llm.md`** (quyết định D1–D8 ở mục 0.2 cần chốt trước khi làm).
- [x] BE-3.1. Interface, adapter fake, `LlmService` (validate, retry khi sai schema, timeout, hủy)
  - **Đã xong (2026-10-28):** `app/providers/llm/base.py` (interface, `LlmError`), `fake.py` (`FakeLlm`: kịch bản theo schema, stream, chậm/treo/lỗi; không có kịch bản thì trả output hợp lệ tối thiểu), `app/domain/llm.py` (`LlmService`: chọn endpoint theo vai trò hoặc bản chụp, validate Pydantic, retry sai schema tối đa 2 lần, retry lỗi tạm thời ở service thay vì adapter, timeout theo vai trò, stream có mốc chữ đầu + tổng, hủy/đóng stream ghi `cancelled`, `warmup`). Ghi lời gọi qua hàm truyền vào (`LlmCallLog`), BE-3.2 nối DB. `LlmRole` đã thêm A3–A6, `LlmCallRef.kind` thêm `session`. Test: `tests/test_llm_service.py`.
- [x] BE-3.2. Cấu hình `llm.yaml` theo vai trò, bản chụp theo phiên, mở rộng `llm_calls`
  - **Đã xong (2026-11-23):** `app/schemas/llm_config.py` (`LlmConfig`, `EndpointConfig` có đặc tính và giá trị mặc định theo `kind`, `RoleSettings`, `load_llm_config`: không có file thì dùng fake, prod thì không khởi động; chỉ endpoint đang dùng mới cần key), `backend/llm.example.yaml` (`llm.yaml` vào `.gitignore`), `Settings.llm_config_path` + `Settings.env()` (đọc key từ `.env`), `app/providers/llm/__init__.py` (`create_llm_registry`), `app.state.llm` tạo trong `lifespan`, ghi `llm_calls` vào MongoDB. `LlmService.snapshot()` (D5; lưu vào phiên ở BE-6). `llm_calls` thêm `endpoint`, `input` (D6), `transient_retries`, `first_token_ms`, `billing`, `est_cost_usd`, trạng thái `timeout`/`cancelled`, `schema_version` 2; bản ghi A1/A2 cũ vẫn đọc được. Thêm `pyyaml`, `python-dotenv`. Test: `tests/test_llm_config.py`.
- [x] BE-3.3. Ghép prompt, bọc dữ liệu không tin cậy
  - **Đã xong (2026-12-20):** `app/prompts/__init__.py`: `untrusted(tag, text)`, `UNTRUSTED_TAGS` (danh sách thẻ cố định), `UNTRUSTED_NOTICE` (câu nhắc chung cho system prompt); `tests/test_prompts.py`. Hàm vô hiệu hóa mọi thẻ trong danh sách (không chỉ thẻ trùng tên) bằng `＜` toàn chiều rộng. Không dùng muối thẻ, không chuẩn hóa unicode (xem `backend-llm.md` BE-3.3).
- [ ] BE-3.4. Adapter `openai_compat` (thử với OpenAI)
- [ ] BE-3.5. Serving model trên Modal (`serving/modal/`: vLLM, API tương thích OpenAI, có khóa)
- [ ] BE-3.6. Nối backend với Modal: khóa, warmup, đo cold start / độ trễ / tỉ lệ đúng schema
- [ ] BE-3.7. Adapter `gemini` + cập nhật CLAUDE.md, README, `agents.md`

## BE-4. Phân tích CV/JD (A1, A2) bằng LlamaExtract
**Chi tiết: `backend-cv-jd.md`.** Thiết kế: `docs/design/extraction.md`.
- [x] BE-4.1. Danh sách vị trí và `GET /api/roles` (không còn competency catalog, xem `docs/design/extraction.md` mục 5)
  - **Đã xong (2026-10-13):** `app/domain/roles.py` (`ROLES`, 4 vị trí giống mock web), `app/schemas/role.py`, `app/api/roles.py` (`GET /api/roles`, cần `current_user`). Test: `tests/test_roles.py`. Sửa kèm: fixture test (`conftest.py`, `test_errors.py`) cố định `auth_enabled=False`, vì `Settings` đọc `.env` nên trước đây test lỗi khi `.env` bật `AUTH_ENABLED`.
- [x] BE-4.2. Schema trích xuất và system prompt
  - **Đã xong (2026-10-13):** `app/schemas/extraction.py`: `CvExtraction`, `JdExtraction` (mọi trường có `description` tiếng Anh, mọi trường đều bắt buộc kể cả trường nullable, để LlamaExtract luôn trả đủ khóa), `CV_SCHEMA_VERSION = "cv-1"`, `JD_SCHEMA_VERSION = "jd-1"`; `cv_json_schema()` / `jd_json_schema()` trả schema đã gọn cho LlamaExtract (inline `$ref`, chỉ giữ `type`, `description`, `properties`, `required`, `items`, `anyOf`, `enum`). `importance` dùng `Literal[1, 2, 3]` thay cho `int` để Pydantic tự chặn giá trị ngoài 1–3. Prompt: `app/prompts/cv_extract_v1.md`, `jd_extract_v1.md`; `load_prompt(name)` lấy bản `_vN` mới nhất. Test: `tests/test_extraction_schema.py` (thêm dev dependency `jsonschema` để kiểm tra schema hợp lệ). Giới hạn schema LlamaExtract: không ảnh hưởng, riêng `enum` chưa được tài liệu xác nhận, kiểm tra ở BE-4.3 (`extraction.md` mục 7).
- [x] BE-4.3. Chạy thử LlamaExtract trên CV/JD thật (spike)
  - **Đã xong tạm (2026-10-13):** `scripts/try_extract.py`, `scripts/show_extract.py`; báo cáo `docs/spikes/llamaextract.md` (mới chạy 1 CV + 1 JD tiếng Anh). Kết luận: dùng tiếp có điều kiện, người dùng chọn chế độ trích xuất (`extraction.md` mục 8). Sửa kèm: `jd_extract_v2`, schema `jd-2` (không tách danh sách lựa chọn). **Còn nợ:** chạy CV scan, 2 cột, tiếng Việt, DOCX, Junior, JD dán text / tiếng Việt; lưu fixture `tests/fixtures/extraction/` (cần trước BE-4.5).
- [x] BE-4.4. Lớp provider trích xuất
- [x] BE-4.5. Chuyển kết quả CV thành hồ sơ (A1)
  - **Đã xong (2026-10-13):** `app/domain/quotes.py` (`normalize`, `quote_found`, `QuoteChecker`: NFC, gạch đầu dòng, dấu nháy, gạch ngang, `*` Markdown, khoảng trắng, chữ hoa), `app/domain/profiling.py` (`build_profile` → `CandidateProfile` + `ProfileStats`; `parse_cv_extraction` coi danh sách thiếu khóa là `[]`). Khác đặc tả: trích dẫn của LlamaCloud chỉ được dùng khi khớp chữ tài liệu (spike câu 7); dự án làm cho công ty hiện "Tên dự án (Công ty)"; `period` ghép thành `MM/YYYY – nay`. Test: `tests/test_quotes.py`, `tests/test_profiling.py` (dùng `fake_data/cv_basic.json`). **Còn nợ từ BE-4.3:** chưa có fixture CV thật đã che trong `tests/fixtures/extraction/`; đã kiểm tra bằng mắt trên kết quả spike trong `.spike/out/` (không đưa vào git).
- [x] BE-4.6. Phân tích JD (A2) và tải JD bằng file
  - **Đã xong (2026-10-13):** `app/domain/jd_analysis.py` (`parse_jd_extraction`: danh sách thiếu khóa coi là `[]`, `importance` ngoài 1–3 bị ép lại thay vì làm hỏng cả JD; `build_requirements` → `JdRequirements` + `JdMeta` gồm `company`, `position`, `requirement_count` và số liệu an toàn để log). Trùng hoàn toàn = cùng `name` và `text` sau `normalize`; quá 100 yêu cầu thì cắt (giới hạn của `JdRequirements`). `POST /api/jds` multipart: đọc chữ tại chỗ trong request, không lưu file gốc; Content-Type khác JSON/multipart → 415. Tách sẵn dùng chung: `app/api/uploads.py` (`read_upload`: 413/415, CV dùng chung), `app/domain/text.py` (`shorten`). Khác đặc tả: bỏ "lỗi provider → 502" vì bước tải file không gọi provider. Test: `tests/test_jd_analysis.py`, `tests/test_jds_api.py`.
- [x] BE-4.7. Chạy phân tích nền và báo tiến trình
  - **Đã xong (2026-10-13):** `app/domain/analysis.py` (`AnalysisRunner`: `start_cv` / `start_jd`, semaphore `ANALYSIS_MAX_CONCURRENCY` = 3, `join`, `aclose`; `progress()` suy bước từ `analysis.step` + `status`; `recover()` lúc khởi động: `pending`/`running` → `failed` "bị gián đoạn", chạy tiếp các lần xóa dở). Route: `GET /api/{cvs,jds}/{id}/analysis`, `POST …/reanalyze` (202; đang chạy thì không chạy thêm; `mode` sai → 422). `POST /api/cvs`, `/api/jds` tự chạy phân tích. Repository thêm `restart_analysis` (compare-and-swap theo `attempt_id`: hai yêu cầu phân tích lại cùng lúc chỉ một thắng), `fail_unfinished`, `list_deleting`, `cvs.read_file`, `jds.set_meta`. Khác/thêm so với đặc tả: dọn dẹp khi CV/JD bị xóa giữa chừng chạy ở **cuối mọi job** và xóa cả `llm_calls` ghi sau lúc xóa (không chỉ phiên bản); lưu phiên bản trùng số với bản người dùng vừa sửa thì thử lại tối đa 3 lần; phân tích xong cập nhật `updated_at` (đổi thứ tự thư viện); lỗi bất ngờ chỉ log loại lỗi + stack, không log message (có thể chứa nội dung CV); recovery giả định một tiến trình API. Test: `tests/test_analysis.py` (`FakeExtractor` thêm `gate` và đếm `max_running`; `conftest.py` thêm fixture `app`).
- [x] BE-4.8. Nối web với backend thật và cập nhật tài liệu
  - **Phần code + tài liệu xong (2026-10-13):** `web/src/mocks/real-api.ts` (`parseRealApi`, `isRealApiPath` khớp cả `/api/<nhóm>` lẫn `/api/<nhóm>/…`; test `real-api.test.ts`), `dev:hybrid` = `auth,roles,cvs,jds`. Đã chạy thử với adapter giả: các endpoint CV/JD trả đúng type web (thư viện, chi tiết, phiên bản, xung đột 409, file sai 415, file lớn 413, phân tích lại, xóa → `/file` 404), và trang Thư viện / Chi tiết CV trên trình duyệt lấy dữ liệu từ backend. Tài liệu: `agents.md` A1/A2, `api.md` (trạng thái, `method_not_allowed`, adapter giả, chốt mục "Còn mở" 1), `extraction.md` (quy tắc trích dẫn, gói LlamaExtract, `jd-2`), `CLAUDE.md`, `web/README.md`, `backend/README.md`. **Thử tay với `EXTRACTOR_PROVIDER=llamacloud` (2026-10-13):** 11/11 bước đúng, thử qua API (backend riêng ở cổng 8001, `AUTH_ENABLED=true`); giao diện đã thử trước đó với adapter giả, type giống nhau. Dữ liệu: 1 CV PDF + 1 JD PDF thật; DOCX, bản scan (trang 1, chỉ có ảnh), JD dán text tạo từ chính hai file đó. Kết quả: CV PDF 30 giây (51 kỹ năng, 9 kinh nghiệm, 33/33 claim khớp trích dẫn), DOCX 10 giây, scan đọc được (OCR), JD dán text 26 giây. Sửa kèm hai lỗi: tên yêu cầu JD dài hơn 120 ký tự (một JD thật ra 139) làm mọi lần lưu JD đó bị 422 → `jd_analysis.py` cắt tên còn 120; tắt backend lúc job đang chạy thì LlamaCloud từ chối xóa job (409), kết quả trích xuất (PII) nằm lại → `llamacloud.py` xóa job với `force=true` (đã kiểm tra trên LlamaCloud thật). Ghi nhận, chưa sửa: (1) DOCX 8/34 claim `not_found`, 7 trong số đó do chữ gốc có khoảng trắng trước dấu phẩy mà mô hình tự bỏ khi chép; (2) "Phân tích lại" cùng chế độ dùng lại kết quả cũ (`_reuse_key`), không gọi LlamaCloud, nên ra cùng kết quả.

## BE-5. Blueprint (A3)
- [ ] Chốt có cần rubric khung ở MVP-1 không (CLAUDE.md "Chưa chốt").
- [ ] A3 + phần code: chuẩn hóa weight, depth band theo level, số câu, seed question.
- [ ] A3 tự so khớp hồ sơ CV với yêu cầu JD (không có competency catalog, không có bước so khớp riêng; `docs/design/extraction.md` mục 5): đặt tên competency tự do, code gán id trong phạm vi phiên; trả `jd_cv_gaps` (yêu cầu JD mà CV chưa có bằng chứng). Chốt có hiện `jd_cv_gaps` ở trang 4 không (cần thêm trường vào `BlueprintView` trong `api.md`).
- [ ] API trả blueprint đã bỏ seed question và claim cần kiểm chứng.

## BE-6. Phiên phỏng vấn chế độ Text (AI)
- [ ] Chốt follow-up hay chỉ hỏi tuần tự (CLAUDE.md "Chưa chốt").
- [ ] Orchestrator state machine trong `domain/`: bắt đầu, lượt, kết thúc (đủ bằng chứng / chạm giới hạn câu / người dùng dừng), khôi phục từ DB.
- [ ] A4 Intent Classifier (luật trước, model nhỏ sau); nút nhanh đi thẳng, không classify.
- [ ] A5 Turn Planner (dạng đơn giản) + Validator ràng buộc cứng; dự phòng bằng seed question.
- [ ] A6 Speaker stream qua SSE; sự kiện `progress`, `session_ended`.

## BE-7. Voice (AI)
- [ ] Spike STT/TTS tiếng Việt (API vs VieNeu-TTS, PhoWhisper): đo độ trễ, độ chính xác thuật ngữ, tham số đoán hết lượt; quyết định barge-in.
- [ ] Pipecat pipeline + `InterviewProcessor`; tắt prompt mặc định của Pipecat.
- [ ] Lưu audio câu trả lời + segment STT có timestamp; đổi chế độ giữa phiên.
- [ ] Chốt danh sách sự kiện gửi lên web qua data channel (cần cho `UI-9`).

## BE-8. Xem lại và xóa dữ liệu
- [ ] Transcript đầy đủ kèm sự kiện, độ phủ competency (code tính), sửa transcript (giữ bản gốc), phát audio.
- [ ] Xóa phiên / CV / JD kèm file audio.

## BE-9. Đăng nhập (khi bật)
- [x] Endpoint theo `api.md` mục "Đăng nhập": `GET /auth/me`, `POST /auth/signup|login|logout`; cookie phiên `HttpOnly`, `Secure`, `SameSite=Lax`; mật khẩu băm (argon2/bcrypt); giới hạn số lần đăng nhập sai và số lần đăng ký theo IP.
- [x] Bật bằng cấu hình: tắt thì `current_user()` trả người dùng mặc định và `/auth/me` trả `auth_enabled: false`; bật thì mọi endpoint ngoài `/auth/*` trả 401 `unauthenticated` khi chưa đăng nhập.
- **Đã xong (2026-10-12):** `AUTH_ENABLED` (mặc định `false`). `app/domain/auth.py`: băm mật khẩu argon2, email/mật khẩu sai trả cùng một lỗi (email không tồn tại vẫn băm thử để thời gian phản hồi như nhau). Collection `auth_sessions`: `_id` là SHA-256 của token trong cookie (không lưu token gốc), index `user_id`, TTL index `expires_at` (mặc định 30 ngày). Collection `rate_limits` (TTL): sai 5 lần/email hoặc 20 lần/IP trong 15 phút → 429; đăng ký tối đa 10 lần/IP/giờ. `current_user()` đọc cookie, không có phiên → 401 `unauthenticated`; `optional_user()` dùng cho `/auth/me`. Đăng ký/đăng nhập khi chưa bật trả 404. Test: `tests/test_auth.py`. **Chưa làm:** API "Tài khoản" (`/account/*`: đổi mật khẩu, xóa tài khoản, `AccountData`), làm khi có CV/JD/phiên. IP lấy trực tiếp từ kết nối; khi chạy sau reverse proxy cần cấu hình `X-Forwarded-For` tin cậy.
