# Vận hành, lưu trữ, nhật ký bảo mật và cổng phân phối (P3-01)

Tài liệu này mô tả thiết kế và cơ chế thực thi vận hành cho giai đoạn P3 của dự án: thu thập số liệu chất lượng/lưu trữ/chi phí, lọc bí mật trên nhật ký có cấu trúc, phân tầng lưu trữ và khóa phê duyệt phân phối theo từng kênh đầu ra.

## 1. Kiến trúc triển khai: Docker Compose cục bộ trước, hoãn Kubernetes

Hệ thống giữ nguyên kiến trúc **CLI Node.js ghim phiên bản + Docker Compose cục bộ** (`studio-p0a` cho OpenMotion Studio, bốn image CLI cốt lõi `studio-espeak:local`, `studio-piper:local`, `studio-rhubarb:local`, `studio-blender:local` cùng ba image dịch vụ runtime cục bộ tùy chọn `studio-flowkit:local`, `studio-mcp-for-blender:local`, `studio-blender-mcp-addon:local`) thay vì dựng Kubernetes sớm:

- **Lý do kỹ thuật và chi phí**: Toàn bộ hàng đợi batch ([src/batch.mjs](../src/batch.mjs)), trình xuất HyperFrames ([src/project.mjs](../src/project.mjs)) và OpenMotion worker hiện chạy ổn định trên một máy chủ đơn với trạng thái bất biến (`batch-state.json`, `render-report.json`). Kubernetes tạo thêm chi phí vận hành control-plane, ingress, PVC và secret controller trong khi chưa có tải phân tán nhiều node GPU.
- **Ngưỡng chuyển đổi rõ ràng**: Chỉ đánh giá chuyển sang điều phối cụm (Kubernetes hoặc hàng đợi worker tách node) khi đồng thời phát sinh nhu cầu chạy song song nhiều node GPU chuyên biệt và lưu lượng batch vượt ngưỡng xử lý của một máy đơn.
- **Phân tách tiến trình, an toàn thực thi và lưu ý giấy phép qua container không đặc quyền**:
  - `studio-espeak:local` ([narration-espeak.Dockerfile](../scripts/narration-espeak.Dockerfile), `GPL-3.0`) và `studio-blender:local` ([blender-render.Dockerfile](../scripts/blender-render.Dockerfile), `GPL-2.0+/3.0`, gồm cả [blender-render-blend.py](../scripts/blender-render-blend.py) chạy `-Y --network=none` tắt autoexec script): chạy trong tiến trình container độc lập không đặc quyền (`uid 10001`) với kịch bản chỉ đọc (`chmod 0444`).
  - `studio-piper:local` ([narration-piper.Dockerfile](../scripts/narration-piper.Dockerfile), mã `MIT`, tập dữ liệu VAIS-1000 `CC BY 4.0` kèm `MODEL_CARD.txt`, phonemizer `espeak-ng` qua CLI) và `studio-rhubarb:local` ([lipsync-rhubarb.Dockerfile](../scripts/lipsync-rhubarb.Dockerfile), `MIT`): chạy bằng tài khoản không đặc quyền, chỉ đọc/ghi thư mục `/work` được gắn tường minh.
  - `studio-flowkit:local` ([flowkit-service.Dockerfile](../scripts/flowkit-service.Dockerfile), `MIT`, `FLOWKIT_DEBUG_ENDPOINTS=0`, loopback `127.0.0.1:8100`) cùng cặp `studio-mcp-for-blender:local` ([mcp-for-blender-server.Dockerfile](../scripts/mcp-for-blender-server.Dockerfile), `GPL-3.0-or-later`, `BLENDER_MCP_SAFE_MODE=1`, `BLENDER_MCP_DISABLE_TELEMETRY=1`) và `studio-blender-mcp-addon:local` ([blender-mcp-addon.Dockerfile](../scripts/blender-mcp-addon.Dockerfile), `--network=none`): mount chỉ đọc (`:ro`) từ checkout gốc, không sao chép hay đóng gói mã upstream vào `video-studio/`. Lưu ý: việc tách tiến trình/container giữ cho mã Node.js của `video-studio/` không liên kết trực tiếp với mã GPL khi chạy cục bộ, **nhưng tự nó không đương nhiên miễn trừ mọi nghĩa vụ GPL nếu đóng gói hoặc phân phối lại sản phẩm/image kết hợp**.

## 2. Phân tầng lưu trữ và tính bất biến của bản xuất

Mọi lệnh tạo sản phẩm trong dự án đều tuân thủ nguyên tắc **thư mục đích tạo mới nguyên tử** (`mkdir` không ghi đè, thất bại tự dọn sạch):

| Tầng lưu trữ | Đường dẫn đại diện | Chính sách vòng đời |
| :--- | :--- | :--- |
| **Tài sản gốc & cấu hình chuẩn** | `fixtures/`, `templates/`, `schemas/` | Quản lý phiên bản trong Git, khóa mã băm SHA-256 trong `manifest.json`, cấm sửa trực tiếp khi sinh biến thể. |
| **Gói dự án và thành phẩm bất biến** | `outputs/**/{project.zip,*.mp4,manifest.json,render-report.json}` | Lưu giữ đối chiếu kiểm thử và bàn giao; gắn chặt cặp `zipSha256` và `mp4Sha256`. |
| **Báo cáo kiểm định (QC & Studio)** | `outputs/**/{*qc-report.json,report.json,*.png}` | Lưu kèm bằng chứng định lượng (LUFS, dBTP, SSIM, sai khác mặt nạ, nhất quán nhân vật). |
| **Tệp trung gian tạm thời** | `.render-*`, `.segments`, `.frames`, `.bench` | Tự động xóa ngay sau khi đóng gói hoặc khi gặp lỗi (`finally` / `catch`). |

