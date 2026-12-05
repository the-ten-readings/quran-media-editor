# Riwaya Studio

A local web app for editing Quran recitation episodes: split a source recording and a
replacement riwaya against their transcripts, mark verses and tafsir, fit replacement
verses into the source timing, and render the result with ffmpeg.

Everything stays on this machine. Projects, audio, waveforms and rendered files live in
`data/`.

## Requirements

- Node.js 20+ and pnpm
- `ffmpeg` and `ffprobe` on `PATH`
  - On Arch, install `ffmpeg` from the official repositories. Static builds also work:
    place the binaries in `~/.local/share/ffmpeg` and link them into `~/.local/bin`.
  - Override the binaries with `FFMPEG_PATH` and `FFPROBE_PATH` if needed.

## Run it

```bash
pnpm install
pnpm dev          # API on :8787 and Vite on :5173
```

Open <http://localhost:5173>.

For a single production server:

```bash
pnpm build        # builds the web app into web/dist
pnpm start        # serves the app and API on http://localhost:8787
```

Use a different port or data directory with:

```bash
PORT=9000 DATA_DIR=/path/to/riwaya-data pnpm start
```

## Workflow

1. Create a project.
2. Add the source audio from a file path or an upload and set its variant (Hafs, Warsh…).
3. Split it:
   - import SRT, WebVTT or Whisper-style JSON, or
   - split on pauses with an adjustable threshold and minimum silence.
4. Trim the cuts: drag region edges on the waveform, use the start/end sliders and nudge
   buttons, or type exact seconds.
5. Mark each chunk as verse, tafsir, intro, outro or other. Use the bulk bar to assign
   types, nudge, merge, exclude, delete or add chunks to the sequence.
6. Add the replacement audio and split it the same way.
7. Build the output sequence:
   - **Replace** follows the source order and swaps the types listed under Replace types.
   - **Source order** keeps every chunk from the source.
   - **Only… Use types** keeps just the selected chunk types.
   - Drag sequence items to reorder, or edit fit targets in the inspector.
8. Play the **Result timeline** to hear the assembled sequence immediately. It is a
   virtual preview: the browser plays each source or replacement segment in order, with
   no render step. **Build** writes the real MP3 into the project and offers a download or
   the file path.

### Timeline controls

- Ctrl+scroll over a timeline to zoom that track around the cursor. A normal scroll leaves
  the zoom alone. Each track keeps its own zoom; the readout in the track header snaps back
  to **Fit**.
- Ctrl+drag across a timeline to select a playing area. Its start and end lines stay
  visible on the waveform; drag either line to resize the playing area. A bar under the
  track lets you play the area, cancel it with **Cancel** or Escape, and choose where
  playback stops: the selection end, a fixed number of seconds after it, the end of the
  chunk, or the end of the track.
- The nearest split line to the selected playing start or end shows a small snap button.
  Click it to move that cut exactly onto the playing boundary.
- Click a chunk to select it and seek to that point. The chunk action bar appears under
  the track: change its type, play it, exclude it, merge it, add it to the sequence or
  delete it.
- Drag a chunk edge to move a cut. Double-click a chunk to audition it; double-click the
  ruler to play or pause the whole track. Ctrl+double-click the waveform to add a split at
  that point.
- Each timeline has its own playback speed selector in the track header.
- Select an item in the result timeline to get its own control bar below the lane: change
  type, fit it to the slot, reorder it, open the source chunk or remove it.
- The first and last transcript words are shown at the bottom of each chunk.
- **Setup** in the editor header clears the current selection and opens project settings.
- The theme toggle switches between the neutral dark console and the warm white theme;
  the choice is remembered.

Deleting a chunk removes its boundary and gives the audio to the neighbour; excluding a
chunk keeps the split but skips it in the sequence.

## Data layout

```
data/
  projects/<id>/project.json     project, tracks, chunks, sequence, settings
  projects/<id>/audio/           copied source audio and <track>.peaks.json
  builds/                        finished MP3s
  tmp/                           ffmpeg scratch files
```

Project state is a human-readable JSON file per project. Uploads are copied into the
project folder, so the original file can move afterwards.

## Notes

- Audio only for now; no video tracks.
- Replacement items are optionally time-stretched (ffmpeg `atempo`) to keep the source
  timing. Fit targets are per sequence item and default to the source slot length.
- Gain is measured once at import (`loudnorm`, target −16 LUFS, clamped to ±12 dB).
- Builds are kept until you delete them.
