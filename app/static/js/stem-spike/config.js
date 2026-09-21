// Experimental, fixed-contract model. No inference API or uploaded audio.
export const SAMPLE_RATE = 44100;
export const SEGMENT_FRAMES = 343980;
export const STEM_NAMES = Object.freeze(['drums', 'bass', 'other', 'vocals']);
export const MAX_FILE_BYTES = 256 * 1024 * 1024;
export const MAX_SOURCE_SECONDS = 600;
export const MODEL = Object.freeze({
  id: 'StemSplitio/htdemucs-onnx',
  revision: 'd54ed9eb60e258ea82131c6ee14578628816456a',
  file: 'htdemucs_fp16weights.onnx',
  bytes: 165612636,
  sha256: 'd05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a',
  url: 'https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/d54ed9eb60e258ea82131c6ee14578628816456a/htdemucs_fp16weights.onnx',
});
export const MODEL_CACHE = 'browser-jockey-stem-spike-v1';
export const ORT_VERSION = '1.30.0';
export const ORT_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
