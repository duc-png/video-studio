import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { OPEN_VISEMES, sceneVisemeAt, validateRhubarbTrack } from './lipsync-2d.mjs';
import { digest, loadManifest } from './manifest.mjs';
import { renderRuntime, run, runtimeRequire } from './runtime.mjs';

const CAVITY_RGB = [89, 29, 43]; // #591d2b
const TONGUE_RGB = [200, 75, 115]; // #c84b73
const SKIN_RGB = [244, 199, 161]; // #f4c7a1

function countMouthInteriorPixels(rawBuffer, width, height) {
  // Định vị tâm khuôn mặt Minh (nửa trên khung hình y < height * 0.6) để chỉ đo đúng vùng miệng
  let sumX = 0;
  let sumY = 0;
  let skinCount = 0;
  const maxFaceScanY = Math.floor(height * 0.6);
  for (let y = 0; y < maxFaceScanY; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const dist = Math.hypot(
        rawBuffer[idx] - SKIN_RGB[0],
        rawBuffer[idx + 1] - SKIN_RGB[1],
        rawBuffer[idx + 2] - SKIN_RGB[2],
      );
      if (dist <= 26) {
        sumX += x;
        sumY += y;
        skinCount++;
      }
    }
  }
  assert.ok(skinCount >= 400, `Không tìm thấy vùng khuôn mặt nhân vật để đo khẩu hình (skinCount=${skinCount}).`);
  const cx = Math.round(sumX / skinCount);
  const cy = Math.round(sumY / skinCount);
  const x0 = Math.max(0, cx - 80);
  const x1 = Math.min(width, cx + 80);
  const y0 = Math.max(0, cy - 50);
  const y1 = Math.min(height, cy + 80);

  let interior = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      const r = rawBuffer[i];
      const g = rawBuffer[i + 1];
      const b = rawBuffer[i + 2];
      const dCavity = Math.hypot(r - CAVITY_RGB[0], g - CAVITY_RGB[1], b - CAVITY_RGB[2]);
      const dTongue = Math.hypot(r - TONGUE_RGB[0], g - TONGUE_RGB[1], b - TONGUE_RGB[2]);
      if (dCavity <= 30 || dTongue <= 28) interior++;
    }
  }
  return interior;
}

