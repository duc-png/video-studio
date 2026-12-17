# Tham chiếu CLI, Script phụ trợ và Đặc tả Manifest v1

Tài liệu này cung cấp bảng tra cứu kỹ thuật đầy đủ cho điểm vào [src/cli.mjs](../src/cli.mjs), các kịch bản đóng gói/container trong `scripts/` và hợp đồng dữ liệu JSON [schemas/project-v1.schema.json](../schemas/project-v1.schema.json) (`schemaVersion: 1`).

> [!IMPORTANT]
> Mọi lệnh ghi kết quả (`build`, `render`, `plan`, `recolor`, `qc*`, `stage-*`, `ops-report`) đều áp dụng quy tắc **thư mục/tệp đích tạo mới nguyên tử** (`mkdir` không ghi đè hoặc cờ `wx`). Hãy luôn truyền đường dẫn đích mới cho mỗi lần xuất để bảo toàn tính bất biến của bản dựng trước đó.

## 1. Bảng tra cứu 17 lệnh của `src/cli.mjs`

Thực thi với runtime Node.js ghim sẵn của dự án (`.runtime/tools/node/node-v26.11.1-win-x64/node.exe`):

| Lệnh | Tham số bắt buộc / tùy chọn | Chức năng chính | Đầu ra / Cổng kiểm tra |
| :--- | :--- | :--- | :--- |
| `validate` | `--manifest FILE` | Kiểm tra cú pháp Zod schema v1, sự tồn tại tệp trong phạm vi thư mục manifest (`realpath`), mã băm SHA-256, glyph tiếng Việt trong font TTF, thời lượng video/WAV và trạng thái duyệt (`approval`). | In xác nhận hợp lệ hoặc trả mã thoát `1` kèm thông báo tiếng Việt. |
| `build` | `--manifest FILE --out DIR [--copy FILE]` | Biên dịch manifest sang composition HTML5/HyperFrames + GSAP cục bộ, sao chép tài sản/giấy phép, đóng gói `project.zip` chuẩn `/` và ghi `manifest.json` khả chuyển. | `DIR/project/`, `DIR/project.zip`, `DIR/manifest.json`. |
| `render` | `--out DIR` | Đối chiếu nguyên vẹn `DIR/project/` với `project.zip`, chạy `lint-project.mjs` của OpenMotion, xuất MP4 bằng Chromium headless + FFmpeg trong thư mục tạm, hậu kiểm `ffprobe`/giải mã đầy đủ và ghi báo cáo. | `DIR/polo.mp4` (mẫu `polo`) hoặc `DIR/scene.mp4` (các mẫu khác) + `DIR/render-report.json`. |
| `preview` | `--out DIR` | Mở máy chủ xem trước cục bộ của HyperFrames CLI trên gói dự án đã `build`. | JSON trạng thái máy chủ preview cục bộ. |
| `plan` | `--brief FILE --out FILE [--draft FILE]` | Định tuyến brief tiếng Việt theo 6 `workflow` sang `sceneProvider` (`local`, `lemo`, `blender`) và ghi storyboard JSON (`director: "rules"` hoặc `"imported-draft"`). | Tệp JSON storyboard (`plan.json`) khóa `briefSha256`. |
| `director-request` | `--brief FILE` | Xuất gói hướng dẫn tiếng Việt + `brief` đã chuẩn hóa + JSON Schema đầu ra để gửi cho LLM ngoài (nếu dùng luồng soạn nháp có người duyệt). | JSON chuẩn trên `stdout` (không tự động gọi mạng). |
| `recolor` | `--manifest FILE --color COLOR --out DIR` | Sinh biến thể màu áo mới (`emerald`, `burgundy`) từ master bất biến, giữ nguyên nút/logo/tem gấu áo, tạo mặt nạ PNG vùng vải và gắn `provenance.derivedFrom`. | `DIR/manifest.json`, SVG/PNG phiên bản mới và `garment-mask-*.png`. |
| `qc` | `--first DIR --second DIR --out DIR` | Kiểm định pixel không mất dữ liệu giữa hai biến thể chữ của mẫu `polo` trên 9 khung mẫu: đòi hỏi `0` pixel sai khác ngoài mặt nạ chữ/nền và đối chiếu với khung MP4 giải mã. | `DIR/qc-report.json`, các khung PNG lossless/encoded. |
| `qc-color` | `--master DIR --variant DIR --out DIR` | Kiểm định mặt nạ đổi màu giữa bản gốc và biến thể màu trên lớp tiền cảnh độc lập lẫn 9 khung composition (`outsideGarmentMaskDiff === 0`, `outsideAllowedRegion === 0`). | `DIR/color-qc-report.json`. |
| `qc-character` | `--spec FILE --sheet FILE --first FILE --second FILE --out DIR` | Kiểm định nhất quán nhân vật 2D giữa tờ tham chiếu SVG và 2 cảnh video MP4 về bảng màu, thứ tự 5 mốc giải phẫu dọc (`hair < skin < scarf < shirt < pants`), độ lệch tỷ lệ (`<= 0.08`) và chuyển động thực. | `DIR/character-qc-report.json`, `DIR/consistency-review.png`. |
| `qc-lipsync` | `--manifest FILE --video FILE --visemes DIR --out DIR` | Định vị ROI khuôn mặt nhân vật trên khung MP4, đối chiếu dữ liệu âm vị Rhubarb (`A–H, X`), xác nhận độ đa dạng khẩu hình (`>= 4` dáng/cảnh) và độ mở khoang miệng khớp khung thoại/nghỉ. | `DIR/lipsync-qc-report.json`, `DIR/lipsync-review.png`. |
| `batch` | `--spec FILE --out DIR [--retry-failed]` | Thực thi lô sản xuất có kiểm tra trần chi phí (`maxEstimatedUsd`), cờ duyệt trả phí/ngoài máy, chống trùng theo `dedupKey`, lưu nguyên tử `batch-state.json` và chỉ chạy lại mục lỗi khi có `--retry-failed`. | `DIR/batch-state.json`, `DIR/batch-report.json`, `DIR/items/*`. |
| `ops-report` | `--outputs DIR --out DIR` | Quét toàn bộ cây `outputs/` để tổng hợp dung lượng/bản xuất/tỷ lệ QC, tự kiểm thử lọc bí mật trên nhật ký JSONL và chạy kiểm định cổng phân phối trên 4 kênh mạng xã hội. | `DIR/metrics.json`, `DIR/publish-preflight.json`, `DIR/ops-audit.log`. |
| `shop` | `--action templates\|stage\|variants [--garment-template polo-vertical-9x16\|polo-feed-4x5\|shirt-lookbook-9x16] [--clip FILE.mp4] [--variants FILE.json] [--hook TEXT] [--cta TEXT] [--background FILE] [--duration-frames N] [--source-start-frame N] [--mode synthetic\|production] [--no-render] [--out DIR] [--id ID]` | Luồng shop may mặc từ clip cục bộ (`SHOP-01`): liệt kê mẫu may mặc, đóng gói nguồn `template: "garment-clip"` (CTA mặc định `ĐẶT NGAY`) hoặc xuất nhiều biến thể chữ dùng chung nguyên vẹn bộ tài sản nguồn + khóa `framing`. | Danh mục mẫu JSON, `DIR/manifest.json` hoặc `DIR/shop-variants-report.json` + `DIR/variants/*/{project.zip,scene.mp4}`. |
| `flowkit` | `--action status\|list\|handoff\|poll\|cancel\|resume [--base-url URL] [--job-id ID] [--job-kind auto\|request\|video\|provider-job] [--approved-output-dir DIR] [--container-output-prefix PREFIX] [--max-polls N] [--poll-interval-ms MS] [--max-wait-ms MS] [--render] [--out PATH] [--id ID] [--build-out DIR]` | Adapter runtime cục bộ tùy chọn (`opt-in`) cho dịch vụ FlowKit loopback (`127.0.0.1:8100`): kiểm tra readiness, liệt kê job, tạo tệp bàn giao UI, theo dõi trạng thái có giới hạn thời gian, hủy job khi hỗ trợ và nhập MP4 xong qua `stage-clip.mjs --provider ai` kèm `generator` + `sourceJobId`. | JSON trạng thái/danh sách job, tệp bàn giao `handoff.json`, hoặc gói clip AI đã đóng `project.zip`. |
| `blender-mcp` | `--action inspect\|author-turntable\|full-pipeline [--launcher host\|docker] [--addon-container NAME] [--blender-host HOST] [--blender-port PORT] [--preset celadon-turntable] [--frames N] [--fps N] [--width W] [--height H] [--degrees DEG] [--samples N] [--blend-out FILE] [--container-save-path PATH] [--out DIR] [--id ID]` | Adapter runtime cục bộ tùy chọn (`opt-in`) qua MCP JSON-RPC `stdio` tới `mcp-for-blender` (`BLENDER_MCP_SAFE_MODE=1`): khám phá tool + đọc cảnh, dựng bàn xoay giới hạn trên scene dùng một lần, lưu `.blend` mới rồi render PNG cách ly (`-Y`, `--network=none`) và đóng gói `product-3d`. | JSON trạng thái MCP, tệp `.blend` mới, chuỗi PNG, `project.zip`, `scene.mp4` và `blender-mcp-report.json`. |
| `schema` | *(không tham số)* | Xuất toàn bộ JSON Schema chuẩn hóa của `ProjectManifest` v1 ra `stdout` (dùng để đồng bộ [schemas/project-v1.schema.json](../schemas/project-v1.schema.json)). | JSON Schema Draft 2020-12 trên `stdout`. |

