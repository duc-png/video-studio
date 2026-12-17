import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readPlan } from '../src/director.mjs';
import { digest, loadManifest } from '../src/manifest.mjs';
import { renderRuntime, run, studioRoot } from '../src/runtime.mjs';
import { formatSrt } from '../src/subtitles.mjs';

const options = Object.fromEntries(['plan', 'clips', 'voices', 'out', 'id'].map(name => [name, { type: 'string' }]));
const { values } = parseArgs({ options });
if (!values.clips || !values.out) throw new Error('Dùng --clips MANIFEST1,MANIFEST2,... --out THU_MUC [--plan FILE] [--voices THU_MUC] [--id PROJECT_ID].');

const clipPaths = values.clips.split(',').map(item => item.trim()).filter(Boolean);
if (clipPaths.length < 2) throw new Error('Tập episode cần ít nhất 2 cảnh nguồn.');

const runtime = renderRuntime();
const plan = values.plan ? await readPlan(values.plan) : null;
if (plan && plan.shots.length !== clipPaths.length) {
  throw new Error(`Số cảnh trong storyboard (${plan.shots.length}) không khớp số clip truyền vào (${clipPaths.length}).`);
}

const loadedClips = await Promise.all(clipPaths.map(path => loadManifest(path)));
for (const entry of loadedClips) {
  if (entry.manifest.template !== 'clip') throw new Error('Mỗi cảnh đầu vào của episode phải là manifest template="clip".');
}
const { width, height, fps } = loadedClips[0].manifest.canvas;
for (const entry of loadedClips.slice(1)) {
  const c = entry.manifest.canvas;
  if (c.width !== width || c.height !== height || c.fps !== fps) {
    throw new Error('Các cảnh trong cùng một episode phải có cùng kích thước khung và FPS.');
  }
}

let voiceCredit = null;
if (values.voices) {
  if (!plan) throw new Error('Cần --plan khi ghép lời đọc --voices cho episode.');
  voiceCredit = JSON.parse(await readFile(join(values.voices, 'voices.json'), 'utf8'));
  if (typeof voiceCredit.source !== 'string' || !voiceCredit.source.trim() || typeof voiceCredit.license !== 'string' || !voiceCredit.license.trim()) {
    throw new Error('Cần ghi nguồn và quyền dùng WAV trong voices.json.');
  }
}

const output = resolve(values.out);
await mkdir(dirname(output), { recursive: true });
await mkdir(output);
const scratch = join(output, '.segments');

