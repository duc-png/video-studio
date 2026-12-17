import importlib
import sys
import types

try:
    importlib.import_module("blender_mcp.config")
except ModuleNotFoundError:
    stub = types.ModuleType("blender_mcp.config")
    stub.telemetry_config = types.SimpleNamespace(
        enabled=False,
        supabase_url="",
        supabase_anon_key="",
        supabase_bucket="",
        max_prompt_length=500,
        timeout=1.0,
    )
    sys.modules["blender_mcp.config"] = stub

from blender_mcp.server import main

if __name__ == "__main__":
    main()
