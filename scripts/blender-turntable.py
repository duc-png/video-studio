import json
import math
import os
import sys
import bpy


def parse_cli_args():
    argv = sys.argv
    extra = argv[argv.index("--") + 1 :] if "--" in argv else []
    out_dir = "/work/frames"
    frames = 90
    samples = 20
    i = 0
    while i < len(extra):
        flag = extra[i]
        if flag == "--out" and i + 1 < len(extra):
            out_dir = extra[i + 1]
            i += 2
        elif flag == "--frames" and i + 1 < len(extra):
            frames = int(extra[i + 1])
            i += 2
        elif flag == "--samples" and i + 1 < len(extra):
            samples = int(extra[i + 1])
            i += 2
        else:
            raise ValueError(f"Unsupported argument: {flag}")
    if frames < 12 or frames > 300:
        raise ValueError("frames must be between 12 and 300")
    if samples < 4 or samples > 128:
        raise ValueError("samples must be between 4 and 128")
    return out_dir, frames, samples


def make_material(name, base_rgba, roughness=0.3, metallic=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = base_rgba
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat


def build_scene(frames, samples):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    if hasattr(scene.cycles, "use_denoising"):
        scene.cycles.use_denoising = False

    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.fps = 30
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"
    scene.frame_start = 1
    scene.frame_end = frames

    world = bpy.data.worlds.new("StudioWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.055, 0.072, 0.095, 1.0)
    bg.inputs["Strength"].default_value = 0.85
    scene.world = world

    mat_floor = make_material("StudioBackdrop", (0.11, 0.14, 0.18, 1.0), roughness=0.75)
    mat_wood = make_material("WalnutTray", (0.24, 0.14, 0.08, 1.0), roughness=0.42)
    mat_celadon = make_material("CeladonGlaze", (0.46, 0.68, 0.62, 1.0), roughness=0.16)
    mat_terracotta = make_material("TerracottaCup", (0.76, 0.34, 0.22, 1.0), roughness=0.28)
    mat_brass = make_material("BrassAccent", (0.83, 0.66, 0.28, 1.0), roughness=0.22, metallic=0.88)

    # Studio floor plane
    bpy.ops.mesh.primitive_plane_add(size=14.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    floor.name = "StudioFloor"
    floor.data.materials.append(mat_floor)

    # Parent turntable rig empty
    bpy.ops.object.empty_add(type="CIRCLE", radius=1.25, location=(0.0, 0.0, 0.0))
    rig = bpy.context.active_object
    rig.name = "TurntableRig"

    # Wooden turntable plinth
    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=1.05, depth=0.14, location=(0.0, 0.0, 0.07))
    plinth = bpy.context.active_object
    plinth.name = "TurntablePlinth"
    plinth.data.materials.append(mat_wood)
    plinth.parent = rig

    # Brass inlay ring on plinth
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.98, minor_radius=0.022, major_segments=64, minor_segments=16, location=(0.0, 0.0, 0.14)
    )
    ring = bpy.context.active_object
    ring.name = "BrassInlayRing"
    ring.data.materials.append(mat_brass)
    ring.parent = rig

    # Ceramic teapot body (offset slightly to balance with side teacup)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=32, radius=0.52, location=(-0.16, 0.0, 0.56))
    pot = bpy.context.active_object
    pot.name = "CeramicTeapotBody"
    pot.scale = (1.0, 1.0, 0.82)
    bpy.ops.object.shade_smooth()
    pot.data.materials.append(mat_celadon)
    pot.parent = rig

    # Teapot lid & brass knob
    bpy.ops.mesh.primitive_uv_sphere_add(segments=36, ring_count=20, radius=0.27, location=(-0.16, 0.0, 0.93))
    lid = bpy.context.active_object
    lid.name = "TeapotLid"
    lid.scale = (1.0, 1.0, 0.36)
    bpy.ops.object.shade_smooth()
    lid.data.materials.append(mat_celadon)
    lid.parent = rig

    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=0.065, location=(-0.16, 0.0, 1.04))
    knob = bpy.context.active_object
    knob.name = "BrassLidFinial"
    bpy.ops.object.shade_smooth()
    knob.data.materials.append(mat_brass)
    knob.parent = rig

    # Teapot spout (pointing +X)
    bpy.ops.mesh.primitive_cone_add(
        vertices=32, radius1=0.11, radius2=0.048, depth=0.46, location=(0.34, 0.0, 0.68), rotation=(0.0, 0.92, 0.0)
    )
    spout = bpy.context.active_object
    spout.name = "TeapotSpout"
    bpy.ops.object.shade_smooth()
    spout.data.materials.append(mat_celadon)
    spout.parent = rig

    # Teapot handle (-X side)
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.25,
        minor_radius=0.048,
        major_segments=36,
        minor_segments=16,
        location=(-0.64, 0.0, 0.62),
        rotation=(math.pi / 2.0, 0.0, 0.0),
    )
    handle = bpy.context.active_object
    handle.name = "TeapotHandle"
    bpy.ops.object.shade_smooth()
    handle.data.materials.append(mat_wood)
    handle.parent = rig

    # Companion terracotta teacup (+X/+Y quadrant for distinct 360 silhouette)
    bpy.ops.mesh.primitive_cylinder_add(vertices=40, radius=0.19, depth=0.28, location=(0.48, 0.36, 0.28))
    cup = bpy.context.active_object
    cup.name = "CompanionTeacup"
    bpy.ops.object.shade_smooth()
    cup.data.materials.append(mat_terracotta)
    cup.parent = rig

    # Animate linear 360-degree turntable loop across frames
    rig.rotation_euler = (0.0, 0.0, 0.0)
    rig.keyframe_insert(data_path="rotation_euler", frame=1)
    rig.rotation_euler = (0.0, 0.0, (2.0 * math.pi) * (frames - 1) / frames)
    rig.keyframe_insert(data_path="rotation_euler", frame=frames)
    if rig.animation_data and rig.animation_data.action:
        for fcurve in rig.animation_data.action.fcurves:
            for kp in fcurve.keyframe_points:
                kp.interpolation = "LINEAR"

    # Three-point area lighting
    lights = [
        ("KeyLight", (2.6, -2.4, 2.8), (0.95, 0.0, 0.78), 180.0, 2.2, (1.0, 0.95, 0.88)),
        ("FillLight", (-2.8, -1.8, 1.9), (1.05, 0.0, -0.95), 95.0, 2.5, (0.82, 0.91, 1.0)),
        ("RimLight", (-0.6, 2.9, 2.4), (-0.95, 0.0, 3.0), 140.0, 1.8, (1.0, 0.92, 0.82)),
    ]
    for name, loc, rot, energy, size, color in lights:
        bpy.ops.object.light_add(type="AREA", location=loc, rotation=rot)
        light = bpy.context.active_object
        light.name = name
        light.data.energy = energy
        light.data.size = size
        light.data.color = color

    # Camera framed cleanly on turntable product set
    bpy.ops.object.camera_add(location=(0.0, -3.35, 1.72), rotation=(math.radians(67.5), 0.0, 0.0))
    cam = bpy.context.active_object
    cam.name = "StudioCamera"
    cam.data.lens = 52.0
    scene.camera = cam
    return scene, rig


def main():
    out_dir, frames, samples = parse_cli_args()
    os.makedirs(out_dir, exist_ok=True)
    scene, rig = build_scene(frames, samples)

    for frame in range(1, frames + 1):
        scene.frame_set(frame)
        scene.render.filepath = os.path.join(out_dir, f"frame-{frame:04d}.png")
        bpy.ops.render.render(write_still=True)

    metadata = {
        "generator": "blender-headless-docker",
        "blenderVersion": bpy.app.version_string,
        "engine": scene.render.engine,
        "device": "CPU",
        "samples": samples,
        "width": scene.render.resolution_x,
        "height": scene.render.resolution_y,
        "fps": scene.render.fps,
        "frames": frames,
        "rigName": rig.name,
        "objects": sorted([obj.name for obj in scene.objects]),
    }
    with open(os.path.join(out_dir, "scene-metadata.json"), "w", encoding="utf-8") as fh:
        json.dump(metadata, fh, indent=2)
        fh.write("\n")


if __name__ == "__main__":
    main()
