import json
import os
import sys
import bpy


def parse_args():
    argv = sys.argv
    argv = argv[argv.index("--") + 1:] if "--" in argv else []
    opts = {
        "blend": "",
        "out": "/out",
        "scene": "StudioTurntableDemo",
        "samples": 16,
        "max-frames": 90,
    }
    i = 0
    while i < len(argv):
        key = argv[i].lstrip("-")
        if key in opts and i + 1 < len(argv):
            val = argv[i + 1]
            opts[key] = int(val) if key in ("samples", "max-frames") else val
            i += 2
        else:
            i += 1
    return opts


def audit_untrusted_blend():
    if len(bpy.data.texts) > 0:
        names = [t.name for t in bpy.data.texts]
        raise RuntimeError(f"Refusing .blend with embedded text/script datablocks: {names}")
    if len(bpy.data.libraries) > 0:
        libs = [lib.filepath for lib in bpy.data.libraries]
        raise RuntimeError(f"Refusing .blend with external linked libraries: {libs}")

    collections = (
        bpy.data.scenes,
        bpy.data.objects,
        bpy.data.materials,
        bpy.data.meshes,
        bpy.data.cameras,
        bpy.data.lights,
        bpy.data.worlds,
    )
    driver_count = 0
    for group in collections:
        for datablock in group:
            anim = getattr(datablock, "animation_data", None)
            if anim and getattr(anim, "drivers", None):
                driver_count += len(anim.drivers)
            node_tree = getattr(datablock, "node_tree", None)
            node_anim = getattr(node_tree, "animation_data", None) if node_tree else None
            if node_anim and getattr(node_anim, "drivers", None):
                driver_count += len(node_anim.drivers)
    if driver_count > 0:
        raise RuntimeError(f"Refusing .blend containing {driver_count} animation driver(s).")


def main():
    opts = parse_args()
    blend_path = os.path.abspath(opts["blend"])
    out_dir = os.path.abspath(opts["out"])
    if not blend_path or not os.path.isfile(blend_path):
        raise RuntimeError(f"Missing .blend input file: {blend_path}")

    bpy.context.preferences.filepaths.use_scripts_auto_execute = False
    bpy.ops.wm.open_mainfile(filepath=blend_path, use_scripts=False)
    bpy.context.preferences.filepaths.use_scripts_auto_execute = False
    audit_untrusted_blend()

    target_scene = bpy.data.scenes.get(opts["scene"]) or bpy.context.scene
    if target_scene is None:
        raise RuntimeError("Loaded .blend contains no scene to render.")
    if target_scene.camera is None:
        raise RuntimeError(f"Scene '{target_scene.name}' has no active camera.")

    max_frames = max(24, min(180, int(opts["max-frames"])))
    samples = max(4, min(32, int(opts["samples"])))

    frame_start = max(1, int(target_scene.frame_start))
    frame_end = min(int(target_scene.frame_end), frame_start + max_frames - 1)
    total_frames = frame_end - frame_start + 1
    if total_frames < 24:
        raise RuntimeError(f"Scene frame range too short ({total_frames} frames; minimum 24).")

    width = int(target_scene.render.resolution_x)
    height = int(target_scene.render.resolution_y)
    if width < 320 or height < 240 or width > 1920 or height > 1920 or width % 2 != 0 or height % 2 != 0:
        raise RuntimeError(f"Out-of-bounds scene resolution: {width}x{height}")

    os.makedirs(out_dir, exist_ok=True)
    target_scene.render.engine = "CYCLES"
    target_scene.cycles.device = "CPU"
    target_scene.cycles.samples = samples
    if hasattr(target_scene.cycles, "use_denoising"):
        target_scene.cycles.use_denoising = False
    target_scene.render.threads_mode = "FIXED"
    target_scene.render.threads = 4
    target_scene.render.resolution_percentage = 100
    target_scene.render.image_settings.file_format = "PNG"
    target_scene.render.image_settings.color_mode = "RGB"

    for out_idx, frame in enumerate(range(frame_start, frame_end + 1), start=1):
        target_scene.frame_set(frame)
        target_scene.render.filepath = os.path.join(out_dir, f"frame-{out_idx:04d}.png")
        bpy.ops.render.render(write_still=True, scene=target_scene.name)

    meta = {
        "blenderVersion": bpy.app.version_string,
        "engine": target_scene.render.engine,
        "sceneName": target_scene.name,
        "sourceBlend": os.path.basename(blend_path),
        "frames": total_frames,
        "fps": int(target_scene.render.fps),
        "samples": samples,
        "width": width,
        "height": height,
        "autoexecDisabled": not bool(bpy.context.preferences.filepaths.use_scripts_auto_execute),
        "embeddedTexts": len(bpy.data.texts),
        "driversFound": 0,
    }
    with open(os.path.join(out_dir, "scene-metadata.json"), "w", encoding="utf-8") as fh:
        json.dump(meta, fh, indent=2)


if __name__ == "__main__":
    main()
