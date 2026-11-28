import { NodeIO } from '@gltf-transform/core';
const io = new NodeIO();
for (const name of process.argv.slice(2)) {
  const doc = await io.read(`../model_raw/${name}.glb`);
  const root = doc.getRoot();
  root.listAnimations().forEach((a) => a.dispose());
  // 去掉没有被网格引用的贴图通道
  await io.write(`../model_raw/${name}-static.glb`, doc);
  console.log(name, 'ok');
}
