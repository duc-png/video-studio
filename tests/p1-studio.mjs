import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { readProjectZip } from '../../openmotion/shared/project-zip.ts';
import { digest } from '../src/manifest.mjs';
import { readBuiltProject } from '../src/project.mjs';
import { run, studioRoot } from '../src/runtime.mjs';
import { download, exportVideo, http, requestId, tool, upload } from './studio-client.mjs';

const outRoot = resolve(process.argv[2] || 'outputs/studio-p1');
await http('/api/health');
await mkdir(outRoot, { recursive: false });

const targets = [
  { id: 'philosophy', dir: 'outputs/philosophy/three-rhythms' },
  { id: 'animation-2d', dir: 'outputs/animation-2d/minh-two-scenes' },
  { id: 'blender-3d', dir: 'outputs/blender/ceramic-turntable' },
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
    assert.ok(bytes, `ZIP xuất từ Studio thiếu tài sản video ${suffix}.`);
    assert.equal(digest(bytes), asset.sha256, `SHA-256 thay đổi cho ${suffix}.`);
  }

  let captionInfo = null;
  if (manifest.narration) {
    const trackList = await tool('openmotion_assets_use', {
      action: 'transcript',
      transcript: { command: 'caption_tracks', projectId, compositionPath: 'index.html' },
    });
    const captionTrack = trackList.tracks.find(track => track.id === 'narration-vi');
    assert.ok(captionTrack, `Studio thiếu track phụ đề narration-vi cho ${manifest.projectId}.`);
    assert.equal(captionTrack.cueCount, manifest.narration.cues.length);

    const srtExport = await tool('openmotion_assets_use', {
      action: 'transcript',
      transcript: { command: 'caption_export', projectId, compositionPath: 'index.html', format: 'srt', transcriptId: 'narration-vi' },
    });
    for (const cue of manifest.narration.cues) {
      assert.ok(srtExport.content.includes(cue.text), `SRT thiếu phụ đề: ${cue.text}`);
    }
    await writeFile(join(itemOut, 'exported.srt'), srtExport.content);
    captionInfo = { trackId: captionTrack.id, cueCount: captionTrack.cueCount };
  }

  const proof = await exportVideo(projectId, inventory, itemOut, manifest);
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
    captionInfo,
    proof,
    audioQc,
  });
}

await writeFile(join(outRoot, 'report.json'), `${JSON.stringify({ passed: true, results }, null, 2)}\n`);
console.log(`Đã nghiệm thu xong ${results.length} dự án P1 (Philosophy, Animation 2D, Blender 3D) trong OpenMotion Studio.`);
