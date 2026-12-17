import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { digest, loadManifest } from '../src/manifest.mjs';
import { studioRoot } from '../src/runtime.mjs';

const { values } = parseArgs({
  options: {
    clip: { type: 'string' },
    out: { type: 'string' },
    id: { type: 'string' },
    hook: { type: 'string' },
    callout: { type: 'string' },
    cta: { type: 'string' },
  },
});

if (!values.clip || !values.out) {
  throw new Error('Dùng --clip CLIP_MANIFEST --out THU_MUC [--id PROJECT_ID] [--hook TEXT] [--callout TEXT] [--cta TEXT].');
}

const { manifest: clipManifest, assets: clipAssets } = await loadManifest(values.clip);
if (clipManifest.template !== 'clip') {
  throw new Error('stage-product-3d yêu cầu đầu vào là manifest template="clip" (ví dụ từ Blender).');
}

const [videoRecord] = clipManifest.assets;
const output = resolve(values.out);
await mkdir(dirname(output), { recursive: true });
await mkdir(output);

try {
  await writeFile(join(output, 'product.mp4'), clipAssets.video.bytes, { flag: 'wx' });
  for (const name of ['polo-bold.ttf', 'font-OFL.txt']) {
    await copyFile(join(studioRoot, 'fixtures/polo', name), join(output, name));
  }
  const hash = async name => digest(await readFile(join(output, name)));
  const projectId = (values.id || 'celadon-teapot-promo').slice(0, 64);

  const manifest = {
    schemaVersion: 1,
    projectId,
    template: 'product-3d',
    mode: 'synthetic',
    approval: 'test-only',
    canvas: clipManifest.canvas,
    audio: 'silent',
    scene: {
      sceneId: `${projectId}-scene`,
      approval: 'test-only',
      video: 'product-3d-video',
      font: 'promo-font',
      startFrame: 0,
      durationFrames: clipManifest.canvas.durationFrames,
      sourceStartFrame: 0,
      hook: values.hook || 'ẤM TRÀ GỐM\nMEN NGỌC',
      callout: values.callout || 'NUNG THỦ CÔNG · GIỮ NHIỆT ẤM SÂU',
      cta: values.cta || 'ĐẶT NGAY',
    },
    assets: [
      {
        assetId: 'product-3d-video',
        versionId: videoRecord.versionId,
        role: 'video',
        path: 'product.mp4',
        sha256: await hash('product.mp4'),
        approval: 'test-only',
        frames: videoRecord.frames,
        provenance: {
          ...videoRecord.provenance,
        },
      },
      {
        assetId: 'promo-font',
        versionId: 'inter-extrabold-v1',
        role: 'font',
        path: 'polo-bold.ttf',
        sha256: await hash('polo-bold.ttf'),
        approval: 'approved',
        provenance: {
          source: 'Inter ExtraBold từ fixture dự án',
          license: 'SIL OFL 1.1',
          licenseFile: { path: 'font-OFL.txt', sha256: await hash('font-OFL.txt') },
        },
      },
    ],
  };

  const manifestPath = join(output, 'manifest.json');
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  await loadManifest(manifestPath);
  console.log(`Đã đóng gói nguồn quảng cáo gia dụng 3D ${projectId} tại ${output}.`);
} catch (error) {
  await rm(output, { recursive: true, force: true });
  throw error;
}
