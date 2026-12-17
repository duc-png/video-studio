import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { readProjectZip } from '../../openmotion/shared/project-zip.ts';
import { digest } from '../src/manifest.mjs';
import { readBuiltProject } from '../src/project.mjs';
import { run, runtimeRequire, studioRoot } from '../src/runtime.mjs';
import { download, exportVideo, http, localUrl, requestId, runtime, tool, upload } from './studio-client.mjs';

const [input = 'outputs/narration/quiet-water', destination = 'outputs/narration/studio'] = process.argv.slice(2);
const out = resolve(destination);
const { directory, manifest } = await readBuiltProject(input);
if (manifest.template !== 'narrated-clip') throw new Error('Cần gói dự án template narrated-clip.');

const { fps } = manifest.canvas;
const { cues } = manifest.narration;

async function findPreviewFrame(page) {
  for (let attempt = 0; attempt < 60; attempt++) {
    for (const candidate of page.frames().filter(frame => frame.url().includes('/preview'))) {
      const ready = await candidate.$eval('#scene-video', video => Boolean(video.currentSrc)).catch(() => false);
      if (ready) return candidate;
    }
    await setTimeout(500);
  }
  throw new Error('Không tìm thấy khung preview của dự án có lời đọc trong Studio.');
}

async function seekAndCheckCue(page, frame, cue, expectedText, screenshotName) {
  const midpoint = (cue.startFrame + cue.durationFrames / 2) / fps;
  await page.evaluate(time => document.querySelector('hyperframes-player').seek(time), midpoint);
  await page.waitForFunction(
    time => Math.abs(document.querySelector('hyperframes-player').currentTime - time) < 0.15,
    { timeout: 25_000 },
    midpoint,
  );
  await frame.evaluate(() => document.fonts.ready.then(() => true));
  await frame.waitForFunction(
    (selector, expected) => {
      const element = document.querySelector(selector);
      if (!element || element.textContent.trim() !== expected) return false;
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0 && box.width > 0 && box.height > 0;
    },
    { timeout: 15_000 },
    `#caption-${cue.cueId}`,
    expectedText,
  );
  const states = await frame.evaluate(ids => ids.map(id => {
    const element = document.querySelector(`#caption-${id}`);
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    const visible = style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0 && box.width > 0 && box.height > 0;
    return { cueId: id, text: element.textContent.trim(), visible, fontFamily: style.fontFamily };
  }), cues.map(item => item.cueId));
  await setTimeout(350);
  await page.screenshot({ path: join(out, `${screenshotName}.png`) });
  return { midpoint, states };
}

await http('/api/health');
await mkdir(out, { recursive: false });
const zipBytes = await readFile(join(directory, 'project.zip'));
const { imported: [entry] } = await upload(zipBytes, manifest.projectId, requestId());
const { projectId } = entry;

const trackList = await tool('openmotion_assets_use', {
  action: 'transcript',
  transcript: { command: 'caption_tracks', projectId, compositionPath: 'index.html' },
});
const captionTrack = trackList.tracks.find(track => track.id === 'narration-vi');
assert.ok(captionTrack, 'Studio không nhận diện được track phụ đề narration-vi.');
assert.equal(captionTrack.kind, 'caption');
assert.equal(captionTrack.cueCount, cues.length);

const srtExport = await tool('openmotion_assets_use', {
  action: 'transcript',
  transcript: { command: 'caption_export', projectId, compositionPath: 'index.html', format: 'srt', transcriptId: 'narration-vi' },
});
assert.equal(srtExport.cueCount, cues.length);
for (const cue of cues) assert.ok(srtExport.content.includes(cue.text), `SRT xuất thiếu câu: ${cue.text}`);
await writeFile(join(out, 'exported.srt'), srtExport.content);

