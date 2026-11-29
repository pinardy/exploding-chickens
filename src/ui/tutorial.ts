// A scripted first game: you against one bot, with the deck stacked so each lesson happens for
// real: Peek, dodging with Skip, an Extinguisher save, stealing with a pair, putting a chicken
// back, and winning. The bot just draws, and puts any chicken it defuses back on top, so the
// game always plays out the same way. It plays through the ordinary engine and screens.
import { botStep, drawCard, passOnNope, placeChicken, playerById, shuffleArray, startGame, type CardKind, type GameSetup, type GameState, type PlayKind } from "../game";

export const TUTORIAL_SETUP: GameSetup = { mode: "solo", count: 1, difficulty: "chick", handLimit: null, quick: false, expansion: false };

/** You hold Peek, Skip, two Hens and an Extinguisher; Nugget holds two Extinguishers; the chicken is on top. */
export function tutorialGame(): GameState {
  const s = startGame(TUTORIAL_SETUP);
  const pool = [...s.deck, ...s.players.flatMap((p) => p.hand)];
  const take = (kind: CardKind) => {
    const i = pool.findIndex((c) => c.kind === kind);
    if (i === -1) throw new Error(`tutorial deck has no ${kind}`);
    return pool.splice(i, 1)[0];
  };
  s.players[0].hand = (["peek", "skip", "hen", "hen", "extinguisher"] as CardKind[]).map(take);
  s.players[1].hand = (["extinguisher", "extinguisher"] as CardKind[]).map(take);
  s.deck = [take("chicken"), take("chick"), take("rooster"), ...shuffleArray(pool)];
  return s;
}

/** The tutorial's bot: draws, puts a defused chicken back on top, never says No Way. */
export function tutorialBotStep(s: GameState): GameState {
  switch (s.phase.type) {
    case "turn":
      return drawCard(s);
    case "placeChicken":
      return placeChicken(s, 0);
    case "nopeWindow":
      return passOnNope(s, s.phase.candidates.filter((id) => !playerById(s, id).isHuman));
    default:
      return botStep(s);
  }
}

export interface TutorialStep {
  text: string;
  /** Ends when you tap Next; otherwise when `done` sees it happen. */
  next?: boolean;
  /** Cards in your hand to point at. */
  point?: CardKind[];
  /** The only plays allowed during this step. */
  allowPlay?: PlayKind[];
  allowDraw?: boolean;
  done?: (s: GameState) => boolean;
}

const yourTurn = (s: GameState) => s.current === 0 && s.phase.type === "turn" && s.event === null;

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    text: "Welcome to the coop! On your turn, play as many cards as you like, then draw one to end it. Draw an Exploding Chicken 💥 without an Extinguisher 🧯 and you’re out.",
    next: true,
  },
  {
    text: "Look before you leap: tap Peek, then Play, to see the top three cards of the pile.",
    point: ["peek"],
    allowPlay: ["peek"],
    done: (s) => s.phase.type === "peek",
  },
  {
    text: "The card on the left is the next one anyone draws. Take a look, then tap Got it.",
    done: (s) => s.phase.type !== "peek",
  },
  {
    text: "The next card is an Exploding Chicken! Play Skip: it ends your turn without drawing.",
    point: ["skip"],
    allowPlay: ["skip"],
    done: (s) => s.current !== 0,
  },
  {
    text: "Now Nugget has to draw…",
    done: yourTurn,
  },
  {
    text: "Nugget drew the chicken, but had an Extinguisher, so put it out and hid the chicken back in the pile. Only Nugget knows where it went.",
    next: true,
  },
  {
    text: "Two matching chickens steal a random card. Tap both Hens, then Play, and pick Nugget.",
    point: ["hen"],
    allowPlay: ["pair"],
    done: (s) => yourTurn(s) && !s.players[0].hand.some((c) => c.kind === "hen"),
  },
  {
    text: "You stole Nugget’s last card: an Extinguisher! Now you’ve got two. Draw a card to end your turn.",
    allowDraw: true,
    done: (s) => s.phase.type === "placeChicken" || s.current !== 0,
  },
  {
    text: "It was the chicken, and your Extinguisher put it out. You choose where it goes back: put it on top, so Nugget draws it next.",
    done: (s) => s.phase.type !== "placeChicken",
  },
  {
    text: "Nugget has no Extinguisher left…",
    done: (s) => s.winner !== null,
  },
];
