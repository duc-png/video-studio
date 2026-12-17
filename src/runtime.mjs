import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const studioRoot = fileURLToPath(new URL('../', import.meta.url));
export const openMotionRoot = join(studioRoot, '..', 'openmotion');
export const runtimeRoot = resolve(process.env.STUDIO_OPENMOTION_RUNTIME || join(studioRoot, '.runtime/openmotion'));
export const runtimeRequire = createRequire(join(runtimeRoot, 'package.json'));
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));

export function pinnedPackage(name) {
  const lock = readJson(join(openMotionRoot, 'package-lock.json'));
  const directory = join(runtimeRoot, 'node_modules', name);
  const expected = lock.packages[`node_modules/${name}`]?.version;
  const installed = join(directory, 'package.json');
  if (!expected || !existsSync(installed) || readJson(installed).version !== expected) {
    throw new Error(`Cần cài ${name}@${expected} theo lockfile của OpenMotion tại ${runtimeRoot}.`);
  }
  return directory;
}

export function renderRuntime() {
  const lock = readJson(join(openMotionRoot, 'scripts/runtime-lock.json'));
  const windows = process.platform === 'win32' && process.arch === 'x64' ? lock.targets['win-x64'] : null;
  const tools = join(studioRoot, '.runtime/tools');
  const browser = process.env.HYPERFRAMES_BROWSER_PATH || (windows && join(tools, 'browser', windows.browser.executable));
  const ffmpeg = process.env.HYPERFRAMES_FFMPEG_PATH || (windows && join(tools, 'media', windows.media.directory, 'bin', 'ffmpeg.exe'));
  const ffprobe = process.env.HYPERFRAMES_FFPROBE_PATH || (windows && join(tools, 'media', windows.media.directory, 'bin', 'ffprobe.exe'));
  if (process.versions.node !== lock.node) throw new Error(`Chạy bằng Node.js ${lock.node} từ runtime đã khóa.`);
  for (const [name, file] of Object.entries({ browser, ffmpeg, ffprobe })) {
    if (!file || !existsSync(file)) throw new Error(`Thiếu đường dẫn thực thi ${name} từ runtime đã khóa.`);
  }
  return {
    browser, ffmpeg, ffprobe,
    cli: join(pinnedPackage('hyperframes'), 'bin', 'hyperframes.mjs'),
    env: {
      ...process.env,
      HYPERFRAMES_BROWSER_PATH: browser,
      PRODUCER_HEADLESS_SHELL_PATH: browser,
      HYPERFRAMES_FFMPEG_PATH: ffmpeg,
      HYPERFRAMES_FFPROBE_PATH: ffprobe,
      HYPERFRAMES_NO_TELEMETRY: '1',
      PATH: `${dirname(ffmpeg)}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH || ''}`,
    },
  };
}

export function run(command, args, { cwd, env, capture = false } = {}) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
    let output = '';
    child.stdout?.setEncoding('utf8').on('data', chunk => { output += chunk; });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolveRun(output);
      else reject(new Error(`${command} ${args[0]} dừng với mã ${code ?? signal}.${output ? `\n${output.trim()}` : ''}`));
    });
  });
}
