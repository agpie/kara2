# kara2

Free karaoke at home. The laptop plays the YouTube video with synced lyrics on top;
guests scan a QR code on their phones and queue songs.

**Live:** https://agpie.github.io/kara2/

## How it fits together

- `catalog/songs/<id>.json` — one file per song. The id is `title--artist` in lowercase
  with hyphens, e.g. `24k-magic--bruno-mars`, and never changes.
- **No lyrics are stored in the repo.** The laptop fetches each song's synced lyrics from
  [LRCLIB](https://lrclib.net) by `lrcId` when the song is queued, and keeps them in its
  browser. The song file stores only a fingerprint of them and, for duets, who sings each line.
- `scripts/build-catalog.ts` — checks every song file and writes the songbook
  (`data/index.json` and `data/songs/<id>.json`) into `public/data/`.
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
  "lrcCheck": { "lines": 48, "hash": "3f9a1c0e7b2d4a61" },
  "offset": -0.7,
  "end": null,
  "duration": 226,
  "parts": null,
  "lineParts": null,
  "status": "checked",
  "todo": ["parts"],
  "note": null,
  "added": "2026-12-08"
}
```

- `offset`: seconds, any size (a long music-video intro can need more than a minute);
  positive = lyrics later.
- `status`: `"unchecked"` (new; hidden on the night), `"checked"` (the lyrics line up, so it
  can be sung) or `"verified"` (perfect as it is: only touched again if a link breaks; it shows a
  grey tick in the songbook). The workbench's Check tab goes through them.
- `todo`: what a checked song still needs: any of `"video"`, `"lyrics"`, `"parts"`. Empty for a
  verified song. `note`: the owner's own note, for the workbench.
- `end`: seconds into the video to stop at, or `null` to play to the end.
- `lrcId`: the LRCLIB record to fetch lyrics from. Every song needs synced lyrics on LRCLIB.
- `lrcCheck`: a fingerprint of those lyrics when the song was added: the line count and a
  16-character hash (see `src/shared/lrc.ts`). If the LRCLIB record is edited later, the
  host notices, plays the song without duet colours and flags it for checking.
- `duration`: the track length in seconds, from LRCLIB.
- `parts` and `lineParts`: both `null` for a solo song. For a duet, `parts` names the
  parts, e.g. `[{ "name": "Bruno" }, { "name": "Anderson" }]`, and `lineParts` has one
  entry per LRCLIB line, in order: a part number (from 0), `"all"`, or `[[0, 0], [9, 1]]`
  for a line split at a character position. A duet also needs `lrcCheck`.

A song without `lrcCheck` or `duration` yet still builds, with a warning.
