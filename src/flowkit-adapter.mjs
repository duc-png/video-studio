import { mkdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { loadManifest } from './manifest.mjs';
import { buildProject, renderProject } from './project.mjs';
import { run, studioRoot } from './runtime.mjs';

export const defaultFlowKitCheckoutRoot = resolve(studioRoot, '../flowkit/flowkit');
export const defaultFlowKitOutputRoot = join(defaultFlowKitCheckoutRoot, 'output');
export const DEFAULT_FLOWKIT_BASE_URL = 'http://127.0.0.1:8100';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const JOB_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/;

export function validateLoopbackBaseUrl(rawUrl = DEFAULT_FLOWKIT_BASE_URL) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('URL dịch vụ FlowKit không được để trống.');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`URL dịch vụ FlowKit không hợp lệ: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' || !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) ||
    parsed.username || parsed.password || (parsed.pathname !== '/' && parsed.pathname !== '') ||
    parsed.search || parsed.hash) {
    throw new Error(`Adapter FlowKit chỉ cho phép kết nối HTTP loopback cục bộ (127.0.0.1 / localhost / [::1]): ${rawUrl}`);
  }
  return parsed.origin;
}

export function validateFlowKitJobId(jobId) {
  if (typeof jobId !== 'string' || !JOB_ID_PATTERN.test(jobId.trim())) {
    throw new Error(`Job ID FlowKit không hợp lệ (chỉ chấp nhận chữ/số, gạch ngang, gạch dưới, dài 4..64 ký tự): ${String(jobId)}`);
  }
  return jobId.trim();
}

export function parseLocalFileUrlOrPath(rawUrlOrPath, pathMappings = []) {
  if (typeof rawUrlOrPath !== 'string' || !rawUrlOrPath.trim()) {
    throw new Error('Thiếu đường dẫn tệp MP4 đầu ra từ FlowKit.');
  }
  let candidate = rawUrlOrPath.trim();
  if (/^(https?|wss?|s3|gs|ftp):\/\//i.test(candidate)) {
    throw new Error(`Từ chối tải URL từ xa chưa được phép (${candidate}); chỉ nhận tệp MP4 cục bộ trong thư mục output của FlowKit.`);
  }
  if (/^file:\/\//i.test(candidate)) {
    const rest = candidate.slice('file://'.length);
    if (/^[A-Za-z]:[\\/]/.test(rest)) {
      candidate = decodeURIComponent(rest);
    } else {
      try {
        candidate = fileURLToPath(candidate);
      } catch {
        throw new Error(`URL file:// không hợp lệ: ${rawUrlOrPath}`);
      }
    }
  } else if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(candidate) && !/^[A-Za-z]:[\\/]/.test(candidate)) {
    throw new Error(`Lược đồ đường dẫn không được hỗ trợ: ${rawUrlOrPath}`);
  }

  const normalizedPosix = candidate.replaceAll('\\', '/');
  for (const mapping of pathMappings) {
    if (!mapping?.fromPrefix || !mapping?.toPrefix) continue;
    const prefix = mapping.fromPrefix.replaceAll('\\', '/').replace(/\/+$/, '');
    if (normalizedPosix === prefix || normalizedPosix.startsWith(`${prefix}/`)) {
      const suffix = normalizedPosix.slice(prefix.length).replace(/^\/+/, '');
      candidate = join(resolve(mapping.toPrefix), suffix);
      break;
    }
  }
  return resolve(candidate);
}

