#!/bin/bash
#  utils/build_rd5.sh data/malopolskie_wild.osm.pbf segments_malopolska
set -e
PBF=$(realpath "$1")
OUT=$(realpath -m "$2")
BR=~/zsd2/brouter
JAR=$BR/brouter-1.7.10/brouter-1.7.10-all.jar
LOOK=$BR/brouter-1.7.10/profiles2/lookups.dat
PROF=$BR/src/misc/profiles2
HIKE=$BR/brouter-1.7.10/profiles2/trekking.brf
MEM=-Xmx4g

WORK=$BR/work_$(date +%s)
mkdir -p "$WORK" "$OUT" && cd "$WORK"
mkdir nodetiles waytiles waytiles55 nodes55 unodes55 segments srtm1 srtm3

java $MEM -cp $JAR -Ddeletetmpfiles=true -DuseDenseMaps=true \
  btools.mapcreator.OsmFastCutter $LOOK nodetiles waytiles nodes55 waytiles55 \
  bordernids.dat relations.dat restrictions.dat \
  $PROF/all.brf $HIKE $PROF/softaccess.brf "$PBF"

java $MEM -cp $JAR -Ddeletetmpfiles=true -DuseDenseMaps=true \
  btools.mapcreator.PosUnifier nodes55 unodes55 bordernids.dat bordernodes.dat srtm1 srtm3

java $MEM -cp $JAR -DuseDenseMaps=true -DskipEncodingCheck=true \
  btools.mapcreator.WayLinker unodes55 waytiles55 bordernodes.dat restrictions.dat \
  $LOOK $PROF/all.brf segments rd5

cp segments/*.rd5 "$OUT"/
ls -lh "$OUT"