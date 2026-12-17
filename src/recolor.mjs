import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { digest, loadManifest } from './manifest.mjs';
import { pinnedPackage, runtimeRequire } from './runtime.mjs';

export const colorPalettes = {
  emerald: {
    label: 'Xanh lục đậm',
    cotton: ['#165a43', '#278767', '#1e6e53', '#104432'],
    collar: ['#4ca888', '#175c45'],
    knit: '#c9f2e3',
    bodyStroke: '#134d39',
    seamStroke: '#c2eedd',
    foldStroke: '#104432',
    neckFill: '#114231',
    placketFill: '#1b664d',
    placketStroke: '#52ad8e',
    collarStroke: '#124835',
    collarStitch: '#beeadd',
  },
  burgundy: {
    label: 'Đỏ rượu vang',
    cotton: ['#6e1d31', '#9c334c', '#82263c', '#521423'],
    collar: ['#bf5870', '#691b2e'],
    knit: '#fad4dc',
    bodyStroke: '#5c1728',
    seamStroke: '#f7cbd5',
    foldStroke: '#521423',
    neckFill: '#4d1321',
    placketFill: '#782136',
    placketStroke: '#bd5a71',
    collarStroke: '#571525',
    collarStitch: '#f5c4cf',
  },
};

function buildGarmentMaskSvg(masterSvg) {
  const bodyMatch = masterSvg.match(/<path id="body" d="([^"]+)"\/>/);
  if (!bodyMatch) throw new Error('Không tìm thấy đường biên thân áo #body trong master SVG.');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">
  <defs>
    <path id="body" d="${bodyMatch[1]}"/>
    <mask id="garment-cutout" maskUnits="userSpaceOnUse" x="0" y="0" width="1080" height="1920">
      <rect width="1080" height="1920" fill="#000"/>
      <use href="#body" fill="#fff" stroke="#fff" stroke-width="8"/>
      <path d="M409 607q45-37 131-35 86-2 131 35l-45 97H454Z" fill="#fff" stroke="#fff" stroke-width="6"/>
      <path d="M414 603q27 47 118 77l-75 82-61-111Zm252 0q-27 47-118 77l75 82 61-111Z" fill="#fff" stroke="#fff" stroke-width="8"/>
      <circle cx="541" cy="743" r="4.5" fill="#000"/>
      <circle cx="541" cy="797" r="4.5" fill="#000"/>
      <circle cx="541" cy="850" r="4.5" fill="#000"/>
      <path d="M654 874L668 859.5L682 874L668 888.5Z" fill="none" stroke="#000" stroke-width="2"/>
      <path d="M735 1455l18-3.6 2.4 13-18 3.6Z" fill="#000"/>
    </mask>
  </defs>
  <rect width="1080" height="1920" fill="#fff" mask="url(#garment-cutout)"/>
