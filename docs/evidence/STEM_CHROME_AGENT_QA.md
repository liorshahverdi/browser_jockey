# Real Chrome stem-control QA — 2026-09-21

## Environment and scope

- Driver: `chrome-agent` 0.6.0, invoked through `uvx --from chrome-agent chrome-agent` (no project dependency added).
- Browser: headed Chrome 153.0.8010.48, separate `browserjockey-01` profile/window.
- Target: `http://127.0.0.1:4173/browser_jockey/`, current local working tree.
- Input: a 20-second, stereo 44.1 kHz excerpt starting at 10 seconds in the local `hadag_nahash.wav` test fixture. Temporary WAV remained outside the repository.
- Real preparation ran through the app's existing Worker/model path, four chunks; no inference double. Browser instrumentation observed source starts, routing and errors without replacing inference or transport behavior.
- Trusted CDP mouse/key input exercised buttons, waveform, cues, slip and roll. Range/number fields used their actual input handlers. No musical listening-quality judgment is claimed.

## Observations

| Check | Result |
|---|---|
| Real preparation | Four stems and retained original each contain 882,000 frames / 20 seconds |
| Stem contents | All four finite/nonzero RMS measurements: drums 0.0513, bass 0.0646, other 0.0217, vocals 0.0654 (channel 0) |
| Common clock | All four live sources received identical start arguments and 1–4 second loop bounds |
| Audio output | Nonzero stem-sum and downstream master PCM measured with analysers |
| Solo | Each stem's solo selected that stem's gain and zeroed the other three |
| Gain/mute | Bass gain accepted 0.5; mute reached gain 0 with the audio clock running |
| Reverse loop | All four sources used 132,300-frame reversed buffers for the same 3-second region; forward switching restored forward transport |
| Tempo/stretch/pitch handlers | Tempo 1.25 produced common rate 1.25; stretch 0.8 restored rate 1; pitch +3 accepted without app errors. This is control evidence, not pitch-accuracy analysis |
| Pause | Transport paused and owned source set became empty |
| Original/stems switching | Original scheduled one source; stems scheduled four, exclusively |
| Seek/cue | Waveform sought to 10 and 5 seconds; saved cue returned to 10 seconds |
| Live slip | Cue jump reached about 10.30 seconds while ghost was about 6.37; release resumed the advancing ghost position (about 6.81) |
| Beat jump | +1 beat advanced 0.7407407 seconds, matching the detected 81 BPM |
| Roll | Paused hold established a temporary loop/slip state; release restored no loop and the prior position. Live roll timing was not separately measured |
| Master recording | WebM of 15,752 bytes decoded to about 0.960 seconds of nonzero PCM (RMS 0.1115) |
| Return to normal deck | Stem transport destroyed, sources/buffers released, original unmuted, normal controls restored; ordinary playback resumed |
| App errors | No captured app error/unhandled-rejection events during these controls |

## Behavior to clarify

With an A–B loop active, Stop settled at loop A (1 second in this test), rather than source zero. Without a loop, Stop settled at zero. This report records observed UI behavior; it does not prescribe whether Stop should clear/ignore an active loop.

## Boundaries

Initial controls changed outside the scripted sequence; gains/solo were reset through the UI before the isolation/control checks. Driver quoting/timing errors were corrected and their incomplete steps rerun; these were harness errors, not app exceptions.

This pass covers Deck 1 and a short real-music excerpt. It does not establish full-song memory/storage safety, Deck 2 parity, cross-deck sync, actual tab-sharing picker behavior, exhaustive effect routing, musical separation/transform quality or recorded-file fidelity beyond successful nonzero decoding. Track/loop file exports remain restricted. No audio assets or recording were committed/uploaded by this workflow.
