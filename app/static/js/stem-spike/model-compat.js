// Narrow graph extraction for the SHA-256-pinned model in config.js only.
// Its unrolled inverse STFT has unsupported Float64 constants and exhausts
// WASM memory even after conversion. Keep the learned waveform/spectral
// branches; reconstruct the spectral branch with a JS FFT outside ONNX.
// All retained nodes and trained initializer bytes are preserved verbatim.
// This is not a general ONNX converter. Reject changed graph contracts.
const decoder = new TextDecoder();

function readSmallVarint(bytes, cursor) {
  let value = 0, factor = 1;
  for (let i = 0; i < 5; i++) {
    if (cursor.pos >= bytes.length) throw new Error('Truncated model protobuf.');
    const b = bytes[cursor.pos++]; value += (b & 127) * factor;
    if (!(b & 128)) return value;
    factor *= 128;
  }
  throw new Error('Oversized protobuf tag/length.');
}
function varint(value) {
  const bytes = [];
  do { const b = value % 128; value = Math.floor(value / 128); bytes.push(b | (value ? 128 : 0)); } while (value);
  return Uint8Array.from(bytes);
}
function concat(parts) {
  const out = new Uint8Array(parts.reduce((size, p) => size + p.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}
function fields(bytes) {
  const result = [], cursor = { pos: 0 };
  while (cursor.pos < bytes.length) {
    const start = cursor.pos, tag = readSmallVarint(bytes, cursor), wire = tag % 8, number = Math.floor(tag / 8);
    if (!number) throw new Error('Invalid protobuf field.');
    let dataStart = cursor.pos;
    if (wire === 2) {
      const length = readSmallVarint(bytes, cursor); dataStart = cursor.pos; cursor.pos += length;
    } else if (wire === 0) {
      let ended = false;
      for (let i = 0; i < 10 && cursor.pos < bytes.length; i++) {
        if (!(bytes[cursor.pos++] & 128)) { ended = true; break; }
      }
      if (!ended) throw new Error('Invalid protobuf varint.');
    } else if (wire === 1) cursor.pos += 8;
    else if (wire === 5) cursor.pos += 4;
    else throw new Error('Unsupported protobuf wire type.');
    if (cursor.pos > bytes.length) throw new Error('Truncated model protobuf field.');
    result.push({ number, wire, data: bytes.subarray(dataStart, cursor.pos), raw: bytes.subarray(start, cursor.pos) });
  }
  return result;
}
function delimited(number, data) { return concat([varint(number * 8 + 2), varint(data.length), data]); }
function rewrite(bytes, number, visit) {
  let changed = false;
  const parts = fields(bytes).map(field => {
    if (field.number !== number || field.wire !== 2) return field.raw;
    const next = visit(field.data);
    if (next === field.data) return field.raw;
    changed = true; return delimited(number, next);
  });
  return changed ? concat(parts) : bytes;
}

export const CORE_OUTPUTS = Object.freeze({
  waveform: '/Add_4_output_0', spectrum: '/Reshape_8_output_0',
});
function strings(items, number) {
  return items.filter(f => f.number === number && f.wire === 2).map(f => decoder.decode(f.data));
}
function valueInfo(name, shape) {
  // ValueInfo.name=1,type=2 -> Type.tensor_type=1 -> TensorType.elem_type=1,shape=2.
  const dims = concat(shape.map(size => delimited(1, concat([Uint8Array.of(8), varint(size)]))));
  const tensorType = concat([Uint8Array.of(8, 1), delimited(2, dims)]);
  return concat([delimited(1, new TextEncoder().encode(name)), delimited(2, delimited(1, tensorType))]);
}
export function extractBrowserCore(buffer) {
  let keptCount = 0;
  const model = rewrite(new Uint8Array(buffer), 7, graph => {
    const items = fields(graph);
    const nodes = items.filter(f => f.number === 1 && f.wire === 2).map(field => {
      const nodeFields = fields(field.data);
      return { field, inputs: strings(nodeFields, 1), outputs: strings(nodeFields, 2) };
    });
    if (nodes.length !== 24917) throw new Error('Unexpected source model node count.');
    const needed = new Set(Object.values(CORE_OUTPUTS)), keep = new Set();
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      if (node.outputs.some(name => needed.has(name))) {
        keep.add(node.field);
        node.inputs.forEach(name => needed.add(name));
      }
    }
    keptCount = keep.size;
    if (keptCount !== 3724) throw new Error(`Unexpected core node count: ${keptCount}.`);
    const parts = items.filter(field => {
      if (field.number === 1) return keep.has(field);
      if (field.number === 12 || field.number === 13) return false; // replace outputs; no stale value_info
      if (field.number === 5 && field.wire === 2) {
        return needed.has(strings(fields(field.data), 8)[0]); // initializer name
      }
      return true;
    }).map(field => field.raw);
    parts.push(delimited(12, valueInfo(CORE_OUTPUTS.waveform, [1,4,2,343980])));
    parts.push(delimited(12, valueInfo(CORE_OUTPUTS.spectrum, [1,4,2,2,2048,336])));
    return concat(parts);
  });
  if (!keptCount) throw new Error('Model graph missing.');
  return { buffer: model.buffer, keptNodes: keptCount, repair: 'external-istft-v1' };
}
