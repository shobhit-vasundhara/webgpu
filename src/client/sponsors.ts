/** Partners shown on trackside boards (world/ads.ts) and in the main menu (ui/screens.ts). Logos live in public/assets/ads. Edit this list to add, change or remove a partner. */
export interface Sponsor { id: string; name: string; url: string; logo: string; line: string; bg: [string, string]; accent: string }
export const SPONSORS: Sponsor[] = [
  { id: 'asosensor', name: 'ASO Sensor', url: 'https://asosensor.com/', logo: '/assets/ads/asosensor.svg', line: 'Track every change. Prove every win.', bg: ['#071c2b', '#141519'], accent: '#0ea5e9' },
  { id: 'sollzz', name: 'SOLLZZ', url: 'https://sollzz.com/', logo: '/assets/ads/sollzz.svg', line: 'Wear the bold', bg: ['#1a0606', '#050505'], accent: '#ef2d2d' },
];
