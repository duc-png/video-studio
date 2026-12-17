import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { digest } from './manifest.mjs';
import { readBuiltProject } from './project.mjs';
import { pinnedPackage, renderRuntime, run, runtimeRequire } from './runtime.mjs';

const sampleFrames = [0, 4, 30, 150, 173, 174, 188, 240, 299];
const textLayers = ['hook-copy', 'cta-copy'];
const layers = ['background', 'foreground', ...textLayers];
const mediaTypes = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'application/javascript'],
  ['.svg', 'image/svg+xml'], ['.png', 'image/png'], ['.ttf', 'font/ttf'],
]);

async function readVariant(path) {
  const variant = await readBuiltProject(path);
  const report = JSON.parse(await readFile(join(variant.directory, 'render-report.json'), 'utf8'));
  variant.mp4 = join(variant.directory, 'polo.mp4');
  assert.equal(report.zipSha256, variant.zipSha256, 'MP4 dùng ZIP khác.');
  assert.equal(report.mp4Sha256, digest(await readFile(variant.mp4)), 'Hash MP4 khác báo cáo render.');
  return variant;
}

function compareInputs(first, second) {
  const removeCopy = ({ scene: { hook, cta, ...scene }, ...rest }) => ({ ...rest, scene });
  assert.deepEqual(removeCopy(first.manifest), removeCopy(second.manifest), 'Hai manifest khác nhau ở dữ liệu ngoài hook và CTA.');
  const { hook, cta } = first.manifest.scene;
  assert.ok(hook !== second.manifest.scene.hook && cta !== second.manifest.scene.cta, 'Cần hai nội dung hook và CTA khác nhau.');
  const stripCopy = bytes => bytes.toString().replace(/(<h1 id="hook-copy"[^>]*>)[\s\S]*?(<\/h1>)/, '$1$2')
    .replace(/(<p id="cta-copy"[^>]*>)[\s\S]*?(<\/p>)/, '$1$2');
  assert.equal(stripCopy(first.files.get('index.html')), stripCopy(second.files.get('index.html')), 'HTML khác ở vùng ngoài nội dung hook và CTA.');
  assert.equal(first.files.size, second.files.size);
  for (const [name, bytes] of first.files) {
    if (name !== 'index.html') assert.ok(second.files.get(name)?.equals(bytes), `Nguồn chung đã đổi: ${name}`);
  }
}

async function createPage(browser, url, manifest) {
  const { width, height } = manifest.canvas;
  const scale = width / 1080;
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: 'load' });
  const loaded = await page.evaluate(async ({ copy, scale }) => {
    const font = await document.fonts.load(`700 ${Math.round(40 * scale)}px Polo`, copy);
    await Promise.all([...document.images].map(image => image.decode()));
    const text = document.querySelector('#hook-copy');
    const button = document.querySelector('#cta-copy');
    return font.length === 1 && font[0].status === 'loaded' && !!window.__timelines?.polo &&
      text.offsetHeight <= Math.ceil(335 * scale) && button.offsetHeight <= Math.ceil(149 * scale) && button.scrollWidth <= Math.ceil(874 * scale);
  }, { copy: `${manifest.scene.hook} ${manifest.scene.cta}`, scale });
  assert.ok(loaded, 'Font, timeline hoặc bố cục chữ chưa sẵn sàng.');
  return page;
}

async function capture(page, time, visible, file) {
  await page.evaluate(({ time, visible, layers }) => {
    window.__timelines.polo.seek(time, false);
    for (const id of layers) {
      document.getElementById(id).style.visibility = visible.includes(id) ? 'visible' : 'hidden';
    }
  }, { time, visible, layers });
  return Buffer.from(await page.screenshot({ type: 'png', omitBackground: true, path: file }));
}

