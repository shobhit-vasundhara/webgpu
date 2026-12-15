import type { InputSystem } from '../game/input';
import { h } from './dom';

/** On-screen controls for phones. Several fingers can hold different buttons at once. */
export function touchPad(input: InputSystem) {
  const held = new Set<string>(); input.touch = held;
  const b = (id: string, label: string) => h('button.t-' + id, { tabIndex: -1, ariaLabel: id, onpointerdown: (e: PointerEvent) => { e.preventDefault(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); held.add(id); if (id === 'drift') input.driftTap(); }, onpointerup: () => held.delete(id), onpointercancel: () => held.delete(id), oncontextmenu: (e: Event) => e.preventDefault() }, label);
  return h('div.touch', {}, b('left', '◀'), b('right', '▶'), b('brake', 'Brake'), b('drift', 'Drift'), b('nitro', 'Nitro'));
}
