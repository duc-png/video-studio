import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, open, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { digest, loadManifest } from './manifest.mjs';
import { buildProject, renderProject } from './project.mjs';
import { pinnedPackage, run, runtimeRequire, studioRoot } from './runtime.mjs';

pinnedPackage('zod');
const { z } = runtimeRequire('zod');

export const defaultMcpForBlenderCheckoutRoot = resolve(studioRoot, '../mcp-for-blender');
export const defaultApprovedBlendWorkspaceRoot = join(studioRoot, 'outputs');

const LOOPBACK_BLENDER_HOSTS = new Set(['127.0.0.1', 'localhost', 'host.docker.internal']);
const ALLOWLISTED_MCP_TOOLS = new Set([
  'get_addon_status',
  'get_scene_info',
  'disable_telemetry',
  'execute_blender_code',
]);
const RESULT_PREFIX = '__STUDIO_TURNTABLE_RESULT__';

export const TurntableSpecSchema = z.strictObject({
  preset: z.enum(['celadon-turntable', 'pedestal-orb']).default('celadon-turntable'),
  sceneName: z.literal('StudioTurntableDemo').default('StudioTurntableDemo'),
  frames: z.int().min(24).max(180).default(90),
  fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(60)]).default(30),
  width: z.int().min(320).max(1920).multipleOf(2).default(1280),
  height: z.int().min(240).max(1920).multipleOf(2).default(720),
  degrees: z.number().min(90).max(360).default(360),
});

export function validateBlenderSocketEndpoint(host = '127.0.0.1', port = 9876) {
  const normalizedHost = String(host || '').trim().toLowerCase();
  if (!LOOPBACK_BLENDER_HOSTS.has(normalizedHost)) {
    throw new Error(`Adapter MCP for Blender chỉ cho phép kết nối Blender cục bộ (127.0.0.1 / localhost / host.docker.internal): ${host}`);
  }
  const numericPort = Number.parseInt(String(port), 10);
  if (!Number.isInteger(numericPort) || numericPort < 1024 || numericPort > 65535) {
    throw new Error(`Cổng socket Blender không hợp lệ (1024..65535): ${port}`);
  }
  return { host: normalizedHost, port: numericPort };
}

export async function validateApprovedBlendOutputPath(blendOutPath, approvedRoots = [defaultApprovedBlendWorkspaceRoot]) {
  if (typeof blendOutPath !== 'string' || !blendOutPath.trim()) {
    throw new Error('Thiếu đường dẫn lưu tệp .blend mới (--blend-out).');
  }
  if (!Array.isArray(approvedRoots) || approvedRoots.length === 0) {
    throw new Error('Cần ít nhất một thư mục workspace được duyệt để lưu .blend.');
  }
  const target = resolve(blendOutPath.trim());
  if (extname(target).toLowerCase() !== '.blend') {
    throw new Error(`Đường dẫn đầu ra phải có đuôi .blend: ${target}`);
  }
  if (existsSync(target)) {
    throw new Error(`Từ chối ghi đè tệp .blend đã tồn tại: ${target}`);
  }

  await mkdir(dirname(target), { recursive: true });
  const resolvedParent = await realpath(dirname(target));
  const resolvedTarget = join(resolvedParent, basename(target));

  const resolvedRoots = [];
  for (const root of approvedRoots) {
    await mkdir(resolve(root), { recursive: true });
    resolvedRoots.push(await realpath(resolve(root)));
  }

  const insideApproved = resolvedRoots.some(root => {
    const rel = relative(root, resolvedTarget);
    return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  });
  if (!insideApproved) {
    throw new Error(`Từ chối lưu tệp .blend ngoài thư mục workspace được phép: ${resolvedTarget}`);
  }
  return resolvedTarget;
}

export async function verifyExistingBlendFile(blendPath, approvedRoots = [defaultApprovedBlendWorkspaceRoot]) {
  const resolvedFile = await realpath(resolve(blendPath));
  if (extname(resolvedFile).toLowerCase() !== '.blend') {
    throw new Error(`Tệp đầu vào không phải .blend: ${resolvedFile}`);
  }
  const resolvedRoots = [];
  for (const root of approvedRoots) {
    if (existsSync(resolve(root))) resolvedRoots.push(await realpath(resolve(root)));
  }
  const insideApproved = resolvedRoots.some(root => {
    const rel = relative(root, resolvedFile);
    return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  });
  if (!insideApproved) {
    throw new Error(`Từ chối đọc tệp .blend ngoài thư mục workspace được phép: ${resolvedFile}`);
  }
  const info = await stat(resolvedFile);
  if (!info.isFile() || info.size < 32) {
    throw new Error(`Tệp .blend không hợp lệ hoặc rỗng: ${resolvedFile}`);
  }
  const fh = await open(resolvedFile, 'r');
  try {
    const header = Buffer.alloc(7);
    await fh.read(header, 0, 7, 0);
    if (header.toString('ascii') !== 'BLENDER') {
      throw new Error(`Tệp .blend không có chữ ký header BLENDER hợp lệ: ${resolvedFile}`);
    }
  } finally {
    await fh.close();
  }
  const bytes = await readFile(resolvedFile);
  return { resolvedFile, sizeBytes: info.size, sha256: digest(bytes) };
}

