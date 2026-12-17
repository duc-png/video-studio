import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { digest, loadManifest } from './manifest.mjs';
import { buildProject, readBuiltProject, renderProject } from './project.mjs';
import { pinnedPackage, run, runtimeRequire, studioRoot } from './runtime.mjs';

pinnedPackage('zod');
const { z } = runtimeRequire('zod');

export const DEFAULT_SHOP_CTA = 'ĐẶT NGAY';

export const GARMENT_TEMPLATES = Object.freeze({
  'polo-vertical-9x16': {
    templateId: 'polo-vertical-9x16',
    labelVi: 'Áo Polo Dọc 9:16 (Reels / Shorts / TikTok Shop)',
    canvas: { width: 1080, height: 1920, fps: 30 },
    framing: { left: 104, top: 380, width: 872, height: 1112, borderRadius: 28, fit: 'cover' },
    defaultHook: 'ÁO POLO DỆT KIM\nGỌN GÀNG MỖI NGÀY',
    defaultCta: DEFAULT_SHOP_CTA,
  },
  'polo-feed-4x5': {
    templateId: 'polo-feed-4x5',
    labelVi: 'Áo Polo Feed 4:5 (TikTok Shop / Facebook Feed)',
    canvas: { width: 1080, height: 1350, fps: 30 },
    framing: { left: 104, top: 228, width: 872, height: 904, borderRadius: 24, fit: 'cover' },
    defaultHook: 'ÁO POLO DỆT KIM\nMẶC ĐẸP MỖI NGÀY',
    defaultCta: DEFAULT_SHOP_CTA,
  },
  'shirt-lookbook-9x16': {
    templateId: 'shirt-lookbook-9x16',
    labelVi: 'Sơ Mi & May Mặc Lookbook 9:16',
    canvas: { width: 1080, height: 1920, fps: 30 },
    framing: { left: 84, top: 356, width: 912, height: 1140, borderRadius: 20, fit: 'cover' },
    defaultHook: 'PHOM DÁNG CHUẨN\nTHOÁNG MÁT CẢ NGÀY',
    defaultCta: DEFAULT_SHOP_CTA,
  },
});

const shopVariantItemSchema = z.strictObject({
  variantId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  hook: z.string().trim().min(1).max(48),
  cta: z.string().trim().min(1).max(24).default(DEFAULT_SHOP_CTA),
});

export const shopVariantsSpecSchema = z.union([
  z.array(shopVariantItemSchema).min(1).max(24),
  z.strictObject({
    variants: z.array(shopVariantItemSchema).min(1).max(24),
  }),
]);

export function listGarmentTemplates() {
  return Object.values(GARMENT_TEMPLATES);
}

async function snapshotFile(filePath) {
  const resolved = resolve(filePath);
  const [bytes, info] = await Promise.all([readFile(resolved), stat(resolved)]);
  return {
    path: resolved,
    size: info.size,
    mtimeMs: info.mtimeMs,
    sha256: digest(bytes),
  };
}

async function verifySnapshotsUnchanged(snapshots) {
  for (const snap of snapshots) {
    const current = await snapshotFile(snap.path);
    if (current.sha256 !== snap.sha256 || current.size !== snap.size) {
      throw new Error(`Tệp nguồn gốc bị thay đổi ngoài ý muốn: ${snap.path}`);
    }
  }
}

