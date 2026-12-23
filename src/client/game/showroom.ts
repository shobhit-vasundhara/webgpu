import type { CarSpec } from '../../shared/cars';

/** How the garage presents each vehicle: maker, where it comes from, how rare it is. Looks only, never the driving. */
export type Origin = 'jdm' | 'euro' | 'usa' | 'india';
export type Rarity = 'street' | 'tuner' | 'race' | 'legend' | 'hyper' | 'icon';
export interface Showcase { brand: string; model: string; origin: Origin; rarity: Rarity; year?: number }

export const RARITY: Record<Rarity, string> = { street: 'Street', tuner: 'Tuner', race: 'Race', legend: 'Legend', hyper: 'Hyper', icon: 'Icon' };
export const ORIGIN: Record<Origin, string> = { jdm: 'Japan', euro: 'Europe', usa: 'USA', india: 'India' };

const S: Record<string, Showcase> = {
  m4: { brand: 'BMW', model: 'M4 Competition', origin: 'euro', rarity: 'street', year: 2021 },
  m3gtr: { brand: 'BMW', model: 'M3 GTR', origin: 'euro', rarity: 'legend', year: 2005 },
  e36: { brand: 'BMW', model: 'E36 M3 B58', origin: 'euro', rarity: 'tuner', year: 1995 },
  gt3rs: { brand: 'Porsche', model: '911 GT3 RS', origin: 'euro', rarity: 'race', year: 2023 },
  rx7: { brand: 'Mazda', model: 'RX-7 FD', origin: 'jdm', rarity: 'tuner', year: 1993 },
  rx7han: { brand: 'Mazda', model: 'RX-7 VeilSide “Han”', origin: 'jdm', rarity: 'icon', year: 2006 },
  rx7tuned: { brand: 'Mazda', model: 'RX-7 Tuned', origin: 'jdm', rarity: 'tuner', year: 1995 },
  r35gt: { brand: 'Nissan', model: 'GT-R R35 GT V2', origin: 'jdm', rarity: 'tuner', year: 2017 },
  rs5: { brand: 'Audi', model: 'RS5', origin: 'euro', rarity: 'street', year: 2020 },
  roadster: { brand: 'Tesla', model: 'Roadster', origin: 'usa', rarity: 'hyper', year: 2020 },
  sian: { brand: 'Lamborghini', model: 'Sián FKP 37', origin: 'euro', rarity: 'hyper', year: 2020 },
  svj: { brand: 'Lamborghini', model: 'Aventador SVJ', origin: 'euro', rarity: 'hyper', year: 2019 },
  agera: { brand: 'Koenigsegg', model: 'Agera RS', origin: 'euro', rarity: 'hyper', year: 2017 },
  mcl35: { brand: 'McLaren', model: 'MCL35M', origin: 'euro', rarity: 'race', year: 2021 },
  supersport: { brand: 'Ducati', model: 'SuperSport S', origin: 'euro', rarity: 'street', year: 2021 },
  r34eddie: { brand: 'Nissan', model: 'Skyline R34 “Eddie”', origin: 'jdm', rarity: 'icon', year: 1999 },
  r34: { brand: 'Nissan', model: 'Skyline GT-R R34', origin: 'jdm', rarity: 'legend', year: 1999 },
  supra: { brand: 'Toyota', model: 'Supra JGTC', origin: 'jdm', rarity: 'race', year: 1997 },
  stratos: { brand: 'Lancia', model: 'Stratos HF', origin: 'euro', rarity: 'legend', year: 1974 },
  nsx: { brand: 'Honda', model: 'NSX', origin: 'jdm', rarity: 'legend', year: 1990 },
  viper: { brand: 'Dodge', model: 'Viper “JV”', origin: 'usa', rarity: 'icon', year: 2005 },
  clk: { brand: 'Mercedes', model: 'CLK 500 “Kaze”', origin: 'euro', rarity: 'icon', year: 2005 },
  z350: { brand: 'Nissan', model: '350Z “Rachel”', origin: 'jdm', rarity: 'icon', year: 2004 },
  p1gtr: { brand: 'McLaren', model: 'P1 GTR', origin: 'euro', rarity: 'hyper', year: 2015 },
  rwb: { brand: 'Porsche', model: '911 RWB', origin: 'euro', rarity: 'tuner', year: 1989 },
  batmobile: { brand: 'Wayne Ent.', model: 'Batmobile', origin: 'usa', rarity: 'icon', year: 2016 },
  delorean: { brand: 'DeLorean', model: 'DMC-12', origin: 'usa', rarity: 'legend', year: 1981 },
  noire: { brand: 'Bugatti', model: 'La Voiture Noire', origin: 'euro', rarity: 'hyper', year: 2019 },
  countach: { brand: 'Lamborghini', model: 'Countach LP500S', origin: 'euro', rarity: 'legend', year: 1982 },
  ambassador: { brand: 'Hindustan', model: 'Ambassador', origin: 'india', rarity: 'legend', year: 1958 },
  nano: { brand: 'Tata', model: 'Nano', origin: 'india', rarity: 'street', year: 2008 },
  zen: { brand: 'Maruti Suzuki', model: 'Zen “Outlaw”', origin: 'india', rarity: 'tuner', year: 1993 },
  omni: { brand: 'Maruti Suzuki', model: 'Omni “Outlaw”', origin: 'india', rarity: 'tuner', year: 1984 },
  scorpio: { brand: 'Mahindra', model: 'Scorpio', origin: 'india', rarity: 'street', year: 2014 },
  swift: { brand: 'Maruti Suzuki', model: 'Swift', origin: 'india', rarity: 'street', year: 2018 },
  fortuner: { brand: 'Toyota', model: 'Fortuner Legender', origin: 'india', rarity: 'street', year: 2021 },
  ae86: { brand: 'Toyota', model: 'AE86 Panda', origin: 'jdm', rarity: 'tuner', year: 1986 },
  bolide: { brand: 'Bugatti', model: 'Bolide', origin: 'euro', rarity: 'hyper', year: 2024 },
  lambovgt: { brand: 'Lamborghini', model: 'V12 Vision GT', origin: 'euro', rarity: 'hyper', year: 2019 },
  senna: { brand: 'McLaren', model: 'Senna', origin: 'euro', rarity: 'hyper', year: 2018 },
  p918: { brand: 'Porsche', model: '918 Spyder', origin: 'euro', rarity: 'hyper', year: 2015 },
  amfuture: { brand: 'Aston Martin', model: 'DB11 “Blower”', origin: 'euro', rarity: 'icon', year: 2017 },
  neonwraith: { brand: 'Apex Works', model: 'Neon Wraith', origin: 'usa', rarity: 'icon', year: 2077 },
  futura: { brand: 'Apex Works', model: 'Futura GT', origin: 'euro', rarity: 'icon', year: 2050 },
};