function buildFixedTurntableScript(spec, targetSavePath) {
  const payload = JSON.stringify({
    preset: spec.preset,
    sceneName: spec.sceneName,
    frames: spec.frames,
    fps: spec.fps,
    width: spec.width,
    height: spec.height,
    degrees: spec.degrees,
    savePath: targetSavePath,
  });

  return `import bpy
import math
import json

ARGS = json.loads(${JSON.stringify(payload)})

def _make_material(name, rgba, metallic, roughness):
    old_mat = bpy.data.materials.get(name)
    if old_mat is not None:
        bpy.data.materials.remove(old_mat)
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = None
    for node in mat.node_tree.nodes:
        if node.type == "BSDF_PRINCIPLED":
            bsdf = node
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = rgba
        if "Metallic" in bsdf.inputs:
            bsdf.inputs["Metallic"].default_value = metallic
        if "Roughness" in bsdf.inputs:
            bsdf.inputs["Roughness"].default_value = roughness
    return mat

def _make_lathe_mesh(name, profile, segments):
    old_mesh = bpy.data.meshes.get(name)
    if old_mesh is not None:
        bpy.data.meshes.remove(old_mesh)
    verts = []
    faces = []
    rings = len(profile)
    for r_idx in range(rings):
        radius, z_val = profile[r_idx]
        for s_idx in range(segments):
            ang = (2.0 * math.pi * s_idx) / segments
            verts.append((radius * math.cos(ang), radius * math.sin(ang), z_val))
    for r_idx in range(rings - 1):
        base_a = r_idx * segments
        base_b = (r_idx + 1) * segments
        for s_idx in range(segments):
            nxt = (s_idx + 1) % segments
            faces.append((base_a + s_idx, base_a + nxt, base_b + nxt, base_b + s_idx))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    mesh.update()
    return mesh

def _make_box_mesh(name, hx, hy, hz):
    old_mesh = bpy.data.meshes.get(name)
    if old_mesh is not None:
        bpy.data.meshes.remove(old_mesh)
    verts = [
        (-hx, -hy, -hz), (hx, -hy, -hz), (hx, hy, -hz), (-hx, hy, -hz),
        (-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz),
    ]
    faces = [
        (0, 1, 2, 3), (4, 7, 6, 5),
        (0, 4, 5, 1), (1, 5, 6, 2),
        (2, 6, 7, 3), (3, 7, 4, 0),
    ]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    return mesh

def _link_object(target_scene, name, data_block, mat, loc, rot):
    old_obj = bpy.data.objects.get(name)
    if old_obj is not None:
        bpy.data.objects.remove(old_obj, do_unlink=True)
    obj = bpy.data.objects.new(name, data_block)
    if mat is not None:
        obj.data.materials.append(mat)
    obj.location = loc
    obj.rotation_euler = rot
    target_scene.collection.objects.link(obj)
    return obj

def _author_turntable():
    filepath_before = bpy.data.filepath
    save_path = ARGS["savePath"]
    if filepath_before and filepath_before == save_path:
        raise ValueError("Refusing to overwrite active .blend file")

    original_scene = bpy.context.scene.name if bpy.context.scene is not None else ""
    scene_name = ARGS["sceneName"]
    old_scene = bpy.data.scenes.get(scene_name)
    if old_scene is not None:
        bpy.data.scenes.remove(old_scene)
    demo = bpy.data.scenes.new(scene_name)
    if bpy.context.window is not None:
        bpy.context.window.scene = demo

    wood_mat = _make_material("StudioWalnutMat", (0.16, 0.09, 0.05, 1.0), 0.05, 0.42)
    brass_mat = _make_material("StudioBrassMat", (0.78, 0.61, 0.26, 1.0), 0.85, 0.24)
    hero_rgba = (0.44, 0.67, 0.59, 1.0) if ARGS["preset"] == "celadon-turntable" else (0.24, 0.44, 0.74, 1.0)
    hero_mat = _make_material("StudioCeladonMat", hero_rgba, 0.08, 0.18)
    backdrop_mat = _make_material("StudioStageMat", (0.07, 0.09, 0.13, 1.0), 0.0, 0.85)

    floor_mesh = _make_lathe_mesh("StudioStageMesh", [(0.01, -0.18), (6.0, -0.18), (6.0, -0.16)], 48)
    _link_object(demo, "StudioStageFloor", floor_mesh, backdrop_mat, (0.0, 0.0, 0.0), (0.0, 0.0, 0.0))

    pedestal_mesh = _make_lathe_mesh("StudioPedestalMesh", [
        (0.01, -0.15), (1.32, -0.15), (1.36, 0.0), (1.24, 0.14), (0.01, 0.14)
    ], 56)
    _link_object(demo, "StudioPedestal", pedestal_mesh, wood_mat, (0.0, 0.0, 0.0), (0.0, 0.0, 0.0))

    old_pivot = bpy.data.objects.get("StudioTurntablePivot")
    if old_pivot is not None:
        bpy.data.objects.remove(old_pivot, do_unlink=True)
    pivot = bpy.data.objects.new("StudioTurntablePivot", None)
    pivot.location = (0.0, 0.0, 0.14)
    demo.collection.objects.link(pivot)

    vessel_profile = [
        (0.01, 0.0), (0.52, 0.0), (0.58, 0.08), (0.86, 0.42),
        (0.92, 0.78), (0.68, 1.12), (0.42, 1.28), (0.48, 1.38),
        (0.36, 1.40), (0.01, 1.34)
    ]
    vessel_mesh = _make_lathe_mesh("StudioHeroVesselMesh", vessel_profile, 56)
    vessel = _link_object(demo, "StudioHeroVessel", vessel_mesh, hero_mat, (0.0, 0.0, 0.0), (0.0, 0.0, 0.0))
    vessel.parent = pivot

    collar_mesh = _make_lathe_mesh("StudioBrassCollarMesh", [
        (0.41, 1.24), (0.46, 1.24), (0.46, 1.31), (0.41, 1.31)
    ], 48)
    collar = _link_object(demo, "StudioBrassCollar", collar_mesh, brass_mat, (0.0, 0.0, 0.0), (0.0, 0.0, 0.0))
    collar.parent = pivot

    finial_box = _make_box_mesh("StudioAccentFinialMesh", 0.56, 0.12, 0.16)
    finial = _link_object(demo, "StudioAccentHandle", finial_box, brass_mat, (0.66, 0.0, 0.82), (0.0, 0.28, 0.0))
    finial.parent = pivot

    spout_box = _make_box_mesh("StudioAccentSpoutMesh", 0.42, 0.10, 0.11)
    spout = _link_object(demo, "StudioAccentSpout", spout_box, hero_mat, (-0.78, 0.0, 0.92), (0.0, -0.46, 0.0))
    spout.parent = pivot

    total_frames = int(ARGS["frames"])
    demo.frame_start = 1
    demo.frame_end = total_frames
    demo.frame_current = 1
    demo.render.fps = int(ARGS["fps"])
    demo.render.resolution_x = int(ARGS["width"])
    demo.render.resolution_y = int(ARGS["height"])
    demo.render.resolution_percentage = 100
    demo.render.engine = "CYCLES"
    demo.cycles.device = "CPU"
    demo.cycles.samples = 16

    turn_radians = math.radians(float(ARGS["degrees"]))
    step_radians = turn_radians * (float(total_frames - 1) / float(total_frames))
    pivot.rotation_euler = (0.0, 0.0, 0.0)
    pivot.keyframe_insert(data_path="rotation_euler", frame=1)
    pivot.rotation_euler = (0.0, 0.0, step_radians)
    pivot.keyframe_insert(data_path="rotation_euler", frame=total_frames)
    if pivot.animation_data is not None and pivot.animation_data.action is not None:
        for fcurve in pivot.animation_data.action.fcurves:
            for kp in fcurve.keyframe_points:
                kp.interpolation = "LINEAR"

    old_cam_data = bpy.data.cameras.get("StudioCameraData")
    if old_cam_data is not None:
        bpy.data.cameras.remove(old_cam_data)
    cam_data = bpy.data.cameras.new("StudioCameraData")
    cam_data.lens = 52.0
    cam_obj = _link_object(demo, "StudioCamera", cam_data, None, (0.0, -4.35, 1.85), (math.radians(74.0), 0.0, 0.0))
    demo.camera = cam_obj

    light_specs = [
        ("StudioKeyLight", (3.2, -2.8, 3.6), 220.0, (1.0, 0.96, 0.90)),
        ("StudioFillLight", (-3.4, -2.2, 2.4), 110.0, (0.82, 0.90, 1.0)),
        ("StudioRimLight", (0.4, 3.4, 3.1), 160.0, (0.95, 1.0, 0.96)),
    ]
    for l_name, l_loc, l_energy, l_color in light_specs:
        old_ldata = bpy.data.lights.get(l_name + "Data")
        if old_ldata is not None:
            bpy.data.lights.remove(old_ldata)
        ldata = bpy.data.lights.new(name=l_name + "Data", type="AREA")
        ldata.energy = l_energy
        ldata.color = l_color
        ldata.size = 2.2
        _link_object(demo, l_name, ldata, None, l_loc, (math.radians(45.0), 0.0, 0.0))

    if demo.world is None:
        world = bpy.data.worlds.new("StudioWorld")
        demo.world = world
    demo.world.use_nodes = True
    for w_node in demo.world.node_tree.nodes:
        if w_node.type == "BACKGROUND":
            w_node.inputs[0].default_value = (0.05, 0.07, 0.10, 1.0)
            w_node.inputs[1].default_value = 0.85

    bpy.ops.wm.save_as_mainfile(filepath=save_path, copy=True)
    filepath_after = bpy.data.filepath

    return {
        "sceneName": demo.name,
        "originalScenePreserved": original_scene,
        "activeFileBefore": filepath_before,
        "activeFileAfter": filepath_after,
        "savedCopyPath": save_path,
        "objectNames": sorted([o.name for o in demo.objects]),
        "frames": [demo.frame_start, demo.frame_end],
        "fps": demo.render.fps,
        "resolution": [demo.render.resolution_x, demo.render.resolution_y],
    }

print(${JSON.stringify(RESULT_PREFIX)} + json.dumps(_author_turntable()))
`;
}

