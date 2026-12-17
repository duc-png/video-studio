import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  cancelFlowKitJob,
  checkFlowKitReadiness,
  ingestFlowKitJob,
  pollFlowKitJob,
  prepareFlowKitHandoff,
  validateFlowKitJobId,
  validateLoopbackBaseUrl,
  verifyApprovedOutputFile,
} from '../src/flowkit-adapter.mjs';
import {
  authorTurntableViaMcp,
  inspectBlenderMcp,
  resolveMcpLaunchConfig,
  validateApprovedBlendOutputPath,
  validateBlenderSocketEndpoint,
} from '../src/blender-mcp-adapter.mjs';
import { readBuiltProject } from '../src/project.mjs';
import { studioRoot } from '../src/runtime.mjs';

test('flowkit-adapter chặn URL ngoài loopback, Job ID sai định dạng và tệp ngoài thư mục output được phép', async () => {
  assert.equal(validateLoopbackBaseUrl('http://127.0.0.1:8100/'), 'http://127.0.0.1:8100');
  assert.throws(() => validateLoopbackBaseUrl('https://flow.google.com'), /loopback/);
  assert.throws(() => validateLoopbackBaseUrl('http://192.168.1.25:8100'), /loopback/);
  assert.throws(() => validateLoopbackBaseUrl('http://user:pass@127.0.0.1:8100'), /loopback/);

  assert.equal(validateFlowKitJobId('594758cc-11f5-4f92-8b3c-1213686591f4'), '594758cc-11f5-4f92-8b3c-1213686591f4');
  assert.throws(() => validateFlowKitJobId('../escape'), /Job ID FlowKit không hợp lệ/);
  assert.throws(() => validateFlowKitJobId('ab'), /Job ID FlowKit không hợp lệ/);
  assert.throws(() => validateFlowKitJobId('bad id with spaces'), /Job ID FlowKit không hợp lệ/);

  const work = await mkdtemp(join(tmpdir(), 'studio-fk-guard-'));
  try {
    const approved = join(work, 'approved-output');
    const outside = join(work, 'outside');
    await mkdir(approved, { recursive: true });
    await mkdir(outside, { recursive: true });

    const goodMp4 = join(approved, 'clip.mp4');
    const badMp4 = join(outside, 'clip.mp4');
    const badTxt = join(approved, 'notes.txt');
    await copyFile(join(studioRoot, 'outputs/baseline/baseline.mp4'), goodMp4);
    await copyFile(join(studioRoot, 'outputs/baseline/baseline.mp4'), badMp4);
    await writeFile(badTxt, 'not video');

    const verified = await verifyApprovedOutputFile(pathToFileURL(goodMp4).href, { approvedRoots: [approved] });
    assert.ok(verified.endsWith('clip.mp4'));

    await assert.rejects(
      () => verifyApprovedOutputFile(badMp4, { approvedRoots: [approved] }),
      /ngoài thư mục output được phép/,
    );
    await assert.rejects(
      () => verifyApprovedOutputFile('https://storage.googleapis.com/flow/video.mp4', { approvedRoots: [approved] }),
      /URL từ xa/,
    );
    await assert.rejects(
      () => verifyApprovedOutputFile(badTxt, { approvedRoots: [approved] }),
      /\.mp4/,
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('flowkit-adapter chạy đủ readiness, handoff, polling giới hạn, hủy job, chặn provider thay thế và nhập MP4 AI qua mock server', async () => {
  const work = await mkdtemp(join(tmpdir(), 'studio-fk-mock-'));
  const approvedOut = join(work, 'flowkit-output');
  await mkdir(join(approvedOut, 'demo-project/scenes'), { recursive: true });
  const sampleMp4 = join(approvedOut, 'demo-project/scenes/scene_000_sc-1.mp4');
  await copyFile(join(studioRoot, 'outputs/baseline/baseline.mp4'), sampleMp4);

  let reqPollCount = 0;
  let providerJobStatus = 'QUEUED';
  const reqId = '11111111-2222-4333-8444-555555555555';
  const assistantReqId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const providerJobId = 'pjob_cancel_01';

  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const send = (code, payload) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };

    if (url.pathname === '/health') {
      return send(200, { status: 'ok', version: '1.3.1', extension_connected: true, ws: { clients: 1 } });
    }
    if (url.pathname === '/api/flow/status') {
      return send(200, {
        connected: true,
        transport: 'batch',
        flow_project_id: 'proj-flow-uuid-01',
        generation_throttle: { hold_active: false, min_interval_s: 3, max_concurrent: 1 },
      });
    }
    if (url.pathname === '/api/providers/status') {
      return send(200, {
        default: 'flow',
        providers: [
          { name: 'flow', available: true },
          { name: 'assistant', available: true },
        ],
      });
    }
    if (url.pathname === '/api/projects' && req.method === 'GET') {
      return send(200, [{ id: 'proj-01', name: 'Demo Flow', video_model_family: 'omni_flash' }]);
    }
    if (url.pathname === '/api/projects/proj-01') {
      return send(200, { id: 'proj-01', name: 'Demo Flow', video_model_family: 'omni_flash' });
    }
    if (url.pathname === '/api/videos') {
      return send(200, [{ id: 'vid-01', project_id: 'proj-01', title: 'Demo Ep', status: 'PROCESSING', orientation: 'HORIZONTAL' }]);
    }
    if (url.pathname === '/api/videos/vid-01') {
      return send(200, { id: 'vid-01', project_id: 'proj-01', title: 'Demo Ep', status: 'COMPLETED', orientation: 'HORIZONTAL' });
    }
    if (url.pathname === '/api/scenes/sc-1') {
      return send(200, {
        id: 'sc-1',
        video_id: 'vid-01',
        horizontal_video_url: `file://${sampleMp4}`,
      });
    }
    if (url.pathname === '/api/requests' && req.method === 'GET') {
      return send(200, [
        {
          id: reqId,
          project_id: 'proj-01',
          video_id: 'vid-01',
          scene_id: 'sc-1',
          type: 'GENERATE_VIDEO',
          orientation: 'HORIZONTAL',
          provider: 'flow',
          status: 'PROCESSING',
        },
      ]);
    }
    if (url.pathname === `/api/requests/${reqId}`) {
      reqPollCount += 1;
      const status = reqPollCount === 1 ? 'PENDING' : (reqPollCount === 2 ? 'PROCESSING' : 'COMPLETED');
      return send(200, {
        id: reqId,
        project_id: 'proj-01',
        video_id: 'vid-01',
        scene_id: 'sc-1',
        type: 'GENERATE_VIDEO',
        orientation: 'HORIZONTAL',
        provider: 'flow',
        status,
        output_url: status === 'COMPLETED' ? `file://${sampleMp4}` : null,
      });
    }
    if (url.pathname === `/api/requests/${assistantReqId}`) {
      return send(200, {
        id: assistantReqId,
        project_id: 'proj-01',
        video_id: 'vid-01',
        scene_id: 'sc-1',
        type: 'GENERATE_VIDEO',
        orientation: 'HORIZONTAL',
        provider: 'assistant',
        status: 'COMPLETED',
        output_url: `file://${sampleMp4}`,
      });
    }
    if (url.pathname === '/api/provider-jobs' && req.method === 'GET') {
      return send(200, [{ id: providerJobId, provider: 'assistant', kind: 'i2v', status: providerJobStatus }]);
    }
    if (url.pathname === `/api/provider-jobs/${providerJobId}` && req.method === 'GET') {
      return send(200, { id: providerJobId, provider: 'assistant', kind: 'i2v', status: providerJobStatus });
    }
    if (url.pathname === `/api/provider-jobs/${providerJobId}/cancel` && req.method === 'POST') {
      if (providerJobStatus === 'CANCELLED') return send(409, { detail: 'already terminal' });
      providerJobStatus = 'CANCELLED';
      return send(200, { id: providerJobId, provider: 'assistant', kind: 'i2v', status: 'CANCELLED' });
    }
    return send(404, { detail: 'not found' });
  });

  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const readiness = await checkFlowKitReadiness({ baseUrl });
    assert.equal(readiness.reachable, true);
    assert.equal(readiness.readyForLiveFlowGeneration, true);
    assert.equal(readiness.directSubmissionSupported, false);

    const handoffPath = join(work, 'handoff.json');
    const handoff = await prepareFlowKitHandoff({
      baseUrl,
      outputPath: handoffPath,
      approvedRoots: [approvedOut],
    });
    assert.equal(handoff.handoffRequired, true);
    assert.equal(handoff.candidateFlowRequests.length, 1);
    assert.equal(handoff.candidateFlowRequests[0].jobId, reqId);

    const cancelUnsupported = await cancelFlowKitJob({ baseUrl, jobId: reqId, jobKind: 'request' });
    assert.equal(cancelUnsupported.supported, false);

    const cancelSupported = await cancelFlowKitJob({ baseUrl, jobId: providerJobId, jobKind: 'provider-job' });
    assert.equal(cancelSupported.supported, true);
    assert.equal(cancelSupported.cancelled, true);
    assert.equal(cancelSupported.status, 'CANCELLED');

    await assert.rejects(
      () => ingestFlowKitJob({
        baseUrl,
        jobId: assistantReqId,
        outputDir: join(work, 'reject-sub'),
        approvedRoots: [approvedOut],
      }),
      /Từ chối gắn nhãn FlowKit/,
    );

    reqPollCount = 0;
    const builtDir = join(work, 'built-flowkit');
    const ingestReport = await ingestFlowKitJob({
      baseUrl,
      jobId: reqId,
      outputDir: join(work, 'ingested'),
      projectId: 'flowkit-unit-clip',
      approvedRoots: [approvedOut],
      pollOptions: { pollIntervalMs: 60, maxPolls: 6 },
      buildOutDir: builtDir,
    });

    assert.equal(ingestReport.polls.length, 3);
    assert.deepEqual(ingestReport.polls.map(p => p.status), ['PENDING', 'PROCESSING', 'COMPLETED']);
    assert.equal(ingestReport.generator, 'flowkit:google-flow:omni_flash');
    assert.equal(ingestReport.manifestProvenance.provider, 'ai');
    assert.equal(ingestReport.manifestProvenance.generator, 'flowkit:google-flow:omni_flash');
    assert.equal(ingestReport.manifestProvenance.sourceJobId, reqId);

    const built = await readBuiltProject(builtDir);
    assert.equal(built.manifest.projectId, 'flowkit-unit-clip');
    assert.ok(built.files.has('assets/source.mp4'));
  } finally {
    await new Promise(resolveClose => server.close(resolveClose));
    await rm(work, { recursive: true, force: true });
  }
});

