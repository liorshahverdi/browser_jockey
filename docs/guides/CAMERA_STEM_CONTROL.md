# Camera Theremin — Stem Control (experimental)

Use a single motion-tracked XY overlay to attenuate prepared deck stems. In v3.34.0 this is a paused experiment. Open the mixer with `?stems=1`. It does not provide independent hand/finger tracking or per-stem effects.

## Try it

1. Restart your local static preview (`python3 scripts/serve_pages.py`) after updating code, then hard-refresh the page.
2. Prepare stems on Deck 1 or Deck 2 and select **stems**, not original playback. Set a comfortable manual mix and start playback or a loop using the ordinary deck controls.
3. In **Camera Theremin**, choose **Camera mode → Stem control (experimental)**. Select the target deck.
4. Choose **Start camera** for hand/motion tracking, or choose **Input → Drag XY** to control the pad without camera permission. Dragging/tapping the preview also selects Drag XY. Nothing is modulated until you click **Arm**.
5. Move your hand inside the rectangle, or drag/tap the circle in Drag XY mode. Default mappings: X controls drums + bass (left quiet, right manual level); Y controls other + vocals (bottom quiet, top manual level).
6. Use each axis's checkboxes to choose stems, **Min/Max** to set attenuation factors, and **Invert** to reverse direction. A stem assigned to both axes receives the product of both factors. A stem assigned to neither is unchanged.
7. **Region margin** resizes the centered XY rectangle. **Smoothing** is the audio gain time constant in milliseconds (default 80 ms). Changes disarm the controller; click Arm again to apply them.

## Safety and interaction

- Factors are **0–1** relative to your manual gain. The camera cannot unmute a manually muted stem, defeat solo, overwrite sliders or boost above the manual mix.
- **Freeze** holds the current mix; **Resume** follows movement again. Dragging or arrow-key adjustment resumes pointer control. Camera tracking loss still restores the manual mix even while frozen.
- **Drag XY** supports mouse/touch dragging, taps and arrow keys (Shift for larger steps). Its position holds after release rather than snapping back to the hand or triggering a tracking timeout. Select **Camera tracking** and Arm again to follow camera movement. Pointer control does not require a live camera.
- Per-stem **control %** shows the requested attenuation; **effective gain %** includes smoothed attenuation and manual gain/mute/solo. These are control values, not audio meters. The pad shows whether control is armed; status explains missing prepared stems, original mode or paused playback.
- In **Camera tracking** mode, low confidence, leaving the rectangle or missing frames for **350 ms** smoothly returns the camera factors to unity. Tracking can reacquire automatically while armed. With the default 80 ms time constant, gain restoration approaches the manual mix rather than jumping instantly.
- **Disarm**, **Stop camera**, **Reset**, changing decks or changing camera mode restores the manual mix. Reset also restores default mappings.
- Switching to original playback, releasing/replacing the prepared deck, or hiding the browser tab disarms. Arm again when ready. Closing/revoking the camera stops control and releases its stream.
- Camera-only mode creates no synthesizer/audio output route. Existing deck transport, effects, crossfader, master and recording remain in use. Turning it on does not start or seek a song.
- Camera permission may take time. Stop camera cancels the pending session; a stream granted afterward is immediately stopped.
- Configuration is session-only. No presets/project persistence yet. Camera frames are processed locally and are not recorded or uploaded by this feature.

## Tracking limitations

This reuses the theremin's motion/brightness detector and its smoothed, mirrored coordinates. It follows one prominent image region, which may be your face, clothing or background—not necessarily a hand. It is sensitive to lighting and background movement. The rectangle, cursor and Arm state show what is being controlled; the legacy instrument mode remains available separately.

Two-hand landmarks, draggable/multiple overlay regions, per-stem filters/pan/sends and saved presets are not part of this milestone.

## Verification boundaries

A pointer regression drives actual mouse dragging through the UI without a camera/tracking substitute, then measures the rendered stem sum: default bottom-left settles below 0.0001 RMS; top-right returns above 0.015 RMS on the synthetic test signal. It also checks release-hold, keyboard input, Reset and visible level feedback. Inference is still a labeled test double in that fixture.

Unit tests exercise mapping ranges/inversion, combined axes, freeze/loss/reacquisition, target replacement and manual-mix isolation. Browser integration uses labeled synthetic camera/tracking/inference inputs and checks actual UI, live source-generation continuity, both deck selections, permission denial/cancellation, stream teardown and legacy theremin switching. Native offline rendering checks smooth attenuation and restoration while preserving manual solo/gain.

These tests do not validate physical-camera tracking accuracy, musical expressiveness or all lighting/device conditions. A real camera/listening pass is still required before calling this performance-ready.
