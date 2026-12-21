#!/bin/sh
# Собирает нужные модели из assets/ в client/models/ (только то, что использует игра)
# и уменьшает текстуры растительности до 512px. Требует macOS (sips).
set -e
cd "$(dirname "$0")/.."
PK="assets/Pirate Kit - Nov 2023/glTF"
NK="assets/Stylized Nature MegaKit[Standard]/glTF"
OUT=client/models
rm -rf "$OUT" && mkdir -p "$OUT/pirate" "$OUT/nature"

for m in Characters_Captain_Barbarossa Characters_Anne Characters_Henry Characters_Mako Characters_Sharky Characters_Skeleton \
         Environment_PalmTree_1 Environment_PalmTree_2 Environment_PalmTree_3 \
         Environment_Rock_1 Environment_Rock_2 Environment_Rock_3 Environment_Rock_4 Environment_Rock_5 \
         Prop_Chest_Closed Prop_CannonBall Prop_Bomb Prop_Barrel Ship_Large Ship_Small Environment_Dock Environment_Skulls Environment_LargeBones; do
  cp "$PK/$m.gltf" "$OUT/pirate/"
done

for m in Bush_Common Bush_Common_Flowers Fern_1 Plant_1_Big Flower_3_Group Flower_4_Group Grass_Common_Tall Grass_Wispy_Tall; do
  cp "$NK/$m.gltf" "$NK/$m.bin" "$OUT/nature/"
done
# Leaves_*_C.png — красные маски под шейдер оригинального пака; берём белые версии
# без _C и красим листву в коде (client/assets.js, TINT)
for t in Leaves_TwistedTree Leaves_NormalTree Flowers Leaves Grass; do
  sips -Z 512 "$NK/$t.png" --out "$OUT/nature/$t.png" >/dev/null
done
sed -i '' 's/Leaves_TwistedTree_C\.png/Leaves_TwistedTree.png/; s/Leaves_NormalTree_C\.png/Leaves_NormalTree.png/' "$OUT"/nature/Bush_Common*.gltf
du -sh "$OUT" "$OUT"/*
