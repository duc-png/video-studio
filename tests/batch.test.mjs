import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { computeDedupKey, runBatch } from '../src/batch.mjs';
import { digest, loadManifest } from '../src/manifest.mjs';
import { buildProject, readBuiltProject } from '../src/project.mjs';
import { derivePoloColorVariant } from '../src/recolor.mjs';
import { renderRuntime, run, studioRoot } from '../src/runtime.mjs';

const poloFixture = join(studioRoot, 'fixtures/polo/project.json');

test('biến thể màu giữ nguyên master bất biến, gắn derivedFrom + mặt nạ và xây được gói 4:5 lẫn 4K', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-recolor-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const masterFgPath = join(studioRoot, 'fixtures/polo/foreground.svg');
  const masterBefore = await readFile(masterFgPath);

  const variantDir = join(root, 'emerald-4x5');
  const { manifestPath, manifest } = await derivePoloColorVariant({
    masterManifestPath: poloFixture,
    color: 'emerald',
    outputDirectory: variantDir,
    canvas: { width: 1080, height: 1350, fps: 30 },
    copy: { hook: 'MẶC ĐẸP\nMỖI NGÀY', cta: 'CHỌN MẪU' },
  });

  assert.deepEqual(await readFile(masterFgPath), masterBefore);
  const fgAsset = manifest.assets.find(item => item.role === 'foreground');
  assert.equal(fgAsset.versionId, 'v1-emerald');
  assert.equal(fgAsset.provenance.derivedFrom.sha256, digest(masterBefore));
  assert.equal(fgAsset.provenance.derivedFrom.region, 'garment-fabric');

  const built4x5 = join(root, 'built-4x5');
  await buildProject(manifestPath, built4x5);
  const project4x5 = await readBuiltProject(built4x5);
  assert.ok(project4x5.files.has('assets/foreground-mask.png'));
  assert.match(project4x5.files.get('index.html').toString('utf8'), /data-width="1080" data-height="1350"/);

  const variant4kDir = join(root, 'burgundy-4k');
  const derived4k = await derivePoloColorVariant({
    masterManifestPath: poloFixture,
    color: 'burgundy',
    outputDirectory: variant4kDir,
    canvas: { width: 2160, height: 3840, fps: 30 },
  });
  const built4k = join(root, 'built-4k');
  await buildProject(derived4k.manifestPath, built4k);
  const project4k = await readBuiltProject(built4k);
  assert.match(project4k.files.get('index.html').toString('utf8'), /data-width="2160" data-height="3840"/);
  assert.notEqual(computeDedupKey(project4x5.manifest), computeDedupKey(project4k.manifest));

  const badManifest = structuredClone(manifest);
  const badFg = badManifest.assets.find(item => item.role === 'foreground');
  badFg.versionId = badFg.provenance.derivedFrom.versionId;
  const badPath = join(variantDir, 'bad.json');
  await writeFile(badPath, JSON.stringify(badManifest));
  await assert.rejects(loadManifest(badPath), /khác bản master/);
});