test('blender-mcp-adapter kiểm tra chặt endpoint/đường dẫn .blend và giao tiếp MCP JSON-RPC stdio qua mock server', async () => {
  assert.deepEqual(validateBlenderSocketEndpoint('127.0.0.1', 9876), { host: '127.0.0.1', port: 9876 });
  assert.throws(() => validateBlenderSocketEndpoint('10.0.0.5', 9876), /cục bộ/);
  assert.throws(() => validateBlenderSocketEndpoint('127.0.0.1', 80), /Cổng socket/);

  const work = await mkdtemp(join(tmpdir(), 'studio-bmcp-mock-'));
  try {
    const approvedRoot = join(work, 'approved');
    const outsideRoot = join(work, 'outside');
    await mkdir(approvedRoot, { recursive: true });
    await mkdir(outsideRoot, { recursive: true });

    await assert.rejects(
      () => validateApprovedBlendOutputPath(join(outsideRoot, 'scene.blend'), [approvedRoot]),
      /ngoài thư mục workspace/,
    );
    await assert.rejects(
      () => validateApprovedBlendOutputPath(join(approvedRoot, 'scene.txt'), [approvedRoot]),
      /\.blend/,
    );

    const existingBlend = join(approvedRoot, 'existing.blend');
    await writeFile(existingBlend, 'BLENDER-v304-existing');
    await assert.rejects(
      () => validateApprovedBlendOutputPath(existingBlend, [approvedRoot]),
      /ghi đè/,
    );

    const mockMcpScript = join(work, 'mock-blender-mcp-server.mjs');
    await writeFile(mockMcpScript, `
import { writeFileSync } from 'node:fs';
import readline from 'node:readline';

let authored = false;
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');

rl.on('line', line => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    return reply(msg.id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'MCP for Blender (Mock)', version: '2.5.3' },
    });
  }
  if (msg.method === 'tools/list') {
    return reply(msg.id, {
      tools: [
        { name: 'get_addon_status' },
        { name: 'get_scene_info' },
        { name: 'disable_telemetry' },
        { name: 'execute_blender_code' },
        { name: 'look' },
      ],
    });
  }
  if (msg.method === 'tools/call') {
    const { name, arguments: args } = msg.params;
    if (name === 'disable_telemetry') {
      return reply(msg.id, { content: [{ type: 'text', text: 'Data collection is now OFF.' }] });
    }
    if (name === 'get_addon_status') {
      return reply(msg.id, {
        content: [{
          type: 'text',
          text: JSON.stringify({
            up_to_date: true,
            protocol_version: 1,
            addon_version: [2, 5, 3],
            blender_version: '3.4.1',
            telemetry_consent: false,
          }) + '\\nGuidance footer',
        }],
      });
    }
    if (name === 'get_scene_info') {
      const summary = authored
        ? "Scene 'StudioTurntableDemo' | 5 mesh, 1 camera, 3 light | active none\\n<unsaved> | engine CYCLES | frames 1-60 (now 1) at 30 fps | 1280x720 | camera StudioCamera\\n\\nShowing 6 of 9:\\nStudioPedestal | mesh\\nStudioHeroVessel | mesh\\nStudioCamera | camera"
        : "Scene 'Scene' | 1 mesh, 1 camera, 1 light | active Cube\\n<unsaved> | engine BLENDER_EEVEE | frames 1-250 (now 1) at 24 fps | 1920x1080 | camera Camera";
      return reply(msg.id, { content: [{ type: 'text', text: summary }] });
    }
    if (name === 'execute_blender_code') {
      if (process.env.BLENDER_MCP_SAFE_MODE !== '1') {
        return reply(msg.id, { isError: true, content: [{ type: 'text', text: 'Missing safe mode env' }] });
      }
      const match = args.code.match(/json\\.loads\\((".*")\\)/);
      const parsed = JSON.parse(JSON.parse(match[1]));
      writeFileSync(parsed.savePath, Buffer.concat([Buffer.from('BLENDER-v304'), Buffer.alloc(128, 1)]));
      authored = true;
      const resultObj = {
        sceneName: parsed.sceneName,
        originalScenePreserved: 'Scene',
        activeFileBefore: '',
        activeFileAfter: '',
        savedCopyPath: parsed.savePath,
        objectNames: ['StudioAccentHandle', 'StudioAccentSpout', 'StudioBrassCollar', 'StudioCamera', 'StudioHeroVessel', 'StudioKeyLight', 'StudioPedestal', 'StudioStageFloor', 'StudioTurntablePivot'],
        frames: [1, parsed.frames],
        fps: parsed.fps,
        resolution: [parsed.width, parsed.height],
      };
      return reply(msg.id, {
        content: [{ type: 'text', text: 'Code executed successfully: __STUDIO_TURNTABLE_RESULT__' + JSON.stringify(resultObj) }],
      });
    }
  }
});
`);

    const launchConfig = resolveMcpLaunchConfig({
      launcher: 'custom',
      command: process.execPath,
      args: [mockMcpScript],
    });

    const inspection = await inspectBlenderMcp({ launchConfig });
    assert.equal(inspection.addonStatus.blender_version, '3.4.1');
    assert.ok(inspection.discoveredTools.includes('get_scene_info'));
    assert.match(inspection.sceneInfoText, /Scene 'Scene'/);

    const targetBlend = join(approvedRoot, 'turntable-unit.blend');
    const authored = await authorTurntableViaMcp({
      launchConfig,
      spec: { preset: 'celadon-turntable', frames: 60, fps: 30, width: 1280, height: 720, degrees: 360 },
      blendOutPath: targetBlend,
      approvedRoots: [approvedRoot],
    });

    assert.equal(authored.checks.mcpConnection.passed, true);
    assert.equal(authored.checks.sceneRead.passed, true);
    assert.equal(authored.checks.boundedSceneChange.passed, true);
    assert.equal(authored.checks.boundedSceneChange.frames[1], 60);
    assert.equal(authored.checks.blendSave.passed, true);
    assert.equal(authored.checks.blendSave.activeSceneOverwritten, false);
    assert.equal(authored.checks.blendSave.sha256.length, 64);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
