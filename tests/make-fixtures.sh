#!/usr/bin/env bash
# Regenerates the tiny test videos in tests/fixtures. Needs ffmpeg with libx264 + libx265.
# The fixtures are committed, so the test suite itself does not need ffmpeg.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p fixtures
cd fixtures

SRC=(-f lavfi -i "testsrc2=size=180x320:rate=30" -f lavfi -i "sine=frequency=440:sample_rate=48000")
X264=(-c:v libx264 -preset ultrafast -pix_fmt yuv420p -g 15)
AAC=(-c:a aac -b:a 64k)

# 1. Looks like a CapCut export: ByteDance tags, export JSON in the artwork key,
#    a TikTok-download comment, FFmpeg encoder tags and x264 settings in the stream.
ffmpeg -v error -y "${SRC[@]}" -t 1 "${X264[@]}" "${AAC[@]}" \
  -movflags +faststart+use_metadata_tags \
  -metadata title="test" \
  -metadata comment="vid:v0d00fg10000abcdef" \
  -metadata te_is_reencode=1 \
  -metadata com.apple.quicktime.artwork='{"source_type":"vicut","data":{"product":"capcut","appVersion":"12.3.0","os":"ios","editorScene":"main","exportType":"normal","videoId":"7412345678901234567"}}' \
  capcut-like.mp4

# 2. QuickTime .mov with the movie header at the END and classic udta text atoms.
ffmpeg -v error -y "${SRC[@]}" -t 1 "${X264[@]}" "${AAC[@]}" \
  -metadata title="Old title" -metadata description="Exported from an editor" \
  -metadata comment="hello" -f mov moov-end.mov

# 3. 10-bit HEVC tagged as HLG HDR.
ffmpeg -v error -y -f lavfi -i "testsrc2=size=180x320:rate=30" -t 1 \
  -c:v libx265 -preset ultrafast -pix_fmt yuv420p10le -tag:v hvc1 \
  -x265-params "log-level=error" \
  -color_primaries bt2020 -color_trc arib-std-b67 -colorspace bt2020nc \
  hevc-hlg.mp4

# 4. Fragmented MP4 (explicit base_data_offset in every tfhd).
ffmpeg -v error -y "${SRC[@]}" -t 2 "${X264[@]}" "${AAC[@]}" \
  -movflags frag_keyframe+empty_moov fragmented.mp4

# 5. Variable frame rate.
ffmpeg -v error -y -f lavfi -i "testsrc2=size=180x320:rate=30" -t 1 \
  -vf "setpts='N/(30+15*mod(N\,2))/TB'" -fps_mode vfr "${X264[@]}" vfr.mp4

# 6. An "original camera clip" carrying iPhone-style keys, as a source to copy from.
ffmpeg -v error -y "${SRC[@]}" -t 1 "${X264[@]}" "${AAC[@]}" -f mov \
  -movflags use_metadata_tags \
  -metadata com.apple.quicktime.make=Apple \
  -metadata com.apple.quicktime.model="iPhone 15 Pro" \
  -metadata com.apple.quicktime.software=17.4.1 \
  -metadata com.apple.quicktime.creationdate=2024-04-12T14:33:21-0700 \
  -metadata com.apple.quicktime.location.ISO6709=+37.7749-122.4194+012.345/ \
  -metadata creation_time=2024-04-12T21:33:21Z \
  original-iphone.mov

# 7. Provenance: XMP with an AI DigitalSourceType + a C2PA-style uuid box appended
#    after the media (appending needs no offset changes).
cp moov-end.mov provenance.mov
python3 - <<'PY'
import struct
xmp = (b'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
       b'<rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" '
       b'xmp:CreatorTool="Example AI Studio 2.0" '
       b'Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/>'
       b'</rdf:RDF></x:xmpmeta>')
xmp_uuid = bytes.fromhex("be7acfcb97a942e89c71999491e3afac")
c2pa_uuid = bytes.fromhex("d8fec3d61b0e483c92975828877ec481")
c2pa = b"\x00\x00\x00\x00c2pa\x00jumb" + b"\x6fclaim_generator\x75Example_Generator/1.0" + b"c2pa.actions trainedAlgorithmicMedia"
with open("provenance.mov", "ab") as f:
    for uid, body in ((xmp_uuid, xmp), (c2pa_uuid, c2pa)):
        f.write(struct.pack(">I4s", 8 + 16 + len(body), b"uuid") + uid + body)
PY

ls -la
