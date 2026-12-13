import { test, expect } from '@playwright/test';

test('native camera attenuation is smoothed and reset preserves manual solo/gain', async ({ page }) => {
    await page.goto('/browser_jockey/');
    const result = await page.evaluate(async () => {
        const { StemDeckTransport } = await import('/browser_jockey/app/static/js/modules/stem-deck-transport.js');
        const context = new OfflineAudioContext(2, 22050, 44100);
        const buffers = Object.fromEntries(['original', 'drums', 'bass', 'other', 'vocals'].map(name => {
            const buffer = context.createBuffer(2, 22050, 44100);
            for (let c = 0; c < 2; c++) buffer.getChannelData(c).fill(name === 'original' ? .4 : .1);
            return [name, buffer];
        }));
        const deck = new StemDeckTransport(context, buffers, context.destination);
        deck.setMode('stems'); deck.setStem('bass', { gain: .5, solo: true });
        deck.setCameraMix({ bass: .2 }, .01); deck.play(0);
        const reset = context.suspend(.25).then(async () => { deck.setCameraMix({}, .01); await context.resume(); });
        const rendered = await context.startRendering(); await reset;
        const pcm = rendered.getChannelData(0);
        let largestStep = 0;
        for (let i = 1; i < pcm.length; i++) largestStep = Math.max(largestStep, Math.abs(pcm[i] - pcm[i - 1]));
        const result = { initial: pcm[0], attenuated: pcm[10000], restored: pcm[21000], largestStep, manual: deck.levels.bass };
        deck.destroy(); return result;
    });
    expect(result.initial).toBeCloseTo(.05, 5);
    expect(result.attenuated).toBeCloseTo(.01, 5);
    expect(result.restored).toBeCloseTo(.05, 5);
    expect(result.largestStep).toBeLessThan(.001);
    expect(result.manual).toEqual({ gain: .5, muted: false, solo: true });
});
