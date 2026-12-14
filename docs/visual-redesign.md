# Interactive interiors · Feature brief

**Audience** — Interior designers reviewing a furnished apartment before presenting it to a client.

**The question** — Which small change will make this room sound better while keeping the design intact?

**First release** — Two editable example rooms. A designer can open the demo without an account, compare designs, try an improvement and export a one-page client report. CAD import, a full furniture catalogue and billing can wait.

This is a proposal for the next design iteration. The existing app already estimates reverberation, previews individual treatments in 3D and exports PDFs. The new experience should build on those capabilities. The [measurement validation plan](next-iteration.md) remains a separate workstream.

## The first minute

1. Open `/demo` directly into a furnished living room. Daylight falls across a wood floor. A sofa, table, shelving and window establish scale. No setup form or permanent sidebar.
2. Read the **Echo** card. It gives a plain-language verdict, estimated reverberation time and target range. Expand it for the method, frequency bands, assumptions and sources.
3. Switch to **Empty**, then back to **Furnished**. Hold the camera, lighting and room geometry steady so the effect of furnishing the room is easy to see.
4. Open **Improvements** and try a rug. The rug appears on the floor. The card compares the new estimate with the furnished design. Add curtains, change their coverage, or remove either treatment independently.
5. Compare the proposal with the furnished room and download a report showing the chosen changes and their estimated effect. The report must say when the proposal still misses the target.

## The two rooms

| | Living room | Listening room |
|---|---|---|
| Client question | Will conversation feel comfortable here? | How clearly will I hear music from this seat? |
| Scene | Plaster walls, oak floor, large window, sofa, coffee table, dining chairs and shelves | Stereo speakers, media console, sofa, marked listening position and movable furnishings |
| First interaction | Compare the empty shell with the furnished design, then try a rug and curtains | Keep the speakers and listener fixed, move a furnishing and compare the response at the seat |
| Further edits | Change upholstery, rug size, window coverage or wall finish | Move or rotate speakers, move the listening position and compare layouts |
| Evidence | Estimated RT60 and octave-band results | Position-dependent impulse responses and music clarity once validated |

The listening room needs a reproducible example where a furniture change affects the sound path. Compare the same source, listener and playback level before and after the edit. If the effect is negligible, show that result.

## Visual direction

The room should be suitable for a client presentation from the first frame.

- **Light and materials.** Start with soft window light, contact shadows, warm neutral plaster, correctly scaled wood grain, woven textiles and matte finishes. Keep exposure stable between comparisons. Hide the engineering grid, corner handles and dimensions until the designer edits geometry.
- **Furniture.** Replace visible boxes with recognizable, correctly scaled models. Use rounded edges, believable proportions and fabric folds. Keep the simpler acoustic geometry separate and linked by object ID. A visual mesh alone supplies no acoustic rating.
- **Camera.** Start with a three-quarter cutaway view. Allow orbit, zoom and reset. Hide near walls without hiding the selected object. Frame the scene clear of floating controls.
- **Performance and rights.** Load the active room first, reuse textures and provide lower-cost shadows on slower devices. Record author, source, commercial redistribution rights and attribution for every model, texture, lighting map and audio clip.

## Controls on the model

| Location | Behaviour |
|---|---|
| Top edge | Room switcher, undo, redo, reset view and PDF export |
| Upper left | Compact acoustic cards. Show the common name first, technical name below, then verdict, value, units and target where supported. Use words as well as colour. |
| Selected object | Anchor a small menu beside it. Offer only relevant actions such as changing the finish, resizing a rug or rotating a speaker. Keep it on screen. Escape or clicking outside dismisses it. |
| Right edge | A single Improvements button opens a temporary list. Each choice shows coverage, predicted effect and any trade-off. Closing the list keeps the proposal visible. |
| Bottom centre | Empty, Furnished and Improved. Keep the selected state obvious and reachable without scrolling. |
| Listening room only | Optional sound layers and, later, a level-matched audio comparison. Keep the architectural view as the default. |

All essential controls should work by keyboard and touch. Check contrast against both bright windows and dark furniture. On narrow screens use one temporary sheet at a time.

## What changes between states

- **Empty** keeps the shell, finishes and openings. In the listening room, retain the test speakers and listener so comparisons remain meaningful.
- **Furnished** is the editable reference design. Moving furniture or changing upholstery updates this version. Geometry and permanent finish changes apply across all three states.
- **Improved** layers selected interventions onto Furnished. Opening it for the first time offers a suggested change. Switching away preserves the proposal. Removing all changes restores the furnished result.
- Keep edits independent between rooms. Recheck placement and coverage after resizing a room or moving an opening. Flag conflicts and pause invalid comparisons. Never count the same covered surface twice.
- Prefer small interventions that preserve the design. Compare changes to existing textiles, rugs and curtains before recommending dedicated panels. Show the benefit of the complete combination using a fresh calculation. Do not add estimated time reductions together.

## Acoustic indicators and sound

| Card | Technical measure | When to show it |
|---|---|---|
| Echo | Reverberation time, RT60 in seconds | First release. Show the 500 Hz and 1 kHz mean and expandable octave bands. |
| Speech clarity | C50 in dB | After checking the early and late energy calculation against reference impulse responses |
| Music clarity | C80 in dB | Listening room, once the source-to-seat response is validated. Identify the speaker and listener used. |
| Bass balance | Low-frequency response by seat | After validating the wave calculation for the displayed frequency range |
| Stereo balance | Left and right response at the listener | When comparable responses are available for both speakers |

The current diffuse-field estimate cannot establish the effect of repositioning a sofa on clarity at a particular seat. Review the existing detailed solvers before choosing the listening-room implementation. Hide unavailable metrics. Mark results as updating after edits and discard stale responses.

For audible comparisons, use the same dry speech or music excerpt and playback position across states. Convolve it with the corresponding room response, match levels and provide a headphone hint. Label simplified examples clearly. Keep playback opt-in. Optional reflection paths, sound coverage and bass maps should correspond to the displayed calculation.

Keep unverified data and omitted objects visible in the report and expanded cards. Obtain sourced absorption data for the showcase furniture before claiming a furnished-room improvement. Preserve the design-guidance disclaimer.

## Delivery and review

| Order | Deliverable | Review check |
|---|---|---|
| 1 | Furnished living room, lighting, materials and floating controls | At laptop and tablet sizes, a designer can identify the problem and select a finish without a form or sidebar. Review the same camera angle before and after the graphics changes. |
| 2 | Three states, independent treatments and PDF | Switching states preserves edits. Removing the rug leaves the curtains. The model, cards and report agree. |
| 3 | Listening room and validated clarity calculation | A repeatable furniture change produces a traceable result at the seat. Moving the listener invalidates the previous result. |
| 4 | Audible comparison and optional overlays | Playback stays synchronized. A listener can compare the same passage without a loudness jump. |

**First design review** — Ask an interior designer to make the furnished room less echoey without changing the walls, then explain the proposal to a client. Observe where they hesitate, which terms need explanation and whether the room looks credible enough to present.