/** A car dropped in later has no entry: its first word is taken as the maker. */
export function showcase(c: CarSpec): Showcase {
  const known = S[c.id]; if (known) return known;
  const [brand, ...rest] = c.name.split(' ');
  return { brand, model: rest.join(' ') || c.name, origin: 'euro', rarity: 'street' };
}

/** Performance index, 100..999, from the garage bars: the one number that says where a car sits in the field. */
export function rating(c: CarSpec) {
  const s = c.stats, score = 0.35 * s.speed + 0.3 * s.acceleration + 0.25 * s.handling + 0.1 * s.nitro;
  // Spread so the slowest street car sits near 420 and the open-wheeler near the top.
  return Math.round(Math.min(999, Math.max(100, 420 + (score - 0.804) * 3240)));
}
export const carClass = (r: number) => (r >= 900 ? 'X' : r >= 780 ? 'S' : r >= 640 ? 'A' : r >= 500 ? 'B' : r >= 350 ? 'C' : 'D');

export const FILTERS: [string, string, (c: CarSpec) => boolean][] = [
  ['all', 'All', () => true],
  ['jdm', 'JDM', (c) => showcase(c).origin === 'jdm'],
  ['euro', 'Europe', (c) => showcase(c).origin === 'euro'],
  ['usa', 'USA', (c) => showcase(c).origin === 'usa'],
  ['india', 'India', (c) => showcase(c).origin === 'india'],
  ['hyper', 'Hyper', (c) => showcase(c).rarity === 'hyper'],
  ['race', 'Race', (c) => showcase(c).rarity === 'race'],
  ['rare', 'Legends & icons', (c) => ['legend', 'icon'].includes(showcase(c).rarity)],
];
