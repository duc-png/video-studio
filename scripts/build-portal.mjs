import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const studioRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const portalDir = join(studioRoot, 'portal');
const withVideos = process.argv.includes('--with-videos');

const DOC_MANIFEST = [
  { id: 'readme', path: 'README.md', title: 'Tổng quan & Chạy nhanh', group: 'Bắt đầu' },
  { id: 'architecture', path: 'docs/ARCHITECTURE.md', title: 'Kiến trúc & Ranh giới 6 repo', group: 'Bắt đầu' },
  { id: 'roadmap', path: 'docs/ROADMAP.md', title: 'Lộ trình & Mốc nghiệm thu', group: 'Quản lý tiến độ' },
  { id: 'progress', path: 'docs/PROGRESS.md', title: 'Tiến độ thực tế', group: 'Quản lý tiến độ' },
  { id: 'tasks', path: 'docs/TASKS.md', title: 'Danh sách công việc', group: 'Quản lý tiến độ' },
  { id: 'cookbook', path: 'docs/WORKFLOW_COOKBOOK.md', title: 'Sổ tay 6 Workflow', group: 'Hướng dẫn sử dụng' },
  { id: 'cli', path: 'docs/CLI_AND_MANIFEST.md', title: 'CLI (17 lệnh) & Manifest v1', group: 'Hướng dẫn sử dụng' },
  { id: 'testing', path: 'docs/TESTING.md', title: 'Kiểm thử & Lệnh tái hiện', group: 'Chất lượng & Vận hành' },
  { id: 'specialists', path: 'docs/SPECIALIST_TOOLS.md', title: 'Đánh giá công cụ P1/P2', group: 'Chất lượng & Vận hành' },
  { id: 'operations', path: 'docs/OPERATIONS.md', title: 'Vận hành & Cổng phân phối', group: 'Chất lượng & Vận hành' },
];

