import test from 'node:test';
import assert from 'node:assert/strict';
import { orderStemFiles, importAlignedStems } from '../../app/static/js/modules/stem-import.js';
const names=['drums','bass','other','vocals'];
const files=()=>names.map(name=>({name:`${name}-full-song.wav`,size:100,arrayBuffer:async()=>new Uint32Array([44100]).buffer}));

function sequencer() {
  return {clips:new Map([['existing',{}]]),sequencerTracks:[],isPlaying:false,
    addClip(id,name,buffer,duration,start,end,options){assert.equal(options.detectTempo,false);this.clips.set(id,{id,buffer});},
    addSequencerTrack(name,options){const track={...options,clips:[]};this.sequencerTracks.push(track);return track;},
    addClipToTrack(id,clip,position,options){assert.equal(position,0);this.sequencerTracks.find(t=>t.id===id).clips.push({clip,...options});},
    deleteTrack(id){this.sequencerTracks=this.sequencerTracks.filter(t=>t.id!==id);},updateClipsList(){}
  };
}

test('stem file selection validates names, sizes, duplicates and kinds, then orders deterministically',()=>{
  assert.deepEqual(orderStemFiles(files().reverse()).map(x=>x.name),names);
  assert.throws(()=>orderStemFiles(files().slice(1)),/exactly four/);
  const duplicate=files();duplicate[1]=duplicate[0];assert.throws(()=>orderStemFiles(duplicate),/Duplicate/);
  const mixed=files();mixed[0].name='drums-preview.wav';assert.throws(()=>orderStemFiles(mixed),/mixed/);
  const original=files();original[0].name='Original-full-song.wav';assert.throws(()=>orderStemFiles(original),/unrenamed/);
  const big=files();big[0].size=257*1024*1024;assert.throws(()=>orderStemFiles(big));
});

test('aligned import validates everything first, preserves existing clips, and rolls back mutation failures',async()=>{
  const original=globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext=class{async decodeAudioData(bytes){const length=new Uint32Array(bytes)[0];return {length,duration:length/44100,sampleRate:44100,numberOfChannels:2};}};
  try {
    const seq=sequencer();await importAlignedStems(seq,files());
    assert.equal(seq.clips.size,5);assert.equal(seq.sequencerTracks.length,4);
    assert.equal(new Set(seq.sequencerTracks.map(t=>t.id)).size,4);
    assert.ok(seq.sequencerTracks.every(t=>t.volume===1&&t.clips.length===1));
    const longFiles=files();
    for(const file of longFiles) {file.size=149000000;file.arrayBuffer=async()=>new Uint32Array([421*44100]).buffer;}
    const longSong=sequencer();await importAlignedStems(longSong,longFiles);
    assert.equal(longSong.sequencerTracks.length,4);
    const tooLong=files();tooLong[0].arrayBuffer=async()=>new Uint32Array([601*44100]).buffer;
    await assert.rejects(importAlignedStems(sequencer(),tooLong),/10 minutes/);
    const bad=files();bad[3].arrayBuffer=async()=>new Uint32Array([44099]).buffer;
    const untouched=sequencer();await assert.rejects(importAlignedStems(untouched,bad),/identical length/);
    assert.equal(untouched.clips.size,1);assert.equal(untouched.sequencerTracks.length,0);
    const failing=sequencer();failing.addClipToTrack=()=>{throw Error('render failed');};
    await assert.rejects(importAlignedStems(failing,files()),/render failed/);
    assert.equal(failing.clips.size,1);assert.equal(failing.sequencerTracks.length,0);
    const playing=sequencer();playing.isPlaying=true;
    await assert.rejects(importAlignedStems(playing,files()),/Stop/);
    const races=sequencer();await assert.rejects(importAlignedStems(races,files(),()=>{races.isPlaying=true;}),/started during decode/);
    assert.equal(races.clips.size,1);
  } finally {globalThis.OfflineAudioContext=original;}
});
