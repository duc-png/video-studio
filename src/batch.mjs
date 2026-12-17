import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { digest, loadManifest } from './manifest.mjs';
import { buildProject, readBuiltProject, renderProject } from './project.mjs';
import { colorPalettes, derivePoloColorVariant } from './recolor.mjs';
import { pinnedPackage, runtimeRequire } from './runtime.mjs';

pinnedPackage('zod');
const { z } = runtimeRequire('zod');

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const text = z.string().trim().min(1);
const copyOverride = z.strictObject({
  hook: text.max(48),
  cta: text.max(24).default('ĐẶT NGAY'),
});
const canvasOverride = z.union([
  z.strictObject({ width: z.literal(1080), height: z.literal(1920), fps: z.literal(30) }),
  z.strictObject({ width: z.literal(1080), height: z.literal(1350), fps: z.literal(30) }),
  z.strictObject({ width: z.literal(2160), height: z.literal(3840), fps: z.literal(30) }),
]);
const itemCostSchema = z.strictObject({
  estimatedUsd: z.number().min(0).max(10_000).default(0),
  external: z.boolean().default(false),
}).default({ estimatedUsd: 0, external: false });

const batchItemSchema = z.strictObject({
  itemId: id,
  manifest: text,
  color: z.enum(Object.keys(colorPalettes)).optional(),
  canvas: canvasOverride.optional(),
  copy: copyOverride.optional(),
  cost: itemCostSchema,
});

export const batchSpecSchema = z.strictObject({
  schemaVersion: z.literal(1),
  batchId: id,
  budget: z.strictObject({
    currency: z.literal('USD').default('USD'),
    maxEstimatedUsd: z.number().min(0).max(100_000).default(0),
    paidActionsApproved: z.boolean().default(false),
    externalActionsApproved: z.boolean().default(false),
  }).default({ currency: 'USD', maxEstimatedUsd: 0, paidActionsApproved: false, externalActionsApproved: false }),
  items: z.array(batchItemSchema).min(1).max(100),
});

export function computeDedupKey(manifest) {
  const canonical = {
    template: manifest.template,
    mode: manifest.mode,
    audio: manifest.audio,
    canvas: manifest.canvas,
    scene: manifest.scene,
    narration: manifest.narration ?? null,
    assets: manifest.assets.map(asset => ({
      role: asset.role,
      assetId: asset.assetId,
      versionId: asset.versionId,
      sha256: asset.sha256,
    })),
  };
  return digest(Buffer.from(JSON.stringify(canonical), 'utf8'));
}

