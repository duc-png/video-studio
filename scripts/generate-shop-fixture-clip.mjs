import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pinnedPackage, renderRuntime, run, runtimeRequire, studioRoot } from '../src/runtime.mjs';
import { probeVideo } from '../src/video.mjs';

const targetPath = resolve(process.argv[2] || join(studioRoot, 'fixtures/shop/garment-showcase.mp4'));
if (existsSync(targetPath)) {
  throw new Error(`Tệp clip mẫu shop đã tồn tại: ${targetPath}`);
}

pinnedPackage('sharp');
const sharp = runtimeRequire('sharp');
const runtime = renderRuntime();
const fgSvg = await readFile(join(studioRoot, 'fixtures/polo/foreground.svg'));
const width = 872;
const height = 1112;
const totalFrames = 90;

const fgRaster = await sharp(fgSvg)
  .extract({ left: 104, top: 380, width, height })
  .png()
  .toBuffer();

const scratch = await mkdtemp(join(tmpdir(), 'studio-shop-fixture-'));
try {
  for (let i = 0; i < totalFrames; i++) {
    const phase = Math.sin((i / totalFrames) * Math.PI * 2);
    const dy = Math.round(phase * 6);
    const tone = 242 + Math.round(phase * 3);
    const framePng = await sharp({
      create: {
        width,
        height,
        channels: 4,
        background: { r: tone, g: 243, b: 249, alpha: 1 },
      },
    })
      .composite([{ input: fgRaster, left: 0, top: dy }])
      .png()
      .toBuffer();
    const name = `frame-${String(i + 1).padStart(4, '0')}.png`;
    await sharp(framePng).toFile(join(scratch, name));
  }

  await mkdir(dirname(targetPath), { recursive: true });
  await run(runtime.ffmpeg, [
    '-v', 'error',
    '-framerate', '30',
    '-i', join(scratch, 'frame-%04d.png'),
    '-c:v', 'libx264',
    '-crf', '18',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    targetPath,
  ]);
  const probe = await probeVideo(runtime, targetPath);
  const video = probe.streams.find(s => s.codec_type === 'video');
  console.log(JSON.stringify({
    path: targetPath,
    width: video.width,
    height: video.height,
    fps: video.r_frame_rate,
    frames: Number(video.nb_read_frames),
  }, null, 2));
} finally {
  await rm(scratch, { recursive: true, force: true });
}
