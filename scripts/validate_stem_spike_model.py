#!/usr/bin/env python3
"""Opt-in native/model-boundary validation; downloads nothing.

uv run --no-project --with onnx --with onnxruntime python \
  scripts/validate_stem_spike_model.py /path/to/htdemucs_fp16weights.onnx

Requires ~1+ GB RAM. Writes evidence to --output (default /tmp/stem-spike-validation).
Not part of normal CI. A synthetic signal checks parity, not instrument isolation.
"""
import argparse
import gc
import hashlib
import json
from pathlib import Path
import subprocess
import time

import numpy as np
import onnx
import onnxruntime as ort

ROOT = Path(__file__).resolve().parents[1]
SHA = "d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a"
CORE_SHA = "1dabd8d94bcda5cd6caa0a4ceb8e9a7c11745d82b2023f0f6d673d9af1e501aa"
N = 343980


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path)
    parser.add_argument("--output", type=Path, default=Path("/tmp/stem-spike-validation"))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    if hashlib.sha256(args.model.read_bytes()).hexdigest() != SHA:
        raise SystemExit("Model SHA-256 mismatch; use the pinned original export.")
    subprocess.run(["node", "--input-type=module", "-e", """
import fs from 'node:fs';
import { extractBrowserCore } from './app/static/js/stem-spike/model-compat.js';
const data = fs.readFileSync(process.argv[1]);
const core = extractBrowserCore(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
fs.writeFileSync(process.argv[2], new Uint8Array(core.buffer));
""", str(args.model.resolve()), str((args.output / "core.onnx").resolve())], cwd=ROOT, check=True)
    core_path = args.output / "core.onnx"
    if hashlib.sha256(core_path.read_bytes()).hexdigest() != CORE_SHA:
        raise SystemExit("Extracted core checksum changed. Inspect extraction before use.")
    onnx.checker.check_model(str(core_path))
    # Matches the opt-in Playwright fixture, including the short clip's zero padding.
    t = np.arange(44100) / 44100
    mix = np.zeros((1, 2, N), dtype=np.float32)
    mix[0, 0, :44100] = 0.15 * np.sin(2 * np.pi * 220 * t)
    mix[0, 1, :44100] = 0.10 * np.sin(2 * np.pi * 440 * t)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    start = time.monotonic()
    session = ort.InferenceSession(str(args.model), sess_options=options, providers=["CPUExecutionProvider"])
    reference = session.run(["stems"], {"mix": mix})[0]
    del session
    gc.collect()
    session = ort.InferenceSession(str(core_path), sess_options=options, providers=["CPUExecutionProvider"])
    wave, spec = session.run(["/Add_4_output_0", "/Reshape_8_output_0"], {"mix": mix})
    wave.tofile(args.output / "wave.f32")
    spec.tofile(args.output / "spec.f32")
    del session
    gc.collect()
    subprocess.run(["node", "--input-type=module", "-e", """
import fs from 'node:fs';
import { combineHybridOutputs } from './app/static/js/stem-spike/synthesis.js';
const dir = process.argv[1];
const read = name => { const b = fs.readFileSync(`${dir}/${name}.f32`); return new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)); };
const result = combineHybridOutputs({type:'float32',dims:[1,4,2,343980],data:read('wave')},
 {type:'float32',dims:[1,4,2,2,2048,336],data:read('spec')});
fs.writeFileSync(`${dir}/synthesis.f32`,new Uint8Array(result.data.buffer));
""", str(args.output.resolve())], cwd=ROOT, check=True)
    actual = np.fromfile(args.output / "synthesis.f32", np.float32).reshape(reference.shape)
    error = actual.astype(float) - reference
    metrics = {
        "modelSha256": SHA, "coreSha256": CORE_SHA,
        "nativeRuntime": ort.__version__, "signal": "1 second stereo 220/440 Hz, zero-padded to 7.8 seconds",
        "maximumAbsoluteDifference": float(np.max(np.abs(error))),
        "relativeRmsDb": float(10 * np.log10(np.mean(error ** 2) / np.mean(reference.astype(float) ** 2))),
        "seconds": time.monotonic() - start,
        "scope": "Original ONNX vs extracted neural graph plus JavaScript inverse FFT; not perceptual quality",
    }
    (args.output / "parity.json").write_text(json.dumps(metrics, indent=2) + "\n")
    # Flat [stem, channel, frame] for optional end-to-end browser comparison.
    reference[0, :, :, :44100].copy().tofile(args.output / "preview-reference.f32")
    print(json.dumps(metrics, indent=2))
    if metrics["maximumAbsoluteDifference"] > 1e-3:
        raise SystemExit("Synthesis parity tolerance exceeded.")


if __name__ == "__main__":
    main()
