import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  cancelFlowKitJob,
  checkFlowKitReadiness,
  defaultFlowKitOutputRoot,
  ingestFlowKitJob,
  listFlowKitJobs,
  pollFlowKitJob,
  prepareFlowKitHandoff,
} from '../src/flowkit-adapter.mjs';
import { run, studioRoot } from '../src/runtime.mjs';

const outDir = resolve(process.argv[2] || join(studioRoot, 'outputs/flowkit-live'));
const baseUrl = process.env.FLOWKIT_BASE_URL || 'http://127.0.0.1:8100';
const approvedOutputDir = process.env.FLOWKIT_APPROVED_OUTPUT_DIR
  ? resolve(process.env.FLOWKIT_APPROVED_OUTPUT_DIR)
  : defaultFlowKitOutputRoot;
const containerOutputPrefix = process.env.FLOWKIT_CONTAINER_OUTPUT_PREFIX || '';
const pathMappings = containerOutputPrefix
  ? [{ fromPrefix: containerOutputPrefix, toPrefix: approvedOutputDir }]
  : [];

if (existsSync(outDir)) {
  throw new Error(`Thư mục báo cáo smoke FlowKit đã tồn tại: ${outDir}`);
}
await mkdir(outDir, { recursive: true });

const readiness = await checkFlowKitReadiness({ baseUrl, timeoutMs: 5000 });
const checks = {
  serviceConnection: {
    passed: readiness.reachable,
    baseUrl: readiness.baseUrl,
    version: readiness.version || null,
    extensionConnected: readiness.extensionConnected ?? false,
    flowProjectId: readiness.flowProjectId ?? null,
    error: readiness.error || null,
  },
  debugEndpointsDisabled: {
    passed: false,
    httpStatus: null,
  },
  jobHandoff: {
    passed: false,
    handoffFile: join(outDir, 'handoff.json'),
    candidateFlowRequestsCount: 0,
  },
  providerQueueMechanicsCheck: {
    passed: false,
    note: 'Kiểm tra cơ chế hàng đợi/polling/cancel thực tế trên SQLite của FlowKit (/api/provider-jobs); không dùng làm job Google Flow để nhập MP4.',
  },
  realFlowJobStatusTracking: {
    passed: false,
    status: 'blocked',
    reason: '',
  },
  mp4Ingestion: {
    passed: false,
    status: 'blocked',
    reason: '',
  },
  openMotionPlaybackExport: {
    passed: false,
    status: 'blocked',
    reason: '',
  },
};

