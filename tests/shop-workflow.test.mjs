import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runBatch } from '../src/batch.mjs';
import { digest, loadManifest } from '../src/manifest.mjs';
import { buildProject, readBuiltProject } from '../src/project.mjs';
import { renderRuntime, run, studioRoot } from '../src/runtime.mjs';
import {
  DEFAULT_SHOP_CTA,
  exportGarmentShopVariants,
  listGarmentTemplates,
  stageGarmentShopProject,
  verifyShopVariantInvariance,
} from '../src/shop-workflow.mjs';

async function makeTinyGarmentMp4(filePath, frames = 12) {
  const runtime = renderRuntime();
  await run(runtime.ffmpeg, [
    '-v', 'error',
    '-f', 'lavfi',
    '-i', `color=c=0x23395d:s=360x480:r=30:d=${(frames / 30).toFixed(3)}`,
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    filePath,
  ]);
}

test('shop-workflow liệt kê mẫu may mặc, đặt CTA mặc định ĐẶT NGAY và giữ nguyên tài sản nguồn khi xuất 2 biến thể chữ', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-shop-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const templates = listGarmentTemplates();
  assert.ok(templates.length >= 3);
  assert.ok(templates.every(item => item.defaultCta === 'ĐẶT NGAY'));
  assert.equal(DEFAULT_SHOP_CTA, 'ĐẶT NGAY');

  const inputClip = join(root, 'input-garment.mp4');
  await makeTinyGarmentMp4(inputClip, 12);
  const inputBg = join(root, 'locked-bg.svg');
  await copyFile(join(studioRoot, 'fixtures/polo/background.svg'), inputBg);

  const beforeClipSha = digest(await readFile(inputClip));
  const beforeBgSha = digest(await readFile(inputBg));
  const beforeFontSha = digest(await readFile(join(studioRoot, 'fixtures/polo/polo-bold.ttf')));

  const variantsOut = join(root, 'shop-campaign');
  const { report } = await exportGarmentShopVariants({
    garmentTemplate: 'polo-vertical-9x16',
    clipPath: inputClip,
    backgroundPath: inputBg,
    projectId: 'shop-unit-polo',
    variants: [
      { variantId: 'variant-a', hook: 'ÁO POLO DỆT KIM\nTHOÁNG MÁT' },
      { variantId: 'variant-b', hook: 'GIỮ PHOM CHUẨN\nÍT NHĂN', cta: 'CHỌN SIZE NGAY' },
    ],
    outputDir: variantsOut,
    renderMp4: false,
  });

  // 1. Xác nhận tệp nguồn gốc tuyệt đối không bị sửa đổi
  assert.equal(digest(await readFile(inputClip)), beforeClipSha);
  assert.equal(digest(await readFile(inputBg)), beforeBgSha);
  assert.equal(digest(await readFile(join(studioRoot, 'fixtures/polo/polo-bold.ttf'))), beforeFontSha);
  assert.equal(report.sourceFilesUnmodified, true);
  assert.equal(report.invariance.passed, true);

  // 2. Xác nhận CTA mặc định là ĐẶT NGAY ở bản A và đã đổi ở bản B, trong khi background + framing + garment.mp4 trùng từng byte
  assert.equal(report.variants[0].cta, 'ĐẶT NGAY');
  assert.equal(report.variants[1].cta, 'CHỌN SIZE NGAY');
  const builtA = await readBuiltProject(report.variants[0].directory);
  const builtB = await readBuiltProject(report.variants[1].directory);
  assert.deepEqual(builtA.manifest.scene.framing, builtB.manifest.scene.framing);
  assert.deepEqual(builtA.manifest.assets, builtB.manifest.assets);
  assert.ok(builtA.files.get('assets/garment.mp4').equals(builtB.files.get('assets/garment.mp4')));
  assert.ok(builtA.files.get('assets/background.svg').equals(builtB.files.get('assets/background.svg')));
  assert.match(builtA.files.get('index.html').toString('utf8'), /ĐẶT NGAY/);
  assert.match(builtB.files.get('index.html').toString('utf8'), /CHỌN SIZE NGAY/);

  // 3. Nếu một biến thể cố tình đổi framing ngoài hook/cta thì verifyShopVariantInvariance phải từ chối
  const tamperedManifestPath = join(root, 'tampered-manifest.json');
  const tampered = structuredClone(builtA.manifest);
  tampered.assets = JSON.parse(await readFile(report.sharedSourceManifest, 'utf8')).assets;
  tampered.scene.framing.top += 20;
  await writeFile(tamperedManifestPath, JSON.stringify(tampered));
  // Đặt cùng thư mục shared-source để loadManifest tìm được tệp
  const sharedTampered = join(variantsOut, 'shared-source', 'tampered.json');
  await writeFile(sharedTampered, JSON.stringify(tampered));
  const tamperedBuildDir = join(root, 'tampered-build');
  await buildProject(sharedTampered, tamperedBuildDir, { hook: 'LỆCH KHUNG', cta: 'ĐẶT NGAY' });
  await assert.rejects(
    verifyShopVariantInvariance([report.variants[0].directory, tamperedBuildDir]),
    /ngoài hai trường hook và cta/,
  );
});

