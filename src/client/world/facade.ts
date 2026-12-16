import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, float, floor, fract, fwidth, hash, max, min, mix, normalWorldGeometry, positionWorld, reflect, smoothstep, step, vec2, vec3 } from 'three/tsl';
import { grain } from '../render/noise';
import { detail } from '../render/quality';

/** Wall systems of the city blocks. */
export const BRICK = 0, STONE = 1, RIBBON = 2, GLASS = 3;

const edge = (v: any, lo: any, hi: any, aa: any): any => smoothstep(float(lo).sub(aa), float(lo).add(aa), v).mul(smoothstep(float(hi).add(aa), float(hi).sub(aa), v));

/** What is seen through a pane: the ray is followed into a plain box of a room, so walls, floor and ceiling slide past one
 *  another as the car goes by. Nothing is modelled; it costs a few divisions. `at` is the point on the pane in metres
 *  from the room's lower left corner, `ray` the view direction per metre of depth. */
function room(at: any, ray: any, size: [any, any, number]) {
  const [w, h, d] = size;
  const tx = mix(at.x, float(w).sub(at.x), step(0, ray.x)).div(ray.x.abs().max(0.001)), ty = mix(at.y, float(h).sub(at.y), step(0, ray.y)).div(ray.y.abs().max(0.001));
  const t = min(min(tx, ty), d), back = step(float(d).sub(0.001), t), level = step(ty, tx).mul(float(1).sub(back)); // level: floor or ceiling
  const p = at.add(ray.mul(t)), up = step(0, ray.y);
  return { t, back, ceiling: level.mul(up), floor: level.mul(float(1).sub(up)), across: mix(t, p.x, back), y: p.y, fade: float(1).sub(t.div(d).mul(0.45)) };
}

/** One material for every block in the city. Vertex data says which wall system a building has, its stone or brick colour
 *  and how wide a window bay is, so bays always fit the wall. Windows are set back into masonry, with frames, sills and
 *  rooms behind them; below 5 m are shopfronts. Everything fades to its average once it is smaller than a pixel. `backdrop` leaves out
 *  what cannot be made out on towers behind the street: rooms, shop stock and courses of brick. */
