# Credits

## Atlas knee (models/atlas/)
The atlas knee is made from **Open Knee(s)**, specimen **oks001** (right knee, male, 71 years), surfaces
`oks001_MRC_{FMB,FMC,TBB,TBC-M,TBC-L,PTB,PTC,MNS-M,MNS-L,ACL,PCL}_*.stl` from the public Open Knee(s) source
repository (https://simtk.org/svn/openknee/oks/oks001/dat/Geometry, project page https://simtk.org/projects/openknee).

- Copyright: Open Knee(s) Development Team.
- Licence: Creative Commons Attribution-ShareAlike 3.0 Unported (CC BY-SA 3.0),
  https://creativecommons.org/licenses/by-sa/3.0/
- Reference: Erdemir A. Open Knee: open source modeling and simulation in knee biomechanics.
  Journal of Knee Surgery 2016;29:107–116 (as cited by the Open Knee(s) project page).
- Changes made here (tools/parts/atlas.mjs): fewer triangles (meshoptimizer), size and shape fitted to our Sawbones scan
  (rigid + size fit, then a smooth non-rigid warp), menisci re-shaped onto our silicone menisci, ACL and PCL rebuilt as
  bands between the original footprints, saved as a Draco-compressed glTF, plus a signed distance field.

- Phase 3 (tools/parts/soft.mjs): soft tissue made around the fitted atlas (synovial lining + suprapatellar pouch +
  infrapatellar fat pad as one surface, medial plica, ligamentum mucosum, synovial fronds) and a cavity field
  (soft.glb, soft.json, soft_cavity.bin). Built on the atlas, so shared under the same licence.

- Disease phase 1 (tools/parts/tears.mjs): torn copies of the fitted atlas menisci (a thin slit cut in: longitudinal,
  bucket handle, horizontal, flap, root, radial) in models/atlas/tears/ (*.glb, tears.json). Built on the atlas, so shared
  under the same licence.

- Disease phase 2 (tools/parts/acl.mjs): the fitted atlas ACL and PCL measured as bands (centre line + cross-sections, in
  models/atlas/acl.json); the torn ACL cases are built from it in the app (js/aclmath.js). Built on the atlas, so shared under
  the same licence.

Because of the ShareAlike term, **`models/atlas/` (atlas.glb, joint_sdf.bin, manifest.json, soft.glb, soft.json,
soft_cavity.bin, tears/, acl.json) is shared under CC BY-SA 3.0**
too. This does not change the licence of the rest of the app. The original STL files are not in this repository:
`tools/atlas/fetch.sh` downloads them.

## Software
- three.js 0.176.0 (MIT), three-mesh-bvh 0.9.1 (MIT): loaded from jsDelivr.
- Dev tools only (tools/parts, not used by the app): glTF Transform 4.5.1 (MIT), draco3dgltf 1.5.7 (Apache-2.0),
  meshoptimizer 0.22.0 (MIT), jpeg-js (BSD-3-Clause).
