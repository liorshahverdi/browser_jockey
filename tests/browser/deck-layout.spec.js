import { test, expect } from '@playwright/test';

test('mixer shortcuts reach each section and keep instructions optional', async ({page}) => {
    await page.goto('/browser_jockey/');
    const shortcuts = page.getByRole('navigation', {name: 'Mixer sections'});
    await expect(shortcuts).toBeVisible();
    const hints = page.locator('.hot-cues-hint').first();
    await expect(hints).toBeHidden();
    await shortcuts.getByLabel('Show tips').check();
    await expect(hints).toBeVisible();
    for (const link of await shortcuts.getByRole('link').all()) {
        const section = page.locator(await link.getAttribute('href'));
        await link.click();
        await expect(section).toBeInViewport();
        await expect(shortcuts).toBeInViewport();
    }
});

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
