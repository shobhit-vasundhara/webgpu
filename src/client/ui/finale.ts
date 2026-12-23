import { h, ordinal } from './dom';

const PODIUM = ['Winner', 'Second', 'Third'], PRAISE = [
  ['Nobody even got close.', 'Make some room on the shelf.', 'Too fast for this lot.'],
  ['So close you could smell the trophy.', 'First of the rest. Still very good.'],
  ['On the podium, and it counts.', 'Bronze looks good on you.'],
];
const JEERS = [
  'Did you stop for snacks?', 'The podium called. Wrong number.', 'Great view of everyone else, though.', 'Your trophy is in the post. Forever.', 'Next time, try the pedal on the right.',
  'You were supposed to pass them.', 'Grandma says hi. She finished ahead of you.', 'Bold plan, letting them all win.', 'Scenic drive, was it?', 'We had already packed up the finish line.',
];
const any = (list: string[]) => list[Math.floor(Math.random() * list.length)];
const letters = (word: string) => [...word].map((c, i) => h('i', { style: `--i:${i}` }, c === ' ' ? '\u00a0' : c));

/** The moment after the line, laid over the running race: it takes no clicks and no keys, so the player keeps driving
 *  underneath. `place` is 0 when there was nobody to beat. Removes itself.
 *  `rival`: the line for a losing run that has just ended. */
export function finale(place: number, seconds: number, own?: { word: string; line: string; won: boolean }, rival = '') {
  if (own) return big(own.won ? 1 : 0, own.word, own.line, '', own.won ? 48 : 16, seconds, rival);
  const podium = place > 0 && place <= 3, lost = place > 3;
  const word = lost ? 'LOSER' : podium ? PODIUM[place - 1] : 'Finish', line = lost ? any(JEERS) : podium ? any(PRAISE[place - 1]) : 'That is a wrap. Keep the wheel.';
  return big(place, word, line, place > 0 ? `${ordinal(place)} place` : '', lost ? 0 : podium ? 56 - place * 8 : 24, seconds, rival);
}
function big(place: number, word: string, line: string, over: string, confetti: number, seconds: number, rival: string) {
  const lost = place > 3;
  const el = h(`div.finale.${lost ? 'lost' : `p${place}`}${word.length > 8 ? '.long' : ''}`, { role: 'status', ariaLabel: `${word}. ${line}` },
    h('div.flash'), !lost && h('div.rays'),
    h('div.words', {}, over && h('small', {}, over), h('b', {}, letters(word)), h('p', {}, line), rival && h('div.ribbon', {}, h('em', {}, 'Rival beaten'), h('span', {}, rival))));
  // Confetti moves by translate and transform alone, which the browser animates off the main thread. One element each: every one is a layer.
  for (let i = 0; i < confetti; i++) {
    const r = Math.random, side = i % 2 ? 1 : -1;
    el.append(h('span', { style: `left:${side > 0 ? -2 : 102}%;--x:${(side * (8 + r() * 78)).toFixed(0)}vw;--y:${(-25 - r() * 60).toFixed(0)}vh;--r:${(r() * 1400 - 700).toFixed(0)}deg;--d:${(r() * 0.5).toFixed(2)}s;--t:${(2.4 + r() * 1.4).toFixed(2)}s;--c:${i % 5}` }));
  }
  setTimeout(() => el.classList.add('off'), seconds * 1000 - 450); setTimeout(() => el.remove(), seconds * 1000);
  return el;
}
