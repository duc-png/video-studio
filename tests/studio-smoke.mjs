import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { readProjectZip } from '../../openmotion/shared/project-zip.ts';
import { digest } from '../src/manifest.mjs';
import { runtimeRequire } from '../src/runtime.mjs';
import { download, exportVideo, http, localUrl, requestId, runtime, tool, upload } from './studio-client.mjs';

const out = resolve(process.argv[2] || 'outputs/studio');
const puppeteer = runtimeRequire('puppeteer-core');

async function preview(page, id, selector, text, times, directory, label) {
  await page.goto(localUrl(`/?project=${id}&embed=1`).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof document.querySelector('hyperframes-player')?.seek === 'function', { timeout: 65_000 });
  let found;
  for (let retry = 0; retry < 60 && !found; retry++) {
    for (const frame of page.frames().filter(frame => frame.url().includes('/preview'))) {
      if (await frame.$eval(selector, element => element.textContent.trim()).catch(() => null) === text) { found = frame; break; }
    }
    if (!found) await setTimeout(500);
  }
  assert.ok(found, `Không tìm được lớp đã nhập trong preview ${label}.`);
  for (const time of times) {
    await page.evaluate(value => document.querySelector('hyperframes-player').seek(value), time);
    await page.waitForFunction(value => Math.abs(document.querySelector('hyperframes-player').currentTime - value) < 0.15, {}, time);
    await found.evaluate(() => document.fonts.ready.then(() => true));
    await setTimeout(450);
    await page.screenshot({ path: join(directory, `${label}-${time}.png`) });
  }
}

const targets = [
  { name: 'baseline', input: 'outputs/baseline', file: 'compositions/left-card.html', selector: '#left-card-body [data-hf-id="duplicate-headline"]', times: [0.5, 2.5, 4.9] },
  { name: 'variant-a', input: 'outputs/polo/variant-a', file: 'index.html', selector: '#cta-copy', times: [1, 5, 9.9] },
  { name: 'variant-b', input: 'outputs/polo/variant-b', file: 'index.html', selector: '#cta-copy', times: [1, 5, 9.9] },
];

await http('/api/health');
await mkdir(out);
const rejected = await upload(Buffer.from('invalid'), 'invalid', requestId(), 400);
assert.equal(rejected.code, 'INVALID_ARGUMENT');
const browser = await puppeteer.launch({ executablePath: runtime.browser, headless: true, pipe: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 1000 });
  for (const target of targets) {
    const directory = join(out, target.name);
    await mkdir(directory);
    const zip = await readFile(join(target.input, 'project.zip'));
    const zipFiles = readProjectZip(zip);
    const textMatch = zipFiles.get(target.file).toString().match(target.name === 'baseline'
      ? /data-hf-id="duplicate-headline"[^>]*>\s*([^<]+)</ : /<p id="cta-copy"[^>]*>([^<]+)</);
    const original = textMatch[1].trim();
    const idempotencyKey = requestId();
    const { imported: [entry] } = await upload(zip, target.name, idempotencyKey);
    const replay = await upload(zip, target.name, idempotencyKey, 200);
    assert.equal(entry.projectId, replay.imported[0].projectId);
    const { projectId } = entry;
    console.log(`Đã import ${target.name} vào ${projectId}.`);
    await preview(page, projectId, target.selector, original, target.times, directory, 'preview');
    const inventory = await tool('openmotion_get_project', { projectId });
    const archive = await tool('openmotion_project_archive', { action: 'export', projectIds: [projectId], requestId: requestId() });
    const roundtrip = await download(archive.downloadUrl);
    assert.equal(digest(roundtrip), archive.sha256);
    const exported = readProjectZip(roundtrip);
    assert.ok([...exported.values()].some(bytes => bytes.equals(zipFiles.get(target.file))));
    await writeFile(join(directory, 'studio.zip'), roundtrip);
    if (target.name === 'baseline') await upload(roundtrip, 'roundtrip-baseline', requestId());
    const manifest = target.name === 'baseline'
      ? { canvas: { width: 960, height: 540, fps: 30 }, scene: { durationFrames: 150 } }
      : JSON.parse(await readFile(join(target.input, 'manifest.json'), 'utf8'));
    const proof = await exportVideo(projectId, inventory, directory, manifest);
    const current = await tool('openmotion_get_project', { projectId, file: { path: target.file } });
    const edited = `${original} Q2`;
    const saved = await tool('openmotion_edit_project', {
      projectId, expectedRevision: current.revision, expectedVersionId: current.currentVersionId, requestId: requestId(),
      files: [{ path: target.file, content: current.file.content.replace(original, edited) }],
      presentation: 'background',
    });
    assert.ok(saved.changedFiles.includes(target.file));
    assert.notEqual(saved.revision, current.revision);
    await preview(page, projectId, target.selector, edited, target.times.slice(-1), directory, 'edited');
    const restored = await tool('openmotion_edit_project', {
      projectId, expectedRevision: saved.revision, expectedVersionId: saved.version.versionId, requestId: requestId(),
      files: [{ path: target.file, content: current.file.content }], presentation: 'background',
    });
    assert.ok(restored.changedFiles.includes(target.file));
    const verified = await tool('openmotion_get_project', { projectId, file: { path: target.file } });
    const canonical = content => target.name === 'baseline' ? content.replace(/ data-hf-id="[^"]+"/g, '') : content;
    assert.equal(canonical(verified.file.content), canonical(current.file.content));
    await writeFile(join(directory, 'report.json'), `${JSON.stringify({ imported: entry, invalidZipStatus: 400, previewTimes: target.times, proof, editedRevision: saved.revision, restoredRevision: restored.revision }, null, 2)}\n`);
    console.log(`Studio đã xem trước, xuất và kiểm tra chỉnh sửa ${target.name}.`);
  }
} finally {
  await browser.close();
}