export async function checkLipSyncEpisode({ manifestPath, videoPath, visemesDirectory, outputDirectory }) {
  const sharp = runtimeRequire('sharp');
  const runtime = renderRuntime();
  const { manifest } = await loadManifest(manifestPath);
  assert.equal(manifest.template, 'episode', 'qc-lipsync yêu cầu manifest template="episode".');
  assert.equal(manifest.audio, 'required', 'qc-lipsync yêu cầu episode có lời đọc.');

  const mp4 = resolve(videoPath);
  const visDir = resolve(visemesDirectory);
  const outDir = resolve(outputDirectory);
  await mkdir(dirname(outDir), { recursive: true });
  await mkdir(outDir);
  const scratch = join(outDir, '.frames');

  try {
    await mkdir(scratch);
    const { fps } = manifest.canvas;
    const leadSeconds = 6 / fps;

    const sceneResults = [];
    const stripPanels = [];

    for (const [idx, scene] of manifest.scenes.entries()) {
      const cue = manifest.narration.cues[idx];
      assert.ok(cue && cue.sceneId === scene.sceneId, `Thiếu cue khớp với ${scene.sceneId}.`);
      const rawTrack = JSON.parse(await readFile(join(visDir, `${cue.cueId}.visemes.json`), 'utf8'));
      const mouthCues = validateRhubarbTrack(rawTrack);
      const wavDuration = rawTrack.metadata?.duration ?? (cue.durationFrames / fps);

      const distinctShapes = [...new Set(mouthCues.map(c => c.value))];
      assert.ok(distinctShapes.length >= 4, `${cue.cueId}: khẩu hình quá đơn điệu (${distinctShapes.join(',')}).`);

      // Chọn 1 khung nghỉ đầu cảnh (frame 1 -> X), 1 khung mở rộng (D hoặc C), và 1 khung tròn/khép khác
      const openCue = mouthCues.find(c => ['D', 'C', 'H', 'E'].includes(c.value) && (c.end - c.start) >= 0.06)
        ?? mouthCues.find(c => OPEN_VISEMES.has(c.value));
      assert.ok(openCue, `${cue.cueId}: không tìm thấy cue mở miệng nào trong dữ liệu Rhubarb.`);

      const altCue = mouthCues.find(c => OPEN_VISEMES.has(c.value) && c.value !== openCue.value && (c.end - c.start) >= 0.05)
        ?? openCue;

      const restGlobalFrame = scene.startFrame + 1;
      const openLocalSec = leadSeconds + (openCue.start + openCue.end) / 2;
      const openGlobalFrame = Math.min(
        scene.startFrame + scene.durationFrames - 2,
        scene.startFrame + Math.round(openLocalSec * fps),
      );
      const altLocalSec = leadSeconds + (altCue.start + altCue.end) / 2;
      const altGlobalFrame = Math.min(
        scene.startFrame + scene.durationFrames - 2,
        scene.startFrame + Math.round(altLocalSec * fps),
      );
      const tailRestGlobalFrame = scene.startFrame + scene.durationFrames - 2;

      const sampleFrames = [...new Set([restGlobalFrame, openGlobalFrame, altGlobalFrame, tailRestGlobalFrame])].sort((a, b) => a - b);
      const selectExpr = sampleFrames.map(f => `eq(n\\,${f})`).join('+');
      await run(runtime.ffmpeg, [
        '-v', 'error', '-i', mp4, '-vf', `select=${selectExpr}`, '-fps_mode', 'passthrough',
        join(scratch, `s${idx + 1}-%02d.png`),
      ]);

      const measurements = {};
      for (const [fIdx, globalFrame] of sampleFrames.entries()) {
        const pngBytes = await readFile(join(scratch, `s${idx + 1}-0${fIdx + 1}.png`));
        const { data: raw, info } = await sharp(pngBytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const localSec = (globalFrame - scene.startFrame) / fps;
        const expectedViseme = sceneVisemeAt(mouthCues, localSec, leadSeconds, wavDuration);
        const interiorPixels = countMouthInteriorPixels(raw, info.width, info.height);
        measurements[globalFrame] = { globalFrame, localSec: Number(localSec.toFixed(3)), expectedViseme, interiorPixels };

        if (globalFrame === restGlobalFrame || globalFrame === openGlobalFrame) {
          stripPanels.push(await sharp(pngBytes).resize(320, 180).png().toBuffer());
        }
      }

      const restPixels = measurements[restGlobalFrame].interiorPixels;
      const tailPixels = measurements[tailRestGlobalFrame].interiorPixels;
      const openPixels = measurements[openGlobalFrame].interiorPixels;
      assert.ok(
        openPixels > restPixels + 35,
        `${scene.sceneId}: miệng không mở rõ ở khung thoại ${openGlobalFrame} (open=${openPixels}, rest=${restPixels}).`,
      );
      assert.ok(
        tailPixels <= restPixels + 20,
        `${scene.sceneId}: miệng không khép lại ở cuối cảnh ${tailRestGlobalFrame} (tail=${tailPixels}, rest=${restPixels}).`,
      );

      sceneResults.push({
        sceneId: scene.sceneId,
        cueId: cue.cueId,
        rhubarbCueCount: mouthCues.length,
        distinctVisemes: distinctShapes,
        restInteriorPixels: restPixels,
        peakOpenInteriorPixels: openPixels,
        tailRestInteriorPixels: tailPixels,
        sampledFrames: Object.values(measurements),
      });
    }

    const panelCount = stripPanels.length;
    await sharp({
      create: { width: panelCount * 330 + 10, height: 200, channels: 4, background: '#121921' },
    })
      .composite(stripPanels.map((buf, i) => ({ input: buf, left: 10 + i * 330, top: 10 })))
      .png()
      .toFile(join(outDir, 'lipsync-review.png'));

    const report = {
      passed: true,
      mp4Sha256: digest(await readFile(mp4)),
      recognizer: 'rhubarb-1.13.0-phonetic',
      scenes: sceneResults,
    };
    await writeFile(join(outDir, 'lipsync-qc-report.json'), `${JSON.stringify(report, null, 2)}\n`);
    await rm(scratch, { recursive: true, force: true });
    return report;
  } catch (error) {
    await rm(outDir, { recursive: true, force: true });
    throw error;
  }
}
