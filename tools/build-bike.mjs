// Seats a rider on a motorcycle and writes the pair to assets-src/cars, ready for tools/build-real-cars.mjs.
// Run: node tools/build-bike.mjs && node tools/build-real-cars.mjs supersport
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import sharp from 'sharp';
import { Matrix4, Quaternion, Vector3 } from 'three';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), V = (x, y, z) => new Vector3(x, y, z);
const bike = await io.read('assets-src/bikes/supersport.glb'), rider = await io.read('assets-src/bikes/rider.glb');
const SIZE = 0.364; // the rider's source units to metres: 1.72 m tall

// The skeleton as plain world matrices, so a bone can be turned about its own joint and take its children along.
const skin = rider.getRoot().listSkins()[0], bones = skin.listJoints(), grow = new Matrix4().makeScale(SIZE, SIZE, SIZE);
const world = new Map(bones.map((b) => [b, new Matrix4().fromArray(b.getWorldMatrix()).premultiply(grow)]));
const bone = (name) => bones.find((b) => b.getName().startsWith(`Bip001 ${name}_`)), at = (name) => new Vector3().setFromMatrixPosition(world.get(bone(name)));
const family = (b) => [b, ...b.listChildren().filter((c) => world.has(c)).flatMap(family)];
function turn(name, q) {
  const p = at(name), m = new Matrix4().makeTranslation(p).multiply(new Matrix4().makeRotationFromQuaternion(q)).multiply(new Matrix4().makeTranslation(p.clone().negate()));
  for (const b of family(bone(name))) world.get(b).premultiply(m);
}
const bend = (name, degrees, axis = V(1, 0, 0)) => turn(name, new Quaternion().setFromAxisAngle(axis, degrees * Math.PI / 180));
const aim = (name, tip, to) => turn(name, new Quaternion().setFromUnitVectors(at(tip).sub(at(name)).normalize(), to.clone().sub(at(name)).normalize()));
/** Reaches `to` with a two-bone limb, its middle joint pushed toward `pole`. */
function reach(top, mid, end, to, pole) {
  const a = at(top), l1 = at(mid).distanceTo(a), l2 = at(end).distanceTo(at(mid)), dir = to.clone().sub(a), d = Math.min(dir.length(), (l1 + l2) * 0.995); dir.normalize();
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), out = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
  aim(top, mid, a.clone().addScaledVector(dir, along).addScaledVector(out, Math.sqrt(Math.max(0, l1 * l1 - along * along)))); aim(mid, end, a.addScaledVector(dir, d));
}
/** Turns a bone so that one direction of it, and roughly a second, end up where asked. */
function orient(name, d, t, toD, toT) {
  const frame = (x, y) => { const a = x.clone().normalize(), c = a.clone().cross(y).normalize(); return new Matrix4().makeBasis(a, c.clone().cross(a), c); };
  turn(name, new Quaternion().setFromRotationMatrix(frame(toD, toT).multiply(frame(d, t).transpose())));
}

// Sport position: hips on the seat, back low over the tank, eyes on the road.
bend('Spine', 44); bend('Spine1', 15); bend('Spine2', 8); bend('Neck', -18); bend('Head', -34);
const hips = at('L Thigh').add(at('R Thigh')).multiplyScalar(0.5), seat = V(0, 0.93, -0.4).sub(hips);
for (const m of world.values()) m.premultiply(new Matrix4().makeTranslation(seat));
for (const [k, s] of [['L', 1], ['R', -1]]) {
  reach(`${k} Thigh`, `${k} Calf`, `${k} Foot`, V(s * 0.21, 0.455, -0.36), V(s * 0.28, 0.25, 1));
  aim(`${k} Foot`, `${k} Toe0`, at(`${k} Foot`).add(V(s * 0.12, -0.42, 1)));
  reach(`${k} UpperArm`, `${k} Forearm`, `${k} Hand`, V(s * 0.285, 1.0, 0.275), V(s * 1, -0.55, -0.35));
  orient(`${k} Hand`, at(`${k} Finger2`).sub(at(`${k} Hand`)), at(`${k} Finger1`).sub(at(`${k} Finger4`)), V(s * 0.12, -0.22, 1), V(-s, 0.1, 0));
  for (const f of [1, 2, 3, 4]) { bend(`${k} Finger${f}`, 55); bend(`${k} Finger${f}1`, 65); bend(`${k} Finger${f}2`, 40); }
}

