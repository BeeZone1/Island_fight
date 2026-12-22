#!/bin/sh
# Собирает фоновую музыку: из каждого RAR в Music/ берёт только полный микс
# "<Название> - 48kHz.wav", выравнивает громкость (-18 LUFS) и кодирует в mp3 128 kbps.
# Требует bsdtar (есть в macOS) и ffmpeg. Результат: client/music/*.mp3 + tracks.json
set -e
cd "$(dirname "$0")/.."
SRC=Music
OUT=client/music
rm -rf "$OUT" && mkdir -p "$OUT"
list=""
for rar in "$SRC"/*.rar; do
  title=$(basename "$rar" .rar)
  # полный микс — wav, в имени которого нет " - " перед названием (без префикса инструмента)
  wav=$(bsdtar -tf "$rar" | grep -i -- "/$title - 48kHz.wav$" | head -1)
  [ -z "$wav" ] && wav=$(bsdtar -tf "$rar" | grep -i -- " - 48kHz.wav$" | awk -F/ -v t="$title" 'tolower($2) ~ "^" tolower(substr(t,1,8))' | head -1)
  [ -z "$wav" ] && { echo "пропуск: $rar"; continue; }
  slug=$(echo "$title" | tr 'A-Z ' 'a-z-')
  echo "→ $title"
  bsdtar -xOf "$rar" "$wav" | ffmpeg -hide_banner -loglevel error -y -i pipe:0 -af loudnorm=I=-18:TP=-1.5:LRA=11 -ar 44100 -c:a libmp3lame -b:a 128k "$OUT/$slug.mp3"
  list="$list{\"file\":\"$slug.mp3\",\"title\":\"$title\"},"
done
echo "[${list%,}]" > "$OUT/tracks.json"
du -sh "$OUT"
