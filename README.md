# kara2

Free karaoke at home. The laptop plays the YouTube video with synced lyrics on top;
guests scan a QR code on their phones and queue songs.

**Live:** https://agpie.github.io/kara2/

## How it fits together

- `catalog/songs/<id>.json` — one file per song, lyrics included. The id is
  `title--artist` in lowercase with hyphens, e.g. `24k-magic--bruno-mars`, and never changes.
- `scripts/build-catalog.ts` — checks every song file and writes the songbook
  (`data/index.json` and `data/lyrics/<id>.json`) into `public/data/`.
- Every push to `main` runs GitHub Actions, which checks the songs, builds the site and
  publishes it to GitHub Pages. Pull requests are checked but not deployed.

## Commands

```sh
npm install         # once
npm run dev         # build the catalogue and run the site locally
npm run check       # check song files and code, write nothing
npm run build       # build the catalogue and the site into dist/
```

## A song file

```json
{
  "id": "24k-magic--bruno-mars",
  "title": "24K Magic",
  "artist": "Bruno Mars",
  "videoId": "UqyT8IEBkvY",
  "altVideoIds": [],
  "lrcId": 36891458,
  "offset": -0.7,
  "end": null,
  "duration": 226,
  "parts": null,
  "added": "2026-12-08",
  "lyrics": {
    "source": "lrclib",
    "fetched": "2026-12-08",
    "lines": [[12.34, "First line"], [15.8, "Second line"]]
  }
}
```

- `offset`: seconds; positive = lyrics later.
- `end`: seconds into the video to stop at, or `null` to play to the end.
- `duration`: the track length in seconds, from LRCLIB.
- `parts`: `null` for a solo song, or the named parts of a duet, e.g.
  `[{ "name": "Bruno" }, { "name": "Anderson" }]`. Each lyric line then gains a third
  value: a part number (from 0), `"all"`, or `[[0, 0], [9, 1]]` for a line split at a
  character position.

A song without lyrics or a duration yet still builds, with a warning that it isn't
ready for the night.
