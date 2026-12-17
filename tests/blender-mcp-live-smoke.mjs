import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readProjectZip } from '../../openmotion/shared/project-zip.ts';
import { resolveMcpLaunchConfig, runBlenderMcpProductPipeline } from '../src/blender-mcp-adapter.mjs';
import { digest } from '../src/manifest.mjs';
import { readBuiltProject } from '../src/project.mjs';
import { runtimeRequire, studioRoot } from '../src/runtime.mjs';
import { download, exportVideo, http, localUrl, requestId, runtime, tool, upload } from './studio-client.mjs';

const outDir = resolve(process.argv[2] || join(studioRoot, 'outputs/blender-mcp-live'));
const resumeStudioOnly = process.argv.includes('--resume-studio');
const launcher = process.env.BLENDER_MCP_LAUNCHER || 'docker';
const addonContainerName = process.env.BLENDER_MCP_ADDON_CONTAINER || '';
const containerSavePath = process.env.BLENDER_MCP_CONTAINER_SAVE_PATH || '';

if (!resumeStudioOnly && existsSync(outDir)) {
  throw new Error(`Thư mục báo cáo smoke MCP for Blender đã tồn tại: ${outDir}`);
}

const pipelineDir = join(outDir, 'pipeline');
const studioOut = join(outDir, 'studio');
await mkdir(outDir, { recursive: true });

let pipelineReport;
if (resumeStudioOnly && existsSync(join(pipelineDir, 'blender-mcp-report.json'))) {
  pipelineReport = JSON.parse(await readFile(join(pipelineDir, 'blender-mcp-report.json'), 'utf8'));
} else {
  const launchConfig = resolveMcpLaunchConfig({
    launcher,
    addonContainerName,
    blenderHost: process.env.BLENDER_HOST || '127.0.0.1',
    blenderPort: process.env.BLENDER_PORT || 9876,
  });

  pipelineReport = await runBlenderMcpProductPipeline({
    launchConfig,
    spec: {
      preset: 'celadon-turntable',
      frames: 36,
      fps: 30,
      width: 1280,
      height: 720,
      degrees: 360,
    },
    outputDir: pipelineDir,
    projectId: 'mcp-celadon-promo',
    samples: 6,
    containerSavePath,
  });
}

// Kiểm định vòng tròn trong OpenMotion Studio thực tế (import, phát thử, chỉnh sửa CTA, export MP4 & ffprobe)
await http('/api/health');
await mkdir(studioOut, { recursive: true });
const builtPackageDir = join(pipelineDir, 'mcp-celadon-promo');
const { directory, manifest } = await readBuiltProject(builtPackageDir);
const { imported: [entry] } = await upload(await readFile(join(directory, 'project.zip')), manifest.projectId, requestId());
const studioProjectId = entry.projectId;

let browser;
let studioCheck;
try {
  browser = await runtimeRequire('puppeteer-core').launch({
    executablePath: runtime.browser,
    headless: true,
    pipe: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1450, height: 1000 });
  await page.goto(localUrl(`/?project=${studioProjectId}&embed=1`).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof document.querySelector('hyperframes-player')?.seek === 'function', { timeout: 65000 });

  let previewFrame = null;
  for (let attempt = 0; attempt < 60 && !previewFrame; attempt++) {
    for (const candidate of page.frames().filter(f => f.url().includes('/preview'))) {
      if (await candidate.$eval('#product-video', v => Boolean(v.currentSrc)).catch(() => false)) {
        previewFrame = candidate;
        break;
      }
    }
    if (!previewFrame) await delay(500);
  }
  assert.ok(previewFrame, 'Không tìm thấy lớp #product-video trong preview OpenMotion Studio.');

  await page.evaluate(() => document.querySelector('hyperframes-player').seek(0.9));
  await previewFrame.waitForFunction(() => {
    const v = document.querySelector('#product-video');
    return v && v.readyState >= 2 && v.videoWidth === 1280 && v.videoHeight === 720 && Math.abs(v.currentTime - 0.9) < 0.2;
  }, { timeout: 25000 });
  const playbackState = await previewFrame.$eval('#product-video', v => ({
    currentTime: v.currentTime,
    videoWidth: v.videoWidth,
    videoHeight: v.videoHeight,
    readyState: v.readyState,
  }));
  await page.screenshot({ path: join(studioOut, 'studio-preview-0.9s.png') });

  // Sửa thử lớp CTA trên timeline Studio rồi khôi phục bản gốc
  const beforeSource = await tool('openmotion_get_project', { projectId: studioProjectId, file: { path: 'index.html' } });
  const editedCta = 'MUA NGAY 3D';
  const edited = await tool('openmotion_edit_project', {
    projectId: studioProjectId,
    requestId: requestId(),
    expectedRevision: beforeSource.revision,
    expectedVersionId: beforeSource.currentVersionId,
    files: [{ path: 'index.html', content: beforeSource.file.content.replace(manifest.scene.cta, editedCta) }],
    presentation: 'background',
  });
  assert.notEqual(edited.revision, beforeSource.revision);
  const editedSource = await tool('openmotion_get_project', { projectId: studioProjectId, file: { path: 'index.html' } });
  assert.match(editedSource.file.content, /MUA NGAY 3D/);

  const restored = await tool('openmotion_edit_project', {
    projectId: studioProjectId,
    requestId: requestId(),
    expectedRevision: edited.revision,
    expectedVersionId: edited.version.versionId,
    files: [{ path: 'index.html', content: beforeSource.file.content }],
    presentation: 'background',
  });
  assert.notEqual(restored.revision, edited.revision);
  const restoredSource = await tool('openmotion_get_project', { projectId: studioProjectId, file: { path: 'index.html' } });
  assert.match(restoredSource.file.content, new RegExp(manifest.scene.cta));

  const archive = await tool('openmotion_project_archive', {
    action: 'export',
    projectIds: [studioProjectId],
    requestId: requestId(),
  });
  const zipBytes = await download(archive.downloadUrl);
  const exportedVideoBytes = [...readProjectZip(zipBytes)].find(([name]) => name.endsWith('/assets/product.mp4'))?.[1];
  assert.equal(digest(exportedVideoBytes), manifest.assets[0].sha256);
  await writeFile(join(studioOut, 'studio.zip'), zipBytes);

  const exportProof = await exportVideo(studioProjectId, restoredSource, studioOut, manifest);
  studioCheck = {
    passed: true,
    studioProjectId,
    playbackState,
    ctaEditVerified: true,
    editedRevision: edited.revision,
    restoredRevision: restored.revision,
    exportedZipPath: join(studioOut, 'studio.zip'),
    exportedMp4Path: join(studioOut, 'studio.mp4'),
    previewScreenshotPath: join(studioOut, 'studio-preview-0.9s.png'),
    ffprobeProof: exportProof,
  };
} finally {
  await browser?.close();
}

const fullReport = {
  testedAt: new Date().toISOString(),
  fullLiveIntegrationPassed: true,
  checks: {
    ...pipelineReport.checks,
    openMotionPlaybackExport: studioCheck,
  },
};
await writeFile(join(outDir, 'report.json'), `${JSON.stringify(fullReport, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify({
  fullLiveIntegrationPassed: true,
  reportPath: join(outDir, 'report.json'),
  blendPath: pipelineReport.checks.blendSave.blendPath,
  editableZipPath: studioCheck.exportedZipPath,
  exportedMp4Path: studioCheck.exportedMp4Path,
}, null, 2));