export function facadeMaterial(night: boolean, backdrop = false) {
  const m = new THREE.MeshStandardNodeMaterial(), uv: any = attribute('uv', 'vec2'), seed: any = floor((attribute('seed', 'float') as any).add(0.5)), skin: any = attribute('skin', 'vec3'), look: any = attribute('look', 'vec2'), n: any = normalWorldGeometry;
  const lite = detail.lite || backdrop, kind = floor(look.x.add(0.5)), bay = look.y, brick = step(kind, 0.5), glassy = step(2.5, kind), ribbon = step(1.5, kind).mul(float(1).sub(glassy)), stone = float(1).sub(brick).sub(glassy).sub(ribbon), masonry = brick.add(stone);
  const wall = step(n.y.abs(), 0.5), up = step(5, uv.y);
  const v = positionWorld.sub(cameraPosition).normalize(), dz = v.dot(n).abs().max(0.15), ray = vec2(v.dot(vec3(n.z, 0, n.x.negate())).div(dz), v.y.div(dz));
  const size = vec2(bay, 3.5), q: any = uv.sub(vec2(0, 5)).div(size), id: any = floor(q), f: any = fract(q), px = max(fwidth(uv.x), fwidth(uv.y)), lod = smoothstep(0.35, 1.5, px), aa: any = px.div(size.x).mul(0.7).add(0.004);

  // --- Upper floors ---
  const x0 = masonry.mul(0.2).add(0.015), y0 = brick.mul(0.22).add(stone.mul(0.17)).add(ribbon.mul(0.3)).add(glassy.mul(0.02)), y1 = float(0.98).sub(brick.mul(0.16)).sub(stone.mul(0.1)).sub(ribbon.mul(0.12));
  const opening = edge(f.x, x0, float(1).sub(x0), aa).mul(edge(f.y, y0, y1, aa));
  // The pane sits back in the wall, so from an angle the reveal hides one side of it.
  const set = masonry.mul(0.24).add(ribbon.mul(0.14)).add(0.02), g = f.add(ray.mul(set).div(size));
  const pane = edge(g.x, x0, float(1).sub(x0), aa).mul(edge(g.y, y0, y1, aa)).mul(opening), reveal = opening.sub(pane).max(0);
  const bar = (p: any, at: any, w: number, s: any) => smoothstep(float(w).div(s).add(aa), float(w).div(s).sub(aa).max(0), p.sub(at).abs());
  const frame = max(max(bar(g.x, x0, 0.06, size.x), bar(g.x, float(1).sub(x0), 0.06, size.x)), max(max(bar(g.y, y0, 0.07, 3.5), bar(g.y, y1, 0.06, 3.5)), max(bar(g.x, 0.5, 0.03, size.x).mul(masonry), bar(g.y, masonry.mul(0.32).add(0.24), 0.035, 3.5).mul(float(1).sub(ribbon))))).mul(pane);
  const glass = mix(pane.mul(float(1).sub(frame)), masonry.mul(-0.32).add(0.72), lod).mul(up).mul(wall);
  const spandrel = glassy.mul(smoothstep(0.25, 0.23, g.y)).mul(0.75);
  const face = floor(n.x.mul(7).add(n.z.mul(13)).add(40)), suite = floor(id.x.div(floor(hash(seed.add(id.y)).mul(3)).add(1))), key = floor(suite.add(id.y.mul(57)).add(seed.mul(131)).add(face.mul(977))), rnd = hash(key);
  const office = step(0.86, hash(id.y.add(seed.mul(17)).add(900))), share = night ? hash(seed.add(21)).mul(0.26).add(0.14) : float(0.07), lit = max(step(rnd, share), office.mul(step(rnd, night ? 0.85 : 0.35)));
  const tint = mix(vec3(1, 0.66, 0.36), vec3(0.72, 0.85, 1), max(office, step(0.7, hash(key.add(77))))), level = hash(key.add(31)).mul(0.6).add(0.35);
  let inside: any = vec3(0.4);
  if (!lite) {
    const r = room(f.mul(size), ray, [size.x, 3.5, 4.5]), wallTone = mix(vec3(0.5, 0.46, 0.4), vec3(0.42, 0.46, 0.5), hash(key.add(5)));
    const things = step(r.y, hash(floor(r.across.mul(1.7)).add(key)).mul(1.5).add(0.2)).mul(r.back); // furniture against the back wall
    inside = mix(wallTone, vec3(0.08, 0.07, 0.06), things.mul(0.75)).mul(float(1).sub(r.ceiling)).mul(float(1).sub(r.floor)).add(vec3(0.75).mul(r.ceiling)).add(vec3(0.16, 0.12, 0.09).mul(r.floor)).mul(r.fade);
  }
  const drawn = hash(key.add(id.x).add(55)), blind = step(float(1).sub(drawn.mul(0.75)).mul(y1.sub(y0)).add(y0), g.y).mul(step(0.35, drawn)).mul(float(1).sub(glassy.mul(0.6)));
  const rooms = mix(inside, vec3(0.62, 0.58, 0.5), blind.mul(0.85));
  const average = mix(vec3(1, 0.66, 0.38), vec3(0.66, 0.8, 1), hash(seed.add(8)).mul(0.6)).mul(share.add(0.06)).mul(night ? 0.2 : 0.03);
  const upper = mix(tint.mul(level).mul(rooms).mul(lit).mul(night ? 1.15 : 0.55).add(rooms.mul(night ? 0.004 : 0.05)), average, lod).mul(glass).mul(float(1).sub(spandrel));

  // --- Street level ---
  const shopW = bay.mul(2), su = uv.x.div(shopW), shop = floor(su).add(seed.mul(29)).add(face.mul(61)), sx: any = fract(su), m1 = sx.mul(shopW), saa = px.mul(0.7).add(0.004), sg = m1.add(ray.x.mul(0.35)), sy = uv.y.add(ray.y.mul(0.35));
  const door = step(0.45, hash(shop.add(3))), doorAt = shopW.mul(0.5), inDoor = door.mul(smoothstep(0.62, 0.6, sg.sub(doorAt).abs())), sill = mix(float(0.6), float(0.08), inDoor);
  const hole = edge(m1, 0.42, shopW.sub(0.42), saa).mul(edge(uv.y, 0.06, 3.45, saa)), shopPane = edge(sg, 0.42, shopW.sub(0.42), saa).mul(edge(sy, sill, 3.45, saa)).mul(hole);
  const sbar = (a: any, at: any, w: number) => smoothstep(float(w).add(saa), float(w).sub(saa).max(0), a.sub(at).abs());
  const posts = max(max(sbar(sg, doorAt.sub(0.6), 0.04), sbar(sg, doorAt.add(0.6), 0.04)), max(sbar(sy, 2.72, 0.04), max(sbar(sy, sill, 0.05), max(sbar(sg, 0.42, 0.06), sbar(sg, shopW.sub(0.42), 0.06))))).mul(shopPane);
  const shut = step(hash(shop.add(9)), night ? 0.3 : 0.14), slats = fract(uv.y.mul(7)).mul(0.3).add(0.7), low = float(1).sub(up).mul(wall), shopGlass = shopPane.mul(float(1).sub(posts)).mul(float(1).sub(shut)).mul(low);
  const mood = mix(vec3(1, 0.8, 0.56), vec3(0.86, 0.94, 1), step(0.6, hash(shop.add(4))));
  let stock: any = vec3(0.4, 0.34, 0.28);
  if (!lite) {
    const r = room(vec2(m1, uv.y), ray, [shopW, 3.6, 6]), shelf = r.y.mul(2.1), col = floor(r.across.mul(7)), row = floor(shelf), item = hash(col.add(row.mul(37)).add(shop.mul(13)));
    const goods = mix(vec3(0.5, 0.2, 0.12), mix(vec3(0.18, 0.3, 0.42), vec3(0.75, 0.66, 0.46), step(0.66, item)), step(0.33, item)).mul(hash(item.mul(91)).mul(0.3).add(0.25));
    const racks = mix(goods, vec3(0.1, 0.085, 0.07), max(step(fract(shelf), 0.12), step(item.mul(0.5).add(0.5), fract(shelf)))), wallSide = float(1).sub(r.ceiling).sub(r.floor);
    const lamps = step(0.8, fract(r.t.mul(0.75))).mul(r.ceiling);
    stock = mix(vec3(0.5, 0.46, 0.4), racks, step(r.y, 1.95).mul(r.back).mul(step(0.3, hash(shop.add(17))))).mul(wallSide).add(vec3(0.5).add(lamps.mul(3.5)).mul(r.ceiling)).add(vec3(0.26, 0.19, 0.13).mul(r.floor)).mul(r.fade);
  }
  const shops = mood.mul(stock).mul(shopGlass).mul(night ? 0.8 : 0.36);

  // --- Masonry ---
  const fine = (s: number) => smoothstep(s * 0.5, s * 0.12, px);
  const row = uv.y.div(0.085), run = uv.x.div(0.26).add(floor(row).mul(0.5)), mortar = max(step(0.86, fract(row)), step(0.95, fract(run)));
  const block = uv.y.div(0.7), along = uv.x.div(1.4).add(floor(block).mul(0.5)), joint = max(step(0.97, fract(block)), step(0.985, fract(along)));
  const panel = max(smoothstep(0.015, 0.008, f.x.min(float(1).sub(f.x))), smoothstep(0.008, 0.004, f.y)).mul(float(1).sub(lod));
  const weather = grain(vec2(uv.x.mul(0.5).add(seed), uv.y.mul(0.11))).mul(0.16).add(grain(vec2(uv.x.mul(2.4), uv.y.mul(1.7).add(seed))).mul(0.07)).add(0.97);
  let face0: any = skin.mul(weather);
  if (!lite) face0 = face0.mul(mix(float(1), mix(hash(floor(run).add(floor(row).mul(131))).mul(0.4).add(0.8), float(1.45), mortar), brick.mul(fine(0.085)))).mul(float(1).sub(joint.mul(stone).mul(fine(0.4)).mul(0.35))).mul(float(1).sub(panel.mul(ribbon).mul(0.4)));
  // Pale sills and lintels on the old fronts, and the shade each throws on the wall under it.
  const beside = edge(f.x, x0.sub(0.04), float(1.04).sub(x0), aa).mul(masonry).mul(up).mul(float(1).sub(lod)), sills = max(edge(f.y, y0.sub(0.045), y0, aa), edge(f.y, y1, y1.add(0.06), aa)).mul(beside), under = edge(f.y, y0.sub(0.1), y0.sub(0.045), aa).mul(beside);
  face0 = mix(face0, vec3(0.5, 0.47, 0.42), sills.mul(0.75)).mul(float(1).sub(under.mul(0.4)));
  const metal = mix(vec3(0.045, 0.045, 0.05), vec3(0.55, 0.54, 0.5), step(0.6, hash(seed.add(61))).mul(masonry)), stoneBase = skin.mul(0.55).add(vec3(0.07)).mul(weather);
  // The wall around the shops: dark plinth, piers, then a pale band under the first floor.
  const streetWall = mix(mix(stoneBase, vec3(0.05, 0.05, 0.055), step(uv.y, 0.5)), skin.mul(0.5).add(vec3(0.2)), step(4.62, uv.y));
  const shutter = vec3(0.3, 0.31, 0.32).mul(slats), dim = mix(float(0.38), float(0.6), smoothstep(0, 1, uv.y.div(3.4)).oneMinus());
  let c: any = mix(face0, mix(mix(face0.mul(0.4), metal, frame.add(pane.sub(reveal)).clamp(0, 1)), metal, frame), opening.mul(up).mul(float(1).sub(lod)));
  const street = mix(streetWall, mix(mix(streetWall.mul(dim), metal, posts.add(step(sy, sill)).clamp(0, 1)), shutter, shut), hole);
  c = mix(c, street, float(1).sub(up)); c = mix(vec3(0.2, 0.2, 0.2).mul(weather), c, wall); // roofs are felt and gravel

  // --- Glass --- It mirrors the sky above and a jagged skyline below, each pane a hair out of true.
  const glaze = max(glass, shopGlass), tilt = hash(id.x.add(id.y.mul(71)).add(seed)).sub(0.5).mul(0.05).mul(float(1).sub(lod)), mirror = reflect(v, n), bearing = mirror.x.div(mirror.z.abs().add(0.35)).mul(5), skyline = hash(floor(bearing.add(seed))).mul(0.3).add(0.04);
  const open = smoothstep(skyline.sub(0.02), skyline.add(0.03), mirror.y.add(tilt)).mul(0.8).add(0.2);
  const coat = mix(vec3(0.3, 0.36, 0.4), vec3(0.42, 0.47, 0.5), hash(seed.add(71)));
  m.colorNode = mix(c, coat.mul(mix(float(0.8), float(0.45), spandrel)), glaze);
  m.metalnessNode = glaze.mul(glassy.mul(up).mul(0.35).add(night ? 0.3 : 0.5)); m.roughnessNode = mix(float(0.86), float(0.07), glaze);
  m.aoNode = mix(float(1).sub(reveal.mul(0.55).mul(up)), open, glaze);
  // Lamps and shop lights wash the lower floors at night.
  const wash = c.mul(vec3(1, 0.78, 0.56)).mul(uv.y.div(-13).exp().mul(0.62).add(0.07)).mul(float(1).sub(glaze)).mul(wall);
  m.emissiveNode = upper.add(shops).add(night ? wash : vec3(0)); return m;
}
