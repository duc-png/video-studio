import { parseArgs } from 'node:util';
import { loadManifest, projectJsonSchema } from './manifest.mjs';
import { buildProject, previewProject, renderProject } from './project.mjs';

const usage = `node src/cli.mjs validate --manifest FILE
node src/cli.mjs build --manifest FILE --out DIRECTORY [--copy FILE]
node src/cli.mjs render --out DIRECTORY
node src/cli.mjs preview --out DIRECTORY
node src/cli.mjs plan --brief FILE --out FILE [--draft FILE]
node src/cli.mjs director-request --brief FILE
node src/cli.mjs recolor --manifest FILE --color COLOR --out DIRECTORY
node src/cli.mjs qc --first DIRECTORY --second DIRECTORY --out DIRECTORY
node src/cli.mjs qc-color --master DIRECTORY --variant DIRECTORY --out DIRECTORY
node src/cli.mjs qc-character --spec FILE --sheet FILE --first FILE --second FILE --out DIRECTORY
node src/cli.mjs qc-lipsync --manifest FILE --video FILE --visemes DIRECTORY --out DIRECTORY
node src/cli.mjs batch --spec FILE --out DIRECTORY [--retry-failed]
node src/cli.mjs ops-report --outputs DIRECTORY --out DIRECTORY
node src/cli.mjs shop --action templates|stage|variants [--garment-template polo-vertical-9x16|polo-feed-4x5|shirt-lookbook-9x16] [--clip FILE.mp4] [--variants FILE.json] [--hook TEXT] [--cta TEXT] [--background FILE] [--source TEXT] [--license TEXT] [--duration-frames N] [--source-start-frame N] [--mode synthetic|production] [--no-render] [--out DIRECTORY] [--id PROJECT_ID]
node src/cli.mjs flowkit --action status|list|handoff|poll|cancel|resume [--base-url URL] [--job-id ID] [--job-kind auto|request|video|provider-job] [--out PATH] [--build-out DIRECTORY] [--id PROJECT_ID] [--approved-output-dir DIRECTORY] [--container-output-prefix PREFIX] [--max-polls N] [--poll-interval-ms MS] [--max-wait-ms MS] [--render]
node src/cli.mjs blender-mcp --action inspect|author-turntable|full-pipeline [--launcher host|docker] [--blender-host HOST] [--blender-port PORT] [--addon-container NAME] [--preset celadon-turntable|pedestal-orb] [--frames N] [--fps FPS] [--width W] [--height H] [--degrees DEG] [--samples N] [--blend-out FILE] [--container-save-path PATH] [--out DIRECTORY] [--id PROJECT_ID]
node src/cli.mjs schema`;

