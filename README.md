# AI Creative Studio

AI Creative Studio được thiết kế để dùng chung thư viện tài sản, timeline OpenMotion và quy trình render cho quảng cáo thời trang, đồ gia dụng, hoạt hình 2D/3D và video triết học hoặc kể chuyện tiếng Việt.

## Dùng được hôm nay

CLI P0-A nhận manifest v1 và tài sản cục bộ, xác minh nguồn, ký tự tiếng Việt và giấy phép font, rồi tạo composition bốn lớp và ZIP native. Hai MP4 polo thử nghiệm đã xuất bằng HyperFrames 0.9.7 và GSAP 3.15.0. Mỗi clip dọc 1080 × 1920, 30 fps, 300 khung trong 10 giây, không có audio. Nền và áo là đồ họa tổng hợp có nhãn **MẪU MINH HỌA**. Mốc 4 đã có đường nhận clip Lemo và MP4 cục bộ. Mốc 5 đã có Director tạo storyboard tiếng Việt từ brief, ghép lời đọc WAV chuẩn hóa `-16 LUFS`, phụ đề SRT/track `caption` đồng bộ khung hình và kiểm âm lượng kèm Whisper cục bộ. Mốc 6 đã có chạy batch từ tài sản đã duyệt, sinh biến thể màu áo kèm kiểm mặt nạ lossless, xuất đa tỷ lệ (`1080 × 1920`, `1080 × 1350`) và dọc 4K (`2160 × 3840`), chống trùng render, lưu trạng thái/chi phí và chỉ retry cảnh lỗi. Mốc 7–10 đã hoàn thiện ghép tập đa cảnh `template: "episode"` cho video triết học tiếng Việt, thư viện nhân vật/chuyển động 2D kèm kiểm định nhất quán qua hai cảnh, render xoay sản phẩm 3D tách biệt bằng Blender headless container, báo cáo đo đạc công cụ chuyên biệt P1/P2 và mô-đun vận hành/lọc bí mật/khóa phân phối theo kênh.

Cả hai ZIP đã được nhập, tua, thử sửa chữ và xuất lại trong OpenMotion Studio. Nội dung sau phép thử sửa đã được khôi phục. [Ảnh đối chiếu hai MP4](outputs/polo/qc/review.png) · [Báo cáo Studio A](outputs/studio/variant-a/report.json) · [Báo cáo Studio B](outputs/studio/variant-b/report.json)

| Bản | Chữ | Đầu ra |
| --- | --- | --- |
| A | GỌN GÀNG MỖI NGÀY · ĐẶT NGAY | [MP4](outputs/polo/variant-a/polo.mp4) · [ZIP native](outputs/polo/variant-a/project.zip) · [Kiểm render](outputs/polo/variant-a/render-report.json) |
| B | MẶC ĐẸP MỖI NGÀY · CHỌN MẪU | [MP4](outputs/polo/variant-b/polo.mp4) · [ZIP native](outputs/polo/variant-b/project.zip) · [Kiểm render](outputs/polo/variant-b/render-report.json) |

## Chạy cục bộ

Các lệnh dưới đây chạy từ `video-studio/` trong PowerShell trên Windows x64. `../openmotion/` cung cấp lockfile, linter và trình đọc ZIP. Runtime và đầu ra nằm trong thư mục dự án. Trình render Windows đã chạy với Node.js 26.11.1, Chromium 156.0.8078.47 và FFmpeg/ffprobe 9.0.2.

```powershell
& .\scripts\bootstrap-runtime.ps1
$node = '.runtime/tools/node/node-v26.11.1-win-x64/node.exe'
& $node src/cli.mjs validate --manifest fixtures/polo/project.json
& $node src/cli.mjs build --manifest fixtures/polo/project.json --out outputs/repro/variant-a
& $node src/cli.mjs build --manifest fixtures/polo/project.json --copy fixtures/polo/variant-b.json --out outputs/repro/variant-b
& $node src/cli.mjs render --out outputs/repro/variant-a
& $node src/cli.mjs render --out outputs/repro/variant-b
& $node src/cli.mjs qc --first outputs/repro/variant-a --second outputs/repro/variant-b --out outputs/repro/qc
& $node --test tests/polo.test.mjs
```

