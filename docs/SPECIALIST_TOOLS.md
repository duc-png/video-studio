# Đánh giá định lượng và thẩm định giấy phép công cụ chuyên biệt (P2-01)

Tài liệu này ghi nhận kết quả đo trước/sau thực tế trên các cảnh chuẩn của dự án bằng [scripts/evaluate-specialists.mjs](../scripts/evaluate-specialists.mjs) (số liệu gốc tại [outputs/specialist-eval/metrics.json](../outputs/specialist-eval/metrics.json)) và quyết định kỹ thuật — pháp lý cho từng công cụ chuyên biệt trong danh mục P1/P2.

## 1. Môi trường đo và nguyên tắc ra quyết định

- **Máy chủ đánh giá**: Windows x64, Node.js `v26.11.1`, Chromium headless `156`, FFmpeg `9.0.2`, `whisper.cpp 1.8.4`, Docker Linux (`Blender 3.4.1 Cycles CPU`, `eSpeak NG`). Máy chủ hiện **không gắn GPU CUDA rời** (`localCudaGpuDetected: false`).
- **Nguyên tắc lựa chọn**:
  1. Chỉ chọn tích hợp vào nhánh chính khi công cụ giải quyết một nút thắt đo được trên cảnh thử thực tế mà phương pháp tất định hiện tại không đáp ứng được.
  2. Mọi công cụ dùng trong sản phẩm thương mại phải tách bạch **giấy phép mã nguồn** và **giấy phép bộ trọng số / dữ liệu huấn luyện**.
  3. Các công cụ GPL (`GPL-2.0-or-later`, `GPL-3.0`, `GPL-3.0-or-later`) chỉ được gọi qua biên tiến trình CLI/MCP/container độc lập, không nhúng hay liên kết thư viện vào mã ứng dụng (lưu ý: tách tiến trình tự nó không đương nhiên giải quyết mọi nghĩa vụ GPL nếu phân phối lại gói/container kết hợp).

## 2. Kết quả đo định lượng trên cảnh thử của dự án

### 2.1. Phóng độ phân giải dọc `1080×1920` lên `2160×3840` (4K) — Cân nhắc Real-ESRGAN

Đo trên cảnh sản phẩm Polo ([fixtures/polo/foreground.svg](../fixtures/polo/foreground.svg) + [fixtures/polo/background.svg](../fixtures/polo/background.svg)), lấy bản raster hóa vector SVG trực tiếp ở `2160×3840` làm chuẩn gốc (`ground truth`):

| Phương pháp | Thời gian xử lý (ms) | PSNR so với gốc 4K (dB) | Sai số tuyệt đối RGB trung bình | Nhận xét kỹ thuật |
| :--- | ---: | ---: | ---: | :--- |
| Render trực tiếp vector SVG ở `2160×3840` | `899.3` | `99.00` (trùng khít) | `0.000` | Giữ sắc nét tuyệt đối cho chữ, khung giá và đồ họa vector (đang áp dụng trong `P0B-03`). |
| Phóng `nearest` `2×` từ nguồn raster `1080p` | `88.9` | `40.21` | `0.505` | Nhanh nhưng lộ răng cưa bậc thang dọc biên cong cổ áo và chữ. |
| Phóng `mitchell` (bicubic) `2×` | `175.0` | `39.81` | `0.550` | Biên mượt nhưng giảm tương phản viền mảnh. |
| Phóng `lanczos3` `2×` | `175.8` | `39.81` | `0.550` | Cân bằng tốt nhất trên CPU giữa tốc độ (`~0.18s`/khung) và độ sắc cạnh. |
| Phóng `lanczos3` + `unsharp` | `893.6` | `38.86` | `0.651` | Tăng cảm nhận độ nét cục bộ nhưng tạo viền halo nhẹ làm giảm PSNR toàn cục. |

**Kết luận đo**: Với lớp chữ và đồ họa sản phẩm thiết kế bằng SVG/HTML, render thẳng ở `2160×3840` không suy hao chi tiết (`resolutionAudit` trong `P0B-03` đã tách bạch độ phân giải khung xuất và độ chi tiết nguồn). **Real-ESRGAN** trên CPU quá chậm cho chuỗi hàng trăm khung hình; chỉ mở trên worker có GPU/Vulkan khi nhập ảnh chụp hoặc video raster `1080p` thật cần tái tạo vân vải ở `4K`.

### 2.2. Nội suy khung hình `15 fps` lên `30 fps` — Cân nhắc RIFE

Đo trên 2 giây đầu của cảnh nhân vật 2D Minh bước đi ([outputs/animation-2d/scenes/scene-1/source.mp4](../outputs/animation-2d/scenes/scene-1/source.mp4), `1280×720`), đối chiếu với bản gốc render trực tiếp ở `30 fps`:

