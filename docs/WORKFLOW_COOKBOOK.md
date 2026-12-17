# Sổ tay Sản xuất theo 6 Workflow và Quy trình lên Production

Tài liệu này hướng dẫn từng bước cách kết hợp bộ định tuyến [src/director.mjs](../src/director.mjs), các container nguồn cảnh tách biệt, trình biên dịch [src/project.mjs](../src/project.mjs) và OpenMotion Studio cho từng dòng sản phẩm video, cũng như danh mục kiểm tra bắt buộc khi chuyển từ bản thử (`mode: "synthetic"`) sang sản phẩm thương mại (`mode: "production"`).

## 1. Ma trận định tuyến 6 Workflow nội dung

| `workflow` trong Brief | `sceneProvider` mặc định | Khuôn mẫu (`template`) khuyến nghị | Bộ kiểm định (QC) bắt buộc | Kênh đích phù hợp (`src/ops.mjs`) |
| :--- | :--- | :--- | :--- | :--- |
| `fashion` | `local` | `polo` (`9:16`, `4:5`, `9:16` 4K) | `qc` (biến thể chữ), `qc-color` (mặt nạ đổi màu) | `meta-reels`, `youtube-shorts`, `tiktok-shop` |
| `home-goods` | `local` / `blender` | `product-3d` hoặc `clip` | `stage-sequence.mjs` (chuỗi PNG), `ffprobe` & Studio CTA edit | `youtube-longform` (`16:9`) hoặc dọc/vuông tùy khung render |
| `animation-3d` | `blender` | `clip`, `product-3d` hoặc `episode` | `stage-sequence.mjs` (`stdDev`, `turnDiffPixels`, hash chuỗi) | `youtube-longform`, `meta-reels`, `youtube-shorts` |
| `philosophy` | `lemo` | `episode` (nhiều cảnh) hoặc `narrated-clip` | `check-narration.mjs --whisper` (`-16 ± 2 LUFS`, `outsideCueFrames = 0`) | `youtube-longform` (`1280×720`+) |
| `storytelling` | `lemo` | `episode` (`audio: "required"`) | `check-narration.mjs --whisper` + nghiệm thu track `narration-vi` | `youtube-longform`, `meta-reels` |
| `animation-2d` | `lemo` | `episode` (`audio: "required"`) | `qc-character` (nhất quán qua `>= 2` cảnh) **trước**, sau đó `qc-lipsync` + `check-narration.mjs` | `youtube-longform`, `youtube-shorts`, `meta-reels` |

---

## 2. Hướng dẫn thực hành từng dòng video

Các lệnh mẫu dưới đây chạy từ thư mục `video-studio/` trong PowerShell với biến `$node = '.runtime/tools/node/node-v26.11.1-win-x64/node.exe'`.

### 2.1. Quảng cáo thời trang, biến thể màu và lô đa tỷ lệ (`fashion`)

Luồng này giữ khóa khung hình, nền sạch và chi tiết bất biến trên sản phẩm (nút áo, logo ngực, tem gấu áo):

1. **Kiểm tra master và xuất hai biến thể chữ A/B**:
   ```powershell
   & $node src/cli.mjs validate --manifest fixtures/polo/project.json
   & $node src/cli.mjs build --manifest fixtures/polo/project.json --out outputs/run/polo-a
   & $node src/cli.mjs build --manifest fixtures/polo/project.json --copy fixtures/polo/variant-b.json --out outputs/run/polo-b
   & $node src/cli.mjs render --out outputs/run/polo-a
   & $node src/cli.mjs render --out outputs/run/polo-b
   & $node src/cli.mjs qc --first outputs/run/polo-a --second outputs/run/polo-b --out outputs/run/polo-qc
   ```
2. **Sinh biến thể màu từ master và chạy lô đa định dạng (`9:16`, `4:5`, `9:16` 4K)**:
   ```powershell
   & $node src/cli.mjs batch --spec fixtures/batch/polo-campaign.json --out outputs/run/campaign
   & $node src/cli.mjs qc-color --master outputs/run/campaign/items/master-navy-9x16 --variant outputs/run/campaign/items/emerald-9x16 --out outputs/run/color-qc
   ```
3. **Chọn mẫu may mặc, nhập clip cục bộ và xuất nhiều biến thể chữ (`SHOP-01` — CTA mặc định `ĐẶT NGAY`)**:
   ```powershell
   & $node src/cli.mjs shop --action templates
   & $node src/cli.mjs shop --action variants --garment-template polo-vertical-9x16 --clip fixtures/shop/garment-showcase.mp4 --variants fixtures/shop/variants.json --out outputs/run/shop-campaign --id shop-polo-9x16
   ```
   Sau bước này, nhập `outputs/run/shop-campaign/variants/variant-a/project.zip` vào **OpenMotion Studio** (`http://127.0.0.1:45173`) qua **All projects → Import projects** để xem trước/chỉnh sửa trực tiếp trên timeline mà vẫn giữ nguyên nền, khung `framing` và clip nguồn.

