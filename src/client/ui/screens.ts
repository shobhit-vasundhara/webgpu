import { CARS, getCar, MAX_UPGRADE, PAINTS, ROOM_TUNE, tune, type CarSpec, type Paint, type UpgradeKind } from '../../shared/cars';
import { carClass, FILTERS, ORIGIN, RARITY, rating, showcase } from '../game/showroom';
import { CHAT_COLORS, colorFor } from '../../shared/chat';
import { MAX_PLAYERS } from '../../shared/constants';
import type { PlayerState, RoomState } from '../../shared/protocol';
import { isParty, MODE_INFO, needsContact } from '../../shared/party';
import { MODES, movement, SERIES, standings as order, type Mode } from '../../shared/series';
import { SIDE_COLOR } from '../fx/party-fx';
import { getTrack, TRACKS } from '../../shared/tracks';
import type { App } from '../app';
import { brief, CAR_STARS, EVENTS, eventOpen, goalText, levelCost, nextEvent, price, setLevel, TEST_MODE, totalStars, unlocked, type CareerEvent } from '../game/career';
import { DEFAULT_KEYS, type Action, type Settings } from '../game/settings';
import { ladder, type QualityName } from '../render/quality';
import * as net from '../net/client';
import { SPONSORS } from '../sponsors';
import type { GhostLap } from '../../shared/ghost';
import { bestLap } from '../game/laps';
import { rivalList, rivalOf, story, telling, verdict, type Change, type Rival } from '../game/rivals';
import { clock, h, ordinal, outline, svg } from './dom';

const back = (app: App, to: () => void) => h('button.back', { onclick: () => { app.audio.ui('back'); to(); } }, 'Back');
const head = (t: string, sub?: string) => h('header', {}, h('h1', {}, t), sub && h('p', {}, sub));
const trackMap = (id: string) => { const t = getTrack(id); return svg('svg', { viewBox: '-6 -6 112 112', class: 'shape' }, svg('path', { d: outline(t.px, t.pz).path })) as unknown as HTMLElement; };
const segmented = <T extends string | number>(items: [T, string][], value: T, set: (v: T) => void) => h('div.seg', { role: 'group' }, items.map(([v, label]) => h(v === value ? 'button.on' : 'button', { ariaPressed: String(v === value), onclick: (e: Event) => { for (const b of (e.currentTarget as HTMLElement).parentElement!.children) { b.classList.toggle('on', b === e.currentTarget); b.setAttribute('aria-pressed', String(b === e.currentTarget)); } set(v); } }, label)));

const MODE_ICON: Record<Mode, string> = {"race": "M5 3v18M5 4h13l-3 4 3 4H5", "drift": "M4 19c2-9 7-13 16-14M9 20c1-6 4-9 10-10", "team": "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20c0-4 2-6 5-6s4 1 4 3c0-2 1-3 4-3s5 2 5 6", "knockout": "M4 7h10M4 12h7M4 17h4M15 13l6 6M21 13l-6 6", "bomb": "M11 21a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM14 8l2-3c1-2 3-2 4 0M21 7l1 1M21 3l1-1", "paint": "M4 4h13v5H4zM17 6h3v5h-9v3M9.5 14h3v7h-3z", "mission": "M3 6h18v13H3zM3 7l9 7 9-7M12 17h.01", "cops": "M12 3l8 3v6c0 5-3 8-8 10-5-2-8-5-8-10V6zM9 12l2 2 4-5"};
/** One card per mode: a drawn icon, the name and the idea in a few words. Without `set` it shows the pick alone. */
const modePicker = (value: Mode, set?: (m: Mode) => void) => h('div.modes', { role: 'group', ariaLabel: 'Mode' }, (set ? MODES : [value]).map((m) => h(m === value ? 'button.on' : 'button', { disabled: !set, ariaPressed: String(m === value), onclick: () => set?.(m) },
  svg('svg', { viewBox: '0 0 24 24' }, svg('path', { d: MODE_ICON[m] })) as unknown as HTMLElement, h('b', {}, MODE_INFO[m].name), h('span', {}, MODE_INFO[m].text))));
const starRow = (n: number) => h('span.stars', { ariaLabel: `${n} of 3 stars` }, [0, 1, 2].map((i) => h(i < n ? 'i.on' : 'i', {}, '★')));

/** Automatic by default; manual hands the shifts to the driver. Read live, so it can change mid-race from the pause menu. */
export function gearbox(app: App) {
  const s = app.settings, keys = (a: 'shiftUp' | 'shiftDown') => s.keys[a].map(keyName).join('/');
  return [h('div.row', {}, 'Gearbox', segmented([['auto', 'Automatic'], ['manual', 'Manual']], s.gearbox, (v) => { s.gearbox = v; app.save(); })),
    h('p.hint', {}, `Manual: ${keys('shiftUp')} shifts up, ${keys('shiftDown')} down (pad: RB / LB). Shift as the rev bar flashes for a clean, quicker change.`)];
}

export function menu(app: App) {
  const next = nextEvent(app.settings);
  const item = (label: string, note: string, go: () => void, cls = '') => h('button.item' + cls, { onclick: go }, h('b', {}, label), h('span', {}, note));
  // The partner strip sits beside the menu, not in it, so it anchors to the screen corner and skips the slide-in.
  return h('div', {}, h('section.menu', {}, h('div.logo', {}, h('b', {}, 'Apex'), h('b', {}, 'Horizon')), h('nav', {},
    item(app.settings.races ? 'Continue' : 'Start racing', `${next.name}. ${brief(next)}`, () => void app.continueCareer(), '.first'), item('Play with friends', 'Open a room and share the link', () => app.go('online')), item('Career', `${totalStars(app.settings)} of ${EVENTS.length * 3} stars`, () => app.go('career')), item('Quick race', 'Any track, your rules', () => app.go('solo')), item('Tracks', 'Maps, jumps and boosts', () => app.go('tracks')),
    item('Garage', getCar(app.settings.car).name, () => app.go('garage')),
    item('Profile', app.settings.name, () => app.go('profile')), item('Settings', 'Graphics, sound, controls', () => app.go('settings')),
    item('Admin', 'Change how your vehicles drive', () => app.adminPanel.toggle()))),
    sponsors(), (queueMicrotask(net.drawOnline), h('div.online-count', { tabIndex: 0 })));
}

/** Partner logos under the menu. Each opens the partner's site, if it has one, in a new tab; a logo that fails to load falls back to its name. */
function sponsors() {
  return h('div.sponsors', {}, SPONSORS.map((sp) => {
    const logo = h('img', { src: sp.logo, alt: sp.name, draggable: false, onerror: (e: Event) => (e.currentTarget as HTMLElement).replaceWith(sp.name) });
    const el = sp.url ? h('a', { href: sp.url, target: '_blank', rel: 'noopener noreferrer sponsored', title: sp.line ? `${sp.name}: ${sp.line}` : sp.name }, logo) : h('span', { title: sp.name }, logo);
    if (sp.ink) { el.className = 'plate'; el.style.background = sp.bg[0]; el.style.color = sp.ink; }
    return el;
  }));
}