const SHOWCASE_ITEMS = [
  {
    id: 'shop-01',
    badge: 'SHOP-01 · Mới',
    title: 'Luồng Shop May Mặc (2 biến thể chữ A/B)',
    template: 'garment-clip',
    specs: '1080×1920 · 30 fps · 3,0s · CTA mặc định ĐẶT NGAY',
    description: 'Chọn mẫu may mặc, nhập clip MP4 cục bộ, xuất 2 biến thể chữ giữ nguyên 100% nền, khung framing và tệp nguồn.',
    imageSrc: 'outputs/shop/review-strip.png',
    imageOut: 'shop-review.png',
    videoSrc: 'outputs/shop/polo-9x16-campaign/variants/variant-a/scene.mp4',
    videoOut: 'shop-variant-a.mp4',
    docId: 'testing',
  },
  {
    id: 'blender-mcp',
    badge: 'P3-03 · 6/6 Live',
    title: 'Dựng cảnh 3D qua MCP for Blender',
    template: 'product-3d',
    specs: '1280×720 · 30 fps · 1,2s · Render cách ly -Y',
    description: 'Kết nối MCP JSON-RPC stdio thật (BLENDER_MCP_SAFE_MODE=1), dựng bàn xoay, lưu .blend mới, render tắt script và xuất từ OpenMotion Studio.',
    imageSrc: 'outputs/blender-mcp-live/review-strip.png',
    imageOut: 'blender-mcp-review.png',
    videoSrc: 'outputs/blender-mcp-live/studio/studio.mp4',
    videoOut: 'blender-mcp-studio.mp4',
    docId: 'testing',
  },
  {
    id: 'polo-ab',
    badge: 'P0A-07..09',
    title: 'Quảng cáo Áo Polo (A/B 0 pixel lệch nền)',
    template: 'polo',
    specs: '1080×1920 · 30 fps · 10,0s · GSAP 3.15.0',
    description: '4 track chỉnh sửa được trong Studio; bản B chỉ đổi hook/CTA, 0 pixel sai khác ngoài mặt nạ chữ ở 9 khung lossless.',
    imageSrc: 'outputs/polo/qc/review.png',
    imageOut: 'polo-review.png',
    videoSrc: 'outputs/polo/variant-a/polo.mp4',
    videoOut: 'polo-variant-a.mp4',
    docId: 'cookbook',
  },
  {
    id: 'batch-4k',
    badge: 'P0B-03',
    title: 'Batch đa tỷ lệ, đổi màu Emerald & dọc 4K',
    template: 'polo',
    specs: '9:16 · 4:5 (1080×1350) · 4K (2160×3840)',
    description: 'Sinh biến thể màu Emerald từ master bất biến kèm mặt nạ vải, chống trùng render và hỗ trợ --retry-failed.',
    imageSrc: 'outputs/batch/review-grid.png',
    imageOut: 'batch-review.png',
    videoSrc: 'outputs/batch/polo-campaign/items/emerald-4x5-hook-b/polo.mp4',
    videoOut: 'batch-emerald-4x5.mp4',
    docId: 'cookbook',
  },
  {
    id: 'home-goods-3d',
    badge: 'P1-04',
    title: 'Quảng cáo Gia dụng 3D 5 lớp (Cycles)',
    template: 'product-3d',
    specs: '1280×720 · 30 fps · 3,0s · 90 khung PNG',
    description: 'Cảnh xoay 360° ấm trà gốm men ngọc render tách biệt bằng Blender container, ghép hook/callout/CTA GSAP sửa được.',
    imageSrc: 'outputs/home-goods/review-strip.png',
    imageOut: 'home-goods-review.png',
    videoSrc: 'outputs/home-goods/celadon-promo/scene.mp4',
    videoOut: 'home-goods-celadon.mp4',
    docId: 'cookbook',
  },
  {
    id: 'lipsync-2d',
    badge: 'P2-03',
    title: 'Hoạt hình 2D Minh & Khớp khẩu hình Rhubarb',
    template: 'episode',
    specs: '1280×720 · 30 fps · 8,73s · Piper + Rhubarb',
    description: '9 dáng miệng Preston Blair đồng bộ giọng đọc neural tiếng Việt Piper (-16,18 LUFS) kèm kiểm định qc-lipsync.',
    imageSrc: 'outputs/lipsync-2d/lipsync-qc/lipsync-review.png',
    imageOut: 'lipsync-review.png',
    videoSrc: 'outputs/lipsync-2d/minh-dialogue/scene.mp4',
    videoOut: 'lipsync-2d.mp4',
    docId: 'specialists',
  },
  {
    id: 'philosophy',
    badge: 'P1-01 · P2-02',
    title: 'Tập Triết học 3 cảnh (Piper Neural TTS)',
    template: 'episode',
    specs: '1280×720 · 30 fps · 9,80s · -15,95 LUFS',
    description: 'Ghép 3 cảnh minh họa bằng mã Lemo kèm track phụ đề tiếng Việt; giọng Piper giảm 50% WER Whisper so với eSpeak NG.',
    imageSrc: 'outputs/philosophy/qc/scenes-review.png',
    imageOut: 'philosophy-review.png',
    videoSrc: 'outputs/philosophy-piper/three-rhythms-piper/scene.mp4',
    videoOut: 'philosophy-piper.mp4',
    docId: 'specialists',
  },
  {
    id: 'character-2d',
    badge: 'P1-02',
    title: 'Nhất quán nhân vật 2D qua 2 bối cảnh',
    template: 'episode',
    specs: 'Lệch khăn 2,60% · Thân áo 4,92% (< 8%)',
    description: 'Dùng chung tờ tham chiếu SVG và thư viện chuyển động 2D tái sử dụng, kiểm tự động 5 mốc giải phẫu dọc.',
    imageSrc: 'outputs/animation-2d/qc/consistency-review.png',
    imageOut: 'character-review.png',
    videoSrc: 'outputs/animation-2d/minh-two-scenes/scene.mp4',
    videoOut: 'character-2d.mp4',
    docId: 'cookbook',
  },
];