export async function verifyApprovedOutputFile(rawUrlOrPath, { approvedRoots = [defaultFlowKitOutputRoot], pathMappings = [] } = {}) {
  if (!Array.isArray(approvedRoots) || approvedRoots.length === 0) {
    throw new Error('Cần ít nhất một thư mục output được duyệt cho FlowKit.');
  }
  const candidatePath = parseLocalFileUrlOrPath(rawUrlOrPath, pathMappings);
  if (extname(candidatePath).toLowerCase() !== '.mp4') {
    throw new Error(`Đầu ra FlowKit phải là tệp .mp4 cục bộ: ${candidatePath}`);
  }

  let resolvedFile;
  try {
    resolvedFile = await realpath(candidatePath);
  } catch {
    throw new Error(`Không tìm thấy tệp MP4 đầu ra của FlowKit: ${candidatePath}`);
  }
  const info = await stat(resolvedFile);
  if (!info.isFile() || info.size <= 0) {
    throw new Error(`Đầu ra FlowKit không phải tệp MP4 hợp lệ có dữ liệu: ${resolvedFile}`);
  }

  const resolvedRoots = [];
  for (const root of approvedRoots) {
    try {
      resolvedRoots.push(await realpath(resolve(root)));
    } catch {
      // Thư mục gốc chưa tồn tại trên đĩa thì không thể chứa tệp hợp lệ.
    }
  }
  const insideApproved = resolvedRoots.some(root => {
    const rel = relative(root, resolvedFile);
    return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  });
  if (!insideApproved) {
    throw new Error(`Từ chối tệp MP4 nằm ngoài thư mục output được phép của FlowKit: ${resolvedFile}`);
  }
  return resolvedFile;
}

