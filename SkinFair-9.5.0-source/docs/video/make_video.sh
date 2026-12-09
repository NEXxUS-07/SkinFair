#!/bin/sh
# Joins the recorded desktop and phone clips into one MP4 (1280x720) with a title card and an end card.
#   sh docs/video/make_video.sh <desktop.webm> <phone.webm> <out.mp4> [address]
set -e
D="$1"; P="$2"; OUT="$3"; ADDR="${4:-garland-speller-applaud.ngrok-free.dev}"
T=$(mktemp -d)
FONT=$(fc-match -f '%{file}' 'DejaVu Sans:bold' 2>/dev/null || true)
card() { # $1 out, $2 big text, $3 small text
  ffmpeg -loglevel error -y -f lavfi -i "color=c=0x04212a:s=1280x720:d=4" \
    -vf "drawtext=fontfile=$FONT:text='$2':fontcolor=white:fontsize=64:x=(w-text_w)/2:y=(h-text_h)/2-40,drawtext=fontfile=$FONT:text='$3':fontcolor=0x5eead4:fontsize=30:x=(w-text_w)/2:y=(h/2)+40" \
    -c:v libx264 -pix_fmt yuv420p -r 25 "$1"
}
card "$T/start.mp4" "SkinFair" "Fair, explainable skin checks"
card "$T/end.mp4" "SkinFair" "$ADDR"
ffmpeg -loglevel error -y -i "$D" -vf "scale=1280:720,fps=25" -c:v libx264 -pix_fmt yuv420p "$T/desk.mp4"
# the phone clip, centred on the same teal background
ffmpeg -loglevel error -y -i "$P" -vf "scale=-2:700,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=0x04212a,fps=25" -c:v libx264 -pix_fmt yuv420p "$T/phone.mp4"
printf "file '%s'\n" "$T/start.mp4" "$T/desk.mp4" "$T/phone.mp4" "$T/end.mp4" > "$T/list.txt"
ffmpeg -loglevel error -y -f concat -safe 0 -i "$T/list.txt" -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$OUT"
rm -rf "$T"
echo "$OUT"
