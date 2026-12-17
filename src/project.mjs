import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { readProjectZip } from '../../openmotion/shared/project-zip.ts';
import { digest, loadManifest } from './manifest.mjs';
import { openMotionRoot, pinnedPackage, renderRuntime, run, runtimeRoot, studioRoot } from './runtime.mjs';
import { inspectVideo } from './video.mjs';
import { makeNativeZip } from './zip.mjs';
import { formatSrt } from './subtitles.mjs';

export { inspectVideo } from './video.mjs';

const readJson = async file => JSON.parse(await readFile(file, 'utf8'));
const json = data => `${JSON.stringify(data, null, 2)}\n`;
const htmlText = value => value.normalize('NFC').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const templateDirectory = join(studioRoot, 'templates/polo');

async function writeProjectFiles(directory, files) {
  await mkdir(join(directory, 'assets'), { recursive: true });
  for (const [name, bytes] of files) await writeFile(join(directory, name), bytes);
}

function poloLayout(canvas, sourceHeight) {
  const { width, height } = canvas;
  if (width === 1080 && height === 1920) return null;
  if (width === 2160 && height === 3840) {
    const plateRule = 'position: absolute; inset: 0; width: 2160px; height: 3840px; object-fit: fill;';
    return {
      width, height, baseFont: 72,
      backgroundRule: plateRule,
      foregroundRule: plateRule,
      hookRule: 'top: 410px; left: 206px; width: 1748px; margin: 0; padding-top: 130px; opacity: 0; font-size: 188px;',
      fixtureFont: 52,
      ctaRule: 'top: 3132px; left: 206px; display: grid; min-width: 670px; max-width: 1748px; min-height: 198px; margin: 0; padding: 42px 74px; opacity: 0; place-items: center; border-radius: 16px; color: #f9f7ff; background: #252c78; font-size: 80px;',
      hookY: 48, ctaY: 36,
    };
  }
  const bgShift = sourceHeight.background === 1920 ? 'top: -285px; left: 0; width: 1080px; height: 1920px;' : 'inset: 0; width: 1080px; height: 1350px;';
  const fgShift = sourceHeight.foreground === 1920 ? 'top: -285px; left: 0; width: 1080px; height: 1920px;' : 'inset: 0; width: 1080px; height: 1350px;';
  return {
    width, height, baseFont: 36,
    backgroundRule: `position: absolute; ${bgShift} object-fit: fill;`,
    foregroundRule: `position: absolute; ${fgShift} object-fit: fill;`,
    hookRule: 'top: 44px; left: 103px; width: 874px; margin: 0; padding-top: 46px; opacity: 0; font-size: 72px;',
    fixtureFont: 24,
    ctaRule: 'top: 1222px; left: 103px; display: grid; min-width: 335px; max-width: 874px; min-height: 88px; margin: 0; padding: 18px 34px; opacity: 0; place-items: center; border-radius: 8px; color: #f9f7ff; background: #252c78; font-size: 38px;',
    hookY: 20, ctaY: 16,
  };
}

