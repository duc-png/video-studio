# Kiểm thử

## Kết quả P0-A

| Phép kiểm | Kết quả | Bằng chứng |
| --- | --- | --- |
| Git, điểm vào, phiên bản, giấy phép | Đạt phần khảo sát tĩnh. Sáu checkout sạch. | [Kiến trúc](ARCHITECTURE.md#sáu-checkout-và-trách-nhiệm) |
| ZIP native cấp trình đọc | Đạt với ZIP có `/`. Bốn tệp khớp nguồn từng byte. | [Lệnh tái hiện](#kiểm-trình-đọc-zip) |
| ZIP tạo bằng `Compress-Archive` | Gói bị từ chối như kỳ vọng khi công cụ tạo tên `compositions\left-card.html` và `compositions\right-card.html`. | `readProjectZip` báo `INVALID_PROJECT_ARCHIVE`. Dùng trình ghi ZIP hỗ trợ tên tương đối phân cách bằng `/` và giữ ca này làm kiểm thử hồi quy. |
| Runtime và lint native | Đạt với Node 26.11.1, Chromium 156.0.8078.47, FFmpeg/ffprobe 9.0.2. Lint baseline và cả hai mẫu polo đạt. | [Lint baseline](../outputs/baseline/lint.json) · [Bản A](../outputs/polo/variant-a/render-report.json) · [Bản B](../outputs/polo/variant-b/render-report.json) |
| Test CLI và manifest | Đạt 3/3. | `& $node --test tests/polo.test.mjs` kiểm schema, CTA mặc định, glyph, đường dẫn, hash sai, asset chưa duyệt, thư mục đầu ra có sẵn và ZIP native. |
| Render local | Đạt. Baseline 960 × 540, 150 khung trong 5 giây. Hai bản polo 1080 × 1920, 300 khung trong 10 giây. Cả ba 30 fps, H.264 yuv420p, không có audio. | [Probe baseline](../outputs/baseline/probe.json) · [Bản A](../outputs/polo/variant-a/render-report.json) · [Bản B](../outputs/polo/variant-b/render-report.json) |
| So khung hình và kiểm thị giác polo | Đạt ở 9 khung mỗi bản. Sai khác ngoài mặt nạ nền và giữa hai bản ngoài vùng chữ đều bằng 0. So lại với frame giải mã từ MP4. Đã xem dấu tiếng Việt, viền áo, cổ áo, nút, tem, đường may và khung hình mẫu. | [Báo cáo QC](../outputs/polo/qc/qc-report.json) · [Khung A](../outputs/polo/qc/a-encoded-08.png) · [Khung B](../outputs/polo/qc/b-encoded-08.png) |
| OpenMotion Studio loopback | Đạt với baseline, A và B. ZIP lỗi bị từ chối, retry cùng ID trả về cùng dự án, baseline xuất ZIP rồi nhập vòng hai. Cả ba preview được tại ba mốc, xuất lại ZIP/MP4 từ cùng revision và xác nhận được nội dung đã sửa khi mở lại. Đã khôi phục chữ gốc. | [Báo cáo baseline](../outputs/studio/baseline/report.json) · [Bản A](../outputs/studio/variant-a/report.json) · [Bản B](../outputs/studio/variant-b/report.json) |
| Đối chiếu MP4 của Studio và CLI | Kiểm SSIM toàn clip đạt 0,9926 với baseline, 0,9911 với mỗi biến thể polo. Đã đối chiếu chữ, viền áo và bố cục hiển thị. | [SSIM](../outputs/studio/ssim.json) · [Preview A](../outputs/studio/variant-a/preview-9.9.png) · [Preview B sau sửa thử](../outputs/studio/variant-b/edited-9.9.png) |

## Kiểm tra cục bộ đã chạy

Chạy từ thư mục gốc `E:\Video_technology_pool` trong PowerShell. Git trong sandbox dùng tài khoản khác chủ checkout, vì vậy dùng tham số `safe.directory` cho từng lệnh. `--no-optional-locks` tránh ghi index để làm mới cache trạng thái.

```powershell
$repos = @('openmotion', 'hyperframes', 'GSAP', 'lemo-opuscar-anime/lemo-opuscar', 'flowkit/flowkit', 'mcp-for-blender')
foreach ($repo in $repos) {
  $repoPath = (Resolve-Path -LiteralPath $repo).Path.Replace('\', '/')
  git --no-optional-locks -c "safe.directory=$repoPath" -C $repo log -1 --format='%H %D'
  git --no-optional-locks -c "safe.directory=$repoPath" -C $repo remote get-url origin
  git --no-optional-locks -c "safe.directory=$repoPath" -C $repo status --porcelain=v1 --untracked-files=all
}
```

### Kiểm trình đọc ZIP

Lệnh chỉ dùng fixture đã có trong OpenMotion. Nó tạo hai gói tạm rồi dọn cả hai sau khi đối chiếu. Node 26.13.1 trên máy này chạy được import TypeScript dùng tính năng có sẵn của Node.

```powershell
$ErrorActionPreference = 'Stop'
$env:STUDIO_BASELINE_FIXTURE = (Resolve-Path -LiteralPath 'openmotion/studio/tests/e2e/fixtures/webmcp-edit-loop').Path
$env:STUDIO_BASELINE_ZIP = Join-Path ([IO.Path]::GetTempPath()) ("studio-audit-" + [guid]::NewGuid() + ".zip")
$env:STUDIO_WINDOWS_ZIP = Join-Path ([IO.Path]::GetTempPath()) ("studio-audit-windows-" + [guid]::NewGuid() + ".zip")
$entries = @('index.html', 'hyperframes.json', 'compositions/left-card.html', 'compositions/right-card.html')
try {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::Open($env:STUDIO_BASELINE_ZIP, 'Create')
  try {
    foreach ($entry in $entries) {
      [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $env:STUDIO_BASELINE_FIXTURE $entry), $entry)
    }
  } finally { $zip.Dispose() }
  Compress-Archive -Path (Join-Path $env:STUDIO_BASELINE_FIXTURE '*') -DestinationPath $env:STUDIO_WINDOWS_ZIP
  $windowsZip = [IO.Compression.ZipFile]::OpenRead($env:STUDIO_WINDOWS_ZIP)
  try { $windowsZip.Entries | Select-Object -ExpandProperty FullName } finally { $windowsZip.Dispose() }
  @'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readProjectZip } from './openmotion/shared/project-zip.ts';
const entries = readProjectZip(readFileSync(process.env.STUDIO_BASELINE_ZIP));
assert.equal(entries.size, 4);
for (const [name, bytes] of entries) {
  assert.deepEqual(bytes, readFileSync(join(process.env.STUDIO_BASELINE_FIXTURE, name)));
}
assert.match(entries.get('index.html').toString(), /data-composition-id="webmcp-edit-loop"/);
assert.throws(() => readProjectZip(readFileSync(process.env.STUDIO_WINDOWS_ZIP)), /INVALID_PROJECT_ARCHIVE/);
console.log('PASS: 4/4 files round-trip byte-for-byte; Windows Compress-Archive output with backslashes rejected.');
'@ | node --input-type=module -
  if ($LASTEXITCODE -ne 0) { throw "Node ZIP check failed with exit code $LASTEXITCODE" }
} finally {
  Remove-Item -LiteralPath $env:STUDIO_BASELINE_ZIP,$env:STUDIO_WINDOWS_ZIP -ErrorAction SilentlyContinue
  Remove-Item Env:STUDIO_BASELINE_FIXTURE,Env:STUDIO_BASELINE_ZIP,Env:STUDIO_WINDOWS_ZIP -ErrorAction SilentlyContinue
}
```

Trên bản PowerShell tạo ZIP với `/` sẵn, cập nhật kỳ vọng của ca `Compress-Archive` theo tên mục in ra. Gói lỗi cần giữ trong test tự động của dự án bằng cách tạo có chủ đích một đường dẫn không hợp lệ.

## Lệnh nghiệm thu cục bộ

Chuẩn bị runtime Windows theo [README](../README.md#chạy-cục-bộ). Lệnh baseline dưới đây dùng OpenMotion đúng checkout, dependency cài ở thư mục riêng và tệp thực thi đúng pin. Các cờ render lấy từ `buildRenderExportArgs` và entry CLI trong lockfile. [Lệnh render của OpenMotion](../../openmotion/src/workers/render-operations.ts) · [Kiểm lint](../../openmotion/scripts/lint-project.mjs)

```powershell
$runtime = (Resolve-Path -LiteralPath 'video-studio/.runtime/openmotion').Path
$tools = (Resolve-Path -LiteralPath 'video-studio/.runtime/tools').Path
$node = Join-Path $tools 'node/node-v26.11.1-win-x64/node.exe'
$env:HYPERFRAMES_BROWSER_PATH = Join-Path $tools 'browser/chrome-headless-shell-win64/chrome-headless-shell.exe'
$env:PRODUCER_HEADLESS_SHELL_PATH = $env:HYPERFRAMES_BROWSER_PATH
$env:HYPERFRAMES_FFMPEG_PATH = Join-Path $tools 'media/ffmpeg-9.0.2-essentials_build/bin/ffmpeg.exe'
$env:HYPERFRAMES_FFPROBE_PATH = Join-Path $tools 'media/ffmpeg-9.0.2-essentials_build/bin/ffprobe.exe'
$env:HYPERFRAMES_NO_TELEMETRY = '1'
$env:Path = (Split-Path $env:HYPERFRAMES_FFMPEG_PATH) + ';' + $env:Path
$fixture = (Resolve-Path -LiteralPath 'openmotion/studio/tests/e2e/fixtures/webmcp-edit-loop').Path
$baseline = (New-Item -ItemType Directory -Force -Path 'video-studio/outputs/baseline').FullName
$workingCopy = (New-Item -ItemType Directory -Force -Path (Join-Path $baseline ([guid]::NewGuid().ToString()))).FullName
Copy-Item -Path (Join-Path $fixture '*') -Destination $workingCopy -Recurse
& $node 'openmotion/scripts/lint-project.mjs' $runtime $workingCopy
if ($LASTEXITCODE -ne 0) { throw 'Baseline lint failed.' }
Push-Location $workingCopy
try {
  & $node (Join-Path $runtime 'node_modules/hyperframes/bin/hyperframes.mjs') render . --output baseline.mp4 --format mp4 --fps 30 --workers 2
  if ($LASTEXITCODE -ne 0) { throw 'Baseline render failed.' }
  & $env:HYPERFRAMES_FFPROBE_PATH -v error -count_frames -show_streams -show_format -of json baseline.mp4
  if ($LASTEXITCODE -ne 0) { throw 'Baseline probe failed.' }
} finally { Pop-Location }
```

Phép thử cho hình 960 × 540, 5 giây và 30 fps. Hai cảnh con nằm trên hai track và xuất cùng thời điểm. Lượt khảo sát ban đầu dừng ở dependency chưa cài. Kiểm thử chính thức ở P0-A chạy qua CLI và FFmpeg/ffprobe thay cho việc diễn giải lần chạy upstream bị chặn ở lượt khảo sát.

### OpenMotion Studio

Stack nghiệm thu có tên `studio-p0a` và chạy tại `127.0.0.1:45173`. Hai image container ban đầu thiếu `libvips-cpp.so.8.18.7`. Lớp bổ sung [studio-libvips.Dockerfile](../scripts/studio-libvips.Dockerfile) cài đúng artifact `@img/sharp-libvips-linux-x64` từ lockfile và thử nạp Sharp trong quá trình dựng image. Compose tiếp tục dùng API và worker OpenMotion từ checkout.

Từ `video-studio/`, dựng image gốc và hai image đã bổ sung thư viện. Những cổng dưới đây dành cho stack kiểm thử, tất cả cổng công bố chỉ nghe ở loopback.

```powershell
$env:OPENMOTION_PORT = '45173'
$env:APP_PUBLIC_ORIGIN = 'http://127.0.0.1:45173'
$env:POSTGRES_PORT = '45432'
$env:S3_API_PORT = '45900'
$env:S3_CONSOLE_PORT = '45901'
$env:S3_PUBLIC_ENDPOINT = 'http://127.0.0.1:45900'
$env:CATALOG_SYNC_FETCH_REMOTE = 'false'
$env:AUTH_MODE = 'dev'
$env:MODEL_GATEWAY_MODE = 'mock'
$env:OPENMOTION_TRACKING_ENABLED = '0'
$env:OPENMOTION_API_IMAGE = 'studio-p0a-api:local'
$env:OPENMOTION_CATALOG_SYNC_IMAGE = 'studio-p0a-catalog:local'
$env:OPENMOTION_WORKER_RENDER_IMAGE = 'studio-p0a-render:local'
$compose = @('--context','desktop-linux','compose','--project-name','studio-p0a','-f','../openmotion/deploy/docker-compose.yml')
docker @compose build api catalog-sync worker-render
foreach ($service in @('api', 'render')) {
  docker --context desktop-linux build --build-arg "BASE=studio-p0a-${service}:local" --tag "studio-p0a-${service}:libvips" --file scripts/studio-libvips.Dockerfile scripts
  if ($LASTEXITCODE -ne 0) { throw 'Studio image build failed.' }
}
$env:OPENMOTION_API_IMAGE = 'studio-p0a-api:libvips'
$env:OPENMOTION_WORKER_RENDER_IMAGE = 'studio-p0a-render:libvips'
docker @compose up -d --no-build api worker-render
curl.exe --fail --silent --show-error http://127.0.0.1:45173/api/health
```

1. Dùng ZIP native của baseline đã qua trình đọc, có `index.html`, `hyperframes.json` và cả hai composition con. Thao tác trong Studio tương thích tại loopback. Nếu cần tự chạy Studio, tham khảo Compose của checkout trên bản sao riêng với `AUTH_MODE=dev` và `MODEL_GATEWAY_MODE=mock`. [Hướng dẫn Compose](../../openmotion/deploy/README.md)
2. Chọn **All projects → Import projects → mở bản sao**. Kiểm cả hai track có thể truy cập, preview tại đầu, giữa và sát cuối. Thử một ZIP không hợp lệ và xác nhận không tạo dự án.
3. Sửa một lớp chữ ở bản sao và lưu. Mở lại, tua đến đúng mốc và so sánh với bản gốc. Xuất lại ZIP chỉnh sửa được qua **Export project** rồi nhập vòng hai để kiểm source và media. Ghi hành vi và revision đã xuất.
4. Qua **Export** hoặc `openmotion_export_request`, render cùng revision đã xem, mở MP4 và đối chiếu ở các mốc. Lưu log/trạng thái và báo cáo ffprobe. Ghi riêng bằng chứng nếu dùng tùy chọn xuất trực tiếp trong browser. Khi chỉ đường render CLI đạt, giữ import/preview/export của OpenMotion ở trạng thái chưa xác minh.

Smoke test sử dụng bridge chính thức để import, thử lại cùng `requestId`, xem trước trong Studio qua Chromium, xuất lại ZIP, render và sửa văn bản. Chạy từ `video-studio/` với thư mục kết quả mới. [Mã kiểm thử Studio](../tests/studio-smoke.mjs)

```powershell
$env:STUDIO_LOCAL_ORIGIN = 'http://127.0.0.1:45173'
& '.runtime/tools/node/node-v26.11.1-win-x64/node.exe' tests/studio-smoke.mjs outputs/studio-repro
```

### Hai biến thể polo

- **Manifest và tài sản.** Kiểm phiên bản, ID, thời lượng/timing, đường dẫn an toàn, SHA-256, phê duyệt và nguồn gốc. Đối chiếu manifest A/B để chỉ hook/CTA thay đổi trong nội dung, cho phép các trường định danh bản xuất tương ứng. Kiểm asset nguồn theo phiên bản và SHA-256 ở cả hai. Kiểm riêng khả năng đổi chữ rồi lưu trong Studio.
- **Nền và khung hình.** Lấy PNG không mất dữ liệu trực tiếp từ composition trước encode. So với nền sạch ở cùng tọa độ, kích thước và đường chuyển màu. Lấy mẫu đề xuất ở frame 0, 30, 150, 240 và 299, cộng mốc xuất hiện và biến mất của chữ. Mặt nạ là hợp vùng alpha/biên khử răng cưa của tiền cảnh, hook và CTA trong A/B, gồm hiệu ứng hợp lệ thuộc các lớp đó. Đếm pixel khác biệt ngoài mặt nạ, yêu cầu bằng 0 và lưu bản đồ sai khác nếu lỗi. Bóng di chuyển trên nền là lỗi. Kiểm A/B trực tiếp với nhau để phát hiện lệch nền chung.
- **Khung polo và màu.** Duyệt đầu, cổ lộ, biên cắt và viền áo ở frame mẫu lẫn khi phát. So với master về cổ áo, nút, logo, tem, đường may, màu và vân. Khi thêm đổi màu, so master và biến thể trong dữ liệu lossless, yêu cầu pixel ngoài vùng đổi màu giống nhau và duyệt chi tiết sau encode.
- **Chữ và phát video.** Kiểm font local đã nạp, không rơi về font dự phòng, dấu trong `ĐẶT NGAY` và phần hook dài vẫn đủ chỗ, đọc rõ trên video dọc. Kiểm biên clipping, lớp chữ, mép cắt tiền cảnh, và khung hình tương ứng giữa Studio và MP4.
- **Thông số.** Với từng MP4, kiểm video H.264/yuv420p, 1080 × 1920, FPS `30/1`, `nb_read_frames=300`, thời lượng 10 giây, không có stream audio ở cấu hình mặc định. Giải mã đầy đủ và thử seek ở đầu, giữa và cuối. Lấy kết quả từ tệp đã xuất.

Chạy lệnh sau khi có hai tệp đầu ra, từ gốc workspace trong PowerShell.

```powershell
foreach ($variant in @('variant-a', 'variant-b')) {
  $mp4 = "video-studio/outputs/polo/$variant/polo.mp4"
  ffprobe -v error -count_frames -show_entries 'stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate,avg_frame_rate,nb_read_frames,duration:format=duration' -of json $mp4
  if ($LASTEXITCODE -ne 0) { throw "ffprobe failed for $mp4" }
  ffmpeg -v error -xerror -i $mp4 -f null -
  if ($LASTEXITCODE -ne 0) { throw "Decoding failed for $mp4" }
}
```

## Nguồn cảnh Lemo và MP4 cục bộ

**Khoảng lặng** là cảnh 2D vẽ bằng mã của dự án, dùng `core/lib.js` và `core/render/video.mjs` của Lemo-Opuscar từ checkout đã kiểm kê. Chọn cảnh tự viết để luồng thử chỉ cần mã MIT của renderer và thư viện tiện ích, không cần tư liệu, font, âm thanh và prompt của demo upstream. MP4 nguồn 1280 × 720, 30 fps, 120 khung, 4 giây, im lặng. Composition OpenMotion giữ nguyên các byte nguồn và đặt clip dài 84 khung ở khung 15, bắt đầu đọc từ khung 12 của nguồn. [Mã cảnh](../fixtures/lemo/index.html) · [Giấy phép Lemo](../../lemo-opuscar-anime/lemo-opuscar/LICENSE) · [Probe nguồn](../outputs/providers/lemo-source/probe.json)

Chạy từ `video-studio/` trên PowerShell với runtime P0-A đã cài. Sao hai manifest gói của Lemo vào thư mục runtime riêng để cài đúng hai gói trong lockfile. Bước render lấy lại mã renderer từ checkout và dùng Chromium/FFmpeg sẵn có.

```powershell
$node = (Resolve-Path -LiteralPath '.runtime/tools/node/node-v26.11.1-win-x64/node.exe').Path
$npm = Join-Path (Split-Path $node) 'npm.cmd'
$lemo = '../lemo-opuscar-anime/lemo-opuscar'
$lemoRuntime = (New-Item -ItemType Directory -Force -Path '.runtime/lemo').FullName
Copy-Item -LiteralPath "$lemo/package.json","$lemo/package-lock.json" -Destination $lemoRuntime
& $npm --prefix $lemoRuntime ci --omit=dev --no-audit --no-fund --cache .runtime/npm-cache
& $node scripts/render-lemo-scene.mjs outputs/repro/lemo-source
& $node src/cli.mjs build --manifest outputs/repro/lemo-source/manifest.json --out outputs/repro/lemo
& $node src/cli.mjs render --out outputs/repro/lemo
& $node --test tests/polo.test.mjs tests/clip.test.mjs
```

Kết quả cục bộ đạt cho cả Lemo và baseline. Test `clip.test.mjs` tạo MP4 24 fps có âm thanh, xác nhận chuẩn hóa 30 fps im lặng, nguồn nguyên byte, điểm cắt đúng và từ chối cắt vượt độ dài. [Render Lemo](../outputs/providers/lemo/render-report.json) · [Render clip local](../outputs/providers/local/render-report.json)

Nghiệm thu Studio sử dụng API chính thức để import ZIP, cắt đoạn, đổi vị trí, đọc lại thời gian ở player, rồi xuất ZIP và MP4. Dùng các biến môi trường Compose phần trên để khởi động stack loopback với file bổ sung bật `TEXT_PATCH_WRITES`. Bài thử tải CLI chuẩn bị bản vá từ chính Studio và đối chiếu SHA-256 trước khi chạy. [Cấu hình lưu chỉnh sửa](../scripts/studio-text-edits.yml)

```powershell
docker @compose -f scripts/studio-text-edits.yml up -d --no-build api worker-render
& $node tests/clip-studio.mjs outputs/providers/lemo outputs/repro/studio-lemo
& $node tests/clip-studio.mjs outputs/providers/local outputs/repro/studio-local
```

Studio đã xác minh cảnh Lemo được cắt từ 2,8 xuống 2,6 giây, chuyển từ giây 0,5 sang 0,6 trên timeline và đổi điểm đọc nguồn từ 0,4 sang 0,6 giây. Với MP4 baseline, Studio cắt từ 5 xuống 4,8 giây và đặt ở giây 0,1. Sai lệch thời điểm nguồn đo ở browser dưới một khung tại cả hai phép đo mỗi clip. Sau khi chỉnh sửa, hai ZIP xuất lại vẫn mang đúng hash tài sản đầu vào. Clip xuất rộng 1280 × 720 trong 4 giây cho Lemo và 960 × 540 trong 5 giây cho baseline, đều 30 fps và im lặng. [Báo cáo Lemo](../outputs/providers/studio-lemo/report.json) · [Báo cáo local](../outputs/providers/studio-local/report.json)

### Trạng thái 6 bước nghiệm thu đầu-cuối nhánh AI MP4 (P0B-01)

Trong đợt rà soát chốt `P0B-01`, dự án chưa nhận được đường dẫn tệp MP4 AI thực tế (`<LOCAL_AI_MP4_PATH>`) lẫn tên mô hình tạo (`<GENERATOR_NAME>`), đồng thời rà soát toàn bộ `video-studio/fixtures/` và `video-studio/outputs/` xác nhận chưa có fixture MP4 nào mang hồ sơ nguồn gốc AI đã được chứng thực. Theo đúng quy tắc nghiệm thu (không dùng clip tổng hợp giả lập để thay thế và không đóng task dựa trên các bản xuất `lemo`/`local` trước đó), dự án đã thực thi toàn bộ các phép kiểm nền không cần clip AI và ghi nhận riêng trạng thái của 6 phép kiểm bắt buộc:

- **Các phép kiểm nền không cần clip AI (Đã chạy và Đạt)**:
  1. **Trạng thái Git & bảo toàn workspace**: `git --no-optional-locks -c "safe.directory=..." -C <repo> status --porcelain=v1 --untracked-files=all` trả về rỗng trên cả 6 kho upstream (`openmotion`, `hyperframes` kèm Git LFS, `GSAP`, `lemo-opuscar-anime/lemo-opuscar`, `flowkit/flowkit`, `mcp-for-blender`); thư mục `video-studio/` không khởi tạo Git riêng và giữ nguyên toàn bộ tạo tác hiện có.
  2. **Tham số CLI thực tế & test đơn vị hợp đồng `--provider ai`**: Kiểm tra mã nguồn [scripts/stage-clip.mjs](../scripts/stage-clip.mjs) xác nhận đúng tập cờ được hỗ trợ (`--input`, `--out`, `--id`, `--source`, `--license`, `--provider local|ai`, `--generator`, `--credit`). Chạy `& '.runtime/tools/node/node-v26.11.1-win-x64/node.exe' --test tests/clip.test.mjs tests/p2-upgrades.test.mjs` đạt `4/4` (xác nhận ghi `provenance.provider = "ai"`, `provenance.generator` và chặn `mode = "production"` nếu thiếu `provenance.generator`; bài test này dùng clip mẫu nội bộ nên chỉ chứng minh hợp đồng mã, không thay thế nghiệm thu đầu-cuối).
  3. **Trình đọc ZIP chuẩn `/` và linter OpenMotion**: Chạy `readProjectZip` (`../openmotion/shared/project-zip.ts`) trên [outputs/providers/lemo/project.zip](../outputs/providers/lemo/project.zip) cùng [outputs/providers/local/project.zip](../outputs/providers/local/project.zip) khớp đủ 4 mục (`index.html`, `hyperframes.json`, `assets/source.mp4`, `assets/credits.txt`); chạy `& '.runtime/tools/node/node-v26.11.1-win-x64/node.exe' ../openmotion/scripts/lint-project.mjs .runtime/openmotion outputs/providers/lemo/project` đạt `{"ok":true,"errorCount":0,"warningCount":0,"infoCount":0}`.
  4. **Trạng thái sống thực tế của OpenMotion Studio**: Chạy `curl.exe --max-time 3 --fail --silent --show-error http://127.0.0.1:45173/api/health` trả về `{"ok":true,"status":"ready","checks":{"postgres":true,"redis":true,"storage":true}}`; kiểm tra biến môi trường container `studio-p0a-api-1` xác nhận `TEXT_PATCH_WRITES=true`, `AUTH_MODE=dev`, `MODEL_GATEWAY_MODE=mock`.

| STT | Phép kiểm bắt buộc (`P0B-01` — `provider="ai"`) | Lệnh hoặc thao tác OpenMotion Studio thực tế | Đường dẫn tạo tác mục tiêu | Kết quả thực tế |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Nhập tệp (`Ingest`)** | `& $node scripts/stage-clip.mjs --input <LOCAL_AI_MP4_PATH> --out outputs/providers/ai-source --id ai-sample --provider ai --generator <GENERATOR_NAME> --source "<nguồn>" --license "<quyền dùng>"` (giải mã đầu vào bằng `ffprobe`/FFmpeg, chuẩn hóa H.264 `yuv420p` `30 fps` im lặng hoặc giữ nguyên byte, ghi `provenance.generator` và `sourceSha256`) | `outputs/providers/ai-source/source.mp4`, `outputs/providers/ai-source/manifest.json`, `outputs/providers/ai-source/probe.json` | **Chưa xác minh (Bị chặn)** — thiếu `<LOCAL_AI_MP4_PATH>` và `<GENERATOR_NAME>` thực tế. |
| 2 | **Kiểm định gói ZIP (`ZIP validation`)** | `& $node src/cli.mjs build --manifest outputs/providers/ai-source/manifest.json --out outputs/providers/ai`; kiểm `readProjectZip` (`../openmotion/shared/project-zip.ts`) và `& $node ../openmotion/scripts/lint-project.mjs .runtime/openmotion outputs/providers/ai/project` (hoặc `& $node src/cli.mjs render --out outputs/providers/ai`) | `outputs/providers/ai/project.zip`, `outputs/providers/ai/manifest.json`, `outputs/providers/ai/render-report.json` | **Chưa xác minh (Bị chặn bởi bước 1)** — lưu ý kết quả lint hoặc render HyperFrames độc lập không chứng minh được khả năng import hay phát thử trong Studio. |
| 3 | **Nhập vào OpenMotion Studio (`Studio import`)** | Trong Studio (`http://127.0.0.1:45173`) chọn **All projects → Import projects** với `outputs/providers/ai/project.zip`, hoặc chạy `& $node tests/clip-studio.mjs outputs/providers/ai outputs/providers/studio-ai` (`POST /motion-api/project-archives/import` + `openmotion_get_project`) | `projectId` và bản lưu gói nhập trong `outputs/providers/studio-ai/report.json` | **Chưa xác minh (Bị chặn bởi bước 1)** — Studio đang chạy `ready` tại `http://127.0.0.1:45173`, chờ gói `outputs/providers/ai/project.zip`. |
| 4 | **Phát thử & chỉnh sửa trên timeline Studio (`Studio playback and timeline editability`)** | Mở `http://127.0.0.1:45173/?project=<projectId>&embed=1`, tua `hyperframes-player`, xác nhận mục `<video id="scene-video">` trên `data-track-index="1"` giải mã đúng `currentTime`, thực thi `trimClips` + `moveClips` qua `openmotion_edit_project` và xuất lại ZIP chỉnh sửa được | `outputs/providers/studio-ai/import-preview.png`, `outputs/providers/studio-ai/edited-preview.png`, `outputs/providers/studio-ai/studio.zip` | **Chưa xác minh (Bị chặn bởi bước 1)**. |
| 5 | **Xuất MP4 từ dự án đã nhập trong Studio (`MP4 export`)** | Nhấn **Export** trong Studio hoặc gọi `openmotion_export_request` trên đúng `revision` đã kiểm trong `tests/clip-studio.mjs` | `outputs/providers/studio-ai/studio.mp4` | **Chưa xác minh (Bị chặn bởi bước 1)**. |
| 6 | **Hậu kiểm đầu ra (`Output inspection`)** | Chạy `ffprobe -v error -count_frames -show_streams -show_format -of json outputs/providers/studio-ai/studio.mp4` và `ffmpeg -v error -xerror -i outputs/providers/studio-ai/studio.mp4 -f null -`; đối chiếu `width`, `height`, `r_frame_rate` (`30/1`), `duration` với `outputs/providers/ai/manifest.json` và kiểm tra thị giác khung hình xuất | Trường `proof.streams` / `proof.format` trong `outputs/providers/studio-ai/report.json` và khung ảnh đối chiếu | **Chưa xác minh (Bị chặn bởi bước 1)**. |

## Director, lời đọc và phụ đề tiếng Việt

Brief mẫu [quiet-water.json](../fixtures/director/quiet-water.json) tạo storyboard 3 cảnh tiếng Việt qua `src/cli.mjs plan` (hoặc xuất payload schema cho LLM qua `src/cli.mjs director-request`). Do bản thực thi `espeak-ng.exe` giải nén từ MSI trên Windows dừng với mã `-1073741819`, bước tổng hợp giọng thử nghiệm chạy `espeak-ng` trong image cục bộ `studio-espeak:local` ([Dockerfile](../scripts/narration-espeak.Dockerfile), [script tổng hợp](../scripts/synthesize-espeak.mjs)) để sinh `shot-1.wav`..`shot-3.wav` và `voices.json`. `stage-narration.mjs` căn khung theo thời lượng từng câu (đệm 6 khung đầu/giữa và 12 khung cuối), chuẩn hóa `loudnorm` về `-16 LUFS` ở WAV PCM 16-bit mono 48 kHz, xuất `subtitles.srt` và lặp đoạn cảnh nền Lemo để phủ đủ 267 khung (8,9 giây).

```powershell
$node = (Resolve-Path -LiteralPath '.runtime/tools/node/node-v26.11.1-win-x64/node.exe').Path
& $node src/cli.mjs plan --brief fixtures/director/quiet-water.json --out outputs/repro/plan.json
docker --context desktop-linux build --tag studio-espeak:local --file scripts/narration-espeak.Dockerfile scripts
New-Item -ItemType Directory -Force -Path outputs/repro/voices | Out-Null
docker --context desktop-linux run --rm -v "${PWD}/outputs/repro:/work" studio-espeak:local /work/plan.json /work/voices
& $node scripts/stage-narration.mjs --plan outputs/repro/plan.json --visual outputs/providers/lemo-source/manifest.json --voices outputs/repro/voices --out outputs/repro/narration-source
& $node src/cli.mjs build --manifest outputs/repro/narration-source/manifest.json --out outputs/repro/quiet-water
& $node src/cli.mjs render --out outputs/repro/quiet-water
& $node scripts/check-narration.mjs --manifest outputs/repro/quiet-water/manifest.json --video outputs/repro/quiet-water/scene.mp4 --out outputs/repro/narration-qc --whisper
$env:STUDIO_LOCAL_ORIGIN = 'http://127.0.0.1:45173'
& $node tests/narration-studio.mjs outputs/narration/quiet-water outputs/repro/narration-studio
& $node --test tests/polo.test.mjs tests/clip.test.mjs tests/narration.test.mjs
```

Kết quả đã xác minh:

- **Âm lượng và đồng bộ cue.** MP4 cục bộ [scene.mp4](../outputs/narration/quiet-water/scene.mp4) đạt `-15,4 LUFS`, đỉnh thực `-1,93 dBTP`, `outsideCueFrames = 0`, số khung có tiếng nói ở ba cue lần lượt là `60/79`, `70/86` và `56/72`. `whisper.cpp 1.8.4` (`ggml-base-q5_1`, `vi`) tách đúng ba đoạn ứng với ba mốc cue; tỷ lệ sai từ (WER) là `0,7083` do giọng tổng hợp formant của `eSpeak NG` mang tính thử nghiệm kỹ thuật thay cho giọng thu tự nhiên. [Báo cáo QC âm thanh](../outputs/narration/qc/report.json) · [Kết quả Whisper](../outputs/narration/qc/whisper.json)
- **Kiểm thị giác phụ đề.** Đã trích ba khung giữa mỗi cue (frame 45, 134, 219) vào [frames-review.png](../outputs/narration/qc/frames-review.png). Font Inter ExtraBold cục bộ hiển thị đủ dấu tiếng Việt, căn giữa ở đáy khung, không tràn lề và không rơi về font dự phòng.
- **Nghiệm thu OpenMotion Studio.** `tests/narration-studio.mjs` xác nhận `openmotion_assets_use` (`caption_tracks` và `caption_export`) nhận diện track `narration-vi` với đủ 3 cue và xuất khớp SRT; preview Chromium tại giữa ba cue chỉ hiển thị đúng câu đang hoạt động; ZIP xuất lại giữ nguyên SHA-256 của `source.mp4`, `narration.wav` và `caption-font.ttf`. Bản `studio.mp4` do worker Linux (`Lavf59.27.100`) xuất có luồng video đúng `8,900000` giây (267 khung) và luồng AAC đệm biên khung ở `8,917000` giây (trong dung sai một khung `1/fps` của `inspectVideo`), đạt `-15,4 LUFS`, `-1,88 dBTP`, `0` khung âm thanh ngoài cue và `SSIM = 0,9954` so với MP4 CLI. Đã thử sửa phụ đề cue 3, xác nhận trên cả `caption_export` lẫn preview rồi khôi phục bản gốc. [Báo cáo Studio narration](../outputs/narration/studio/report.json) · [SRT xuất từ Studio](../outputs/narration/studio/exported.srt)

## Sản xuất theo lô, biến thể màu và dọc 4K

Cấu hình mẫu [polo-campaign.json](../fixtures/batch/polo-campaign.json) chạy 5 mục trên cùng nguồn tài sản đã duyệt: bản gốc Navy `1080 × 1920`, biến thể màu Emerald `1080 × 1920`, biến thể màu Emerald khung `4:5` (`1080 × 1350`) đổi hook/CTA (`MẶC ĐẸP MỖI NGÀY · CHỌN MẪU`), một bản trùng đầu vào với Navy `1080 × 1920` để kiểm chống trùng, và bản gốc Navy dọc 4K (`2160 × 3840`).

```powershell
$node = (Resolve-Path -LiteralPath '.runtime/tools/node/node-v26.11.1-win-x64/node.exe').Path
& $node src/cli.mjs batch --spec fixtures/batch/polo-campaign.json --out outputs/repro/polo-campaign
& $node src/cli.mjs qc-color --master outputs/repro/polo-campaign/items/master-navy-9x16 --variant outputs/repro/polo-campaign/items/emerald-9x16 --out outputs/repro/color-qc
& $node --test tests/polo.test.mjs tests/clip.test.mjs tests/narration.test.mjs tests/batch.test.mjs
```

Kết quả đã xác minh:

- **Lưu trạng thái, chống trùng, kiểm chi phí và retry cảnh lỗi.** `outputs/batch/polo-campaign/batch-report.json` ghi nhận 4 mục render (`attempts = 1` mỗi mục) và 1 mục `duplicate-navy-9x16` được đánh dấu `deduplicated` (`attempts = 0`, `reusedFromItemId = "master-navy-9x16"`, `incurredCostUsd = 0`). Test tự động `tests/batch.test.mjs` xác minh việc từ chối sớm khi có `estimatedUsd > 0` mà chưa bật `paidActionsApproved` hoặc `external: true` mà chưa bật `externalActionsApproved`, đồng thời mô phỏng lô 3 mục có 1 cảnh lỗi SHA-256 rồi chạy `--retry-failed` để xác nhận chỉ mục lỗi chạy lần 2 (`attempts = 2`), còn mục đã đạt giữ nguyên `attempts = 1` (`reusedCompleted`). [Báo cáo batch](../outputs/batch/polo-campaign/batch-report.json) · [Sổ trạng thái](../outputs/batch/polo-campaign/batch-state.json) · [Mã kiểm thử batch](../tests/batch.test.mjs)
- **Biến thể màu từ master và kiểm mặt nạ lossless.** `emerald-9x16` giữ nguyên từng byte tệp master `fixtures/polo/foreground.svg`, tạo phiên bản `v1-emerald` kèm `garment-mask-emerald.png` có khoét vùng bất biến của 3 nút, logo ngực và tem gấu áo. `qc-color` đối chiếu trên lớp tiền cảnh độc lập lẫn 9 khung lossless của composition (`18,66` triệu pixel): `outsideGarmentMaskDiff = 0`, `outsideBackground = 0`, `outsideAllowedRegion = 0`, `insideGarmentChanged = 528.007` pixel và sai số trung bình RGB giữa composition lossless với MP4 giải mã là `1,29–1,35` (< 8). Đã kiểm thị giác cả 4 bản trên cùng bảng đối chiếu. [Báo cáo QC màu](../outputs/batch/color-qc/color-qc-report.json) · [Ảnh đối chiếu 4 bản](../outputs/batch/review-grid.png)
- **Dọc 4K (`2160 × 3840`) và phân biệt chi tiết nguồn.** `master-navy-4k/polo.mp4` đạt lint OpenMotion, H.264 High@L5.1, `yuv420p`, `2160 × 3840`, `30/1` fps, `nb_read_frames = 300`, thời lượng `10,000000` giây, không có stream audio và giải mã toàn bộ không lỗi qua `ffmpeg -xerror`. Trường `resolutionAudit` trong báo cáo ghi rõ `outputResolution: 2160 × 3840`, tài sản nguồn có khung gốc `1080 × 1920`, `scaleRatio: 2 × 2` và phân loại `synthetic-vector-fixture` (nếu đầu vào là ảnh PNG `1080 × 1920`, hệ thống đánh dấu `upscaledRaster: true` và `upscaled-from-lower-source-detail` để tách biệt kích thước khung xuất với độ chi tiết thực của ảnh chụp). [Báo cáo render 4K](../outputs/batch/polo-campaign/items/master-navy-4k/render-report.json)

## Tập triết học, nhân vật 2D, cảnh 3D Blender và vận hành

Các hạng mục P1–P3 đã được tái hiện và nghiệm thu đầy đủ trên cả CLI lẫn OpenMotion Studio loopback:

```powershell
$node = (Resolve-Path -LiteralPath '.runtime/tools/node/node-v26.11.1-win-x64/node.exe').Path

# P1-01: Ghép tập triết học 3 cảnh, xuất MP4 và kiểm âm lượng + Whisper
& $node scripts/stage-episode.mjs --plan outputs/philosophy/plan.json --clips outputs/philosophy/scenes/scene-1/manifest.json,outputs/philosophy/scenes/scene-2/manifest.json,outputs/philosophy/scenes/scene-3/manifest.json --voices outputs/philosophy/voices --out outputs/repro/philosophy-source --id three-rhythms
& $node src/cli.mjs build --manifest outputs/repro/philosophy-source/manifest.json --out outputs/repro/three-rhythms
& $node src/cli.mjs render --out outputs/repro/three-rhythms
& $node scripts/check-narration.mjs --manifest outputs/repro/three-rhythms/manifest.json --video outputs/repro/three-rhythms/scene.mp4 --out outputs/repro/philosophy-qc --whisper

# P1-02: Render 2 cảnh nhân vật Minh 2D, kiểm nhất quán màu/tỷ lệ và ghép tập
& $node scripts/render-character-scenes.mjs
& $node src/cli.mjs qc-character --spec fixtures/animation-2d/character-minh.json --sheet fixtures/animation-2d/character-sheet.svg --first outputs/animation-2d/scenes/scene-1/manifest.json --second outputs/animation-2d/scenes/scene-2/manifest.json --out outputs/repro/character-qc

# P1-03 & P1-04: Dựng container Blender headless tách biệt, render 90 khung PNG, nhập clip và dựng quảng cáo gia dụng 3D 5 track
docker --context desktop-linux build -t studio-blender:local -f scripts/blender-render.Dockerfile scripts
docker --context desktop-linux run --rm -v "${PWD}/outputs/repro/blender:/work" studio-blender:local --out /work/frames --frames 90 --samples 16
& $node scripts/stage-sequence.mjs --frames outputs/repro/blender/frames --out outputs/repro/blender/source --id ceramic-turntable --fps 30
& $node src/cli.mjs build --manifest outputs/repro/blender/source/manifest.json --out outputs/repro/blender/ceramic-turntable
& $node src/cli.mjs render --out outputs/repro/blender/ceramic-turntable
& $node scripts/stage-product-3d.mjs --clip outputs/repro/blender/source/manifest.json --out outputs/repro/home-goods/source --id celadon-promo
& $node src/cli.mjs build --manifest outputs/repro/home-goods/source/manifest.json --out outputs/repro/home-goods/celadon-promo
& $node src/cli.mjs render --out outputs/repro/home-goods/celadon-promo

# P2-02 & P2-03: Dựng container Piper Neural TTS + Rhubarb Lip Sync, tổng hợp thoại và kiểm định khẩu hình 2D
docker --context desktop-linux build -t studio-piper:local -f scripts/narration-piper.Dockerfile scripts
docker --context desktop-linux build -t studio-rhubarb:local -f scripts/lipsync-rhubarb.Dockerfile scripts
New-Item -ItemType Directory -Force outputs/repro/lipsync/voices,outputs/repro/lipsync/visemes | Out-Null
& $node src/cli.mjs plan --brief fixtures/lipsync-2d/brief.json --draft fixtures/lipsync-2d/draft.json --out outputs/repro/lipsync/plan.json
docker --context desktop-linux run --rm -v "${PWD}/outputs/repro/lipsync:/work" studio-piper:local /work/plan.json /work/voices
docker --context desktop-linux run --rm -v "${PWD}/outputs/repro/lipsync:/work" studio-rhubarb:local /work/voices /work/visemes

# Nghiệm thu Studio P1 & P2, đo công cụ P2-01, báo cáo vận hành P3-01 và toàn bộ test tự động (15/15)
$env:STUDIO_LOCAL_ORIGIN = 'http://127.0.0.1:45173'
& $node tests/p1-studio.mjs outputs/repro/studio-p1
& $node tests/p2-studio.mjs outputs/repro/studio-p2
& $node src/cli.mjs qc-lipsync --manifest outputs/lipsync-2d/minh-dialogue/manifest.json --video outputs/lipsync-2d/minh-dialogue/scene.mp4 --visemes outputs/lipsync-2d/visemes --out outputs/repro/lipsync-qc
& $node scripts/evaluate-specialists.mjs --out outputs/repro/specialist-eval
& $node src/cli.mjs ops-report --outputs outputs --out outputs/repro/ops
& $node --test tests/polo.test.mjs tests/clip.test.mjs tests/narration.test.mjs tests/batch.test.mjs tests/p1-p3.test.mjs tests/p2-upgrades.test.mjs
```

Kết quả đã xác minh:

- **Tập triết học tiếng Việt (`P1-01`)**: `outputs/philosophy/three-rhythms/scene.mp4` (`1280 × 720`, `30 fps`, `372` khung, `12,40` giây) đạt `-15,16 LUFS`, `-1,63 dBTP`, `outsideCueFrames = 0` trên CLI và `-15,19 LUFS`, `-1,93 dBTP` khi render từ OpenMotion Studio, giữ nguyên SHA-256 của cả 3 video cảnh trong ZIP xuất vòng tròn. [QC âm thanh](../outputs/philosophy/qc/report.json) · [Đối chiếu 3 cảnh](../outputs/philosophy/qc/scenes-review.png)
- **Nhân vật và chuyển động 2D (`P1-02`)**: `outputs/animation-2d/qc/character-qc-report.json` xác nhận `consistent = true` trên cả 2 bối cảnh (`motionChangedPixels` lần lượt `51.533` và `29.680` pixel, lệch vị trí tương đối khăn tối đa `0,0260` và thân áo `0,0492`, nhỏ hơn ngưỡng `0,08`). Tập ghép 2 cảnh `minh-two-scenes/scene.mp4` (`294` khung, `9,80` giây) đạt `-14,62 LUFS` trên CLI và `-14,59 LUFS` khi xuất từ OpenMotion Studio. [QC nhân vật](../outputs/animation-2d/qc/character-qc-report.json) · [Ảnh nhất quán](../outputs/animation-2d/qc/consistency-review.png) · [QC lời đọc 2D](../outputs/animation-2d/narration-qc/report.json)
- **Cảnh xoay sản phẩm Blender 3D (`P1-03`)**: Container `studio-blender:local` (`Blender 3.4.1`, `CYCLES` CPU, user `10001`, kịch bản chỉ đọc `/opt/studio/blender-turntable.py`) xuất đủ `90` khung PNG `1280 × 720`, đạt kiểm liên tục và chuyển động xoay trong `sequence-check.json`, xuất `scene.mp4` (`3,00` giây, `30 fps`) và nghiệm thu tròn vòng trong OpenMotion Studio. [Kiểm chuỗi PNG](../outputs/blender/source/sequence-check.json) · [Ảnh 3 góc](../outputs/blender/review-strip.png) · [Báo cáo Studio P1](../outputs/studio-p1/report.json)
- **Đánh giá chuyên biệt (`P2-01..03`), Quảng cáo gia dụng 3D (`P1-04`) và Vận hành (`P3-01`)**: Đã tích hợp `studio-piper:local` (`-15,95 LUFS`, giảm `50%` WER Whisper trên tập triết học) và `studio-rhubarb:local` (`minh-dialogue` đạt `-16,18 LUFS`, `7–8` dáng miệng Preston Blair/cảnh, vượt qua `qc-lipsync`), đồng thời nghiệm thu mẫu quảng cáo gia dụng 3D 5 track `celadon-promo` kèm chỉnh sửa CTA trực tiếp trong OpenMotion Studio ([Studio P2](../outputs/studio-p2/report.json)). Số liệu benchmark thực tế lưu tại [SPECIALIST_TOOLS.md](SPECIALIST_TOOLS.md) và [metrics.json](../outputs/specialist-eval/metrics.json); báo cáo vận hành lưu tại [OPERATIONS.md](OPERATIONS.md), [metrics.json](../outputs/ops/metrics.json), [publish-preflight.json](../outputs/ops/publish-preflight.json) và [ops-audit.log](../outputs/ops/ops-audit.log). Toàn bộ 7 tệp kiểm thử tự động (`18/18` bài test) đều đạt.

## Tích hợp runtime cục bộ tùy chọn: FlowKit (`P3-02`) và MCP for Blender (`P3-03`)

Hai adapter runtime cục bộ giữ tính chất **tùy chọn (`opt-in`), chỉ kết nối cục bộ**, không chạm vào 6 cây Git upstream, không làm thay đổi 4 tích hợp trực tiếp hiện có và giữ nguyên đường nhập MP4/PNG thủ công.

### Tích hợp runtime cục bộ FlowKit (`P3-02`)

Do máy Windows host chưa cài sẵn Python 3.12, dịch vụ FlowKit FastAPI + SQLite + worker (`v1.3.1`) được chạy nguyên bản từ checkout `../flowkit/flowkit` (mount chỉ đọc `:ro`) trong container không đặc quyền `studio-flowkit:local` ([scripts/flowkit-service.Dockerfile](../scripts/flowkit-service.Dockerfile)) với `FLOWKIT_DEBUG_ENDPOINTS=0`, chỉ công bố trên `127.0.0.1:8100`.

```powershell
$node = (Resolve-Path -LiteralPath '.runtime/tools/node/node-v26.11.1-win-x64/node.exe').Path
$flowkitRepo = (Resolve-Path -LiteralPath '../flowkit/flowkit').Path

# 1. Chạy unit test với mock server (bao gồm kiểm tra chặn host ngoài loopback, ID sai, provider giả danh, hủy job, ingest MP4 AI)
& $node --test tests/runtime-adapters.test.mjs

# 2. Dựng và khởi chạy dịch vụ FlowKit v1.3.1 thật trên loopback 127.0.0.1:8100 & WebSocket extension 127.0.0.1:9222 (tắt debug endpoints)
docker --context desktop-linux build -t studio-flowkit:local -f scripts/flowkit-service.Dockerfile scripts
New-Item -ItemType Directory -Force outputs/repro/flowkit-runtime/output | Out-Null
docker --context desktop-linux run -d --name studio-flowkit-smoke `
  -p 127.0.0.1:8100:8100 `
  -p 127.0.0.1:9222:9222 `
  -e FLOWKIT_DEBUG_ENDPOINTS=0 `
  -e FLOW_AGENT_DIR=/state `
  -e WS_HOST=0.0.0.0 `
  -v "${flowkitRepo}:/app:ro" `
  -v "${PWD}/outputs/repro/flowkit-runtime:/state" `
  studio-flowkit:local

# 3. Chạy bài smoke trực tiếp chống lại dịch vụ FlowKit thật
$env:FLOWKIT_BASE_URL = 'http://127.0.0.1:8100'
$env:FLOWKIT_APPROVED_OUTPUT_DIR = (Resolve-Path -LiteralPath 'outputs/repro/flowkit-runtime/output').Path
$env:FLOWKIT_CONTAINER_OUTPUT_PREFIX = '/state/output'
& $node tests/flowkit-live-smoke.mjs outputs/repro/flowkit-live
docker --context desktop-linux rm -f studio-flowkit-smoke
```

| STT | Phép kiểm bắt buộc (`P3-02` — FlowKit) | Lệnh / Giao thức kiểm thực tế | Tạo tác bằng chứng | Kết quả thực tế |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Kết nối dịch vụ & khóa debug (`Service connection`)** | `GET http://127.0.0.1:8100/api/health`, `GET /api/flow/status` và thử `GET /api/ext/debug-tab` với `FLOWKIT_DEBUG_ENDPOINTS=0` (`cli.mjs flowkit --action status`) | [outputs/flowkit-live/report.json](../outputs/flowkit-live/report.json) | **Đạt** — dịch vụ FlowKit `v1.3.1` sống trên `http://127.0.0.1:8100`, `/api/ext/debug-tab` bị từ chối `HTTP 404`, báo đúng `extensionConnected: false`, `flowProjectId: null`. |
| 2 | **Bàn giao tạo job qua UI (`User-created job handoff`)** | `cli.mjs flowkit --action handoff --out outputs/flowkit-live/handoff.json` (từ chối tự động đăng nhập, cookie, CAPTCHA, private RPC `batchexecute` và từ chối giả danh bằng provider `assistant`/`muse2api`) | [outputs/flowkit-live/handoff.json](../outputs/flowkit-live/handoff.json) | **Đạt** — xuất tệp bàn giao JSON ghi rõ 5 bước cho người dùng trên giao diện FlowKit/Flow UI và lệnh `resume` tự động. |
| 3 | **Theo dõi trạng thái & hủy job thật (`Real job-status tracking & cancellation`)** | Trên dịch vụ sống: kiểm chứng tạo, bounded-poll và hủy job SQLite thật qua `/api/provider-jobs` (`jobId: "7459fa2c4c70"`, `QUEUED -> CANCELLED` qua `POST /api/provider-jobs/7459fa2c4c70/cancel`). Với job video Google Flow (`provider="flow"`): `cli.mjs flowkit --action poll --job-id <ID>` | [outputs/flowkit-live/report.json](../outputs/flowkit-live/report.json), [tests/runtime-adapters.test.mjs](../tests/runtime-adapters.test.mjs) | **Cơ chế hàng đợi/poll/cancel SQLite sống: Đạt (`7459fa2c4c70`) · Theo dõi job video Google Flow thật (`realFlowJobStatusTracking`): Bị chặn** — chờ người dùng kết nối Chrome đã đăng nhập `flow.google.com` + extension MV3 và tạo job `provider="flow"`. |
| 4 | **Nhập MP4 hoàn tất (`MP4 ingestion`)** | `cli.mjs flowkit --action resume --job-id <FLOW_JOB_ID> --approved-output-dir <OUTPUT_DIR> --out <STAGE_DIR> --build-out <BUILD_DIR>` (kiểm `realpath` trong vùng output duyệt, gọi `stage-clip.mjs --provider ai --generator flowkit:<model> --source-job-id <ID>`) | Đã kiểm chứng `2/2` qua mock server trong [tests/runtime-adapters.test.mjs](../tests/runtime-adapters.test.mjs); báo cáo sống tại [outputs/flowkit-live/report.json](../outputs/flowkit-live/report.json) | **Bị chặn ở lần chạy sống** — chưa có MP4 từ job `provider="flow"` thực tế (không dùng job `assistant` hay tệp ngoài để giả lập). |
| 5 | **Phát & xuất trong OpenMotion Studio (`OpenMotion playback/export`)** | Nhập `project.zip` từ bước 4 vào `http://127.0.0.1:45173`, phát/cắt trên timeline và xuất `studio.mp4` qua `tests/clip-studio.mjs` hoặc `tests/flowkit-live-smoke.mjs` | [outputs/flowkit-live/report.json](../outputs/flowkit-live/report.json) | **Bị chặn bởi bước 3–4** — `fullLiveIntegrationPassed: false`. |

**Bước bàn giao để nối lại và hoàn tất 3 phép kiểm sống đang hoãn của FlowKit (`P3-02`)**:
1. Khởi chạy (hoặc giữ) container dịch vụ FlowKit trên `http://127.0.0.1:8100` kèm cổng WebSocket loopback `127.0.0.1:9222` và thư mục state đã duyệt (`outputs/flowkit-live-state`).
2. Trên trình duyệt Chrome cá nhân, nạp extension unpacked từ `../flowkit/flowkit/extension`, đăng nhập thủ công vào `https://labs.google/fx/tools/flow` (`flow.google.com`) và gửi 1 yêu cầu tạo video trong giao diện FlowKit (`http://127.0.0.1:8100`). Có thể liệt kê nhanh các job đã ghi trong SQLite bằng `& $node src/cli.mjs flowkit --action list --base-url http://127.0.0.1:8100`.
3. Chạy lệnh nối tự động (có `--container-output-prefix /state/output` để ánh xạ đường dẫn container về thư mục host đã duyệt) nhằm theo dõi tới khi xong, nhập MP4 kèm `generator` + `sourceJobId` và nghiệm thu trọn vòng trong OpenMotion Studio:
   ```powershell
   & $node src/cli.mjs flowkit --action resume --base-url http://127.0.0.1:8100 --job-id <FLOW_REQUEST_ID> --approved-output-dir outputs/flowkit-live-state/output --container-output-prefix /state/output --out outputs/flowkit-live/ingested-source --build-out outputs/flowkit-live/ingested-project --render
   $env:STUDIO_LOCAL_ORIGIN = 'http://127.0.0.1:45173'
   & $node tests/clip-studio.mjs outputs/flowkit-live/ingested-project outputs/flowkit-live/studio
   ```

### Tích hợp runtime cục bộ MCP for Blender (`P3-03`)

Bản `mcp-for-blender/addon.py` (`v2.5.3`, dòng `1550`) từ chối chạy dưới `blender --background` và hướng dẫn rõ hai chế độ hợp lệ: chạy Blender GUI desktop hoặc chạy qua màn hình X11 ảo `xvfb-run -a blender`. Do máy Windows host hiện chưa cài Blender GUI desktop hay Python/`uvx`, bài kiểm sống chạy Blender `3.4.1` thật dưới `xvfb-run` trong container không đặc quyền `studio-blender-mcp-addon:local` (`--init --network=none`, mount chỉ đọc `../mcp-for-blender/addon.py:ro`), kết nối với máy chủ MCP `stdio` nguyên bản `studio-mcp-for-blender:local` (`--network=container:...`, mount chỉ đọc `../mcp-for-blender/src:/opt/mcp-src:ro`, bật `BLENDER_MCP_SAFE_MODE=1` và `BLENDER_MCP_DISABLE_TELEMETRY=1`), sau đó render tệp `.blend` đã lưu bằng container tách biệt `studio-blender:local` (`--network=none`, `-Y` tắt autoexec, `use_scripts=False`) và nghiệm thu trong OpenMotion Studio sống tại `http://127.0.0.1:45173`. (Nếu cài thêm Blender GUI desktop và `uvx` trên Windows, adapter hỗ trợ sẵn `--launcher host` kết nối thẳng `127.0.0.1:9876`).

```powershell
$node = (Resolve-Path -LiteralPath '.runtime/tools/node/node-v26.11.1-win-x64/node.exe').Path
$mcpRepo = (Resolve-Path -LiteralPath '../mcp-for-blender').Path

# 1. Dựng 3 container không đặc quyền (addon Xvfb, máy chủ MCP stdio, và renderer .blend cách ly tắt script)
docker --context desktop-linux build -t studio-blender:local -f scripts/blender-render.Dockerfile scripts
docker --context desktop-linux build -t studio-blender-mcp-addon:local -f scripts/blender-mcp-addon.Dockerfile scripts
docker --context desktop-linux build -t studio-mcp-for-blender:local -f scripts/mcp-for-blender-server.Dockerfile scripts

# 2. Khởi chạy Blender 3.4.1 + addon.py nguyên bản trên màn hình ảo Xvfb (--init để thu tiến trình Xvfb sạch, --network=none)
New-Item -ItemType Directory -Force outputs/repro/blender-mcp-live/pipeline/authored | Out-Null
$authoredHost = (Resolve-Path -LiteralPath 'outputs/repro/blender-mcp-live/pipeline/authored').Path
docker --context desktop-linux run -d --init --network=none --cpus=2 --memory=2g `
  --name studio-blender-addon-smoke `
  -v "${mcpRepo}/addon.py:/opt/mcp-addon/addon.py:ro" `
  -v "${authoredHost}:/work/authored" `
  studio-blender-mcp-addon:local

# 3. Chạy trọn 6 phép kiểm sống đầu-cuối (MCP stdio -> đọc cảnh -> dựng bàn xoay giới hạn -> lưu .blend mới -> render cách ly -Y -> OpenMotion Studio)
$env:STUDIO_LOCAL_ORIGIN = 'http://127.0.0.1:45173'
$env:BLENDER_MCP_LAUNCHER = 'docker'
$env:BLENDER_MCP_ADDON_CONTAINER = 'studio-blender-addon-smoke'
$env:BLENDER_MCP_CONTAINER_SAVE_PATH = '/work/authored/mcp-celadon-promo.blend'
& $node tests/blender-mcp-live-smoke.mjs outputs/repro/blender-mcp-live
docker --context desktop-linux rm -f studio-blender-addon-smoke
```

| STT | Phép kiểm bắt buộc (`P3-03` — MCP for Blender) | Hành động giao thức / Hệ thống thực tế | Tạo tác bằng chứng | Kết quả thực tế |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Kết nối MCP thật & khám phá tool (`Real MCP connection`)** | Giao thức JSON-RPC 2.0 `stdio` (`initialize` -> `tools/list` -> `tools/call get_addon_status`) tới `mcp-for-blender` (`1.30.0`, `BLENDER_MCP_SAFE_MODE=1`) nối socket TCP `:9876` tới `addon.py` (`[2, 4]`, protocol `19`, Blender `3.4.1`) | [outputs/blender-mcp-live/report.json](../outputs/blender-mcp-live/report.json) | **Đạt** — khám phá đủ `12` tool MCP, xác nhận `safeModeEnforced: true`. |
| 2 | **Đọc cảnh thật trước & sau (`Scene read`)** | Gọi `tools/call get_scene_info` trước khi dựng (`Scene` mặc định với `Cube`, `Light`, `Camera`) và sau khi dựng (`StudioTurntableDemo`, `query: "Studio"`, `include: ["materials","animation","children"]`) | [outputs/blender-mcp-live/report.json](../outputs/blender-mcp-live/report.json) | **Đạt** — đọc chính xác `11` đối tượng `Studio*`, `frames 1-36 at 30 fps`, `1280x720`, `anim StudioTurntablePivotAction`. |
| 3 | **Thay đổi cảnh giới hạn trên scene dùng một lần (`Bounded scene change`)** | Thực thi cầu nối kiểu hóa allowlist (`TurntableSpecSchema`, preset `celadon-turntable`) tạo scene mới `StudioTurntableDemo` (ấm trà gốm men ngọc + đế gỗ óc chó + vòng đồng xoay 360°), giữ nguyên `Scene` gốc; không phơi bày Python/shell/MCP tùy ý | [src/blender-mcp-adapter.mjs](../src/blender-mcp-adapter.mjs), [outputs/blender-mcp-live/report.json](../outputs/blender-mcp-live/report.json) | **Đạt** — `disposableSceneName: "StudioTurntableDemo"`, `originalScenePreserved: "Scene"`. |
| 4 | **Lưu tệp `.blend` mới an toàn (`Save new .blend`)** | Lưu bằng `save_as_mainfile(copy=True)` vào thư mục được duyệt trong workspace (`activeSceneOverwritten: false`), xác minh magic header `BLENDER` và mã băm SHA-256 | [mcp-celadon-promo.blend](../outputs/blender-mcp-live/pipeline/authored/mcp-celadon-promo.blend) (`1.082.448` byte, `sha256: 3a4e1c9a...`) | **Đạt** — không ghi đè active scene, tệp `.blend` nguyên vẹn trên đĩa. |
| 5 | **Render cách ly tắt script & nhập chuỗi PNG vào `product-3d` (`Isolated PNG render & import`)** | Chạy `studio-blender:local` với `--network=none`, `--cpus=4 --memory=2g --pids-limit=128`, cờ `-Y` (`--disable-autoexec`) + [blender-render-blend.py](../scripts/blender-render-blend.py) (`use_scripts=False`, kiểm `embeddedTexts: 0`, `driversFound: 0`), xuất `36` khung PNG Cycles -> `stage-sequence.mjs` -> `stage-product-3d.mjs` -> `build` & `render` | [sequence-check.json](../outputs/blender-mcp-live/pipeline/sequence-source/sequence-check.json), [project.zip](../outputs/blender-mcp-live/pipeline/mcp-celadon-promo/project.zip), [scene.mp4](../outputs/blender-mcp-live/pipeline/mcp-celadon-promo/scene.mp4) | **Đạt** — `autoexecDisabled: true`, đủ `36` khung PNG `1280 × 720`, gắn `provenance.blendSha256` vào manifest `product-3d`. |
| 6 | **Phát, sửa timeline & xuất MP4 trong OpenMotion Studio (`OpenMotion playback/export`)** | Nhập `project.zip` vào Studio `http://127.0.0.1:45173`, mở preview Chromium tua `0,9s` (`#product-video` `readyState = 4`, `1280 × 720`), sửa thử CTA sang `MUA NGAY 3D` rồi khôi phục `ĐẶT NGAY` qua `openmotion_edit_project`, xuất lại `studio.zip` giữ nguyên SHA-256 video, render `studio.mp4` và hậu kiểm `ffprobe` + bảng ảnh 3 mốc | [studio.zip](../outputs/blender-mcp-live/studio/studio.zip), [studio.mp4](../outputs/blender-mcp-live/studio/studio.mp4), [studio-preview-0.9s.png](../outputs/blender-mcp-live/studio/studio-preview-0.9s.png), [review-strip.png](../outputs/blender-mcp-live/review-strip.png) | **Đạt** — `fullLiveIntegrationPassed: true`; `studio.mp4` đạt H.264 High `yuv420p`, `1280 × 720`, `30/1` fps, `nb_read_frames = 36`, `1,200000` giây. |

## Luồng shop may mặc từ clip cục bộ (`SHOP-01` — theo dõi tách biệt checklist gốc)

Trong khi hai phép kiểm trực tiếp (`P0B-01`, `P3-02`) tạm hoãn chờ đầu vào ngoài, dự án triển khai tiếp hạng mục mở rộng **`SHOP-01`** tái sử dụng nguyên vẹn `ProjectManifest` v1, `--copy`, `batch`, GSAP `3.15.0`, HyperFrames `0.9.7` và **OpenMotion Studio** (không dựng trình sửa timeline thứ hai):

- **Tệp mã nguồn và cấu hình đã thêm/cập nhật**:
  - Thêm mới: [templates/garment-clip/index.html](../templates/garment-clip/index.html), [src/shop-workflow.mjs](../src/shop-workflow.mjs), [scripts/generate-shop-fixture-clip.mjs](../scripts/generate-shop-fixture-clip.mjs), [fixtures/shop/variants.json](../fixtures/shop/variants.json), [fixtures/shop/garment-showcase.mp4](../fixtures/shop/garment-showcase.mp4), [tests/shop-workflow.test.mjs](../tests/shop-workflow.test.mjs) và [tests/shop-studio.mjs](../tests/shop-studio.mjs).
  - Cập nhật mở rộng tương thích ngược: [src/manifest.mjs](../src/manifest.mjs) (`template: "garment-clip"`, CTA mặc định `ĐẶT NGAY`), [schemas/project-v1.schema.json](../schemas/project-v1.schema.json), [src/project.mjs](../src/project.mjs) (`buildGarmentClip` + hỗ trợ `--copy` chỉ truyền `hook`), [src/batch.mjs](../src/batch.mjs), [src/cli.mjs](../src/cli.mjs) (lệnh `shop` và các cờ `flowkit --action list`, `--container-output-prefix`, `--max-polls`, `--poll-interval-ms`, `--max-wait-ms`, `--render`), [src/flowkit-adapter.mjs](../src/flowkit-adapter.mjs) và [src/ops.mjs](../src/ops.mjs).
- **Lệnh thực tế đã chạy và kết quả xác minh**:
  ```powershell
  $node = (Resolve-Path -LiteralPath '.runtime/tools/node/node-v26.11.1-win-x64/node.exe').Path

  # 1. Liệt kê 3 mẫu may mặc có sẵn (polo-vertical-9x16, polo-feed-4x5, shirt-lookbook-9x16; tất cả có defaultCta = "ĐẶT NGAY")
  & $node src/cli.mjs shop --action templates

  # 2. Nhập clip may mặc cục bộ và xuất 2 biến thể chữ dùng chung tài sản nguồn bất biến
  & $node src/cli.mjs shop --action variants --garment-template polo-vertical-9x16 --clip fixtures/shop/garment-showcase.mp4 --variants fixtures/shop/variants.json --out outputs/repro/shop-campaign --id shop-polo-9x16

  # 3. Nghiệm thu preview, chỉnh sửa hook/CTA và xuất MP4 trực tiếp trong OpenMotion Studio (http://127.0.0.1:45173)
  $env:STUDIO_LOCAL_ORIGIN = 'http://127.0.0.1:45173'
  & $node tests/shop-studio.mjs outputs/shop/polo-9x16-campaign outputs/repro/shop-studio

  # 4. Chạy trọn bộ 8 tệp kiểm thử tự động toàn dự án (21/21 bài đạt)
  & $node --test tests/polo.test.mjs tests/clip.test.mjs tests/narration.test.mjs tests/batch.test.mjs tests/p1-p3.test.mjs tests/p2-upgrades.test.mjs tests/runtime-adapters.test.mjs tests/shop-workflow.test.mjs
  ```
- **Bằng chứng định lượng đã xác nhận**:
  1. **Hai biến thể chữ từ cùng nguồn & CTA mặc định `ĐẶT NGAY`**: `variant-a` để trống `cta` trong [fixtures/shop/variants.json](../fixtures/shop/variants.json) và tự nhận CTA mặc định **`ĐẶT NGAY`** (`hook: "ÁO POLO DỆT KIM\nTHOÁNG MÁT CẢ NGÀY"`); `variant-b` đổi sang `hook: "GIỮ PHOM CHUẨN\nÍT NHĂN DỄ ỦI"`, `cta: "CHỌN SIZE NGAY"`. Cả hai xuất MP4 dọc `1080 × 1920`, `30/1` fps, `90` khung (`3,000000` giây). [Báo cáo biến thể shop](../outputs/shop/polo-9x16-campaign/shop-variants-report.json) · [Ảnh đối chiếu A/B](../outputs/shop/review-strip.png)
  2. **Tệp nguồn không bị sửa đổi & bất biến nền/khung/clip**: `sourceFilesUnmodified = true` (SHA-256 và kích thước của clip đầu vào, nền SVG/PNG và font TTF trước/sau khi chạy trùng khớp `100%`); `invariance.passed = true` xác nhận `lockedFraming` (`left: 104, top: 380, width: 872, height: 1112, borderRadius: 28`), `garment-background` (`a4bd38fe...`), `garment-video` (`89b6631d...`) và `garment-font` (`eec66af7...`) trùng từng byte giữa `variant-a` và `variant-b`.
  3. **Preview, sửa chữ & xuất MP4 trong OpenMotion Studio**: [outputs/shop/studio/report.json](../outputs/shop/studio/report.json) xác nhận cả `variant-a` (`2694b14b-...`) và `variant-b` (`1f097151-...`) mở trong player Studio tại `1,5s` (`readyState = 4`, hộp khung clip `872 × 1112`), sửa thử CTA trên `variant-a` sang `MUA NGAY HÔM NAY` rồi khôi phục `ĐẶT NGAY`, xuất lại `studio.zip` giữ nguyên SHA-256 của cả 3 tài sản và render hai tệp `studio.mp4` đạt `ffprobe` (`H.264 High`, `yuv420p`, `1080 × 1920`, `30/1` fps, `90` khung, `3,000000` giây). *(Fixture cục bộ này chỉ xác nhận `SHOP-01`, không dùng làm bằng chứng đóng `P0B-01` hay `P3-02`).*

### Danh mục 8 tệp kiểm thử tự động (`21/21` bài đạt) và 8 kịch bản smoke trực tiếp

| Tệp kiểm thử | Loại | Số bài / Phạm vi kiểm chứng |
| :--- | :--- | :--- |
| [tests/polo.test.mjs](../tests/polo.test.mjs) | `node:test` | `3` bài: schema v1, glyph tiếng Việt, chặn thoát đường dẫn/hash sai/asset chưa duyệt, tính bất biến của gói `polo`. |
| [tests/clip.test.mjs](../tests/clip.test.mjs) | `node:test` | `1` bài: chuẩn hóa MP4 24 fps có tiếng về 30 fps im lặng, giữ nguyên byte nguồn, điểm cắt timeline. |
| [tests/narration.test.mjs](../tests/narration.test.mjs) | `node:test` | `2` bài: định tuyến Director 6 workflow, chuẩn hóa WAV 48 kHz, sinh phụ đề SRT và chặn cue chồng lấn. |
| [tests/batch.test.mjs](../tests/batch.test.mjs) | `node:test` | `2` bài: đổi màu dẫn xuất kèm mặt nạ vùng vải (`4:5` & `4K`), chặn tác vụ trả phí/ngoài chưa duyệt, chống trùng và `--retry-failed`. |
| [tests/p1-p3.test.mjs](../tests/p1-p3.test.mjs) | `node:test` | `4` bài: khóa biên `cue.sceneId` trong `episode`, thư viện motion + QC nhân vật 2D, chuỗi PNG Blender, lọc bí mật + cổng chặn 4 kênh `ops`. |
| [tests/p2-upgrades.test.mjs](../tests/p2-upgrades.test.mjs) | `node:test` | `3` bài: căn khẩu hình Rhubarb `lipsync-2d`, mẫu quảng cáo 5 track `product-3d` với `--copy`, bắt buộc `provenance.generator` cho `provider="ai"` ở `production`. |
| [tests/runtime-adapters.test.mjs](../tests/runtime-adapters.test.mjs) | `node:test` | `3` bài: mock HTTP server cho `flowkit-adapter` (chặn non-loopback/ID sai/thoát thư mục/provider giả danh, readiness, handoff, poll, cancel, ingest MP4 AI) và mock MCP JSON-RPC `stdio` server cho `blender-mcp-adapter` (khám phá tool, đọc cảnh, dựng bàn xoay giới hạn, xác minh magic header `.blend`). |
| [tests/shop-workflow.test.mjs](../tests/shop-workflow.test.mjs) | `node:test` | `3` bài: chọn mẫu may mặc + CTA mặc định `ĐẶT NGAY` + bất biến tài sản nguồn qua 2 biến thể chữ, tương thích `--copy` + `batch` chống trùng + chặn SVG ở `production`, và CLI `flowkit --action list` / `--container-output-prefix`. |
| [tests/studio-smoke.mjs](../tests/studio-smoke.mjs), [clip-studio.mjs](../tests/clip-studio.mjs), [narration-studio.mjs](../tests/narration-studio.mjs), [p1-studio.mjs](../tests/p1-studio.mjs), [p2-studio.mjs](../tests/p2-studio.mjs), [shop-studio.mjs](../tests/shop-studio.mjs), [flowkit-live-smoke.mjs](../tests/flowkit-live-smoke.mjs), [blender-mcp-live-smoke.mjs](../tests/blender-mcp-live-smoke.mjs) | Live Smoke / Studio E2E | Nghiệm thu trực tiếp chống lại OpenMotion Studio (`127.0.0.1:45173`), dịch vụ FlowKit sống (`127.0.0.1:8100`) và máy chủ MCP for Blender + Blender `3.4.1` Xvfb + renderer `.blend` cách ly. |

## Kiểm thử cần máy, nguồn hoặc quyền khác

| Phạm vi | Điều kiện | Trạng thái |
| --- | --- | --- |
| Import/preview/export Studio | Compose loopback với auth `dev` và provider `mock` phục vụ bài thử cục bộ. | Đã nghiệm thu trọn bộ baseline, 2 bản polo, clip Lemo/local, bản có lời đọc, tập triết học (eSpeak & Piper), hoạt hình 2D, thoại nhép môi 2D, clip Blender 3D và quảng cáo gia dụng 3D trên máy này. |
| MP4 AI có sẵn (`P0B-01`) | Đường dẫn tệp `.mp4` AI cục bộ được phép sử dụng và tên mô hình tạo (`--generator`). Dùng `stage-clip.mjs` với `--provider ai`. | **Bị chặn (`6/6` bước trên MP4 AI thực tế chưa xác minh)**; hợp đồng mã (`4/4` unit test) và Studio `127.0.0.1:45173` (`ready`, `TEXT_PATCH_WRITES=true`) đã sẵn sàng. Xem [6 bước kiểm P0B-01](#trạng-thái-6-bước-nghiệm-thu-đầu-cuối-nhánh-ai-mp4-p0b-01). |
| Lời đọc Neural TTS cục bộ / từ xa | Gói giọng Piper ONNX `vi_VN-vais1000-medium` (`CC BY 4.0`) chạy trong `studio-piper:local`; API đám mây từ xa chỉ mở khi có duyệt chi phí và dữ liệu. | Đã nghiệm thu Piper Neural TTS cục bộ (`-15,95 LUFS`, giảm `50%` WER); chưa gọi API ngoài. |
| Khớp khẩu hình 2D (`Rhubarb Lip Sync`) | Container `studio-rhubarb:local` (`v1.13.0` MIT) + `src/lipsync-2d.mjs` và `qc-lipsync`. | Đã nghiệm thu 2 cảnh thoại Minh (`7–8` dáng miệng/cảnh, `-16,18 LUFS`) trên CLI và Studio. |
| Render dọc 4K (`2160 × 3840`) | Máy cục bộ đủ bộ nhớ cho Chromium + FFmpeg H.264 High@L5.1. | Đã nghiệm thu 300 khung 30 fps kèm `resolutionAudit` trên máy này. |
| Blender 3D & Quảng cáo gia dụng (`product-3d`) | Container headless tách biệt `studio-blender:local` (`Blender 3.4.1` Cycles CPU) + mẫu GSAP 5 track. | Đã nghiệm thu chuỗi 90 khung PNG, mẫu quảng cáo 3D sửa được CTA và vòng tròn OpenMotion Studio trên máy này. |
| Runtime cục bộ `FlowKit` (`P3-02`, opt-in) | Dịch vụ FlowKit `1.3.1` trên `127.0.0.1:8100` (`FLOWKIT_DEBUG_ENDPOINTS=0`) + phiên Chrome người dùng đã đăng nhập `flow.google.com` kết nối extension MV3. | **Bị chặn ở 3 bước phụ thuộc phiên người dùng** (`realFlowJobStatusTracking`, `mp4Ingestion`, `openMotionPlaybackExport`); đã đạt `2/2` unit test mock và `4` bước dịch vụ sống (`serviceConnection`, `debugEndpointsDisabled`, `jobHandoff`, `providerQueueMechanicsCheck`). Xem [bảng kiểm P3-02](#tích-hợp-runtime-cục-bộ-flowkit-p3-02). |
| Runtime cục bộ `MCP for Blender` (`P3-03`, opt-in) | Máy chủ `mcp-for-blender` (`BLENDER_MCP_SAFE_MODE=1`) + `addon.py` trong Blender `3.4.1` (`xvfb-run` hoặc Blender GUI desktop) + renderer `.blend` cách ly (`-Y`, `--network=none`). | **Đã nghiệm thu sống `6/6` bước đầu-cuối** trên Blender `3.4.1` Xvfb + `mcp-for-blender` `1.30.0` + OpenMotion Studio (`studio.mp4` `1280 × 720`, `30 fps`). Nếu muốn nối trực tiếp vào cửa sổ Blender GUI desktop trên Windows, cài thêm Blender ≥3.0 + `uv` và dùng `--launcher host`. |