export function solo(app: App) {
  const el = h('section.panel.solo');
  const draw = () => {
    const track = trackPicker(app, app.track, (id) => app.setTrack(id)), drift = app.mode === 'drift', party = isParty(app.mode), info = MODE_INFO[app.mode];
    el.replaceChildren(h('div.scroll', {}, back(app, () => app.go('menu')), head('Quick race'), track,
      modePicker(app.mode, (v) => { const top = el.querySelector('.scroll')?.scrollTop ?? 0; app.mode = v; draw(); el.querySelector('.scroll')!.scrollTop = top; el.querySelector<HTMLElement>('.modes .on')?.focus({ preventScroll: true }); }),
      party && h('p.hint', {}, info.how), party && info.span && h('div.row', {}, info.span.title, segmented(info.span.options, app.span[app.mode] ?? info.span.usual, (v) => { app.span[app.mode] = v; })),
      // A drift run is a free-form practice session, not a race: rivals and difficulty are meaningless here.
      drift ? h('p.hint', {}, 'Chain slides for style points, no rivals, no clock to beat. Steer and hold the drift button to slide. Steer in for a tight line, let go of the steering for a wide one, and release the button to straighten up. To link slides, keep the button down and steer the other way.')
        : [h('div.row', {}, 'Rivals', segmented([...(party ? [] : [[0, 'None'] as [number, string]]), [3, '3'], [5, '5'], [7, '7']], party ? app.rivals || 3 : app.rivals, (v) => { app.rivals = v; })),
          h('div.row', {}, 'Difficulty', segmented([[0.35, 'Relaxed'], [0.75, 'Skilled'], [1.05, 'Expert']], app.difficulty, (v) => { app.difficulty = v; }))],
      ...gearbox(app)),
      h('div.solo-foot', {}, h('button.primary', { onclick: () => app.startQuick() }, drift ? 'Start drift run' : party ? `Start ${info.name}` : 'Start race')));
  };
  draw(); return el;
}
const MODE = { race: 'Race', time: 'Time attack', drift: 'Drift' };
const MODE_CLS = { race: 'm-race', time: 'm-time', drift: 'm-drift' };
export function career(app: App) {
  const s = app.settings, total = EVENTS.length * 3, got = totalStars(s);
  // A road, not a list: each event is a waypoint strung along one dashed route, the way a festival
  // map lays out its playlist - so progress reads as distance travelled, not just rows ticked off.
  return h('section.panel.career', {}, back(app, () => app.go('menu')), head('Career'),
    h('div.progress', {}, h('div', {}, h('i', { style: `transform:scaleX(${total ? got / total : 0})` })), h('span', {}, `${got} of ${total} stars. Earn one to open the next event.`)),
    h('div.trail', {}, EVENTS.map((e, i) => {
      const open = eventOpen(s, i), stars = s.stars[e.id] ?? 0, cls = `${nextEvent(s) === e ? '.next' : ''}${!open ? '.locked' : ''}${stars ? '.done' : ''}`;
      return h(`div.stop${cls}`, {}, h('i.node', {}, trackMap(e.track)),
        h('button', { disabled: !open, onclick: () => void app.startEvent(e) },
          h('div.row2', {}, h('b', {}, e.name), h(`i.chip.${MODE_CLS[e.mode]}`, {}, MODE[e.mode])),
          h('span', {}, TRACKS[e.track].name), h('span', {}, open ? brief(e) : '🔒 Locked'), starRow(stars)));
    })));
}
export function award(e: CareerEvent, stars: number, value: number, unlock: string) {
  return h('div.award', {}, starRow(stars), h('div', {}, h('b', {}, e.mode === 'drift' ? `${Math.round(value).toLocaleString('en')} drift points` : stars ? `${e.name} complete` : `${e.name}: not yet`), h('span', {}, `Goals: ${[0, 1, 2].map((i) => goalText(e, i)).join(', ')}`), unlock && h('strong', {}, `${unlock} unlocked`)));
}

