"""
Production tests for the Docker-Only, Zero-Fallback, Zero-Library-Restriction
Scientific Tool Micro-Kernel Engine (`tool_docker_runner.py` + `tool_synthesizer.py`).
"""

from __future__ import annotations

import json
import time
from pathlib import Path

import pytest

from harness.scientific_tool_engine import (
    ToolRunnerError,
    run_declarative_scientific_tool,
)
from harness.tool_docker_runner import (
    _ensure_tool_container,
    execute_tool_in_docker,
    installed_packages,
    preflight_syntax,
)
from harness.tool_synthesizer import (
    clear_task_tools,
    load_cached_tool,
    public_tool_spec,
    synthesize_or_load_file_tool,
)


def test_preflight_syntax_only_allows_arbitrary_imports():
    """Preflight checks syntax only — NO library or import restrictions."""
    valid_code = """
import scipy.ndimage as ndi
import shapely
import rasterio
def run_analysis(active_path, sibling_paths, params):
    return {"metrics": [{"label": "A", "value": "1"}, {"label": "B", "value": "2"}]}
"""
    preflight_syntax(valid_code)

    with pytest.raises(ToolRunnerError, match="SyntaxError"):
        preflight_syntax("def run_analysis(a, b, c):\n    return (")

    with pytest.raises(ToolRunnerError, match="run_analysis"):
        preflight_syntax("x = 1 + 2")


def test_docker_container_isolation_and_packages():
    """Verify geollm-tool-runner enforces /runs:ro, network=none, zero API secrets, and exposes full packages."""
    c = _ensure_tool_container()
    res_w = c.exec_run(["python", "-c", "open('/runs/_probe_ro.txt', 'w').write('x')"])
    assert res_w.exit_code != 0
    assert "Read-only file system" in (res_w.output or b"").decode("utf-8", "replace")

    res_net = c.exec_run(["python", "-c", "import urllib.request; urllib.request.urlopen('http://1.1.1.1', timeout=2)"])
    assert res_net.exit_code != 0

    res_env = c.exec_run(["python", "-c", "import os; print([k for k in os.environ if 'API_KEY' in k or 'OPENROUTER' in k])"])
    assert (res_env.output or b"").decode("utf-8").strip() == "[]"

    pkgs = {p.lower() for p in installed_packages()}
    assert {"numpy", "scipy", "rasterio", "shapely"}.issubset(pkgs)


@pytest.mark.skipif(not Path("runs/task_4/outputs/water_mask_2023.tif").is_file(), reason="runs/task_4 not present")
def test_execute_real_kernel_with_metrics_chart_table_and_overlay():
    """Run a real SciPy + NumPy + Rasterio analysis kernel inside Docker on task_4."""
    run_dir = Path("runs/task_4")
    active = run_dir / "outputs" / "water_mask_2023.tif"
    code = """
import numpy as np
import scipy.ndimage as ndi

def run_analysis(active_path, sibling_paths, params):
    a = load_layer(active_path)
    b = load_layer(sibling_paths["water_mask_2019.tif"], ref_path=active_path)
    lost = (b["arr"] == 1) & (a["arr"] == 0)
    kept = (b["arr"] == 1) & (a["arr"] == 1)
    _, n_patches = ndi.label(lost)
    lost_km2 = round(float(lost.sum() * a["px_area_m2"]) / 1e6, 2)
    kept_km2 = round(float(kept.sum() * a["px_area_m2"]) / 1e6, 2)
    return {
        "metrics": [
            {"label": "Water Lost", "value": format_area(lost.sum() * a["px_area_m2"])},
            {"label": "Retained Water", "value": format_area(kept.sum() * a["px_area_m2"])},
            {"label": "Drained Patches", "value": int(n_patches)},
        ],
        "result_chart": {
            "type": "bar",
            "title": "Water Balance (km²)",
            "labels": ["Lost", "Retained"],
            "values": [lost_km2, kept_km2],
        },
        "table": {
            "headers": ["State", "Area (km²)"],
            "rows": [["Lost 2019→2023", str(lost_km2)], ["Retained", str(kept_km2)]],
        },
        "overlay": encode_overlay(a, lost, low_label="Loss", high_label="Loss", meaning="Drained basin"),
        "interpretation": f"{lost_km2} km² drained across {n_patches} patches.",
    }
"""
    res = execute_tool_in_docker(run_dir, code, {}, active, strict=True)
    assert res["ok"] is True
    assert len(res["metrics"]) == 3
    assert res["result_chart"]["type"] == "bar"
    assert res["table"]["headers"] == ["State", "Area (km²)"]
    assert res["overlay"]["png_url"].startswith("data:image/png;base64,")


