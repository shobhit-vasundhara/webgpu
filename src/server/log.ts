import type { IncomingMessage } from 'node:http';

/** Strips control characters and markup, so a player-supplied value cannot fake a log line. */
export const word = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029<>]/g, '').trim().slice(0, n);
/** Behind the host's proxy the socket address is the proxy's, so its headers come first. Same order as Colyseus; a client can forge these, so use them for logs only. */
export const ipOf = (q: IncomingMessage) => {
  for (const h of ['x-real-ip', 'x-forwarded-for']) { const ip = String(q.headers[h] ?? '').split(',')[0].trim(); if (ip) return ip; }
  return q.socket.remoteAddress;
};
export const logPlayer = (event: string, name: string, ip: string | undefined, extra = '') =>
  console.log(`${new Date().toISOString()} [${event}] name="${word(name, 16) || 'no name yet'}" ip=${word(ip, 45).replace(/^::ffff:/, '') || 'unknown'}${extra && ' ' + extra}`);
