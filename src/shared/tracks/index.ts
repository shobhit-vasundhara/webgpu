import { Track, type TrackDef } from '../track';
import { coastal } from './coastal';

export const TRACKS: Record<string, TrackDef> = { [coastal.id]: coastal };
export const DEFAULT_TRACK = coastal.id;
const cache = new Map<string, Track>();
export function getTrack(id: string): Track {
  const def = TRACKS[id] ?? TRACKS[DEFAULT_TRACK];
  let t = cache.get(def.id);
  if (!t) cache.set(def.id, (t = new Track(def)));
  return t;
}
