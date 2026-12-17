import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { digest, loadManifest } from '../src/manifest.mjs';
import { blendMotions, evaluateMotion } from '../src/motion-library.mjs';
import { evaluateChannelPublish, redactSecrets } from '../src/ops.mjs';
import { buildProject } from '../src/project.mjs';
import { run, runtimeRequire, studioRoot } from '../src/runtime.mjs';

test('episode manifest khóa chặt biên thời gian cảnh và cue phụ đề theo từng cảnh', async () => {
  const work = await mkdtemp(join(tmpdir(), 'studio-episode-'));
  try {
    const srcClip = join(studioRoot, 'outputs/philosophy/scenes/scene-1/source.mp4');
    await copyFile(srcClip, join(work, 'v1.mp4'));
    await copyFile(srcClip, join(work, 'v2.mp4'));
    await copyFile(join(studioRoot, 'outputs/animation-2d/source/narration.wav'), join(work, 'voice.wav'));
    await copyFile(join(studioRoot, 'fixtures/polo/polo-bold.ttf'), join(work, 'font.ttf'));
    await copyFile(join(studioRoot, 'fixtures/polo/font-OFL.txt'), join(work, 'font-OFL.txt'));

    const hash = async name => digest(await readFile(join(work, name)));
    const baseManifest = {
      schemaVersion: 1,
      projectId: 'episode-unit',
      template: 'episode',
      mode: 'synthetic',
      approval: 'test-only',
      canvas: { width: 1280, height: 720, fps: 30, durationFrames: 294 },
      audio: 'required',
      scenes: [
        { sceneId: 'scene-1', approval: 'test-only', video: 'vid-1', startFrame: 0, durationFrames: 147, sourceStartFrame: 0 },
        { sceneId: 'scene-2', approval: 'test-only', video: 'vid-2', startFrame: 147, durationFrames: 147, sourceStartFrame: 0 },
      ],
      narration: {
        voice: 'voice',
        font: 'caption-font',
        language: 'vi',
        cues: [
          { cueId: 'shot-1', sceneId: 'scene-1', startFrame: 6, durationFrames: 120, text: 'Câu thứ nhất nằm gọn trong cảnh một.' },
          { cueId: 'shot-2', sceneId: 'scene-2', startFrame: 153, durationFrames: 120, text: 'Câu thứ hai nằm gọn trong cảnh hai.' },
        ],
      },
      assets: [
        {
          assetId: 'vid-1', versionId: 'v1', role: 'video', path: 'v1.mp4', sha256: await hash('v1.mp4'),
          approval: 'test-only', frames: 150,
          provenance: { provider: 'lemo', source: 'Cảnh thử 1', license: 'Nội bộ' },
        },
        {
          assetId: 'vid-2', versionId: 'v1', role: 'video', path: 'v2.mp4', sha256: await hash('v2.mp4'),
          approval: 'test-only', frames: 150,
          provenance: { provider: 'lemo', source: 'Cảnh thử 2', license: 'Nội bộ' },
        },
        {
          assetId: 'voice', versionId: 'v1', role: 'narration', path: 'voice.wav', sha256: await hash('voice.wav'),
          approval: 'test-only', provenance: { source: 'eSpeak NG thử nghiệm', license: 'GPL-3.0 output' },
        },
        {
          assetId: 'caption-font', versionId: 'v1', role: 'font', path: 'font.ttf', sha256: await hash('font.ttf'),
          approval: 'approved',
          provenance: {
            source: 'Inter ExtraBold', license: 'SIL OFL 1.1',
            licenseFile: { path: 'font-OFL.txt', sha256: await hash('font-OFL.txt') },
          },
        },
      ],
    };

    const validPath = join(work, 'valid-manifest.json');
    await writeFile(validPath, JSON.stringify(baseManifest, null, 2));
    const loaded = await loadManifest(validPath);
    assert.equal(loaded.manifest.scenes.length, 2);

    const builtDir = join(work, 'built');
    await buildProject(validPath, builtDir);
    const html = await readFile(join(builtDir, 'project/index.html'), 'utf8');
    assert.ok(html.includes('id="scene-scene-1"'));
    assert.ok(html.includes('id="scene-scene-2"'));
    assert.ok(html.includes('data-caption-track="narration-vi"'));

    // Kiểm tra từ chối khi cue tràn khỏi biên cảnh đã gán (6 + 144 = 150 > 147 nhưng vẫn < 153 của cue 2)
    const overflowingCue = structuredClone(baseManifest);
    overflowingCue.narration.cues[0].durationFrames = 144;
    const invalidPath = join(work, 'invalid-cue.json');
    await writeFile(invalidPath, JSON.stringify(overflowingCue, null, 2));
    await assert.rejects(() => loadManifest(invalidPath), /nằm ngoài phạm vi thời gian của cảnh/);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('thư viện chuyển động 2D và báo cáo nhất quán nhân vật Minh đạt chuẩn', async () => {
  const walk = evaluateMotion('walk-stride', 0.4);
  const wave = evaluateMotion('wave-greet', 0.4);
  const mid = blendMotions('walk-stride', 'wave-greet', 0.4, 0.5);
  assert.ok(Math.abs(mid.rightArmAngle - (walk.rightArmAngle + wave.rightArmAngle) / 2) < 1e-6);
  assert.throws(() => evaluateMotion('unknown-motion', 1), /không tồn tại/);

  const qcReport = JSON.parse(await readFile(join(studioRoot, 'outputs/animation-2d/qc/character-qc-report.json'), 'utf8'));
  assert.equal(qcReport.consistent, true);
  assert.equal(qcReport.characterId, 'minh-student');
  assert.equal(qcReport.scenes.length, 2);
});

test('stage-sequence đóng gói chuỗi PNG Blender hợp lệ và từ chối chuỗi bị thiếu khung', async () => {
  const sharp = runtimeRequire('sharp');
  const work = await mkdtemp(join(tmpdir(), 'studio-seq-'));
  try {
    const framesDir = join(work, 'frames');
    await mkdir(framesDir);
    for (let i = 1; i <= 25; i++) {
      const boxLeft = 40 + i * 8;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">
        <rect width="640" height="360" fill="#18222d"/>
        <rect x="${boxLeft}" y="110" width="140" height="140" rx="18" fill="#6ab09e"/>
      </svg>`;
      await sharp(Buffer.from(svg)).png().toFile(join(framesDir, `frame-${String(i).padStart(4, '0')}.png`));
    }

    const stagedOut = join(work, 'staged');
    await run(process.execPath, [
      join(studioRoot, 'scripts/stage-sequence.mjs'),
      '--frames', framesDir,
      '--out', stagedOut,
      '--id', 'blender-seq-test',
      '--fps', '30',
    ]);
    const { manifest } = await loadManifest(join(stagedOut, 'manifest.json'));
    assert.equal(manifest.assets[0].provenance.provider, 'blender');
    assert.equal(manifest.canvas.durationFrames, 25);

    // Xóa 1 khung ở giữa để xác minh cổng từ chối chuỗi đứt quãng
    await rm(join(framesDir, 'frame-0010.png'));
    await assert.rejects(() => run(process.execPath, [
      join(studioRoot, 'scripts/stage-sequence.mjs'),
      '--frames', framesDir,
      '--out', join(work, 'staged-broken'),
    ]));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('ops lọc sạch bí mật và chặn mọi yêu cầu phân phối thiếu phê duyệt theo kênh', async () => {
  const scrubbed = redactSecrets({
    apiKey: 'sk-live-1234567890abcdef',
    nested: {
      auth: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload',
      url: 'https://admin:supersecret@publish.example.invalid/hook?token=my_query_tok',
      inline: 'GOOGLE_API_KEY=AIzaSySyntheticKeyValue1234567890',
    },
  });
  const serialized = JSON.stringify(scrubbed);
  assert.ok(!serialized.includes('sk-live-1234567890abcdef'));
  assert.ok(!serialized.includes('supersecret'));
  assert.ok(!serialized.includes('my_query_tok'));
  assert.ok(!serialized.includes('AIzaSySyntheticKeyValue1234567890'));

  // Dự án test-only / synthetic bắt buộc bị chặn
  const blockedSynthetic = await evaluateChannelPublish({
    manifestPath: join(studioRoot, 'outputs/polo/variant-a/manifest.json'),
    channel: 'meta-reels',
    channelApproval: { approved: true, channel: 'meta-reels', approvedBy: 'QA Lead' },
  });
  assert.equal(blockedSynthetic.technicalCompatible, true);
  assert.equal(blockedSynthetic.decision, 'blocked');
  assert.equal(blockedSynthetic.externalPushExecuted, false);

  // Dự án production + approved (PNG chuẩn sản xuất) nhưng thiếu hoặc lệch phê duyệt kênh vẫn bị chặn
  const sharp = runtimeRequire('sharp');
  const work = await mkdtemp(join(tmpdir(), 'studio-ops-'));
  try {
    for (const file of ['polo-bold.ttf', 'font-OFL.txt']) {
      await copyFile(join(studioRoot, 'fixtures/polo', file), join(work, file));
    }
    const bgPng = await sharp(await readFile(join(studioRoot, 'fixtures/polo/background.svg')))
      .resize(1080, 1920).removeAlpha().png().toBuffer();
    const fgPng = await sharp(await readFile(join(studioRoot, 'fixtures/polo/foreground.svg')))
      .resize(1080, 1920).ensureAlpha().png().toBuffer();
    await writeFile(join(work, 'background.png'), bgPng);
    await writeFile(join(work, 'foreground.png'), fgPng);

    const rawManifest = JSON.parse(await readFile(join(studioRoot, 'fixtures/polo/project.json'), 'utf8'));
    rawManifest.mode = 'production';
    rawManifest.approval = 'approved';
    rawManifest.scene.approval = 'approved';
    for (const asset of rawManifest.assets) {
      asset.approval = 'approved';
      if (asset.role === 'background') { asset.path = 'background.png'; asset.sha256 = digest(bgPng); }
      if (asset.role === 'foreground') { asset.path = 'foreground.png'; asset.sha256 = digest(fgPng); }
    }
    const prodPath = join(work, 'manifest.json');
    await writeFile(prodPath, JSON.stringify(rawManifest, null, 2));

    const missingChannelSignoff = await evaluateChannelPublish({
      manifestPath: prodPath,
      channel: 'meta-reels',
      channelApproval: null,
    });
    assert.equal(missingChannelSignoff.decision, 'blocked');

    const wrongChannelSignoff = await evaluateChannelPublish({
      manifestPath: prodPath,
      channel: 'youtube-shorts',
      channelApproval: { approved: true, channel: 'meta-reels', approvedBy: 'Brand Manager' },
    });
    assert.equal(wrongChannelSignoff.decision, 'blocked');

    const incompatibleAspect = await evaluateChannelPublish({
      manifestPath: prodPath,
      channel: 'youtube-longform',
      channelApproval: { approved: true, channel: 'youtube-longform', approvedBy: 'Brand Manager' },
    });
    assert.equal(incompatibleAspect.technicalCompatible, false);
    assert.equal(incompatibleAspect.decision, 'blocked');

    const manualReady = await evaluateChannelPublish({
      manifestPath: prodPath,
      channel: 'meta-reels',
      channelApproval: { approved: true, channel: 'meta-reels', approvedBy: 'Brand Manager' },
    });
    assert.equal(manualReady.decision, 'ready-manual-export-only');
    assert.equal(manualReady.externalPushExecuted, false);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
