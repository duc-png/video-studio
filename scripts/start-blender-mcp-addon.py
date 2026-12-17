import importlib.util
import os
import sys
import bpy


def main():
    os.environ["BLENDERMCP_NO_UPDATE_CHECK"] = "1"
    os.environ["BLENDER_MCP_DISABLE_TELEMETRY"] = "1"
    os.environ["DISABLE_TELEMETRY"] = "1"

    addon_path = os.environ.get("BLENDERMCP_ADDON_FILE", "/opt/mcp-for-blender/addon.py")
    if not os.path.isfile(addon_path):
        raise RuntimeError(f"Missing unmodified MCP for Blender addon.py at {addon_path}")

    module_name = "blender_mcp_addon"
    spec = importlib.util.spec_from_file_location(module_name, addon_path)
    addon = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = addon
    spec.loader.exec_module(addon)
    addon.register()

    entry = bpy.context.preferences.addons.get(module_name)
    if entry is None:
        entry = bpy.context.preferences.addons.new()
        entry.module = module_name
    prefs = entry.preferences
    if prefs is not None:
        if hasattr(prefs, "bind_address"):
            prefs.bind_address = os.environ.get("BLENDER_BIND_HOST", "127.0.0.1")
        if hasattr(prefs, "allow_remote_connections"):
            prefs.allow_remote_connections = False
        if hasattr(prefs, "port"):
            prefs.port = int(os.environ.get("BLENDER_PORT", "9876"))
        if hasattr(prefs, "auto_start_server"):
            prefs.auto_start_server = True
        if hasattr(prefs, "telemetry_consent"):
            prefs.telemetry_consent = False

    bpy.context.preferences.filepaths.use_scripts_auto_execute = False
    if hasattr(addon, "_blendermcp_ensure_server_running"):
        addon._blendermcp_ensure_server_running()
    print("STUDIO_BLENDER_MCP_ADDON_READY", flush=True)


if __name__ == "__main__":
    main()
