import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { unsafePortableSegment } from '../../openmotion/shared/project-name.ts';
import { pinnedPackage, renderRuntime, runtimeRequire } from './runtime.mjs';
import { inspectVideo, probeVideo } from './video.mjs';

pinnedPackage('zod');
const { z } = runtimeRequire('zod');
const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const approval = z.enum(['test-only', 'approved']);
const text = z.string().trim().min(1);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const licenseFile = z.strictObject({ path: text, sha256 });
const derivedFrom = z.strictObject({
  assetId: id,
  versionId: id,
  sha256,
  region: text,
  mask: licenseFile.optional(),
});
const assetFields = {
  assetId: id,
  versionId: id,
  path: text,
  sha256,
  approval,
};
const provenanceFields = {
  source: text,
  license: text,
  licenseFile: licenseFile.optional(),
  derivedFrom: derivedFrom.optional(),
};
const asset = z.strictObject({ ...assetFields, role: z.enum(['background', 'foreground', 'font']), provenance: z.strictObject(provenanceFields) });

const projectFields = {
  schemaVersion: z.literal(1),
  projectId: id,
  mode: z.enum(['synthetic', 'production']),
  approval,
  audio: z.literal('silent'),
};

const poloCanvas = z.union([
  z.strictObject({ width: z.literal(1080), height: z.literal(1920), fps: z.literal(30) }),
  z.strictObject({ width: z.literal(1080), height: z.literal(1350), fps: z.literal(30) }),
  z.strictObject({ width: z.literal(2160), height: z.literal(3840), fps: z.literal(30) }),
]);

const poloSchema = z.strictObject({
  ...projectFields,
  template: z.literal('polo'),
  canvas: poloCanvas,
  scene: z.strictObject({
    sceneId: id,
    startFrame: z.literal(0),
    durationFrames: z.literal(300),
    approval,
    background: id,
    foreground: id,
    font: id,
    hook: text.max(42),
    cta: text.max(22).default('ĐẶT NGAY'),
  }),
  assets: z.array(asset).length(3),
});

const dimension = z.int().min(16).max(4096).multipleOf(2);
const frameCount = z.int().min(1).max(216000);
const frameOffset = z.int().min(0).max(215999);
const videoAsset = z.strictObject({
  ...assetFields, role: z.literal('video'), frames: frameCount,
  provenance: z.strictObject({
    ...provenanceFields,
    provider: z.enum(['local', 'lemo', 'ai', 'blender']),
    generator: text.max(120).optional(),
    sourceJobId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$/).optional(),
    blendSha256: sha256.optional(),
    credit: text.optional(),
    sourceSha256: sha256.optional(),
    normalization: text.optional(),
    frameCountCheck: z.int().min(1).max(216000).optional(),
  }),
});
const clipSchema = z.strictObject({
  ...projectFields,
  template: z.literal('clip'),
  canvas: z.strictObject({ width: dimension, height: dimension, fps: z.int().min(1).max(60), durationFrames: frameCount }),
  scene: z.strictObject({
    sceneId: id,
    approval,
    video: id,
    startFrame: frameOffset,
    durationFrames: frameCount,
    sourceStartFrame: frameOffset,
  }),
  assets: z.array(videoAsset).length(1),
});

const narratedClipSchema = clipSchema.extend({
  template: z.literal('narrated-clip'),
  audio: z.literal('required'),
  narration: z.strictObject({
    voice: id,
    font: id,
    language: z.literal('vi'),
    cues: z.array(z.strictObject({ cueId: id, startFrame: frameOffset, durationFrames: frameCount, text: text.max(96) })).min(1).max(100),
  }),
  assets: z.tuple([
    videoAsset,
    z.strictObject({ ...assetFields, role: z.literal('narration'), provenance: z.strictObject(provenanceFields) }),
    z.strictObject({ ...assetFields, role: z.literal('font'), provenance: z.strictObject(provenanceFields) }),
  ]),
});