async function buildPolo(manifest, assets) {
  const gsap = pinnedPackage('gsap');
  const gsapPackage = await readJson(join(gsap, 'package.json'));
  const gsapScript = await readFile(join(gsap, 'dist/gsap.min.js'));
  const gsapNotice = `GSAP ${gsapPackage.version}\n${gsapPackage.license}\n${gsapScript.toString('utf8').match(/^\/\*[\s\S]*?\*\//)?.[0] ?? ''}\n`;
  const substitutions = {
    BACKGROUND_EXT: assets.background.extension,
    FOREGROUND_EXT: assets.foreground.extension,
    FIXTURE_LABEL: manifest.mode === 'synthetic' ? ' data-fixture="MẪU MINH HỌA"' : '',
    HOOK_COPY: htmlText(manifest.scene.hook),
    CTA_COPY: htmlText(manifest.scene.cta),
  };
  let html = (await readFile(join(templateDirectory, 'index.html'), 'utf8')).replace(/__([A-Z_]+)__/g, (_, key) => substitutions[key]);
  const custom = poloLayout(manifest.canvas, {
    background: assets.background.sourceMetadata.height,
    foreground: assets.foreground.sourceMetadata.height,
  });
  if (custom) {
    html = html
      .replace('html, body { margin: 0; width: 1080px; height: 1920px; overflow: hidden; }', `html, body { margin: 0; width: ${custom.width}px; height: ${custom.height}px; overflow: hidden; }`)
      .replace('#polo { position: relative; isolation: isolate; width: 1080px; height: 1920px; overflow: hidden; color: #21264e; font: 700 36px Polo, sans-serif; }', `#polo { position: relative; isolation: isolate; width: ${custom.width}px; height: ${custom.height}px; overflow: hidden; color: #21264e; font: 700 ${custom.baseFont}px Polo, sans-serif; }`)
      .replace('.plate { position: absolute; inset: 0; width: 1080px; height: 1920px; object-fit: fill; }', `#background { ${custom.backgroundRule} }\n    #foreground { ${custom.foregroundRule} }`)
      .replace('top: 205px; left: 103px; width: 874px; margin: 0; padding-top: 65px; opacity: 0; font-size: 94px;', custom.hookRule)
      .replace('font-size: 26px;', `font-size: ${custom.fixtureFont}px;`)
      .replace('top: 1566px; left: 103px; display: grid; min-width: 335px; max-width: 874px; min-height: 99px; margin: 0; padding: 21px 37px; opacity: 0; place-items: center; border-radius: 8px; color: #f9f7ff; background: #252c78; font-size: 40px;', custom.ctaRule)
      .replace('data-width="1080" data-height="1920"', `data-width="${custom.width}" data-height="${custom.height}"`)
      .replace('{ y: 24, opacity: 0 }', `{ y: ${custom.hookY}, opacity: 0 }`)
      .replace('{ y: 18, opacity: 0 }', `{ y: ${custom.ctaY}, opacity: 0 }`);
  }
  const files = new Map([
    ['index.html', Buffer.from(html)],
    ['hyperframes.json', await readFile(join(templateDirectory, 'hyperframes.json'))],
    [`assets/background.${assets.background.extension}`, assets.background.bytes],
    [`assets/foreground.${assets.foreground.extension}`, assets.foreground.bytes],
    ['assets/polo-bold.ttf', assets.font.bytes],
    ['assets/font-OFL.txt', assets.font.license],
    ['assets/gsap.min.js', gsapScript],
    ['assets/gsap-NOTICE.txt', Buffer.from(gsapNotice)],
  ]);
  const portableManifest = {
    ...manifest,
    assets: manifest.assets.map(item => {
      const { role } = item;
      const path = role === 'font' ? 'assets/polo-bold.ttf' : `assets/${role}.${assets[role].extension}`;
      const licensePath = role === 'font' ? 'assets/font-OFL.txt' : `assets/${role}-LICENSE.txt`;
      const maskPath = `assets/${role}-mask.png`;
      if (assets[role].license) files.set(licensePath, assets[role].license);
      if (assets[role].mask) files.set(maskPath, assets[role].mask);
      const derivedFrom = item.provenance.derivedFrom && {
        ...item.provenance.derivedFrom,
        ...(assets[role].mask ? { mask: { ...item.provenance.derivedFrom.mask, path: `project/${maskPath}` } } : {}),
      };
      return {
        ...item,
        path: `project/${path}`,
        provenance: {
          ...item.provenance,
          ...(assets[role].license ? { licenseFile: { ...item.provenance.licenseFile, path: `project/${licensePath}` } } : {}),
          ...(derivedFrom ? { derivedFrom } : {}),
        },
      };
    }),
  };
  return { files, portableManifest };
}

