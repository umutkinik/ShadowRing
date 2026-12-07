// Rust `ww3_core::sim` / `save` ve src-tauri `saves` / `mods` tipleriyle eşleşir.

export type FactoryKind = 'civilian' | 'military';

export type SimCommand =
  | { type: 'setPlayer'; country: number }
  | { type: 'clearPlayer' }
  | { type: 'setTaxRate'; country: number; rate: number }
  | { type: 'setMilitaryBudget'; country: number; pct: number }
  | { type: 'buildFactory'; country: number; kind: FactoryKind }
  | { type: 'cancelConstruction'; country: number; index: number }
  | { type: 'moveUnits'; country: number; units: number[]; cell: number }
  | { type: 'stopUnits'; country: number; units: number[] }
  | { type: 'resupply'; country: number; units: number[] }
  | { type: 'setTactic'; country: number; units: number[]; tactic: 'balanced' | 'assault' | 'hold' }
  | { type: 'fireSupport'; country: number; units: number[]; air: boolean }
  | { type: 'recruit'; country: number; kind: import('./frame').UnitKindId }
  | { type: 'declareWar'; country: number; target: number }
  | { type: 'proposePeace'; country: number; target: number }
  | { type: 'setAiAggression'; value: number }
  | { type: 'diplo'; country: number; target: number; action: DiploAction }
  | { type: 'cancelTraining'; country: number; index: number }
  | { type: 'setAutoCommand'; country: number; on: boolean }
  | { type: 'answerOffer'; country: number; from: number; accept: boolean }
  | { type: 'assignArmy'; country: number; units: number[]; army: number }
  | { type: 'setArmyStance'; country: number; army: number; stance: Stance }
  | { type: 'setAirMission'; country: number; army: number; mission: AirMission }
  | { type: 'setMobilization'; country: number; level: Mobilization }
  | { type: 'setProductionFocus'; country: number; focus: ProductionFocus }
  | { type: 'startResearch'; country: number; branch: number }
  | { type: 'chooseEvent'; country: number; option: number }
  | { type: 'peaceTerms'; country: number; loser: number; terms: PeaceTermsKind }
  | { type: 'nuclearStrike'; country: number; cell: number };

export interface StrikePreview {
  blocked: string | null;
  target: number | null;
  interceptChance: number;
  city: boolean;
  deaths: number;
  enemyUnits: number;
  ownUnits: number;
  retaliation: boolean;
  firstUse: boolean;
  warheads: number;
}

export type PeaceTermsKind = 'annex' | 'puppet' | 'liberate';

export interface ConferenceView {
  loser: number;
  daysLeft: number;
  annexShare: number;
  annexGdp: number;
  tributePerDay: number;
  reparations: number;
}

export type Stance = 'manual' | 'attack' | 'defend';
export type AirMission = 'support' | 'superiority' | 'strategic';
export interface ResearchView {
  /** kara, hava, deniz, sanayi, füze savunması (0–4) */
  levels: number[];
  days: number[];
  /** [dal, ilerleme 0..1, kalan gün] */
  current: [number, number, number] | null;
  speed: number;
}

export type Mobilization = 'peace' | 'partial' | 'total';
export type ProductionFocus = 'balanced' | 'land' | 'air' | 'naval' | 'strategic';

export interface ObjectiveView {
  kind: string;
  progress: number;
  done: boolean;
  current: number;
  goal: number;
  target: number | null;
}

export interface ObjectivesView {
  items: ObjectiveView[];
  score: number;
  victory: boolean;
}

export type DiploAction =
  | 'improveRelations'
  | 'stopImproving'
  | 'nonAggression'
  | 'cancelNonAggression'
  | 'alliance'
  | 'leaveAlliance'
  | 'guarantee'
  | 'revokeGuarantee'
  | 'justifyWar'
  | 'sendAid'
  | 'sanction'
  | 'liftSanction'
  | 'sendArms';

export type PactKind = 'nonAggression' | 'alliance' | 'guarantee';

export interface Evaluation {
  score: number;
  reasons: { key: string; value: number }[];
}

export interface JustView {
  target: number;
  progress: number;
  daysLeft: number;
  ready: boolean;
}

export interface PactView {
  other: number;
  kind: PactKind;
  outgoing: boolean;
}