## 3. Thu thập số liệu và nhật ký lọc bí mật (`src/ops.mjs`)

Mô-đun [src/ops.mjs](../src/ops.mjs) và lệnh `node src/cli.mjs ops-report --outputs outputs --out outputs/ops` thực hiện hai nhiệm vụ cốt lõi:

1. **Tổng hợp số liệu vận hành thực tế** ([outputs/ops/metrics.json](../outputs/ops/metrics.json)):
   - Đếm số bản xuất MP4/ZIP hoàn chỉnh (`18` bản xuất thành phẩm, tổng cộng `77` tệp `.mp4` / `87,48 MB`, `28` gói `.zip` / `31,74 MB`, `241` ảnh `.png` / `286,87 MB`, `23` tệp `.wav` / `11,42 MB`).
   - Tổng hợp kết quả batch (`4` bản xuất mới, `1` mục chống trùng tiết kiệm render, `0` lỗi, chi phí ngoài máy `incurredExternalUsd = 0`).
   - Tổng hợp tỷ lệ đạt trên **6 nhóm kiểm định chất lượng**: QC khung hình biến thể chữ (`pixelVariantPass: 1`), QC mặt nạ đổi màu (`colorMaskPass: 1`), QC nhất quán nhân vật 2D (`characterConsistencyPass: 1`), QC đồng bộ khẩu hình 2D (`lipSyncPass: 1`), QC âm lượng/phụ đề lời đọc (`narrationPass: 10`) và QC vòng tròn OpenMotion Studio (`studioRoundtripPass: 7`, bao gồm cả `MCP for Blender` `P3-03` và luồng shop may mặc `SHOP-01`).
2. **Nhật ký JSONL tự động lọc bí mật** ([outputs/ops/ops-audit.log](../outputs/ops/ops-audit.log)):
   - Hàm `redactSecrets()` và `redactString()` tự động che mọi trường nhạy cảm (`apiKey`, `secret`, `token`, `password`, `authorization`, `cookie`, `clientSecret`), header `Bearer`/`Basic`, tiền tố khóa phổ biến (`sk-...`, `AIza...`, `ghp_...`, `AKIA...`, `ya29...`), thông tin đăng nhập trong URL (`https://user:pass@host`) và tham số truy vấn nhạy cảm (`?access_token=...`) thành `[REDACTED]` hoặc `[REDACTED_KEY]`.
   - Mỗi lần chạy `ops-report`, hệ thống tự kiểm chứng (`self-test`) trên các mẫu chuỗi giả lập và khẳng định `0` rò rỉ trong tệp log trước khi hoàn tất.

## 4. Cổng kiểm định và khóa phê duyệt phân phối theo kênh

Dự án **không nối tài khoản mạng xã hội, không lưu khóa API phân phối và không tự động đẩy video ra nền tảng bên thứ ba**. Hàm `evaluateChannelPublish()` trong [src/ops.mjs](../src/ops.mjs) kiểm tra đồng thời thông số kỹ thuật và 4 lớp phê duyệt cho từng kênh ([outputs/ops/publish-preflight.json](../outputs/ops/publish-preflight.json)):

| Mã kênh | Tỷ lệ khung cho phép | Cạnh ngắn tối thiểu | Trần thời lượng | Yêu cầu phê duyệt để mở xuất thủ công |
| :--- | :--- | :--- | :--- | :--- |
| `meta-reels` | `9:16` | `1080px` (`1080×1920`, `2160×3840`) | `90s` | `mode="production"`, `manifest.approval="approved"`, `100%` tài sản `"approved"`, kèm `channelApproval` tường minh cho `meta-reels`. |
| `youtube-shorts` | `9:16` | `1080px` | `60s` | Như trên, khóa riêng cho kênh `youtube-shorts`. |
| `youtube-longform` | `16:9` | `720px` (`1280×720` trở lên) | `7200s` | Như trên, khóa riêng cho kênh `youtube-longform`. |
| `tiktok-shop` | `9:16`, `4:5` | `1080px` (`1080×1920`, `1080×1350`, `2160×3840`) | `60s` | Như trên, khóa riêng cho kênh `tiktok-shop`. |

Mọi dự án thử nghiệm (`mode: "synthetic"`, `approval: "test-only"`) hoặc bất kỳ bản dựng nào thiếu chữ ký phê duyệt kênh (`channelApproval.approved === true` và `approvedBy`) đều trả về `decision: "blocked"` và `externalPushExecuted: false`. Ngay cả khi một hồ sơ sản xuất đạt đủ mọi điều kiện, hệ thống chỉ trả trạng thái `ready-manual-export-only` để con người rà soát lần cuối trước khi đăng tải thủ công.

Xem thêm kiến trúc tổng thể tại [ARCHITECTURE.md](./ARCHITECTURE.md), tham chiếu CLI tại [CLI_AND_MANIFEST.md](./CLI_AND_MANIFEST.md), sổ tay sản xuất tại [WORKFLOW_COOKBOOK.md](./WORKFLOW_COOKBOOK.md), quy trình kiểm thử tại [TESTING.md](./TESTING.md) và trạng thái các hạng mục tại [TASKS.md](./TASKS.md).
