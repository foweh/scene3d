import { NodeIO } from '@gltf-transform/core';
const io = new NodeIO();
for (const [src, out] of process.argv.slice(2).map((s) => s.split(':'))) {
  const doc = await io.read(`../model_raw/${src}`);
  const root = doc.getRoot();
  const anims = root.listAnimations();
  const keep = anims.find((a) => /idle/i.test(a.getName())) || anims[0];
  anims.forEach((a) => { if (a !== keep) a.dispose(); });
  if (keep) keep.setName('pose');
  await io.write(`../model_raw/${out}`, doc);
  console.log(src, '→', out, 'anims', root.listAnimations().length);
}