### 2.2. Quảng cáo đồ gia dụng & xoay sản phẩm 3D (`home-goods` / `animation-3d`)

Blender luôn chạy tách biệt trong container không đặc quyền `studio-blender:local`, xuất chuỗi khung PNG để kiểm định trước khi ghép chữ GSAP:

```powershell
docker --context desktop-linux run --rm -v "${PWD}/outputs/run/blender:/work" studio-blender:local --out /work/frames --frames 90 --samples 16
& $node scripts/stage-sequence.mjs --frames outputs/run/blender/frames --out outputs/run/blender/clip --id teapot-3d --fps 30
& $node scripts/stage-product-3d.mjs --clip outputs/run/blender/clip/manifest.json --out outputs/run/home-source --id teapot-promo --hook "ẤM TRÀ GỐM`nMEN NGỌC" --callout "NUNG THỦ CÔNG · GIỮ NHIỆT ẤM SÂU" --cta "ĐẶT NGAY"
& $node src/cli.mjs build --manifest outputs/run/home-source/manifest.json --out outputs/run/teapot-promo
& $node src/cli.mjs render --out outputs/run/teapot-promo
```

- **Tùy chọn dựng cảnh trực tiếp qua `MCP for Blender` (`P3-03`, opt-in)**: Khi cần đọc cảnh thật, dựng bàn xoay giới hạn trên scene dùng một lần `StudioTurntableDemo`, lưu tệp `.blend` mới và render cách ly (`-Y --network=none`) sang mẫu `product-3d`:
  ```powershell
  & $node src/cli.mjs blender-mcp --action full-pipeline --launcher docker --addon-container studio-blender-addon-smoke --container-save-path /work/authored/teapot.blend --preset celadon-turntable --frames 36 --samples 12 --out outputs/run/mcp-teapot --id mcp-teapot-promo
  ```

### 2.3. Tập triết học hoặc kể chuyện tiếng Việt nhiều cảnh (`philosophy` / `storytelling`)

Kết hợp minh họa bằng mã Canvas/Lemo với giọng đọc neural tiếng Việt `studio-piper:local` (`vi_VN-vais1000-medium`, giấy phép `CC BY 4.0`):

```powershell
New-Item -ItemType Directory -Force outputs/run/philo/voices | Out-Null
& $node src/cli.mjs plan --brief fixtures/philosophy/brief.json --out outputs/run/philo/plan.json
docker --context desktop-linux run --rm -v "${PWD}/outputs/run/philo:/work" studio-piper:local /work/plan.json /work/voices
& $node scripts/stage-episode.mjs --plan outputs/run/philo/plan.json --clips outputs/philosophy/scenes/scene-1/manifest.json,outputs/philosophy/scenes/scene-2/manifest.json,outputs/philosophy/scenes/scene-3/manifest.json --voices outputs/run/philo/voices --out outputs/run/philo/source --id philo-ep
& $node src/cli.mjs build --manifest outputs/run/philo/source/manifest.json --out outputs/run/philo/episode
& $node src/cli.mjs render --out outputs/run/philo/episode
& $node scripts/check-narration.mjs --manifest outputs/run/philo/episode/manifest.json --video outputs/run/philo/episode/scene.mp4 --out outputs/run/philo/qc --whisper
```

### 2.4. Hoạt hình nhân vật 2D nhất quán & Khớp khẩu hình thoại (`animation-2d`)

> [!TIP]
> Luôn chạy `qc-character` xác nhận bảng màu và tỷ lệ giải phẫu của nhân vật ổn định qua ít nhất 2 bối cảnh trước khi bật khớp khẩu hình Rhubarb (`qc-lipsync`).

```powershell
New-Item -ItemType Directory -Force outputs/run/2d/voices,outputs/run/2d/visemes | Out-Null
& $node src/cli.mjs plan --brief fixtures/lipsync-2d/brief.json --draft fixtures/lipsync-2d/draft.json --out outputs/run/2d/plan.json
docker --context desktop-linux run --rm -v "${PWD}/outputs/run/2d:/work" studio-piper:local /work/plan.json /work/voices
docker --context desktop-linux run --rm -v "${PWD}/outputs/run/2d:/work" studio-rhubarb:local /work/voices /work/visemes
& $node scripts/render-lipsync-scenes.mjs
& $node src/cli.mjs qc-lipsync --manifest outputs/lipsync-2d/minh-dialogue/manifest.json --video outputs/lipsync-2d/minh-dialogue/scene.mp4 --visemes outputs/lipsync-2d/visemes --out outputs/run/2d/lipsync-qc
```

### 2.5. Nhập tệp MP4 AI đã có quyền sử dụng (`P0B-01` — `--provider ai`)

Ngay khi có tệp MP4 AI hợp lệ (ví dụ `approved-ai-clip.mp4`), chạy quy trình 4 bước dưới đây để hoàn tất vòng nghiệm thu `P0B-01` trên cả CLI lẫn OpenMotion Studio mà không cần gọi API sinh video từ máy chủ:

```powershell
& $node scripts/stage-clip.mjs --input path/to/approved-ai-clip.mp4 --out outputs/providers/ai-source --id ai-sample --provider ai --generator "Tên-Mô-Hình-AI" --source "Nguồn tạo và ngày xuất" --license "Quyền sử dụng đã xác nhận"
& $node src/cli.mjs build --manifest outputs/providers/ai-source/manifest.json --out outputs/providers/ai
& $node src/cli.mjs render --out outputs/providers/ai
$env:STUDIO_LOCAL_ORIGIN = 'http://127.0.0.1:45173'
& $node tests/clip-studio.mjs outputs/providers/ai outputs/providers/studio-ai
```

- **Tùy chọn nối với dịch vụ cục bộ `FlowKit` (`P3-02`, opt-in)**: Khi chạy dịch vụ FlowKit trên `http://127.0.0.1:8100`, tạo tệp bàn giao UI rồi nối tự động từ `jobId` thật do bạn tạo trên giao diện FlowKit/Flow UI:
  ```powershell
  & $node src/cli.mjs flowkit --action handoff --base-url http://127.0.0.1:8100 --out outputs/run/flowkit-handoff.json
  & $node src/cli.mjs flowkit --action resume --base-url http://127.0.0.1:8100 --job-id <REAL_FLOWKIT_JOB_ID> --approved-output-dir outputs/flowkit-live-state/output --out outputs/run/flowkit-source --build-out outputs/run/flowkit-clip --id flowkit-clip
  ```

