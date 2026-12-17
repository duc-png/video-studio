import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readPlan } from '../src/director.mjs';
import { digest, loadManifest } from '../src/manifest.mjs';
import { renderRuntime, run, studioRoot } from '../src/runtime.mjs';
import { formatSrt } from '../src/subtitles.mjs';

const options = Object.fromEntries(['plan', 'visual', 'voices', 'out'].map(name => [name, { type: 'string' }]));
const { values } = parseArgs({ options });
const { plan: planPath, visual, voices, out } = values;
if (![planPath, visual, voices, out].every(Boolean)) throw new Error('Dùng --plan FILE --visual MANIFEST --voices THU_MUC --out THU_MUC.');

const runtime = renderRuntime();
const plan = await readPlan(planPath);
const source = await loadManifest(visual);
if (source.manifest.template !== 'clip') throw new Error('Hình nền lời đọc phải là manifest clip im lặng.');
const voiceCredit = JSON.parse(await readFile(join(voices, 'voices.json'), 'utf8'));
if (typeof voiceCredit.source !== 'string' || !voiceCredit.source.trim() || typeof voiceCredit.license !== 'string' || !voiceCredit.license.trim()) {
  throw new Error('Cần ghi nguồn và quyền dùng WAV trong voices.json.');
}

const output = resolve(out);
await mkdir(dirname(output), { recursive: true });
await mkdir(output);
const scratch = join(output, '.segments');
try {
  await mkdir(scratch);
  const fps = 30;
  const sampleRate = 48000;
  const bytesPerFrame = sampleRate / fps * 2;
  const gapFrames = 6;
  const chunks = [];
  const cues = [];
  let startFrame = gapFrames;
  chunks.push(Buffer.alloc(gapFrames * bytesPerFrame));
  for (const [index, shot] of plan.shots.entries()) {
    const pcm = join(scratch, `${shot.shotId}.pcm`);
    await run(runtime.ffmpeg, [
      '-v', 'error', '-xerror', '-i', resolve(voices, `${shot.shotId}.wav`), '-map', '0:a:0',
      '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', pcm,
    ]);
    const samples = await readFile(pcm);
    const durationFrames = Math.ceil(samples.length / bytesPerFrame);
    if (!durationFrames || samples.length % 2) throw new Error(`WAV rỗng hoặc lỗi: ${shot.shotId}.`);
    cues.push({ cueId: shot.shotId, startFrame, durationFrames, text: shot.narration });
    const gap = index === plan.shots.length - 1 ? 12 : gapFrames;
    chunks.push(samples, Buffer.alloc((durationFrames + gap) * bytesPerFrame - samples.length));
    startFrame += durationFrames + gap;
    if (startFrame > plan.maxSeconds * fps) throw new Error('Lời đọc vượt thời lượng brief.');
  }

  const durationFrames = startFrame;
  const samples = durationFrames * sampleRate / fps;
  const pcm = join(scratch, 'voice.pcm');
  await writeFile(pcm, Buffer.concat(chunks));
  const wav = join(output, 'narration.wav');
  await run(runtime.ffmpeg, [
    '-v', 'error', '-xerror', '-f', 's16le', '-ar', String(sampleRate), '-ac', '1', '-i', pcm,
    '-af', `loudnorm=I=-16:LRA=7:TP=-2,aresample=${sampleRate},apad=whole_len=${samples},atrim=end_sample=${samples}`,
    '-c:a', 'pcm_s16le', wav,
  ]);

  const clip = join(scratch, 'clip.mp4');
  await writeFile(clip, source.assets.video.bytes);
  const sceneVideo = join(output, 'source.mp4');
  const inPoint = source.manifest.scene.sourceStartFrame / source.manifest.canvas.fps;
  const clipDuration = source.manifest.scene.durationFrames / source.manifest.canvas.fps;
  const excerpt = join(scratch, 'excerpt.mp4');
  await run(runtime.ffmpeg, [
    '-v', 'error', '-xerror', '-ss', String(inPoint), '-i', clip, '-t', String(clipDuration), '-map', '0:v:0', '-an',
    '-vf', `fps=${fps}`, '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', excerpt,
  ]);
  await run(runtime.ffmpeg, [
    '-v', 'error', '-xerror', '-stream_loop', '-1', '-i', excerpt, '-frames:v', String(durationFrames), '-map', '0:v:0',
    '-an', '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', sceneVideo,
  ]);
  for (const name of ['polo-bold.ttf', 'font-OFL.txt']) await copyFile(join(studioRoot, 'fixtures/polo', name), join(output, name));
  const [{ provenance, sha256 }] = source.manifest.assets;
  const hash = async filename => digest(await readFile(join(output, filename)));
  const manifest = {
    schemaVersion: 1, projectId: `${source.manifest.projectId.slice(0, 54)}-narration`, template: 'narrated-clip', mode: 'synthetic', approval: 'test-only',
    canvas: { width: source.manifest.canvas.width, height: source.manifest.canvas.height, fps, durationFrames }, audio: 'required',
    scene: { sceneId: 'narrated-scene', approval: 'test-only', video: 'visual', startFrame: 0, sourceStartFrame: 0, durationFrames },
    narration: { voice: 'voice', font: 'caption-font', language: 'vi', cues },
    assets: [
      {
        assetId: 'visual', versionId: 'v1', role: 'video', path: 'source.mp4', sha256: await hash('source.mp4'), approval: 'test-only', frames: durationFrames,
        provenance: {
          provider: provenance.provider, source: provenance.source, license: provenance.license, ...(provenance.credit ? { credit: provenance.credit } : {}),
          sourceSha256: sha256, normalization: 'Lặp đoạn đã chọn để phủ timeline lời đọc.',
          ...(provenance.licenseFile ? { licenseFile: { path: 'visual-LICENSE.txt', sha256: provenance.licenseFile.sha256 } } : {}),
        },
      },
      { assetId: 'voice', versionId: 'v1', role: 'narration', path: 'narration.wav', sha256: await hash('narration.wav'), approval: 'test-only', provenance: { source: voiceCredit.source, license: voiceCredit.license } },
      { assetId: 'caption-font', versionId: 'inter-extrabold-v1', role: 'font', path: 'polo-bold.ttf', sha256: await hash('polo-bold.ttf'), approval: 'approved',
        provenance: { source: 'Inter ExtraBold từ fixture polo của dự án', license: 'SIL OFL 1.1', licenseFile: { path: 'font-OFL.txt', sha256: await hash('font-OFL.txt') } } },
    ],
  };
  if (source.assets.video.license) await writeFile(join(output, 'visual-LICENSE.txt'), source.assets.video.license);
  const manifestPath = join(output, 'manifest.json');
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  await loadManifest(manifestPath);
  await writeFile(join(output, 'subtitles.srt'), formatSrt(cues, fps));
  await writeFile(join(output, 'timing.json'), `${JSON.stringify({ fps, sampleRate, samples, durationFrames, cues }, null, 2)}\n`);
  await rm(scratch, { recursive: true, force: true });
  console.log(`Đã chuẩn bị lời đọc và ${cues.length} cue, dài ${durationFrames / fps} giây.`);
} catch (error) {
  await rm(output, { recursive: true, force: true });
  throw error;
}