async function flowkitFetchJson(baseUrl, path, { method = 'GET', body, timeoutMs = 5000 } = {}) {
  const origin = validateLoopbackBaseUrl(baseUrl);
  if (path.startsWith('/api/ext/') || path.startsWith('/api/test-direct')) {
    throw new Error(`Cấm gọi endpoint gỡ lỗi trình duyệt/CAPTCHA của FlowKit: ${path}`);
  }
  const timeout = Math.max(250, Math.min(30000, Number(timeoutMs) || 5000));
  const response = await fetch(`${origin}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Flowkit-Caller': 'video-studio-adapter',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(timeout),
  });
  const text = await response.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
  }
  return { ok: response.ok, status: response.status, data: json };
}

export async function checkFlowKitReadiness({ baseUrl = DEFAULT_FLOWKIT_BASE_URL, timeoutMs = 5000 } = {}) {
  const origin = validateLoopbackBaseUrl(baseUrl);
  try {
    const [healthRes, flowRes, providersRes] = await Promise.all([
      flowkitFetchJson(origin, '/health', { timeoutMs }),
      flowkitFetchJson(origin, '/api/flow/status', { timeoutMs }),
      flowkitFetchJson(origin, '/api/providers/status', { timeoutMs }),
    ]);
    if (!healthRes.ok || healthRes.data?.status !== 'ok') {
      return {
        reachable: false,
        baseUrl: origin,
        error: `Endpoint /health trả mã ${healthRes.status}.`,
      };
    }
    const flowStatus = flowRes.ok ? flowRes.data : null;
    const providersStatus = providersRes.ok ? providersRes.data : null;
    const extensionConnected = Boolean(flowStatus?.connected ?? healthRes.data?.extension_connected);
    const flowProjectId = flowStatus?.flow_project_id || flowStatus?.session_project?.project_id || null;
    const holdActive = Boolean(flowStatus?.generation_throttle?.hold_active);
    return {
      reachable: true,
      baseUrl: origin,
      version: healthRes.data?.version || 'unknown',
      health: healthRes.data,
      flowStatus,
      providersStatus,
      extensionConnected,
      flowProjectId,
      generationHoldActive: holdActive,
      readyForLiveFlowGeneration: Boolean(extensionConnected && flowProjectId && !holdActive),
      directSubmissionSupported: false,
      directSubmissionReason: 'FlowKit v1.3.1 dùng batchexecute + reCAPTCHA trong tab trình duyệt flow.google.com đã đăng nhập; adapter tắt gửi job tự động và chuyển sang bàn giao UI người dùng (handoff).',
    };
  } catch (error) {
    return {
      reachable: false,
      baseUrl: origin,
      error: error.message,
      directSubmissionSupported: false,
    };
  }
}

export async function listFlowKitJobs({ baseUrl = DEFAULT_FLOWKIT_BASE_URL, timeoutMs = 5000 } = {}) {
  const origin = validateLoopbackBaseUrl(baseUrl);
  const [requestsRes, projectsRes, providerJobsRes] = await Promise.all([
    flowkitFetchJson(origin, '/api/requests', { timeoutMs }),
    flowkitFetchJson(origin, '/api/projects', { timeoutMs }),
    flowkitFetchJson(origin, '/api/provider-jobs?limit=50', { timeoutMs }),
  ]);
  if (!requestsRes.ok) {
    throw new Error(`Không đọc được danh sách /api/requests từ FlowKit (HTTP ${requestsRes.status}).`);
  }
  const projects = projectsRes.ok && Array.isArray(projectsRes.data) ? projectsRes.data : [];
  const projectMap = new Map(projects.map(item => [item.id, item]));
  const requests = (Array.isArray(requestsRes.data) ? requestsRes.data : []).map(req => {
    const project = projectMap.get(req.project_id);
    const provider = String(req.provider || 'flow').toLowerCase();
    const modelFamily = project?.video_model_family || 'veo';
    return {
      jobId: req.id,
      jobKind: 'request',
      type: req.type,
      status: req.status,
      provider,
      eligibleForFlowIngest: provider === 'flow' && ['GENERATE_VIDEO', 'REGENERATE_VIDEO', 'GENERATE_VIDEO_REFS', 'UPSCALE_VIDEO'].includes(req.type),
      generator: provider === 'flow' ? `flowkit:google-flow:${modelFamily}` : `non-flow:${provider}`,
      projectId: req.project_id || null,
      videoId: req.video_id || null,
      sceneId: req.scene_id || null,
      outputUrl: req.output_url || null,
      updatedAt: req.updated_at || req.created_at || null,
    };
  });

  const videos = [];
  for (const project of projects) {
    const videoRes = await flowkitFetchJson(origin, `/api/videos?project_id=${encodeURIComponent(project.id)}`, { timeoutMs });
    if (videoRes.ok && Array.isArray(videoRes.data)) {
      for (const vid of videoRes.data) {
        videos.push({
          jobId: vid.id,
          jobKind: 'video',
          title: vid.title,
          status: vid.status,
          projectId: vid.project_id,
          generator: `flowkit:google-flow:${project.video_model_family || 'veo'}`,
          outputUrl: vid.vertical_url || vid.horizontal_url || null,
          updatedAt: vid.updated_at || vid.created_at || null,
        });
      }
    }
  }

  const providerJobs = providerJobsRes.ok && Array.isArray(providerJobsRes.data)
    ? providerJobsRes.data.map(job => ({
      jobId: job.id,
      jobKind: 'provider-job',
      kind: job.kind,
      status: job.status,
      provider: String(job.provider || '').toLowerCase(),
      eligibleForFlowIngest: String(job.provider || '').toLowerCase() === 'flow',
      progress: job.progress ?? null,
      outputUrl: job.result?.output_url || null,
      updatedAt: job.updated_at || job.created_at || null,
    }))
    : [];

  return { requests, videos, providerJobs };
}

export async function prepareFlowKitHandoff({
  baseUrl = DEFAULT_FLOWKIT_BASE_URL,
  outputPath,
  approvedRoots = [defaultFlowKitOutputRoot],
  timeoutMs = 5000,
} = {}) {
  if (!outputPath) throw new Error('Thiếu đường dẫn tệp lưu trạng thái bàn giao (--out).');
  const readiness = await checkFlowKitReadiness({ baseUrl, timeoutMs });
  const jobs = readiness.reachable
    ? await listFlowKitJobs({ baseUrl, timeoutMs })
    : { requests: [], videos: [], providerJobs: [] };
  const eligibleRequests = jobs.requests.filter(item => item.eligibleForFlowIngest);

  const handoff = {
    schemaVersion: 1,
    adapter: 'flowkit-local-runtime',
    createdAt: new Date().toISOString(),
    baseUrl: readiness.baseUrl,
    approvedRoots: approvedRoots.map(root => resolve(root)),
    readiness,
    candidateFlowRequests: eligibleRequests,
    candidateVideos: jobs.videos,
    handoffRequired: true,
    policy: {
      automatedSignIn: false,
      cookieOrCredentialExtraction: false,
      captchaAutomation: false,
      browserDebugEndpoints: false,
      substituteProviderAllowed: false,
    },
    instructionsVi: [
      !readiness.reachable
        ? '1. Khởi động dịch vụ FlowKit cục bộ tại http://127.0.0.1:8100 (FLOWKIT_DEBUG_ENDPOINTS=0).'
        : '1. Dịch vụ FlowKit cục bộ đang phản hồi tại http://127.0.0.1:8100.',
      '2. Nếu cần tạo clip mới trên Google Flow, người dùng tự mở trình duyệt cá nhân đã cài extension FlowKit MV3, tự đăng nhập https://flow.google.com/, ghim FLOW_PROJECT_ID và tạo/ghép video trực tiếp trên giao diện FlowKit.',
      '3. Khi FlowKit đã tạo job thực (request ID trong /api/requests hoặc video ID đã concat/finalize trong /api/videos với tệp MP4 lưu trong thư mục output/), chạy lệnh resume bên dưới để tự động theo dõi trạng thái và nhập vào pipeline AI của video-studio.',
    ],
    resumeCommandExample: `node src/cli.mjs flowkit --action resume --base-url ${readiness.baseUrl} --job-id <REAL_FLOWKIT_JOB_ID> --out outputs/flowkit-live/ingest --id flowkit-clip`,
  };

  const target = resolve(outputPath);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(handoff, null, 2)}\n`, { flag: 'wx' });
  return handoff;
}

