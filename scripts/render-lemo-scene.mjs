import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { digest } from '../src/manifest.mjs';
import { renderRuntime, run, studioRoot } from '../src/runtime.mjs';
import { inspectVideo } from '../src/video.mjs';

const target = resolve(process.argv[2] || 'outputs/providers/lemo-source');
const fixtureDir = resolve(studioRoot, process.argv[3] || 'fixtures/lemo');
const projectId = process.argv[4] || 'quiet-water';
const durationSeconds = Number(process.argv[5] || 4);
const durationFrames = Math.round(durationSeconds * 30);
const isDefaultFixture = relative(studioRoot, fixtureDir).replaceAll('\\', '/') === 'fixtures/lemo';
const upstream = join(studioRoot, '../lemo-opuscar-anime/lemo-opuscar');
const lemo = join(studioRoot, '.runtime/lemo');
const runtime = renderRuntime();
const lock = JSON.parse(await readFile(join(upstream, 'package-lock.json'), 'utf8'));
const playwright = JSON.parse(await readFile(join(lemo, 'node_modules/playwright-core/package.json'), 'utf8'));
if (playwright.version !== lock.packages['node_modules/playwright-core'].version) throw new Error('Cần Playwright theo lockfile của Lemo.');

await mkdir(join(lemo, 'core/render'), { recursive: true });
await copyFile(join(upstream, 'core/lib.js'), join(lemo, 'core/lib.js'));
for (const name of ['video.mjs', 'page.mjs', 'serve.mjs', 'browser.mjs', 'slot.mjs']) {
  await copyFile(join(upstream, 'core/render', name), join(lemo, 'core/render', name));
}

await mkdir(resolve(target, '..'), { recursive: true });
await mkdir(target);
const filename = join(target, 'source.mp4');
await run(process.execPath, [
  join(lemo, 'core/render/video.mjs'), fixtureDir,
  '--fps', '30', '--workers', '1', '--size', '1280x720', '--out', filename,
], { cwd: lemo, env: { ...runtime.env, PLAYWRIGHT_CHROME: runtime.browser, LEMO_FETCH: '0' } });

const canvas = { width: 1280, height: 720, fps: 30, durationFrames };
const probe = await inspectVideo(runtime, filename, { canvas, scene: { durationFrames } }, { source: true });
const relFixture = relative(studioRoot, fixtureDir).replaceAll('\\', '/');
const sceneTiming = isDefaultFixture
  ? { startFrame: 15, sourceStartFrame: 12, durationFrames: 84 }
  : { startFrame: 0, sourceStartFrame: 0, durationFrames };
const manifest = {
  schemaVersion: 1,
  projectId, template: 'clip', mode: 'synthetic', approval: 'test-only',
  canvas, audio: 'silent',
  scene: { sceneId: `${projectId}-clip`, approval: 'test-only', video: `${projectId}-video`, ...sceneTiming },
  assets: [{
    assetId: `${projectId}-video`, versionId: 'v1', role: 'video', path: 'source.mp4',
    sha256: digest(await readFile(filename)), approval: 'test-only', frames: durationFrames,
    provenance: {
      provider: 'lemo', source: `${relFixture}/index.html, render bằng Lemo-Opuscar core/render/video.mjs`,
      license: 'Minh họa gốc của dự án cho bài thử tích hợp.',
      credit: 'Dùng trình render và thư viện tiện ích Lemo-Opuscar by Lemomo (LemoLab), mã MIT.',
    },
  }],
};
await writeFile(join(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
await writeFile(join(target, 'probe.json'), `${JSON.stringify({ ...probe, format: { ...probe.format, filename: 'source.mp4' } }, null, 2)}\n`);
