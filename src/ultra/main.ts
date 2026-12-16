// The /ultra page: the same game, drawn by the richer renderer in this folder. Nothing in the normal page loads or links
// to it. Everything hangs off the hooks in src/client/render/extras.ts, so game code, cars, tracks and rooms are shared.
import { save } from '../client/game/settings';
import { extras } from '../client/render/extras';
import { ladder } from '../client/render/quality';
import { ultra } from './extras';

ladder.names = ['real-low', 'real-lite', 'real', 'real-max']; ladder.labels = ['Light', 'Smooth', 'Real', 'Max'];
save.suffix = ':ultra';
extras.on = ultra;
void import('../client/main');