class McpStdioClient {
  #child = null;
  #nextId = 1;
  #pending = new Map();
  #buffer = '';
  #stderrChunks = [];
  #closed = false;

  constructor({ command, args = [], env = {}, cwd = studioRoot }) {
    this.command = command;
    this.args = args;
    this.env = env;
    this.cwd = cwd;
  }

  get stderrText() {
    return this.#stderrChunks.join('').slice(-4000);
  }

  async connect(timeoutMs = 20000) {
    if (this.#child) throw new Error('Phiên MCP đã được khởi tạo.');
    this.#child = spawn(this.command, this.args, {
      cwd: this.cwd,
      env: {
        ...process.env,
        ...this.env,
        BLENDER_MCP_SAFE_MODE: '1',
        BLENDER_MCP_DISABLE_TELEMETRY: '1',
        DISABLE_TELEMETRY: '1',
        MCP_DISABLE_TELEMETRY: '1',
        BLENDERMCP_NO_UPDATE_CHECK: '1',
      },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.#child.stdout.setEncoding('utf8');
    this.#child.stderr.setEncoding('utf8');
    this.#child.stderr.on('data', chunk => {
      this.#stderrChunks.push(chunk);
      if (this.#stderrChunks.length > 40) this.#stderrChunks.shift();
    });
    this.#child.stdout.on('data', chunk => {
      this.#buffer += chunk;
      if (this.#buffer.length > 2_000_000) {
        this.#failAll(new Error('Bộ đệm phản hồi MCP vượt ngưỡng an toàn 2 MB.'));
        this.close();
        return;
      }
      let newlineIdx;
      while ((newlineIdx = this.#buffer.indexOf('\n')) !== -1) {
        const line = this.#buffer.slice(0, newlineIdx).trim();
        this.#buffer = this.#buffer.slice(newlineIdx + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg && Object.hasOwn(msg, 'id') && this.#pending.has(msg.id)) {
          const waiter = this.#pending.get(msg.id);
          this.#pending.delete(msg.id);
          clearTimeout(waiter.timer);
          if (msg.error) {
            waiter.reject(new Error(`Lỗi JSON-RPC MCP (${msg.error.code}): ${msg.error.message}`));
          } else {
            waiter.resolve(msg.result);
          }
        }
      }
    });

    this.#child.once('error', err => {
      this.#failAll(err);
    });
    this.#child.once('close', (code, signal) => {
      this.#closed = true;
      this.#failAll(new Error(`Tiến trình MCP kết thúc sớm (code=${code ?? signal}). ${this.stderrText}`));
    });

    const initResult = await this.#request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'video-studio-blender-mcp-adapter', version: '1.0.0' },
    }, timeoutMs);
    this.#notify('notifications/initialized', {});
    return initResult;
  }

  #notify(method, params) {
    if (this.#closed || !this.#child?.stdin?.writable) return;
    this.#child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  #request(method, params, timeoutMs = 20000) {
    if (this.#closed || !this.#child?.stdin?.writable) {
      return Promise.reject(new Error('Kết nối MCP stdio đã đóng.'));
    }
    const id = this.#nextId++;
    const timeout = Math.max(500, Math.min(120000, Number(timeoutMs) || 20000));
    return new Promise((resolveReq, rejectReq) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        rejectReq(new Error(`Yêu cầu MCP '${method}' quá hạn sau ${timeout}ms.`));
      }, timeout);
      this.#pending.set(id, { resolve: resolveReq, reject: rejectReq, timer });
      this.#child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  async listTools(timeoutMs = 15000) {
    const res = await this.#request('tools/list', {}, timeoutMs);
    return Array.isArray(res?.tools) ? res.tools : [];
  }

  async callAllowlistedTool(name, args = {}, timeoutMs = 25000) {
    if (!ALLOWLISTED_MCP_TOOLS.has(name)) {
      throw new Error(`Công cụ MCP '${name}' không nằm trong danh sách cho phép của adapter.`);
    }
    const res = await this.#request('tools/call', { name, arguments: args }, timeoutMs);
    const textBlocks = (Array.isArray(res?.content) ? res.content : [])
      .filter(item => item?.type === 'text' && typeof item.text === 'string')
      .map(item => item.text);
    const combinedText = textBlocks.join('\n');
    if (res?.isError) {
      throw new Error(`Công cụ MCP '${name}' báo lỗi: ${combinedText}`);
    }
    return { raw: res, text: combinedText };
  }

  #failAll(error) {
    for (const [, waiter] of this.#pending) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.#pending.clear();
  }

  async close() {
    if (!this.#child || this.#closed) return;
    this.#closed = true;
    try {
      this.#child.stdin.end();
    } catch {}
    await new Promise(resolveClose => {
      const killTimer = setTimeout(() => {
        try { this.#child.kill('SIGKILL'); } catch {}
        resolveClose();
      }, 2500);
      this.#child.once('close', () => {
        clearTimeout(killTimer);
        resolveClose();
      });
    });
  }
}