| Phương pháp | Thời gian xử lý 60 khung (ms) | SSIM so với bản gốc `30 fps` | Nhận xét kỹ thuật |
| :--- | ---: | ---: | :--- |
| Render gốc `30 fps` (HyperFrames / Lemo / Blender) | `0.0` (không tốn bước hậu kỳ) | `1.0000` | Mọi nhà cung cấp nội bộ của dự án đều xuất gốc `30/60 fps`. |
| Nhân đôi khung (`fps=30`) từ bản `15 fps` | `355.4` | `0.9944` | Nhanh nhưng chuyển động chân/tay bị khựng nhịp `15 Hz`. |
| Nội suy dòng quang học CPU (`minterpolate` MCI/AOBMC) | `5155.1` | `0.9971` | Cải thiện SSIM (`+0.0027`) nhưng chậm gấp `14.5×` và dễ nhòe biên khi tay vẫy cắt qua nền. |

**Kết luận đo**: Không chèn bước nội suy khung hình vào luồng `polo`, `lemo` hay `blender`. **RIFE** được hoãn cho tới khi dự án nhập nguồn MP4 AI ngoại vi có tốc độ khung thấp (`15–24 fps`) trên máy chủ có GPU.

### 2.3. Đối chiếu trước/sau: Lời đọc Piper Neural TTS, Khớp khẩu hình 2D Rhubarb, Tách mặt nạ và Nhân vật 2D

- **So sánh trực tiếp `eSpeak NG` (formant) với `Piper Neural TTS` (`vi_VN-vais1000-medium`) trên cùng tập triết học 3 cảnh** ([outputs/philosophy/qc/report.json](../outputs/philosophy/qc/report.json) vs [outputs/philosophy-piper/qc/report.json](../outputs/philosophy-piper/qc/report.json)):
  - Khi nâng cấp lên chuẩn hóa EBU R128 2 lượt tuyến tính có bù `-3,01 dB` cho bước trộn mono sang stereo (`L = R`) của HyperFrames, bản Piper đạt chính xác **`-15,95 LUFS`** (lệch mục tiêu `-16,0 LUFS` chỉ `0,05 dB`), đỉnh thực `-4,45 dBTP`, `outsideCueFrames = 0`.
  - Chấm chéo bằng `whisper.cpp` (`ggml-base-q5_1`, chạy CPU): tỷ lệ lỗi từ (WER) giảm từ **`0,6471`** (`eSpeak NG`) xuống **`0,3235`** (**giảm `50,01%` lỗi nhận dạng** ngay trên model Whisper `base` lượng tử hóa `q5_1`), đồng thời trên tập thoại 2 cảnh của nhân vật Minh đạt **`-16,18 LUFS`** và `WER = 0,3125` ([outputs/lipsync-2d/narration-qc/report.json](../outputs/lipsync-2d/narration-qc/report.json)).
- **Khớp khẩu hình 2D bằng Rhubarb Lip Sync (`v1.13.0` phonetic)** ([outputs/lipsync-2d/lipsync-qc/lipsync-qc-report.json](../outputs/lipsync-2d/lipsync-qc/lipsync-qc-report.json)):
  - Trên hai cảnh thoại của nhân vật Minh, Rhubarb trích xuất `27` và `33` mốc chuyển khẩu hình với `7–8` hình dáng miệng Preston Blair khác nhau mỗi cảnh (`A, B, C, D, E, F, G, X`).
  - Bộ kiểm vùng mặt `qc-lipsync` xác nhận số pixel khoang miệng/lưỡi tăng vọt từ `94–99` pixel (miệng khép `X` đầu/cuối cảnh) lên `594` pixel (cảnh 1, khẩu hình `D`) và `404` pixel (cảnh 2, khẩu hình `C`) đúng khung thoại, rồi khép lại ở cuối cảnh ([lipsync-review.png](../outputs/lipsync-2d/lipsync-qc/lipsync-review.png)).
- **Tách mặt nạ đổi màu sản phẩm** ([outputs/batch/color-qc/color-qc-report.json](../outputs/batch/color-qc/color-qc-report.json)):
  - Kiểm trên `9` khung mẫu (`18,66` triệu điểm ảnh): sai khác ngoài mặt nạ vải áo `outsideGarmentMaskDiff = 0` pixel, ngoài vùng cho phép `outsideAllowedRegion = 0` pixel, giữ nguyên khuy áo và logo ngực. Chưa cần gọi mô hình phân đoạn nặng (**SAM 2**) cho tài sản thiết kế chuẩn.
- **Nhất quán nhân vật 2D** ([outputs/animation-2d/qc/character-qc-report.json](../outputs/animation-2d/qc/character-qc-report.json)):
  - Nhân vật `minh-student` giữ đúng thứ tự 5 mốc giải phẫu dọc (`hair < skin < scarf < shirt < pants`) qua cả hai bối cảnh; độ lệch tỷ lệ vị trí khăn quàng tối đa chỉ `0.0260` (`2.6%`) và thân áo `0.0492` (`4.92%`, dưới ngưỡng `8%`).