Mỗi lần chạy dùng một thư mục đầu ra mới. `build` giữ nguyên thư mục đã có. Dùng `preview --out <thư mục bản>` để mở preview CLI của HyperFrames. Trong OpenMotion Studio, dùng **All projects → Import projects** và chọn `project.zip` của bản tương ứng. Xem kết quả nghiệm thu thực tế, lệnh Studio và phạm vi đã kiểm trong [Kiểm thử](docs/TESTING.md).

Manifest mẫu và ba tài sản đầu vào nằm ở [fixtures/polo](fixtures/polo/). Bản thương mại của mẫu này dùng nền PNG đã duyệt và tiền cảnh PNG có alpha, cả hai cùng kích thước canvas. Manifest cần ghi SHA-256, nguồn gốc, phiên bản, giấy phép và tình trạng duyệt của tài sản. Font TTF cục bộ có tệp giấy phép. [Schema v1](schemas/project-v1.schema.json)

### Cảnh Lemo và MP4 có sẵn

Cảnh 2D **Khoảng lặng** dùng renderer Lemo và vào OpenMotion như một clip. `clip` trong schema v1 lưu vị trí timeline, điểm cắt trong nguồn và thời lượng theo khung hình. Khi nguồn có tiếng hoặc khác chuẩn, `stage-clip.mjs` tạo bản MP4 H.264, 30 fps, im lặng cho phép thử này và ghi hash của cả nguồn lẫn bản đã chuẩn hóa. [MP4 Lemo nguồn](outputs/providers/lemo-source/source.mp4) · [ZIP OpenMotion](outputs/providers/lemo/project.zip) · [MP4 composition](outputs/providers/lemo/scene.mp4)

Đã nghiệm thu cắt, di chuyển, xem trước và xuất lại cả cảnh Lemo và một MP4 baseline nhập độc lập trong Studio. [Studio Lemo](outputs/providers/studio-lemo/report.json) · [Studio local](outputs/providers/studio-local/report.json)

Từ `video-studio/`, với `$node` đặt như ở trên, có thể kiểm đường nhập tệp bằng MP4 baseline đã có.

```powershell
& $node scripts/stage-clip.mjs --input outputs/baseline/baseline.mp4 --out outputs/repro/local-source --id local-baseline --source 'Baseline OpenMotion' --license 'Kiểm thử nội bộ'
& $node src/cli.mjs build --manifest outputs/repro/local-source/manifest.json --out outputs/repro/local
& $node src/cli.mjs render --out outputs/repro/local
& $node --test tests/polo.test.mjs tests/clip.test.mjs
```

