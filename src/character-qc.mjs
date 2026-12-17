import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { digest, loadManifest } from './manifest.mjs';
import { renderRuntime, run, runtimeRequire } from './runtime.mjs';

const LANDMARKS = ['hair', 'skin', 'scarf', 'shirt', 'pants'];
const SAMPLE_FRAMES = [24, 75];

function hexToRgb(hex) {
  const clean = hex.replace(/^#/, '');
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function analyzeCharacterBuffer(raw, width, height, palette, roi = { x0: 0, y0: 0, x1: width, y1: height }) {
  const targets = Object.fromEntries(LANDMARKS.map(key => [key, hexToRgb(palette[key])]));
  const stats = Object.fromEntries(LANDMARKS.map(key => [key, { count: 0, sumY: 0, sumX: 0, errSum: 0 }]));

  for (let y = roi.y0; y < roi.y1; y++) {
    for (let x = roi.x0; x < roi.x1; x++) {
      const idx = (y * width + x) * 4;
      if (raw[idx + 3] < 200) continue;
      const r = raw[idx];
      const g = raw[idx + 1];
      const b = raw[idx + 2];
      for (const key of LANDMARKS) {
        const [tr, tg, tb] = targets[key];
        const dist = Math.hypot(r - tr, g - tg, b - tb);
        if (dist <= 26) {
          const s = stats[key];
          s.count++;
          s.sumX += x;
          s.sumY += y;
          s.errSum += dist;
          break;
        }
      }
    }
  }

  const landmarks = {};
  for (const key of LANDMARKS) {
    const s = stats[key];
    assert.ok(s.count >= 120, `Thiếu vùng nhận diện '${key}' của nhân vật (chỉ thấy ${s.count} pixel).`);
    const meanColorDelta = s.errSum / s.count;
    assert.ok(meanColorDelta <= 18, `Màu '${key}' lệch quá ngưỡng cho phép (${meanColorDelta.toFixed(2)}).`);
    landmarks[key] = {
      pixels: s.count,
      meanX: Number((s.sumX / s.count).toFixed(2)),
      meanY: Number((s.sumY / s.count).toFixed(2)),
      meanColorDelta: Number(meanColorDelta.toFixed(2)),
    };
  }

  for (let i = 0; i < LANDMARKS.length - 1; i++) {
    const upper = LANDMARKS[i];
    const lower = LANDMARKS[i + 1];
    assert.ok(
      landmarks[upper].meanY < landmarks[lower].meanY,
      `Thứ tự giải phẫu dọc bị đảo giữa '${upper}' (${landmarks[upper].meanY}) và '${lower}' (${landmarks[lower].meanY}).`,
    );
  }

  const spanY = landmarks.pants.meanY - landmarks.hair.meanY;
  assert.ok(spanY >= 140, `Chiều cao nhân vật quá nhỏ (${spanY.toFixed(1)}px).`);
  const proportions = {
    scarfRelativeY: Number(((landmarks.scarf.meanY - landmarks.hair.meanY) / spanY).toFixed(4)),
    shirtRelativeY: Number(((landmarks.shirt.meanY - landmarks.hair.meanY) / spanY).toFixed(4)),
  };

  return { landmarks, spanY: Number(spanY.toFixed(2)), proportions };
}

function countMotionDiffPixels(firstRaw, secondRaw) {
  let changed = 0;
  for (let i = 0; i < firstRaw.length; i += 4) {
    const delta = Math.abs(firstRaw[i] - secondRaw[i]) +
      Math.abs(firstRaw[i + 1] - secondRaw[i + 1]) +
      Math.abs(firstRaw[i + 2] - secondRaw[i + 2]);
    if (delta >= 24) changed++;
  }
  return changed;
}

export async function checkCharacterConsistency({ specPath, sheetPath, firstClipManifest, secondClipManifest, outputDirectory }) {
  const sharp = runtimeRequire('sharp');
  const runtime = renderRuntime();
  const specBytes = await readFile(resolve(specPath));
  const spec = JSON.parse(specBytes.toString('utf8'));
  const sheetBytes = await readFile(resolve(sheetPath));
  const [clipA, clipB] = await Promise.all([loadManifest(firstClipManifest), loadManifest(secondClipManifest)]);

  const outDir = resolve(outputDirectory);
  await mkdir(dirname(outDir), { recursive: true });
  await mkdir(outDir);
  const scratch = join(outDir, '.frames');

  try {
    await mkdir(scratch);
    const sheetPng = await sharp(sheetBytes).resize(1280, 720).png().toBuffer();
    const { data: sheetRaw, info: sheetInfo } = await sharp(sheetPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const reference = analyzeCharacterBuffer(sheetRaw, sheetInfo.width, sheetInfo.height, spec.palette, {
      x0: 48, y0: 48, x1: 688, y1: 672,
    });

    const sceneReports = [];
    const panelBuffers = [await sharp(sheetPng).extract({ left: 48, top: 48, width: 640, height: 624 }).resize(420, 410).png().toBuffer()];

    for (const [sceneIndex, [manifestFile, entry]] of [[firstClipManifest, clipA], [secondClipManifest, clipB]].entries()) {
      const label = `scene-${sceneIndex + 1}`;
      const mp4Path = join(dirname(resolve(manifestFile)), entry.manifest.assets[0].path);
      const selectExpr = SAMPLE_FRAMES.map(f => `eq(n\\,${f})`).join('+');
      await run(runtime.ffmpeg, [
        '-v', 'error', '-i', mp4Path, '-vf', `select=${selectExpr}`, '-fps_mode', 'passthrough',
        join(scratch, `${label}-%02d.png`),
      ]);

      const rawFrames = [];
      const frameChecks = [];
      for (const [idx, frameNumber] of SAMPLE_FRAMES.entries()) {
        const pngPath = join(scratch, `${label}-0${idx + 1}.png`);
        const pngBytes = await readFile(pngPath);
        if (idx === 1) {
          panelBuffers.push(await sharp(pngBytes).resize(420, 236).extend({
            top: 87, bottom: 87, left: 0, right: 0, background: '#1e2933',
          }).png().toBuffer());
        }
        const { data, info } = await sharp(pngBytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        rawFrames.push(data);
        const analysis = analyzeCharacterBuffer(data, info.width, info.height, spec.palette);
        const scarfDrift = Math.abs(analysis.proportions.scarfRelativeY - reference.proportions.scarfRelativeY);
        const shirtDrift = Math.abs(analysis.proportions.shirtRelativeY - reference.proportions.shirtRelativeY);
        assert.ok(scarfDrift <= 0.08, `${label} frame ${frameNumber}: tỷ lệ vị trí khăn lệch ${scarfDrift.toFixed(4)} > 0.08.`);
        assert.ok(shirtDrift <= 0.08, `${label} frame ${frameNumber}: tỷ lệ vị trí thân áo lệch ${shirtDrift.toFixed(4)} > 0.08.`);
        frameChecks.push({
          frame: frameNumber,
          ...analysis,
          driftFromSheet: {
            scarfRelativeY: Number(scarfDrift.toFixed(4)),
            shirtRelativeY: Number(shirtDrift.toFixed(4)),
          },
        });
      }

      const motionChangedPixels = countMotionDiffPixels(rawFrames[0], rawFrames[1]);
      assert.ok(motionChangedPixels >= 1500, `${label}: chuyển động nhân vật quá ít (${motionChangedPixels} pixel đổi).`);

      sceneReports.push({
        sceneId: label,
        projectId: entry.manifest.projectId,
        mp4Sha256: entry.manifest.assets[0].sha256,
        motionChangedPixels,
        frames: frameChecks,
      });
    }

    await sharp({
      create: { width: 1300, height: 430, channels: 4, background: '#121921' },
    })
      .composite([
        { input: panelBuffers[0], left: 10, top: 10 },
        { input: panelBuffers[1], left: 440, top: 10 },
        { input: panelBuffers[2], left: 870, top: 10 },
      ])
      .png()
      .toFile(join(outDir, 'consistency-review.png'));

    const report = {
      characterId: spec.characterId,
      name: spec.name,
      specSha256: digest(specBytes),
      sheetSha256: digest(sheetBytes),
      consistent: true,
      reference,
      scenes: sceneReports,
    };
    await writeFile(join(outDir, 'character-qc-report.json'), `${JSON.stringify(report, null, 2)}\n`);
    await rm(scratch, { recursive: true, force: true });
    return report;
  } catch (error) {
    await rm(outDir, { recursive: true, force: true });
    throw error;
  }
}