test('garment-clip tương thích cli build --copy, batch chống trùng và chặn SVG ở mode="production"', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-shop-batch-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const inputClip = join(root, 'clip.mp4');
  await makeTinyGarmentMp4(inputClip, 6);

  await assert.rejects(
    stageGarmentShopProject({
      garmentTemplate: 'polo-feed-4x5',
      clipPath: inputClip,
      outputDir: join(root, 'bad-prod'),
      mode: 'production',
    }),
    /PNG/,
  );

  const staged = await stageGarmentShopProject({
    garmentTemplate: 'polo-feed-4x5',
    clipPath: inputClip,
    outputDir: join(root, 'source-4x5'),
    projectId: 'shop-feed-4x5',
  });
  assert.equal(staged.manifest.canvas.width, 1080);
  assert.equal(staged.manifest.canvas.height, 1350);
  assert.equal(staged.manifest.scene.cta, 'ĐẶT NGAY');

  // Kiểm tra build --copy khi tệp JSON chỉ truyền hook (tự động gán CTA mặc định ĐẶT NGAY)
  const copyHookOnlyPath = join(root, 'copy-hook-only.json');
  await writeFile(copyHookOnlyPath, JSON.stringify({ hook: 'PHỐI ĐỒ CÔNG SỞ' }));
  const builtCopyDir = join(root, 'built-copy');
  await buildProject(staged.manifestPath, builtCopyDir, copyHookOnlyPath);
  const builtCopy = await readBuiltProject(builtCopyDir);
  assert.equal(builtCopy.manifest.scene.hook, 'PHỐI ĐỒ CÔNG SỞ');
  assert.equal(builtCopy.manifest.scene.cta, 'ĐẶT NGAY');

  // Kiểm tra chạy qua batch.mjs với 2 biến thể chữ + 1 mục trùng để xác nhận chống trùng
  const batchSpecPath = join(root, 'shop-batch.json');
  await writeFile(batchSpecPath, JSON.stringify({
    schemaVersion: 1,
    batchId: 'shop-garment-batch',
    items: [
      { itemId: 'hook-one', manifest: staged.manifestPath, copy: { hook: 'MẶC MÁT MÙA HÈ' } },
      { itemId: 'hook-two', manifest: staged.manifestPath, copy: { hook: 'CO GIÃN BỐN CHIỀU', cta: 'MUA NGAY' } },
      { itemId: 'hook-one-dup', manifest: staged.manifestPath, copy: { hook: 'MẶC MÁT MÙA HÈ', cta: 'ĐẶT NGAY' } },
    ],
  }));
  const batchReport = await runBatch(batchSpecPath, join(root, 'batch-out'));
  assert.equal(batchReport.totals.completed, 2);
  assert.equal(batchReport.totals.deduplicated, 1);
  const loadedDupSource = await loadManifest(join(root, 'batch-out/items/hook-one/manifest.json'));
  assert.equal(loadedDupSource.manifest.scene.cta, 'ĐẶT NGAY');
});

test('cli flowkit hỗ trợ --action list và --container-output-prefix cho ánh xạ thư mục container cục bộ', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-fk-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const approvedOut = join(root, 'host-flowkit-output');
  await mkdir(join(approvedOut, 'proj-1'), { recursive: true });
  const mp4File = join(approvedOut, 'proj-1', 'clip.mp4');
  await makeTinyGarmentMp4(mp4File, 6);

  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/health') {
      res.end(JSON.stringify({ status: 'ok', version: '1.3.1', extension_connected: true }));
    } else if (url.pathname === '/api/flow/status') {
      res.end(JSON.stringify({ connected: true, flow_project_id: 'fp-1' }));
    } else if (url.pathname === '/api/providers/status') {
      res.end(JSON.stringify({ default: 'flow', providers: [] }));
    } else if (url.pathname === '/api/projects') {
      res.end(JSON.stringify([{ id: 'proj-1', video_model_family: 'veo_3_1' }]));
    } else if (url.pathname === '/api/projects/proj-1') {
      res.end(JSON.stringify({ id: 'proj-1', video_model_family: 'veo_3_1' }));
    } else if (url.pathname === '/api/videos') {
      res.end(JSON.stringify([]));
    } else if (url.pathname === '/api/provider-jobs') {
      res.end(JSON.stringify([]));
    } else if (url.pathname === '/api/requests') {
      res.end(JSON.stringify([{
        id: 'req_flow_01',
        project_id: 'proj-1',
        type: 'GENERATE_VIDEO',
        provider: 'flow',
        status: 'COMPLETED',
        output_url: '/state/output/proj-1/clip.mp4',
      }]));
    } else if (url.pathname === '/api/requests/req_flow_01') {
      res.end(JSON.stringify({
        id: 'req_flow_01',
        project_id: 'proj-1',
        type: 'GENERATE_VIDEO',
        provider: 'flow',
        status: 'COMPLETED',
        output_url: '/state/output/proj-1/clip.mp4',
      }));
    } else {
      res.statusCode = 404;
      res.end(JSON.stringify({ detail: 'not found' }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const listed = JSON.parse(await run(process.execPath, [
    join(studioRoot, 'src/cli.mjs'),
    'flowkit', '--action', 'list', '--base-url', baseUrl,
  ], { capture: true }));
  assert.equal(listed.requests.length, 1);
  assert.equal(listed.requests[0].jobId, 'req_flow_01');

  const resumed = JSON.parse(await run(process.execPath, [
    join(studioRoot, 'src/cli.mjs'),
    'flowkit',
    '--action', 'resume',
    '--base-url', baseUrl,
    '--job-id', 'req_flow_01',
    '--approved-output-dir', approvedOut,
    '--container-output-prefix', '/state/output',
    '--out', join(root, 'ingested'),
    '--build-out', join(root, 'built'),
    '--id', 'fk-cli-mapped',
  ], { capture: true }));
  assert.equal(resumed.manifestProvenance.sourceJobId, 'req_flow_01');
  assert.equal(resumed.manifestProvenance.generator, 'flowkit:google-flow:veo_3_1');
});
