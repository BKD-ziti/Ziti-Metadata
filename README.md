# Ziti Metadata

**Your export has a label on it. Decide what it says.**

Exports from CapCut and similar editors drop the camera's details and add the editor's own: an export record, encoder names, FFmpeg track labels, a zero creation date. Ziti Metadata shows you everything a video file says about itself, lets you write what it should say, and saves a copy. The video and audio are never re-encoded, and the file never leaves your device.

A BKDziti tool. Runs in any modern browser on phone or desktop, and works offline once loaded.

> **Before you rely on it for reach:** no platform says device metadata affects ranking. What the research does show is in [RESEARCH.md](RESEARCH.md): originality, a few specific tags (CapCut's template link, AI labels), and export quality.

## What it does

**Read.** Opens MP4 and MOV files and reports:
- Container, length, resolution, frame rate, codec, bitrate, colour (SDR, HLG, PQ, Dolby Vision) and audio
- *Tells*: details that identify the editing app or share more than you meant to. These include CapCut's export record, ByteDance pipeline tags, TikTok download comments, FFmpeg/Lavf encoder tags, x264/x265 settings inside the video stream, FFmpeg track names, missing or broken dates, embedded GPS, C2PA Content Credentials and XMP AI source types
- Every tag in the file, grouped and labelled

**Write.**
- *Start from the original clip:* load the clip you filmed, and its camera, date and (if you choose) location are copied across. This is the recommended way to set device details.
- Filmed on (make, model, software version), with suggestions for current Apple, Google, Samsung, DJI, GoPro and Sony devices
- When (date, time and time zone), also applied to the container clocks so camera rolls sort it correctly
- Where (latitude, longitude, altitude), or nothing, which is the default
- Credits: title, creator, description, copyright, keywords
- Clean up: remove editor tells, remove GPS, fix dates, keep or remove AI and provenance records
- Advanced: write style (match the device, all styles, Apple-only, Android-only), track names, encoder field, comment, fast start
- File name: suggested from your title, since YouTube's browser upload starts the title from the file name

**Check.** For Reels, TikTok and Shorts it checks shape, resolution, frame rate, length, codec, colour, audio and bitrate. Metadata can't fix any of these, so the tool tells you what to change in your export settings.

**Save.** It rebuilds only the movie header, copies the media byte for byte, then re-opens the output and confirms sample counts, byte totals and sampled media match the input before offering the download. On phones that support it, *Share* sends the file straight to the share sheet.

## Privacy

Everything runs inside the browser tab. The file is read with `Blob` slices: only the movie header is loaded into memory, and the media stays a reference to your local file. There is no server, no analytics and no network request involving your video. The only thing stored is the optional "Remember credits and switches", which uses `localStorage` on your device and can be cleared with *Forget*.

## Using it on a phone

- **iPhone:** choosing a video from Photos can hand the browser a compressed copy. Save the export to Files first (Share → Save to Files) and choose it from there.
- **Android:** choose the file from Files or your gallery. Chrome normally passes the original file through.
- Saving downloads the new copy. On iPhone it goes to Files → Downloads; move it to Photos from there if you upload from the camera roll.
- Add it to the home screen (Share → Add to Home Screen, or Install app in Chrome). It then opens full-screen and works offline.

## Publishing on GitHub Pages

The site is static: no build step and no dependencies.

1. Merge into `main`.
2. In the repository, open **Settings → Pages**.
3. Under *Build and deployment*, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, and save.
4. The site appears at `https://bkd-ziti.github.io/Ziti-Metadata/` after a minute or two.

`.nojekyll` makes Pages serve the files as-is. The service worker only registers over HTTPS, so offline support starts once the site is on Pages.

**Updating:** the app shell is cached for offline use. After a release, visitors get the new version on their second visit. If you change cached files, bump `CACHE` in `sw.js` (for example `ziti-metadata-v2`) so old copies are cleared.

## Development

```sh
npm run serve          # http://localhost:8080
npm test               # engine tests (Node 20+)
npm run fixtures       # regenerate test files (needs ffmpeg)
```

When `ffmpeg` is installed, the tests also decode every output and compare video and audio checksums against the input.

```
index.html                 page structure
assets/css/app.css         design tokens and components
assets/css/fonts.css       self-hosted fonts (Big Shoulders, Atkinson Hyperlegible)
assets/js/app.js           page controller
assets/js/ui/              device presets and platform checks
assets/js/engine/          the MP4/MOV engine (no DOM, also runs in Node)
  boxes.js                 box parser and serializer
  inspect.js               reads a file: tracks, tags, tells
  metadata.js              tag tables, decoders, builders, classification
  rewrite.js               rewrite and verify
sw.js, manifest.webmanifest  offline support and install
tests/                     node:test suite and ffmpeg fixture script
```

### How the rewrite works

- Top-level boxes are read from their headers only. `moov` is parsed in full; `mdat` stays a slice of the input file.
- Tags are removed or written in up to three styles: Apple QuickTime keys (`moov/meta`), classic `udta` `©`-atoms, and iTunes-style `udta/meta/ilst`.
- Header changes alter sizes, so every chunk offset (`stco`/`co64`), and in fragmented files every `tfhd` base offset and `tfra` entry, is remapped. 32-bit tables are upgraded to 64-bit when offsets pass 4 GB.
- x264/x265 settings text inside the video stream is overwritten with spaces in place. Decoders ignore it, so decoded frames are identical.
- The output is a `Blob` assembled from the new header and untouched slices of the input, so large files don't need large memory.

### Supported files

MP4, MOV and M4V with H.264, HEVC, AV1, ProRes or other codecs. Includes fragmented MP4, movie header at the end, files over 4 GB, HDR and variable frame rate. Not supported: WebM/MKV, AVI, and HEIF stills.

### Browser notes

Tested in Chromium on desktop and in iPhone and Android phone emulation. It needs ES modules, `Blob.slice` and `<input type="file">`, which every current browser supports. *Share* appears only where the browser can share files (iOS Safari, Android Chrome).

## Credits

CapCut and ByteDance marker research builds on [RemoveCapCutMeta](https://github.com/santiiturriaga/RemoveCapCutMeta) (MIT).

Fonts, self-hosted under the SIL Open Font License (license texts in `assets/fonts/`): Big Shoulders by the Big Shoulders Project Authors, and Atkinson Hyperlegible Next and Mono by the Braille Institute and the Atkinson Hyperlegible Project Authors.

Made by BKDziti, rethinking food, media and interaction, online and in person.
