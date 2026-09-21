import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareSong, validateSource, planChunks, copyChunk, createAccumulator } from '../../app/static/js/stem-spike/chunks.js';
import { SAMPLE_RATE, SEGMENT_FRAMES as N, MAX_SOURCE_SECONDS, STEM_NAMES } from '../../app/static/js/stem-spike/config.js';

test('song input duplicates mono without detaching input and rejects bad/oversized PCM', () => {
  const mono = new Float32Array([.1,.2,.3]);
  const song = prepareSong([mono], SAMPLE_RATE);
  assert.deepEqual([...song.mix], [...mono,...mono]);
  assert.equal(song.frames, 3); assert.equal(mono.byteLength, 12);
  assert.throws(() => prepareSong([mono], 48000));
  assert.throws(() => prepareSong([mono,new Float32Array(2)], SAMPLE_RATE));
  assert.throws(() => prepareSong([new Float32Array(2)], SAMPLE_RATE), /silent/);
  assert.throws(() => validateSource(new Float32Array([NaN,1]),1), /Non-finite/);
  assert.throws(() => planChunks(MAX_SOURCE_SECONDS * SAMPLE_RATE + 1));
});

test('chunk plans cover exact windows, short sources, irregular tails and the maximum length', () => {
  for (const frames of [1,N-1,N,N+1,N*2+73,MAX_SOURCE_SECONDS*SAMPLE_RATE]) {
    const chunks=planChunks(frames);
    assert.equal(chunks[0].start,0);
    assert.equal(chunks.at(-1).start+chunks.at(-1).frames,frames);
    for (let i=1;i<chunks.length;i++) {
      assert.ok(chunks[i].start>chunks[i-1].start);
      assert.ok(chunks[i].start<chunks[i-1].start+chunks[i-1].frames);
      assert.equal(chunks[i].frames,N);
    }
    assert.equal(chunks.length===1,frames<=N);
  }
});

test('normalized overlap-add preserves every sample, stereo and stem order across boundaries', () => {
  const frames=N*2+173, source=new Float32Array(frames*2);
  for(let i=0;i<frames;i++){source[i]=Math.sin(i*.037)*.3;source[frames+i]=Math.cos(i*.021)*.2;}
  const acc=createAccumulator(frames);
  for (const chunk of planChunks(frames)) {
    const pcm=copyChunk(source,frames,chunk);
    const output=Object.fromEntries(STEM_NAMES.map((name,s)=>[name,[0,1].map(c=>Float32Array.from(
      pcm.subarray(c*N,c*N+chunk.frames),x=>x*(s+1)/4))]));
    acc.add(chunk,output);
  }
  const result=acc.finish();
  for(let s=0;s<4;s++)for(let c=0;c<2;c++)for(let i=0;i<frames;i++) {
    assert.ok(Math.abs(result[STEM_NAMES[s]][c][i]-source[c*frames+i]*(s+1)/4)<1e-7);
  }
});

test('short chunk padding does not leak between channels; missing coverage is rejected', () => {
  const pcm=copyChunk(new Float32Array([1,2,3,4]),2,{start:0,frames:2});
  assert.deepEqual([...pcm.subarray(0,3)],[1,2,0]);
  assert.deepEqual([...pcm.subarray(N,N+3)],[3,4,0]);
  assert.throws(()=>createAccumulator(1).finish(),/Uncovered/);
});