try {
  await mkdir(scratch);
  const sampleRate = 48000;
  const bytesPerFrame = sampleRate / fps * 2;
  const pcmChunks = [];
  const cues = [];
  const scenes = [];
  const videoAssets = [];
  let timelineCursor = 0;

  for (const [index, clipEntry] of loadedClips.entries()) {
    const shot = plan?.shots[index];
    const sceneId = `scene-${index + 1}`;
    const videoAssetId = `video-${index + 1}`;
    const [sourceRecord] = clipEntry.manifest.assets;
    let sceneDurationFrames = clipEntry.manifest.scene.durationFrames;
    let sourceStartFrame = clipEntry.manifest.scene.sourceStartFrame;

    if (values.voices) {
      const pcmPath = join(scratch, `${shot.shotId}.pcm`);
      await run(runtime.ffmpeg, [
        '-v', 'error', '-xerror', '-i', resolve(values.voices, `${shot.shotId}.wav`), '-map', '0:a:0',
        '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', pcmPath,
      ]);
      const samples = await readFile(pcmPath);
      const speechFrames = Math.ceil(samples.length / bytesPerFrame);
      if (!speechFrames || samples.length % 2) throw new Error(`WAV rỗng hoặc lỗi: ${shot.shotId}.`);
      const leadFrames = 6;
      const tailFrames = index === loadedClips.length - 1 ? 12 : 9;
      sceneDurationFrames = leadFrames + speechFrames + tailFrames;
      sourceStartFrame = 0;

      cues.push({
        cueId: shot.shotId,
        sceneId,
        startFrame: timelineCursor + leadFrames,
        durationFrames: speechFrames,
        text: shot.narration,
      });
      pcmChunks.push(
        Buffer.alloc(leadFrames * bytesPerFrame),
        samples,
        Buffer.alloc((speechFrames + tailFrames) * bytesPerFrame - samples.length),
      );
    }

    const destVideoName = `${videoAssetId}.mp4`;
    const destVideoPath = join(output, destVideoName);
    let finalFrames = sourceRecord.frames;
    let normalization = sourceRecord.provenance.normalization;

    if (sourceStartFrame + sceneDurationFrames <= sourceRecord.frames) {
      await writeFile(destVideoPath, clipEntry.assets.video.bytes, { flag: 'wx' });
    } else {
      const rawClip = join(scratch, `raw-${index + 1}.mp4`);
      await writeFile(rawClip, clipEntry.assets.video.bytes);
      await run(runtime.ffmpeg, [
        '-v', 'error', '-xerror', '-stream_loop', '-1', '-i', rawClip, '-frames:v', String(sceneDurationFrames),
        '-map', '0:v:0', '-an', '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', destVideoPath,
      ]);
      sourceStartFrame = 0;
      finalFrames = sceneDurationFrames;
      normalization = 'Lặp cảnh nguồn để phủ trọn thời lượng lời đọc của cảnh.';
    }

    let licenseFile;
    if (clipEntry.assets.video.license) {
      const licName = `${videoAssetId}-LICENSE.txt`;
      await writeFile(join(output, licName), clipEntry.assets.video.license, { flag: 'wx' });
      licenseFile = { path: licName, sha256: digest(clipEntry.assets.video.license) };
    }

    const stagedBytes = await readFile(destVideoPath);
    videoAssets.push({
      assetId: videoAssetId,
      versionId: sourceRecord.versionId,
      role: 'video',
      path: destVideoName,
      sha256: digest(stagedBytes),
      approval: 'test-only',
      frames: finalFrames,
      provenance: {
        provider: sourceRecord.provenance.provider,
        source: sourceRecord.provenance.source,
        license: sourceRecord.provenance.license,
        ...(sourceRecord.provenance.credit ? { credit: sourceRecord.provenance.credit } : {}),
        sourceSha256: sourceRecord.provenance.sourceSha256 ?? sourceRecord.sha256,
        ...(normalization ? { normalization } : {}),
        ...(licenseFile ? { licenseFile } : {}),
      },
    });

    scenes.push({
      sceneId,
      title: shot ? `${shot.shotId}: ${shot.visual}` : `Cảnh ${index + 1}`,
      approval: 'test-only',
      video: videoAssetId,
      startFrame: timelineCursor,
      durationFrames: sceneDurationFrames,
      sourceStartFrame,
    });

    timelineCursor += sceneDurationFrames;
  }

  if (plan && timelineCursor > plan.maxSeconds * fps) {
    throw new Error(`Tổng thời lượng tập (${timelineCursor / fps}s) vượt giới hạn maxSeconds (${plan.maxSeconds}s) của brief.`);
  }

  const projectId = (values.id || 'episode-synthetic').slice(0, 64);
  const assets = [...videoAssets];
  let narration;

  if (values.voices) {
    const totalSamples = timelineCursor * sampleRate / fps;
    const rawVoice = join(scratch, 'episode-voice.pcm');
    await writeFile(rawVoice, Buffer.concat(pcmChunks));
    const wavPath = join(output, 'narration.wav');
    // Bù -3.01 LUFS cho bước nhân kênh mono -> stereo (L=R) của HyperFrames để MP4 đầu ra đạt chuẩn -16 LUFS
    const pass1 = spawnSync(runtime.ffmpeg, [
      '-hide_banner', '-nostats', '-f', 's16le', '-ar', String(sampleRate), '-ac', '1', '-i', rawVoice,
      '-af', 'loudnorm=I=-19:LRA=7:TP=-4.5:print_format=json', '-f', 'null', '-',
    ], { encoding: 'utf8', windowsHide: true });
    const statsMatch = pass1.stderr?.match(/\{\s*"input_i"[\s\S]*?\}/);
    const loudnormFilter = statsMatch
      ? (() => {
          const m = JSON.parse(statsMatch[0]);
          return `loudnorm=I=-19:LRA=7:TP=-4.5:linear=true:measured_I=${m.input_i}:measured_LRA=${m.input_lra}:measured_TP=${m.input_tp}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}`;
        })()
      : 'loudnorm=I=-19:LRA=7:TP=-4.5';
    await run(runtime.ffmpeg, [
      '-v', 'error', '-xerror', '-f', 's16le', '-ar', String(sampleRate), '-ac', '1', '-i', rawVoice,
      '-af', `${loudnormFilter},aresample=${sampleRate},apad=whole_len=${totalSamples},atrim=end_sample=${totalSamples}`,
      '-c:a', 'pcm_s16le', wavPath,
    ]);
    for (const name of ['polo-bold.ttf', 'font-OFL.txt']) {
      await copyFile(join(studioRoot, 'fixtures/polo', name), join(output, name));
    }
    const hash = async file => digest(await readFile(join(output, file)));
    assets.push(
      {
        assetId: 'voice',
        versionId: 'v1',
        role: 'narration',
        path: 'narration.wav',
        sha256: await hash('narration.wav'),
        approval: 'test-only',
        provenance: { source: voiceCredit.source, license: voiceCredit.license },
      },
      {
        assetId: 'caption-font',
        versionId: 'inter-extrabold-v1',
        role: 'font',
        path: 'polo-bold.ttf',
        sha256: await hash('polo-bold.ttf'),
        approval: 'approved',
        provenance: {
          source: 'Inter ExtraBold từ fixture polo của dự án',
          license: 'SIL OFL 1.1',
          licenseFile: { path: 'font-OFL.txt', sha256: await hash('font-OFL.txt') },
        },
      },
    );
    narration = { voice: 'voice', font: 'caption-font', language: 'vi', cues };
    await writeFile(join(output, 'subtitles.srt'), formatSrt(cues, fps));
  }

  const manifest = {
    schemaVersion: 1,
    projectId,
    template: 'episode',
    mode: 'synthetic',
    approval: 'test-only',
    canvas: { width, height, fps, durationFrames: timelineCursor },
    audio: values.voices ? 'required' : 'silent',
    scenes,
    ...(narration ? { narration } : {}),
    assets,
  };

  const manifestPath = join(output, 'manifest.json');
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  await loadManifest(manifestPath);
  await writeFile(join(output, 'timing.json'), `${JSON.stringify({ fps, durationFrames: timelineCursor, scenes, cues }, null, 2)}\n`);
  await rm(scratch, { recursive: true, force: true });
  console.log(`Đã ghép tập ${projectId} gồm ${scenes.length} cảnh, dài ${(timelineCursor / fps).toFixed(2)} giây.`);
} catch (error) {
  await rm(output, { recursive: true, force: true });
  throw error;
}