Với MP4 AI đã có và được phép dùng, chạy cùng lệnh `stage-clip.mjs` với đường dẫn tệp, `--provider ai`, nguồn và quyền sử dụng của clip. [Tái hiện cảnh Lemo và kiểm thử Studio](docs/TESTING.md#nguồn-cảnh-lemo-và-mp4-cục-bộ)

### Director, lời đọc và phụ đề tiếng Việt

Lệnh `plan` chuyển brief tiếng Việt thành storyboard/shot list có định tuyến nguồn cảnh theo workflow (`director: "rules"` hoặc nhận bản nháp ngoài qua `--draft`). `stage-narration.mjs` ghép các tệp WAV từng cảnh, chuẩn hóa âm lượng về `-16 LUFS` (PCM 16-bit mono 48 kHz), tính thời điểm từng cue, xuất `subtitles.srt` và tạo manifest `template: "narrated-clip"`. Bản mẫu **Khoảng lặng** dài 8,9 giây (267 khung, 1280 × 720, 30 fps, H.264 + AAC 48 kHz), đã qua kiểm âm lượng, Whisper cục bộ và nghiệm thu track phụ đề trong OpenMotion Studio. [Storyboard](outputs/narration/plan.json) · [MP4 có lời](outputs/narration/quiet-water/scene.mp4) · [ZIP OpenMotion](outputs/narration/quiet-water/project.zip) · [Báo cáo QC âm thanh](outputs/narration/qc/report.json) · [Báo cáo Studio](outputs/narration/studio/report.json)

```powershell
& $node src/cli.mjs plan --brief fixtures/director/quiet-water.json --out outputs/repro/narration-plan.json
& $node scripts/stage-narration.mjs --plan outputs/narration/plan.json --visual outputs/providers/lemo-source/manifest.json --voices outputs/narration/voices --out outputs/repro/narration-source
& $node src/cli.mjs build --manifest outputs/repro/narration-source/manifest.json --out outputs/repro/quiet-water
& $node src/cli.mjs render --out outputs/repro/quiet-water
& $node scripts/check-narration.mjs --manifest outputs/repro/quiet-water/manifest.json --video outputs/repro/quiet-water/scene.mp4 --out outputs/repro/narration-qc --whisper
& $node --test tests/polo.test.mjs tests/clip.test.mjs tests/narration.test.mjs tests/batch.test.mjs
```

### Sản xuất theo lô, biến thể màu và dọc 4K

Lệnh `batch` đọc cấu hình lô (`fixtures/batch/polo-campaign.json`), kiểm hạn mức chi phí và cờ duyệt trước khi chạy, tính khóa chống trùng `dedupKey` từ snapshot đầu vào chuẩn hóa, lưu nguyên tử `batch-state.json` sau từng mục và hỗ trợ `--retry-failed` để chỉ chạy lại đúng cảnh lỗi. Biến thể màu dẫn xuất từ master bất biến qua `recolor` (`emerald`, `burgundy`), gắn `provenance.derivedFrom` kèm mặt nạ PNG vùng vải (loại trừ nền, nút, logo ngực và tem gấu áo) và đối chiếu lossless bằng `qc-color`. Bản dọc 4K `2160 × 3840` ghi `resolutionAudit` phân biệt độ phân giải tệp xuất với mức chi tiết thực của tài sản nguồn. [Báo cáo batch](outputs/batch/polo-campaign/batch-report.json) · [Trạng thái batch](outputs/batch/polo-campaign/batch-state.json) · [QC mặt nạ màu](outputs/batch/color-qc/color-qc-report.json) · [Ảnh đối chiếu 4 bản](outputs/batch/review-grid.png) · [MP4 dọc 4K](outputs/batch/polo-campaign/items/master-navy-4k/polo.mp4)

```powershell
& $node src/cli.mjs batch --spec fixtures/batch/polo-campaign.json --out outputs/repro/polo-campaign
& $node src/cli.mjs qc-color --master outputs/repro/polo-campaign/items/master-navy-9x16 --variant outputs/repro/polo-campaign/items/emerald-9x16 --out outputs/repro/color-qc
& $node src/cli.mjs batch --spec fixtures/batch/polo-campaign.json --out outputs/repro/polo-campaign --retry-failed
```

### Tập triết học đa cảnh, nhân vật 2D, cảnh 3D Blender và vận hành

- **Tập triết học tiếng Việt (`P1-01` & `P2-02` Piper Neural TTS)**: `scripts/stage-episode.mjs` ghép 3 cảnh minh họa bằng mã Lemo vào cùng một timeline `template: "episode"`, chuẩn hóa EBU R128 2 lượt bù stereo đạt `-15,95 LUFS` với giọng đọc neural Piper (`vi_VN-vais1000-medium`, giảm `50%` WER Whisper so với `eSpeak NG`). [MP4 eSpeak](outputs/philosophy/three-rhythms/scene.mp4) · [MP4 Piper Neural](outputs/philosophy-piper/three-rhythms-piper/scene.mp4) · [QC Piper](outputs/philosophy-piper/qc/report.json) · [Đối chiếu 3 cảnh](outputs/philosophy/qc/scenes-review.png)
- **Nhân vật 2D & Khớp khẩu hình Rhubarb (`P1-02` & `P2-03`)**: Đặc tả nhân vật Minh ([character-minh.json](fixtures/animation-2d/character-minh.json), [character-sheet.svg](fixtures/animation-2d/character-sheet.svg)) dùng chung [src/motion-library.mjs](src/motion-library.mjs), [src/character-2d.mjs](src/character-2d.mjs) và [src/lipsync-2d.mjs](src/lipsync-2d.mjs), được kiểm chứng nhất quán màu sắc/giải phẫu (`qc-character`) và đồng bộ khẩu hình 9 dáng miệng Preston Blair (`qc-lipsync`). [QC nhân vật](outputs/animation-2d/qc/character-qc-report.json) · [MP4 thoại nhép môi 2D](outputs/lipsync-2d/minh-dialogue/scene.mp4) · [QC khẩu hình](outputs/lipsync-2d/lipsync-qc/lipsync-qc-report.json) · [Ảnh 4 mốc khẩu hình](outputs/lipsync-2d/lipsync-qc/lipsync-review.png)
- **Cảnh xoay Blender 3D & Quảng cáo gia dụng 5 lớp (`P1-03` & `P1-04`)**: Container không đặc quyền `studio-blender:local` render 90 khung PNG raytracing Cycles CPU, kiểm toàn vẹn qua `scripts/stage-sequence.mjs` rồi đóng gói cả dạng clip 3D lẫn mẫu quảng cáo 5 track `template: "product-3d"` có GSAP hook/callout/CTA sửa được trong Studio. [Kiểm chuỗi PNG](outputs/blender/source/sequence-check.json) · [MP4 quảng cáo 3D](outputs/home-goods/celadon-promo/scene.mp4) · [Ảnh 3 mốc quảng cáo 3D](outputs/home-goods/review-strip.png) · [Nghiệm thu Studio P2](outputs/studio-p2/report.json)
- **Đánh giá công cụ chuyên biệt (`P2-01`) & Vận hành (`P3-01`)**: Đo định lượng trước/sau và rà giấy phép P1/P2 tại [docs/SPECIALIST_TOOLS.md](docs/SPECIALIST_TOOLS.md); tổng hợp chỉ số lưu trữ/QC, log lọc bí mật và cổng chặn phân phối chưa duyệt kênh qua `ops-report` tại [docs/OPERATIONS.md](docs/OPERATIONS.md). [Số đo P2](outputs/specialist-eval/metrics.json) · [Chỉ số vận hành](outputs/ops/metrics.json) · [Cổng kênh](outputs/ops/publish-preflight.json)
- **Hai tích hợp runtime cục bộ tùy chọn (`P3-02` FlowKit & `P3-03` MCP for Blender)**: Bên cạnh đường nhập MP4/PNG thủ công được giữ nguyên, CLI bổ sung `flowkit` ([src/flowkit-adapter.mjs](src/flowkit-adapter.mjs): kiểm readiness `127.0.0.1:8100`, bàn giao UI không tự động đăng nhập/CAPTCHA, theo dõi/hủy job và nhập MP4 AI kèm `sourceJobId`) và `blender-mcp` ([src/blender-mcp-adapter.mjs](src/blender-mcp-adapter.mjs): kết nối MCP `stdio` thật với `BLENDER_MCP_SAFE_MODE=1`, đọc cảnh, dựng bàn xoay giới hạn trên scene dùng một lần, lưu `.blend` mới, render PNG cách ly `-Y --network=none` và xuất trong OpenMotion Studio). [Báo cáo live FlowKit](outputs/flowkit-live/report.json) · [Báo cáo live MCP for Blender 6/6](outputs/blender-mcp-live/report.json) · [Ảnh 3 mốc xuất Studio](outputs/blender-mcp-live/review-strip.png)
- **Luồng shop may mặc từ clip cục bộ (`SHOP-01` — hạng mục lộ trình mở rộng)**: Lệnh `node src/cli.mjs shop` ([src/shop-workflow.mjs](src/shop-workflow.mjs), [templates/garment-clip/index.html](templates/garment-clip/index.html)) cho phép chọn mẫu may mặc (`polo-vertical-9x16`, `polo-feed-4x5`, `shirt-lookbook-9x16`), nhập clip MP4 cục bộ, chỉnh `hook` và `cta` tiếng Việt (mặc định **`ĐẶT NGAY`**), xem trước/chỉnh sửa trong OpenMotion Studio và xuất nhiều biến thể chữ giữ nguyên tuyệt đối nền, khung đặt clip và tệp nguồn. [Báo cáo 2 biến thể shop](outputs/shop/polo-9x16-campaign/shop-variants-report.json) · [Ảnh đối chiếu A/B](outputs/shop/review-strip.png) · [Nghiệm thu Studio shop](outputs/shop/studio/report.json)

```powershell
& $node src/cli.mjs shop --action templates
& $node src/cli.mjs shop --action variants --garment-template polo-vertical-9x16 --clip fixtures/shop/garment-showcase.mp4 --variants fixtures/shop/variants.json --out outputs/repro/shop-campaign --id shop-polo-9x16
& $node src/cli.mjs qc-character --spec fixtures/animation-2d/character-minh.json --sheet fixtures/animation-2d/character-sheet.svg --first outputs/animation-2d/scenes/scene-1/manifest.json --second outputs/animation-2d/scenes/scene-2/manifest.json --out outputs/repro/character-qc
& $node src/cli.mjs qc-lipsync --manifest outputs/lipsync-2d/minh-dialogue/manifest.json --video outputs/lipsync-2d/minh-dialogue/scene.mp4 --visemes outputs/lipsync-2d/visemes --out outputs/repro/lipsync-qc
& $node scripts/evaluate-specialists.mjs --out outputs/repro/specialist-eval
& $node src/cli.mjs ops-report --outputs outputs --out outputs/repro/ops
& $node --test tests/polo.test.mjs tests/clip.test.mjs tests/narration.test.mjs tests/batch.test.mjs tests/p1-p3.test.mjs tests/p2-upgrades.test.mjs tests/runtime-adapters.test.mjs tests/shop-workflow.test.mjs
```

## Bảng tổng hợp các thành phẩm mẫu đã xuất và nghiệm thu

| Dòng sản phẩm / Hạng mục | Khuôn mẫu (`template`) | Thông số xuất | Đầu ra chính & Báo cáo kiểm định |
| :--- | :--- | :--- | :--- |
| Polo Thời trang A & B (`P0A-07..09`) | `polo` | `1080×1920`, `30 fps`, `10,0s` | [MP4 A](outputs/polo/variant-a/polo.mp4) · [MP4 B](outputs/polo/variant-b/polo.mp4) · [QC Pixel](outputs/polo/qc/qc-report.json) · [Studio A](outputs/studio/variant-a/report.json) |
| Chiến dịch Batch đa tỷ lệ & 4K (`P0B-03`) | `polo` | `9:16`, `4:5` (`1080×1350`), `4K` (`2160×3840`) | [MP4 4K](outputs/batch/polo-campaign/items/master-navy-4k/polo.mp4) · [MP4 4:5 Emerald](outputs/batch/polo-campaign/items/emerald-4x5-hook-b/polo.mp4) · [QC Màu](outputs/batch/color-qc/color-qc-report.json) · [Batch Report](outputs/batch/polo-campaign/batch-report.json) |
| Nguồn cảnh Lemo & Local (`P0B-01`) | `clip` | `1280×720` (`4,0s`), `960×540` (`5,0s`) | [MP4 Lemo](outputs/providers/lemo/scene.mp4) · [MP4 Local](outputs/providers/local/scene.mp4) · [Studio Lemo](outputs/providers/studio-lemo/report.json) · [Studio Local](outputs/providers/studio-local/report.json) |
| Clip đơn có lời đọc & phụ đề (`P0B-02`) | `narrated-clip` | `1280×720`, `30 fps`, `8,90s`, AAC | [MP4](outputs/narration/quiet-water/scene.mp4) · [QC `-15,4 LUFS`](outputs/narration/qc/report.json) · [Khung phụ đề](outputs/narration/qc/frames-review.png) · [Studio](outputs/narration/studio/report.json) |
| Tập triết học 3 cảnh — eSpeak (`P1-01`) | `episode` | `1280×720`, `30 fps`, `12,40s`, AAC | [MP4](outputs/philosophy/three-rhythms/scene.mp4) · [QC `-15,16 LUFS`](outputs/philosophy/qc/report.json) · [3 cảnh](outputs/philosophy/qc/scenes-review.png) · [Studio P1](outputs/studio-p1/report.json) |
| Tập triết học 3 cảnh — Piper Neural (`P2-02`) | `episode` | `1280×720`, `30 fps`, `9,80s`, AAC | [MP4](outputs/philosophy-piper/three-rhythms-piper/scene.mp4) · [QC `-15,95 LUFS` & `-50%` WER](outputs/philosophy-piper/qc/report.json) · [MODEL_CARD](outputs/philosophy-piper/voices/MODEL_CARD.txt) · [Studio P2](outputs/studio-p2/report.json) |
| Nhân vật Minh 2D qua 2 cảnh (`P1-02`) | `episode` | `1280×720`, `30 fps`, `9,80s`, AAC | [MP4](outputs/animation-2d/minh-two-scenes/scene.mp4) · [QC Nhân vật](outputs/animation-2d/qc/character-qc-report.json) · [Ảnh nhất quán](outputs/animation-2d/qc/consistency-review.png) · [Studio P1](outputs/studio-p1/report.json) |
| Thoại nhép môi 2D Rhubarb (`P2-03`) | `episode` | `1280×720`, `30 fps`, `8,73s`, AAC | [MP4](outputs/lipsync-2d/minh-dialogue/scene.mp4) · [QC Khẩu hình](outputs/lipsync-2d/lipsync-qc/lipsync-qc-report.json) · [Ảnh 4 mốc miệng](outputs/lipsync-2d/lipsync-qc/lipsync-review.png) · [Studio P2](outputs/studio-p2/report.json) |
| Xoay sản phẩm Blender 3D (`P1-03`) | `clip` | `1280×720`, `30 fps`, `3,00s` (90 PNG) | [MP4](outputs/blender/ceramic-turntable/scene.mp4) · [Kiểm chuỗi PNG](outputs/blender/source/sequence-check.json) · [Ảnh 3 góc](outputs/blender/review-strip.png) · [Studio P1](outputs/studio-p1/report.json) |
| Quảng cáo gia dụng 3D 5 lớp (`P1-04`) | `product-3d` | `1280×720`, `30 fps`, `3,00s`, GSAP | [MP4](outputs/home-goods/celadon-promo/scene.mp4) · [ZIP native](outputs/home-goods/celadon-promo/project.zip) · [Ảnh 3 mốc GSAP](outputs/home-goods/review-strip.png) · [Studio P2](outputs/studio-p2/report.json) |
| Dựng cảnh qua MCP for Blender & Render `.blend` cách ly (`P3-03`) | `product-3d` | `1280×720`, `30 fps`, `1,20s` (36 PNG) | [Tệp `.blend`](outputs/blender-mcp-live/pipeline/authored/mcp-celadon-promo.blend) · [ZIP Studio](outputs/blender-mcp-live/studio/studio.zip) · [MP4 Studio](outputs/blender-mcp-live/studio/studio.mp4) · [Ảnh 3 mốc](outputs/blender-mcp-live/review-strip.png) · [Báo cáo 6/6](outputs/blender-mcp-live/report.json) |
| Luồng shop may mặc 2 biến thể chữ từ clip cục bộ (`SHOP-01`) | `garment-clip` | `1080×1920`, `30 fps`, `3,00s`, GSAP | [MP4 A (`ĐẶT NGAY`)](outputs/shop/polo-9x16-campaign/variants/variant-a/scene.mp4) · [MP4 B (`CHỌN SIZE NGAY`)](outputs/shop/polo-9x16-campaign/variants/variant-b/scene.mp4) · [Ảnh đối chiếu A/B](outputs/shop/review-strip.png) · [Báo cáo bất biến](outputs/shop/polo-9x16-campaign/shop-variants-report.json) · [Studio](outputs/shop/studio/report.json) |

## Đọc trên Web, GitHub Pages & Nạp vào NotebookLM

1. **Web Portal tài liệu & xem thành phẩm cục bộ** ([portal/index.html](portal/index.html)): Giao diện web đọc toàn bộ 10 tài liệu tiếng Việt (có tìm kiếm, mục lục, vẽ sơ đồ Mermaid), bảng tiến độ trung thực và thư viện ảnh/video mẫu.
   ```powershell
   $node = '.runtime/tools/node/node-v26.11.1-win-x64/node.exe'
   & $node scripts/export-ai-bundle.mjs
   & $node scripts/build-portal.mjs
   & $node scripts/serve-portal.mjs 4173
   ```
   Sau đó mở `http://127.0.0.1:4173` trên trình duyệt *(hỗ trợ phát & tua MP4 trực tiếp từ `outputs/` qua HTTP Range)*. Nếu muốn deploy thư mục `portal/` kèm sẵn MP4 lên Cloudflare Pages / Vercel, thêm cờ `--with-videos` khi chạy `build-portal.mjs`.
2. **Đẩy lên GitHub, GitHub Pages & DeepWiki**: Tệp [.gitignore](.gitignore) đã chặn sẵn `.runtime/`, `outputs/`, `exports/` và `portal/media/videos/` để giữ repo gọn nhẹ; workflow [.github/workflows/deploy-portal.yml](.github/workflows/deploy-portal.yml) tự động build và xuất bản `portal/` lên GitHub Pages khi push nhánh `main` (chỉ khởi tạo Git bên trong `video-studio/`, tách biệt khỏi 6 kho upstream).
3. **Gói hồ sơ cho Google NotebookLM / Web AI**: Lệnh `scripts/export-ai-bundle.mjs` tạo 2 tệp Markdown sạch (`exports/ai-bundle/01-project-handbook-vi.md` và `02-project-source-and-schema.md`) kèm hướng dẫn `README-NOTEBOOKLM.md` để tải thẳng lên NotebookLM, Gemini, Claude hoặc ChatGPT.

## Tài liệu

- [Kiến trúc và khảo sát checkout](docs/ARCHITECTURE.md)
- [Tham chiếu CLI, Script và Đặc tả Manifest v1](docs/CLI_AND_MANIFEST.md)
- [Sổ tay sản xuất 6 Workflow và quy trình lên Production](docs/WORKFLOW_COOKBOOK.md)
- [Lộ trình 10 mốc và tiêu chí nghiệm thu](docs/ROADMAP.md)
- [Tiến độ nghiệm thu](docs/PROGRESS.md)
- [Danh sách công việc](docs/TASKS.md)
- [Kiểm thử và lệnh tái hiện](docs/TESTING.md)
- [Đánh giá công cụ chuyên biệt P1/P2](docs/SPECIALIST_TOOLS.md)
- [Vận hành, nhật ký lọc bí mật và cổng phân phối](docs/OPERATIONS.md)

Đầu mỗi phiên sửa mã, đọc tiến độ và danh sách công việc. Cập nhật tài liệu cùng thay đổi mã hoặc bằng chứng kiểm thử.