---

## 2. Nhóm Script đóng gói nguồn cảnh và Container cách ly

### 2.1. Các kịch bản Node.js trong `scripts/`

| Kịch bản | Cú pháp tham số chính | Vai trò trong dây chuyền |
| :--- | :--- | :--- |
| [stage-clip.mjs](../scripts/stage-clip.mjs) | `--input FILE.mp4 --out DIR --id ID --source STR --license STR [--provider local\|ai] [--generator MODEL] [--source-job-id JOB_ID] [--credit STR]` | Chuẩn hóa hoặc sao chép nguyên byte MP4 đầu vào về H.264 `yuv420p` `30 fps` im lặng, bảo toàn `sourceSha256`, `sourceJobId` (khi nhập từ FlowKit) và sinh manifest `template: "clip"`. |
| [stage-narration.mjs](../scripts/stage-narration.mjs) | `--plan FILE --visual MANIFEST --voices DIR --out DIR` | Ghép WAV từng câu theo storyboard cho một clip đơn, chuẩn hóa `-16 LUFS` mono `48 kHz`, sinh `subtitles.srt` và manifest `template: "narrated-clip"`. |
| [stage-episode.mjs](../scripts/stage-episode.mjs) | `--clips M1,M2,... --out DIR [--plan FILE] [--voices DIR] [--id ID]` | Ghép `2..12` cảnh `clip` vào chung một timeline `template: "episode"`, khóa độ dài từng cảnh theo lời đọc + đệm đầu/cuối, chuẩn hóa **EBU R128 2 lượt bù `-3,01 dB` stereo** để MP4 đạt `-16 LUFS`. |
| [stage-sequence.mjs](../scripts/stage-sequence.mjs) | `--frames DIR --out DIR [--id ID] [--fps 30] [--source STR] [--credit STR] [--blend-sha256 HEX64]` | Kiểm tra tính liên tục `frame-0001.png..frame-NNNN.png`, đồng nhất kích thước, độ biến thiên xoay 3D, băm toàn chuỗi `sequenceSha256`, ghi `blendSha256` (khi xuất từ `.blend` dựng qua MCP), mã hóa H.264 và sinh manifest `provider: "blender"`. |
| [stage-product-3d.mjs](../scripts/stage-product-3d.mjs) | `--clip MANIFEST --out DIR [--id ID] [--hook STR] [--callout STR] [--cta STR]` | Nâng cấp một clip xoay 3D đã kiểm thành gói nguồn `template: "product-3d"` kèm font tiếng Việt có giấy phép để dựng quảng cáo 5 track GSAP. |
| [check-narration.mjs](../scripts/check-narration.mjs) | `--manifest FILE --video FILE --out DIR [--whisper]` | Đo `loudnorm` (`integratedLufs` trong `-16 ± 2 LUFS`, `truePeakDbtp <= -1 dBTP`), kiểm tra `outsideCueFrames === 0` và chấm WER tiếng Việt bằng `whisper.cpp 1.8.4`. |
| [render-lemo-scene.mjs](../scripts/render-lemo-scene.mjs) | `[OUT_DIR] [FIXTURE_DIR] [PROJECT_ID] [SECONDS]` | Chạy renderer MIT `core/render/video.mjs` của Lemo-Opuscar với Chromium ghim sẵn (`LEMO_FETCH=0`, chặn tải mạng) để xuất MP4 nguồn `1280 × 720`, `30 fps`. |
| [render-character-scenes.mjs](../scripts/render-character-scenes.mjs) | *(chạy trực tiếp)* | Đồng bộ thư viện `motion-library.mjs` + `character-2d.mjs` vào `.runtime/lemo/studio-2d/` và render 2 bối cảnh nhân vật Minh (`P1-02`). |
| [render-lipsync-scenes.mjs](../scripts/render-lipsync-scenes.mjs) | *(chạy trực tiếp)* | Đồng bộ thêm `lipsync-2d.mjs` và dữ liệu âm vị Rhubarb `shot-*.visemes.json` để render 2 cảnh thoại nhép môi 2D của Minh (`P2-03`). |
| [evaluate-specialists.mjs](../scripts/evaluate-specialists.mjs) | `[--out DIR]` | Chạy benchmark thực nghiệm phóng 4K, nội suy khung hình `15 -> 30 fps`, tổng hợp WER `eSpeak NG` vs `Piper Neural TTS`, khẩu hình Rhubarb và bảng quyết định giấy phép P1/P2. |

