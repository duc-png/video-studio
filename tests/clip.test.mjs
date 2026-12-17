import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { digest, loadManifest } from '../src/manifest.mjs';
import { buildProject, readBuiltProject } from '../src/project.mjs';
import { renderRuntime, run, studioRoot } from '../src/runtime.mjs';

test('MP4 có tiếng được chuẩn hóa, giữ nguyên nguồn và đóng ZIP native với điểm cắt', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-clip-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const input = join(root, 'input.mp4');
  await run(renderRuntime().ffmpeg, [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24:duration=1',
    '-f', 'lavfi', '-i', 'sine=duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', input,
  ]);
  const original = await readFile(input);
  const stage = join(root, 'stage');
  await run(process.execPath, [
    join(studioRoot, 'scripts/stage-clip.mjs'), '--input', input, '--out', stage, '--id', 'test-clip',
    '--provider', 'local', '--source', 'FFmpeg testsrc2', '--license', 'Kiểm thử nội bộ',
  ]);
  assert.deepEqual(await readFile(input), original);
  const manifestPath = join(stage, 'manifest.json');
  const { manifest } = await loadManifest(manifestPath);
  assert.equal(manifest.assets[0].provenance.sourceSha256, digest(original));
  assert.notEqual(manifest.assets[0].sha256, digest(original));
  assert.equal(manifest.assets[0].frames, 30);
  manifest.scene.startFrame = 6;
  manifest.scene.sourceStartFrame = 3;
  manifest.scene.durationFrames = 18;
  await writeFile(manifestPath, JSON.stringify(manifest));
  const build = join(root, 'build');
  await buildProject(manifestPath, build);
  const { files } = await readBuiltProject(build);
  assert.match(files.get('index.html').toString(), /data-start="0\.2" data-duration="0\.6" data-media-start="0\.1"/);
  assert.equal(digest(files.get('assets/source.mp4')), manifest.assets[0].sha256);
  manifest.scene.sourceStartFrame = 18;
  await writeFile(manifestPath, JSON.stringify(manifest));
  await assert.rejects(loadManifest(manifestPath), /vượt thời lượng/);
});
