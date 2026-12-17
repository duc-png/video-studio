import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { readProjectZip } from '../../openmotion/shared/project-zip.ts';
import { digest } from '../src/manifest.mjs';
import { readBuiltProject } from '../src/project.mjs';
import { run, studioRoot } from '../src/runtime.mjs';
import { download, exportVideo, http, requestId, tool, upload } from './studio-client.mjs';

const outRoot = resolve(process.argv[2] || 'outputs/studio-p2');
await http('/api/health');
await mkdir(outRoot, { recursive: false });

const targets = [
  { id: 'philosophy-piper', dir: 'outputs/philosophy-piper/three-rhythms-piper', editCta: false },
  { id: 'lipsync-2d', dir: 'outputs/lipsync-2d/minh-dialogue', editCta: false },
  { id: 'home-goods-3d', dir: 'outputs/home-goods/celadon-promo', editCta: true },
];

const results = [];

for (const item of targets) {
  const itemOut = join(outRoot, item.id);
  await mkdir(itemOut, { recursive: true });
  const { directory, manifest } = await readBuiltProject(join(studioRoot, item.dir));
  const zipBytes = await readFile(join(directory, 'project.zip'));
  const { imported: [entry] } = await upload(zipBytes, manifest.projectId, requestId());
  const { projectId } = entry;

  const inventory = await tool('openmotion_get_project', { projectId });
  const archive = await tool('openmotion_project_archive', { action: 'export', projectIds: [projectId], requestId: requestId() });
  const roundtripZip = await download(archive.downloadUrl);
  assert.equal(digest(roundtripZip), archive.sha256);
  const exportedEntries = [...readProjectZip(roundtripZip)];

  for (const asset of manifest.assets.filter(a => a.role === 'video')) {
    const suffix = asset.path.replace(/^project/, '');
    const bytes = exportedEntries.find(([name]) => name.endsWith(suffix))?.[1];
    assert.ok(bytes, `ZIP xuất từ Studio thiếu ${suffix}.`);
    assert.equal(digest(bytes), asset.sha256, `SHA-256 thay đổi cho ${suffix}.`);
  }

  let ctaEditProof = null;
  if (item.editCta) {
    const originalHtml = await tool('openmotion_get_project', { projectId, file: { path: 'index.html' } });
    const newCta = 'MUA NGAY HÔM NAY';
    const edited = await tool('openmotion_edit_project', {
      projectId,
      expectedRevision: originalHtml.revision,
      expectedVersionId: originalHtml.currentVersionId,
      requestId: requestId(),
      files: [{ path: 'index.html', content: originalHtml.file.content.replace(manifest.scene.cta, newCta) }],
      presentation: 'background',
    });
    assert.notEqual(edited.revision, originalHtml.revision);
    const verifyEdited = await tool('openmotion_get_project', { projectId, file: { path: 'index.html' } });
    assert.ok(verifyEdited.file.content.includes(newCta), 'Chỉnh sửa CTA trên mẫu product-3d chưa được lưu trong Studio.');

    const restored = await tool('openmotion_edit_project', {
      projectId,
      expectedRevision: edited.revision,
      expectedVersionId: edited.version.versionId,
      requestId: requestId(),
      files: [{ path: 'index.html', content: originalHtml.file.content }],
      presentation: 'background',
    });
    ctaEditProof = { editedRevision: edited.revision, restoredRevision: restored.revision };
  }

  const latestInventory = await tool('openmotion_get_project', { projectId });
  const proof = await exportVideo(projectId, latestInventory, itemOut, manifest);
  let audioQc = null;
  if (manifest.narration) {
    const qcDir = join(itemOut, 'audio-qc');
    await run(process.execPath, [
      join(studioRoot, 'scripts/check-narration.mjs'),
      '--manifest', join(directory, 'manifest.json'),
      '--video', join(itemOut, 'studio.mp4'),
      '--out', qcDir,
    ]);
    const qcReport = JSON.parse(await readFile(join(qcDir, 'report.json'), 'utf8'));
    assert.equal(qcReport.technicalPass, true);
    audioQc = {
      technicalPass: qcReport.technicalPass,
      integratedLufs: qcReport.integratedLufs,
      truePeakDbtp: qcReport.truePeakDbtp,
      outsideCueFrames: qcReport.outsideCueFrames,
    };
  }

  results.push({
    target: item.id,
    manifestProjectId: manifest.projectId,
    studioProjectId: projectId,
    template: manifest.template,
    archiveSha256: archive.sha256,
    ctaEditProof,
    proof,
    audioQc,
  });
}

await writeFile(join(outRoot, 'report.json'), `${JSON.stringify({ passed: true, results }, null, 2)}\n`);
console.log(`Đã nghiệm thu xong ${results.length} dự án nâng cấp (Piper Neural TTS, Rhubarb 2D Lip Sync, Home-Goods 3D Promo) trong OpenMotion Studio.`);
