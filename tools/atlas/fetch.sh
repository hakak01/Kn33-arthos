#!/bin/bash
# Download the Open Knee(s) specimen oks001 surfaces (STL, mm, MRI frame) used by tools/parts/atlas.mjs.
# Public SVN, no login. Licence: CC BY-SA 3.0 (see CREDITS.md). Files go to tools/atlas/oks001/ (not committed).
set -e
cd "$(dirname "$0")"
B=https://simtk.org/svn/openknee/oks/oks001/dat/Geometry
mkdir -p oks001
for f in FMB_LVTIT_10 FMC_LVTIT_15 TBB_LVTIT_10 TBC-M_LVTIT_10 TBC-L_LVTIT_10 PTB_LVTIT_07 PTC_LVTIT_10 \
         MNS-M_LIT_08 MNS-L_LIT_08 ACL_LVTIT_04 PCL_LVTIT_04; do
  [ -s "oks001/$f.stl" ] || curl -sfL --retry 3 -o "oks001/$f.stl" "$B/oks001_MRC_$f.stl"
  echo "$f $(stat -c %s oks001/$f.stl) bytes"
done
