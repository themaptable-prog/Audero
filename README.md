# Audero

Audero is a modular, browser-based music studio. Open it and press **Play** to hear Midnight Bloom, a 16-bar arrangement made entirely with Audero's synthesis engine. Open the song name and choose **New project** for a blank song or a different starting point.

The GitHub Pages release includes index.html at its root. In the development checkout, the same files live in dist/.

## Run it

1. Unzip the release into its own folder.
2. From that folder run `python3 -m http.server 8000`. From a development checkout use `python3 -m http.server 8000 --directory dist`.
3. Open [localhost](http://localhost:8000) in a modern browser. Opening the HTML directly from disk prevents browsers from loading modules.

## GitHub Pages

Commit the **contents** of the release to your repository with index.html, app.js, config.js, ui, features, audio, core, assets, and vendor at the top level. In Settings → Pages choose **Deploy from a branch**, then your branch and **/(root)**. Keep HTTPS enabled for recording. There is no package installation, build command, server API or secret to configure. Every asset uses a relative URL so project subdirectories work.

Keep personal recordings and .audero projects outside the public repository. The editor does all music processing in the browser. The host receives standard web requests for the app, bundled assets and optional sample pack. Project files and recordings stay local unless you choose to share them.

## First session

- Choose **Simple** for fewer controls or **Studio** for more sound and effects options. Switching keeps existing edits.
- Tap a coloured sound icon to audition it. Click the sound name to customise it. Drag a sound, pattern or file onto a layer, or select a layer and use **+** at the playhead. On phones, open the library using the books icon.
- Tap a block to select it. Drag the centre to move it and the edges to resize. **More actions → Block settings** lets you enter exact timing, change loop/trim/stretch behaviour, reverse an audio cut or change the note of a sound block.
- Overlapping blocks stack on temporary lanes of their original layer. Shortening the first block lets its neighbours slide back up. Nothing is erased.
- Shift-click blocks, then use **More actions → Group blocks**. Grouped clips move together. A normal duplicate shares the same source. **Independent copy** creates its own pattern or instrument. Audio clips always have separate cut settings on shared media.
- Click a layer name to rename it. Use its menu for colours and ordering. M mutes, S isolates, and the lock protects placement. Use **Effects** under Block, Layer or Project to edit the corresponding mix.
- Draw a selection across the ruler to audition a section. The fit button zooms to the selection. Escape clears it. Drag on the overview to navigate. The clock opens playback controls, including listening speed and the count-in.
- Draw in the repeat lane above the ruler, or use **Repeat**. Drag a saved region to move it. Click it to change the play count. The layers icon beside Repeat shows the playback order.
- Save an editable file with **Save project file**. To share the result with listeners use **Export**. Local history is specific to a browser and site address. Moving to another site requires a downloaded project.

See [Editor guide](docs/EDITORS.md) for synthesis, patterns, recording, effects, repeats and exports, and [Module guide](docs/MODULES.md) to extend or customise the app.

## Shortcuts

| Key | Action |
| --- | --- |
| Space / Home | Play or pause / go to start |
| Ctrl or Command + C / V / D | Copy / paste / duplicate |
| Ctrl or Command + G | Group or ungroup selected blocks |
| Ctrl or Command + Z / Shift Z | Undo / redo |
| Ctrl or Command + O / S | Open / save project |
| Left / right on a focused block | Move one grid step. Hold Shift to resize |
| Delete or Backspace | Begin two-step deletion |
| Ctrl or Command + wheel | Zoom at pointer |
| Double click a dial | Reset to its default |

## Limitations and credits

This release uses 4/4 time. Browser codec support varies, especially for video imports. Keep a WAV copy if decoding fails. Very large projects and long offline renders depend on device memory. Extreme pitch or time changes can create audible artifacts. Use headphones when recording and begin at a low volume. MIDI support depends on your browser, OS and hardware.

Audero includes self-hosted Inter, licensed under the SIL Open Font License. The optional orchestra pack is drawn from the CC0 VSCO 2 Community Edition. The MP3 encoder uses a separate Mediabunny/LAME worker. See assets/Inter-LICENSE.txt, assets/orchestra/SOURCES.txt and vendor/mp3/NOTICE.txt for details.

## Tests

Use Node 24 or newer. Run `node --test tests/*.test.mjs` from the release or development root. Tests exercise data, editing operations, project round trips, sound scheduling, repeats, automation and export formats. Browser interaction, codec compatibility and device permissions require separate checks.
