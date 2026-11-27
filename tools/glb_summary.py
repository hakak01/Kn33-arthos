# Prints ONLY a short summary of a .glb file (never its contents):
# file size, meshes, triangle count, bounding box in mm, compression extensions.
# Usage: python3 tools/glb_summary.py models/knee.glb
import json, os, struct, sys

path = sys.argv[1]
with open(path, 'rb') as f:
    magic, version, length = struct.unpack('<III', f.read(12))
    chunk_len, chunk_type = struct.unpack('<II', f.read(8))
    gltf = json.loads(f.read(chunk_len))  # JSON header only, binary data is not read

acc = gltf.get('accessors', [])
tris, verts = 0, 0
lo, hi = [1e9] * 3, [-1e9] * 3
for mesh in gltf.get('meshes', []):
    for p in mesh.get('primitives', []):
        pos = acc[p['attributes']['POSITION']]
        verts += pos['count']
        n = acc[p['indices']]['count'] if 'indices' in p else pos['count']
        tris += n // 3
        if 'min' in pos:
            lo = [min(a, b) for a, b in zip(lo, pos['min'])]
            hi = [max(a, b) for a, b in zip(hi, pos['max'])]

print(f"file: {os.path.getsize(path) / 1e6:.2f} MB, glTF {version}")
print(f"meshes: {len(gltf.get('meshes', []))}, nodes: {len(gltf.get('nodes', []))}, textures: {len(gltf.get('textures', []))}")
print(f"triangles: {tris}, vertices: {verts}")
print(f"extensions used: {gltf.get('extensionsUsed', [])}")
print("bbox size (mm, mesh units x1000, node transforms ignored):", [round((h - l) * 1000, 1) for l, h in zip(lo, hi)])
has_tf = [n for n in gltf.get('nodes', []) if any(k in n for k in ('matrix', 'scale', 'rotation', 'translation'))]
print(f"nodes with transforms: {len(has_tf)}")