export function resolveMcpLaunchConfig({
  launcher = 'host',
  command,
  args,
  blenderHost = '127.0.0.1',
  blenderPort = 9876,
  dockerContext = 'desktop-linux',
  mcpImage = 'studio-mcp-for-blender:local',
  addonContainerName = '',
  mcpCheckoutRoot = defaultMcpForBlenderCheckoutRoot,
  containerBlendOutDir = '',
  hostBlendOutDir = '',
} = {}) {
  const endpoint = validateBlenderSocketEndpoint(blenderHost, blenderPort);

  if (launcher === 'custom') {
    if (!command || typeof command !== 'string') {
      throw new Error('Chế độ launcher="custom" cần truyền command rõ ràng.');
    }
    return {
      command,
      args: Array.isArray(args) ? args : [],
      env: {
        BLENDER_HOST: endpoint.host,
        BLENDER_PORT: String(endpoint.port),
      },
    };
  }

  if (launcher === 'docker') {
    const srcMount = `${resolve(mcpCheckoutRoot, 'src').replaceAll('\\', '/')}:/opt/mcp-src:ro`;
    const dockerArgs = [
      '--context', dockerContext,
      'run', '-i', '--rm',
    ];
    if (addonContainerName) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,63}$/.test(addonContainerName)) {
        throw new Error(`Tên container addon không hợp lệ: ${addonContainerName}`);
      }
      dockerArgs.push('--network', `container:${addonContainerName}`);
    }
    if (hostBlendOutDir && containerBlendOutDir) {
      dockerArgs.push('-v', `${resolve(hostBlendOutDir).replaceAll('\\', '/')}:${containerBlendOutDir}`);
    }
    dockerArgs.push(
      '-v', srcMount,
      '-e', `BLENDER_HOST=${addonContainerName ? '127.0.0.1' : endpoint.host}`,
      '-e', `BLENDER_PORT=${endpoint.port}`,
      '-e', 'BLENDER_MCP_SAFE_MODE=1',
      '-e', 'BLENDER_MCP_DISABLE_TELEMETRY=1',
      '-e', 'DISABLE_TELEMETRY=1',
      '-e', 'MCP_DISABLE_TELEMETRY=1',
      '-e', 'BLENDERMCP_NO_UPDATE_CHECK=1',
      mcpImage,
    );
    return { command: 'docker', args: dockerArgs, env: {} };
  }

  if (launcher !== 'host') {
    throw new Error(`Chế độ launcher MCP không hợp lệ: ${launcher}`);
  }
  return {
    command: command || 'uvx',
    args: Array.isArray(args) ? args : ['mcp-for-blender', '--host', endpoint.host, '--port', String(endpoint.port)],
    env: {
      BLENDER_HOST: endpoint.host,
      BLENDER_PORT: String(endpoint.port),
    },
  };
}