### 2.2. Bảy Container CLI / Dịch vụ cục bộ cách ly (không đặc quyền)

```mermaid
flowchart TB
    subgraph Host["Lõi Node.js v26.11.1 (Apache-2.0 / MIT compatible)"]
        CLI["src/cli.mjs, adapters opt-in & scripts/stage-*.mjs"]
    end
    subgraph Isolated["Biên tiến trình Container không đặc quyền (user 10001, mount chỉ đọc :ro)"]
        C1["studio-espeak:local\n(eSpeak NG 1.51 - GPL-3.0)"]
        C2["studio-piper:local\n(Piper 2023.11.14-2 + vi_VN-vais1000-medium\nMIT + CC BY 4.0)"]
        C3["studio-rhubarb:local\n(Rhubarb Lip Sync 1.13.0 - MIT)"]
        C4["studio-blender:local\n(Blender 3.4.1 Cycles CPU -Y --network=none\nblender-turntable.py & blender-render-blend.py)"]
        C5["studio-flowkit:local\n(FlowKit FastAPI 1.3.1 loopback :8100\nFLOWKIT_DEBUG_ENDPOINTS=0 - MIT)"]
        C6["studio-mcp-for-blender:local\n(MCP stdio server v2.5.3\nBLENDER_MCP_SAFE_MODE=1 - GPL-3.0-or-later)"]
        C7["studio-blender-mcp-addon:local\n(Blender 3.4.1 + addon.py dưới xvfb-run\n--network=none TCP :9876)"]
    end
    CLI -->|"plan.json -> WAV + voices.json"| C1
    CLI -->|"plan.json -> Neural WAV + MODEL_CARD.txt"| C2
    CLI -->|"voices/*.wav -> *.visemes.json"| C3
    CLI -->|"--frames N hoặc .blend đã lưu -> frame-*.png"| C4
    CLI -.->|"HTTP 127.0.0.1:8100 (opt-in)"| C5
    CLI -.->|"MCP JSON-RPC stdio (opt-in)"| C6
    C6 -.->|"Socket TCP 127.0.0.1:9876"| C7
```

