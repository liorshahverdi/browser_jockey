import { test, expect } from '@playwright/test';
import { readFile, open } from 'node:fs/promises';
import path from 'node:path';
import { encodeFloatWav } from '../../app/static/js/stem-spike/audio.js';

test('real full-song WAV downloads import at their complete duration', async ({ page }, testInfo) => {
  test.skip(!process.env.STEM_SPIKE_IMPORT_DIR, 'Large local-file import is opt-in.');
  test.setTimeout(180_000);
  const files = ['drums','bass','other','vocals'].map(name => path.join(process.env.STEM_SPIKE_IMPORT_DIR, `${name}-full-song.wav`));
  const file = await open(files[0]);
  let frames;
  try {
    const header = Buffer.alloc(44); await file.read(header, 0, 44, 0);
    expect(header.toString('ascii', 36, 40)).toBe('data');
    expect(header.readUInt32LE(24)).toBe(44100);
    frames = header.readUInt32LE(40) / 8;
  } finally { await file.close(); }
  await page.goto('/browser_jockey/?stems=1');
  await page.locator('[data-tab="sequencer"]').click();
  await page.locator('#sequencerStemUpload').setInputFiles(files);
  await expect(page.locator('#sequencerStemStatus')).toContainText('Four aligned stem lanes added', { timeout: 120_000 });
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#exportProjectBtn').click();
  const project = JSON.parse(await readFile(await (await downloadPromise).path(), 'utf8'));
  const clips = project.clips.filter(clip => clip.id.startsWith('stems-'));
  expect(clips).toHaveLength(4);
  for (const clip of clips) expect(clip.duration).toBeCloseTo(frames / 44100, 6);
  const tracks = project.tracks.filter(track => track.id.startsWith('stems-'));
  expect(tracks).toHaveLength(4);
  expect(tracks.every(track => track.clips.length === 1 && track.clips[0].startBar === 0)).toBe(true);
  await testInfo.attach('full-song-import', { body: JSON.stringify({ frames, duration: frames / 44100, lanes: tracks.length }), contentType: 'application/json' });
});

function stems(mismatch = false) {
  return ['drums','bass','other','vocals'].map((name,i) => {
    const frames=mismatch&&i===3?22050:44100;
    const channel=Float32Array.from({length:frames},(_,j)=>.05*Math.sin(2*Math.PI*(i+1)*110*j/44100));
    return {name:`${name}-full-song.wav`,mimeType:'audio/wav',buffer:Buffer.from(encodeFloatWav([channel,channel]))};
  });
}

test('four downloaded stems import atomically as aligned unity-gain lanes and serialize placements',async({page})=>{
  await page.goto('/browser_jockey/?stems=1');
  await page.locator('[data-tab="sequencer"]').click();
  const tracks=page.locator('.sequencer-track');
  const before=await tracks.count();
  await page.locator('#sequencerStemUpload').setInputFiles(stems(true));
  await expect(page.locator('#sequencerStemStatus')).toContainText('identical length');
  await expect(tracks).toHaveCount(before);
  await page.locator('#sequencerStemUpload').setInputFiles(stems());
  await expect(page.locator('#sequencerStemStatus')).toContainText('Four aligned stem lanes added');
  await expect(tracks).toHaveCount(before+4);
  const placed=page.locator('.sequencer-track[data-track-id^="stems-"]');
  await expect(placed.locator('.timeline-clip')).toHaveCount(4);
  for(let i=0;i<4;i++) {
    await expect(placed.nth(i).locator('.timeline-clip')).toHaveCSS('left','0px');
    await expect(placed.nth(i).locator('.track-volume-slider')).toHaveValue('100');
  }
  const downloadPromise=page.waitForEvent('download');
  await page.locator('#exportProjectBtn').click();
  const download=await downloadPromise;
  const project=JSON.parse(await readFile(await download.path(),'utf8'));
  const stemTracks=project.tracks.filter(t=>t.id.startsWith('stems-'));
  expect(stemTracks).toHaveLength(4);
  expect(stemTracks.every(t=>t.volume===1&&t.clips.length===1&&t.clips[0].startBar===0)).toBe(true);
  expect(project.clips.filter(c=>c.id.startsWith('stems-')).every(c=>c.detectedBPM===0&&c.appliedStretchRatio===1)).toBe(true);
});