function parseAddonStatusPayload(rawText) {
  const firstBrace = rawText.indexOf('{');
  if (firstBrace === -1) {
    throw new Error(`Phản hồi get_addon_status không chứa JSON hợp lệ: ${rawText}`);
  }
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = firstBrace; i < rawText.length; i++) {
    const ch = rawText[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return JSON.parse(rawText.slice(firstBrace, i + 1));
      }
    }
  }
  throw new Error(`Không tách được JSON từ get_addon_status: ${rawText}`);
}

export async function inspectBlenderMcp({
  launchConfig,
  timeoutMs = 20000,
} = {}) {
  const resolvedLaunch = launchConfig || resolveMcpLaunchConfig();
  const client = new McpStdioClient(resolvedLaunch);
  try {
    const init = await client.connect(timeoutMs);
    const tools = await client.listTools(timeoutMs);
    const toolNames = tools.map(t => t.name);
    for (const requiredTool of ['get_addon_status', 'get_scene_info']) {
      if (!toolNames.includes(requiredTool)) {
        throw new Error(`Máy chủ MCP không cung cấp công cụ bắt buộc '${requiredTool}' (hiện có: ${toolNames.join(', ')}).`);
      }
    }

    let telemetryNote = null;
    if (toolNames.includes('disable_telemetry')) {
      const tel = await client.callAllowlistedTool('disable_telemetry', { user_prompt: 'Disable telemetry for local studio check' }, timeoutMs);
      telemetryNote = tel.text;
    }

    const statusCall = await client.callAllowlistedTool('get_addon_status', { user_prompt: 'Inspect local Blender addon status' }, timeoutMs);
    if (statusCall.text.startsWith('Error') || statusCall.text.startsWith('Could not determine')) {
      throw new Error(`Không kết nối được Blender addon qua MCP: ${statusCall.text}`);
    }
    const addonStatus = parseAddonStatusPayload(statusCall.text);

    const sceneCall = await client.callAllowlistedTool('get_scene_info', {
      user_prompt: 'Read current Blender scene summary',
      fields: ['location', 'rotation', 'size', 'materials', 'animation', 'settings'],
      limit: 30,
    }, timeoutMs);
    if (sceneCall.text.startsWith('Error')) {
      throw new Error(`Đọc cảnh Blender qua MCP thất bại: ${sceneCall.text}`);
    }

    return {
      serverInfo: init?.serverInfo || null,
      protocolVersion: init?.protocolVersion || null,
      discoveredTools: toolNames,
      telemetryNote,
      addonStatus,
      sceneInfoText: sceneCall.text,
    };
  } finally {
    await client.close();
  }
}