try {
  const [command, ...args] = process.argv.slice(2);
  const commandOptions = {
    validate: ['manifest'], build: ['manifest', 'out', 'copy'], render: ['out'], preview: ['out'],
    plan: ['brief', 'out', 'draft'], 'director-request': ['brief'],
    recolor: ['manifest', 'color', 'out'],
    qc: ['first', 'second', 'out'], 'qc-color': ['master', 'variant', 'out'],
    'qc-character': ['spec', 'sheet', 'first', 'second', 'out'],
    'qc-lipsync': ['manifest', 'video', 'visemes', 'out'],
    batch: ['spec', 'out', 'retry-failed'],
    'ops-report': ['outputs', 'out'],
    shop: [
      'action', 'garment-template', 'clip', 'variants', 'hook', 'cta',
      'background', 'source', 'license', 'duration-frames', 'source-start-frame',
      'mode', 'no-render', 'out', 'id',
    ],
    flowkit: [
      'action', 'base-url', 'job-id', 'job-kind', 'out', 'build-out', 'id',
      'approved-output-dir', 'container-output-prefix',
      'max-polls', 'poll-interval-ms', 'max-wait-ms', 'render',
    ],
    'blender-mcp': [
      'action', 'launcher', 'blender-host', 'blender-port', 'addon-container',
      'preset', 'frames', 'fps', 'width', 'height', 'degrees', 'samples',
      'blend-out', 'container-save-path', 'out', 'id',
    ],
    schema: [],
  };
  const booleanFlags = new Set(['retry-failed', 'no-render', 'render']);
  const optionalFlags = new Set([
    'copy', 'draft', 'retry-failed',
    'garment-template', 'clip', 'variants', 'hook', 'cta',
    'background', 'source', 'license', 'duration-frames', 'source-start-frame',
    'mode', 'no-render',
    'base-url', 'job-id', 'job-kind', 'build-out', 'approved-output-dir',
    'container-output-prefix', 'max-polls', 'poll-interval-ms', 'max-wait-ms', 'render',
    'launcher', 'blender-host', 'blender-port', 'addon-container',
    'preset', 'frames', 'fps', 'width', 'height', 'degrees', 'samples',
    'blend-out', 'container-save-path', 'out', 'id',
  ]);
  const requiredByCommand = {
    shop: ['action'],
    flowkit: ['action'],
    'blender-mcp': ['action'],
  };
  if (!command || command === 'help' || command === '--help') {
    console.log(usage);
  } else {
    if (!Object.hasOwn(commandOptions, command)) throw new Error(`Lệnh không hợp lệ.\n${usage}`);
    const options = Object.fromEntries(commandOptions[command].map(option => [
      option,
      { type: booleanFlags.has(option) ? 'boolean' : 'string' },
    ]));
    const { values } = parseArgs({ args, options });
    const requiredKeys = requiredByCommand[command]
      || commandOptions[command].filter(key => !optionalFlags.has(key) || ['out', 'id'].includes(key));
    for (const key of requiredKeys) {
      if (!values[key]) throw new Error(`Thiếu --${key}.\n${usage}`);
    }
    switch (command) {
      case 'validate':
        await loadManifest(values.manifest);
        console.log('Manifest và tài sản hợp lệ.');
        break;
      case 'build':
        await buildProject(values.manifest, values.out, values.copy);
        console.log(`Đã tạo composition và ZIP tại ${values.out}.`);
        break;
      case 'render':
        await renderProject(values.out);
        console.log(`Đã xuất và kiểm MP4 tại ${values.out}.`);
        break;
      case 'preview':
        await previewProject(values.out);
        break;
      case 'plan': {
        const { writePlan } = await import('./director.mjs');
        await writePlan(values.brief, values.out, values.draft);
        console.log(`Đã ghi storyboard tại ${values.out}.`);
        break;
      }
      case 'director-request': {
        const { directorRequest } = await import('./director.mjs');
        console.log(JSON.stringify(await directorRequest(values.brief), null, 2));
        break;
      }
      case 'recolor': {
        const { derivePoloColorVariant } = await import('./recolor.mjs');
        const { manifestPath } = await derivePoloColorVariant({
          masterManifestPath: values.manifest,
          color: values.color,
          outputDirectory: values.out,
        });
        console.log(`Đã tạo biến thể màu ${values.color} tại ${manifestPath}.`);
        break;
      }
      case 'qc': {
        const { checkVariants } = await import('./qc.mjs');
        await checkVariants(values.first, values.second, values.out);
        console.log(`Hai bản đạt kiểm tra khung hình tại ${values.out}.`);
        break;
      }
      case 'qc-color': {
        const { checkColorVariant } = await import('./qc.mjs');
        await checkColorVariant(values.master, values.variant, values.out);
        console.log(`Biến thể màu đạt kiểm tra mặt nạ tại ${values.out}.`);
        break;
      }
      case 'qc-character': {
        const { checkCharacterConsistency } = await import('./character-qc.mjs');
        await checkCharacterConsistency({
          specPath: values.spec,
          sheetPath: values.sheet,
          firstClipManifest: values.first,
          secondClipManifest: values.second,
          outputDirectory: values.out,
        });
        console.log(`Nhân vật đạt kiểm tra nhất quán qua 2 cảnh tại ${values.out}.`);
        break;
      }
      case 'qc-lipsync': {
        const { checkLipSyncEpisode } = await import('./lipsync-qc.mjs');
        await checkLipSyncEpisode({
          manifestPath: values.manifest,
          videoPath: values.video,
          visemesDirectory: values.visemes,
          outputDirectory: values.out,
        });
        console.log(`Khẩu hình 2D đạt kiểm tra đồng bộ thoại tại ${values.out}.`);
        break;
      }
      case 'batch': {
        const { runBatch } = await import('./batch.mjs');
        const report = await runBatch(values.spec, values.out, { retryFailed: Boolean(values['retry-failed']) });
        console.log(`Batch ${report.batchId} hoàn thành (${report.totals.completed} xuất mới/giữ lại, ${report.totals.deduplicated} chống trùng).`);
        break;
      }
      case 'ops-report': {
        const { generateOpsReport } = await import('./ops.mjs');
        const { metrics, preflightReport } = await generateOpsReport(values.outputs, values.out);
        console.log(`Đã xuất báo cáo vận hành (${metrics.totals.renderedDeliverables} bản xuất, ${preflightReport.blockedCount}/${preflightReport.evaluatedCount} cặp kênh bị chặn an toàn) tại ${values.out}.`);
        break;
      }
      case 'shop': {
        const {
          listGarmentTemplates,
          stageGarmentShopProject,
          exportGarmentShopVariants,
        } = await import('./shop-workflow.mjs');
        switch (values.action) {
          case 'templates':
            console.log(JSON.stringify(listGarmentTemplates(), null, 2));
            break;
          case 'stage': {
            const staged = await stageGarmentShopProject({
              garmentTemplate: values['garment-template'] || 'polo-vertical-9x16',
              clipPath: values.clip,
              outputDir: values.out,
              projectId: values.id || 'shop-garment-clip',
              hook: values.hook,
              cta: values.cta,
              ...(values.background ? { backgroundPath: values.background } : {}),
              ...(values.source ? { source: values.source } : {}),
              ...(values.license ? { license: values.license } : {}),
              ...(values.mode ? { mode: values.mode } : {}),
              ...(values['duration-frames'] ? { durationFrames: Number.parseInt(values['duration-frames'], 10) } : {}),
              ...(values['source-start-frame'] ? { sourceStartFrame: Number.parseInt(values['source-start-frame'], 10) } : {}),
            });
            console.log(JSON.stringify({
              manifestPath: staged.manifestPath,
              projectId: staged.manifest.projectId,
              garmentTemplate: staged.manifest.scene.garmentTemplate,
              hook: staged.manifest.scene.hook,
              cta: staged.manifest.scene.cta,
            }, null, 2));
            break;
          }
          case 'variants': {
            const result = await exportGarmentShopVariants({
              garmentTemplate: values['garment-template'] || 'polo-vertical-9x16',
              clipPath: values.clip,
              variants: values.variants,
              outputDir: values.out,
              projectId: values.id || 'shop-garment-clip',
              ...(values.background ? { backgroundPath: values.background } : {}),
              ...(values.source ? { source: values.source } : {}),
              ...(values.license ? { license: values.license } : {}),
              ...(values.mode ? { mode: values.mode } : {}),
              ...(values['duration-frames'] ? { durationFrames: Number.parseInt(values['duration-frames'], 10) } : {}),
              ...(values['source-start-frame'] ? { sourceStartFrame: Number.parseInt(values['source-start-frame'], 10) } : {}),
              renderMp4: !values['no-render'],
            });
            console.log(JSON.stringify({
              reportPath: result.reportPath,
              garmentTemplate: result.report.garmentTemplate,
              variantsCount: result.report.variants.length,
              sourceFilesUnmodified: result.report.sourceFilesUnmodified,
              invariancePassed: result.report.invariance.passed,
            }, null, 2));
            break;
          }
          default:
            throw new Error(`Hành động shop không hợp lệ: ${values.action}`);
        }
        break;
      }
      case 'flowkit': {
        const {
          checkFlowKitReadiness,
          listFlowKitJobs,
          prepareFlowKitHandoff,
          pollFlowKitJob,
          cancelFlowKitJob,
          ingestFlowKitJob,
          defaultFlowKitOutputRoot,
        } = await import('./flowkit-adapter.mjs');
        const approvedRoots = values['approved-output-dir']
          ? [values['approved-output-dir']]
          : [defaultFlowKitOutputRoot];
        const pathMappings = values['container-output-prefix']
          ? [{ fromPrefix: values['container-output-prefix'], toPrefix: approvedRoots[0] }]
          : [];
        const pollOptions = {
          ...(values['max-polls'] ? { maxPolls: Number.parseInt(values['max-polls'], 10) } : {}),
          ...(values['poll-interval-ms'] ? { pollIntervalMs: Number.parseInt(values['poll-interval-ms'], 10) } : {}),
          ...(values['max-wait-ms'] ? { maxWaitMs: Number.parseInt(values['max-wait-ms'], 10) } : {}),
        };
        switch (values.action) {
          case 'status':
            console.log(JSON.stringify(await checkFlowKitReadiness({ baseUrl: values['base-url'] }), null, 2));
            break;
          case 'list':
            console.log(JSON.stringify(await listFlowKitJobs({ baseUrl: values['base-url'] }), null, 2));
            break;
          case 'handoff':
            console.log(JSON.stringify(await prepareFlowKitHandoff({
              baseUrl: values['base-url'],
              outputPath: values.out,
              approvedRoots,
            }), null, 2));
            break;
          case 'poll':
            console.log(JSON.stringify(await pollFlowKitJob({
              baseUrl: values['base-url'],
              jobId: values['job-id'],
              jobKind: values['job-kind'] || 'auto',
              ...pollOptions,
            }), null, 2));
            break;
          case 'cancel':
            console.log(JSON.stringify(await cancelFlowKitJob({
              baseUrl: values['base-url'],
              jobId: values['job-id'],
              jobKind: values['job-kind'] || 'auto',
            }), null, 2));
            break;
          case 'resume':
            console.log(JSON.stringify(await ingestFlowKitJob({
              baseUrl: values['base-url'],
              jobId: values['job-id'],
              jobKind: values['job-kind'] || 'auto',
              outputDir: values.out,
              projectId: values.id || 'flowkit-ai-clip',
              approvedRoots,
              pathMappings,
              pollOptions,
              buildOutDir: values['build-out'],
              renderBuiltProject: Boolean(values.render),
            }), null, 2));
            break;
          default:
            throw new Error(`Hành động flowkit không hợp lệ: ${values.action}`);
        }
        break;
      }
      case 'blender-mcp': {
        const {
          resolveMcpLaunchConfig,
          inspectBlenderMcp,
          authorTurntableViaMcp,
          runBlenderMcpProductPipeline,
        } = await import('./blender-mcp-adapter.mjs');
        const launchConfig = resolveMcpLaunchConfig({
          launcher: values.launcher || 'host',
          blenderHost: values['blender-host'] || '127.0.0.1',
          blenderPort: values['blender-port'] || 9876,
          addonContainerName: values['addon-container'] || '',
        });
        const spec = {
          ...(values.preset ? { preset: values.preset } : {}),
          ...(values.frames ? { frames: Number.parseInt(values.frames, 10) } : {}),
          ...(values.fps ? { fps: Number.parseInt(values.fps, 10) } : {}),
          ...(values.width ? { width: Number.parseInt(values.width, 10) } : {}),
          ...(values.height ? { height: Number.parseInt(values.height, 10) } : {}),
          ...(values.degrees ? { degrees: Number(values.degrees) } : {}),
        };
        switch (values.action) {
          case 'inspect':
            console.log(JSON.stringify(await inspectBlenderMcp({ launchConfig }), null, 2));
            break;
          case 'author-turntable':
            console.log(JSON.stringify(await authorTurntableViaMcp({
              launchConfig,
              spec,
              blendOutPath: values['blend-out'],
              containerSavePath: values['container-save-path'] || '',
            }), null, 2));
            break;
          case 'full-pipeline':
            console.log(JSON.stringify(await runBlenderMcpProductPipeline({
              launchConfig,
              spec,
              outputDir: values.out,
              projectId: values.id || 'mcp-celadon-promo',
              samples: values.samples ? Number.parseInt(values.samples, 10) : 12,
              containerSavePath: values['container-save-path'] || '',
            }), null, 2));
            break;
          default:
            throw new Error(`Hành động blender-mcp không hợp lệ: ${values.action}`);
        }
        break;
      }
      case 'schema':
        console.log(JSON.stringify(projectJsonSchema(), null, 2));
        break;
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
