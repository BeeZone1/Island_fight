#!/bin/sh
# Собирает фоновую музыку: из каждой папки Music/<Название>/ берёт только полный микс
# "<Название> - 48kHz.wav" (без стемов отдельных инструментов), выравнивает громкость
# (-18 LUFS) и кодирует в mp3 128 kbps. Если распакованной папки нет, достаёт микс из
# Music/<Название>.rar. Требует ffmpeg (и bsdtar для rar — есть в macOS).
# Результат: client/music/*.mp3 + tracks.json — это уходит в git и на хостинг.
set -e
cd "$(dirname "$0")/.."
SRC=Music
OUT=client/music
rm -rf "$OUT" && mkdir -p "$OUT"
list=""
n=0

encode() { # $1 — slug, $2 — заголовок; wav приходит со stdin
  ffmpeg -hide_banner -loglevel error -y -i pipe:0 -af loudnorm=I=-18:TP=-1.5:LRA=11 -ar 44100 -c:a libmp3lame -b:a 128k "$OUT/$1.mp3"
  list="$list{\"file\":\"$1.mp3\",\"title\":\"$2\"},"
  n=$((n + 1))
}

for dir in "$SRC"/*/; do
  [ -d "$dir" ] || continue
  title=$(basename "$dir")
  # без учёта регистра: в одном из паков «Sea»/«sea» написано по-разному
  wav=$(find "$dir" -maxdepth 1 -type f -iname "$title - 48kHz.wav" | head -1)
  [ -z "$wav" ] && { echo "пропуск (нет полного микса): $title"; continue; }
  echo "→ $title"
  encode "$(echo "$title" | tr 'A-Z ' 'a-z-')" "$title" < "$wav"
done

# папки нет, но есть архив — берём из него
for rar in "$SRC"/*.rar; do
  [ -f "$rar" ] || continue
  title=$(basename "$rar" .rar)
  [ -d "$SRC/$title" ] && continue
  wav=$(bsdtar -tf "$rar" | grep -i -- "/$title - 48kHz.wav$" | head -1)
  [ -z "$wav" ] && { echo "пропуск: $rar"; continue; }
  echo "→ $title (из rar)"
  bsdtar -xOf "$rar" "$wav" | encode "$(echo "$title" | tr 'A-Z ' 'a-z-')" "$title"
done

[ "$n" -gt 0 ] || { echo "Не нашёл ни одного трека в $SRC/"; exit 1; }
echo "[${list%,}]" > "$OUT/tracks.json"
echo "Треков: $n"; du -sh "$OUT"
