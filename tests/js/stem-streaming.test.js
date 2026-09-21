import test from 'node:test';
import assert from 'node:assert/strict';
import { SEGMENT_FRAMES as N, STEM_NAMES, SAMPLE_RATE, MAX_SOURCE_SECONDS } from '../../app/static/js/stem-spike/config.js';
import { planChunks, copyChunk, createAccumulator } from '../../app/static/js/stem-spike/chunks.js';
import { measureSeparation } from '../../app/static/js/stem-spike/audio.js';
import { createRollingAccumulator, createStreamingExport } from '../../app/static/js/stem-spike/streaming-export.js';

function predictions(pcm, count) {
  return Object.fromEntries(STEM_NAMES.map((name,s)=>[name,[0,1].map(c=>Float32Array.from(pcm.subarray(c*N,c*N+count),v=>v*(s+1)/10))]));
}

test('rolling WAV assembly matches whole-buffer reference across overlap, tail and stereo channels',async()=>{
  const frames=N*2+73, source=new Float32Array(frames*2);
  for(let i=0;i<frames;i++){source[i]=Math.sin(i*.025)*.3;source[frames+i]=Math.cos(i*.032)*.2;}
  const reference=createAccumulator(frames), streaming=createStreamingExport(source,frames);
  for(const chunk of planChunks(frames)) {
    const output=predictions(copyChunk(source,frames,chunk),chunk.frames);
    reference.add(chunk,output);streaming.add(chunk,output);
  }
  const expected=reference.finish(), {wavs,metrics}=streaming.finish();
  for(const name of ['Original',...STEM_NAMES]) {
    const bytes=await wavs[name].arrayBuffer(), view=new DataView(bytes);
    assert.equal(wavs[name].type,'audio/wav');assert.equal(bytes.byteLength,44+frames*8);
    assert.equal(view.getUint32(4,true),bytes.byteLength-8);
    assert.equal(view.getUint32(40,true),frames*8);
    assert.equal(view.getUint32(24,true),SAMPLE_RATE);
    for(let i=0;i<frames;i++)for(let c=0;c<2;c++) {
      const value=name==='Original'?source[c*frames+i]:expected[name][c][i];
      assert.equal(view.getFloat32(44+(i*2+c)*4,true),value);
    }
  }
  const expectedMetrics=measureSeparation(expected,source,frames,frames);
  for(const name of STEM_NAMES) {
    assert.equal(metrics.levels[name].peak,expectedMetrics.levels[name].peak);
    assert.ok(Math.abs(metrics.levels[name].rms-expectedMetrics.levels[name].rms)<1e-10);
  }
  assert.ok(Math.abs(metrics.relativeResidualDb-expectedMetrics.relativeResidualDb)<1e-8);
});

test('rolling buffer has fixed window capacity for long songs and rejects gaps/duplicates/incomplete output',()=>{
  const rolling=createRollingAccumulator(SAMPLE_RATE*MAX_SOURCE_SECONDS,()=>{});
  assert.equal(rolling.workingFrames,N);
  const output=predictions(new Float32Array(N*2),N);
  rolling.add({start:0,frames:N},output);
  assert.throws(()=>rolling.add({start:0,frames:N},output),/order/);
  assert.throws(()=>rolling.add({start:N+1,frames:N},output),/order/);
  assert.throws(()=>rolling.finish(),/Incomplete/);
});

test('short streaming output trims padding and snapshots flushed samples into immutable WAVs',async()=>{
  const source=new Float32Array([.25,.5,-.25,-.5]);
  const exporter=createStreamingExport(source,2);
  const pcm=copyChunk(source,2,{start:0,frames:2});
  const predicted=predictions(pcm,2);
  exporter.add({start:0,frames:2},predicted);
  const {wavs}=exporter.finish();
  const view=new DataView(await wavs.Original.arrayBuffer());
  assert.equal(view.byteLength,60);
  assert.deepEqual([44,48,52,56].map(i=>view.getFloat32(i,true)),[.25,-.25,.5,-.5]);
  assert.throws(()=>exporter.finish(),/finished/);
});
