import { test, expect } from '@playwright/test';

test('both decks contain all seven faders across the mixer breakpoint', async ({ page }) => {
    await page.goto('/browser_jockey/?diagnostics=1');
    const rows = page.locator('.tempo-volume-row');
    await expect(rows).toHaveCount(2);
    // Use full-length readouts so moving an EQ slider cannot push Pitch off the deck.
    await rows.evaluateAll(elements => {
        for (const row of elements) {
            for (const value of row.querySelectorAll('.eq-control-inline span')) value.textContent = '+12.0dB';
        }
    });
    for (const width of [1401, 1435, 1600, 1920, 1400, 768, 390]) {
        await page.setViewportSize({ width, height: 820 });
        const decks = await rows.evaluateAll(elements => elements.map(row => ({
            overflow: row.scrollWidth - row.clientWidth,
            faders: row.querySelectorAll('input[type=range]').length,
            lines: new Set(Array.from(row.children, card => card.offsetTop)).size
        })));
        for (const deck of decks) {
            expect(deck.overflow, `deck overflow at ${width}px`).toBe(0);
            expect(deck.faders).toBe(7);
            if (width > 1400) expect(deck.lines, `fader rows at ${width}px`).toBe(1);
        }
    }
});
