import { AiDriver, RacingLine } from '../../shared/ai';
import { CARS, PAINTS, STOCK, getCar, type Upgrades } from '../../shared/cars';
import { COUNTDOWN_TICKS, DT } from '../../shared/constants';
import { NEUTRAL, type DriverInput } from '../../shared/input';
import { gridFor, lapsFor, Party, pickSides, type PartyMode, type PartyState } from '../../shared/party';
import { partyDrive } from '../../shared/party-ai';
import { RaceSim, type SimCar } from '../../shared/sim';
import { getTrack } from '../../shared/tracks';

export interface Racer { id: number; name: string; car: string; paint: string; human: boolean }
/** What the race screen needs, whether the race is local or on a server. */
export interface Session {
  readonly sim: RaceSim;
  readonly racers: Racer[];
  readonly localId: number;
  readonly online: boolean;
  /** Fraction of the next tick that has elapsed, for render interpolation. */
  readonly alpha: number;
  readonly physicsMs: number;
  /** The state of a party mode; absent in a race or a drift. */
  readonly party?: PartyState;
  onTick?: () => void;
  /** Called after the simulation was rewound and replayed. */
  onRebase?: () => void;
  update(dt: number, sample: () => DriverInput): void;
  /** Visual error left over after a server correction, decaying to zero. */
  offset?(car: SimCar): { x: number; y: number; z: number };
  dispose(): void;
}
const NAMES = ['Mara Voss', 'Kenji Arai', 'Leo Brandt', 'Ines Duarte', 'Theo Quill', 'Sana Rahal', 'Niko Falk'];

export class LocalSession implements Session {
  readonly sim: RaceSim; readonly racers: Racer[] = []; readonly localId = 0; readonly online = false;
  alpha = 0; physicsMs = 0; onTick?: () => void;
  private ai: AiDriver[] = []; private acc = 0;
  /** Lets the benchmark drive the player's car. */
  autopilot?: AiDriver;

  constructor(trackId: string, me: { name: string; car: string; paint: string }, rivals: number, difficulty: number, laps?: number, tuning: Upgrades = STOCK, theirs: Upgrades = STOCK, game?: { mode: PartyMode; span: number; turn: number }) {
    const track = getTrack(trackId), line = new RacingLine(track);
    this.sim = new RaceSim(track, game ? lapsFor(game.mode, laps ?? track.def.laps) : laps ?? track.def.laps);
    this.sim.startTick = COUNTDOWN_TICKS + 120;
    const ids = [...Array(rivals + 1).keys()], sides = game && pickSides(game.mode, ids, game.turn), boxes = game && gridFor(game.mode, [...ids.slice(1), 0], sides!);
    if (game) this.party = new Party(game.mode, game.span, sides!);
    const add = (r: Racer, slot: number) => { this.racers.push(r); return this.sim.addCar(r.id, r.car, boxes?.get(r.id) ?? slot, r.human ? tuning : theirs); };
    const mine = add({ id: 0, ...me, human: true }, rivals);
    this.autopilot = new AiDriver(mine, line, 1);
    const paints = PAINTS.filter((p) => p.id !== me.paint);
    // An F1 car races F1 cars on a grand prix circuit.
    for (let i = 0; i < rivals; i++) {
      const car = add({ id: i + 1, name: NAMES[i], car: this.sim.track.def.theme === 'circuit' && getCar(me.car).id === 'mcl35' ? 'mcl35' : CARS[i % CARS.length].id, paint: paints[i % paints.length].id, human: false }, i);
      this.ai.push(new AiDriver(car, line, difficulty - i * 0.05, ((i % 3) - 1) * 0.9));
    }
  }
  driveSelf = false; readonly party?: Party;

  update(dt: number, sample: () => DriverInput) {
    this.acc = Math.min(this.acc + dt, 0.1);
    while (this.acc >= DT) {
      this.acc -= DT;
      const me = this.sim.cars[0], t = performance.now(), pace = this.sim.distance(me);
      me.input = this.driveSelf ? this.autopilot!.drive(this.sim, pace) : sample();
      // Hold the grid during the countdown: steering toward the racing line this early is what
      // was sliding every rival off its staggered box and into one lane before lights out.
      const locked = this.sim.tick < this.sim.startTick;
      for (const a of this.ai) a.car.input = locked ? NEUTRAL : this.party ? partyDrive(this.sim, this.party, a, pace) : a.drive(this.sim, pace);
      this.sim.step(); this.party?.step(this.sim);
      this.physicsMs += (performance.now() - t - this.physicsMs) * 0.05;
      this.onTick?.();
    }
    this.alpha = this.acc / DT;
  }
  dispose() { this.sim.dispose(); }
}