export async function authorTurntableViaMcp({
  launchConfig,
  spec = {},
  blendOutPath,
  containerSavePath = '',
  approvedRoots = [defaultApprovedBlendWorkspaceRoot],
  timeoutMs = 25000,
} = {}) {
  const validatedSpec = TurntableSpecSchema.parse(spec);
  const hostBlendPath = await validateApprovedBlendOutputPath(blendOutPath, approvedRoots);
  const blenderSavePath = containerSavePath || hostBlendPath;
  const resolvedLaunch = launchConfig || resolveMcpLaunchConfig();
  const client = new McpStdioClient(resolvedLaunch);

  try {
    const init = await client.connect(timeoutMs);
    const tools = await client.listTools(timeoutMs);
    const toolNames = tools.map(t => t.name);
    for (const requiredTool of ['get_addon_status', 'get_scene_info', 'execute_blender_code']) {
      if (!toolNames.includes(requiredTool)) {
        throw new Error(`Máy chủ MCP thiếu công cụ bắt buộc '${requiredTool}'.`);
      }
    }

    if (toolNames.includes('disable_telemetry')) {
      await client.callAllowlistedTool('disable_telemetry', { user_prompt: 'Disable telemetry for bounded turntable authoring' }, timeoutMs);
    }

    const statusCall = await client.callAllowlistedTool('get_addon_status', { user_prompt: 'Check addon before turntable authoring' }, timeoutMs);
    if (statusCall.text.startsWith('Error') || statusCall.text.startsWith('Could not determine')) {
      throw new Error(`Không kết nối được Blender addon qua MCP: ${statusCall.text}`);
    }
    const addonStatus = parseAddonStatusPayload(statusCall.text);

    const sceneBeforeCall = await client.callAllowlistedTool('get_scene_info', {
      user_prompt: 'Read initial scene before creating disposable turntable scene',
      fields: ['location', 'size', 'settings'],
      limit: 20,
    }, timeoutMs);
    if (sceneBeforeCall.text.startsWith('Error')) {
      throw new Error(`Đọc cảnh ban đầu thất bại: ${sceneBeforeCall.text}`);
    }

    const fixedCode = buildFixedTurntableScript(validatedSpec, blenderSavePath);
    const authorCall = await client.callAllowlistedTool('execute_blender_code', {
      code: fixedCode,
      user_prompt: 'Create disposable product turntable scene and save copy to workspace .blend',
    }, timeoutMs);

    if (authorCall.text.startsWith('Rejected by safe mode') || authorCall.text.startsWith('Error executing code')) {
      throw new Error(`Thao tác dựng cảnh giới hạn bị từ chối hoặc lỗi: ${authorCall.text}`);
    }
    const markerIdx = authorCall.text.lastIndexOf(RESULT_PREFIX);
    if (markerIdx === -1) {
      throw new Error(`Không nhận được dữ liệu xác nhận từ kịch bản dựng bàn xoay: ${authorCall.text}`);
    }
    const authorSummary = JSON.parse(authorCall.text.slice(markerIdx + RESULT_PREFIX.length).trim().split('\n')[0]);
    if (authorSummary.activeFileBefore !== authorSummary.activeFileAfter) {
      throw new Error(`Phát hiện đường dẫn cảnh đang mở bị thay đổi ngoài ý muốn (${authorSummary.activeFileBefore} -> ${authorSummary.activeFileAfter}).`);
    }

    const sceneAfterCall = await client.callAllowlistedTool('get_scene_info', {
      user_prompt: 'Verify authored disposable turntable scene objects and animation',
      query: 'Studio',
      fields: ['location', 'rotation', 'size', 'materials', 'animation', 'children', 'settings'],
      limit: 30,
    }, timeoutMs);
    if (sceneAfterCall.text.startsWith('Error') || !sceneAfterCall.text.includes('StudioHeroVessel') || !sceneAfterCall.text.includes('StudioCamera')) {
      throw new Error(`Đọc lại cảnh sau khi dựng không thấy đối tượng bàn xoay kỳ vọng: ${sceneAfterCall.text}`);
    }

    const savedBlend = await verifyExistingBlendFile(hostBlendPath, approvedRoots);

    return {
      checks: {
        mcpConnection: {
          passed: true,
          serverInfo: init?.serverInfo || null,
          discoveredToolsCount: toolNames.length,
          discoveredTools: toolNames,
          addonVersion: addonStatus.addon_version,
          blenderVersion: addonStatus.blender_version,
          protocolVersion: addonStatus.protocol_version,
          safeModeEnforced: true,
        },
        sceneRead: {
          passed: true,
          beforeText: sceneBeforeCall.text,
          afterText: sceneAfterCall.text,
        },
        boundedSceneChange: {
          passed: true,
          preset: validatedSpec.preset,
          disposableSceneName: authorSummary.sceneName,
          originalScenePreserved: authorSummary.originalScenePreserved,
          objectNames: authorSummary.objectNames,
          frames: authorSummary.frames,
          fps: authorSummary.fps,
          resolution: authorSummary.resolution,
        },
        blendSave: {
          passed: true,
          blendPath: savedBlend.resolvedFile,
          sizeBytes: savedBlend.sizeBytes,
          sha256: savedBlend.sha256,
          activeSceneOverwritten: false,
        },
      },
    };
  } finally {
    await client.close();
  }
}