async function inspectSingleJob(origin, jobId, requestedKind, timeoutMs) {
  const kinds = requestedKind === 'auto' ? ['request', 'video', 'provider-job'] : [requestedKind];
  for (const kind of kinds) {
    if (kind === 'request') {
      const res = await flowkitFetchJson(origin, `/api/requests/${encodeURIComponent(jobId)}`, { timeoutMs });
      if (res.status === 404 && requestedKind === 'auto') continue;
      if (!res.ok) throw new Error(`Không đọc được request ${jobId} (HTTP ${res.status}).`);
      const req = res.data;
      const provider = String(req.provider || 'flow').toLowerCase();
      const [projectRes, sceneRes, videoRes] = await Promise.all([
        req.project_id ? flowkitFetchJson(origin, `/api/projects/${encodeURIComponent(req.project_id)}`, { timeoutMs }) : Promise.resolve({ ok: false }),
        req.scene_id ? flowkitFetchJson(origin, `/api/scenes/${encodeURIComponent(req.scene_id)}`, { timeoutMs }) : Promise.resolve({ ok: false }),
        req.video_id ? flowkitFetchJson(origin, `/api/videos/${encodeURIComponent(req.video_id)}`, { timeoutMs }) : Promise.resolve({ ok: false }),
      ]);
      const project = projectRes.ok ? projectRes.data : null;
      const scene = sceneRes.ok ? sceneRes.data : null;
      const video = videoRes.ok ? videoRes.data : null;
      const orientPrefix = String(req.orientation || video?.orientation || 'VERTICAL').toUpperCase() === 'HORIZONTAL'
        ? 'horizontal'
        : 'vertical';
      const outputUrl = req.output_url
        || scene?.[`${orientPrefix}_upscale_url`]
        || scene?.[`${orientPrefix}_video_url`]
        || video?.[`${orientPrefix}_url`]
        || null;
      const modelFamily = project?.video_model_family || 'veo';
      const status = String(req.status || 'PENDING').toUpperCase();
      return {
        jobKind: 'request',
        jobId: req.id,
        requestType: req.type,
        status,
        terminal: status === 'COMPLETED' || status === 'FAILED',
        succeeded: status === 'COMPLETED',
        provider,
        generator: provider === 'flow' ? `flowkit:google-flow:${modelFamily}` : `${provider}:non-flow`,
        outputUrl,
        errorMessage: req.error_message || null,
        project,
        scene,
        video,
        rawJob: req,
      };
    }

    if (kind === 'video') {
      const res = await flowkitFetchJson(origin, `/api/videos/${encodeURIComponent(jobId)}`, { timeoutMs });
      if (res.status === 404 && requestedKind === 'auto') continue;
      if (!res.ok) throw new Error(`Không đọc được video ${jobId} (HTTP ${res.status}).`);
      const video = res.data;
      const [projectRes, reqsRes] = await Promise.all([
        video.project_id ? flowkitFetchJson(origin, `/api/projects/${encodeURIComponent(video.project_id)}`, { timeoutMs }) : Promise.resolve({ ok: false }),
        flowkitFetchJson(origin, `/api/requests?video_id=${encodeURIComponent(jobId)}`, { timeoutMs }),
      ]);
      const project = projectRes.ok ? projectRes.data : null;
      const reqs = reqsRes.ok && Array.isArray(reqsRes.data) ? reqsRes.data : [];
      const providers = [...new Set(reqs.map(item => String(item.provider || 'flow').toLowerCase()))];
      const provider = providers.length === 0 ? 'flow' : (providers.every(p => p === 'flow') ? 'flow' : providers.join('+'));
      const modelFamily = project?.video_model_family || 'veo';
      const status = String(video.status || 'DRAFT').toUpperCase();
      const outputUrl = video.vertical_url || video.horizontal_url || null;
      return {
        jobKind: 'video',
        jobId: video.id,
        status,
        terminal: status === 'COMPLETED' || status === 'FAILED',
        succeeded: status === 'COMPLETED',
        provider,
        generator: provider === 'flow' ? `flowkit:google-flow:${modelFamily}` : `${provider}:non-flow`,
        outputUrl,
        errorMessage: null,
        project,
        rawJob: video,
      };
    }

    if (kind === 'provider-job') {
      const res = await flowkitFetchJson(origin, `/api/provider-jobs/${encodeURIComponent(jobId)}`, { timeoutMs });
      if (res.status === 404 && requestedKind === 'auto') continue;
      if (!res.ok) throw new Error(`Không đọc được provider-job ${jobId} (HTTP ${res.status}).`);
      const job = res.data;
      const provider = String(job.provider || '').toLowerCase();
      const status = String(job.status || 'QUEUED').toUpperCase();
      const modelName = job.result?.generator || job.extra?.model || job.kind || 'unknown';
      return {
        jobKind: 'provider-job',
        jobId: job.id,
        status,
        terminal: ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(status),
        succeeded: status === 'SUCCEEDED',
        provider,
        generator: provider === 'flow' ? `flowkit:google-flow:${modelName}` : `${provider}:${modelName}`,
        outputUrl: job.result?.output_url || null,
        errorMessage: job.error_message || null,
        progress: job.progress ?? null,
        rawJob: job,
      };
    }
  }
  throw new Error(`Không tìm thấy job FlowKit với ID: ${jobId}`);
}