---

## 3. Danh mục 7 bước nâng dự án từ `synthetic` lên `production`

```mermaid
flowchart LR
    S1["1. Thay SVG thử bằng\nPNG/MP4 thật đã duyệt"] --> S2["2. Đính kèm tệp giấy phép\nfont TTF & MODEL_CARD"]
    S2 --> S3["3. Khai báo generator\n(nếu provider='ai')"]
    S3 --> S4["4. Nâng mode='production'\nvà approval='approved'"]
    S4 --> S5["5. Chạy validate, build,\nrender và bộ QC tương ứng"]
    S5 --> S6["6. Duyệt trên OpenMotion\nStudio cùng revision"]
    S6 --> S7["7. Ký channelApproval\ntheo từng kênh đích"]
```

1. **Tài sản hình ảnh thật**: Ở `mode: "production"`, mẫu `polo` từ chối tệp `.svg` minh họa; `background` phải là `.png` đúng kích thước khung và `foreground` phải là `.png` có kênh alpha sạch.
2. **Hồ sơ bản quyền đính kèm**: Mọi font chữ phải là `.ttf` có `provenance.licenseFile` hợp lệ và chứa đủ glyph tiếng Việt của văn bản xuất; nếu dùng giọng đọc `vi_VN-vais1000-medium`, lưu kèm `MODEL_CARD.txt` để ghi công `CC BY 4.0`.
3. **Truy xuất nguồn AI**: Mọi tài sản video có `provenance.provider === "ai"` bắt buộc có trường `provenance.generator` khác rỗng.
4. **Đồng bộ cờ phê duyệt**: Đặt `mode: "production"`, `manifest.approval: "approved"`, `scene.approval: "approved"` (hoặc toàn bộ `scenes[*].approval: "approved"`) và `100%` phần tử trong `assets[*].approval: "approved"`.
5. **Vượt qua trọn bộ cổng QC kỹ thuật**: Chạy `qc` / `qc-color` / `qc-character` / `qc-lipsync` / `check-narration.mjs` tùy loại mẫu; kiểm tra `resolutionAudit` trong `render-report.json` để đảm bảo không phóng raster độ phân giải thấp lên `4K` ngoài ý muốn.
6. **Khóa Revision trong OpenMotion Studio**: Nhập `project.zip` vào Studio, rà soát thị giác/âm thanh và chỉ xuất bản từ đúng `revision` đã duyệt.
7. **Phê duyệt tường minh theo từng kênh**: Truyền hồ sơ `channelApproval` (`{ approved: true, channel, approvedBy }`) cho đúng kênh đích trong `evaluateChannelPublish()` ([OPERATIONS.md](./OPERATIONS.md)) trước khi xuất tệp đăng tải thủ công.
