import assert from 'node:assert/strict';
import { appendFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { loadManifest } from './manifest.mjs';

const SENSITIVE_KEY_RE = /^(api[-_]?key|secret|token|access[-_]?token|refresh[-_]?token|password|passwd|authorization|cookie|private[-_]?key|client[-_]?secret|webhook[-_]?secret)$/i;

export const CHANNEL_PROFILES = {
  'meta-reels': {
    channel: 'meta-reels',
    label: 'Meta Reels (Facebook / Instagram)',
    allowedAspects: ['9:16'],
    minShortEdge: 1080,
    maxSeconds: 90,
  },
  'youtube-shorts': {
    channel: 'youtube-shorts',
    label: 'YouTube Shorts',
    allowedAspects: ['9:16'],
    minShortEdge: 1080,
    maxSeconds: 60,
  },
  'youtube-longform': {
    channel: 'youtube-longform',
    label: 'YouTube Ngang (16:9)',
    allowedAspects: ['16:9'],
    minShortEdge: 720,
    maxSeconds: 7200,
  },
  'tiktok-shop': {
    channel: 'tiktok-shop',
    label: 'TikTok / TikTok Shop',
    allowedAspects: ['9:16', '4:5'],
    minShortEdge: 1080,
    maxSeconds: 60,
  },
};

export function redactString(text) {
  if (typeof text !== 'string') return text;
  return text
    .replace(/(https?:\/\/)([^/\s:@]+:[^/\s@]+)@/gi, '$1[REDACTED]@')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|ya29\.[0-9A-Za-z_-]{16,})\b/g, '[REDACTED_KEY]')
    .replace(/([?&](?:api_key|apikey|token|access_token|secret|password|sig|key)=)([^&\s"']+)/gi, '$1[REDACTED]')
    .replace(/\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|ACCESS_KEY|CLIENT_SECRET))\s*([=:])\s*([^\s"',;]+)/gi, '$1$2[REDACTED]');
}

export function redactSecrets(value) {
  if (typeof value === 'string') return redactString(value);
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
    };
  }
  if (Array.isArray(value)) return value.map(item => redactSecrets(item));
  const clean = {};
  for (const [key, item] of Object.entries(value)) {
    clean[key] = SENSITIVE_KEY_RE.test(key) ? '[REDACTED]' : redactSecrets(item);
  }
  return clean;
}

export async function appendAuditLog(logPath, event, payload = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    event,
    ...redactSecrets(payload),
  };
  await appendFile(logPath, `${JSON.stringify(entry)}\n`, 'utf8');
  return entry;
}

function aspectLabel(width, height) {
  const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(width, height);
  return `${width / d}:${height / d}`;
}

export async function evaluateChannelPublish({ manifestPath, channel, channelApproval = null }) {
  const profile = CHANNEL_PROFILES[channel];
  if (!profile) throw new Error(`Kênh phân phối chưa được định nghĩa: ${channel}`);

  const { manifest } = await loadManifest(manifestPath);
  const { width, height, fps, durationFrames } = manifest.canvas;
  const durationSeconds = Number((durationFrames / fps).toFixed(3));
  const aspect = aspectLabel(width, height);
  const shortEdge = Math.min(width, height);

  const technicalIssues = [];
  if (!profile.allowedAspects.includes(aspect)) {
    technicalIssues.push(`Tỷ lệ khung ${aspect} không thuộc danh sách kênh ${channel} chấp nhận (${profile.allowedAspects.join(', ')}).`);
  }
  if (shortEdge < profile.minShortEdge) {
    technicalIssues.push(`Cạnh ngắn ${shortEdge}px thấp hơn mức tối thiểu ${profile.minShortEdge}px của ${channel}.`);
  }
  if (durationSeconds > profile.maxSeconds) {
    technicalIssues.push(`Thời lượng ${durationSeconds}s vượt trần ${profile.maxSeconds}s của ${channel}.`);
  }
  if (![24, 25, 30, 60].includes(fps)) {
    technicalIssues.push(`FPS ${fps} không nằm trong chuẩn phân phối (24/25/30/60).`);
  }

  const approvalBlocks = [];
  if (manifest.mode !== 'production') {
    approvalBlocks.push(`Dự án đang ở mode="${manifest.mode}" (chỉ mode="production" mới được xét phân phối).`);
  }
  if (manifest.approval !== 'approved') {
    approvalBlocks.push(`Dự án có approval="${manifest.approval}" (chưa phải "approved").`);
  }
  const unapprovedAssets = manifest.assets.filter(item => item.approval !== 'approved').map(item => item.assetId);
  if (unapprovedAssets.length > 0) {
    approvalBlocks.push(`Còn tài sản chưa duyệt thương mại: ${unapprovedAssets.join(', ')}.`);
  }
  if (!channelApproval || channelApproval.approved !== true || channelApproval.channel !== channel ||
      typeof channelApproval.approvedBy !== 'string' || !channelApproval.approvedBy.trim()) {
    approvalBlocks.push(`Thiếu phê duyệt tường minh theo kênh "${channel}" (channelApproval.approved=true & approvedBy).`);
  }

  const technicalCompatible = technicalIssues.length === 0;
  const approvedForChannel = approvalBlocks.length === 0;
  return {
    projectId: manifest.projectId,
    channel,
    channelLabel: profile.label,
    canvas: { width, height, aspect, fps, durationSeconds },
    technicalCompatible,
    technicalIssues,
    approvedForChannel,
    approvalBlocks,
    externalPushExecuted: false,
    decision: technicalCompatible && approvedForChannel ? 'ready-manual-export-only' : 'blocked',
  };
}

