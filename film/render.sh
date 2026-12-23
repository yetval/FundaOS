#!/bin/bash
# render.sh <out root> h|v scene:shot:start:end:samples ...   frames already on disk are skipped
B=${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}; H=$(cd "$(dirname "$0")" && pwd); O=$1; M=$2; shift 2
[ "$M" = v ] && S="--w 1080 --h 1920 --vertical" || S="--w 1920 --h 1080"
for j in "$@"; do IFS=: read sc sh a b n <<< "$j"; X=""; [ -n "$sh" ] && X="--shot $sh"; d="$O/$M-$sc${sh:+-$sh}"; mkdir -p "$d"
 [ "$M$sc" = vfold ] && X="--card $H/fold/card-v.png"
 t=$(date +%s); "$B" -b --factory-startup -P "$H/$sc/scene.py" -- $X --out "$d" $S --samples $n --start $a --end $b > "$d.log" 2>&1; echo "$j $M: $(ls "$d" | wc -l) frames on disk, $(( $(date +%s)-t )) s"; done
