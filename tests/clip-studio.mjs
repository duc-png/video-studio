import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { readProjectZip } from '../../openmotion/shared/project-zip.ts';
import { digest } from '../src/manifest.mjs';
import { readBuiltProject } from '../src/project.mjs';
import { runtimeRequire } from '../src/runtime.mjs';
import { download, exportVideo, http, localUrl, requestId, runtime, tool, upload } from './studio-client.mjs';

const [input, destination] = process.argv.slice(2);
if (!input || !destination) throw new Error('Dùng node tests/clip-studio.mjs GOI_DA_DUNG THU_MUC_BAO_CAO.');
const out = resolve(destination);
const { directory, manifest } = await readBuiltProject(input);
if (manifest.template !== 'clip' || manifest.scene.durationFrames < 4) throw new Error('Cần composition clip ít nhất bốn khung.');
const { fps } = manifest.canvas;
const { scene } = manifest;
const frameSeconds = frames => +(frames / fps).toFixed(9);
const trimSize = Math.max(1, Math.min(Math.floor(fps / 5), Math.floor(scene.durationFrames / 4)));
const trim = {
  start: frameSeconds(scene.startFrame + trimSize),
  duration: frameSeconds(scene.durationFrames - trimSize),
  playbackStart: frameSeconds(scene.sourceStartFrame + trimSize),
};
const moveTo = frameSeconds(scene.startFrame + Math.floor(trimSize / 2));

function getTiming(html) {
  const match = html.match(/<video\b[^>]*\bid="scene-video"[^>]*>/);
  assert.ok(match, 'Thiếu lớp video chỉnh sửa được.');
  const read = name => {
    const attr = match[0].match(new RegExp(`\\b${name}="([^"]+)"`));
    assert.ok(attr, `Thiếu thuộc tính ${name}.`);
    return Number(attr[1]);
  };
  return { start: read('data-start'), duration: read('data-duration'), playbackStart: read('data-media-start'), track: read('data-track-index') };
}

async function openPreview(page, projectId, timing, label) {
  await page.goto(localUrl(`/?project=${projectId}&embed=1`).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof document.querySelector('hyperframes-player')?.seek === 'function', { timeout: 65_000 });
  let frame;
  for (let attempt = 0; attempt < 60 && !frame; attempt++) {
    for (const candidate of page.frames().filter(frame => frame.url().includes('/preview'))) {
      if (await candidate.$eval('#scene-video', video => Boolean(video.currentSrc)).catch(() => false)) { frame = candidate; break; }
    }
    if (!frame) await setTimeout(500);
  }
  assert.ok(frame, 'Không thấy clip đã nhập trong Studio.');
  const timelineTime = timing.start + timing.duration / 2;
  const sourceTime = timing.playbackStart + timing.duration / 2;
  await page.evaluate(time => document.querySelector('hyperframes-player').seek(time), timelineTime);
  await frame.waitForFunction(time => {
    const video = document.querySelector('#scene-video');
    return video?.readyState >= 2 && video.videoWidth > 0 && Math.abs(video.currentTime - time) < 0.18;
  }, { timeout: 25000 }, sourceTime);
  const actualSourceTime = await frame.$eval('#scene-video', video => video.currentTime);
  await page.screenshot({ path: join(out, `${label}.png`) });
  return { timelineTime, sourceTime, actualSourceTime };
}

await http('/api/health');
await mkdir(out, { recursive: false });
const { imported: [entry] } = await upload(await readFile(join(directory, 'project.zip')), manifest.projectId, requestId());
const projectId = entry.projectId;
const readSource = () => tool('openmotion_get_project', { projectId, file: { path: 'index.html' } });
const original = await readSource();
const originalTiming = getTiming(original.file.content);
assert.deepEqual(originalTiming, { start: scene.startFrame / fps, duration: scene.durationFrames / fps, playbackStart: scene.sourceStartFrame / fps, track: 1 });
const inventory = await tool('openmotion_get_project', { projectId });
const cliSource = Buffer.from(await (await http(inventory.localEditCli.url)).arrayBuffer());
assert.equal(digest(cliSource), inventory.localEditCli.sha256);
const editCli = join(out, 'openmotion-edit.cjs');
await writeFile(editCli, cliSource, { flag: 'wx' });

function prepare(payload) {
  const result = spawnSync(process.execPath, [editCli], { input: JSON.stringify(payload), encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function edit(current, command) {
  const edit = { compositionPath: 'index.html', ...command };
  const { inputs } = prepare({ edit });
  assert.deepEqual(inputs.map(input => input.path), ['index.html']);
  const { textEdits } = prepare({ edit, files: [current.file] });
  assert.ok(textEdits?.files.length);
  return tool('openmotion_edit_project', {
    projectId, requestId: requestId(), expectedRevision: current.revision, expectedVersionId: current.currentVersionId,
    textEdits, presentation: 'background',
  });
}

let browser;
try {
  browser = await runtimeRequire('puppeteer-core').launch({ executablePath: runtime.browser, headless: true, pipe: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1450, height: 1000 });
  const before = await openPreview(page, projectId, originalTiming, 'import-preview');
  await edit(original, { kind: 'trimClips', changes: [{ hfId: 'scene-video', ...trim }] });
  const trimmed = await readSource();
  assert.notEqual(trimmed.revision, original.revision);
  for (const [key, value] of Object.entries(trim)) assert.ok(Math.abs(getTiming(trimmed.file.content)[key] - value) < 0.001);
  await edit(trimmed, { kind: 'moveClips', changes: [{ hfId: 'scene-video', start: moveTo }] });
  const moved = await readSource();
  const finalTiming = getTiming(moved.file.content);
  assert.notEqual(moved.revision, trimmed.revision);
  for (const [key, value] of Object.entries({ ...trim, start: moveTo })) assert.ok(Math.abs(finalTiming[key] - value) < 0.001);
  const after = await openPreview(page, projectId, finalTiming, 'edited-preview');
  const archive = await tool('openmotion_project_archive', { action: 'export', projectIds: [projectId], requestId: requestId() });
  const bytes = await download(archive.downloadUrl);
  const source = [...readProjectZip(bytes)].find(([name]) => name.endsWith('/assets/source.mp4'))?.[1];
  assert.equal(digest(source), manifest.assets[0].sha256);
  await writeFile(join(out, 'studio.zip'), bytes);
  const proof = await exportVideo(projectId, moved, out, manifest);
  await writeFile(join(out, 'report.json'), `${JSON.stringify({
    projectId, originalTiming, finalTiming, before, after, proof, sourceSha256: digest(source), editCliSha256: digest(cliSource),
  }, null, 2)}\n`);
  console.log(`Đã kiểm import, cắt, di chuyển và export ${manifest.projectId} trong Studio.`);
} finally {
  await Promise.all([browser?.close(), rm(editCli, { force: true })]);
}