export async function pollFlowKitJob({
  baseUrl = DEFAULT_FLOWKIT_BASE_URL,
  jobId,
  jobKind = 'auto',
  pollIntervalMs = 1500,
  maxPolls = 30,
  maxWaitMs = 60000,
  timeoutMs = 5000,
} = {}) {
  const origin = validateLoopbackBaseUrl(baseUrl);
  const validId = validateFlowKitJobId(jobId);
  if (!['auto', 'request', 'video', 'provider-job'].includes(jobKind)) {
    throw new Error(`Loại job FlowKit không hợp lệ: ${jobKind}`);
  }
  const interval = Math.max(50, Math.min(30000, Number(pollIntervalMs) || 1500));
  const limitPolls = Math.max(1, Math.min(120, Number(maxPolls) || 30));
  const limitWait = Math.max(200, Math.min(300000, Number(maxWaitMs) || 60000));
  const startedAt = Date.now();
  const polls = [];
  let resolvedKind = jobKind;
  let lastSnapshot = null;

  for (let attempt = 1; attempt <= limitPolls; attempt++) {
    lastSnapshot = await inspectSingleJob(origin, validId, resolvedKind, timeoutMs);
    resolvedKind = lastSnapshot.jobKind;
    polls.push({
      attempt,
      status: lastSnapshot.status,
      progress: lastSnapshot.progress ?? null,
      observedAt: new Date().toISOString(),
    });
    if (lastSnapshot.terminal) {
      return { ...lastSnapshot, timedOut: false, polls };
    }
    const elapsed = Date.now() - startedAt;
    if (attempt === limitPolls || elapsed >= limitWait) break;
    await delay(Math.min(interval, Math.max(25, limitWait - elapsed)));
  }

  return {
    ...lastSnapshot,
    terminal: false,
    succeeded: false,
    timedOut: true,
    polls,
  };
}

