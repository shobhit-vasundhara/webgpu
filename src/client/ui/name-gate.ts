import type { App } from '../app';
import { pingNow } from '../net/client';
import { h } from './dom';

/**
 * First visit: ask for the driver's name on a racing licence that fills in as they type.
 * A name is required to continue; it is asked once per browser and can be changed later in Profile.
 */
export function askName(app: App) {
  const s = app.settings;
  const plate = h('strong.lic-name', {}, '');
  const num = h('b.lic-num', {}, '');
  const input = h<HTMLInputElement>('input.lic-input', { maxLength: 16, placeholder: 'Type your name', autocomplete: 'nickname', spellcheck: false, ariaLabel: 'Driver name' });
  const go = h<HTMLButtonElement>('button.primary', { type: 'submit', disabled: true }, 'Sign licence');
  const draw = () => {
    const v = input.value.trim();
    plate.textContent = v || 'Your name';
    plate.classList.toggle('empty', !v);
    let n = 7; for (const c of v) n = (n * 31 + c.charCodeAt(0)) % 99; num.textContent = String(n + 1).padStart(2, '0');
    go.disabled = v.length < 2;
  };
  const close = (name: string) => {
    s.named = true; s.name = name; app.save(); pingNow();
    wrap.classList.add('out'); setTimeout(() => wrap.remove(), 260);
    if (app.screen === 'welcome' || app.screen === 'menu' || app.screen === 'profile') app.go(app.screen);
  };
  input.addEventListener('input', draw);
  const form = h('form.lic-form', { onsubmit: (e: Event) => { e.preventDefault(); const v = input.value.trim(); if (v.length >= 2) close(v); } },
    h('div.lic', {},
      h('div.lic-top', {}, h('span', {}, 'Apex Horizon'), h('span', {}, 'Racing licence')),
      h('div.lic-body', {}, num, h('div', {}, h('small', {}, 'Driver'), plate)),
      h('div.lic-flag', {})),
    h('p.lic-lead', {}, 'Other drivers see this name on your car and in the lobby.'),
    input,
    h('div.lic-actions', {}, go));
  const wrap = h('div.lic-wrap', { onkeydown: (e: KeyboardEvent) => { e.stopPropagation(); } }, form);
  draw(); document.getElementById('ui')!.append(wrap); setTimeout(() => input.focus(), 50);
}
