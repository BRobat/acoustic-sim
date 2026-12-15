# Listening room comparison

Choose **Listening room** in the demo. Keep **Left** and **Centre** selected and switch
between **Room divider** and **Along wall**. Only the bookcase moves. The dashed segment
shows the line of sight. A blocked line can still have strong early reflections.

At 1 kHz, the bookcase move restores the direct path and changes C80 from about −2.1 to
−2.2 dB. Treat that difference as negligible in this model. **Empty** removes the console
as well as the bookcase, so it answers a different question.

## What the simulation represents

The geometric solver sums direct sound, early image sources and reflected ray energy at
a receiver 1.15 m above the floor. C80 compares energy in the first 80 ms after onset to
all later energy in the simulated response, in decibels. Each speaker runs separately
with identical omnidirectional pink-spectrum settings. No stereo phase interaction,
diffraction around the shelf or headphone playback is modelled.

The 5.6 × 4.8 × 2.8 m shell uses plaster on masonry and parquet on concrete. The cabinet
and bookcase use solid box geometry and the existing plywood panelling coefficients as a
proxy. The material library is unverified. Speaker graphics represent point sources, and
the listening marker represents a receiver. Neither acts as a solid obstacle. Low bands
are especially uncertain under geometric acoustics. This is a design illustration.

## Reproduce the comparison

Run from the repository root with .NET 10.

```sh
dotnet run --project backend/tools/ListeningDemo -c Release
```

The generator checks the 80 ms split against a synthetic delayed response with a known
5 to 1 energy ratio. It checks each direct path with order-zero image sources and uses
100,000 rays per speaker, second-order images and 2.5 seconds of response for clarity.
The solver uses seeded rays. Parallel accumulation can cause small rounding differences.

The generator writes geometry and six-band results together to `shared/listening.json`.
Results are indexed by layout, channel, seat and frequency from 125 Hz to 4 kHz.
The browser selects matching results synchronously. Changing these fixed layouts requires
regeneration. Free placement would require recalculation for every changed input.
The frontend tests cross-check the paths against the rendered furniture footprints.

## Stereo in the editable living room

The living room has its own pair and armchair listener. Expand **Music clarity** to
toggle the visible lines to ear height. The distances update as the speakers or armchair
move. The obstruction check uses the furniture boxes and does not model diffraction.
Empty retains the test pair and the ear position for comparison.

Regenerate the two living-room reference simulations from the repository root.

```sh
dotnet run --project backend/tools/ListeningDemo -c Release -- --living
```

The living-room fixture in `shared/living-audio.json` includes the window, door, speaker
cabinets, and the original furniture dimensions in the furnished case. The sound sources
sit 10 cm in front of the cabinet boxes. The listener is 27 cm above the armchair box.
The cabinets and coffee table use the library plywood proxy. Unrated furniture is treated
as perfectly reflective geometry with no assigned absorption. These idealisations and the
unverified material data limit the precision of small differences.

The cabinets face each other, each centred 1.10 m from its side wall and 0.45 m from
the rear wall. The off-centre armchair gives different paths to each speaker. The solver
uses omnidirectional sources. Rotation changes the source position and obstruction geometry,
but does not model directional output from a real loudspeaker.

**Music clarity** shows simulated 1 kHz C80 in dB per channel. Empty and Furnished load
reference results instantly. Editing the room or previewing a treatment replaces unmatched
results with distances. With the [optional demo server](../README.md) running, select
**Recalculate C80** to send the current geometry, material IDs, source and seat positions,
and treatment coverage. Changing the model while the solver runs cancels the request.
Recalculated values stay in memory only. Echo estimates update independently.

The demo solver supports flat, unsplit rooms with built-in materials, up to 150 m²,
20 furniture boxes and no columns or individually rated objects. Partial treatments
use area-weighted absorption and scattering over the affected surface. Moving a rug
within the same surface at constant coverage therefore has no effect on simulated clarity.