export async function collectOperationsMetrics(outputsRoot) {
  const root = resolve(outputsRoot);
  const files = await readdir(root, { recursive: true, withFileTypes: true });

  const storage = {
    mp4Count: 0,
    mp4Bytes: 0,
    zipCount: 0,
    zipBytes: 0,
    pngCount: 0,
    pngBytes: 0,
    wavCount: 0,
    wavBytes: 0,
  };
  const renders = [];
  const batches = [];
  const qcSummary = {
    pixelVariantPass: 0,
    colorMaskPass: 0,
    characterConsistencyPass: 0,
    lipSyncPass: 0,
    narrationPass: 0,
    studioRoundtripPass: 0,
  };

  for (const entry of files) {
    if (!entry.isFile()) continue;
    const fullPath = join(entry.parentPath, entry.name);
    const relPath = relative(root, fullPath).replaceAll('\\', '/');
    const info = await stat(fullPath);
    const ext = extname(entry.name).toLowerCase();

    if (ext === '.mp4') { storage.mp4Count++; storage.mp4Bytes += info.size; }
    else if (ext === '.zip') { storage.zipCount++; storage.zipBytes += info.size; }
    else if (ext === '.png') { storage.pngCount++; storage.pngBytes += info.size; }
    else if (ext === '.wav') { storage.wavCount++; storage.wavBytes += info.size; }

    if (entry.name === 'render-report.json') {
      const data = JSON.parse(await readFile(fullPath, 'utf8'));
      const stream = data.streams?.find(s => s.codec_type === 'video');
      renders.push({
        path: relPath,
        width: stream?.width ?? null,
        height: stream?.height ?? null,
        fps: stream?.r_frame_rate ?? null,
        frames: Number(stream?.nb_read_frames ?? stream?.nb_frames ?? 0),
        hasAudio: Boolean(data.streams?.some(s => s.codec_type === 'audio')),
        mp4Sha256: data.mp4Sha256,
      });
    } else if (entry.name === 'batch-report.json') {
      const data = JSON.parse(await readFile(fullPath, 'utf8'));
      batches.push({
        path: relPath,
        batchId: data.batchId,
        completed: data.totals?.completed ?? 0,
        deduplicated: data.totals?.deduplicated ?? 0,
        failed: data.totals?.failed ?? 0,
        estimatedUsdTotal: data.preflight?.estimatedUsdTotal ?? 0,
      });
    } else if (entry.name === 'qc-report.json') {
      const data = JSON.parse(await readFile(fullPath, 'utf8'));
      if (data.passed === true || (Array.isArray(data.samples) && data.samples.every(f => f.outsideText === 0 && f.outsideBackground === 0))) {
        qcSummary.pixelVariantPass++;
      }
    } else if (entry.name === 'color-qc-report.json') {
      const data = JSON.parse(await readFile(fullPath, 'utf8'));
      if (data.passed === true) qcSummary.colorMaskPass++;
    } else if (entry.name === 'character-qc-report.json') {
      const data = JSON.parse(await readFile(fullPath, 'utf8'));
      if (data.consistent === true) qcSummary.characterConsistencyPass++;
    } else if (entry.name === 'lipsync-qc-report.json') {
      const data = JSON.parse(await readFile(fullPath, 'utf8'));
      if (data.passed === true) qcSummary.lipSyncPass++;
    } else if (entry.name === 'report.json') {
      const data = JSON.parse(await readFile(fullPath, 'utf8'));
      if (data.technicalPass === true && typeof data.integratedLufs === 'number') qcSummary.narrationPass++;
      if (data.projectId || data.results || data.studioMp4Sha256 || data.exportMp4Sha256 || data.renders ||
          data.checks?.openMotionPlaybackExport?.passed === true) {
        qcSummary.studioRoundtripPass++;
      }
    }
  }

  renders.sort((a, b) => a.path.localeCompare(b.path));
  batches.sort((a, b) => a.path.localeCompare(b.path));

  return {
    schemaVersion: 1,
    outputsRoot: root.replaceAll('\\', '/'),
    totals: {
      renderedDeliverables: renders.length,
      batchRuns: batches.length,
      batchItemsCompleted: batches.reduce((acc, b) => acc + b.completed, 0),
      batchItemsDeduplicated: batches.reduce((acc, b) => acc + b.deduplicated, 0),
      batchItemsFailed: batches.reduce((acc, b) => acc + b.failed, 0),
      incurredExternalUsd: batches.reduce((acc, b) => acc + b.estimatedUsdTotal, 0),
    },
    qcSummary,
    storage,
    renders,
    batches,
  };
}