test('batch chặn tác vụ trả phí/ngoài chưa duyệt, chống trùng render và chỉ retry đúng mục lỗi', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-batch-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { ffmpeg } = renderRuntime();

  async function makeShortClip(name, color) {
    const raw = join(root, `${name}.mp4`);
    await run(ffmpeg, [
      '-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=160x90:r=30:d=0.2`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', raw,
    ]);
    const stage = join(root, `stage-${name}`);
    await run(process.execPath, [
      join(studioRoot, 'scripts/stage-clip.mjs'), '--input', raw, '--out', stage, '--id', name,
      '--provider', 'local', '--source', `FFmpeg ${color}`, '--license', 'Kiểm thử nội bộ',
    ]);
    return join(stage, 'manifest.json');
  }

  const clipOneManifest = await makeShortClip('clip-one', 'navy');
  const clipTwoManifest = await makeShortClip('clip-two', 'forestgreen');

  const specsDir = join(root, 'specs');
  await mkdir(specsDir);
  const unapprovedPaidSpec = join(specsDir, 'paid.json');
  await writeFile(unapprovedPaidSpec, JSON.stringify({
    schemaVersion: 1,
    batchId: 'paid-blocked',
    budget: { currency: 'USD', maxEstimatedUsd: 5, paidActionsApproved: false, externalActionsApproved: false },
    items: [{ itemId: 'paid-item', manifest: clipOneManifest, cost: { estimatedUsd: 0.5, external: false } }],
  }));
  await assert.rejects(runBatch(unapprovedPaidSpec, join(root, 'out-paid')), /paidActionsApproved/);

  const unapprovedExternalSpec = join(specsDir, 'external.json');
  await writeFile(unapprovedExternalSpec, JSON.stringify({
    schemaVersion: 1,
    batchId: 'ext-blocked',
    budget: { currency: 'USD', maxEstimatedUsd: 0, paidActionsApproved: false, externalActionsApproved: false },
    items: [{ itemId: 'ext-item', manifest: clipOneManifest, cost: { estimatedUsd: 0, external: true } }],
  }));
  await assert.rejects(runBatch(unapprovedExternalSpec, join(root, 'out-ext')), /externalActionsApproved/);

  const realClipTwo = JSON.parse(await readFile(clipTwoManifest, 'utf8'));
  const realSha = realClipTwo.assets[0].sha256;
  const brokenClipTwo = structuredClone(realClipTwo);
  brokenClipTwo.assets[0].sha256 = '0'.repeat(64);
  await writeFile(clipTwoManifest, JSON.stringify(brokenClipTwo));

  const retrySpec = join(specsDir, 'retry-batch.json');
  await writeFile(retrySpec, JSON.stringify({
    schemaVersion: 1,
    batchId: 'retry-check',
    budget: { currency: 'USD', maxEstimatedUsd: 1, paidActionsApproved: true, externalActionsApproved: false },
    items: [
      { itemId: 'scene-ok', manifest: clipOneManifest, cost: { estimatedUsd: 0.25, external: false } },
      { itemId: 'scene-dup', manifest: clipOneManifest, cost: { estimatedUsd: 0.25, external: false } },
      { itemId: 'scene-broken', manifest: clipTwoManifest, cost: { estimatedUsd: 0.25, external: false } },
    ],
  }));

  const batchOut = join(root, 'batch-out');
  await assert.rejects(runBatch(retrySpec, batchOut), /scene-broken/);

  const firstState = JSON.parse(await readFile(join(batchOut, 'batch-state.json'), 'utf8'));
  assert.equal(firstState.items['scene-ok'].status, 'completed');
  assert.equal(firstState.items['scene-ok'].attempts, 1);
  assert.equal(firstState.items['scene-ok'].incurredCostUsd, 0.25);
  assert.equal(firstState.items['scene-dup'].status, 'deduplicated');
  assert.equal(firstState.items['scene-dup'].attempts, 0);
  assert.equal(firstState.items['scene-dup'].incurredCostUsd, 0);
  assert.equal(firstState.items['scene-dup'].reusedFromItemId, 'scene-ok');
  assert.equal(firstState.items['scene-broken'].status, 'failed');
  assert.equal(firstState.items['scene-broken'].attempts, 1);
  assert.equal(firstState.items['scene-broken'].incurredCostUsd, 0);

  realClipTwo.assets[0].sha256 = realSha;
  await writeFile(clipTwoManifest, JSON.stringify(realClipTwo));

  const secondReport = await runBatch(retrySpec, batchOut, { retryFailed: true });
  assert.equal(secondReport.passed, true);
  assert.equal(secondReport.runCount, 2);
  assert.deepEqual(secondReport.lastRun.reusedCompleted, ['scene-ok']);
  assert.deepEqual(secondReport.lastRun.deduplicated, ['scene-dup']);
  assert.deepEqual(secondReport.lastRun.executed, ['scene-broken']);
  assert.equal(secondReport.items['scene-ok'].attempts, 1);
  assert.equal(secondReport.items['scene-broken'].attempts, 2);
  assert.equal(secondReport.items['scene-broken'].errorHistory.length, 1);
  assert.equal(secondReport.totals.totalIncurredCostUsd, 0.5);
  assert.equal(secondReport.totals.avoidedDuplicateRenders, 1);
});
