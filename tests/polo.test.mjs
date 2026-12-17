import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadManifest, projectJsonSchema } from '../src/manifest.mjs';
import { buildProject, readBuiltProject } from '../src/project.mjs';
import { studioRoot } from '../src/runtime.mjs';
import { makeNativeZip } from '../src/zip.mjs';

const fixture = join(studioRoot, 'fixtures/polo');

test('manifest, font tiếng Việt và schema v1 khớp cách CLI nhập', async () => {
  const file = await readFile(join(studioRoot, 'schemas/project-v1.schema.json'), 'utf8');
  assert.deepEqual(JSON.parse(file.replace(/^\uFEFF/, '')), projectJsonSchema());
  const { manifest } = await loadManifest(join(fixture, 'project.json'));
  assert.equal(manifest.scene.cta, 'ĐẶT NGAY');
  assert.equal(manifest.scene.durationFrames, 300);
});

test('từ chối đường dẫn thoát, tệp đã đổi và tài sản chưa duyệt cho bản sản xuất', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-input-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(fixture, root, { recursive: true });
  const file = join(root, 'project.json');
  const original = JSON.parse(await readFile(file, 'utf8'));
  const traversal = structuredClone(original);
  traversal.assets[0].path = '../background.svg';
  await writeFile(file, JSON.stringify(traversal));
  await assert.rejects(loadManifest(file), /Đường dẫn tài sản không hợp lệ/);
  const production = structuredClone(original);
  production.mode = 'production';
  production.approval = production.scene.approval = 'approved';
  await writeFile(file, JSON.stringify(production));
  await assert.rejects(loadManifest(file), /chưa được duyệt/);
  await writeFile(file, JSON.stringify(original));
  await writeFile(join(root, 'background.svg'), 'changed');
  await assert.rejects(loadManifest(file), /SHA-256 sai/);
  assert.throws(() => makeNativeZip(new Map([['compositions\\child.html', Buffer.from('bad')]])), /INVALID_PROJECT_ARCHIVE/);
});

test('hai gói native dùng chung nguồn, giữ nguyên gói đã tạo và phát hiện composition bị sửa', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-build-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const input = join(fixture, 'project.json');
  const first = join(root, 'variant-a');
  const second = join(root, 'variant-b');
  await buildProject(input, first);
  await buildProject(input, second, join(fixture, 'variant-b.json'));
  await assert.rejects(buildProject(input, first), { code: 'EEXIST' });
  const a = await readBuiltProject(first);
  const b = await readBuiltProject(second);
  const backdrop = 'assets/background.svg';
  assert.ok(a.files.get(backdrop).equals(b.files.get(backdrop)));
  assert.deepEqual(a.manifest.assets, b.manifest.assets);
  assert.notEqual(a.zipSha256, b.zipSha256);
  assert.match(a.files.get('index.html').toString(), /ĐẶT NGAY/);
  assert.match(b.files.get('index.html').toString(), /CHỌN MẪU/);
  assert.ok(!a.files.has('manifest.json'));
  await writeFile(join(a.project, 'index.html'), 'changed');
  await assert.rejects(readBuiltProject(first), /Composition khác bản đóng ZIP/);
});
