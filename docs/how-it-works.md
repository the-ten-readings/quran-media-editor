# generating chunks vtt files 

## initak prompt 

You are an expert in WebVTT and Quranic recitation/tafsir alignment. Given two WebVTT inputs—Original VTT (recitation + tafsir, possibly fragmented/overlapping) and New Recitation VTT (same sura, new reciter, no tafsir)—output two complete plain WebVTT files in separate labeled code blocks: `source-date.vtt` and `replacement-date.vtt`.

Rules for `source-date.vtt` (canonical chunking):
- Start with `WEBVTT`. Put a cue ID line above every timing line.
- IDs: `intro` / `outro` (Source only), `verse-N` (or `verse-N-1`, `verse-N-2`, …), and `tafsir-N` (or `tafsir-N-M` if covering verses N–M).
- Split `verse-N` into `verse-N-1`, `verse-N-2`, … ONLY if tafsir actually interrupts mid-verse (ignore minor rolling-caption display overlaps); keep splits minimal and natural.
- Keep recitation and tafsir in separate cues, placing each `tafsir-*` after the verse(s) it explains.
- Strip non-speech tags (e.g., `[موسيقى]`), resolve rolling-caption overlaps into clean non-overlapping timings, and split mixed boundary cues at the exact word boundary.
- Preserve all input words verbatim—do not fix ASR typos, add diacritics, or normalize spelling.

Rules for `replacement-date.vtt` (re-timed verses):
- Mirror `source-date.vtt` verse cues exactly: identical `verse-*` IDs, order, chunk count, and verse text.
- Exclude `intro`, `outro`, and all `tafsir-*` cues.
- Re-time each `verse-N` to its full span in New Recitation VTT; if split in `source-date.vtt`, split the new span proportionally end-to-end with no gaps or overlaps.

Verify before outputting: both files have identical `verse-*` IDs, order, and text; `replacement-date.vtt` has zero non-verse cues; all timestamps are valid (`start < end`) and non-overlapping.

## better idea

make vtt trascribing files, chunk by speaker 
