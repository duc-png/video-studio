import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readProjectZip } from '../../openmotion/shared/project-zip.ts';
import { digest } from '../src/manifest.mjs';
import { readBuiltProject } from '../src/project.mjs';
import { runtimeRequire, studioRoot } from '../src/runtime.mjs';
import { download, exportVideo, http, localUrl, requestId, runtime, tool, upload } from './studio-client.mjs';

const campaignDir = resolve(process.argv[2] || join(studioRoot, 'outputs/shop/polo-9x16-campaign'));
const studioOutRoot = resolve(process.argv[3] || join(studioRoot, 'outputs/shop/studio'));

await http('/api/health');
await mkdir(studioOutRoot, { recursive: false });

const variantTargets = [
  { id: 'variant-a', dir: join(campaignDir, 'variants/variant-a'), interactiveEdit: true },
  { id: 'variant-b', dir: join(campaignDir, 'variants/variant-b'), interactiveEdit: false },
];

let browser;
const results = [];
try {
  browser = await runtimeRequire('puppeteer-core').launch({
    executablePath: runtime.browser,
    headless: true,
    pipe: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  for (const target of variantTargets) {
    const itemOut = join(studioOutRoot, target.id);
    await mkdir(itemOut, { recursive: true });
    const { directory, manifest } = await readBuiltProject(target.dir);
    const zipBytes = await readFile(join(directory, 'project.zip'));
    const { imported: [entry] } = await upload(zipBytes, `${manifest.projectId}-${target.id}`.slice(0, 64), requestId());
    const { projectId } = entry;

    // 1. Mở preview trong OpenMotion Studio thực tế, tua tới 1.5s và xác nhận cả 4 track (nền, clip may mặc, hook, CTA)
    const page = await browser.newPage();
    let previewState;
    try {
      await page.setViewport({ width: 1450, height: 1050 });
      await page.goto(localUrl(`/?project=${projectId}&embed=1`).href, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => typeof document.querySelector('hyperframes-player')?.seek === 'function', { timeout: 65000 });

      let previewFrame = null;
      for (let attempt = 0; attempt < 60 && !previewFrame; attempt++) {
        for (const candidate of page.frames().filter(f => f.url().includes('/preview'))) {
          if (await candidate.$eval('#garment-video', v => Boolean(v.currentSrc)).catch(() => false)) {
            previewFrame = candidate;
            break;
          }
        }
        if (!previewFrame) await delay(500);
      }
      assert.ok(previewFrame, `Không tìm thấy lớp #garment-video trong preview Studio cho ${target.id}.`);

      await page.evaluate(() => document.querySelector('hyperframes-player').seek(1.5));
      await previewFrame.waitForFunction(() => {
        const v = document.querySelector('#garment-video');
        const bg = document.querySelector('#background');
        const hook = document.querySelector('#hook-copy');
        const cta = document.querySelector('#cta-copy');
        return v && v.readyState >= 2 && v.videoWidth > 0 && Math.abs(v.currentTime - 1.5) < 0.25 &&
          bg && bg.complete && hook && cta && getComputedStyle(cta).opacity !== '0';
      }, { timeout: 25000 });

      previewState = await previewFrame.evaluate(() => {
        const v = document.querySelector('#garment-video');
        const rect = v.getBoundingClientRect();
        return {
          currentTime: v.currentTime,
          videoWidth: v.videoWidth,
          videoHeight: v.videoHeight,
          readyState: v.readyState,
          garmentBox: { width: Math.round(rect.width), height: Math.round(rect.height) },
          hookText: document.querySelector('#hook-copy')?.innerText?.trim(),
          ctaText: document.querySelector('#cta-copy')?.innerText?.trim(),
        };
      });
      await page.screenshot({ path: join(itemOut, 'studio-preview-1.5s.png') });
    } finally {
      await page.close();
    }

    // 2. Thử sửa chữ hook & CTA trực tiếp trong OpenMotion Studio rồi khôi phục bản gốc (không chạm tài sản nguồn)
    let editProof = null;
    if (target.interactiveEdit) {
      const beforeHtml = await tool('openmotion_get_project', { projectId, file: { path: 'index.html' } });
      const editedCta = 'MUA NGAY HÔM NAY';
      const edited = await tool('openmotion_edit_project', {
        projectId,
        requestId: requestId(),
        expectedRevision: beforeHtml.revision,
        expectedVersionId: beforeHtml.currentVersionId,
        files: [{ path: 'index.html', content: beforeHtml.file.content.replace(manifest.scene.cta, editedCta) }],
        presentation: 'background',
      });
      assert.notEqual(edited.revision, beforeHtml.revision);
      const afterEdit = await tool('openmotion_get_project', { projectId, file: { path: 'index.html' } });
      assert.match(afterEdit.file.content, /MUA NGAY HÔM NAY/);

      const restored = await tool('openmotion_edit_project', {
        projectId,
        requestId: requestId(),
        expectedRevision: edited.revision,
        expectedVersionId: edited.version.versionId,
        files: [{ path: 'index.html', content: beforeHtml.file.content }],
        presentation: 'background',
      });
      assert.notEqual(restored.revision, edited.revision);
      editProof = { editedRevision: edited.revision, restoredRevision: restored.revision };
    }

    // 3. Xuất lại gói ZIP chỉnh sửa được từ Studio và đối chiếu SHA-256 từng tài sản gốc (background + garment.mp4)
    const archive = await tool('openmotion_project_archive', {
      action: 'export',
      projectIds: [projectId],
      requestId: requestId(),
    });
    const roundtripZip = await download(archive.downloadUrl);
    assert.equal(digest(roundtripZip), archive.sha256);
    await writeFile(join(itemOut, 'studio.zip'), roundtripZip);

    const exportedEntries = [...readProjectZip(roundtripZip)];
    for (const asset of manifest.assets) {
      const suffix = asset.path.replace(/^project/, '');
      const bytes = exportedEntries.find(([name]) => name.endsWith(suffix))?.[1];
      assert.ok(bytes, `ZIP xuất từ Studio thiếu ${suffix}.`);
      assert.equal(digest(bytes), asset.sha256, `SHA-256 tài sản nguồn bị đổi sau vòng Studio: ${suffix}`);
    }

    // 4. Xuất MP4 từ OpenMotion Studio và kiểm tra bằng ffprobe
    const latestInventory = await tool('openmotion_get_project', { projectId });
    const ffprobeProof = await exportVideo(projectId, latestInventory, itemOut, manifest);

    results.push({
      variantId: target.id,
      studioProjectId: projectId,
      hook: manifest.scene.hook,
      cta: manifest.scene.cta,
      previewState,
      editProof,
      exportedZipPath: join(itemOut, 'studio.zip'),
      exportedMp4Path: join(itemOut, 'studio.mp4'),
      ffprobeProof,
    });
  }
} finally {
  await browser?.close();
}

assert.deepEqual(
  results[0].ffprobeProof.streams[0].width,
  results[1].ffprobeProof.streams[0].width,
);
const reportPath = join(studioOutRoot, 'report.json');
await writeFile(reportPath, `${JSON.stringify({
  passed: true,
  note: 'Nghiệm thu luồng shop may mặc (SHOP-01) trên fixture cục bộ; không tính làm bằng chứng cho P0B-01 hay P3-02.',
  results,
}, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify({ passed: true, reportPath, variantsVerified: results.length }, null, 2));