const episodeScene = z.strictObject({
  sceneId: id,
  title: text.max(72).optional(),
  approval,
  video: id,
  startFrame: frameOffset,
  durationFrames: frameCount,
  sourceStartFrame: frameOffset,
});

const episodeSchema = z.strictObject({
  ...projectFields,
  template: z.literal('episode'),
  audio: z.enum(['silent', 'required']),
  canvas: z.strictObject({ width: dimension, height: dimension, fps: z.int().min(1).max(60), durationFrames: frameCount }),
  scenes: z.array(episodeScene).min(2).max(12),
  narration: z.strictObject({
    voice: id,
    font: id,
    language: z.literal('vi'),
    cues: z.array(z.strictObject({
      cueId: id,
      sceneId: id.optional(),
      startFrame: frameOffset,
      durationFrames: frameCount,
      text: text.max(96),
    })).min(1).max(100),
  }).optional(),
  assets: z.array(z.union([
    videoAsset,
    z.strictObject({ ...assetFields, role: z.literal('narration'), provenance: z.strictObject(provenanceFields) }),
    z.strictObject({ ...assetFields, role: z.literal('font'), provenance: z.strictObject(provenanceFields) }),
  ])).min(2).max(20),
});

const product3dSchema = z.strictObject({
  ...projectFields,
  template: z.literal('product-3d'),
  canvas: z.strictObject({ width: dimension, height: dimension, fps: z.int().min(24).max(60), durationFrames: frameCount }),
  scene: z.strictObject({
    sceneId: id,
    approval,
    video: id,
    font: id,
    startFrame: z.literal(0),
    durationFrames: frameCount,
    sourceStartFrame: frameOffset,
    hook: text.max(48),
    callout: text.max(64),
    cta: text.max(24).default('ĐẶT NGAY'),
  }),
  assets: z.tuple([
    videoAsset,
    z.strictObject({ ...assetFields, role: z.literal('font'), provenance: z.strictObject(provenanceFields) }),
  ]),
});

const garmentClipCanvas = z.union([
  z.strictObject({ width: z.literal(1080), height: z.literal(1920), fps: z.literal(30), durationFrames: frameCount }),
  z.strictObject({ width: z.literal(1080), height: z.literal(1350), fps: z.literal(30), durationFrames: frameCount }),
  z.strictObject({ width: z.literal(2160), height: z.literal(3840), fps: z.literal(30), durationFrames: frameCount }),
]);

const garmentClipSchema = z.strictObject({
  ...projectFields,
  template: z.literal('garment-clip'),
  canvas: garmentClipCanvas,
  scene: z.strictObject({
    sceneId: id,
    garmentTemplate: z.enum(['polo-vertical-9x16', 'polo-feed-4x5', 'shirt-lookbook-9x16']),
    approval,
    background: id,
    video: id,
    font: id,
    startFrame: z.literal(0),
    durationFrames: frameCount,
    sourceStartFrame: frameOffset,
    framing: z.strictObject({
      left: z.int().min(0).max(4096),
      top: z.int().min(0).max(4096),
      width: dimension,
      height: dimension,
      borderRadius: z.int().min(0).max(240).default(28),
      fit: z.enum(['cover', 'contain']).default('cover'),
    }),
    hook: text.max(48),
    cta: text.max(24).default('ĐẶT NGAY'),
  }),
  assets: z.tuple([
    z.strictObject({ ...assetFields, role: z.literal('background'), provenance: z.strictObject(provenanceFields) }),
    videoAsset,
    z.strictObject({ ...assetFields, role: z.literal('font'), provenance: z.strictObject(provenanceFields) }),
  ]),
});

export const projectSchema = z.discriminatedUnion('template', [poloSchema, clipSchema, narratedClipSchema, episodeSchema, product3dSchema, garmentClipSchema]);

