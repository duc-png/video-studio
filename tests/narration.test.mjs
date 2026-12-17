import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { directorRequest, planFromBrief, readPlan, writePlan } from '../src/director.mjs';
import { loadManifest } from '../src/manifest.mjs';
import { buildProject, readBuiltProject } from '../src/project.mjs';
import { renderRuntime, run, studioRoot } from '../src/runtime.mjs';
import { formatSrt } from '../src/subtitles.mjs';

const briefFixture = join(studioRoot, 'fixtures/director/quiet-water.json');

test('director định tuyến brief sang storyboard tiếng Việt, nhận bản nháp ngoài và từ chối cảnh sai thứ tự', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-director-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const rulesPlan = await planFromBrief(briefFixture);
  assert.equal(rulesPlan.director, 'rules');
  assert.equal(rulesPlan.shots.length, 3);
  assert.ok(rulesPlan.shots.every(shot => shot.sceneProvider === 'lemo'));

  const request = await directorRequest(briefFixture);
  assert.equal(request.brief.workflow, 'philosophy');
  assert.equal(request.responseSchema.type, 'array');

  const draftPath = join(root, 'draft.json');
  await writeFile(draftPath, JSON.stringify([
    { narration: 'Mở đầu nhẹ nhàng với tiếng Việt có dấu.', visual: 'Mặt hồ tĩnh', camera: 'Cận trung cố định.' },
    { narration: 'Giữ nhịp thở đều trước khi kết cảnh.', visual: 'Gợn sóng tan dần', camera: 'Lùi chậm.' },
  ]));
  const planPath = join(root, 'plan.json');
  await writePlan(briefFixture, planPath, draftPath);
  const imported = await readPlan(planPath);
  assert.equal(imported.director, 'imported-draft');
  assert.equal(imported.shots.length, 2);

  const invalid = structuredClone(imported);
  invalid.shots[0].sceneProvider = 'blender';
  await writeFile(planPath, JSON.stringify(invalid));
  await assert.rejects(readPlan(planPath), /không hợp lệ/);
});

test('stage-narration chuẩn hóa WAV 48 kHz, sinh phụ đề SRT, đóng ZIP native và chặn cue chồng lấn', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-narration-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { ffmpeg } = renderRuntime();

  const planPath = join(root, 'plan.json');
  await writePlan(briefFixture, planPath);

  const rawVideo = join(root, 'visual.mp4');
  await run(ffmpeg, [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', rawVideo,
  ]);
  const visualStage = join(root, 'visual-stage');
  await run(process.execPath, [
    join(studioRoot, 'scripts/stage-clip.mjs'), '--input', rawVideo, '--out', visualStage, '--id', 'narration-bg',
    '--provider', 'local', '--source', 'FFmpeg testsrc2', '--license', 'Kiểm thử nội bộ',
  ]);

  const voices = join(root, 'voices');
  await run(process.execPath, ['-e', `require('node:fs').mkdirSync(${JSON.stringify(voices)}, { recursive: true })`]);
  for (const [index, freq] of [440, 523, 659].entries()) {
    await run(ffmpeg, [
      '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=0.45`,
      '-ar', '22050', '-ac', '1', join(voices, `shot-${index + 1}.wav`),
    ]);
  }
  await writeFile(join(voices, 'voices.json'), JSON.stringify({
    source: 'Tín hiệu sine tổng hợp cho kiểm thử tự động',
    license: 'Kiểm thử nội bộ',
  }));

  const staged = join(root, 'staged');
  await run(process.execPath, [
    join(studioRoot, 'scripts/stage-narration.mjs'),
    '--plan', planPath,
    '--visual', join(visualStage, 'manifest.json'),
    '--voices', voices,
    '--out', staged,
  ]);

  const manifestPath = join(staged, 'manifest.json');
  const { manifest } = await loadManifest(manifestPath);
  assert.equal(manifest.template, 'narrated-clip');
  assert.equal(manifest.audio, 'required');
  assert.equal(manifest.narration.cues.length, 3);
  const srt = await readFile(join(staged, 'subtitles.srt'), 'utf8');
  assert.equal(srt, formatSrt(manifest.narration.cues, manifest.canvas.fps));
  assert.match(srt, /00:00:00,200 --> /);
  assert.match(srt, /Hãy dành cho mình một khoảng lặng\./);

  const built = join(root, 'built');
  await buildProject(manifestPath, built);
  const project = await readBuiltProject(built);
  const html = project.files.get('index.html').toString('utf8');
  assert.match(html, /<audio id="narration"[^>]*src="\.\/assets\/narration\.wav"/);
  assert.match(html, /data-timeline-role="caption" data-caption-track="narration-vi"/);
  assert.ok(project.files.has('subtitles.srt'));
  assert.ok(project.files.has('assets/narration.wav'));

  const overlapping = structuredClone(manifest);
  overlapping.narration.cues[1].startFrame = overlapping.narration.cues[0].startFrame + 2;
  const badManifest = join(staged, 'bad-manifest.json');
  await writeFile(badManifest, JSON.stringify(overlapping));
  await assert.rejects(loadManifest(badManifest), /chồng thời gian/);
});
