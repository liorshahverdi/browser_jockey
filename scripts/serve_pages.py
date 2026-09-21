#!/usr/bin/env python3
"""Serve the built site under /browser_jockey/ to match GitHub Pages."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import os
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
PORT = int(os.environ.get("PAGES_TEST_PORT", "4173"))
SITE_ROOT = ROOT / ".ci-site" / str(PORT)
PROJECT_ROOT = SITE_ROOT / "browser_jockey"

subprocess.run([sys.executable, str(ROOT / "scripts" / "build_static.py")], check=True)
if SITE_ROOT.exists():
    shutil.rmtree(SITE_ROOT)
PROJECT_ROOT.parent.mkdir(parents=True)
shutil.copytree(ROOT / "dist", PROJECT_ROOT)

handler = partial(SimpleHTTPRequestHandler, directory=SITE_ROOT)
server = ThreadingHTTPServer(("127.0.0.1", PORT), handler)
print(f"Serving http://127.0.0.1:{PORT}/browser_jockey/", flush=True)
server.serve_forever()