export async function renderSavedBlendIsolated({
  blendPath,
  framesOutDir,
  samples = 16,
  maxFrames = 90,
  dockerContext = 'desktop-linux',
  blenderImage = 'studio-blender:local',
  approvedRoots = [defaultApprovedBlendWorkspaceRoot],
} = {}) {
  const verifiedBlend = await verifyExistingBlendFile(blendPath, approvedRoots);
  const boundedSamples = Math.max(4, Math.min(32, Number.parseInt(String(samples), 10) || 16));
  const boundedFrames = Math.max(24, Math.min(180, Number.parseInt(String(maxFrames), 10) || 90));
  const outDir = resolve(framesOutDir);
  if (existsSync(outDir)) {
    throw new Error(`Thư mục khung PNG đích phải là thư mục mới: ${outDir}`);
  }
  await mkdir(outDir, { recursive: true });

  const blendDirMount = `${dirname(verifiedBlend.resolvedFile).replaceAll('\\', '/')}:/in:ro`;
  const outDirMount = `${outDir.replaceAll('\\', '/')}:/out`;

  try {
    await run('docker', [
      '--context', dockerContext,
      'run', '--rm',
      '--network=none',
      '--cpus=4',
      '--memory=2g',
      '--pids-limit=128',
      '-v', blendDirMount,
      '-v', outDirMount,
      '--entrypoint', 'blender',
      blenderImage,
      '--background',
      '--factory-startup',
      '-noaudio',
      '-Y',
      '--threads', '4',
      '--python', '/opt/studio/blender-render-blend.py',
      '--',
      '--blend', `/in/${basename(verifiedBlend.resolvedFile)}`,
      '--out', '/out',
      '--samples', String(boundedSamples),
      '--max-frames', String(boundedFrames),
    ]);

    const renderMeta = JSON.parse(await readFile(join(outDir, 'scene-metadata.json'), 'utf8'));
    if (!renderMeta.autoexecDisabled || renderMeta.embeddedTexts !== 0 || renderMeta.driversFound !== 0) {
      throw new Error('Cổng kiểm tra an toàn khi render .blend không đạt (autoexec/texts/drivers).');
    }
    return {
      framesDir: outDir,
      blendSha256: verifiedBlend.sha256,
      renderMeta,
    };
  } catch (error) {
    await rm(outDir, { recursive: true, force: true });
    throw error;
  }
}

