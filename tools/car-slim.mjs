/** Distant cars: a few plain materials, so each car costs few draw calls. */
export function slim(doc) {
  const made = {};
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    const src = p.getMaterial(), n = src?.getName() ?? '';
    const key = /^Tire/.test(n) ? 'Tire' : n === 'Tail' ? 'Brakelight' : n === 'Lamp' || n === 'Headglass' ? 'Headlight' : /^Wheel/.test(n) ? 'Rim2' : /^(Disc|Brake$)/.test(n) ? 'Rim1' : /^(Paint|Glass|Brakelight|Headlight|Rim)/.test(n) ? n : n === 'Signallight' ? 'Brakelight' : 'Dark';
    made[key] ??= doc.createMaterial(key).setBaseColorFactor(key === 'Dark' ? [0.025, 0.026, 0.028, 1] : src.getBaseColorFactor()).setRoughnessFactor(key === 'Dark' ? 0.6 : src.getRoughnessFactor()).setMetallicFactor(key === 'Dark' ? 0 : src.getMetallicFactor());
    p.setMaterial(made[key]);
    for (const s of p.listSemantics()) if (s !== 'POSITION' && s !== 'NORMAL') p.setAttribute(s, null);
  }
}