// Bake the pose into the mesh.
const node = rider.getRoot().listNodes().find((n) => n.getSkin()), src = node.getMesh().listPrimitives()[0], inverse = skin.getInverseBindMatrices();
const move = bones.map((b, i) => world.get(b).clone().multiply(new Matrix4().fromArray(inverse.getElement(i, []))));
const P = src.getAttribute('POSITION'), N = src.getAttribute('NORMAL'), J = src.getAttribute('JOINTS_0'), W = src.getAttribute('WEIGHTS_0'), count = P.getCount();
const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), p = V(), q = V(), o = V();
for (let i = 0; i < count; i++) {
  const j = J.getElement(i, []), w = W.getElement(i, []), sum = w.reduce((a, b) => a + b, 0) || 1; p.set(0, 0, 0); q.set(0, 0, 0);
  for (let k = 0; k < 4; k++) if (w[k]) { p.addScaledVector(o.fromArray(P.getElement(i, [])).applyMatrix4(move[j[k]]), w[k] / sum); q.addScaledVector(o.fromArray(N.getElement(i, [])).transformDirection(move[j[k]]), w[k] / sum); }
  p.toArray(pos, i * 3); q.normalize().toArray(nor, i * 3);
}
const buffer = bike.getRoot().listBuffers()[0], acc = (type, array) => bike.createAccessor().setType(type).setArray(array).setBuffer(buffer);
// The source is red from head to toe. The helmet stays so; the suit becomes black leather.
const art = src.getMaterial().getBaseColorTexture();
const cloth = (name, image, shade, rough) => bike.createMaterial(name).setRoughnessFactor(rough).setMetallicFactor(0).setBaseColorFactor([shade, shade, shade, 1]).setBaseColorTexture(bike.createTexture(name).setImage(image).setMimeType('image/png'));
const helmet = cloth('Rider Helmet', await sharp(art.getImage()).png().toBuffer(), 1, 0.25), suit = cloth('Rider Suit', await sharp(art.getImage()).greyscale().toColourspace('srgb').png().toBuffer(), 0.3, 0.5);
const head = bones.indexOf(bone('Head')), worn = (i) => J.getElement(i, []).some((j, k) => j === head && W.getElement(i, [])[k] > 0.5), faces = [[], []], I = src.getIndices().getArray();
for (let t = 0; t < I.length; t += 3) faces[[0, 1, 2].every((k) => worn(I[t + k])) ? 0 : 1].push(I[t], I[t + 1], I[t + 2]);
const P3 = acc('VEC3', pos), N3 = acc('VEC3', nor), UV = acc('VEC2', new Float32Array(src.getAttribute('TEXCOORD_0').getArray())), body = bike.createMesh('Rider');
[helmet, suit].forEach((m, i) => body.addPrimitive(bike.createPrimitive().setMaterial(m).setIndices(acc('SCALAR', new Uint32Array(faces[i]))).setAttribute('POSITION', P3).setAttribute('NORMAL', N3).setAttribute('TEXCOORD_0', UV)));
bike.getRoot().listScenes()[0].addChild(bike.createNode('Rider').setMesh(body));
await bike.transform(prune()); await io.write('assets-src/cars/supersport.glb', bike);
for (const n of ['Head', 'L Hand', 'L Forearm', 'L Calf', 'L Foot', 'L Toe0']) console.log(n, at(n).toArray().map((x) => x.toFixed(2)).join(' '));
