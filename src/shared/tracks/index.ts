import { Track, type TrackDef } from '../track';
import { city } from './city';
import { coastal } from './coastal';
import { drift } from './drift';
import { harbor } from './harbor';
import { mountain } from './mountain';
import { uptown } from './uptown';
import { gp } from './gp';
import { monza } from './monza';
import { valley } from './valley';

export const TRACKS: Record<string, TrackDef> = { [coastal.id]: coastal, [city.id]: city, [mountain.id]: mountain, [harbor.id]: harbor, [uptown.id]: uptown, [drift.id]: drift, [valley.id]: valley, [gp.id]: gp /* , [monza.id]: monza  (replaced by the shorter Parco GP) */ };
/** Kept loadable but off the track list: the tests drive on Monza's long straight. */
const HIDDEN: Record<string, TrackDef> = { [monza.id]: monza };
export const DEFAULT_TRACK = coastal.id;
const cache = new Map<string, Track>();
export function getTrack(id: string): Track {
  const def = TRACKS[id] ?? HIDDEN[id] ?? TRACKS[DEFAULT_TRACK];
  let t = cache.get(def.id);
  if (!t) cache.set(def.id, (t = new Track(def)));
  return t;
}