export async function cancelFlowKitJob({
  baseUrl = DEFAULT_FLOWKIT_BASE_URL,
  jobId,
  jobKind = 'auto',
  timeoutMs = 5000,
} = {}) {
  const origin = validateLoopbackBaseUrl(baseUrl);
  const validId = validateFlowKitJobId(jobId);
  const current = await inspectSingleJob(origin, validId, jobKind, timeoutMs);

  if (current.jobKind === 'provider-job') {
    const res = await flowkitFetchJson(origin, `/api/provider-jobs/${encodeURIComponent(validId)}/cancel`, {
      method: 'POST',
      timeoutMs,
    });
    if (res.status === 409) {
      return {
        supported: true,
        cancelled: false,
        jobKind: 'provider-job',
        jobId: validId,
        status: current.status,
        reason: res.data?.detail || 'Job đã ở trạng thái kết thúc hoặc không thể hủy.',
      };
    }
    if (!res.ok) {
      throw new Error(`Hủy provider-job ${validId} thất bại (HTTP ${res.status}).`);
    }
    return {
      supported: true,
      cancelled: res.data?.status === 'CANCELLED',
      jobKind: 'provider-job',
      jobId: validId,
      status: res.data?.status || 'CANCELLED',
      job: res.data,
    };
  }

  return {
    supported: false,
    cancelled: false,
    jobKind: current.jobKind,
    jobId: validId,
    status: current.status,
    reason: `Endpoint /api/${current.jobKind}s của FlowKit v1.3.1 chỉ hỗ trợ các trạng thái ${current.jobKind === 'request' ? 'PENDING/PROCESSING/COMPLETED/FAILED' : 'DRAFT/PROCESSING/COMPLETED/FAILED'} và không có API hủy phía server.`,
  };
}

