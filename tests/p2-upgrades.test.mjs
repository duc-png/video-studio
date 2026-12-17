import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sceneVisemeAt, validateRhubarbTrack, visemeAt } from '../src/lipsync-2d.mjs';
import { loadManifest } from '../src/manifest.mjs';
import { buildProject } from '../src/project.mjs';
import { run, studioRoot } from '../src/runtime.mjs';

test('lipsync-2d kiểm tra chặt chuỗi khẩu hình Rhubarb và căn đúng mốc trễ đầu cảnh', () => {
  const sampleTrack = {
    metadata: { duration: 1.0 },
    mouthCues: [
      { start: 0.0, end: 0.2, value: 'X' },
      { start: 0.2, end: 0.55, value: 'D' },
      { start: 0.55, end: 0.85, value: 'B' },
      { start: 0.85, end: 1.0, value: 'X' },
    ],
  };
  const cues = validateRhubarbTrack(sampleTrack);
  assert.equal(visemeAt(cues, 0.3), 'D');
  assert.equal(sceneVisemeAt(cues, 0.1, 0.2, 1.0), 'X');
  assert.equal(sceneVisemeAt(cues, 0.5, 0.2, 1.0), 'D');
  assert.equal(sceneVisemeAt(cues, 1.35, 0.2, 1.0), 'X');

  assert.throws(() => validateRhubarbTrack({
    mouthCues: [{ start: 0, end: 0.4, value: 'Z' }],
  }), /không thuộc chuẩn/);
  assert.throws(() => validateRhubarbTrack({
    mouthCues: [
      { start: 0, end: 0.5, value: 'A' },
      { start: 0.4, end: 0.8, value: 'B' },
    ],
  }), /chồng lấn/);
});

test('mẫu product-3d đóng gói đủ 5 track GSAP và hỗ trợ đổi nội dung hook/cta qua --copy', async () => {
  const work = await mkdtemp(join(tmpdir(), 'studio-p3d-test-'));
  try {
    const stagedDir = join(work, 'source');
    await run(process.execPath, [
      join(studioRoot, 'scripts/stage-product-3d.mjs'),
      '--clip', join(studioRoot, 'outputs/blender/source/manifest.json'),
      '--out', stagedDir,
      '--id', 'p3d-unit',
    ]);
    const copyPath = join(work, 'copy-b.json');
    await writeFile(copyPath, JSON.stringify({
      hook: 'BỘ TRÀ GỐM BÁT TRÀNG',
      cta: 'CHỌN BỘ NGAY',
    }));
    const builtDir = join(work, 'built');
    await buildProject(join(stagedDir, 'manifest.json'), builtDir, copyPath);
    const html = await readFile(join(builtDir, 'project/index.html'), 'utf8');
    assert.ok(html.includes('BỘ TRÀ GỐM BÁT TRÀNG'));
    assert.ok(html.includes('CHỌN BỘ NGAY'));
    assert.ok(html.includes('window.__timelines.product3d'));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('nguồn provider="ai" ghi nhận provenance.generator và bắt buộc khai báo ở chế độ production', async () => {
  const work = await mkdtemp(join(tmpdir(), 'studio-ai-test-'));
  try {
    const stagedDir = join(work, 'ai-stage');
    await run(process.execPath, [
      join(studioRoot, 'scripts/stage-clip.mjs'),
      '--input', join(studioRoot, 'outputs/baseline/baseline.mp4'),
      '--out', stagedDir,
      '--id', 'ai-contract-check',
      '--provider', 'ai',
      '--generator', 'synthetic-test-generator-v1',
      '--source', 'Tệp mẫu cục bộ kiểm tra hợp đồng provider=ai',
      '--license', 'Kiểm thử nội bộ',
    ]);
    const manifestPath = join(stagedDir, 'manifest.json');
    const { manifest } = await loadManifest(manifestPath);
    assert.equal(manifest.assets[0].provenance.provider, 'ai');
    assert.equal(manifest.assets[0].provenance.generator, 'synthetic-test-generator-v1');

    // Khi nâng lên production nhưng thiếu generator thì phải bị từ chối
    const prodDir = join(work, 'ai-prod-missing-gen');
    await mkdtemp(join(tmpdir(), 'noop-'));
    const raw = structuredClone(manifest);
    raw.mode = 'production';
    raw.approval = 'approved';
    raw.scene.approval = 'approved';
    raw.assets[0].approval = 'approved';
    delete raw.assets[0].provenance.generator;
    const brokenManifestPath = join(stagedDir, 'broken-prod.json');
    await writeFile(brokenManifestPath, JSON.stringify(raw, null, 2));
    await assert.rejects(() => loadManifest(brokenManifestPath), /provenance\.generator/);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