/** Large annotated map with an elevation profile, over a live flight around the circuit. */
export function tracks(app: App) {
  const el = h('section.panel.atlas');
  const draw = () => {
    const t = getTrack(app.track), m = outline(t.px, t.pz), pin = (x: number, y: number, cls: string, r = 2.1) => svg('circle', { cx: x, cy: y, r, class: cls }), map = svg('svg', { viewBox: '-8 -8 116 116', class: 'bigmap' }, svg('path', { d: m.path, class: 'road' }), svg('path', { d: m.path, class: 'line' })), count = (k: string) => new Set(t.items.filter((i) => i.kind === k).map((i) => i.group)).size;
    for (const sec of t.def.sections) if (sec.kind === 'tunnel' || sec.kind === 'bridge') { let d = ''; for (let f = sec.from; f <= sec.to; f += 0.004) { const p = t.pose(f * t.length).pos, [x, y] = m.at(p.x, p.z); d += `${d ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; } map.append(svg('path', { d, class: sec.kind })); }
    for (const i of t.items) if (i.kind !== 'nitro' || i.lat === 0) { const p = t.pose(i.s).pos, [x, y] = m.at(p.x, p.z); map.append(pin(x, y, i.kind, i.kind === 'nitro' ? 1.2 : 2.1)); }
    const p0 = t.pose(0), [sx, sy] = m.at(p0.pos.x, p0.pos.z), a = (Math.atan2(-p0.fwd.z, -p0.fwd.x) * 180) / Math.PI; map.append(svg('path', { d: 'M-2.5 -4L5 0L-2.5 4Z', class: 'start', transform: `translate(${sx} ${sy}) rotate(${a})` }));
    const me = pin(0, 0, 'me', 2.8); map.append(me); const move = () => { if (!me.isConnected && started) return; started ||= me.isConnected; const p = t.pose(app.flown * t.length).pos, [x, y] = m.at(p.x, p.z); me.setAttribute('transform', `translate(${x} ${y})`); requestAnimationFrame(move); }; let started = false;
    let lo = Infinity, hi = -Infinity; for (const y of t.py) { lo = Math.min(lo, y); hi = Math.max(hi, y); } let d = 'M0 30'; for (let i = 0; i < t.count; i += 6) d += `L${((i / t.count) * 200).toFixed(1)} ${(28 - ((t.py[i] - lo) / Math.max(20, hi - lo)) * 24).toFixed(1)}`;
    const best = app.settings.best[t.def.id], fact = (label: string, value: string) => h('div', {}, h('dt', {}, label), h('dd', {}, value));
    // Only what this circuit has: no "0 boost pads". Class names carry a prefix, as .nitro alone is the bar in the race display.
    const key = (kind: string, one: string, many = `${one}s`) => { const n = count(kind); return n ? h(`li.k-${kind}`, {}, `${n} ${n === 1 ? one : many}`) : null; }, has = (kind: string) => t.def.sections.some((x) => x.kind === kind);
    const top = el.querySelector('.scroll')?.scrollTop ?? 0;
    const body = h('div.scroll', {}, back(app, () => app.go('menu')), head(t.def.name, t.def.subtitle),
      trackPicker(app, t.def.id, (id) => void app.setTrack(id).then(() => { if (el.isConnected) draw(); })),
      h('div.sheet', {}, map as unknown as HTMLElement, h('div', {},
        h('dl.facts', {}, fact('Length', `${(t.length / 1000).toFixed(1)} km`), fact('Laps', String(t.def.laps)), fact('Climb', hi - lo > 3 ? `${Math.round(hi - lo)} m` : 'Flat'), fact('Best lap', best ? clock(best) : 'None')),
        h('ul.legend', {}, h('li.k-start', {}, 'Start'), key('pad', 'boost pad'), key('ramp', 'jump'), key('nitro', 'nitro stop'), has('tunnel') && h('li.k-tunnel', {}, 'Tunnel'), has('bridge') && h('li.k-bridge', {}, 'Bridge')))),
      hi - lo > 3 ? h('div.profile', {}, svg('svg', { viewBox: '0 0 200 30', preserveAspectRatio: 'none' }, svg('path', { d: d + 'L200 30Z' })) as unknown as HTMLElement) : null);
    el.replaceChildren(body, h('div.solo-foot', {}, h('button.primary', { onclick: () => app.startQuick() }, 'Race here'))); body.scrollTop = top;
    requestAnimationFrame(move);
  };
  draw(); return el;
}

const nameField = (app: App) => h('label.row', {}, 'Your name', h('input', { value: app.settings.name, maxLength: 16, oninput: (e: Event) => { app.settings.name = (e.target as HTMLInputElement).value.trim() || app.settings.name; app.save(); } }));
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
/** A paint's button colours: one, or both of a skin's. */
const swatch = (p: Paint) => p.skin === 'sponsor' ? `--c:${hex(p.second!)};background:linear-gradient(115deg,${hex(p.second!)} 68%,#fff 68% 72%,${hex(p.color)} 72%)` : `--c:${hex(p.color)};${p.second === undefined ? '' : p.skin === 'fade' ? `background:linear-gradient(135deg,${hex(p.color)},${hex(p.second)})` : p.skin === 'stripes' ? `background:linear-gradient(90deg,${hex(p.color)} 30%,${hex(p.second)} 30% 45%,${hex(p.color)} 45% 55%,${hex(p.second)} 55% 70%,${hex(p.color)} 70%)` : `background:linear-gradient(${p.skin === 'slash' ? 115 : 180}deg,${hex(p.color)} 52%,${hex(p.second)} 52%)`}`;
const paintRow = (app: App, after: () => void) => h('div.paints', {}, PAINTS.map((p) => h(p.id === app.settings.paint ? 'button.on' : 'button', { title: p.name, ariaLabel: `${p.name} paint`, style: swatch(p), onclick: () => { app.settings.paint = p.id; app.saveCar(); after(); } })));
/** First visit: a name, a colour, then straight onto the road. */
export function welcome(app: App) {
  const el = h('section.panel.welcome'), s = app.settings;
  const draw = () => el.replaceChildren(h('div.logo', {}, h('b', {}, 'Apex'), h('b', {}, 'Horizon')), h('p.lead', {}, 'Win races, hit the jumps, collect stars, unlock faster cars.'), nameField(app), h('label', {}, 'Pick your colour'), paintRow(app, draw),
    h('button.primary', { onclick: () => void app.continueCareer() }, 'Start first race'), h('div.actions', {}, h('button.ghost', { onclick: () => { s.onboarded = true; app.save(); app.go('online'); } }, 'Play with friends'), h('button.ghost', { onclick: () => { s.onboarded = true; app.save(); app.go('menu'); } }, 'Skip to menu')));
  draw(); return el;
}
// Two columns of compact rows: the circuit's outline, its name, and one line of figures, so that every track fits on
// screen at once. The subtitle is the row's tooltip.
function trackPicker(app: App, value: string, set?: (id: string) => void) {
  return h('div.tracks', {}, Object.values(TRACKS).map((t) => {
    const best = app.settings.best[t.id];
    return h(t.id === value ? 'button.track.on' : 'button.track', { disabled: !set, title: t.subtitle, onclick: (e: Event) => { for (const b of (e.currentTarget as HTMLElement).parentElement!.children) b.classList.toggle('on', b === e.currentTarget); set?.(t.id); } },
      trackMap(t.id), h('b', {}, t.name), h('span', {}, `${(getTrack(t.id).length / 1000).toFixed(1)} km · ${best ? `Best ${clock(best)}` : `${t.laps} laps`}`));
  }));
}

export function online(app: App, code = '') {
  const input = h<HTMLInputElement>('input.code', { maxLength: 5, placeholder: 'CODE', value: code, autocomplete: 'off', spellcheck: false, ariaLabel: 'Room code' }), err = h('p.error', { role: 'alert' });
  input.oninput = () => { input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
  const run = async (b: HTMLButtonElement, f: () => Promise<string | void>) => { b.disabled = true; err.textContent = ''; err.textContent = (await f()) ?? ''; b.disabled = false; };
  const joinBtn = h<HTMLButtonElement>('button.primary', { type: 'submit' }, 'Join room');
  const host = h('button.primary.big', { onclick: (e: Event) => void run(e.currentTarget as HTMLButtonElement, () => app.createRoom()) }, 'Create room'), form = h('form.join', { onsubmit: (e: Event) => { e.preventDefault(); if (input.value.length === 5) void run(joinBtn, () => app.joinRoom(input.value)); else err.textContent = 'Room codes have five characters.'; } }, h('label', {}, code ? 'Room code' : 'Enter a 5-character code'), h('div', {}, input, joinBtn));
  const divider = h('div.divider', {}, h('span', {}, 'or join a room'));
  // Arriving by invite link: joining is the only thing to do, no host option or divider to separate it from.
  return h('section.panel.online', {}, back(app, () => app.go('menu')), head(code ? 'You are invited' : 'Play with friends', code ? 'Check your name, then join the room.' : 'Up to 8 drivers. Friends open your link in a browser, nothing to install.'), nameField(app), code ? form : host, code ? null : divider, code ? null : form, err);
}

/** Share sheet first, then the Clipboard API, then the legacy copy command - a LAN invite link is
 *  served from an insecure origin, where navigator.clipboard does not exist at all. */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.share && matchMedia('(pointer:coarse)').matches) {
    try { await navigator.share({ title: 'Apex Horizon', url: text }); } catch { /* cancelling the sheet isn't a failure */ }
    return true;
  }
  try { await navigator.clipboard.writeText(text); return true; } catch { /* insecure origin, or no permission */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.cssText = 'position:fixed;opacity:0';
    document.body.append(ta); ta.focus(); ta.select();
    const ok = document.execCommand('copy'); ta.remove();
    return ok;
  } catch { return false; }
}

/** Where friends can open this game: on the host's own computer that is its address on the network, not "localhost". */
const shareBase = (app: App) => `${/^(localhost|127\.)/.test(location.hostname) && app.lan.length ? `http://${app.lan[0]}${location.port ? `:${location.port}` : ''}` : location.origin}${location.pathname}`;
export const lapLink = (app: App, id: string) => `${shareBase(app)}?ghost=${id}`;
/** Sends a lap to friends: a link in the chat and on the clipboard. */
export function dareButton(app: App, lap: () => GhostLap, label = 'Challenge friends') {
  return h<HTMLButtonElement>('button.dare-go', { onclick: async (e: Event) => { const b = e.currentTarget as HTMLButtonElement; b.disabled = true; b.textContent = 'Sending'; const r = await app.shareLap(lap()); b.textContent = r.text; b.disabled = r.ok; b.classList.toggle('sent', r.ok); } }, label);
}
/** Under the results: the lap just driven, and what can be done with it. */
export const dare = (app: App, lap: GhostLap, line = 'Friends can race its ghost, even when you are away.') => h('section.dare', {}, h('div', {}, h('b', {}, `Your lap, ${clock(lap.time)}`), h('span', {}, line)), dareButton(app, () => lap));
/** Under the results: what this race did to the record against each rival. */
export const rivalLines = (list: Change[]) => h('section.rivals', {}, h('h3', {}, 'Rival book'), h('ul', {}, telling(list).map((c) => h(c.won ? 'li.won' : 'li', {}, h('b', {}, c.now.name), h('span', {}, verdict(c)), h('em', {}, `${c.now.w}–${c.now.l}`)))));
const record = (r?: Rival) => (!r ? '' : r.w > r.l ? `You lead ${r.w}–${r.l}` : r.w < r.l ? `Leads you ${r.l}–${r.w}` : `Level ${r.w}–${r.l}`);

export class LobbyScreen {
  readonly el = h('section.panel.lobby'); private notice = h('p.error', { role: 'alert' }); private last = '';
  private copiedUntil = 0;
  /** The host's list of online players to invite, and what happened to each invite (by lower-case name). */
  private picking = false; private invited = new Map<string, { ok: boolean; at: number }>(); private state?: RoomState;
  constructor(private app: App, private me: string, private code: string) {}
  say(t: string) { this.notice.textContent = t; }
  /** Redraws now, e.g. when the online list changes or an invite is answered. */
  refresh() { this.last = ''; if (this.state) this.render(this.state); }
  invitedBack(to: string, ok: boolean) { this.invited.set(to.toLowerCase(), { ok, at: Date.now() }); this.refresh(); }
  private filter = '';
  private invitePicker(s: RoomState) {
    const inRoom = new Set([...s.players.values()].map((p) => (p as PlayerState).name.toLowerCase()));
    const all = this.app.chat.who.filter((w) => !inRoom.has(w.name.toLowerCase())), f = this.filter.toLowerCase().replace(/\s+/g, '');
    const people = f ? all.filter((w) => w.name.toLowerCase().replace(/\s+/g, '').includes(f)) : all;
    const head = h('div.lsec-head', {}, h('h3', {}, 'Invite online players'), h('span.count', {}, String(all.length)));
    if (!all.length) return h('div.lsec.invite-pick', {}, head, h('p.none', {}, this.app.chat.connected ? 'Nobody else is online right now. Share the code or link instead.' : 'Connecting…'));
    const search = all.length > 5 && h<HTMLInputElement>('input.find', { type: 'search', placeholder: 'Find a player', value: this.filter, ariaLabel: 'Find a player',
      oninput: (e: Event) => { this.filter = (e.target as HTMLInputElement).value; this.refresh(); this.el.querySelector<HTMLInputElement>('.invite-pick .find')?.focus(); } });
    return h('div.lsec.invite-pick', {}, head, search,
      h('ul', {}, people.length ? people.map((w) => {
        const r = this.invited.get(w.name.toLowerCase()), fresh = r && Date.now() - r.at < 30000;
        return h('li', {}, h('i', { style: `--c:${CHAT_COLORS[w.c] ?? CHAT_COLORS[colorFor(w.name)]}` }, w.name.slice(0, 1).toUpperCase()), h('b', {}, w.name, w.s === 'race' || w.s === 'lobby' ? h(`small.ps.ps-${w.s}`, {}, w.s === 'race' ? 'In race' : 'In lobby') : ''),
          fresh ? h(r.ok ? 'span.state.ok' : 'span.state', {}, r.ok ? 'Invite sent' : 'Went offline')
            : h('button.send-invite', { onclick: () => { if (this.app.chat.invite(w.name, this.code)) { this.invited.set(w.name.toLowerCase(), { ok: true, at: Date.now() }); this.refresh(); setTimeout(() => this.refresh(), 30500); } } }, 'Invite'));
      }) : h('li.none', {}, 'No one by that name')));
  }

  render(s: RoomState) {
    // Mid-series (or just after one) the roster doubles as the points table, so it is listed in table order.
    const table = s.rounds > 1 && s.round > 0, midSeries = table && s.round < s.rounds;
    const list = ([...s.players.entries()] as [string, PlayerState][]).sort((a, b) => (table ? b[1].points - a[1].points || b[1].wins - a[1].wins : 0) || a[1].slot - b[1].slot), mine = s.players.get(this.me) as PlayerState | undefined, host = s.host === this.me;
    // Re-render only on change, so focus and hover survive the patch stream.
    const sig = JSON.stringify([this.picking, this.filter, this.app.chat.who.map((w) => w.name + w.c + w.s), [...this.invited], s.host, s.track, s.laps, s.mode, s.span, s.rounds, s.round, s.items, s.contact, s.random, this.app.lan[0], list.map(([id, p]) => [id, p.name, p.car, p.paint, p.ready, p.connected, p.points, p.team, Math.round(p.ping / 10)])]); this.state = s; if (sig === this.last || !mine) return; this.last = sig;
    const send = (type: string, v?: unknown) => this.app.lobby.room?.send(type, v), drift = s.mode === 'drift', mode = s.mode as Mode, info = MODE_INFO[mode], team = mode === 'team';
    const onOff = (v: boolean, set: (on: boolean) => void) => host ? segmented([[1, 'On'], [0, 'Off']], +v, (n) => set(!!n)) : h('span', {}, v ? 'On' : 'Off');
    const round = s.round >= s.rounds ? 1 : s.round + 1, go = s.rounds > 1 ? `Start round ${round} of ${s.rounds}` : drift ? 'Start drift battle' : isParty(mode) ? `Start ${info.name}` : 'Start race';
    const home = /^(localhost|127\.)/.test(location.hostname) && this.app.lan.length > 0;
    const focus = [...this.el.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement), link = `${home ? `http://${this.app.lan[0]}${location.port ? `:${location.port}` : ''}` : location.origin}${location.pathname}?room=${this.code}`;
    const waiting = list.filter(([id, p]) => p.connected && !p.ready && id !== s.host).length, few = list.filter(([, p]) => p.connected).length < 2;
    this.notice.textContent = '';
    // The label is derived from copiedUntil on every render, not written once onto the button, so a
    // state patch arriving a moment later (lobbies patch often - ping alone changes every tick) can't
    // clobber the confirmation before the player has had a chance to actually see it.
    const copy = h('button.ghost', {
      onclick: async () => { const ok = await copyText(link); this.copiedUntil = ok ? Date.now() + 1500 : 0; if (!ok) this.say(link); this.last = ''; this.render(s); setTimeout(() => { this.last = ''; this.render(s); }, 1600); },
    }, this.copiedUntil > Date.now() ? 'Link copied' : 'Copy invite link');
    // The roster sits right under the invite link so friends joining are visible without scrolling, and the
    // scroll offset is carried across the rebuild: ping alone changes the signature several times a second,
    // and a fresh .lobby-scroll would otherwise snap back to the top while the player is reading the list.
    const scrollTop = this.el.querySelector('.lobby-scroll')?.scrollTop ?? 0;
    const sec = (title: string, extra: Node | false | null, ...body: (Node | string | false)[]) => h('div.lsec', {}, h('div.lsec-head', {}, h('h3', {}, title), extra), ...body);
    const open = MAX_PLAYERS - list.length;
    this.el.replaceChildren(h('div.lobby-scroll', {},
      h('div.ltop', {}, h('button.back', { onclick: () => this.app.leaveRoom() }, 'Leave room'), h('div.ltop-acts', {},
        host && s.phase === 'lobby' && h(this.picking ? 'button.ghost.on' : 'button.ghost', { ariaExpanded: String(this.picking), onclick: () => { this.picking = !this.picking; this.refresh(); } }, 'Invite players'), copy)),
      h('div.codebar', {}, h('label', {}, 'Room code'), h('strong', {}, this.code), h('p.hint.link', {}, link, home && h('span', {}, ' · works for friends on your Wi-Fi'))),
      host && this.picking && s.phase === 'lobby' && this.invitePicker(s),
      sec(table ? (midSeries ? `Standings after round ${s.round} of ${s.rounds}` : 'Final standings') : 'Drivers', h('span.count', {}, `${list.length}/${MAX_PLAYERS}`),
        h(table ? 'ol.drivers.series' : 'ol.drivers', {}, list.map(([id, p]) => h(`li${p.connected ? '' : '.off'}${id === this.me ? '.you' : ''}`, {},
          h('i', { style: `background:#${PAINTS.find((x) => x.id === p.paint)!.color.toString(16).padStart(6, '0')}` }),
          h('div.who', {}, h('b', {}, p.name + (id === this.me ? ' (you)' : '')), h('small', {}, getCar(p.car).name, ' · ', p.connected ? `${Math.round(p.ping / 10) * 10} ms` : 'Reconnecting', id !== this.me && rivalOf(this.app.settings, p.name) ? h('span.h2h', {}, ` · ${record(rivalOf(this.app.settings, p.name))}`) : null)),
          team && p.team > 0 && h('span.side', { style: `background:${SIDE_COLOR.team[p.team - 1]}` }, info.sides![p.team - 1]),
          table && h('strong.pts', {}, `${p.points} pts`),
          h(p.ready || id === s.host ? 'em.ok' : 'em', {}, id === s.host ? 'Host' : p.ready ? 'Ready' : 'Not ready'),
          host && id !== this.me ? h('button.kick', { onclick: () => this.app.lobby.room?.send('kick', id), ariaLabel: `Remove ${p.name}`, title: `Remove ${p.name}` }, '\u00d7') : h('span.nokick')))),
        !table && open > 0 ? h('p.seats', {}, list.length < 2 ? `Share the code or link. ${open} seats open.` : `${open} ${open === 1 ? 'seat' : 'seats'} open`) : false),
      s.random && sec('Your car', h('span.count', {}, 'Random'), h('p.dealt', {}, getCar(mine.car).name), h('p.hint', {}, 'Everyone gets a random top car. All drive equally fast, so the best driver wins. New cars after every race.')),
      sec('Mode', !host && h('span.count', {}, 'Host picks'), modePicker(mode, host ? (v) => send('mode', v) : undefined), info.how && h('p.hint', {}, info.how),
        team && h('div.rules', {}, h('div.row', {}, 'Your team', segmented<number>([[0, 'Any'], [1, info.sides![0]], [2, info.sides![1]]], mine.team, (v) => send('team', v))))),
      sec('Track', !host && h('span.count', {}, 'Host picks'), host ? trackPicker(this.app, s.track, (id) => this.app.lobby.room?.send('track', id)) : trackPicker(this.app, s.track)),
      sec('Rules', null, h('div.rules', {},
        info.timed ? h('div.row', {}, info.span!.title, host ? segmented(info.span!.options, s.span, (v) => send('span', v)) : h('span', {}, info.span!.options.find(([v]) => v === s.span)?.[1] ?? `${s.span} s`)) : h('div.row', {}, 'Laps', host ? segmented([1, 2, 3, 5, 7].map((n): [number, string] => [n, String(n)]), s.laps, (v) => send('laps', v)) : h('span', {}, `${s.laps}`)),
        h('div.row', {}, 'Series', midSeries ? h('span.series-live', {}, `Round ${s.round + 1} of ${s.rounds}`, host && h('button', { onclick: () => send('reset') }, 'End series'))
          : host ? segmented(SERIES.map((n): [number, string] => [n, n === 1 ? 'Single' : `${n} rounds`]), s.rounds, (v) => send('rounds', v)) : h('span', {}, s.rounds > 1 ? `${s.rounds} rounds` : 'Single race')),
        h('div.row', {}, 'Pickups', onOff(s.items, (on) => send('rules', { items: on }))),
        h('div.row', {}, 'Collisions', needsContact(mode) ? h('span', {}, 'Always on here') : onOff(s.contact, (on) => send('rules', { contact: on })))))),
      h('div.actions', {}, host ? h('button.primary', { disabled: few || waiting > 0, onclick: () => send('start') }, few ? 'Waiting for friends to join' : waiting ? `Waiting for ${waiting} to ready up` : go)
        : h(mine.ready ? 'button.ghost' : 'button.primary', { onclick: () => send('ready', !mine.ready) }, mine.ready ? 'Cancel ready' : 'Ready'), !s.random && h('button.ghost', { onclick: () => this.app.go('garage') }, 'Change car')), this.notice);
    const scroller = this.el.querySelector('.lobby-scroll'); if (scroller) scroller.scrollTop = scrollTop;
    if (focus >= 0) this.el.querySelectorAll('button')[focus]?.focus({ preventScroll: true });
  }
}

function customImport(app: App, draw: () => void) {
  const input = h<HTMLInputElement>('input', { type: 'file', accept: '.glb,.gltf', style: 'display:none', onchange: async (e: Event) => { await app.setCustomCar((e.target as HTMLInputElement).files?.[0] ?? null); draw(); } });
  return h('div.custom-car', {}, input,
    h('button.ghost', { onclick: () => input.click() }, app.customCar ? `Model: ${app.customCar.name}` : 'Import my own car model (.glb)'),
    app.customCar && h('button.ghost', { onclick: async () => { await app.setCustomCar(null); draw(); } }, 'Use stock model'),
    app.customCarError && h('p.hint', {}, app.customCarError),
    app.customCar && h('p.hint', {}, 'Shown only on your own screen. Wheels spin only if the model names them WheelFrontL/R, WheelRearL/R; paint swatches only tint a material named "Paint 1".'));
}

/** Showroom: the car takes the stage on the right, its story and numbers sit on the left, and every car in the game runs
 *  along the bottom as a strip of cards, filtered by where it comes from or how rare it is. Arrow keys flip through. */
let garageFilter = 'all', garageQuery = '';
/** Class letter and performance index, coloured by class as racing games do, so D to X reads at a glance. */
const pi = (r: number) => { const k = carClass(r); return h(`span.pi.c-${k}`, { title: `Class ${k}, performance ${r}` }, h('b', {}, k), h('span', {}, String(r))); };
export function garage(app: App) {
  const s = app.settings, panel = h('section.panel.garage'), rail = h('nav.showroom-rail', { ariaLabel: 'Cars' }), el = h('div.showroom', {}, panel, rail);
  const online = () => !!app.lobby.room, open = (id: string) => online() || unlocked(s, id);
  const list = () => {
    const f = FILTERS.find(([k]) => k === garageFilter) ?? FILTERS[0], q = garageQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hay = (c: CarSpec) => { const m = showcase(c); return `${c.name} ${m.brand} ${m.model} ${m.origin} ${ORIGIN[m.origin]} ${RARITY[m.rarity]} ${m.year ?? ''} ${carClass(rating(c))}-class ${c.tagline}`.toLowerCase(); };
    return CARS.filter((c) => f[2](c) && q.every((w) => hay(c).includes(w))).sort((a, b) => rating(a) - rating(b));
  };
  const pick = (id: string, follow = true) => { const c = getCar(id); if (!open(id) || c.id === s.car) return; s.car = c.id; if (c.paint && s.paint !== PAINTS[0].id) s.paint = c.paint; app.audio.ui('select'); app.saveCar(); draw(follow); };
  const step = (d: number) => { const l = list().filter((c) => open(c.id)); if (!l.length) return; const i = l.findIndex((c) => c.id === s.car); pick(l[(i + d + l.length) % l.length].id); };
  const keys = (e: KeyboardEvent) => {
    if (!el.isConnected) { removeEventListener('keydown', keys); return; }
    if ((e.target as HTMLElement).closest?.('input,select') || e.repeat) return;
    if (e.code === 'ArrowRight' || e.code === 'KeyE') { e.preventDefault(); step(1); } else if (e.code === 'ArrowLeft' || e.code === 'KeyQ') { e.preventDefault(); step(-1); }
  };
  addEventListener('keydown', keys);
  const card = (c: CarSpec) => {
    const m = showcase(c), r = rating(c), ok = open(c.id);
    return h(`button.car-card.r-${m.rarity}${c.id === s.car ? '.on' : ''}`, { disabled: !ok, 'data-id': c.id, ariaLabel: `${c.name}${ok ? '' : ', locked'}`, onclick: () => pick(c.id, false) },
      h('img', { src: `/assets/car/${c.model}/thumb.webp`, alt: '', loading: 'lazy', draggable: false, onerror: (e: Event) => ((e.target as HTMLElement).style.visibility = 'hidden') }),
      pi(r),
      h('span.name', {}, h('small', {}, m.brand), m.model),
      !ok && h('span.lock', {}, `${CAR_STARS[c.id] ?? c.stars ?? 0}★`));
  };
  /** Paint and skins: factory colours and two-tone skins as glossy chips, the one in use named. */
  const skins = (car: CarSpec) => {
    if (car.livery) return null; // printed livery: nothing to choose, so no section
    const now = PAINTS.find((p) => p.id === s.paint), chip = (p: Paint) => h(p.id === s.paint ? 'button.on' : 'button', { title: p.name, ariaLabel: `${p.name} paint`, ariaPressed: String(p.id === s.paint), style: swatch(p), onclick: () => { s.paint = p.id; app.saveCar(); draw(); } });
    return h('div.section.skins', {}, h('p.section-label', {}, 'Paint and skins', now && h('b', {}, now.name)),
      h('small.group', {}, 'Partner skin'), h('div.chips', {}, PAINTS.filter((p) => p.skin === 'sponsor').map((p) => { const b = chip(p); b.classList.add('wide'); b.append(h('img', { src: SPONSORS.find((x) => x.id === 'asosensor')!.logo, alt: '', draggable: false })); return b; })),
      h('small.group', {}, 'Colours'), h('div.chips', {}, PAINTS.filter((p) => !p.skin).map(chip)),
      h('small.group', {}, 'Two-tone skins'), h('div.chips', {}, PAINTS.filter((p) => p.skin && p.skin !== 'sponsor').map(chip)));
  };
  let last = '';
  const draw = (follow = true) => {
    const car = getCar(s.car), m = showcase(car), r = rating(car), all = list(), at = all.findIndex((c) => c.id === car.id);
    const kept = panel.querySelector('.scroll')?.scrollTop ?? 0, swap = !!last && last !== car.id; last = car.id;
    const shown: CarSpec = car.listed ? { ...car, ...car.listed } : car; // the garage shows the listed figures
    const t = tune(shown, online() ? ROOM_TUNE : s.upgrades), kmh = s.units === 'kmh', speed = (v: number) => `${Math.round(v * (kmh ? 3.6 : 2.23694))} ${kmh ? 'km/h' : 'mph'}`;
    const bar = (l: string, v: number) => h('div.stat', {}, h('span', {}, l), h('div', {}, h('i', { style: `transform:scaleX(${Math.min(1, v)})` })), h('em', {}, (Math.min(1, v) * 10).toFixed(1)));
    const part = (k: UpgradeKind, name: string, gain: string) => {
      const lv = s.upgrades[k], cost = price(s, k);
      // A chevron gauge instead of numbered boxes: how far it's filled says the level, so the
      // numbers themselves only need to survive for a screen reader, not sit printed on the tiles.
      const dots = Array.from({ length: MAX_UPGRADE }, (_, i) => i + 1).map((n) => {
        const up = n > lv, c = up ? levelCost(lv, n) : levelCost(n, lv);
        return h(n <= lv ? 'button.lv.on' : 'button.lv', {
          disabled: up && !TEST_MODE && s.credits < c,
          ariaLabel: `Level ${n}`,
          title: TEST_MODE ? '' : up ? `${c} credits` : `Sell back to level ${n - 1}, refund ${Math.round(c * 0.5)}`,
          onclick: () => { if (setLevel(s, k, n === lv ? n - 1 : n)) { app.save(); draw(); } },
        });
      });
      return h('div.part', {}, h('div', {}, h('b', {}, name), h('span', {}, `Level ${lv} of ${MAX_UPGRADE}. ${cost ? gain : 'Fully upgraded'}`)), h('div.levels', {}, dots));
    };
    const next = tune(shown, { ...s.upgrades, engine: s.upgrades.engine + 1 });
    panel.replaceChildren(
      h('div.dock', {}, back(app, () => app.go(app.lobby.room ? 'lobby' : 'menu')),
        h(`header.hero.r-${m.rarity}`, {},
          h('div.meta', {}, pi(r), h('p', {}, h('b', {}, RARITY[m.rarity]), h('span', {}, ORIGIN[m.origin]), m.year ? h('span', {}, String(m.year)) : null)),
          h('p.brand', {}, m.brand), h('h1', {}, m.model), h('p', {}, car.tagline),
          h('div.flip', {}, h('button', { ariaLabel: 'Previous car', onclick: () => step(-1) }, '‹'), h('span', {}, `${String(at + 1).padStart(2, '0')} / ${String(all.length).padStart(2, '0')}`), h('button', { ariaLabel: 'Next car', onclick: () => step(1) }, '›')))),
      h('div.scroll', {},
        skins(car),
        h('div.section', {}, h('p.section-label', {}, 'Performance'), h('div.stats', {}, bar('Top speed', (t.cap * 3.6) / 290), bar('Acceleration', car.stats.acceleration), bar('Handling', car.stats.handling), bar('Drift', car.stats.drift), bar('Nitro', car.stats.nitro))),
        h('dl.specs', {}, h('dt', {}, 'Speed limit'), h('dd', {}, speed(t.cap)), h('dt', {}, 'With nitro'), h('dd', {}, speed(t.nitroCap)), h('dt', {}, 'Drive'), h('dd', {}, car.bike ? 'Rear wheel' : shown.driveFront > 0.2 ? `AWD ${Math.round(shown.driveFront * 100)}/${Math.round(100 - shown.driveFront * 100)}` : 'Rear-wheel drive'), h('dt', {}, 'Weight'), h('dd', {}, `${shown.mass} kg`)),
        online() ? h('p.hint', {}, 'Friends race with equal upgrades.') : h('div.parts', {}, h('label', {}, `Upgrades, for all your cars. ${TEST_MODE ? 'Unlimited credits while testing.' : `You have ${s.credits} credits.`}`), part('engine', 'Engine', `Next: ${speed(next.cap)} limit`), part('grip', 'Tyres', 'Next: more grip'), part('nitro', 'Nitro', 'Next: longer, faster boost')),
        customImport(app, draw),
        h('p.hint', {}, 'Drag to look around the car. ← → or Q E change car.')));
    if (swap) panel.querySelector('.hero')?.classList.add('swap');
    const sc = panel.querySelector<HTMLElement>('.scroll'); if (sc) sc.scrollTop = kept;
    mark(follow);
  };
  // The strip is built once per filter: picking a car only moves the highlight, so no card reloads, jumps or slides.
  let shown = '';
  const strip = () => { const l = list(); return h('div.strip', {}, l.length ? l.map(card) : h('p.none', {}, `No cars match “${garageQuery.trim()}”`)); };
  const drawRail = () => {
    shown = garageFilter + '|' + garageQuery;
    const search = h<HTMLInputElement>('input', { type: 'search', placeholder: 'Search cars', value: garageQuery, ariaLabel: 'Search cars', spellcheck: false,
      oninput: (e: Event) => { garageQuery = (e.target as HTMLInputElement).value; shown = garageFilter + '|' + garageQuery; rail.querySelector('.strip')?.replaceWith(strip()); mark(true); },
      onkeydown: (e: KeyboardEvent) => { if (e.code === 'Escape' && garageQuery) { e.stopPropagation(); search.value = ''; search.dispatchEvent(new Event('input')); } } });
    rail.replaceChildren(
      h('div.filters', { role: 'group' }, h('label.search', {}, search),
        FILTERS.map(([k, label, f]) => h(k === garageFilter ? 'button.on' : 'button', { ariaPressed: String(k === garageFilter), onclick: () => { garageFilter = k; draw(); } }, label, h('small', {}, String(CARS.filter(f).length))))),
      strip());
  };
  const mark = (follow: boolean) => {
    const fresh = shown !== garageFilter + '|' + garageQuery; if (fresh) drawRail();
    let on: HTMLElement | undefined;
    for (const b of rail.querySelectorAll<HTMLElement>('.car-card')) { const me = b.dataset.id === s.car; b.classList.toggle('on', me); if (me) on = b; }
    // Keyboard focus follows the pick, so the old card keeps no focus ring.
    if (on && (document.activeElement as HTMLElement | null)?.classList.contains('car-card')) on.focus({ preventScroll: true });
    // Only scroll the strip when the picked car is out of sight (arrow keys, filters), never under the mouse.
    const strip = rail.querySelector<HTMLElement>('.strip');
    // The first draw happens before the screen is on the page: measure once it is laid out.
    if (on && strip && follow && !strip.clientWidth) { requestAnimationFrame(() => { if (strip.isConnected && strip.clientWidth) mark(true); }); return; }
    if (on && strip && follow) { const a = on.offsetLeft - strip.scrollLeft, w = strip.clientWidth; if (a < 0 || a + on.offsetWidth > w) strip.scrollTo({ left: on.offsetLeft - (w - on.offsetWidth) / 2, behavior: fresh ? 'auto' : 'smooth' }); }
  };
  draw(); return el;
}

export function profile(app: App) {
  const s = app.settings, best = Object.values(TRACKS).map((t) => { const lap = bestLap(t.id); return h('tr', {}, h('td', {}, t.name), h('td', {}, clock(s.best[t.id] ?? 0)), h('td', {}, lap ? dareButton(app, () => ({ ...lap, name: s.name }), 'Challenge') : '')); }), book = rivalList(s).slice(0, 12);
  return h('section.panel', {}, back(app, () => app.go('menu')), head('Profile'), h('label.row', {}, 'Driver name', h('input', { value: s.name, maxLength: 16, onchange: (e: Event) => { s.name = (e.target as HTMLInputElement).value.trim() || s.name; app.save(); } })),
    h('div.nums', {}, h('div', {}, h('b', {}, String(s.races)), h('span', {}, 'Races')), h('div', {}, h('b', {}, String(s.wins)), h('span', {}, 'Wins'))), h('table', {}, h('caption', {}, 'Best laps'), h('tbody', {}, best)),
    h('section.book', {}, h('h3', {}, 'Rival book'), book.length ? h('ul', {}, book.map((r) => h('li', {}, h('div', {}, h('b', {}, r.name, r.bot && h('small', {}, 'Bot')), h('span', {}, story(r) || record(r))), h('p', { ariaLabel: `Last ${r.log.length} races` }, [...r.log].map((c) => h(c === 'W' ? 'i.w' : 'i', { title: c === 'W' ? 'Won' : 'Lost' }))), h('em', {}, `${r.w}–${r.l}`)))) : h('p.hint', {}, 'Race somebody, and every meeting is written down here.')));
}

const ACTIONS: Record<Action, string> = { throttle: 'Accelerate', brake: 'Brake / reverse', left: 'Steer left', right: 'Steer right', handbrake: 'Drift (double-tap to spin)', nitro: 'Nitro', shiftUp: 'Shift up (manual)', shiftDown: 'Shift down (manual)', recover: 'Recover car', camera: 'Change camera', lookBack: 'Look back' };
const keyName = (k: string) => k.replace(/^Key|^Digit/, '').replace('Arrow', '').replace(/(Left|Right)$/, (m) => (k.startsWith('Arrow') ? m : ` ${m[0]}`)).trim();
const playTime = (sec: number) => { const m = Math.floor(sec / 60), hr = Math.floor(m / 60); return hr ? `${hr} h ${m % 60} min` : `${m} min`; };
export function settings(app: App, close: () => void) {
  const s = app.settings, el = h('section.panel.settings'); let tab = 'Graphics';
  const num = (k: keyof Settings, label: string, min: number, max: number) => h('label.row', {}, label, h('input', { type: 'range', min, max, step: 0.01, value: String(s[k]), oninput: (e: Event) => { (s as any)[k] = +(e.target as HTMLInputElement).value; app.save(); } }));
  const draw = () => {
    const body: HTMLElement[] = tab === 'Graphics' ? [
      h('div.row', {}, 'Quality', segmented<Settings['quality']>([['auto', 'Auto'], ...ladder.names.map((n, i): [QualityName, string] => [n, ladder.labels[i]])], s.quality, (v) => { s.quality = v; app.save(); app.applyQuality(); })), h('p.hint', {}, `Running ${ladder.labels[ladder.names.indexOf(app.engine.quality.name)].toLowerCase()} on ${app.engine.backend}. Shadows and scenery density update when the next track loads.`),
      h('div.row', {}, 'Frame rate', segmented([[0, 'Max'], [120, '120'], [60, '60'], [30, '30']], s.fpsCap, (v) => { s.fpsCap = v; app.save(); })), h('p.hint', {}, 'Max runs as fast as your display allows. With Auto quality, a computer too slow for a smooth 60 is held at an even 30. Graphics stay the same in menus and races.'),
      h('div.row', {}, 'Nitro blur', segmented([[1, 'On'], [0, 'Off']], +s.speedBlur, (v) => { s.speedBlur = !!v; app.save(); })), num('shake', 'Camera shake', 0, 1), h('div.row', {}, 'Speed units', segmented([['kmh', 'km/h'], ['mph', 'mph']], s.units, (v) => { s.units = v; app.save(); }))]
      : tab === 'Sound' ? [num('master', 'Master', 0, 1), num('engine', 'Engines', 0, 1), num('effects', 'Effects', 0, 1),
        h('div.row', {}, 'Commentator', segmented<Settings['commentary']>([['voice', 'Voice'], ['text', 'Captions'], ['off', 'Off']], s.commentary, (v) => { s.commentary = v; app.save(); })), num('voice', 'Commentator volume', 0, 1), h('p.hint', {}, 'Calls the race with the names of the drivers. The voice is one already on this computer, so nothing is sent anywhere. Captions show what it says.')]
      : tab === 'Controls' ? [...gearbox(app), h('p.hint', {}, 'Launch: press the throttle just before GO.'), ...(Object.keys(ACTIONS) as Action[]).map((a) => h('div.row', {}, ACTIONS[a], h('button.key', { onclick: (e: Event) => bind(e.currentTarget as HTMLElement, a) }, s.keys[a].map(keyName).join('  or  ')))),
        num('keySensitivity', 'Keyboard steering', 0.5, 1), num('padSensitivity', 'Gamepad steering', 0.5, 1.5), num('deadZone', 'Stick dead zone', 0, 0.4), num('padCurve', 'Stick response curve', 1, 2.6), num('rumble', 'Vibration', 0, 1), h('p.hint', {}, `${app.input.padName ? `Connected: ${app.input.padName}. ` : ''}Gamepad: triggers drive, A drifts, B nitro, bumpers shift gears in manual, Y camera, Back recovers.`), h('button.ghost', { onclick: () => { s.keys = structuredClone(DEFAULT_KEYS); app.save(); draw(); } }, 'Reset keys')]
      : [...CARS.filter((c) => c.credit).map((c) => h('p', {}, c.credit!)), h('p', {}, 'Monza Parco GP track layout traced from OpenStreetMap data, © OpenStreetMap contributors, Open Database Licence (openstreetmap.org/copyright).'), h('p', {}, 'Car based on “Car Concept” by Eric Chadwick, Darmstadt Graphics Group, and Unity Fan. CC BY 4.0, via Khronos glTF Sample Assets. Modified: logos removed, parts merged, levels of detail and aero parts added.'), h('p', {}, 'From Sketchfab by way of the Objaverse set, all CC BY 4.0, modified (parts merged, levels of detail added): “BMW M3 Need for speed Most Wanted” by memoov, “Porsche 911 GT3” by ChevroletSS, “Mazda RX-7” by wallon, “Audi RS5” by WillisChiejina, “Tesla Roadster 2020” by metarex.4d, “2020 Lamborghini Sián FKP 37” by Hari Prasath R, “Lamborghini Aventador SVJ SDC” by SDC PERFORMANCE, “Koenigsegg Agera RS” by RongstadJ, “F1 2021 McLaren MCL35M” by Excalibur.'), h('p', {}, '“BMW M4 Competition M Package” by SRT Performance, CC BY 4.0. “(FREE) Porsche 911 Carrera 4S” by Karol Miklas (Lionsharp Studios), CC BY-SA 4.0; our modified version is shared under the same licence. “FREE 1975 Porsche 911 (930) Turbo” by Karol Miklas (Lionsharp Studios), CC BY 4.0. “Nissan GTR R35” by Ciasny, CC BY 4.0. “BMW E36 M3” by Martin Trafas (Bexxie), “Custom Uras S14” by DRIVER-FIRE, “Toyota Mark II (JZX100) Drift” by Mona x Supercars “Aston Martin F1 AMR23 2023” by Redgrund and “Lightning McQueen” by DinseyPixarCarsModels, all CC BY 4.0. “Harlow’s Chevrolet Corvette Stingray NFS Unbound” by Ddiaz Design, CC BY-NC-SA 4.0. All via Sketchfab. Modified: repainted, parts removed and merged, levels of detail added. BMW, Porsche, Nissan, Toyota, Aston Martin and Chevrolet names and designs, and Lightning McQueen (Disney/Pixar), belong to their owners, who are not affiliated with this game.'), h('p', {}, 'Skies, ground textures, plants and rocks from Poly Haven, CC0.'), h('p', {}, 'Built with three.js, Rapier and Colyseus. Typeface: Saira, SIL Open Font License.')];
    el.replaceChildren(back(app, close), head('Settings', `Total play time ${playTime(s.playTime ?? 0)}`), h('div.tabs', { role: 'tablist' }, ['Graphics', 'Sound', 'Controls', 'Credits'].map((t) => h(t === tab ? 'button.on' : 'button', { role: 'tab', ariaSelected: String(t === tab), onclick: () => { tab = t; draw(); } }, t))), h('div.body', {}, body));
  };
  const bind = (b: HTMLElement, a: Action) => {
    b.textContent = 'Press a key';
    addEventListener('keydown', (e) => { e.preventDefault(); e.stopImmediatePropagation(); if (e.code !== 'Escape') { const old = s.keys[a] ?? []; for (const k of Object.keys(s.keys) as Action[]) s.keys[k] = s.keys[k].filter((c) => c !== e.code); s.keys[a] = [e.code, ...old.filter((c) => c !== e.code)].slice(0, 2); app.save(); } draw(); }, { once: true, capture: true });
  };
  draw(); return el;
}

/** `score` set: a drift round, ranked and shown on style score instead of time. */
export interface ResultRow { name: string; car: string; time: number; score?: number; /** Shown in place of a time, in modes that have none. */ note?: string; /** Colour of the side it played for. */ tint?: string; me: boolean;
  /** Number of the car. */ id?: number; /** Secret mission: what it was, and how it went. */ job?: { text: string; ok: boolean; more: string } }
/** Party modes: what the results say on top, and whether this player is on the winning side. */
export interface Headline { title: string; line: string; won: boolean; /** Colour of the side that won. */ tint?: string }
/** What else the results can show, each part only when there is something to say. */
export interface ResultExtras { award?: HTMLElement; table?: HTMLElement; /** Over the car still being driven. */ live?: boolean; top?: Headline; credits?: number; /** Plays the finish again in slow motion. */ replay?: HTMLElement | null; /** More sections, under the order. */ more?: HTMLElement[] }
/** The list scrolls when a full field needs more room than there is; the headline and the buttons always stay in view. */
export function results(rows: ResultRow[], stats: [string, string][], buttons: HTMLElement[], { award, table, live, top, credits, replay, more }: ResultExtras = {}) {
  const place = rows.findIndex((r) => r.me) + 1, mine = rows[place - 1], lead = rows[0]?.time, drift = mine?.score !== undefined;
  const pts = (n = 0) => `${n.toLocaleString('en')} pts`;
  // On a small screen the player's own row may start below the edge of the list.
  requestAnimationFrame(() => document.querySelector('.results .order .me')?.scrollIntoView({ block: 'nearest' }));
  return h(live ? 'section.panel.results.driving' : 'section.panel.results', {},
    h('header', {}, h('div', {}, h('h1', { style: top?.tint ? `color:${top.tint}` : '' }, top ? top.title : mine?.time || mine?.score ? (rows.length === 1 ? 'Finished' : place === 1 ? 'Victory' : `${ordinal(place)} place`) : 'Not classified'), h(top && / .* .* /.test(top.line) ? 'p.say' : 'p', {}, top ? top.line : drift ? `${(mine.score ?? 0).toLocaleString('en')} style points` : clock(mine?.time ?? 0))),
      credits ? h('div.earned', {}, h('b', {}, `+${credits.toLocaleString('en')}`), h('span', {}, 'credits')) : null),
    h('div.scroll', {}, award,
      h('section.order', {}, h('div.order-head', {}, h('h3', {}, rows.length < 2 ? 'Your run' : mine?.note ? 'Final order' : 'Finishing order'), replay),
        h('ol', {}, rows.map((r, i) => h(r.me ? 'li.me' : 'li', { style: `animation-delay:${i * 60}ms` }, h('b', {}, String(i + 1)), h('div', {}, r.job ? h('strong', {}, r.name, h('small', {}, r.job.more)) : h('strong', {}, r.name), r.job ? h('span.job', {}, h(r.job.ok ? 'i.yes' : 'i.no', { ariaLabel: r.job.ok ? 'Done' : 'Failed' }), r.job.text) : h('span', {}, r.tint && h('i.dot', { style: `background:${r.tint}` }), r.car)), h('em', {}, r.note ?? (drift ? pts(r.score) : r.time ? (i ? `+${(r.time - lead).toFixed(3)}` : clock(r.time)) : 'DNF')))))),
      table, more, stats.length ? h('dl', {}, stats.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))) : null),
    h('div.actions', {}, buttons));
}

/** The series table under a round's results. After the last round it crowns the champion. */
export function standings(players: PlayerState[], me: PlayerState | undefined, round: number, rounds: number) {
  const table = order(players), done = round >= rounds, champ = table[0];
  return h('section.standings', {},
    done && champ ? h('div.champion', {}, h('small', {}, champ === me ? 'You won the series' : 'Series champion'), h('b', {}, champ.name), h('span', {}, `${champ.points} points · ${champ.wins} ${champ.wins === 1 ? 'win' : 'wins'}`)) : null,
    h('h3', {}, done ? 'Final standings' : `Standings after round ${round} of ${rounds}`),
    h('ol', {}, table.map((p, i) => {
      const m = movement(players, p);
      return h(p === me ? 'li.me' : 'li', { style: `animation-delay:${i * 60}ms` }, h('b', {}, String(i + 1)), h('span', {}, p.name),
        h(m > 0 ? 'i.up' : m < 0 ? 'i.down' : 'i', { ariaLabel: m ? `${m > 0 ? 'up' : 'down'} ${Math.abs(m)}` : 'no change' }, m > 0 ? `▲${m}` : m < 0 ? `▼${-m}` : '–'),
        h('em', {}, p.gained ? `+${p.gained}` : ''), h('strong', {}, String(p.points)));
    })));
}