---

## 3. Đặc tả 6 khuôn mẫu `ProjectManifest` v1

Mọi manifest đều chia sẻ phần đầu chung:

- `schemaVersion`: luôn là `1`.
- `projectId`: biểu thức `^[a-z0-9][a-z0-9-]{0,63}$`.
- `mode`: `"synthetic"` (dữ liệu minh họa/kiểm thử) hoặc `"production"` (sản phẩm thương mại thật).
- `approval`: `"test-only"` (bắt buộc khi `mode === "synthetic"`) hoặc `"approved"` (bắt buộc cho dự án, mọi cảnh và mọi tài sản khi `mode === "production"`).
- **Bảo mật đường dẫn tài sản**: Mọi `asset.path`, `licenseFile.path` và `derivedFrom.mask.path` phải là đường dẫn tương đối dùng dấu `/`, không chứa `..`, ký tự điều khiển hay symlink trỏ ra ngoài thư mục chứa `manifest.json`.

### Bảng so sánh 6 `template`

| `template` | Khung hình (`canvas`) | Âm thanh (`audio`) | Tài sản bắt buộc (`assets`) | Đặc điểm Timeline OpenMotion |
| :--- | :--- | :--- | :--- | :--- |
| `polo` | `1080×1920`, `1080×1350`, hoặc `2160×3840` @ `30 fps` (`300` khung) | `"silent"` | `background` (PNG/SVG*), `foreground` có alpha (PNG/SVG*), `font` (TTF + giấy phép) | 4 track: nền tĩnh, tiền cảnh sản phẩm, tiêu đề `hook` GSAP, nút `cta` GSAP (mặc định `ĐẶT NGAY`). Hỗ trợ `--copy` và `recolor`. |
| `garment-clip` | `1080×1920`, `1080×1350`, hoặc `2160×3840` @ `30 fps` (`durationFrames >= 1`) | `"silent"` | `background` (PNG/SVG*), 1 `video` MP4 may mặc cục bộ, `font` (TTF + giấy phép) | 4 track: nền tĩnh khóa, `<video id="garment-video">` khóa trong hộp `scene.framing`, tiêu đề `hook` GSAP và nút `cta` GSAP (mặc định `ĐẶT NGAY`). Hỗ trợ `cli.mjs shop`, `--copy` và `batch`. |
| `clip` | Chẵn `16..4096`, `1..60 fps`, `durationFrames >= 1` | `"silent"` | 1 `video` MP4 (`provider`: `local`, `lemo`, `ai`, `blender`) | 2 track: nền `#181e31` và `<video>` có điểm cắt `startFrame`, `sourceStartFrame`, `durationFrames`. |
| `narrated-clip` | Như `clip` | `"required"` | 1 `video` MP4 + 1 `narration` WAV (`pcm_s16le`, `48 kHz`, mono) + 1 `font` TTF | 4 track: nền, video, `<audio>` lời đọc và các thẻ `<p data-timeline-role="caption" data-caption-track="narration-vi">` kèm `subtitles.srt`. |
| `episode` | Như `clip` | `"silent"` hoặc `"required"` | `2..12` cảnh `scenes` tham chiếu các `video` MP4 (+ `narration` WAV & `font` TTF nếu có lời) | Ghép nối nhiều clip liên tiếp không chồng lấn trên `track 1`; mỗi `cue.sceneId` bị khóa cứng không được tràn khỏi biên cảnh tương ứng. |
| `product-3d` | Chẵn `16..4096`, `24..60 fps` | `"silent"` | 1 `video` MP4 (thường từ `blender`) + 1 `font` TTF | 5 track: nền `#0f161f`, video xoay sản phẩm 3D, tiêu đề `hook`, nhãn chất liệu `callout` viền vàng đồng và nút `cta` GSAP. Hỗ trợ `--copy`. |

*\*Lưu ý: Định dạng vector `.svg` cho `background`/`foreground` chỉ được chấp nhận khi `mode: "synthetic"`. Ở `mode: "production"`, hệ thống bắt buộc ảnh raster `.png` đã duyệt và bắt buộc tài sản `provider: "ai"` phải khai báo rõ `provenance.generator`.*

Xem hướng dẫn thực hành từng bước cho cả 6 luồng nội dung tại [WORKFLOW_COOKBOOK.md](./WORKFLOW_COOKBOOK.md).
