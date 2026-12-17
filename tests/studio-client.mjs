import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { digest } from '../src/manifest.mjs';
import { inspectVideo } from '../src/video.mjs';
import { renderRuntime } from '../src/runtime.mjs';

const origin = new URL(process.env.STUDIO_LOCAL_ORIGIN || 'http://127.0.0.1:45173').origin;
const runtime = renderRuntime();
const requestId = () => `studio-test-${randomUUID()}`;

function localUrl(path) {
  const url = new URL(path, origin);
  assert.equal(url.protocol, 'http:');
  assert.equal(url.hostname, '127.0.0.1');
  return url;
}

async function http(path, init, status) {
  const url = localUrl(path);
  const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(90_000), ...init });
  if (status !== undefined) assert.equal(response.status, status, `${url.pathname} trả ${response.status}`);
  else if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new Error(`${url.pathname} trả ${response.status} ${failure?.code || ''} ${failure?.message || ''}`);
  }
  return response;
}

async function tool(name, args) {
  const response = await http('/motion-api/phase1/call', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ name, arguments: args }),
  });
  return response.json();
}

async function upload(bytes, name, id, status = 201) {
  const params = new URLSearchParams({ filename: `${name}.zip`, requestId: id });
  const response = await http(`/motion-api/project-archives/import?${params}`, {
    method: 'POST', body: bytes, headers: { 'Content-Type': 'application/zip', Origin: origin },
  }, status);
  return response.json();
}

async function download(path) {
  const redirect = await http(path, {}, 302);
  const response = await http(redirect.headers.get('location'));
  return Buffer.from(await response.arrayBuffer());
}

async function exportVideo(projectId, inventory, directory, manifest) {
  const start = await tool('openmotion_export_request', {
    projectId, expectedRevision: inventory.revision, versionId: inventory.currentVersionId, requestId: requestId(), audio: manifest.audio ?? 'silent',
  });
  const jobId = start.job.id;
  for (let elapsed = 0; elapsed < 600; elapsed += 2) {
    const { job } = await (await http(`/motion-api/exports/${jobId}`)).json();
    if (job.state === 'failed' || job.state === 'cancelled') throw new Error(`Studio export ${job.state}: ${job.errorCode} ${job.errorMessage}`);
    if (job.state === 'completed') {
      assert.equal(job.revision, inventory.revision);
      const bytes = await download(`/motion-api/exports/${jobId}/download`);
      if (job.sha256) assert.equal(digest(bytes), job.sha256);
      const mp4 = join(directory, 'studio.mp4');
      await writeFile(mp4, bytes);
      const { streams, format } = await inspectVideo(runtime, mp4, manifest);
      return { jobId, state: job.state, revision: job.revision, sha256: digest(bytes), streams, format: { ...format, filename: 'studio.mp4' } };
    }
    await setTimeout(2000);
  }
  throw new Error(`Studio export chưa hoàn thành. Job ${jobId}.`);
}

export { download, exportVideo, http, localUrl, requestId, runtime, tool, upload };
