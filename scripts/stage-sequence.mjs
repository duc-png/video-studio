import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { digest, loadManifest } from '../src/manifest.mjs';
import { renderRuntime, run, runtimeRequire } from '../src/runtime.mjs';
import { inspectVideo } from '../src/video.mjs';

const { values } = parseArgs({
  options: {
    frames: { type: 'string' },
    out: { type: 'string' },
    id: { type: 'string' },
    fps: { type: 'string' },
    source: { type: 'string' },
    credit: { type: 'string' },
    'blend-sha256': { type: 'string' },
  },
});

if (!values.frames || !values.out) {
  throw new Error('Dùng --frames THU_MUC_PNG --out THU_MUC_DICH [--id PROJECT_ID] [--fps 30].');
}

const sharp = runtimeRequire('sharp');
const runtime = renderRuntime();
const framesDir = resolve(values.frames);
const output = resolve(values.out);
const fps = Number.parseInt(values.fps || '30', 10);
assert.ok([24, 25, 30, 60].includes(fps), 'FPS chuỗi khung hình phải thuộc 24, 25, 30 hoặc 60.');

const entries = (await readdir(framesDir)).filter(name => /^frame-\d{4}\.png$/.test(name)).sort();
assert.ok(entries.length >= 24, `Chuỗi PNG cần tối thiểu 24 khung hình (hiện có ${entries.length}).`);

for (let i = 0; i < entries.length; i++) {
  const expected = `frame-${String(i + 1).padStart(4, '0')}.png`;
  assert.equal(entries[i], expected, `Chuỗi khung hình bị đứt quãng tại vị trí ${i + 1}: thấy ${entries[i]}, cần ${expected}.`);
}

let width = 0;
let height = 0;
const frameDigests = [];
const sampleIndices = [0, Math.floor(entries.length / 3), Math.floor((entries.length * 2) / 3)];
const sampleRaws = [];

for (const [idx, name] of entries.entries()) {
  const bytes = await readFile(join(framesDir, name));
  frameDigests.push(`${name}:${digest(bytes)}`);
  const meta = await sharp(bytes).metadata();
  if (idx === 0) {
    width = meta.width;
    height = meta.height;
    assert.ok(width >= 320 && height >= 240, 'Kích thước khung PNG quá nhỏ.');
  } else {
    assert.equal(meta.width, width, `${name} sai chiều rộng (${meta.width} !== ${width}).`);
    assert.equal(meta.height, height, `${name} sai chiều cao (${meta.height} !== ${height}).`);
  }
  if (sampleIndices.includes(idx)) {
    const raw = await sharp(bytes).removeAlpha().raw().toBuffer();
    let mean = 0;
    for (let k = 0; k < raw.length; k++) mean += raw[k];
    mean /= raw.length;
    let variance = 0;
    for (let k = 0; k < raw.length; k++) variance += (raw[k] - mean) ** 2;
    const stdDev = Math.sqrt(variance / raw.length);
    assert.ok(stdDev >= 8, `Khung hình ${name} quá phẳng hoặc rỗng (stdDev=${stdDev.toFixed(2)}).`);
    sampleRaws.push(raw);
  }
}

let turnDiffPixels = 0;
for (let k = 0; k < sampleRaws[0].length; k += 3) {
  const d = Math.abs(sampleRaws[0][k] - sampleRaws[1][k]) +
    Math.abs(sampleRaws[0][k + 1] - sampleRaws[1][k + 1]) +
    Math.abs(sampleRaws[0][k + 2] - sampleRaws[1][k + 2]);
  if (d >= 24) turnDiffPixels++;
}
assert.ok(turnDiffPixels >= 1000, `Chuỗi khung hình 3D không có chuyển động xoay rõ rệt (${turnDiffPixels} pixel đổi).`);

let blenderMeta = null;
try {
  blenderMeta = JSON.parse(await readFile(join(framesDir, 'scene-metadata.json'), 'utf8'));
} catch {}

const sequenceSha256 = digest(Buffer.from(`${frameDigests.join('\n')}\n`));
const durationFrames = entries.length;
const projectId = (values.id || 'ceramic-turntable').slice(0, 64);

await mkdir(dirname(output), { recursive: true });
await mkdir(output);

try {
  const mp4Path = join(output, 'source.mp4');
  await run(runtime.ffmpeg, [
    '-v', 'error', '-xerror',
    '-framerate', String(fps),
    '-i', join(framesDir, 'frame-%04d.png'),
    '-frames:v', String(durationFrames),
    '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p',
    '-g', String(fps), '-movflags', '+faststart',
    mp4Path,
  ]);

  const canvas = { width, height, fps, durationFrames };
  const probe = await inspectVideo(runtime, mp4Path, { canvas, scene: { durationFrames } }, { source: true });
  const mp4Sha256 = digest(await readFile(mp4Path));
  const versionInfo = blenderMeta?.blenderVersion ? `Blender ${blenderMeta.blenderVersion} (${blenderMeta.engine} CPU)` : 'Blender headless';

  const manifest = {
    schemaVersion: 1,
    projectId,
    template: 'clip',
    mode: 'synthetic',
    approval: 'test-only',
    canvas,
    audio: 'silent',
    scene: {
      sceneId: `${projectId}-clip`,
      approval: 'test-only',
      video: `${projectId}-video`,
      startFrame: 0,
      durationFrames,
      sourceStartFrame: 0,
    },
    assets: [{
      assetId: `${projectId}-video`,
      versionId: 'v1',
      role: 'video',
      path: 'source.mp4',
      sha256: mp4Sha256,
      approval: 'test-only',
      frames: durationFrames,
      provenance: {
        provider: 'blender',
        source: values.source || `Chuỗi ${durationFrames} khung PNG render từ scripts/blender-turntable.py bằng ${versionInfo}`,
        license: 'Mô hình 3D thủ tục gốc của dự án cho bài thử tích hợp.',
        credit: values.credit || 'Render tách biệt qua Blender headless container (GPL-3.0 CLI boundary).',
        ...(values['blend-sha256'] ? { blendSha256: values['blend-sha256'] } : {}),
        sourceSha256: sequenceSha256,
        normalization: `Kiểm tra đủ ${durationFrames} khung PNG ${width}x${height} liên tục và đóng gói H.264 ${fps}fps.`,
      },
    }],
  };

  const manifestPath = join(output, 'manifest.json');
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(join(output, 'sequence-check.json'), `${JSON.stringify({
    frameCount: durationFrames,
    width,
    height,
    fps,
    turnDiffPixels,
    sequenceSha256,
    mp4Sha256,
    blenderMeta,
    probe: { ...probe, format: { ...probe.format, filename: 'source.mp4' } },
  }, null, 2)}\n`);
  await loadManifest(manifestPath);
  console.log(`Đã kiểm chuỗi ${durationFrames} khung PNG Blender và tạo manifest tại ${output}.`);
} catch (error) {
  await rm(output, { recursive: true, force: true });
  throw error;
}
