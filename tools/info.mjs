import { NodeIO } from '@gltf-transform/core';
const io = new NodeIO();
const doc = await io.read(process.argv[2]);
const root = doc.getRoot();
let v=0, idx=0, prims=0, tex=0;
for (const m of root.listMeshes()) for (const p of m.listPrimitives()) {
  prims++; const pos = p.getAttribute('POSITION'); if (pos) v += pos.getCount();
  const ind = p.getIndices(); if (ind) idx += ind.getCount();
}
tex = root.listTextures().length;
console.log(JSON.stringify({verts:v, indices:idx, prims, textures:tex, meshes:root.listMeshes().length}));
