"""Cross-platform launcher for GeoLLM (Backend + Modern Frontend).

Usage:
    python dev.py            # Starts FastAPI serving both Backend & React UI on http://127.0.0.1:8000
    python dev.py --dev      # Starts FastAPI (8000) AND Vite hot-reload dev server (5173) concurrently
"""
import os
import sys
import subprocess
import signal
import time

# Ensure UTF-8 mode
os.environ["PYTHONUTF8"] = "1"
os.environ["PYTHONIOENCODING"] = "utf-8"

ROOT = os.path.dirname(os.path.abspath(__file__))
FRONTEND_DIR = os.path.join(ROOT, "frontend")
DIST_HTML = os.path.join(ROOT, "static", "dist", "index.html")

def build_frontend_if_needed():
    if not os.path.exists(DIST_HTML):
        print("[GeoLLM] Building modern React frontend...")
        npm_cmd = "npm.cmd" if sys.platform == "win32" else "npm"
        subprocess.run([npm_cmd, "run", "build"], cwd=FRONTEND_DIR, check=True)

def free_port_8000_if_occupied():
    """On Windows, kill any orphaned python/uvicorn listener still holding port 8000 so dev.py starts cleanly."""
    if sys.platform != "win32":
        return
    try:
        out = subprocess.check_output(
            ["netstat", "-ano", "-p", "TCP"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        my_pid = os.getpid()
        killed_pids = set()
        for line in out.splitlines():
            parts = line.split()
            if len(parts) >= 5 and parts[1].endswith(":8000") and parts[3].upper() == "LISTENING":
                pid = int(parts[4])
                if pid not in (0, my_pid) and pid not in killed_pids:
                    killed_pids.add(pid)
                    subprocess.run(
                        ["taskkill", "/F", "/T", "/PID", str(pid)],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        timeout=5,
                    )
        if killed_pids:
            time.sleep(0.5)
    except Exception:
        pass


def main():
    dev_mode = "--dev" in sys.argv
    build_frontend_if_needed()
    free_port_8000_if_occupied()

    processes = []
    
    # Start Backend (FastAPI on port 8000)
    print("\n" + "="*60)
    print(" 🌍 GeoLLM — Autonomous Geospatial Workbench")
    print("="*60)
    print(" Backend + React UI: http://127.0.0.1:8000")
    if dev_mode:
        print(" Vite Hot-Reload UI: http://localhost:5173")
    print(" Press Ctrl+C to stop all services.")
    print("="*60 + "\n")

    backend_proc = subprocess.Popen(
        [
            sys.executable, "-m", "uvicorn", "web_app:app",
            "--host", "127.0.0.1", "--port", "8000",
        ],
        cwd=ROOT,
        env=os.environ,
    )
    processes.append(backend_proc)

    if dev_mode:
        npm_cmd = "npm.cmd" if sys.platform == "win32" else "npm"
        vite_proc = subprocess.Popen(
            [npm_cmd, "run", "dev"],
            cwd=FRONTEND_DIR,
            env=os.environ,
        )
        processes.append(vite_proc)

    def cleanup(*_):
        for p in processes:
            if p.poll() is None:
                if sys.platform == "win32":
                    try:
                        subprocess.run(
                            ["taskkill", "/F", "/T", "/PID", str(p.pid)],
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,
                            timeout=5,
                        )
                    except Exception:
                        p.terminate()
                else:
                    try:
                        p.terminate()
                    except Exception:
                        pass
        sys.exit(0)

    signal.signal(signal.SIGINT, cleanup)
    signal.signal(signal.SIGTERM, cleanup)

    try:
        while backend_proc.poll() is None:
            time.sleep(0.5)
    except KeyboardInterrupt:
        cleanup()

if __name__ == "__main__":
    main()

