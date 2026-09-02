# Browser Jockey v3.33.0 — Strudel Pattern Deck

**Release date:** March 16, 2026

## Highlights

Browser Jockey now embeds a live Strudel pattern environment for performing generated drums, basslines, chords, and breaks alongside the two DJ decks.

## Added

- Lazy-loaded `@strudel/repl` editor with six starting presets.
- BPM synchronization from Track 1 or Track 2 using Strudel CPS conversion.
- Pattern Deck volume and master-routing controls.
- Sidechain ducking triggered by either DJ track.
- MediaStream bridge from Strudel's audio context into Browser Jockey's master chain.
- Master limiter, effects, metering, and recording coverage for Pattern Deck output.

## Operational notes

- The editor and its dependencies load only when first used.
- Pattern Deck requires network access for the pinned Strudel package.
- Audio starts only after a user gesture, following browser autoplay rules.
- The feature depends on modern Web Audio and custom-elements support.

## Related implementation

- `app/static/js/modules/pattern-deck.js`
- `app/static/js/modules/sidechain.js`
- `app/static/js/app.js`
- `app/templates/index.html`
- `index.html`

For later stabilization work, see [Unreleased stabilization](UNRELEASED_STABILIZATION.md).
