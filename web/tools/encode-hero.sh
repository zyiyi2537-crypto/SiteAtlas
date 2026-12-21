#!/usr/bin/env bash
set -euo pipefail

frames="${1:-./siteatlas-film}"
work="$(mktemp -d "$frames/.encode.XXXXXX")"
trap 'rm -rf -- "$work"' EXIT
output="$frames/siteatlas-hero.mp4"

common=(
  -hide_banner -loglevel error -y
  -framerate 24 -start_number 0 -i "$frames/frame_%03d.png"
  -frames:v 240 -an
  -vf 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p'
  -c:v libx264 -preset slow -profile:v high -level:v 3.1
  -pix_fmt yuv420p -g 48 -sc_threshold 0
  -colorspace bt709 -color_primaries bt709 -color_trc iec61966-2-1 -color_range tv
  -maxrate 1300k -bufsize 800k
)

for bitrate in 1220k 1080k 920k; do
  ffmpeg "${common[@]}" -b:v "$bitrate" \
    -pass 1 -passlogfile "$work/pass" -f null -
  ffmpeg "${common[@]}" -b:v "$bitrate" \
    -pass 2 -passlogfile "$work/pass" -movflags +faststart "$work/hero.mp4"

  bytes="$(wc -c < "$work/hero.mp4")"
  if (( bytes <= 1800000 )); then
    mv -f -- "$work/hero.mp4" "$output"
    ffprobe -v error -select_streams v:0 \
      -show_entries 'stream=codec_name,width,height,pix_fmt,avg_frame_rate,nb_frames:format=duration,size' \
      -of default=noprint_wrappers=1 "$output"
    exit 0
  fi
done

printf '编码结果超过 1,800,000 字节。\n' >&2
exit 1