async function buildClip(manifest, assets) {
  const { width, height, fps, durationFrames } = manifest.canvas;
  const { scene } = manifest;
  const seconds = frames => frames / fps;
  const [item] = manifest.assets;
  const mediaPath = 'assets/source.mp4';
  const creditPath = 'assets/credits.txt';
  const licensePath = 'assets/source-LICENSE.txt';
  const narrated = manifest.template === 'narrated-clip';
  const captions = narrated ? manifest.narration.cues.map(cue =>
    `    <p id="caption-${cue.cueId}" class="clip caption-cue" data-hf-id="caption-${cue.cueId}" data-timeline-role="caption" data-caption-track="narration-vi" data-caption-label="Phụ đề tiếng Việt" data-start="${seconds(cue.startFrame)}" data-duration="${seconds(cue.durationFrames)}" data-track-index="3">${htmlText(cue.text)}</p>`).join('\n') : '';
  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <title>Cảnh video</title>
  <style>
    html, body { margin: 0; overflow: hidden; }
    #scene { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; }
    #scene-background, #scene-video { position: absolute; inset: 0; width: 100%; height: 100%; }
    #scene-background { background: #181e31; }
    ${narrated ? `@font-face { font-family: StudioCaption; src: url('./assets/caption-font.ttf') format('truetype'); font-display: block; }
    .caption-cue { position: absolute; left: 8%; right: 8%; bottom: 7%; margin: 0 auto; padding: .35em .6em; width: fit-content; max-width: 84%; box-sizing: border-box; border-radius: .25em; background: #182437eb; color: #f0f5f7; text-align: center; font: ${Math.max(16, Math.round(height * 0.052))}px/1.32 StudioCaption, sans-serif; overflow-wrap: anywhere; }` : ''}
  </style>
</head>
<body>
  <main id="scene" data-hf-id="scene" data-composition-id="${scene.sceneId}" data-width="${width}" data-height="${height}" data-start="0" data-duration="${seconds(durationFrames)}" data-fps="${fps}" data-no-timeline>
    <div id="scene-background" class="clip" data-hf-id="scene-background" data-start="0" data-duration="${seconds(durationFrames)}" data-track-index="0"></div>
    <video id="scene-video" class="clip" data-hf-id="scene-video" src="./${mediaPath}" data-start="${seconds(scene.startFrame)}" data-duration="${seconds(scene.durationFrames)}" data-media-start="${seconds(scene.sourceStartFrame)}" data-track-index="1" data-has-audio="false" muted playsinline></video>
${narrated ? `    <audio id="narration" class="clip" data-hf-id="narration" src="./assets/narration.wav" data-start="0" data-duration="${seconds(durationFrames)}" data-track-index="2" data-volume="1"></audio>\n${captions}` : ''}
  </main>
</body>
</html>
`;
  const neutralConfig = await readFile(join(templateDirectory, 'hyperframes.json'));
  const files = new Map([
    ['index.html', Buffer.from(html)],
    ['hyperframes.json', neutralConfig],
    [mediaPath, assets.video.bytes],
    [creditPath, Buffer.from(`Nguồn: ${item.provenance.source}\nQuyền sử dụng: ${item.provenance.license}\n${item.provenance.credit || ''}\n`)],
  ]);
  if (assets.video.license) files.set(licensePath, assets.video.license);
  if (narrated) {
    files.set('assets/narration.wav', assets.narration.bytes);
    files.set('assets/caption-font.ttf', assets.font.bytes);
    files.set('assets/caption-font-LICENSE.txt', assets.font.license);
    if (assets.narration.license) files.set('assets/narration-LICENSE.txt', assets.narration.license);
    files.set('subtitles.srt', Buffer.from(formatSrt(manifest.narration.cues, fps)));
  }
  const outputPaths = {
    video: [mediaPath, licensePath],
    narration: ['assets/narration.wav', 'assets/narration-LICENSE.txt'],
    font: ['assets/caption-font.ttf', 'assets/caption-font-LICENSE.txt'],
  };
  const portableManifest = {
    ...manifest,
    assets: manifest.assets.map(record => {
      const [path, legal] = outputPaths[record.role];
      return {
        ...record,
        path: `project/${path}`,
        provenance: {
          ...record.provenance,
          ...(assets[record.role].license ? { licenseFile: { ...record.provenance.licenseFile, path: `project/${legal}` } } : {}),
        },
      };
    }),
  };
  return { files, portableManifest };
}

async function buildEpisode(manifest, assets) {
  const { width, height, fps, durationFrames } = manifest.canvas;
  const seconds = frames => frames / fps;
  const narrated = Boolean(manifest.narration);
  const videoTags = manifest.scenes.map(entry =>
    `    <video id="scene-${entry.sceneId}" class="clip scene-clip" data-hf-id="scene-${entry.sceneId}" data-label="${htmlText(entry.title || entry.sceneId)}" src="./assets/${entry.video}.mp4" data-start="${seconds(entry.startFrame)}" data-duration="${seconds(entry.durationFrames)}" data-media-start="${seconds(entry.sourceStartFrame)}" data-track-index="1" data-has-audio="false" muted playsinline></video>`).join('\n');
  const captions = narrated ? manifest.narration.cues.map(cue =>
    `    <p id="caption-${cue.cueId}" class="clip caption-cue" data-hf-id="caption-${cue.cueId}" data-timeline-role="caption" data-caption-track="narration-vi" data-caption-label="Phụ đề tiếng Việt" data-start="${seconds(cue.startFrame)}" data-duration="${seconds(cue.durationFrames)}" data-track-index="${narrated ? 3 : 2}">${htmlText(cue.text)}</p>`).join('\n') : '';
  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <title>${htmlText(manifest.projectId)}</title>
  <style>
    html, body { margin: 0; overflow: hidden; }
    #episode { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; }
    #scene-background, .scene-clip { position: absolute; inset: 0; width: 100%; height: 100%; }
    #scene-background { background: #181e31; }
    ${narrated ? `@font-face { font-family: StudioCaption; src: url('./assets/caption-font.ttf') format('truetype'); font-display: block; }
    .caption-cue { position: absolute; left: 8%; right: 8%; bottom: 7%; margin: 0 auto; padding: .35em .6em; width: fit-content; max-width: 84%; box-sizing: border-box; border-radius: .25em; background: #182437eb; color: #f0f5f7; text-align: center; font: ${Math.max(16, Math.round(height * 0.052))}px/1.32 StudioCaption, sans-serif; overflow-wrap: anywhere; }` : ''}
  </style>
</head>
<body>
  <main id="episode" data-hf-id="episode" data-composition-id="${manifest.projectId}" data-width="${width}" data-height="${height}" data-start="0" data-duration="${seconds(durationFrames)}" data-fps="${fps}" data-no-timeline>
    <div id="scene-background" class="clip" data-hf-id="scene-background" data-start="0" data-duration="${seconds(durationFrames)}" data-track-index="0"></div>
${videoTags}
${narrated ? `    <audio id="narration" class="clip" data-hf-id="narration" src="./assets/narration.wav" data-start="0" data-duration="${seconds(durationFrames)}" data-track-index="2" data-volume="1"></audio>\n${captions}` : ''}
  </main>
</body>
</html>
`;
  const neutralConfig = await readFile(join(templateDirectory, 'hyperframes.json'));
  const credits = manifest.assets
    .filter(item => item.role === 'video')
    .map(item => `[${item.assetId}] Nguồn: ${item.provenance.source} | Quyền: ${item.provenance.license}${item.provenance.credit ? ` | ${item.provenance.credit}` : ''}`)
    .join('\n');
  const files = new Map([
    ['index.html', Buffer.from(html)],
    ['hyperframes.json', neutralConfig],
    ['assets/credits.txt', Buffer.from(`${credits}\n`)],
  ]);
  for (const [assetId, video] of assets.videos) {
    files.set(`assets/${assetId}.mp4`, video.bytes);
    if (video.license) files.set(`assets/${assetId}-LICENSE.txt`, video.license);
  }
  if (narrated) {
    files.set('assets/narration.wav', assets.narration.bytes);
    files.set('assets/caption-font.ttf', assets.font.bytes);
    files.set('assets/caption-font-LICENSE.txt', assets.font.license);
    if (assets.narration.license) files.set('assets/narration-LICENSE.txt', assets.narration.license);
    files.set('subtitles.srt', Buffer.from(formatSrt(manifest.narration.cues, fps)));
  }
  const portableManifest = {
    ...manifest,
    assets: manifest.assets.map(record => {
      if (record.role === 'video') {
        const video = assets.videos.get(record.assetId);
        return {
          ...record,
          path: `project/assets/${record.assetId}.mp4`,
          provenance: {
            ...record.provenance,
            ...(video.license ? { licenseFile: { ...record.provenance.licenseFile, path: `project/assets/${record.assetId}-LICENSE.txt` } } : {}),
          },
        };
      }
      if (record.role === 'narration') {
        return {
          ...record,
          path: 'project/assets/narration.wav',
          provenance: {
            ...record.provenance,
            ...(assets.narration.license ? { licenseFile: { ...record.provenance.licenseFile, path: 'project/assets/narration-LICENSE.txt' } } : {}),
          },
        };
      }
      return {
        ...record,
        path: 'project/assets/caption-font.ttf',
        provenance: {
          ...record.provenance,
          licenseFile: { ...record.provenance.licenseFile, path: 'project/assets/caption-font-LICENSE.txt' },
        },
      };
    }),
  };
  return { files, portableManifest };
}

async function buildProduct3d(manifest, assets) {
  const { width, height, fps, durationFrames } = manifest.canvas;
  const { scene } = manifest;
  const durationSec = Number((durationFrames / fps).toFixed(4));
  const mediaStartSec = Number((scene.sourceStartFrame / fps).toFixed(4));
  const calloutDurationSec = Number(Math.max(0.5, durationSec - 0.35).toFixed(4));
  const ctaStartSec = Number(Math.min(1.1, Math.max(0.5, durationSec * 0.36)).toFixed(4));
  const ctaDurationSec = Number(Math.max(0.4, durationSec - ctaStartSec).toFixed(4));

  const gsap = pinnedPackage('gsap');
  const gsapPackage = await readJson(join(gsap, 'package.json'));
  const gsapScript = await readFile(join(gsap, 'dist/gsap.min.js'));
  const gsapNotice = `GSAP ${gsapPackage.version}\n${gsapPackage.license}\n${gsapScript.toString('utf8').match(/^\/\*[\s\S]*?\*\//)?.[0] ?? ''}\n`;

  const substitutions = {
    WIDTH: String(width),
    HEIGHT: String(height),
    FPS: String(fps),
    DURATION: String(durationSec),
    MEDIA_START: String(mediaStartSec),
    CALLOUT_DURATION: String(calloutDurationSec),
    CTA_START: String(ctaStartSec),
    CTA_DURATION: String(ctaDurationSec),
    FIXTURE_LABEL: manifest.mode === 'synthetic' ? ' data-fixture="MẪU MINH HỌA"' : '',
    HOOK_COPY: htmlText(scene.hook),
    CALLOUT_COPY: htmlText(scene.callout),
    CTA_COPY: htmlText(scene.cta),
  };

  const templateHtml = await readFile(join(studioRoot, 'templates/product-3d/index.html'), 'utf8');
  const html = templateHtml.replace(/__([A-Z_]+)__/g, (_, key) => substitutions[key]);
  const [videoRecord] = manifest.assets;
  const files = new Map([
    ['index.html', Buffer.from(html)],
    ['hyperframes.json', await readFile(join(templateDirectory, 'hyperframes.json'))],
    ['assets/product.mp4', assets.video.bytes],
    ['assets/product-bold.ttf', assets.font.bytes],
    ['assets/font-OFL.txt', assets.font.license],
    ['assets/gsap.min.js', gsapScript],
    ['assets/gsap-NOTICE.txt', Buffer.from(gsapNotice)],
    ['assets/credits.txt', Buffer.from(`Nguồn: ${videoRecord.provenance.source}\nQuyền sử dụng: ${videoRecord.provenance.license}\n${videoRecord.provenance.credit || ''}\n`)],
  ]);
  if (assets.video.license) files.set('assets/product-LICENSE.txt', assets.video.license);

  const portableManifest = {
    ...manifest,
    assets: manifest.assets.map(record => {
      if (record.role === 'video') {
        return {
          ...record,
          path: 'project/assets/product.mp4',
          provenance: {
            ...record.provenance,
            ...(assets.video.license ? { licenseFile: { ...record.provenance.licenseFile, path: 'project/assets/product-LICENSE.txt' } } : {}),
          },
        };
      }
      return {
        ...record,
        path: 'project/assets/product-bold.ttf',
        provenance: {
          ...record.provenance,
          licenseFile: { ...record.provenance.licenseFile, path: 'project/assets/font-OFL.txt' },
        },
      };
    }),
  };
  return { files, portableManifest };
}

function garmentClipTypography(canvas) {
  const { width, height } = canvas;
  const scale = width / 1080;
  if (height === 1350) {
    return {
      baseFont: Math.round(36 * scale),
      fixtureFont: Math.round(22 * scale),
      hookStyle: `top: ${Math.round(34 * scale)}px; left: ${Math.round(104 * scale)}px; width: ${Math.round(872 * scale)}px; padding-top: ${Math.round(40 * scale)}px; font-size: ${Math.round(64 * scale)}px;`,
      ctaStyle: `top: ${Math.round(1188 * scale)}px; left: ${Math.round(104 * scale)}px; min-width: ${Math.round(335 * scale)}px; max-width: ${Math.round(872 * scale)}px; min-height: ${Math.round(88 * scale)}px; padding: ${Math.round(18 * scale)}px ${Math.round(34 * scale)}px; border-radius: ${Math.round(10 * scale)}px; font-size: ${Math.round(36 * scale)}px;`,
      hookY: Math.round(18 * scale),
      ctaY: Math.round(14 * scale),
    };
  }
  return {
    baseFont: Math.round(36 * scale),
    fixtureFont: Math.round(24 * scale),
    hookStyle: `top: ${Math.round(108 * scale)}px; left: ${Math.round(104 * scale)}px; width: ${Math.round(872 * scale)}px; padding-top: ${Math.round(52 * scale)}px; font-size: ${Math.round(78 * scale)}px;`,
    ctaStyle: `top: ${Math.round(1566 * scale)}px; left: ${Math.round(104 * scale)}px; min-width: ${Math.round(335 * scale)}px; max-width: ${Math.round(872 * scale)}px; min-height: ${Math.round(98 * scale)}px; padding: ${Math.round(20 * scale)}px ${Math.round(36 * scale)}px; border-radius: ${Math.round(10 * scale)}px; font-size: ${Math.round(40 * scale)}px;`,
    hookY: Math.round(22 * scale),
    ctaY: Math.round(16 * scale),
  };
}

async function buildGarmentClip(manifest, assets) {
  const { width, height, fps, durationFrames } = manifest.canvas;
  const { scene } = manifest;
  const { framing } = scene;
  const durationSec = Number((durationFrames / fps).toFixed(4));
  const mediaStartSec = Number((scene.sourceStartFrame / fps).toFixed(4));
  const ctaStartSec = Number(Math.min(1.2, durationSec * 0.35).toFixed(4));
  const ctaDurationSec = Number(Math.max(0.05, durationSec - ctaStartSec).toFixed(4));
  const hookDelaySec = Number(Math.min(0.08, durationSec * 0.1).toFixed(4));
  const animDurationSec = Number(Math.min(0.42, Math.max(0.04, ctaDurationSec * 0.5)).toFixed(4));

  const gsap = pinnedPackage('gsap');
  const gsapPackage = await readJson(join(gsap, 'package.json'));
  const gsapScript = await readFile(join(gsap, 'dist/gsap.min.js'));
  const gsapNotice = `GSAP ${gsapPackage.version}\n${gsapPackage.license}\n${gsapScript.toString('utf8').match(/^\/\*[\s\S]*?\*\//)?.[0] ?? ''}\n`;
  const typo = garmentClipTypography(manifest.canvas);

  const substitutions = {
    WIDTH: String(width),
    HEIGHT: String(height),
    FPS: String(fps),
    DURATION: String(durationSec),
    MEDIA_START: String(mediaStartSec),
    CTA_START: String(ctaStartSec),
    CTA_DURATION: String(ctaDurationSec),
    HOOK_DELAY: String(hookDelaySec),
    ANIM_DURATION: String(animDurationSec),
    BACKGROUND_EXT: assets.background.extension,
    FRAME_TOP: String(framing.top),
    FRAME_LEFT: String(framing.left),
    FRAME_WIDTH: String(framing.width),
    FRAME_HEIGHT: String(framing.height),
    FRAME_RADIUS: String(framing.borderRadius),
    FRAME_FIT: framing.fit,
    BASE_FONT: String(typo.baseFont),
    FIXTURE_FONT: String(typo.fixtureFont),
    HOOK_STYLE: typo.hookStyle,
    CTA_STYLE: typo.ctaStyle,
    HOOK_Y: String(typo.hookY),
    CTA_Y: String(typo.ctaY),
    FIXTURE_LABEL: manifest.mode === 'synthetic' ? ' data-fixture="MẪU MINH HỌA"' : '',
    HOOK_COPY: htmlText(scene.hook),
    CTA_COPY: htmlText(scene.cta),
  };

  const templateHtml = await readFile(join(studioRoot, 'templates/garment-clip/index.html'), 'utf8');
  const html = templateHtml.replace(/__([A-Z_]+)__/g, (_, key) => substitutions[key]);
  const [, videoRecord] = manifest.assets;
  const bgPath = `assets/background.${assets.background.extension}`;
  const files = new Map([
    ['index.html', Buffer.from(html)],
    ['hyperframes.json', await readFile(join(templateDirectory, 'hyperframes.json'))],
    [bgPath, assets.background.bytes],
    ['assets/garment.mp4', assets.video.bytes],
    ['assets/polo-bold.ttf', assets.font.bytes],
    ['assets/font-OFL.txt', assets.font.license],
    ['assets/gsap.min.js', gsapScript],
    ['assets/gsap-NOTICE.txt', Buffer.from(gsapNotice)],
    ['assets/credits.txt', Buffer.from(`Nguồn clip: ${videoRecord.provenance.source}\nQuyền sử dụng: ${videoRecord.provenance.license}\n${videoRecord.provenance.credit || ''}\n`)],
  ]);
  if (assets.background.license) files.set('assets/background-LICENSE.txt', assets.background.license);
  if (assets.video.license) files.set('assets/garment-LICENSE.txt', assets.video.license);

  const portableManifest = {
    ...manifest,
    assets: manifest.assets.map(record => {
      if (record.role === 'background') {
        return {
          ...record,
          path: `project/${bgPath}`,
          provenance: {
            ...record.provenance,
            ...(assets.background.license ? { licenseFile: { ...record.provenance.licenseFile, path: 'project/assets/background-LICENSE.txt' } } : {}),
          },
        };
      }
      if (record.role === 'video') {
        return {
          ...record,
          path: 'project/assets/garment.mp4',
          provenance: {
            ...record.provenance,
            ...(assets.video.license ? { licenseFile: { ...record.provenance.licenseFile, path: 'project/assets/garment-LICENSE.txt' } } : {}),
          },
        };
      }
      return {
        ...record,
        path: 'project/assets/polo-bold.ttf',
        provenance: {
          ...record.provenance,
          licenseFile: { ...record.provenance.licenseFile, path: 'project/assets/font-OFL.txt' },
        },
      };
    }),
  };
  return { files, portableManifest };
}

export async function buildProject(manifestFile, output, copyFilePath) {
  let copy;
  if (copyFilePath) {
    const rawCopy = typeof copyFilePath === 'string' ? await readJson(copyFilePath) : copyFilePath;
    const keys = rawCopy && typeof rawCopy === 'object' ? Object.keys(rawCopy) : [];
    const allowedKeys = keys.length >= 1 && keys.length <= 2 && keys.every(k => k === 'hook' || k === 'cta');
    if (!allowedKeys || !Object.hasOwn(rawCopy, 'hook') || typeof rawCopy.hook !== 'string' ||
      (Object.hasOwn(rawCopy, 'cta') && typeof rawCopy.cta !== 'string')) {
      throw new Error('Tệp biến thể chỉ nhận hai trường hook và cta.');
    }
    copy = { hook: rawCopy.hook, cta: rawCopy.cta ?? 'ĐẶT NGAY' };
  }
  const { manifest, assets } = await loadManifest(manifestFile, copy);
  const builders = {
    polo: buildPolo,
    'product-3d': buildProduct3d,
    'garment-clip': buildGarmentClip,
    episode: buildEpisode,
  };
  const { files, portableManifest } = await (builders[manifest.template] ?? buildClip)(manifest, assets);
  const zip = makeNativeZip(files);
  const directory = resolve(output);
  await mkdir(dirname(directory), { recursive: true });
  await mkdir(directory);
  try {
    await writeProjectFiles(join(directory, 'project'), files);
    await writeFile(join(directory, 'project.zip'), zip);
    await writeFile(join(directory, 'manifest.json'), json(portableManifest));
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export async function readBuiltProject(output) {
  const directory = resolve(output);
  const project = join(directory, 'project');
  const zip = await readFile(join(directory, 'project.zip'));
  const files = readProjectZip(zip);
  const engineCache = new Set(['.hyperframes/history-id', '.hyperframes/video-state.json']);
  const actual = (await readdir(project, { recursive: true, withFileTypes: true }))
    .filter(entry => !entry.isDirectory() && !(entry.isFile() &&
      engineCache.has(relative(project, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))));
  if (actual.length !== files.size || actual.some(entry => !entry.isFile())) {
    throw new Error('Danh sách tệp composition đã thay đổi so với ZIP.');
  }
  for (const [name, bytes] of files) {
    if (!(await readFile(join(project, name))).equals(bytes)) throw new Error(`Composition khác bản đóng ZIP: ${name}`);
  }
  const { manifest } = await loadManifest(join(directory, 'manifest.json'));
  return { directory, project, files, manifest, zipSha256: digest(zip) };
}

export async function renderProject(output) {
  const runtime = renderRuntime();
  const { directory, files, manifest, zipSha256 } = await readBuiltProject(output);
  const { assets } = await loadManifest(join(directory, 'manifest.json'));
  const temporary = await mkdtemp(join(directory, '.render-'));
  try {
    const project = join(temporary, 'project');
    await writeProjectFiles(project, files);
    const lint = JSON.parse(await run(process.execPath, [
      join(openMotionRoot, 'scripts/lint-project.mjs'), runtimeRoot, project,
    ], { capture: true }));
    if (!lint.ok) throw new Error(JSON.stringify(lint));
    const filename = manifest.template === 'polo' ? 'polo.mp4' : 'scene.mp4';
    const mp4 = join(temporary, filename);
    await run(process.execPath, [runtime.cli, 'render', '.', '--output', mp4, '--format', 'mp4', '--fps', String(manifest.canvas.fps), '--workers', '2'], { cwd: project, env: runtime.env });
    const { format, streams } = await inspectVideo(runtime, mp4, manifest);
    if ((await readBuiltProject(output)).zipSha256 !== zipSha256) throw new Error('ZIP đã thay đổi khi render.');
    const mp4Sha256 = digest(await readFile(mp4));
    const resolutionAudit = manifest.template === 'polo' ? {
      outputResolution: { width: manifest.canvas.width, height: manifest.canvas.height },
      mode: manifest.mode,
      sources: Object.fromEntries(['background', 'foreground'].map(role => {
        const meta = assets[role].sourceMetadata;
        const scaleX = +(manifest.canvas.width / meta.width).toFixed(4);
        const scaleY = +(manifest.canvas.height / meta.height).toFixed(4);
        const upscaledRaster = !meta.vectorScalable && (scaleX > 1 || scaleY > 1);
        return [role, {
          format: meta.format,
          intrinsicWidth: meta.width,
          intrinsicHeight: meta.height,
          vectorScalable: meta.vectorScalable,
          scaleRatio: { x: scaleX, y: scaleY },
          upscaledRaster,
          detailClassification: meta.vectorScalable
            ? 'synthetic-vector-fixture'
            : (upscaledRaster ? 'upscaled-from-lower-source-detail' : 'native-or-downscaled-raster'),
        }];
      })),
    } : undefined;
    const final = join(directory, filename);
    await copyFile(mp4, final, constants.COPYFILE_EXCL);
    try {
      await writeFile(
        join(directory, 'render-report.json'),
        json({ zipSha256, mp4Sha256, lint, ...(resolutionAudit ? { resolutionAudit } : {}), streams, format: { ...format, filename } }),
        { flag: 'wx' },
      );
    } catch (error) {
      await rm(final, { force: true });
      throw error;
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export async function previewProject(output) {
  const runtime = renderRuntime();
  const { project } = await readBuiltProject(output);
  await run(process.execPath, [runtime.cli, 'preview', '--foreground', '--force-new', '--no-open', '--json'], { cwd: project, env: runtime.env });
}