</svg>\n`;
}

export function recolorPoloSvg(masterSvg, colorKey) {
  const palette = colorPalettes[colorKey];
  if (!palette) throw new Error(`Bảng màu không hỗ trợ: ${colorKey}. Chọn ${Object.keys(colorPalettes).join(', ')}.`);
  const splitToken = '<g fill="#cbd4ff"';
  const splitIndex = masterSvg.indexOf(splitToken);
  if (splitIndex === -1) throw new Error('Master SVG thiếu nhóm nút, logo và tem bất biến.');
  const fabricPart = masterSvg.slice(0, splitIndex);
  const hardwarePart = masterSvg.slice(splitIndex);

  const recoloredFabric = fabricPart
    .replace('stop-color="#2f45b7"', `stop-color="${palette.cotton[0]}"`)
    .replace('stop-color="#586ce0"', `stop-color="${palette.cotton[1]}"`)
    .replace('stop-color="#4356c4"', `stop-color="${palette.cotton[2]}"`)
    .replace('stop-color="#243590"', `stop-color="${palette.cotton[3]}"`)
    .replace('stop-color="#7c8cea"', `stop-color="${palette.collar[0]}"`)
    .replace('stop-color="#2b3fa2"', `stop-color="${palette.collar[1]}"`)
    .replace('stroke="#dae0ff"', `stroke="${palette.knit}"`)
    .replace('stroke="#28398b"', `stroke="${palette.bodyStroke}"`)
    .replace('stroke="#d0d8ff"', `stroke="${palette.seamStroke}"`)
    .replace('stroke="#243590"', `stroke="${palette.foldStroke}"`)
    .replace('fill="#263584"', `fill="${palette.neckFill}"`)
    .replace('fill="#354ab3" stroke="#788be6"', `fill="${palette.placketFill}" stroke="${palette.placketStroke}"`)
    .replace('stroke="#253681"', `stroke="${palette.collarStroke}"`)
    .replace('stroke="#c5d1ff"', `stroke="${palette.collarStitch}"`);

  if (recoloredFabric === fabricPart) throw new Error('Không áp dụng được bảng màu lên vùng vải master.');
  return `${recoloredFabric}${hardwarePart}`;
}

export async function derivePoloColorVariant({ masterManifestPath, color, outputDirectory, canvas, copy }) {
  const palette = colorPalettes[color];
  if (!palette) throw new Error(`Bảng màu không hợp lệ: ${color}.`);
  const masterRoot = dirname(resolve(masterManifestPath));
  const { manifest: master } = await loadManifest(masterManifestPath, copy);
  if (master.template !== 'polo') throw new Error('Chỉ tạo biến thể màu áo từ manifest mẫu polo.');

  const fgRecord = master.assets.find(item => item.role === 'foreground');
  const bgRecord = master.assets.find(item => item.role === 'background');
  const fontRecord = master.assets.find(item => item.role === 'font');
  if (fgRecord.path.slice(-4).toLowerCase() !== '.svg') {
    throw new Error('Trình đổi màu cục bộ hiện nhận master vector SVG có tách lớp nút/logo/tem.');
  }

  const masterFgBytes = await readFile(join(masterRoot, fgRecord.path));
  const masterSvg = masterFgBytes.toString('utf8');
  const variantSvg = recolorPoloSvg(masterSvg, color);
  const variantBytes = Buffer.from(variantSvg, 'utf8');

  pinnedPackage('sharp');
  const sharp = runtimeRequire('sharp');
  const maskSvg = buildGarmentMaskSvg(masterSvg);
  const maskBytes = await sharp(Buffer.from(maskSvg, 'utf8')).ensureAlpha().png().toBuffer();

  const targetDir = resolve(outputDirectory);
  await mkdir(dirname(targetDir), { recursive: true });
  await mkdir(targetDir);
  try {
    await copyFile(join(masterRoot, bgRecord.path), join(targetDir, bgRecord.path));
    if (bgRecord.provenance.licenseFile) {
      await copyFile(join(masterRoot, bgRecord.provenance.licenseFile.path), join(targetDir, bgRecord.provenance.licenseFile.path));
    }
    await copyFile(join(masterRoot, fontRecord.path), join(targetDir, fontRecord.path));
    await copyFile(join(masterRoot, fontRecord.provenance.licenseFile.path), join(targetDir, fontRecord.provenance.licenseFile.path));

    const variantFgName = `foreground-${color}.svg`;
    const maskName = `garment-mask-${color}.png`;
    await writeFile(join(targetDir, variantFgName), variantBytes, { flag: 'wx' });
    await writeFile(join(targetDir, maskName), maskBytes, { flag: 'wx' });
    if (fgRecord.provenance.licenseFile) {
      await copyFile(join(masterRoot, fgRecord.provenance.licenseFile.path), join(targetDir, fgRecord.provenance.licenseFile.path));
    }

    const nextCanvas = canvas ?? master.canvas;
    const suffix = `${color}-${nextCanvas.width}x${nextCanvas.height}`;
    const derivedManifest = {
      ...master,
      projectId: `${master.projectId}-${suffix}`.slice(0, 64).replace(/-+$/, ''),
      canvas: nextCanvas,
      assets: [
        bgRecord,
        {
          ...fgRecord,
          versionId: `${fgRecord.versionId}-${color}`.slice(0, 64),
          path: variantFgName,
          sha256: digest(variantBytes),
          provenance: {
            ...fgRecord.provenance,
            source: `${fgRecord.provenance.source} Biến thể màu ${palette.label} (${color}) dẫn xuất từ master.`,
            derivedFrom: {
              assetId: fgRecord.assetId,
              versionId: fgRecord.versionId,
              sha256: fgRecord.sha256,
              region: 'garment-fabric',
              mask: { path: maskName, sha256: digest(maskBytes) },
            },
          },
        },
        fontRecord,
      ],
    };
    const manifestPath = join(targetDir, 'project.json');
    await writeFile(manifestPath, `${JSON.stringify(derivedManifest, null, 2)}\n`, { flag: 'wx' });
    await loadManifest(manifestPath);
    return { manifestPath, manifest: derivedManifest, maskPath: join(targetDir, maskName) };
  } catch (error) {
    await rm(targetDir, { recursive: true, force: true });
    throw error;
  }
}