let browser;
try {
  browser = await runtimeRequire('puppeteer-core').launch({
    executablePath: runtime.browser,
    headless: true,
    pipe: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1450, height: 1000 });
  await page.goto(localUrl(`/?project=${projectId}&embed=1`).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof document.querySelector('hyperframes-player')?.seek === 'function', { timeout: 65_000 });
  const frame = await findPreviewFrame(page);

  const cuePreviews = [];
  for (const [index, cue] of cues.entries()) {
    const check = await seekAndCheckCue(page, frame, cue, cue.text, `preview-cue-${index + 1}`);
    const visibleIds = check.states.filter(item => item.visible).map(item => item.cueId);
    assert.deepEqual(visibleIds, [cue.cueId], `Chỉ ${cue.cueId} được phép hiển thị tại mốc ${check.midpoint}s.`);
    cuePreviews.push(check);
  }

  const inventory = await tool('openmotion_get_project', { projectId });
  const archive = await tool('openmotion_project_archive', { action: 'export', projectIds: [projectId], requestId: requestId() });
  const roundtripZip = await download(archive.downloadUrl);
  assert.equal(digest(roundtripZip), archive.sha256);
  const exportedEntries = [...readProjectZip(roundtripZip)];
  const expectedHashes = new Map([
    ['/assets/source.mp4', manifest.assets.find(item => item.role === 'video').sha256],
    ['/assets/narration.wav', manifest.assets.find(item => item.role === 'narration').sha256],
    ['/assets/caption-font.ttf', manifest.assets.find(item => item.role === 'font').sha256],
  ]);
  for (const [suffix, expectedSha] of expectedHashes) {
    const fileBytes = exportedEntries.find(([name]) => name.endsWith(suffix))?.[1];
    assert.ok(fileBytes, `ZIP xuất từ Studio thiếu ${suffix}.`);
    assert.equal(digest(fileBytes), expectedSha, `SHA-256 thay đổi cho ${suffix}.`);
  }
  await writeFile(join(out, 'studio.zip'), roundtripZip);

  const proof = await exportVideo(projectId, inventory, out, manifest);
  const studioAudioQcDir = join(out, 'audio-qc');
  await run(process.execPath, [
    join(studioRoot, 'scripts/check-narration.mjs'),
    '--manifest', join(directory, 'manifest.json'),
    '--video', join(out, 'studio.mp4'),
    '--out', studioAudioQcDir,
  ]);
  const studioAudioQc = JSON.parse(await readFile(join(studioAudioQcDir, 'report.json'), 'utf8'));
  assert.equal(studioAudioQc.technicalPass, true);

  const originalHtml = await tool('openmotion_get_project', { projectId, file: { path: 'index.html' } });
  const lastCue = cues.at(-1);
  const editedText = 'Dành riêng cho mình một khoảng lặng.';
  const savedEdit = await tool('openmotion_edit_project', {
    projectId,
    expectedRevision: originalHtml.revision,
    expectedVersionId: originalHtml.currentVersionId,
    requestId: requestId(),
    files: [{ path: 'index.html', content: originalHtml.file.content.replace(lastCue.text, editedText) }],
    presentation: 'background',
  });
  assert.notEqual(savedEdit.revision, originalHtml.revision);
  const editedSrt = await tool('openmotion_assets_use', {
    action: 'transcript',
    transcript: { command: 'caption_export', projectId, compositionPath: 'index.html', format: 'srt', transcriptId: 'narration-vi' },
  });
  assert.ok(editedSrt.content.includes(editedText), 'SRT xuất sau chỉnh sửa chưa cập nhật phụ đề mới.');

  await page.goto(localUrl(`/?project=${projectId}&embed=1`).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof document.querySelector('hyperframes-player')?.seek === 'function', { timeout: 65_000 });
  const reloadedFrame = await findPreviewFrame(page);
  await seekAndCheckCue(page, reloadedFrame, lastCue, editedText, 'edited-cue-3');

  const restored = await tool('openmotion_edit_project', {
    projectId,
    expectedRevision: savedEdit.revision,
    expectedVersionId: savedEdit.version.versionId,
    requestId: requestId(),
    files: [{ path: 'index.html', content: originalHtml.file.content }],
    presentation: 'background',
  });
  const restoredSrt = await tool('openmotion_assets_use', {
    action: 'transcript',
    transcript: { command: 'caption_export', projectId, compositionPath: 'index.html', format: 'srt', transcriptId: 'narration-vi' },
  });
  assert.equal(restoredSrt.content, srtExport.content);

  await writeFile(join(out, 'report.json'), `${JSON.stringify({
    projectId,
    captionTrack,
    exportedCueCount: srtExport.cueCount,
    cuePreviews,
    proof,
    studioAudioQc: {
      technicalPass: studioAudioQc.technicalPass,
      integratedLufs: studioAudioQc.integratedLufs,
      truePeakDbtp: studioAudioQc.truePeakDbtp,
      outsideCueFrames: studioAudioQc.outsideCueFrames,
      cueChecks: studioAudioQc.cueChecks,
    },
    editedRevision: savedEdit.revision,
    restoredRevision: restored.revision,
  }, null, 2)}\n`);
  console.log(`Đã nghiệm thu phụ đề, âm thanh, preview và export ${manifest.projectId} trong Studio.`);
} finally {
  await browser?.close();
}