if (readiness.reachable) {
  const debugProbe = await fetch(`${readiness.baseUrl}/api/ext/debug-tab`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(3000),
  });
  checks.debugEndpointsDisabled = {
    passed: debugProbe.status === 404 || debugProbe.status === 403,
    httpStatus: debugProbe.status,
  };
  assert.ok(checks.debugEndpointsDisabled.passed, `FLOWKIT_DEBUG_ENDPOINTS không được bật (HTTP ${debugProbe.status}).`);

  const handoff = await prepareFlowKitHandoff({
    baseUrl,
    outputPath: checks.jobHandoff.handoffFile,
    approvedRoots: [approvedOutputDir],
  });
  checks.jobHandoff.passed = true;
  checks.jobHandoff.candidateFlowRequestsCount = handoff.candidateFlowRequests.length;

  // Kiểm tra thực tế cơ chế tạo job -> bounded poll -> cancel trên SQLite của FlowKit
  const createQueueRes = await fetch(`${readiness.baseUrl}/api/provider-jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      provider: 'assistant',
      kind: 'i2v',
      prompt: 'Smoke check bounded polling and producer cancellation only',
    }),
    signal: AbortSignal.timeout(4000),
  });
  assert.equal(createQueueRes.status, 200);
  const createdQueueJob = await createQueueRes.json();
  const shortPoll = await pollFlowKitJob({
    baseUrl,
    jobId: createdQueueJob.id,
    jobKind: 'provider-job',
    pollIntervalMs: 120,
    maxPolls: 2,
    maxWaitMs: 1000,
  });
  assert.equal(shortPoll.status, 'QUEUED');
  assert.equal(shortPoll.timedOut, true);
  const cancelled = await cancelFlowKitJob({
    baseUrl,
    jobId: createdQueueJob.id,
    jobKind: 'provider-job',
  });
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.status, 'CANCELLED');
  const finalPoll = await pollFlowKitJob({
    baseUrl,
    jobId: createdQueueJob.id,
    jobKind: 'provider-job',
    maxPolls: 1,
  });
  assert.equal(finalPoll.terminal, true);
  assert.equal(finalPoll.status, 'CANCELLED');
  checks.providerQueueMechanicsCheck = {
    passed: true,
    testedJobId: createdQueueJob.id,
    observedTransitions: ['QUEUED', 'CANCELLED'],
    note: checks.providerQueueMechanicsCheck.note,
  };

  const liveJobs = await listFlowKitJobs({ baseUrl });
  const completedFlowJob = liveJobs.requests.find(j => j.eligibleForFlowIngest && j.status === 'COMPLETED' && j.outputUrl);
  if (completedFlowJob) {
    const ingestOut = join(outDir, 'ingest');
    const builtOut = join(outDir, 'flowkit-clip');
    const studioOut = join(outDir, 'studio');
    const ingested = await ingestFlowKitJob({
      baseUrl,
      jobId: completedFlowJob.jobId,
      jobKind: 'request',
      outputDir: ingestOut,
      projectId: 'flowkit-live-clip',
      approvedRoots: [approvedOutputDir],
      pathMappings,
      buildOutDir: builtOut,
    });
    checks.realFlowJobStatusTracking = {
      passed: true,
      status: 'passed',
      jobId: ingested.jobId,
      polls: ingested.polls,
    };
    checks.mp4Ingestion = {
      passed: true,
      status: 'passed',
      generator: ingested.generator,
      verifiedMp4Path: ingested.verifiedMp4Path,
      builtZipPath: join(builtOut, 'project.zip'),
    };
    await run(process.execPath, [join(studioRoot, 'tests/clip-studio.mjs'), builtOut, studioOut], {
      env: { ...process.env, STUDIO_LOCAL_ORIGIN: process.env.STUDIO_LOCAL_ORIGIN || 'http://127.0.0.1:45173' },
    });
    checks.openMotionPlaybackExport = {
      passed: true,
      status: 'passed',
      studioReportPath: join(studioOut, 'report.json'),
      studioMp4Path: join(studioOut, 'studio.mp4'),
    };
  } else {
    const blockReason = !readiness.extensionConnected
      ? 'Dịch vụ FlowKit đang chạy thật trên loopback nhưng extension Chrome MV3 chưa kết nối vào tab flow.google.com đã đăng nhập của người dùng (extension_connected=false) và chưa có job provider="flow" hoàn tất trong SQLite. Theo quy tắc bảo mật, không tự động đăng nhập/vượt CAPTCHA và không dùng provider thay thế.'
      : 'Chưa có job video Google Flow (provider="flow") hoàn tất trong FlowKit; chờ người dùng tạo job trên giao diện FlowKit rồi chạy lệnh resume.';
    checks.realFlowJobStatusTracking = { passed: false, status: 'blocked', reason: blockReason };
    checks.mp4Ingestion = { passed: false, status: 'blocked', reason: blockReason };
    checks.openMotionPlaybackExport = { passed: false, status: 'blocked', reason: blockReason };
  }
} else {
  const unreachableReason = `Dịch vụ FlowKit chưa chạy tại ${baseUrl} (${readiness.error}).`;
  checks.realFlowJobStatusTracking = { passed: false, status: 'blocked', reason: unreachableReason };
  checks.mp4Ingestion = { passed: false, status: 'blocked', reason: unreachableReason };
  checks.openMotionPlaybackExport = { passed: false, status: 'blocked', reason: unreachableReason };
}

const fullLiveIntegrationPassed = Boolean(
  checks.serviceConnection.passed &&
  checks.jobHandoff.passed &&
  checks.realFlowJobStatusTracking.passed &&
  checks.mp4Ingestion.passed &&
  checks.openMotionPlaybackExport.passed,
);

const report = {
  testedAt: new Date().toISOString(),
  fullLiveIntegrationPassed,
  checks,
};
await writeFile(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify({ fullLiveIntegrationPassed, reportPath: join(outDir, 'report.json') }, null, 2));