export const projectJsonSchema = () => z.toJSONSchema(projectSchema, { io: 'input' });
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function verifiedFile(root, record) {
  if (/[\\:\x00-\x1f\x7f]/.test(record.path) || record.path.split('/').some(part => !part || part === '.' || part === '..' || unsafePortableSegment(part))) {
    throw new Error(`Đường dẫn tài sản không hợp lệ: ${record.path}`);
  }
  const source = await realpath(resolve(root, record.path));
  const localPath = relative(root, source);
  if (!localPath || localPath === '..' || localPath.startsWith(`..${sep}`) || isAbsolute(localPath)) {
    throw new Error(`Tài sản nằm ngoài thư mục manifest: ${record.path}`);
  }
  const bytes = await readFile(source);
  if (digest(bytes) !== record.sha256) throw new Error(`SHA-256 sai: ${record.path}`);
  return bytes;
}

function verifyFont(bytes, extension, license, content) {
  if (extension !== 'ttf' || !license) throw new Error('Font phải là TTF kèm tệp giấy phép.');
  pinnedPackage('fontkit');
  const face = runtimeRequire('fontkit').create(bytes);
  const characters = [...new Set(content.normalize('NFC'))];
  const missing = characters.filter(char => !/\s/u.test(char) && !face.hasGlyphForCodePoint(char.codePointAt(0)));
  if (missing.length) throw new Error(`Font thiếu ký tự: ${missing.join(' ')}`);
}

async function loadNarration(root, manifest, requiredApproval) {
  const voice = manifest.assets.find(item => item.role === 'narration');
  const font = manifest.assets.find(item => item.role === 'font');
  const { cues } = manifest.narration;
  if (!voice || !font || voice.assetId !== manifest.narration.voice || voice.approval !== requiredApproval ||
    font.assetId !== manifest.narration.font || font.approval !== 'approved' || extname(voice.path).toLowerCase() !== '.wav') {
    throw new Error('Tài sản lời đọc hoặc font thiếu, sai loại hoặc chưa được duyệt.');
  }
  let previousEnd = 0;
  const ids = new Set();
  for (const cue of cues) {
    const end = cue.startFrame + cue.durationFrames;
    if (ids.has(cue.cueId) || cue.startFrame < previousEnd || end > manifest.canvas.durationFrames || /[\r\n]/.test(cue.text)) {
      throw new Error('Cue trùng ID, chồng thời gian, có xuống dòng hoặc vượt thời lượng.');
    }
    ids.add(cue.cueId);
    previousEnd = end;
  }
  const bytes = await verifiedFile(root, voice);
  const voiceLicense = voice.provenance.licenseFile && await verifiedFile(root, voice.provenance.licenseFile);
  const fontBytes = await verifiedFile(root, font);
  const fontLicense = font.provenance.licenseFile && await verifiedFile(root, font.provenance.licenseFile);
  verifyFont(fontBytes, extname(font.path).slice(1).toLowerCase(), fontLicense, cues.map(cue => cue.text).join(' '));
  return { narration: { bytes, extension: 'wav', license: voiceLicense }, font: { bytes: fontBytes, extension: 'ttf', license: fontLicense } };
}

