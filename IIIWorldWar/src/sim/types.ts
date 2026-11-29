// Rust `ww3_core::sim` / `save` ve src-tauri `saves` / `mods` tipleriyle eşleşir.

export type FactoryKind = 'civilian' | 'military';

export type SimCommand =
  | { type: 'setPlayer'; country: number }
  | { type: 'clearPlayer' }
  | { type: 'setTaxRate'; country: number; rate: number }
  | { type: 'setMilitaryBudget'; country: number; pct: number }
  | { type: 'buildFactory'; country: number; kind: FactoryKind }
  | { type: 'cancelConstruction'; country: number; index: number };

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
}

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