export async function stageGarmentShopProject({
  garmentTemplate = 'polo-vertical-9x16',
  clipPath,
  outputDir,
  projectId = 'shop-garment-clip',
  hook,
  cta,
  backgroundPath = join(studioRoot, 'fixtures/polo/background.svg'),
  fontPath = join(studioRoot, 'fixtures/polo/polo-bold.ttf'),
  fontLicensePath = join(studioRoot, 'fixtures/polo/font-OFL.txt'),
  source = 'Clip may mặc cục bộ nhập qua luồng shop',
  license = 'Tài sản thử nghiệm cục bộ của cửa hàng (chỉ kiểm chứng luồng shop, không thay thế P0B-01/P3-02).',
  mode = 'synthetic',
  durationFrames,
  sourceStartFrame = 0,
} = {}) {
  const preset = GARMENT_TEMPLATES[garmentTemplate];
  if (!preset) {
    throw new Error(`Mẫu may mặc không hợp lệ: ${garmentTemplate}. Hỗ trợ: ${Object.keys(GARMENT_TEMPLATES).join(', ')}`);
  }
  if (!clipPath) throw new Error('Thiếu đường dẫn clip cục bộ (--clip FILE.mp4).');
  if (!outputDir) throw new Error('Thiếu thư mục đầu ra (--out DIRECTORY).');
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(projectId)) {
    throw new Error(`projectId không hợp lệ: ${projectId}`);
  }
  if (!['synthetic', 'production'].includes(mode)) {
    throw new Error(`Chế độ mode không hợp lệ: ${mode}`);
  }

  const resolvedClip = resolve(clipPath);
  if (extname(resolvedClip).toLowerCase() !== '.mp4') {
    throw new Error(`Clip may mặc đầu vào phải là tệp .mp4 cục bộ: ${resolvedClip}`);
  }
  const resolvedBg = resolve(backgroundPath);
  const bgExt = extname(resolvedBg).slice(1).toLowerCase();
  if (!['png', 'svg'].includes(bgExt) || (mode === 'production' && bgExt !== 'png')) {
    throw new Error('Nền mẫu may mặc phải là PNG (hoặc SVG khi ở mode="synthetic").');
  }

  const inputSnapshots = await Promise.all([
    snapshotFile(resolvedClip),
    snapshotFile(resolvedBg),
    snapshotFile(fontPath),
    snapshotFile(fontLicensePath),
  ]);

  const targetDir = resolve(outputDir);
  await mkdir(dirname(targetDir), { recursive: true });
  await mkdir(targetDir);

  const scratch = await mkdtemp(join(tmpdir(), 'studio-shop-stage-'));
  try {
    const stagedClipDir = join(scratch, 'staged-clip');
    await run(process.execPath, [
      join(studioRoot, 'scripts/stage-clip.mjs'),
      '--input', resolvedClip,
      '--out', stagedClipDir,
      '--id', projectId,
      '--provider', 'local',
      '--source', source,
      '--license', license,
    ], { capture: true });

    const stagedClipManifest = JSON.parse(await readFile(join(stagedClipDir, 'manifest.json'), 'utf8'));
    const [stagedVideoAsset] = stagedClipManifest.assets;
    const startOffset = Number(sourceStartFrame ?? 0);
    const availableFrames = stagedVideoAsset.frames - startOffset;
    if (!Number.isInteger(startOffset) || startOffset < 0 || availableFrames < 1) {
      throw new Error(`sourceStartFrame (${sourceStartFrame}) vượt quá tổng số khung của clip (${stagedVideoAsset.frames}).`);
    }
    const effectiveDurationFrames = durationFrames !== undefined
      ? Number(durationFrames)
      : stagedVideoAsset.frames - startOffset;
    if (!Number.isInteger(effectiveDurationFrames) || effectiveDurationFrames < 1 || effectiveDurationFrames > availableFrames) {
      throw new Error(`durationFrames (${durationFrames}) không hợp lệ hoặc vượt số khung còn lại (${availableFrames}).`);
    }

    const bgFilename = `background.${bgExt}`;
    await copyFile(resolvedBg, join(targetDir, bgFilename));
    await copyFile(join(stagedClipDir, 'source.mp4'), join(targetDir, 'garment.mp4'));
    await copyFile(resolve(fontPath), join(targetDir, 'polo-bold.ttf'));
    await copyFile(resolve(fontLicensePath), join(targetDir, 'font-OFL.txt'));

    const approval = mode === 'production' ? 'approved' : 'test-only';
    const hashFile = async name => digest(await readFile(join(targetDir, name)));
    const resolvedHook = (hook !== undefined && String(hook).trim() ? String(hook) : preset.defaultHook);
    const resolvedCta = (cta !== undefined && String(cta).trim() ? String(cta) : DEFAULT_SHOP_CTA);

    const manifest = {
      schemaVersion: 1,
      projectId,
      template: 'garment-clip',
      mode,
      approval,
      audio: 'silent',
      canvas: {
        ...preset.canvas,
        durationFrames: effectiveDurationFrames,
      },
      scene: {
        sceneId: `${projectId}-scene`.slice(0, 64),
        garmentTemplate: preset.templateId,
        approval,
        background: 'garment-background',
        video: 'garment-video',
        font: 'garment-font',
        startFrame: 0,
        durationFrames: effectiveDurationFrames,
        sourceStartFrame: startOffset,
        framing: { ...preset.framing },
        hook: resolvedHook,
        cta: resolvedCta,
      },
      assets: [
        {
          assetId: 'garment-background',
          versionId: 'v1',
          role: 'background',
          path: bgFilename,
          sha256: await hashFile(bgFilename),
          approval,
          provenance: {
            source: mode === 'synthetic' ? 'Nền tĩnh khóa khung mẫu may mặc của dự án' : `Nền thương mại đã duyệt (${resolvedBg})`,
            license: mode === 'synthetic' ? 'Tài sản mẫu thử nội bộ' : license,
          },
        },
        {
          assetId: 'garment-video',
          versionId: 'v1',
          role: 'video',
          path: 'garment.mp4',
          sha256: await hashFile('garment.mp4'),
          approval,
          frames: stagedVideoAsset.frames,
          provenance: {
            ...stagedVideoAsset.provenance,
          },
        },
        {
          assetId: 'garment-font',
          versionId: 'inter-extrabold-v1',
          role: 'font',
          path: 'polo-bold.ttf',
          sha256: await hashFile('polo-bold.ttf'),
          approval: 'approved',
          provenance: {
            source: 'Inter ExtraBold cục bộ có đủ dấu tiếng Việt',
            license: 'SIL OFL 1.1',
            licenseFile: {
              path: 'font-OFL.txt',
              sha256: await hashFile('font-OFL.txt'),
            },
          },
        },
      ],
    };

    const manifestPath = join(targetDir, 'manifest.json');
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
    const loaded = await loadManifest(manifestPath);
    await verifySnapshotsUnchanged(inputSnapshots);

    return {
      manifestPath,
      manifest: loaded.manifest,
      inputSnapshots,
    };
  } catch (error) {
    await rm(targetDir, { recursive: true, force: true });
    throw error;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function verifyShopVariantInvariance(variantDirectories) {
  if (!Array.isArray(variantDirectories) || variantDirectories.length < 2) {
    throw new Error('Cần ít nhất 2 thư mục biến thể để kiểm chứng bất biến tài sản nguồn và khung hình.');
  }
  const builtVariants = await Promise.all(variantDirectories.map(dir => readBuiltProject(dir)));
  const [reference, ...others] = builtVariants;
  const stripTextCopy = html => html
    .replace(/(<h1 id="hook-copy"[^>]*>)[\s\S]*?(<\/h1>)/, '$1$2')
    .replace(/(<p id="cta-copy"[^>]*>)[\s\S]*?(<\/p>)/, '$1$2');
  const referenceStrippedHtml = stripTextCopy(reference.files.get('index.html').toString('utf8'));
  const removeCopyFields = ({ scene: { hook, cta, ...sceneRest }, ...manifestRest }) => ({
    ...manifestRest,
    scene: sceneRest,
  });
  const referenceBaseManifest = removeCopyFields(reference.manifest);

  for (const candidate of others) {
    assert.deepEqual(
      removeCopyFields(candidate.manifest),
      referenceBaseManifest,
      'Manifest biến thể shop đã thay đổi ngoài hai trường hook và cta (background/framing/garment source phải bất biến).',
    );
    assert.equal(
      stripTextCopy(candidate.files.get('index.html').toString('utf8')),
      referenceStrippedHtml,
      'HTML composition của biến thể shop bị lệch ở vùng ngoài #hook-copy và #cta-copy.',
    );
    assert.equal(candidate.files.size, reference.files.size, 'Số tệp trong gói ZIP giữa các biến thể không khớp.');
    for (const [name, bytes] of reference.files) {
      if (name === 'index.html') continue;
      assert.ok(candidate.files.get(name)?.equals(bytes), `Tài sản dùng chung trong ZIP bị thay đổi: ${name}`);
    }
  }

  return {
    passed: true,
    comparedVariants: builtVariants.length,
    garmentTemplate: reference.manifest.scene.garmentTemplate,
    lockedCanvas: reference.manifest.canvas,
    lockedFraming: reference.manifest.scene.framing,
    sharedAssetDigests: Object.fromEntries(reference.manifest.assets.map(a => [a.assetId, a.sha256])),
  };
}

export async function exportGarmentShopVariants({
  garmentTemplate = 'polo-vertical-9x16',
  clipPath,
  variants,
  outputDir,
  projectId = 'shop-garment-clip',
  backgroundPath,
  fontPath,
  fontLicensePath,
  source,
  license,
  mode = 'synthetic',
  durationFrames,
  sourceStartFrame = 0,
  renderMp4 = true,
} = {}) {
  if (!outputDir) throw new Error('Thiếu thư mục đầu ra (--out DIRECTORY).');
  const rawVariants = typeof variants === 'string'
    ? JSON.parse(await readFile(resolve(variants), 'utf8'))
    : variants;
  const parsedSpec = shopVariantsSpecSchema.parse(rawVariants);
  const variantList = Array.isArray(parsedSpec) ? parsedSpec : parsedSpec.variants;
  const uniqueIds = new Set(variantList.map(v => v.variantId));
  if (uniqueIds.size !== variantList.length) {
    throw new Error('Danh sách biến thể shop có variantId bị trùng.');
  }

  const rootOut = resolve(outputDir);
  await mkdir(dirname(rootOut), { recursive: true });
  await mkdir(rootOut);

  try {
    const sharedSourceDir = join(rootOut, 'shared-source');
    const firstVariant = variantList[0];
    const staged = await stageGarmentShopProject({
      garmentTemplate,
      clipPath,
      outputDir: sharedSourceDir,
      projectId,
      hook: firstVariant.hook,
      cta: firstVariant.cta,
      ...(backgroundPath ? { backgroundPath } : {}),
      ...(fontPath ? { fontPath } : {}),
      ...(fontLicensePath ? { fontLicensePath } : {}),
      ...(source ? { source } : {}),
      ...(license ? { license } : {}),
      mode,
      ...(durationFrames !== undefined ? { durationFrames } : {}),
      sourceStartFrame,
    });

    const stagedSourceSnapshots = await Promise.all(
      staged.manifest.assets.map(item => snapshotFile(join(sharedSourceDir, item.path))),
    );

    const variantsRoot = join(rootOut, 'variants');
    await mkdir(variantsRoot);
    const exportedVariants = [];
    const variantDirs = [];

    for (const item of variantList) {
      const variantDir = join(variantsRoot, item.variantId);
      await buildProject(staged.manifestPath, variantDir, { hook: item.hook, cta: item.cta });
      if (renderMp4) await renderProject(variantDir);
      const built = await readBuiltProject(variantDir);
      const renderReportPath = join(variantDir, 'render-report.json');
      const renderReport = renderMp4 ? JSON.parse(await readFile(renderReportPath, 'utf8')) : null;
      variantDirs.push(variantDir);
      exportedVariants.push({
        variantId: item.variantId,
        hook: built.manifest.scene.hook,
        cta: built.manifest.scene.cta,
        directory: variantDir,
        zipPath: join(variantDir, 'project.zip'),
        zipSha256: built.zipSha256,
        mp4Path: renderMp4 ? join(variantDir, 'scene.mp4') : null,
        mp4Sha256: renderReport?.mp4Sha256 ?? null,
      });
    }

    await verifySnapshotsUnchanged(staged.inputSnapshots);
    await verifySnapshotsUnchanged(stagedSourceSnapshots);
    const invariance = variantDirs.length >= 2
      ? await verifyShopVariantInvariance(variantDirs)
      : {
        passed: true,
        comparedVariants: 1,
        garmentTemplate: staged.manifest.scene.garmentTemplate,
        lockedCanvas: staged.manifest.canvas,
        lockedFraming: staged.manifest.scene.framing,
        sharedAssetDigests: Object.fromEntries(staged.manifest.assets.map(a => [a.assetId, a.sha256])),
      };

    const report = {
      schemaVersion: 1,
      workflow: 'garment-clip-shop',
      completedAt: new Date().toISOString(),
      projectId,
      garmentTemplate: staged.manifest.scene.garmentTemplate,
      defaultCta: DEFAULT_SHOP_CTA,
      sharedSourceManifest: staged.manifestPath,
      sourceFilesUnmodified: true,
      invariance,
      variants: exportedVariants,
      openMotionPreviewHint: 'Nhập variants/<variantId>/project.zip qua All projects -> Import projects trong OpenMotion Studio (http://127.0.0.1:45173) hoặc chạy node src/cli.mjs preview --out <variantDir>.',
    };
    const reportPath = join(rootOut, 'shop-variants-report.json');
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
    return { reportPath, report };
  } catch (error) {
    await rm(rootOut, { recursive: true, force: true });
    throw error;
  }
}
