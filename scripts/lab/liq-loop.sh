#!/bin/bash
# Labo temporaire : plusieurs passages de build-outils à la suite pour remplir la carte dans le temps (bêta).
set -u
mkdir -p prev out
N=${N:-8}
for i in $(seq 1 $N); do
  start=$(date +%s)
  if [ $i -eq $N ]; then export PUBLISH=false; else export PUBLISH=true; fi
  node scripts/build-outils.mjs --out out --previous prev/outils.json > log-$i.txt 2>&1 || true
  grep -E "Liquidations|Carte" log-$i.txt | cut -c1-300
  cp out/outils.json prev/outils.json; cp out/liq-history.json prev/liq-history.json
  [ $i -eq $N ] && grep -E "OUTILS_JSON|LIQHIST_JSON" log-$i.txt
  el=$(( $(date +%s) - start )); [ $i -lt $N ] && sleep $(( SLOT_S - el > 0 ? SLOT_S - el : 0 ))
done