function comparePixels(background, a, b, foregroundMask, textA, textB, encodedA, encodedB) {
  let outsideBackground = 0;
  let outsideText = 0;
  let encodedDiffA = 0;
  let encodedDiffB = 0;
  let textEncodedDiffA = 0;
  let textEncodedDiffB = 0;
  let textPixelsA = 0;
  let textPixelsB = 0;
  for (let i = 0; i < background.length; i += 4) {
    const inTextA = textA[i + 3] !== 0;
    const inTextB = textB[i + 3] !== 0;
    const anyText = inTextA || inTextB;
    const pixelA = a.readUInt32LE(i);
    const pixelB = b.readUInt32LE(i);
    const plate = background.readUInt32LE(i);
    const backgroundsDiffer = pixelA !== plate || pixelB !== plate;
    if (!anyText && foregroundMask[i + 3] === 0 && backgroundsDiffer) outsideBackground++;
    if (!anyText && pixelA !== pixelB) outsideText++;
    const diffA = Math.abs(a[i] - encodedA[i]) + Math.abs(a[i + 1] - encodedA[i + 1]) + Math.abs(a[i + 2] - encodedA[i + 2]);
    const diffB = Math.abs(b[i] - encodedB[i]) + Math.abs(b[i + 1] - encodedB[i + 1]) + Math.abs(b[i + 2] - encodedB[i + 2]);
    encodedDiffA += diffA;
    encodedDiffB += diffB;
    if (inTextA) { textEncodedDiffA += diffA; textPixelsA++; }
    if (inTextB) { textEncodedDiffB += diffB; textPixelsB++; }
  }
  return {
    outsideBackground, outsideText,
    meanRgbErrorA: encodedDiffA / (background.length / 4 * 3),
    meanRgbErrorB: encodedDiffB / (background.length / 4 * 3),
    meanTextRgbErrorA: textEncodedDiffA / (Math.max(1, textPixelsA) * 3),
    meanTextRgbErrorB: textEncodedDiffB / (Math.max(1, textPixelsB) * 3),
  };
}

async function extractEncoded(runtime, variant, directory, label) {
  const frames = sampleFrames.map(frame => `eq(n\\,${frame})`).join('+');
  await run(runtime.ffmpeg, ['-v', 'error', '-i', variant.mp4, '-vf', `select=${frames}`, '-fps_mode', 'passthrough', join(directory, `${label}-encoded-%02d.png`)]);
}