## 3. Bảng thẩm định giấy phép và quyết định cho từng công cụ

| Công cụ | Nhóm bài toán | Giấy phép mã nguồn | Giấy phép trọng số / phụ thuộc | An toàn thương mại | Quyết định |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Piper TTS (`vi_VN-vais1000-medium`)** | Giọng đọc neural tiếng Việt trên CPU | `MIT` | Tập dữ liệu VAIS-1000 theo `CC BY 4.0` (kèm `MODEL_CARD.txt`); tầng phonemizer `espeak-ng` cách ly qua container CLI | Có (ghi công `CC BY 4.0` + cách ly CLI) | **Đã tích hợp & nghiệm thu (`P2-02`)** trong `studio-piper:local`; giảm `50%` WER Whisper trên CPU. |
| **Rhubarb Lip Sync (`v1.13.0`)** | Phân tích âm vị WAV sang khẩu hình 2D (`A–H, X`) | `MIT` | PocketSphinx (`BSD-2-Clause`) | Có | **Đã tích hợp & nghiệm thu (`P2-03`)** trong `studio-rhubarb:local` + `src/lipsync-2d.mjs` và `qc-lipsync`. |
| **PixiJS / D3.js** | Đồ họa 2D tăng tốc WebGL & trực quan hóa dữ liệu | `MIT` / `ISC` | Không có trọng số AI | Có | **Chọn theo nhu cầu cảnh** vì chạy trực tiếp trong trình biên dịch HTML của HyperFrames/Lemo. |
| **Manim Community** | Hoạt họa toán học và hình học giải thích | `MIT` | Cần lưu ý phụ thuộc runtime LaTeX / FFmpeg ở tầng hệ điều hành | Có (qua CLI) | **Hoãn**: Canvas 2D + Lemo đã dựng gọn tập triết học 3 cảnh mà không cần cài chuỗi Python + TeX lớn. |
| **SAM 2 / MediaPipe** | Tách nền chủ thể video & bắt landmark cơ thể | `Apache-2.0` | Trọng số SAM 2 và MediaPipe đều `Apache-2.0` | Có | **Hoãn tới khi nhập cảnh quay thật**: tài sản vector/PNG hiện đạt `0` pixel rò mặt nạ. |
| **Real-ESRGAN** | Phóng ảnh/video raster lên `4K` | `BSD-3-Clause` | Rà soát từng tệp trọng số trước khi thương mại hóa | Có điều kiện | **Hoãn**: cần GPU/Vulkan và nguồn ảnh chụp `1080p` thực tế; đồ họa SVG hiện xuất thẳng `4K` gốc. |
| **RIFE** | Nội suy khung hình mượt từ nguồn FPS thấp | `MIT` | Kiểm tra nhánh trọng số cụ thể | Có điều kiện | **Hoãn**: toàn bộ cảnh nội bộ đã xuất gốc `30/60 fps` (`SSIM = 1.0`). |
| **Demucs** | Tách lời nói khỏi nhạc nền và tiếng ồn | `MIT` | Trọng số chính thức `MIT` | Có | **Hoãn**: rãnh `narration.wav` hiện sinh/thu tách rời từ gốc (`outsideCueFrames = 0`). |
| **Blender / MCP for Blender / eSpeak NG** | Render cảnh/rig 3D, cầu nối MCP dựng cảnh giới hạn (`P3-03`) & TTS đối chứng | `GPL-2.0+` / `GPL-3.0-or-later` | `GPL` | Dùng cục bộ qua tiến trình tách biệt; cần rà soát GPL riêng nếu phân phối lại | **Giữ tách tiến trình container/MCP stdio** (`studio-blender:local`, `studio-mcp-for-blender:local`, `studio-espeak:local`), không đóng gói mã GPL vào `video-studio/`. |
| **ControlNet / IP-Adapter / AnimateDiff** | Điều khiển dáng, giữ nhận diện & sinh video diffusion | `Apache-2.0` | **Cảnh báo**: phụ thuộc checkpoint nền (SDXL OpenRAIL có điều kiện; `Flux.1-dev` phi thương mại) | Phụ thuộc từng checkpoint | **Từ chối trên máy chủ CPU hiện tại**: thiếu GPU CUDA và rủi ro giấy phép checkpoint hỗn hợp. |
| **LivePortrait / MuseTalk** | Diễn hoạt và nhép môi khuôn mặt người thật | `Apache-2.0` / `MIT` | **Cảnh báo đỏ**: nhiều bản phát hành kéo theo trọng số `InsightFace` hoặc dữ liệu **phi thương mại** | **Không mặc định** | **Chặn thương mại mặc định**: chỉ xét lại khi thay toàn bộ trọng số thương mại hợp lệ và có văn bản đồng ý của chủ thể khuôn mặt. |

Xem thêm kiến trúc hệ thống tại [ARCHITECTURE.md](./ARCHITECTURE.md) và quy trình kiểm định tại [TESTING.md](./TESTING.md).