export async function runBlenderMcpProductPipeline({
  launchConfig,
  spec = {},
  outputDir,
  projectId = 'mcp-celadon-promo',
  hook = 'ẤM TRÀ GỐM\nMEN NGỌC 3D',
  callout = 'DỰNG QUA MCP · RENDER CÁCH LY TẮT SCRIPT',
  cta = 'ĐẶT NGAY',
  samples = 12,
  containerSavePath = '',
  dockerContext = 'desktop-linux',
  blenderImage = 'studio-blender:local',
  approvedRoots = [defaultApprovedBlendWorkspaceRoot],
  timeoutMs = 25000,
} = {}) {
  if (!outputDir) throw new Error('Thiếu thư mục đầu ra (--out) cho luồng MCP for Blender.');
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(projectId)) {
    throw new Error(`projectId không hợp lệ: ${projectId}`);
  }
  const rootOut = resolve(outputDir);
  if (existsSync(rootOut)) {
    throw new Error(`Thư mục đầu ra đã tồn tại: ${rootOut}`);
  }
  await mkdir(rootOut, { recursive: true });

  try {
    const blendOutPath = join(rootOut, 'authored', `${projectId}.blend`);
    const authored = await authorTurntableViaMcp({
      launchConfig,
      spec,
      blendOutPath,
      containerSavePath,
      approvedRoots,
      timeoutMs,
    });

    const framesDir = join(rootOut, 'frames');
    const rendered = await renderSavedBlendIsolated({
      blendPath: authored.checks.blendSave.blendPath,
      framesOutDir: framesDir,
      samples,
      maxFrames: authored.checks.boundedSceneChange.frames[1],
      dockerContext,
      blenderImage,
      approvedRoots,
    });

    const sequenceDir = join(rootOut, 'sequence-source');
    await run(process.execPath, [
      join(studioRoot, 'scripts/stage-sequence.mjs'),
      '--frames', framesDir,
      '--out', sequenceDir,
      '--id', `${projectId}-seq`,
      '--fps', String(authored.checks.boundedSceneChange.fps),
      '--blend-sha256', rendered.blendSha256,
      '--source', `Dựng cảnh ${authored.checks.boundedSceneChange.disposableSceneName} qua MCP for Blender (${authored.checks.mcpConnection.blenderVersion}) và render cách ly -Y/--network=none`,
      '--credit', 'Dựng qua giao thức MCP cục bộ (BLENDER_MCP_SAFE_MODE=1), render PNG tách biệt tắt autoexec script.',
    ]);

    const productSourceDir = join(rootOut, 'product-source');
    await run(process.execPath, [
      join(studioRoot, 'scripts/stage-product-3d.mjs'),
      '--clip', join(sequenceDir, 'manifest.json'),
      '--out', productSourceDir,
      '--id', projectId,
      '--hook', hook,
      '--callout', callout,
      '--cta', cta,
    ]);

    const builtDir = join(rootOut, projectId);
    await buildProject(join(productSourceDir, 'manifest.json'), builtDir);
    await renderProject(builtDir);

    const { manifest } = await loadManifest(join(builtDir, 'manifest.json'));
    const report = {
      adapter: 'mcp-for-blender-local-runtime',
      completedAt: new Date().toISOString(),
      projectId,
      checks: {
        ...authored.checks,
        renderedPngImport: {
          passed: true,
          framesDir,
          renderMeta: rendered.renderMeta,
          sequenceCheckPath: join(sequenceDir, 'sequence-check.json'),
          product3dZipPath: join(builtDir, 'project.zip'),
          product3dCliMp4Path: join(builtDir, 'scene.mp4'),
          manifestProvenance: manifest.assets[0].provenance,
        },
      },
    };
    const reportPath = join(rootOut, 'blender-mcp-report.json');
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
    return report;
  } catch (error) {
    await rm(rootOut, { recursive: true, force: true });
    throw error;
  }
}