async function atomicWriteJson(targetPath, value) {
  const tempPath = `${targetPath}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(tempPath, targetPath);
}

async function stageCanvasOrCopyVariant(masterManifestPath, stageDir, canvas, copy) {
  const masterRoot = dirname(resolve(masterManifestPath));
  const { manifest } = await loadManifest(masterManifestPath, copy);
  if (canvas && manifest.template !== 'polo') {
    throw new Error('Ghi đè canvas trong batch hiện chỉ áp dụng cho mẫu polo.');
  }
  await mkdir(dirname(stageDir), { recursive: true });
  await mkdir(stageDir);
  try {
    for (const asset of manifest.assets) {
      const destAsset = join(stageDir, asset.path);
      await mkdir(dirname(destAsset), { recursive: true });
      await copyFile(join(masterRoot, asset.path), destAsset);
      if (asset.provenance.licenseFile) {
        const destLicense = join(stageDir, asset.provenance.licenseFile.path);
        await mkdir(dirname(destLicense), { recursive: true });
        await copyFile(join(masterRoot, asset.provenance.licenseFile.path), destLicense);
      }
      if (asset.provenance.derivedFrom?.mask) {
        const destMask = join(stageDir, asset.provenance.derivedFrom.mask.path);
        await mkdir(dirname(destMask), { recursive: true });
        await copyFile(join(masterRoot, asset.provenance.derivedFrom.mask.path), destMask);
      }
    }
    const nextCanvas = canvas ?? manifest.canvas;
    const nextManifest = {
      ...manifest,
      projectId: `${manifest.projectId}-${nextCanvas.width}x${nextCanvas.height}`.slice(0, 64).replace(/-+$/, ''),
      canvas: nextCanvas,
    };
    const manifestPath = join(stageDir, 'project.json');
    await writeFile(manifestPath, `${JSON.stringify(nextManifest, null, 2)}\n`, { flag: 'wx' });
    const loaded = await loadManifest(manifestPath);
    return { manifestPath, manifest: loaded.manifest };
  } catch (error) {
    await rm(stageDir, { recursive: true, force: true });
    throw error;
  }
}

async function prepareItemInput(specRoot, outputRoot, item) {
  const sourceManifestPath = resolve(specRoot, item.manifest);
  const stageDir = join(outputRoot, '.staged', item.itemId);
  await rm(stageDir, { recursive: true, force: true });
  if (item.color) {
    const derived = await derivePoloColorVariant({
      masterManifestPath: sourceManifestPath,
      color: item.color,
      outputDirectory: stageDir,
      canvas: item.canvas,
      copy: item.copy,
    });
    return { manifestPath: derived.manifestPath, manifest: derived.manifest, staged: true };
  }
  if (item.canvas || item.copy) {
    const staged = await stageCanvasOrCopyVariant(sourceManifestPath, stageDir, item.canvas, item.copy);
    return { manifestPath: staged.manifestPath, manifest: staged.manifest, staged: true };
  }
  const { manifest } = await loadManifest(sourceManifestPath);
  return { manifestPath: sourceManifestPath, manifest, staged: false };
}

async function verifyCompletedArtifact(outputRoot, record) {
  const itemDir = join(outputRoot, record.outputPath);
  const built = await readBuiltProject(itemDir);
  if (built.zipSha256 !== record.zipSha256) return false;
  const report = JSON.parse(await readFile(join(itemDir, 'render-report.json'), 'utf8'));
  const mp4Name = built.manifest.template === 'polo' ? 'polo.mp4' : 'scene.mp4';
  const mp4Bytes = await readFile(join(itemDir, mp4Name));
  return report.mp4Sha256 === record.mp4Sha256 && digest(mp4Bytes) === record.mp4Sha256;
}

function enforceBudgetAndApprovals(spec, stateItems) {
  let projectedTotal = 0;
  for (const item of spec.items) {
    const existing = stateItems[item.itemId];
    if (existing?.status === 'completed' || existing?.status === 'deduplicated') {
      projectedTotal += existing.incurredCostUsd ?? 0;
      continue;
    }
    if (item.cost.estimatedUsd > 0 && !spec.budget.paidActionsApproved) {
      throw new Error(`Mục ${item.itemId} có chi phí ước tính ${item.cost.estimatedUsd} USD nhưng chưa duyệt paidActionsApproved.`);
    }
    if (item.cost.external && !spec.budget.externalActionsApproved) {
      throw new Error(`Mục ${item.itemId} yêu cầu gọi dịch vụ bên ngoài nhưng chưa duyệt externalActionsApproved.`);
    }
    projectedTotal += (existing?.incurredCostUsd ?? 0) + item.cost.estimatedUsd;
  }
  if (projectedTotal > spec.budget.maxEstimatedUsd + 1e-9) {
    throw new Error(`Tổng chi phí dự kiến (${projectedTotal} USD) vượt hạn mức maxEstimatedUsd (${spec.budget.maxEstimatedUsd} USD).`);
  }
}

export async function runBatch(specFile, outputDirectory, { retryFailed = false } = {}) {
  const specRoot = dirname(resolve(specFile));
  const rawSpec = JSON.parse(await readFile(specFile, 'utf8'));
  const spec = batchSpecSchema.parse(rawSpec);
  const seenIds = new Set();
  for (const item of spec.items) {
    if (seenIds.has(item.itemId)) throw new Error(`Trùng itemId trong batch: ${item.itemId}`);
    seenIds.add(item.itemId);
  }

  const outputRoot = resolve(outputDirectory);
  const statePath = join(outputRoot, 'batch-state.json');
  const reportPath = join(outputRoot, 'batch-report.json');

  let state;
  if (retryFailed) {
    const existing = JSON.parse(await readFile(statePath, 'utf8'));
    if (existing.batchId !== spec.batchId) {
      throw new Error(`Thư mục ${outputDirectory} thuộc batchId khác (${existing.batchId}).`);
    }
    state = existing;
    state.runCount = (state.runCount ?? 1) + 1;
    state.updatedAt = new Date().toISOString();
  } else {
    await mkdir(dirname(outputRoot), { recursive: true });
    await mkdir(outputRoot);
    await mkdir(join(outputRoot, 'items'));
    const now = new Date().toISOString();
    state = {
      schemaVersion: 1,
      batchId: spec.batchId,
      createdAt: now,
      updatedAt: now,
      runCount: 1,
      budget: spec.budget,
      items: Object.fromEntries(spec.items.map(item => [item.itemId, {
        itemId: item.itemId,
        status: 'pending',
        attempts: 0,
        estimatedCostUsd: item.cost.estimatedUsd,
        incurredCostUsd: 0,
        external: item.cost.external,
        dedupKey: null,
        reusedFromItemId: null,
        outputPath: null,
        zipSha256: null,
        mp4Sha256: null,
        inputSnapshot: null,
        lastError: null,
        errorHistory: [],
      }])),
    };
    await atomicWriteJson(statePath, state);
  }

  enforceBudgetAndApprovals(spec, state.items);

  const completedByDedup = new Map();
  const runSummary = { executed: [], reusedCompleted: [], deduplicated: [], failed: [] };

  for (const item of spec.items) {
    const record = state.items[item.itemId];
    if (!record) throw new Error(`Mục ${item.itemId} không có trong batch-state.json hiện tại.`);

    if (record.status === 'completed') {
      const intact = await verifyCompletedArtifact(outputRoot, record).catch(() => false);
      if (intact && record.dedupKey) {
        completedByDedup.set(record.dedupKey, record);
        runSummary.reusedCompleted.push(item.itemId);
        continue;
      }
      record.status = 'pending';
    }

    if (record.status === 'deduplicated' && record.reusedFromItemId) {
      const owner = state.items[record.reusedFromItemId];
      if (owner?.status === 'completed' && await verifyCompletedArtifact(outputRoot, owner).catch(() => false)) {
        runSummary.deduplicated.push(item.itemId);
        continue;
      }
      record.status = 'pending';
    }

    const itemRelativeOut = `items/${item.itemId}`;
    const itemAbsOut = join(outputRoot, 'items', item.itemId);
    let prepared;
    try {
      prepared = await prepareItemInput(specRoot, outputRoot, item);
      const dedupKey = computeDedupKey(prepared.manifest);
      record.dedupKey = dedupKey;
      record.inputSnapshot = {
        template: prepared.manifest.template,
        canvas: prepared.manifest.canvas,
        scene: prepared.manifest.scene,
        assets: prepared.manifest.assets.map(asset => ({
          role: asset.role,
          assetId: asset.assetId,
          versionId: asset.versionId,
          sha256: asset.sha256,
        })),
      };

      const duplicateOwner = completedByDedup.get(dedupKey);
      if (duplicateOwner) {
        if (prepared.staged) await rm(join(outputRoot, '.staged', item.itemId), { recursive: true, force: true });
        record.status = 'deduplicated';
        record.reusedFromItemId = duplicateOwner.itemId;
        record.outputPath = duplicateOwner.outputPath;
        record.zipSha256 = duplicateOwner.zipSha256;
        record.mp4Sha256 = duplicateOwner.mp4Sha256;
        record.lastError = null;
        state.updatedAt = new Date().toISOString();
        await atomicWriteJson(statePath, state);
        runSummary.deduplicated.push(item.itemId);
        continue;
      }

      record.status = 'running';
      record.attempts += 1;
      state.updatedAt = new Date().toISOString();
      await atomicWriteJson(statePath, state);

      await rm(itemAbsOut, { recursive: true, force: true });
      await buildProject(prepared.manifestPath, itemAbsOut);
      await renderProject(itemAbsOut);
      const renderReport = JSON.parse(await readFile(join(itemAbsOut, 'render-report.json'), 'utf8'));

      record.status = 'completed';
      record.reusedFromItemId = null;
      record.outputPath = itemRelativeOut;
      record.zipSha256 = renderReport.zipSha256;
      record.mp4Sha256 = renderReport.mp4Sha256;
      record.resolutionAudit = renderReport.resolutionAudit ?? null;
      record.incurredCostUsd = +(record.incurredCostUsd + item.cost.estimatedUsd).toFixed(6);
      record.lastError = null;
      completedByDedup.set(dedupKey, record);
      runSummary.executed.push(item.itemId);
    } catch (error) {
      if (record.status !== 'running') record.attempts += 1;
      await rm(itemAbsOut, { recursive: true, force: true });
      const failure = {
        attempt: record.attempts,
        message: error.message,
        recordedAt: new Date().toISOString(),
      };
      record.status = 'failed';
      record.lastError = failure;
      record.errorHistory.push(failure);
      runSummary.failed.push(item.itemId);
    } finally {
      state.updatedAt = new Date().toISOString();
      await atomicWriteJson(statePath, state);
    }
  }

  const allRecords = Object.values(state.items);
  const totals = {
    totalItems: allRecords.length,
    completed: allRecords.filter(item => item.status === 'completed').length,
    deduplicated: allRecords.filter(item => item.status === 'deduplicated').length,
    failed: allRecords.filter(item => item.status === 'failed').length,
    totalAttempts: allRecords.reduce((sum, item) => sum + item.attempts, 0),
    totalIncurredCostUsd: +allRecords.reduce((sum, item) => sum + item.incurredCostUsd, 0).toFixed(6),
    avoidedDuplicateRenders: allRecords.filter(item => item.status === 'deduplicated').length,
  };
  const report = {
    batchId: spec.batchId,
    runCount: state.runCount,
    passed: totals.failed === 0,
    totals,
    lastRun: runSummary,
    items: state.items,
  };
  await atomicWriteJson(reportPath, report);

  if (totals.failed > 0) {
    throw new Error(`Batch ${spec.batchId} có ${totals.failed} mục lỗi (${runSummary.failed.join(', ')}). Chạy lại với --retry-failed sau khi khắc phục.`);
  }
  return report;
}