export async function checkVariants(first, second, output) {
  const [a, b] = await Promise.all([readVariant(first), readVariant(second)]);
  compareInputs(a, b);
  const runtime = renderRuntime();
  pinnedPackage('puppeteer-core');
  const puppeteer = runtimeRequire('puppeteer-core');
  const sharp = runtimeRequire('sharp');
  const pixels = buffer => sharp(buffer).ensureAlpha().raw().toBuffer();
  const directory = resolve(output);
  await mkdir(directory);
  await Promise.all([extractEncoded(runtime, a, directory, 'a'), extractEncoded(runtime, b, directory, 'b')]);

  const mapping = new Map([['a', a.files], ['b', b.files]]);
  const server = createServer((request, response) => {
    const [, label, ...segments] = request.url.split('?')[0].split('/');
    const name = segments.join('/');
    const bytes = mapping.get(label)?.get(name);
    if (!bytes) return response.writeHead(404).end();
    response.writeHead(200, {
      'Content-Type': mediaTypes.get(extname(name)) || 'application/octet-stream',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'",
    }).end(bytes);
  });
  let browser;
  const samples = [];
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await puppeteer.launch({ executablePath: runtime.browser, headless: true, pipe: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
    const pages = await Promise.all([createPage(browser, `${origin}/a/index.html`, a.manifest), createPage(browser, `${origin}/b/index.html`, b.manifest)]);
    const [background, foregroundMask] = await Promise.all([
      capture(pages[0], 0, ['background'], join(directory, 'background.png')).then(pixels),
      capture(pages[1], 0, ['foreground'], join(directory, 'foreground-mask.png')).then(pixels),
    ]);
    for (const [index, frame] of sampleFrames.entries()) {
      const time = frame / a.manifest.canvas.fps;
      const number = String(index + 1).padStart(2, '0');
      const encodedA = await sharp(join(directory, `a-encoded-${number}.png`)).ensureAlpha().raw().toBuffer();
      const encodedB = await sharp(join(directory, `b-encoded-${number}.png`)).ensureAlpha().raw().toBuffer();
      const [pngA, pngB] = await Promise.all(pages.map((page, i) => capture(page, time, layers, join(directory, `${i === 0 ? 'a' : 'b'}-frame-${frame}.png`)).then(pixels)));
      const [maskA, maskB] = await Promise.all(pages.map(page => capture(page, time, textLayers).then(pixels)));
      samples.push({ frame, ...comparePixels(background, pngA, pngB, foregroundMask, maskA, maskB, encodedA, encodedB) });
    }
  } finally {
    await browser?.close();
    server.close();
  }
  const passed = samples.every(sample => sample.outsideBackground === 0 && sample.outsideText === 0 &&
    sample.meanRgbErrorA < 8 && sample.meanRgbErrorB < 8 && sample.meanTextRgbErrorA < 15 && sample.meanTextRgbErrorB < 15);
  await writeFile(join(directory, 'qc-report.json'), `${JSON.stringify({ passed, zipSha256: [a.zipSha256, b.zipSha256], samples }, null, 2)}\n`);
  assert.ok(passed, 'Sai lệch ngoài mặt nạ hoặc giữa composition và MP4. Xem qc-report.json.');
}

export async function checkColorVariant(masterPath, variantPath, output) {
  const [master, variant] = await Promise.all([readVariant(masterPath), readVariant(variantPath)]);
  assert.deepEqual(master.manifest.canvas, variant.manifest.canvas, 'Master và biến thể màu cần cùng kích thước khung để so đối xứng pixel.');
  const masterFg = master.manifest.assets.find(item => item.role === 'foreground');
  const variantFg = variant.manifest.assets.find(item => item.role === 'foreground');
  const derivation = variantFg?.provenance?.derivedFrom;
  assert.ok(derivation?.mask, 'Biến thể màu thiếu liên kết derivedFrom hoặc mặt nạ vùng đổi màu.');
  assert.equal(derivation.assetId, masterFg.assetId, 'Biến thể màu không trỏ về đúng assetId của master.');
  assert.equal(derivation.versionId, masterFg.versionId, 'Biến thể màu không trỏ về đúng versionId của master.');
  assert.equal(derivation.sha256, masterFg.sha256, 'SHA-256 master trong derivedFrom không khớp master thực tế.');

  for (const role of ['background', 'font']) {
    const first = master.manifest.assets.find(item => item.role === role);
    const second = variant.manifest.assets.find(item => item.role === role);
    assert.equal(first.sha256, second.sha256, `Tài sản ${role} phải dùng chung bản đã duyệt với master.`);
  }

  const runtime = renderRuntime();
  pinnedPackage('puppeteer-core');
  const puppeteer = runtimeRequire('puppeteer-core');
  const sharp = runtimeRequire('sharp');
  const { width, height } = master.manifest.canvas;
  const pixels = buffer => sharp(buffer).resize(width, height, { fit: 'fill' }).ensureAlpha().raw().toBuffer();

  const maskFile = variant.files.get('assets/foreground-mask.png');
  assert.ok(maskFile, 'Gói dự án của biến thể màu thiếu assets/foreground-mask.png.');
  assert.equal(digest(maskFile), derivation.mask.sha256, 'SHA-256 mặt nạ vùng đổi màu không khớp manifest.');
  const garmentMask = await pixels(maskFile);

  const directory = resolve(output);
  await mkdir(directory);
  await Promise.all([extractEncoded(runtime, master, directory, 'master'), extractEncoded(runtime, variant, directory, 'variant')]);

  const mapping = new Map([['master', master.files], ['variant', variant.files]]);
  const server = createServer((request, response) => {
    const [, label, ...segments] = request.url.split('?')[0].split('/');
    const name = segments.join('/');
    const bytes = mapping.get(label)?.get(name);
    if (!bytes) return response.writeHead(404).end();
    response.writeHead(200, {
      'Content-Type': mediaTypes.get(extname(name)) || 'application/octet-stream',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'",
    }).end(bytes);
  });

  let browser;
  const samples = [];
  let foregroundOnlyCheck;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await puppeteer.launch({ executablePath: runtime.browser, headless: true, pipe: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
    const pages = await Promise.all([
      createPage(browser, `${origin}/master/index.html`, master.manifest),
      createPage(browser, `${origin}/variant/index.html`, variant.manifest),
    ]);
    const background = await capture(pages[0], 0, ['background'], join(directory, 'background.png')).then(pixels);
    const [masterFgPixels, variantFgPixels] = await Promise.all([
      capture(pages[0], 0, ['foreground'], join(directory, 'master-foreground.png')).then(pixels),
      capture(pages[1], 0, ['foreground'], join(directory, 'variant-foreground.png')).then(pixels),
    ]);

    let fgOutsideMaskDiff = 0;
    let fgInsideMaskChanged = 0;
    for (let i = 0; i < masterFgPixels.length; i += 4) {
      const changed = masterFgPixels.readUInt32LE(i) !== variantFgPixels.readUInt32LE(i);
      if (garmentMask[i + 3] === 0) {
        if (changed) fgOutsideMaskDiff++;
      } else if (changed) {
        fgInsideMaskChanged++;
      }
    }
    foregroundOnlyCheck = { outsideGarmentMaskDiff: fgOutsideMaskDiff, insideGarmentChangedPixels: fgInsideMaskChanged };

    const sameCopy = master.manifest.scene.hook === variant.manifest.scene.hook && master.manifest.scene.cta === variant.manifest.scene.cta;
    for (const [index, frame] of sampleFrames.entries()) {
      const time = frame / master.manifest.canvas.fps;
      const number = String(index + 1).padStart(2, '0');
      const [encodedMaster, encodedVariant] = await Promise.all([
        sharp(join(directory, `master-encoded-${number}.png`)).ensureAlpha().raw().toBuffer(),
        sharp(join(directory, `variant-encoded-${number}.png`)).ensureAlpha().raw().toBuffer(),
      ]);
      const [pngMaster, pngVariant] = await Promise.all([
        capture(pages[0], time, layers, join(directory, `master-frame-${frame}.png`)).then(pixels),
        capture(pages[1], time, layers, join(directory, `variant-frame-${frame}.png`)).then(pixels),
      ]);
      const [textMaster, textVariant] = await Promise.all(pages.map(page => capture(page, time, textLayers).then(pixels)));

      let outsideBackground = 0;
      let outsideAllowedRegion = 0;
      let insideGarmentChanged = 0;
      let encodedDiffVariant = 0;
      for (let i = 0; i < background.length; i += 4) {
        const inText = textMaster[i + 3] !== 0 || textVariant[i + 3] !== 0;
        const inFg = masterFgPixels[i + 3] !== 0 || variantFgPixels[i + 3] !== 0;
        const inGarment = garmentMask[i + 3] !== 0;
        const pxM = pngMaster.readUInt32LE(i);
        const pxV = pngVariant.readUInt32LE(i);
        const plate = background.readUInt32LE(i);
        if (!inText && !inFg && (pxM !== plate || pxV !== plate)) outsideBackground++;
        const allowedToDiffer = inGarment || (!sameCopy && inText);
        if (!allowedToDiffer && pxM !== pxV) outsideAllowedRegion++;
        if (inGarment && !inText && pxM !== pxV) insideGarmentChanged++;
        encodedDiffVariant += Math.abs(pngVariant[i] - encodedVariant[i]) + Math.abs(pngVariant[i + 1] - encodedVariant[i + 1]) + Math.abs(pngVariant[i + 2] - encodedVariant[i + 2]);
        void encodedMaster;
      }
      samples.push({
        frame,
        outsideBackground,
        outsideAllowedRegion,
        insideGarmentChanged,
        meanRgbErrorVariant: encodedDiffVariant / (background.length / 4 * 3),
      });
    }
  } finally {
    await browser?.close();
    server.close();
  }

  const passed = foregroundOnlyCheck.outsideGarmentMaskDiff === 0 &&
    foregroundOnlyCheck.insideGarmentChangedPixels > 0 &&
    samples.every(sample => sample.outsideBackground === 0 && sample.outsideAllowedRegion === 0 &&
      sample.insideGarmentChanged > 0 && sample.meanRgbErrorVariant < 8);
  const report = {
    passed,
    derivation,
    zipSha256: { master: master.zipSha256, variant: variant.zipSha256 },
    foregroundOnlyCheck,
    samples,
  };
  await writeFile(join(directory, 'color-qc-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  assert.ok(passed, 'Biến thể màu làm lệch pixel ngoài vùng mặt nạ cho phép hoặc lỗi encode. Xem color-qc-report.json.');
  return report;
}
