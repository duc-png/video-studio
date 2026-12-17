import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadManifest } from '../src/manifest.mjs';
import { renderRuntime, run } from '../src/runtime.mjs';
import { probeVideo } from '../src/video.mjs';

async function fileHash(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

const options = Object.fromEntries(['input', 'out', 'id', 'provider', 'generator', 'source-job-id', 'source', 'license', 'credit'].map(key => [key, { type: 'string' }]));
const { values } = parseArgs({ options });
const { input, out, id, provider = 'local', generator, 'source-job-id': sourceJobId, source, license, credit } = values;
if (![input, out, id, source, license].every(Boolean) || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) ||
  !['local', 'ai'].includes(provider) || extname(input).toLowerCase() !== '.mp4' ||
  (sourceJobId !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$/.test(sourceJobId))) {
  throw new Error('Dùng --input FILE.mp4 --out THU_MUC --id ID --source NGUON --license QUYEN [--provider local|ai] [--generator MO_HINH] [--source-job-id JOB_ID] [--credit TEN].');
}

const runtime = renderRuntime();
const original = resolve(input);
const target = resolve(out);
const originalHash = await fileHash(original);
const probe = await probeVideo(runtime, original);
const video = probe.streams.find(stream => stream.codec_type === 'video');
if (!video || !probe.format.format_name.split(',').includes('mp4')) throw new Error('Tệp nguồn phải chứa video MP4.');

const preserve = probe.streams.length === 1 && video.codec_name === 'h264' &&
  ['yuv420p', 'yuvj420p'].includes(video.pix_fmt) && video.r_frame_rate === '30/1' && video.avg_frame_rate === '30/1' &&
  video.width >= 16 && video.height >= 16 && video.width <= 4096 && video.height <= 4096 &&
  video.width % 2 === 0 && video.height % 2 === 0 && (video.sample_aspect_ratio === '1:1' || !video.sample_aspect_ratio) &&
  !video.side_data_list?.some(side => side.rotation) && Math.abs(Number(probe.format.duration) - Number(video.nb_read_frames) / 30) <= 0.001;

await mkdir(dirname(target), { recursive: true });
await mkdir(target);
try {
  const path = join(target, 'source.mp4');
  if (preserve) {
    await copyFile(original, path);
  } else {
    await run(runtime.ffmpeg, [
      '-v', 'error', '-xerror', '-i', original, '-map', '0:v:0', '-an', '-sn', '-dn',
      '-vf', "fps=30,scale=w='min(iw,4096)':h='min(ih,4096)':force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1",
      '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path,
    ]);
  }
  if (await fileHash(original) !== originalHash) throw new Error('Tệp đầu vào thay đổi trong khi chuẩn bị clip.');
  const result = await probeVideo(runtime, path);
  const [{ width, height, nb_read_frames }] = result.streams;
  const durationFrames = Number(nb_read_frames);
  const manifest = {
    schemaVersion: 1, projectId: id, template: 'clip', mode: 'synthetic', approval: 'test-only',
    canvas: { width, height, fps: 30, durationFrames }, audio: 'silent',
    scene: { sceneId: 'main', approval: 'test-only', video: 'source-video', startFrame: 0, sourceStartFrame: 0, durationFrames },
    assets: [{
      assetId: 'source-video', versionId: 'v1', role: 'video', path: 'source.mp4', sha256: await fileHash(path), approval: 'test-only', frames: durationFrames,
      provenance: {
        provider, source, license,
        ...(generator ? { generator } : {}),
        ...(sourceJobId ? { sourceJobId } : {}),
        ...(credit ? { credit } : {}),
        sourceSha256: originalHash,
        normalization: preserve ? 'Sao chép nguyên byte.' : 'Chuẩn hóa H.264 yuv420p, 30 fps, pixel vuông, bỏ các luồng ngoài hình.',
      },
    }],
  };
  const manifestPath = join(target, 'manifest.json');
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  await loadManifest(manifestPath);
  await writeFile(join(target, 'probe.json'), `${JSON.stringify({ ...result, format: { ...result.format, filename: 'source.mp4' } }, null, 2)}\n`);
  console.log(`Đã chuẩn bị ${basename(original)} tại ${target}.`);
} catch (error) {
  await rm(target, { recursive: true, force: true });
  throw error;
}