function extractHeadings(markdown) {
  const headings = [];
  let inCode = false;
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    if (/^`{3,}/.test(line.trim())) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const match = /^(#{2,3})\s+(.+)$/.exec(line.trim());
    if (!match) continue;
    const text = match[2].replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
    const slug = text
      .toLowerCase()
      .normalize('NFC')
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-');
    headings.push({ level: match[1].length, text, slug });
  }
  return headings;
}

async function main() {
  const dataDir = join(portalDir, 'data');
  const imagesDir = join(portalDir, 'media/images');
  const videosDir = join(portalDir, 'media/videos');
  await mkdir(dataDir, { recursive: true });
  await mkdir(imagesDir, { recursive: true });
  if (withVideos) await mkdir(videosDir, { recursive: true });

  const docs = [];
  for (const entry of DOC_MANIFEST) {
    const abs = join(studioRoot, entry.path);
    const content = (await readFile(abs, 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    docs.push({
      ...entry,
      headings: extractHeadings(content),
      content,
    });
  }

  let copiedImages = 0;
  let copiedVideos = 0;
  const showcase = [];
  for (const item of SHOWCASE_ITEMS) {
    const imgAbs = join(studioRoot, item.imageSrc);
    let poster = null;
    if (existsSync(imgAbs)) {
      await copyFile(imgAbs, join(imagesDir, item.imageOut));
      poster = `media/images/${item.imageOut}`;
      copiedImages++;
    } else if (existsSync(join(imagesDir, item.imageOut))) {
      poster = `media/images/${item.imageOut}`;
    }

    const vidAbs = join(studioRoot, item.videoSrc);
    let bundledVideo = null;
    if (withVideos && existsSync(vidAbs)) {
      await copyFile(vidAbs, join(videosDir, item.videoOut));
      bundledVideo = `media/videos/${item.videoOut}`;
      copiedVideos++;
    }

    showcase.push({
      id: item.id,
      badge: item.badge,
      title: item.title,
      template: item.template,
      specs: item.specs,
      description: item.description,
      poster,
      bundledVideo,
      localVideo: `/${item.videoSrc.replaceAll('\\', '/')}`,
      docId: item.docId,
    });
  }

  let metrics = {
    renderedDeliverables: 18,
    studioRoundtripPass: 7,
    mp4Count: 77,
    zipCount: 28,
    incurredExternalUsd: 0,
  };
  const metricsPath = join(studioRoot, 'outputs/ops/metrics.json');
  if (existsSync(metricsPath)) {
    const rawMetrics = JSON.parse(await readFile(metricsPath, 'utf8'));
    metrics = {
      renderedDeliverables: rawMetrics.totals?.renderedDeliverables ?? metrics.renderedDeliverables,
      studioRoundtripPass: rawMetrics.qcSummary?.studioRoundtripPass ?? metrics.studioRoundtripPass,
      mp4Count: rawMetrics.storage?.mp4Count ?? metrics.mp4Count,
      zipCount: rawMetrics.storage?.zipCount ?? metrics.zipCount,
      incurredExternalUsd: rawMetrics.totals?.incurredExternalUsd ?? 0,
    };
  }

  const aiBundles = [];
  const bundleDir = join(studioRoot, 'exports/ai-bundle');
  for (const name of ['01-project-handbook-vi.md', '02-project-source-and-schema.md', 'README-NOTEBOOKLM.md']) {
    const abs = join(bundleDir, name);
    aiBundles.push({
      name,
      localUrl: `/exports/ai-bundle/${name}`,
      availableLocally: existsSync(abs),
    });
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    projectName: 'AI Creative Studio (video-studio)',
    withVideos,
    summary: {
      checklistDone: 21,
      checklistTotal: 23,
      deferredIds: ['P0B-01', 'P3-02'],
      extensionDone: 1,
      extensionTotal: 1,
      extensionIds: ['SHOP-01'],
      testsPassed: 21,
      testsTotal: 21,
      testFiles: 8,
      cliCommands: 17,
      templatesCount: 6,
      metrics,
    },
    docs,
    showcase,
    aiBundles,
  };

  await writeFile(join(dataDir, 'portal-data.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    portalDir,
    docsCount: docs.length,
    showcaseCount: showcase.length,
    copiedImages,
    copiedVideos,
    withVideos,
  }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
