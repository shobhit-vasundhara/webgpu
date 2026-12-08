import { Track, type TrackDef } from '../track';
import { city } from './city';
import { coastal } from './coastal';
import { mountain } from './mountain';

export const TRACKS: Record<string, TrackDef> = { [coastal.id]: coastal, [city.id]: city, [mountain.id]: mountain };
export const DEFAULT_TRACK = coastal.id;
const cache = new Map<string, Track>();
export function getTrack(id: string): Track {
  const def = TRACKS[id] ?? TRACKS[DEFAULT_TRACK];
  let t = cache.get(def.id);
  if (!t) cache.set(def.id, (t = new Track(def)));
  return t;
}
