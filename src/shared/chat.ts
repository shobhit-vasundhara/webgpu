/** Room name of the global chat everyone joins. */
export const CHAT_ROOM = 'chat';
/** Longest line, in characters. */
export const CHAT_MAX = 200;
/** Name colours a player picks from, all easy to read on the dark chat. Index 0..11. */
export const CHAT_COLORS = ['#ff6b6b', '#ff9f43', '#feca57', '#a3e635', '#34d399', '#2dd4bf', '#38bdf8', '#818cf8', '#c084fc', '#f472b6', '#fda4af', '#e2e8f0'];
/** A player who never picked gets one from their name, so the same name keeps the same colour everywhere. */
export const colorFor = (name: string) => { let x = 0; for (const ch of name) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x % CHAT_COLORS.length; };
/** A colour index as sent by a client, or the name's own when it is not a valid one. */
export const cleanColor = (v: unknown, name: string) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < CHAT_COLORS.length ? (v as number) : colorFor(name));
/** `c`: the sender's colour, an index into CHAT_COLORS. */
export interface ChatLine { id: number; name: string; text: string; t: number; c: number }
/** Where a player is: on the menus, in a friends lobby, or racing. */
export type ChatStatus = 'menu' | 'lobby' | 'race';
export const cleanStatus = (v: unknown): ChatStatus => (v === 'race' || v === 'lobby' ? v : 'menu');
/** Someone with the chat open now, for @ suggestions. `s`: where they are. */
export interface ChatWho { name: string; c: number; s: ChatStatus }

/** The GIF a chat line links to, as an address safe to load, or undefined. Only links from the big GIF hosts are
 *  shown, so a line can't make every reader's browser fetch from any site. A Giphy page link becomes its GIF.
 *  Returns the link as written too, to take it out of the text. */
export function gifOf(text: string): { src: string; link: string } | undefined {
  for (const link of text.match(/https?:\/\/[^\s]+/g) ?? []) {
    let u: URL; try { u = new URL(link); } catch { continue; }
    if (u.protocol !== 'https:') continue;
    const host = u.hostname, path = u.pathname;
    if (/^(media\d?|i)\.giphy\.com$/.test(host) && /\.(gif|webp)$/i.test(path)) return { src: `https://${host}${path}`, link };
    const page = host === 'giphy.com' && /^\/(gifs|stickers)\/(?:[\w-]*-)?([A-Za-z0-9]{6,})\/?$/.exec(path);
    if (page) return { src: `https://i.giphy.com/${page[2]}.gif`, link };
    if (/^(media\d?|c)\.tenor\.com$/.test(host) && /\.gif$/i.test(path)) return { src: `https://${host}${path}`, link };
    if (host === 'i.imgur.com' && /^\/\w+\.(gif|gifv)$/i.test(path)) return { src: `https://i.imgur.com${path.replace(/\.gifv$/i, '.gif')}`, link };
  }
  return undefined;
}
/** An invitation to a friends room, as the invited player receives it. */
export interface ChatInvite { from: string; room: string; track: string; trackId: string; laps: number; players: number; max: number }