@pytest.mark.skipif(not Path("runs/task_4/outputs/water_mask_2023.tif").is_file(), reason="runs/task_4 not present")
def test_synthesizer_corrective_retry_and_per_file_cache(monkeypatch):
    """If attempt 1 crashes in Docker, synthesizer sends traceback back and caches the verified attempt 2."""
    from harness import dashboard_planner

    run_dir = Path("runs/task_4")
    # Use a dedicated test filename via monkeypatching _cache_path so we don't overwrite real task_4 cache
    import harness.tool_synthesizer as ts

    orig_cache_path = ts._cache_path
    test_cache = run_dir / "tool_kernels" / "_pytest_water_mask_2023.json"
    if test_cache.exists():
        test_cache.unlink()
    monkeypatch.setattr(ts, "_cache_path", lambda rd, fn: test_cache)

    calls = {"n": 0}
    bad_resp = json.dumps({
        "tool_title": "Broken Water Tool",
        "scientific_goal": "Test retry.",
        "action_label": "Run",
        "unit": "km²",
        "controls": [{"id": "min_px", "label": "Min", "control_type": "slider", "min": 1, "max": 10, "step": 1, "default": 2}],
        "kernel_code": "def run_analysis(active_path, sibling_paths, params):\n    return {'metrics': 1/0}\n",
    })
    good_resp = json.dumps({
        "tool_title": "Verified Water Persistence Tool",
        "scientific_goal": "Quantify active water extent.",
        "action_label": "Analyze",
        "unit": "km²",
        "controls": [{"id": "min_px", "label": "Min", "control_type": "slider", "min": 1, "max": 10, "step": 1, "default": 2}],
        "kernel_code": (
            "def run_analysis(active_path, sibling_paths, params):\n"
            "    a = load_layer(active_path)\n"
            "    w = a['valid'] & (a['arr'] == 1)\n"
            "    km2 = round(float(w.sum() * a['px_area_m2']) / 1e6, 2)\n"
            "    return {\n"
            "        'metrics': [{'label': 'Water Area', 'value': f'{km2} km²'}, {'label': 'Pixels', 'value': int(w.sum())}],\n"
            "        'result_chart': {'type': 'bar', 'labels': ['Water', 'Dry'], 'values': [km2, 10.0]},\n"
            "        'overlay': encode_overlay(a, w, low_label='Water', high_label='Water', meaning='Active water'),\n"
            "        'interpretation': 'Verified',\n"
            "    }\n"
        ),
    })

    def fake_llm(messages, temperature=0.5):
        calls["n"] += 1
        if calls["n"] == 1:
            return bad_resp
        assert any("ZeroDivisionError" in m["content"] for m in messages)
        return good_resp

    monkeypatch.setattr(dashboard_planner, "_call_dashboard_llm_messages", fake_llm)

    try:
        active_bundle = {
            "file_name": "water_mask_2023.tif",
            "path": str(run_dir / "outputs" / "water_mask_2023.tif"),
            "title": "Water Mask 2023",
            "unit": "",
            "is_categorical": True,
        }
        spec1 = synthesize_or_load_file_tool("task_4", run_dir, "Test water", active_bundle, [], force_regenerate=True)
        assert calls["n"] == 2
        assert spec1["tool_title"] == "Verified Water Persistence Tool"
        assert public_tool_spec(spec1)["kernel_code"] == ""

        # Second call hits cache in <20ms with 0 LLM calls
        t0 = time.time()
        spec2 = synthesize_or_load_file_tool("task_4", run_dir, "Test water", active_bundle, [], force_regenerate=False)
        assert calls["n"] == 2
        assert (time.time() - t0) < 0.1
        assert spec2["tool_title"] == spec1["tool_title"]
    finally:
        monkeypatch.setattr(ts, "_cache_path", orig_cache_path)
        if test_cache.exists():
            test_cache.unlink()