export interface DiploView {
  influence: number;
  influencePerDay: number;
  relation: number;
  atWar: boolean;
  blocAlly: boolean;
  improving: boolean;
  pacts: PactView[];
  justification: JustView | null;
  justifyDays: number;
  aidAmount: number;
  actions: { action: DiploAction; cost: number; blocked: string | null; eval: Evaluation | null }[];
}

export interface DiploOverview {
  influence: number;
  influencePerDay: number;
  pacts: PactView[];
  improving: number[];
  justifications: JustView[];
  offers: { from: number; kind: PactKind; daysLeft: number }[];
  /** Bize karşı savaş hazırlayanlar (target = hazırlayan ülke) */
  threats: JustView[];
}

export interface UnitCard {
  kind: import('./frame').UnitKindId;
  manpower: number;
  /** [teçhizat anahtarı, gereken, eldeki] */
  equipment: [string, number, number][];
  softAttack: number;
  hardAttack: number;
  defense: number;
  speedKmDay: number;
  days: number;
  affordable: boolean;
}

export interface Equipment {
  tanks: number;
  afv: number;
  artillery: number;
  fighters: number;
  attack_helicopters: number;
  drones: number;
  air_defense: number;
  carriers: number;
  destroyers: number;
  frigates: number;
  submarines: number;
  ballistic_missiles: number;
  hypersonic: number;
  nuclear_warheads: number;
}

export interface Budget {
  tax_income: number;
  exports: number;
  military: number;
  social: number;
  imports: number;
  interest: number;
  construction: number;
}

export interface CountryDetail {
  index: number;
  iso3: string;
  equipment: Equipment;
  militaryPersonnel: number;
  cyber: number;
  construction: { kind: FactoryKind; days_left: number }[];
  budget: Budget;
  blocs: string[];
  baseTaxRate: number;
  baseMilitaryBudget: number;
  socialRate: number;
  constructionSlots: number;
  factoryCosts: [number, number];
  factoryDays: [number, number];
  /** UNIT_KINDS sırasıyla */
  recruitable: boolean[];
  units: number[];
  atWarWith: number[];
  capitulated: boolean;
  casualties: number;
  warWeariness: number;
  unitCards: UnitCard[];
  training: { kind: import('./frame').UnitKindId; progress: number; daysLeft: number }[];
  trainingSlots: number;
  influence: number;
  autoCommand: boolean;
  neighbors: number[];
  armies: { owner: number; id: number; stance: Stance; mission: AirMission }[];
  blockade: number;
  inTransit: number;
  research: ResearchView;
  pendingEvent: { kind: string; other: number | null; daysLeft: number } | null;
  mobilization: Mobilization;
  focus: ProductionFocus;
  /** Aylık: tank, zırhlı araç, topçu, uçak, SİHA, gemi, füze */
  monthlyOutput: number[];
  nuked: number[];
  nuclearArmed: boolean;
  sanctioners: number[];
  sanctionPressure: number;
  annexedBy: number | null;
  puppetOf: number | null;
  conferences: ConferenceView[];
}

export interface WarFront {
  enemy: number;
  weHold: number;
  theyHold: number;
  enemyCasualties: number;
  enemyUnits: number;
  enemyCapitulated: boolean;
  citiesHeld: number;
  citiesTotal: number;
}

/** Yol bulma ızgarası (Rust nav::NAV_W/NAV_H) */
export const NAV_W = 720;
export const NAV_H = 360;
export const lonLatToCell = (lon: number, lat: number) => {
  const x = ((Math.floor(((lon + 180) / 360) * NAV_W) % NAV_W) + NAV_W) % NAV_W;
  const y = Math.min(Math.max(Math.floor(((90 - lat) / 180) * NAV_H), 0), NAV_H - 1);
  return y * NAV_W + x;
};

export interface SaveHeader {
  name: string;
  savedAtMs: number;
  tick: number;
  date: { year: number; month: number; day: number; hour: number };
  playerIso3: string | null;
  engineVersion: string;
}

export interface SaveInfo {
  id: string;
  header: SaveHeader;
  size: number;
}

export interface ModInfo {
  id: string;
  name: string;
  version: string;
  enabled: boolean;
  error: string | null;
}

/** Rust `sim::TAX_RANGE` / `MIL_RANGE` */
export const TAX_RANGE: [number, number] = [0.05, 0.6];
export const MIL_RANGE: [number, number] = [0, 0.25];