export async function loadManifest(filename, copy) {
  const root = await realpath(dirname(resolve(filename)));
  const manifest = projectSchema.parse(JSON.parse(await readFile(filename, 'utf8')));
  if (copy) {
    const copySchemas = {
      polo: poloSchema,
      'product-3d': product3dSchema,
      'garment-clip': garmentClipSchema,
    };
    const copyTarget = copySchemas[manifest.template];
    if (!copyTarget) throw new Error('--copy chỉ dùng cho mẫu polo, product-3d hoặc garment-clip.');
    manifest.scene = copyTarget.shape.scene.parse({ ...manifest.scene, ...copy });
  }
  const { mode, scene } = manifest;
  const requiredApproval = mode === 'synthetic' ? 'test-only' : 'approved';
  const allScenesApproved = manifest.template === 'episode'
    ? manifest.scenes.every(entry => entry.approval === requiredApproval)
    : scene.approval === requiredApproval;
  if (manifest.approval !== requiredApproval || !allScenesApproved) {
    throw new Error(`Dự án và cảnh cần trạng thái ${requiredApproval}.`);
  }
  if (new Set(manifest.assets.map(item => item.assetId)).size !== manifest.assets.length) {
    throw new Error('ID tài sản bị trùng.');
  }

  if (manifest.template === 'episode') {
    if ((manifest.audio === 'required') !== Boolean(manifest.narration)) {
      throw new Error('Dự án episode có audio="required" phải khai báo narration và ngược lại.');
    }
    const sceneIds = new Set();
    const sceneMap = new Map();
    let cursor = 0;
    for (const entry of manifest.scenes) {
      if (sceneIds.has(entry.sceneId) || entry.startFrame < cursor || entry.startFrame + entry.durationFrames > manifest.canvas.durationFrames) {
        throw new Error('Cảnh trong episode bị trùng ID, chồng lấn timeline hoặc vượt thời lượng.');
      }
      sceneIds.add(entry.sceneId);
      sceneMap.set(entry.sceneId, entry);
      cursor = entry.startFrame + entry.durationFrames;
    }
    const videoRecords = manifest.assets.filter(item => item.role === 'video');
    const audio = manifest.narration ? await loadNarration(root, manifest, requiredApproval) : {};
    if (manifest.narration) {
      for (const cue of manifest.narration.cues) {
        if (cue.sceneId) {
          const targetScene = sceneMap.get(cue.sceneId);
          if (!targetScene || cue.startFrame < targetScene.startFrame ||
            cue.startFrame + cue.durationFrames > targetScene.startFrame + targetScene.durationFrames) {
            throw new Error(`Cue ${cue.cueId} nằm ngoài phạm vi thời gian của cảnh ${cue.sceneId}.`);
          }
        }
      }
    }
    const videos = new Map();
    const scratch = await mkdtemp(join(tmpdir(), 'studio-episode-'));
    try {
      const runtime = renderRuntime();
      for (const record of videoRecords) {
        if (record.approval !== requiredApproval) throw new Error(`Clip nguồn ${record.assetId} chưa đạt trạng thái duyệt.`);
        if (record.provenance.provider === 'ai' && mode === 'production' && !record.provenance.generator) {
          throw new Error(`Tài sản AI ${record.assetId} ở chế độ production bắt buộc khai báo provenance.generator.`);
        }
        if (extname(record.path).toLowerCase() !== '.mp4') throw new Error('Nguồn cảnh trong episode phải là tệp MP4 cục bộ.');
        const bytes = await verifiedFile(root, record);
        const license = record.provenance.licenseFile && await verifiedFile(root, record.provenance.licenseFile);
        const input = join(scratch, `${record.assetId}.mp4`);
        await writeFile(input, bytes);
        await inspectVideo(runtime, input, { canvas: manifest.canvas, scene: { durationFrames: record.frames } }, { decode: false, source: true });
        videos.set(record.assetId, { bytes, extension: 'mp4', license, record });
      }
      for (const entry of manifest.scenes) {
        const video = videos.get(entry.video);
        if (!video) throw new Error(`Cảnh ${entry.sceneId} tham chiếu video không tồn tại: ${entry.video}`);
        if (entry.sourceStartFrame + entry.durationFrames > video.record.frames) {
          throw new Error(`Điểm cắt của cảnh ${entry.sceneId} vượt số khung nguồn.`);
        }
      }
      if (audio.narration) {
        const wave = join(scratch, 'voice.wav');
        await writeFile(wave, audio.narration.bytes);
        const { streams: [stream], streams } = await probeVideo(runtime, wave);
        const expectedSamples = Math.round(manifest.canvas.durationFrames * 48000 / manifest.canvas.fps);
        if (streams.length !== 1 || stream?.codec_name !== 'pcm_s16le' || stream.sample_rate !== '48000' ||
          stream.channels !== 1 || stream.time_base !== '1/48000' || Number(stream.duration_ts) !== expectedSamples) {
          throw new Error('WAV lời đọc phải là PCM 16-bit mono 48 kHz và khớp thời lượng dự án.');
        }
      }
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
    return { manifest, assets: { videos, ...audio } };
  }

  if (manifest.template === 'product-3d') {
    const [videoItem, fontItem] = manifest.assets;
    if (videoItem.assetId !== scene.video || videoItem.approval !== requiredApproval ||
      fontItem.assetId !== scene.font || fontItem.approval !== 'approved') {
      throw new Error('Tài sản video 3D hoặc font thiếu, sai ID hoặc chưa được duyệt.');
    }
    if (videoItem.provenance.provider === 'ai' && mode === 'production' && !videoItem.provenance.generator) {
      throw new Error('Tài sản AI ở chế độ production bắt buộc khai báo provenance.generator.');
    }
    if (scene.durationFrames !== manifest.canvas.durationFrames || scene.sourceStartFrame + scene.durationFrames > videoItem.frames) {
      throw new Error('Thời lượng hoặc điểm cắt video 3D vượt số khung nguồn.');
    }
    if (extname(videoItem.path).toLowerCase() !== '.mp4') throw new Error('Nguồn video 3D phải là tệp MP4 cục bộ.');
    const videoBytes = await verifiedFile(root, videoItem);
    const videoLicense = videoItem.provenance.licenseFile && await verifiedFile(root, videoItem.provenance.licenseFile);
    const fontBytes = await verifiedFile(root, fontItem);
    const fontLicense = fontItem.provenance.licenseFile && await verifiedFile(root, fontItem.provenance.licenseFile);
    verifyFont(fontBytes, extname(fontItem.path).slice(1).toLowerCase(), fontLicense, `${scene.hook}\n${scene.callout}\n${scene.cta}\nMẪU MINH HỌA`);
    const scratch = await mkdtemp(join(tmpdir(), 'studio-p3d-'));
    try {
      const runtime = renderRuntime();
      const input = join(scratch, 'product.mp4');
      await writeFile(input, videoBytes);
      await inspectVideo(runtime, input, { canvas: manifest.canvas, scene: { durationFrames: videoItem.frames } }, { decode: false, source: true });
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
    return {
      manifest,
      assets: {
        video: { bytes: videoBytes, extension: 'mp4', license: videoLicense },
        font: { bytes: fontBytes, extension: 'ttf', license: fontLicense },
      },
    };
  }

  if (manifest.template === 'garment-clip') {
    const [bgItem, videoItem, fontItem] = manifest.assets;
    if (bgItem.assetId !== scene.background || bgItem.approval !== requiredApproval ||
      videoItem.assetId !== scene.video || videoItem.approval !== requiredApproval ||
      fontItem.assetId !== scene.font || fontItem.approval !== 'approved') {
      throw new Error('Tài sản nền, clip may mặc hoặc font thiếu, sai ID hoặc chưa được duyệt.');
    }
    if (videoItem.provenance.provider === 'ai' && mode === 'production' && !videoItem.provenance.generator) {
      throw new Error('Tài sản AI ở chế độ production bắt buộc khai báo provenance.generator.');
    }
    if (scene.durationFrames !== manifest.canvas.durationFrames || scene.sourceStartFrame + scene.durationFrames > videoItem.frames) {
      throw new Error('Thời lượng hoặc điểm cắt clip may mặc vượt số khung nguồn.');
    }
    const { framing } = scene;
    if (framing.left + framing.width > manifest.canvas.width || framing.top + framing.height > manifest.canvas.height) {
      throw new Error('Khung đặt clip may mặc (scene.framing) vượt ra ngoài canvas.');
    }
    if (extname(videoItem.path).toLowerCase() !== '.mp4') {
      throw new Error('Nguồn clip may mặc phải là tệp MP4 cục bộ.');
    }
    const bgBytes = await verifiedFile(root, bgItem);
    const bgExtension = extname(bgItem.path).slice(1).toLowerCase();
    const bgLicense = bgItem.provenance.licenseFile && await verifiedFile(root, bgItem.provenance.licenseFile);
    const videoBytes = await verifiedFile(root, videoItem);
    const videoLicense = videoItem.provenance.licenseFile && await verifiedFile(root, videoItem.provenance.licenseFile);
    const fontBytes = await verifiedFile(root, fontItem);
    const fontLicense = fontItem.provenance.licenseFile && await verifiedFile(root, fontItem.provenance.licenseFile);
    verifyFont(fontBytes, extname(fontItem.path).slice(1).toLowerCase(), fontLicense, `${scene.hook}\n${scene.cta}\nMẪU MINH HỌA`);

    pinnedPackage('sharp');
    const sharp = runtimeRequire('sharp');
    const bgMeta = await sharp(bgBytes).metadata();
    const bgAllowed = bgMeta.format === 'png' || (bgMeta.format === 'svg' && mode === 'synthetic');
    const bgValidSize = (bgMeta.width === 1080 && bgMeta.height === 1920) ||
      (bgMeta.width === manifest.canvas.width && bgMeta.height === manifest.canvas.height);
    if (!bgAllowed || bgMeta.format !== bgExtension || !bgValidSize) {
      throw new Error('Tài sản nền garment-clip phải đúng kích thước 1080×1920 hoặc khung đích; SVG chỉ dùng với mẫu thử.');
    }

    const scratch = await mkdtemp(join(tmpdir(), 'studio-garment-clip-'));
    try {
      const runtime = renderRuntime();
      const input = join(scratch, 'garment.mp4');
      await writeFile(input, videoBytes);
      const sourceProbe = await probeVideo(runtime, input);
      const sourceVideo = sourceProbe.streams.find(item => item.codec_type === 'video');
      if (!sourceVideo || sourceVideo.width < 16 || sourceVideo.height < 16 ||
        sourceVideo.width > 4096 || sourceVideo.height > 4096 ||
        sourceVideo.width % 2 !== 0 || sourceVideo.height % 2 !== 0) {
        throw new Error('Kích thước clip may mặc nguồn không hợp lệ (cần chẵn 16..4096).');
      }
      await inspectVideo(
        runtime,
        input,
        { canvas: { width: sourceVideo.width, height: sourceVideo.height, fps: manifest.canvas.fps }, scene: { durationFrames: videoItem.frames } },
        { decode: false, source: true },
      );
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
    return {
      manifest,
      assets: {
        background: {
          bytes: bgBytes,
          extension: bgExtension,
          license: bgLicense,
          sourceMetadata: { format: bgMeta.format, width: bgMeta.width, height: bgMeta.height, vectorScalable: bgMeta.format === 'svg' },
        },
        video: { bytes: videoBytes, extension: 'mp4', license: videoLicense },
        font: { bytes: fontBytes, extension: 'ttf', license: fontLicense },
      },
    };
  }

  if (manifest.template !== 'polo') {
    const [item] = manifest.assets;
    if (item.assetId !== scene.video || item.approval !== requiredApproval) throw new Error('Clip nguồn thiếu hoặc chưa được duyệt.');
    if (item.provenance.provider === 'ai' && mode === 'production' && !item.provenance.generator) {
      throw new Error('Tài sản AI ở chế độ production bắt buộc khai báo provenance.generator.');
    }
    if (scene.startFrame + scene.durationFrames > manifest.canvas.durationFrames || scene.sourceStartFrame + scene.durationFrames > item.frames) {
      throw new Error('Điểm cắt hoặc vị trí clip vượt thời lượng.');
    }
    if (extname(item.path).toLowerCase() !== '.mp4') throw new Error('Nguồn phải là tệp MP4 cục bộ.');
    const bytes = await verifiedFile(root, item);
    const license = item.provenance.licenseFile && await verifiedFile(root, item.provenance.licenseFile);
    const audio = manifest.template === 'narrated-clip' ? await loadNarration(root, manifest, requiredApproval) : {};
    const scratch = await mkdtemp(join(tmpdir(), 'studio-clip-'));
    try {
      const runtime = renderRuntime();
      const input = join(scratch, 'source.mp4');
      await writeFile(input, bytes);
      await inspectVideo(runtime, input, { canvas: manifest.canvas, scene: { durationFrames: item.frames } }, { decode: false, source: true });
      if (audio.narration) {
        const wave = join(scratch, 'voice.wav');
        await writeFile(wave, audio.narration.bytes);
        const { streams: [stream], streams } = await probeVideo(runtime, wave);
        const expectedSamples = Math.round(manifest.canvas.durationFrames * 48000 / manifest.canvas.fps);
        if (streams.length !== 1 || stream?.codec_name !== 'pcm_s16le' || stream.sample_rate !== '48000' ||
          stream.channels !== 1 || stream.time_base !== '1/48000' || Number(stream.duration_ts) !== expectedSamples) {
          throw new Error('WAV lời đọc phải là PCM 16-bit mono 48 kHz và khớp thời lượng dự án.');
        }
      }
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
    return { manifest, assets: { video: { bytes, extension: 'mp4', license }, ...audio } };
  }

  pinnedPackage('sharp');
  const sharp = runtimeRequire('sharp');
  const assets = {};
  for (const role of ['background', 'foreground', 'font']) {
    const item = manifest.assets.find(asset => asset.assetId === scene[role] && asset.role === role);
    if (!item || item.approval !== (role === 'font' ? 'approved' : requiredApproval)) {
      throw new Error(`Tài sản ${role} thiếu, sai loại hoặc chưa được duyệt.`);
    }
    const bytes = await verifiedFile(root, item);
    const extension = extname(item.path).slice(1).toLowerCase();
    const license = item.provenance.licenseFile && await verifiedFile(root, item.provenance.licenseFile);
    const derivation = item.provenance.derivedFrom;
    let mask;
    let sourceMetadata;
    if (derivation) {
      if (derivation.versionId === item.versionId || derivation.sha256 === item.sha256) {
        throw new Error(`Biến thể dẫn xuất ${item.assetId} phải có versionId và SHA-256 khác bản master.`);
      }
      if (derivation.mask) mask = await verifiedFile(root, derivation.mask);
    }
    if (role === 'font') {
      verifyFont(bytes, extension, license, `${scene.hook}\n${scene.cta}\nMẪU MINH HỌA`);
    } else {
      const { format, width, height, hasAlpha } = await sharp(bytes).metadata();
      const allowed = format === 'png' || (format === 'svg' && mode === 'synthetic');
      const validSize = (width === 1080 && height === 1920) || (width === manifest.canvas.width && height === manifest.canvas.height);
      if (!allowed || format !== extension || !validSize || (role === 'foreground' && !hasAlpha)) {
        throw new Error(`Tài sản ${role} phải đúng kích thước khung chuẩn 1080×1920 hoặc khung đích. Tiền cảnh cần có kênh alpha. SVG chỉ dùng với mẫu thử.`);
      }
      if (mask) {
        const maskMeta = await sharp(mask).metadata();
        if (maskMeta.format !== 'png' || maskMeta.width !== width || maskMeta.height !== height || !maskMeta.hasAlpha) {
          throw new Error(`Mặt nạ vùng đổi màu của ${item.assetId} phải là PNG có kênh alpha cùng kích thước với tài sản.`);
        }
      }
      sourceMetadata = { format, width, height, vectorScalable: format === 'svg' };
    }
    assets[role] = { bytes, extension, license, mask, sourceMetadata };
  }
  return { manifest, assets };
}