export async function ingestFlowKitJob({
  baseUrl = DEFAULT_FLOWKIT_BASE_URL,
  jobId,
  jobKind = 'auto',
  outputDir,
  projectId = 'flowkit-ai-clip',
  approvedRoots = [defaultFlowKitOutputRoot],
  pathMappings = [],
  license = 'Đầu ra FlowKit cục bộ do người dùng tạo và xác nhận quyền sử dụng.',
  credit = 'Nhập từ dịch vụ FlowKit cục bộ qua src/flowkit-adapter.mjs',
  pollOptions = {},
  buildOutDir,
  renderBuiltProject = false,
} = {}) {
  if (!outputDir) throw new Error('Thiếu thư mục đích (--out) cho luồng nhập FlowKit.');
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(projectId)) {
    throw new Error(`projectId không hợp lệ: ${projectId}`);
  }

  const readiness = await checkFlowKitReadiness({ baseUrl, timeoutMs: pollOptions.timeoutMs });
  if (!readiness.reachable) {
    throw new Error(`Không kết nối được dịch vụ FlowKit tại ${readiness.baseUrl}: ${readiness.error}`);
  }

  const polled = await pollFlowKitJob({
    baseUrl,
    jobId,
    jobKind,
    ...pollOptions,
  });

  if (polled.timedOut || !polled.terminal) {
    throw new Error(`Theo dõi job FlowKit ${polled.jobId} hết thời gian giới hạn ở trạng thái ${polled.status} sau ${polled.polls.length} lượt hỏi.`);
  }
  if (!polled.succeeded) {
    throw new Error(`Job FlowKit ${polled.jobId} kết thúc không thành công (status=${polled.status}${polled.errorMessage ? `, lỗi: ${polled.errorMessage}` : ''}).`);
  }
  if (polled.provider !== 'flow') {
    throw new Error(`Từ chối gắn nhãn FlowKit cho job thuộc provider="${polled.provider}". Chỉ nhận job Google Flow thực tế (provider="flow").`);
  }
  if (polled.jobKind === 'request' && !['GENERATE_VIDEO', 'REGENERATE_VIDEO', 'GENERATE_VIDEO_REFS', 'UPSCALE_VIDEO'].includes(polled.requestType)) {
    throw new Error(`Request ${polled.jobId} có loại ${polled.requestType}, không phải tác vụ xuất video MP4.`);
  }
  if (!polled.outputUrl) {
    throw new Error(`Job FlowKit ${polled.jobId} đã hoàn tất nhưng chưa có đường dẫn tệp MP4 cục bộ.`);
  }

  const verifiedMp4Path = await verifyApprovedOutputFile(polled.outputUrl, {
    approvedRoots,
    pathMappings,
  });

  const targetRoot = resolve(outputDir);
  const stagedSourceDir = join(targetRoot, 'source');
  await mkdir(dirname(targetRoot), { recursive: true });
  await mkdir(targetRoot);

  try {
    const provenanceSource = `FlowKit ${readiness.version} (${polled.jobKind} ${polled.jobId}${polled.project?.id ? `, project ${polled.project.id}` : ''})`;
    await run(process.execPath, [
      join(studioRoot, 'scripts/stage-clip.mjs'),
      '--input', verifiedMp4Path,
      '--out', stagedSourceDir,
      '--id', projectId,
      '--provider', 'ai',
      '--generator', polled.generator,
      '--source-job-id', polled.jobId,
      '--source', provenanceSource,
      '--license', license,
      '--credit', credit,
    ], { capture: true });

    const manifestPath = join(stagedSourceDir, 'manifest.json');
    const { manifest } = await loadManifest(manifestPath);

    let builtPackageDir = null;
    if (buildOutDir) {
      builtPackageDir = resolve(buildOutDir);
      await buildProject(manifestPath, builtPackageDir);
      if (renderBuiltProject) await renderProject(builtPackageDir);
    }

    const reportPath = join(targetRoot, 'flowkit-ingest-report.json');
    const report = {
      adapter: 'flowkit-local-runtime',
      completedAt: new Date().toISOString(),
      baseUrl: readiness.baseUrl,
      serviceVersion: readiness.version,
      jobId: polled.jobId,
      jobKind: polled.jobKind,
      provider: polled.provider,
      generator: polled.generator,
      polls: polled.polls,
      verifiedMp4Path,
      stagedManifestPath: manifestPath,
      manifestProvenance: manifest.assets[0].provenance,
      builtPackageDir,
    };
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
    return report;
  } catch (error) {
    await rm(targetRoot, { recursive: true, force: true });
    throw error;
  }
}
