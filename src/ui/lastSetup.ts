// The choices on the start screen, kept on this device so the next game is one tap away.
import { AVATARS, MAX_PLAYERS, type Difficulty, type Mode, type Seat } from "../game";

const KEY = "ec-last-setup";

export interface LastSetup {
  mode: Mode;
  bots: number;
  people: number;
  seats: Seat[];
  difficulty: Difficulty;
  handLimit: boolean;
  quick: boolean;
  expansion: boolean;
}

export const defaultSeats = (): Seat[] => Array.from({ length: MAX_PLAYERS }, (_, i) => ({ name: "", avatar: AVATARS[i] }));

const DEFAULTS: LastSetup = { mode: "solo", bots: 2, people: 2, seats: defaultSeats(), difficulty: "hen", handLimit: false, quick: false, expansion: false };

const between = (n: unknown, lo: number, hi: number, fallback: number) => (typeof n === "number" && Number.isInteger(n) && n >= lo && n <= hi ? n : fallback);
const flag = (b: unknown, fallback: boolean) => (typeof b === "boolean" ? b : fallback);

/** What was chosen last time, with anything missing or out of range back at its default. */
export function loadLastSetup(): LastSetup {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!raw || typeof raw !== "object") return DEFAULTS;
    const seats = defaultSeats().map((d, i) => {
      const s = Array.isArray(raw.seats) ? raw.seats[i] : null;
      return {
        name: typeof s?.name === "string" ? s.name.slice(0, 14) : d.name,
        avatar: typeof s?.avatar === "string" && AVATARS.includes(s.avatar) ? s.avatar : d.avatar,
      };
    });
    return {
      mode: raw.mode === "hotseat" ? "hotseat" : "solo",
      bots: between(raw.bots, 1, MAX_PLAYERS - 1, DEFAULTS.bots),
      people: between(raw.people, 2, MAX_PLAYERS, DEFAULTS.people),
      seats,
      difficulty: (["chick", "hen", "rooster"] as const).includes(raw.difficulty) ? raw.difficulty : DEFAULTS.difficulty,
      handLimit: flag(raw.handLimit, DEFAULTS.handLimit),
      quick: flag(raw.quick, DEFAULTS.quick),
      expansion: flag(raw.expansion, DEFAULTS.expansion),
    };
  } catch {
    return DEFAULTS;
  }
}

export function saveLastSetup(setup: LastSetup) {
  try {
    localStorage.setItem(KEY, JSON.stringify(setup));
  } catch {
    /* storage full or blocked: the start screen just won't remember */
  }
}