export async function generateOpsReport(outputsRoot, reportDirectory) {
  const root = resolve(outputsRoot);
  const outDir = resolve(reportDirectory);
  await mkdir(dirname(outDir), { recursive: true });
  await mkdir(outDir);

  const auditLogPath = join(outDir, 'ops-audit.log');
  try {
    await writeFile(auditLogPath, '', 'utf8');

  const metrics = await collectOperationsMetrics(root);
  await appendAuditLog(auditLogPath, 'ops.metrics.collected', {
    renderedDeliverables: metrics.totals.renderedDeliverables,
    mp4Bytes: metrics.storage.mp4Bytes,
    incurredExternalUsd: metrics.totals.incurredExternalUsd,
  });

  // Kiểm chứng tự động bộ lọc bí mật trên nhật ký vận hành (dùng chuỗi giả lập, tuyệt đối không lưu khóa thật)
  const redactionSelfTest = await appendAuditLog(auditLogPath, 'ops.redaction.selftest', {
    apiKey: 'sk-synthetic-demo-key-1234567890abcdef',
    authorization: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.synthetic',
    endpoint: 'https://publisher:topsecretpass@api.example.invalid/upload?access_token=tok_demo_987654321',
    note: 'OPENAI_API_KEY=sk-inline-secret-abcdef1234567890 không được phép lộ ra log',
  });
  const rawAudit = await readFile(auditLogPath, 'utf8');
  assert.ok(!rawAudit.includes('sk-synthetic-demo-key'), 'Bộ lọc bí mật thất bại với trường apiKey.');
  assert.ok(!rawAudit.includes('topsecretpass'), 'Bộ lọc bí mật thất bại với URL userinfo.');
  assert.ok(!rawAudit.includes('tok_demo_987654321'), 'Bộ lọc bí mật thất bại với query token.');
  assert.ok(!rawAudit.includes('sk-inline-secret'), 'Bộ lọc bí mật thất bại với biến môi trường inline.');

  const candidateManifests = [
    join(root, 'polo/variant-a/manifest.json'),
    join(root, 'batch/polo-campaign/items/emerald-4x5-hook-b/manifest.json'),
    join(root, 'batch/polo-campaign/items/master-navy-4k/manifest.json'),
    join(root, 'philosophy/three-rhythms/manifest.json'),
    join(root, 'philosophy-piper/three-rhythms-piper/manifest.json'),
    join(root, 'animation-2d/minh-two-scenes/manifest.json'),
    join(root, 'lipsync-2d/minh-dialogue/manifest.json'),
    join(root, 'blender/ceramic-turntable/manifest.json'),
    join(root, 'home-goods/celadon-promo/manifest.json'),
    join(root, 'blender-mcp-live/pipeline/mcp-celadon-promo/manifest.json'),
    join(root, 'shop/polo-9x16-campaign/variants/variant-a/manifest.json'),
  ];

  const preflightChecks = [];
  for (const manifestPath of candidateManifests) {
    try {
      await stat(manifestPath);
    } catch {
      continue;
    }
    for (const channel of Object.keys(CHANNEL_PROFILES)) {
      const check = await evaluateChannelPublish({ manifestPath, channel, channelApproval: null });
      preflightChecks.push(check);
    }
  }

  for (const check of preflightChecks) {
    assert.equal(check.decision, 'blocked', `Dự án chưa duyệt kênh ${check.projectId} -> ${check.channel} phải bị chặn.`);
    assert.equal(check.externalPushExecuted, false);
  }

  await appendAuditLog(auditLogPath, 'ops.publish.preflight_completed', {
    evaluatedPairs: preflightChecks.length,
    blockedPairs: preflightChecks.filter(c => c.decision === 'blocked').length,
    externalPushExecuted: 0,
  });

  const preflightReport = {
    schemaVersion: 1,
    liveConnectorsEnabled: false,
    evaluatedCount: preflightChecks.length,
    blockedCount: preflightChecks.filter(c => c.decision === 'blocked').length,
    externalPushCount: 0,
    redactionSelfTestPassed: Boolean(redactionSelfTest),
    checks: preflightChecks,
  };

    await writeFile(join(outDir, 'metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`);
    await writeFile(join(outDir, 'publish-preflight.json'), `${JSON.stringify(preflightReport, null, 2)}\n`);
    return { metrics, preflightReport };
  } catch (error) {
    const { rm } = await import('node:fs/promises');
    await rm(outDir, { recursive: true, force: true });
    throw error;
  }
}
