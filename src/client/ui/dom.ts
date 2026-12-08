type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;
/** Tiny element builder: h('button.primary', { onclick }, 'Race'). Text is always inserted as text, never as HTML. */
export function h<K extends HTMLElement = HTMLElement>(spec: string, props: Props = {}, ...kids: (Child | Child[])[]): K {
  const [tag, ...cls] = spec.split('.'), e = document.createElement(tag || 'div');
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style') e.style.cssText = String(v);
    else if (k in e && k !== 'list') (e as any)[k] = v; else e.setAttribute(k, String(v));
  }
  e.append(...kids.flat().filter((x): x is Node | string => x !== null && x !== undefined && x !== false));
  return e as K;
}
export const clock = (s: number) => { if (!(s > 0)) return '--:--.---'; const ms = Math.round(s * 1000); return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`; };
export const ordinal = (n: number) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
const NS = 'http://www.w3.org/2000/svg';
export function svg(tag: string, a: Record<string, string | number>, ...kids: Node[]) { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v)); e.append(...kids); return e; }
/** Outline of a circuit, shared by menus and the HUD map. */
export function outline(px: Float64Array, pz: Float64Array) {
  let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
  for (let i = 0; i < px.length; i++) { a = Math.min(a, -px[i]); b = Math.max(b, -px[i]); c = Math.min(c, -pz[i]); d = Math.max(d, -pz[i]); }
  const s = 100 / Math.max(b - a, d - c), ox = (100 - (b - a) * s) / 2, oz = (100 - (d - c) * s) / 2;
  const at = (x: number, z: number): [number, number] => [(-x - a) * s + ox, (-z - c) * s + oz];
  let path = ''; for (let i = 0; i < px.length; i += 4) { const [x, y] = at(px[i], pz[i]); path += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; }
  return { path: path + 'Z', at };
}
