// Fuzz the engine: random legal play for hundreds of games, checking invariants after every step.
import { describe, expect, it } from "vitest";
import {
  activeBot, activeHuman, botStep, canPlay, discardCards, dismissPeek, drawCard, giveFavorCard, letItHappen,
  placeChicken, playCards, playerById, sayNoWay, startGame, HAND_LIMIT, type CardKind, type GameSetup, type GameState,
} from "./index";

const NAMEABLE: CardKind[] = ["extinguisher", "noway", "skip", "favor", "hen", "hot"];

function randomHumanMove(s: GameState, id: number): GameState {
  const me = playerById(s, id);
  if (s.phase.type === "peek") return dismissPeek(s);
  if (s.phase.type === "placeChicken") return placeChicken(s, Math.floor(Math.random() * (s.deck.length + 1)));
  if (s.phase.type === "favorGive") return giveFavorCard(s, me.hand[0].id);
  if (s.phase.type === "discardDown") return discardCards(s, me.hand.slice(0, s.phase.count).map((c) => c.id));
  if (s.phase.type !== "turn") throw new Error(`unexpected phase ${s.phase.type}`);
  const target = s.players.find((p) => p.alive && p.id !== id)?.id;
  if (Math.random() < 0.4) {
    // Three of a kind, naming a random card.
    for (const c of me.hand) {
      const same = me.hand.filter((d) => d.kind === c.kind).map((d) => d.id).slice(0, 3);
      if (same.length === 3 && canPlay(s, id, same) === "triple") return playCards(s, id, same, target, NAMEABLE[Math.floor(Math.random() * NAMEABLE.length)]);
    }
    for (const c of me.hand) if (typeof canPlay(s, id, [c.id]) === "string") return playCards(s, id, [c.id], target);
    for (const c of me.hand) for (const d of me.hand) {
      if (c.id !== d.id && typeof canPlay(s, id, [c.id, d.id]) === "string") return playCards(s, id, [c.id, d.id], target);
    }
  }
  return drawCard(s);
}

function step(s: GameState): GameState {
  if (s.phase.type === "nopeWindow") {
    if (activeBot(s) !== null) return botStep(s);
    // In pass & play everyone gets asked, holding a No Way or not; only a holder can say it.
    const holder = s.phase.candidates.find((id) => playerById(s, id).hand.some((c) => c.kind === "noway"));
    return holder !== undefined && Math.random() < 0.5 ? sayNoWay(s, holder) : letItHappen(s);
  }
  const bot = activeBot(s);
  if (bot !== null) return botStep(s);
  const h = activeHuman(s);
  if (h === null) throw new Error("nobody can act");
  return randomHumanMove(s, h);
}

function cardCount(s: GameState) {
  return (s.phase.type === "placeChicken" ? 1 : 0) + s.deck.length + s.discard.length + s.players.reduce((a, p) => a + p.hand.length, 0);
}

const SETUPS: GameSetup[] = [
  { mode: "solo", count: 1, difficulty: "chick", handLimit: null, quick: false, expansion: false },
  { mode: "solo", count: 3, difficulty: "hen", handLimit: null, quick: false, expansion: true },
  { mode: "solo", count: 3, difficulty: "rooster", handLimit: HAND_LIMIT, quick: false, expansion: true },
  { mode: "solo", count: 5, difficulty: "rooster", handLimit: null, quick: false, expansion: true },
  { mode: "solo", count: 2, difficulty: "rooster", handLimit: HAND_LIMIT, quick: true, expansion: true },
  { mode: "hotseat", count: 2, difficulty: "hen", handLimit: null, quick: true, expansion: false },
  { mode: "hotseat", count: 6, difficulty: "hen", handLimit: HAND_LIMIT, quick: false, expansion: true },
];

describe("engine fuzz", () => {
  for (const setup of SETUPS) {
    it(`finishes cleanly: ${setup.mode} x${setup.count} ${setup.difficulty}${setup.quick ? " quick" : ""}${setup.handLimit ? " limit" : ""}${setup.expansion ? " expansion" : ""}`, () => {
      for (let g = 0; g < 100; g++) {
        let s = startGame(setup);
        const expected = cardCount(s);
        let n = 0;
        while (s.winner === null) {
          const before = JSON.stringify(s);
          s = step(s);
          expect(cardCount(s)).toBe(expected);
          expect(s.players[s.current].alive).toBe(true);
          expect(JSON.stringify(s)).not.toBe(before);
          expect(++n).toBeLessThan(5000);
          // What anyone "knows" about the pile must be true: people now see it on screen.
          for (const [id, known] of Object.entries(s.botKnowledge)) {
            known.forEach((k, i) => {
              if (k !== null) expect(s.deck[i]?.kind, `player ${id} slot ${i}`).toBe(k);
            });
          }
        }
        expect(s.phase.type).toBe("gameOver");
        // Everyone but the winner went out exactly once; the first player took at least one turn.
        expect(s.outOrder).toHaveLength(s.players.length - 1);
        expect(new Set(s.outOrder).size).toBe(s.players.length - 1);
        expect(s.outOrder).not.toContain(s.winner);
        expect(s.turnsTaken[s.players[0].id]).toBeGreaterThanOrEqual(1);
      }
    });
  }
});

describe("three of a kind", () => {
  it("takes the named card when the target has one, and nothing otherwise", () => {
    const base = startGame({ mode: "solo", count: 1, difficulty: "chick", handLimit: null, quick: false, expansion: false });
    const [me, bot] = base.players;
    const hens = [900, 901, 902].map((id) => ({ id, kind: "hen" as const }));
    me.hand = [...hens];
    bot.hand = [{ id: 950, kind: "noway" }, { id: 951, kind: "skip" }];

    expect(canPlay(base, me.id, hens.map((c) => c.id))).toBe("triple");
    // Needs a named card.
    expect(playCards(base, me.id, hens.map((c) => c.id), bot.id)).toEqual(base);

    // Asking for a Skip: the bot's No Way window opens first; let it pass.
    let s = playCards(base, me.id, hens.map((c) => c.id), bot.id, "skip");
    if (s.phase.type === "nopeWindow") s = letItHappen(s);
    expect(s.players[0].hand.map((c) => c.kind)).toEqual(["skip"]);
    expect(s.players[1].hand.map((c) => c.kind)).toEqual(["noway"]);
    expect(s.discard.slice(-3).map((c) => c.kind)).toEqual(["hen", "hen", "hen"]);

    // Asking for something they don't have: nothing moves.
    s = playCards(base, me.id, hens.map((c) => c.id), bot.id, "extinguisher");
    if (s.phase.type === "nopeWindow") s = letItHappen(s);
    expect(s.players[0].hand).toEqual([]);
    expect(s.players[1].hand).toHaveLength(2);
    expect(s.log[s.log.length - 1]?.text).toMatch(/doesn't have an Extinguisher/);
  });

  it("rejects three cards that don't match", () => {
    const s = startGame({ mode: "solo", count: 1, difficulty: "chick", handLimit: null, quick: false, expansion: false });
    s.players[0].hand = [{ id: 900, kind: "hen" }, { id: 901, kind: "hen" }, { id: 902, kind: "egg" }];
    expect(canPlay(s, 0, [900, 901, 902])).toEqual({ error: "Three cards only work as matching chickens." });
  });
});

describe("what you know about the pile", () => {
  it("keeps a chicken you put back deeper down when you Peek", () => {
    const s = startGame({ mode: "solo", count: 1, difficulty: "chick", handLimit: null, quick: false, expansion: false });
    const [me, bot] = s.players;
    me.hand = [{ id: 900, kind: "peek" }];
    bot.hand = []; // nobody to say No Way, so the Peek resolves at once
    // The pile's only chicken sits 5th from the top, and you know it: you put it there.
    const chicken = s.deck.splice(s.deck.findIndex((c) => c.kind === "chicken"), 1)[0];
    s.deck.splice(4, 0, chicken);
    s.botKnowledge[me.id] = [null, null, null, null, "chicken"];

    const after = playCards(s, me.id, [900]);
    expect(after.phase.type).toBe("peek");
    expect(after.botKnowledge[me.id]).toEqual([...after.deck.slice(0, 3).map((c) => c.kind), null, "chicken"]);
  });
});

describe("bots and three of a kind", () => {
  it("ask for an Extinguisher, not a No Way, while they have none", () => {
    const base = startGame({ mode: "solo", count: 1, difficulty: "rooster", handLimit: null, quick: false, expansion: false });
    const [me, bot] = base.players;
    // You hold a No Way, so every play pauses in the No Way window where the request can be read.
    me.hand = [{ id: 950, kind: "noway" }, { id: 951, kind: "extinguisher" }];
    bot.hand = [900, 901, 902].map((id) => ({ id, kind: "hen" as const }));
    base.current = 1;

    let asked = 0;
    for (let i = 0; i < 300; i++) {
      const s = botStep(base);
      if (s.phase.type !== "nopeWindow") continue; // it drew instead
      expect(s.phase.action.kind).toBe("triple");
      expect(s.phase.action.named).toBe("extinguisher");
      asked++;
    }
    expect(asked).toBeGreaterThan(0);
  });
});

describe("No Way chains", () => {
  const solo = { mode: "solo" as const, count: 2, difficulty: "chick" as const, handLimit: null, quick: false, expansion: false };
  /** You (player 0) play Skip; the two bots hold what's given. */
  function skipWith(bot1: CardKind[], bot2: CardKind[], youToo: CardKind[] = []) {
    const s = startGame(solo);
    let id = 900;
    s.players[0].hand = [{ id: id++, kind: "skip" }, ...youToo.map((kind) => ({ id: id++, kind }))];
    s.players[1].hand = bot1.map((kind) => ({ id: id++, kind }));
    s.players[2].hand = bot2.map((kind) => ({ id: id++, kind }));
    return playCards(s, 0, [900]);
  }

  it("one No Way cancels the card", () => {
    let s = skipWith(["noway"], []);
    expect(s.phase).toMatchObject({ type: "nopeWindow", candidates: [1], noWays: 0 });
    s = sayNoWay(s, 1);
    expect(s.phase.type).toBe("turn"); // nobody left who could answer it
    expect(s.current).toBe(0); // the Skip fizzled, so it's still your turn
    expect(s.log[s.log.length - 1].text).toBe("Your card fizzles.");
  });

  it("a No Way answered with another lets the card through, and a third cancels it again", () => {
    let s = skipWith(["noway"], ["noway"], ["noway"]);
    s = sayNoWay(s, 1);
    // Everyone but Nugget may answer, you included.
    expect(s.phase).toMatchObject({ type: "nopeWindow", candidates: [0, 2], noWays: 1, lastNoWayBy: 1 });
    s = sayNoWay(s, 0);
    expect(s.phase).toMatchObject({ type: "nopeWindow", candidates: [2], noWays: 2, lastNoWayBy: 0 });
    const twice = letItHappen(s);
    expect(twice.current).toBe(1); // the Skip went ahead: Nugget's turn
    const texts = twice.log.map((l) => l.text);
    expect(texts).toContain("You say No Way to Nugget's No Way!");
    expect(texts).toContain("Your Skip goes ahead after all.");

    s = sayNoWay(s, 2);
    expect(s.phase.type).toBe("turn");
    expect(s.current).toBe(0); // three No Ways: off again
    expect(s.discard.filter((c) => c.kind === "noway")).toHaveLength(3);
  });

  it("in pass & play asks every other person, and a No Way can't be said without the card", () => {
    const s = startGame({ mode: "hotseat", count: 3, difficulty: "hen", handLimit: null, quick: false, expansion: false });
    s.players[0].hand = [{ id: 900, kind: "skip" }];
    s.players[1].hand = [{ id: 901, kind: "hen" }];
    s.players[2].hand = [{ id: 902, kind: "noway" }];
    const w = playCards(s, 0, [900]);
    expect(w.phase).toMatchObject({ type: "nopeWindow", candidates: [1, 2] });
    expect(sayNoWay(w, 1)).toEqual(w);
    expect(letItHappen(w).current).toBe(1);
  });

  it("a Rooster bot fights to get its own cancelled card back", () => {
    const s = startGame({ ...solo, count: 1, difficulty: "rooster" });
    s.players[0].hand = [{ id: 900, kind: "noway" }];
    s.players[1].hand = [{ id: 901, kind: "skip" }, { id: 902, kind: "noway" }];
    s.current = 1;
    let w = playCards(s, 1, [901]);
    w = sayNoWay(w, 0);
    expect(w.phase).toMatchObject({ type: "nopeWindow", candidates: [1], noWays: 1 });
    let answered = 0;
    for (let i = 0; i < 200; i++) {
      const after = botStep(w);
      if (after.discard.filter((c) => c.kind === "noway").length === 2) {
        answered++;
        expect(after.current).toBe(0); // its Skip went ahead: your turn
      }
    }
    expect(answered).toBeGreaterThan(150); // Rooster answers about 90% of the time
  });
});

describe("hand limit", () => {
  const limited = { mode: "solo" as const, count: 1, difficulty: "chick" as const, handLimit: 4, quick: false, expansion: false };
  const cards = (start: number, ...kinds: CardKind[]) => kinds.map((kind, i) => ({ id: start + i, kind }));

  it("a steal that takes you over means discarding back down, and your turn goes on", () => {
    let s = startGame(limited);
    s.players[0].hand = cards(900, "hen", "hen", "skip", "peek", "favor");
    s.players[1].hand = cards(950, "egg");
    s = playCards(s, 0, [900, 901], 1);
    expect(s.players[0].hand).toHaveLength(4); // 5 - 2 + 1: at the limit, fine
    expect(s.phase.type).toBe("turn");

    let t = startGame(limited);
    t.players[0].hand = cards(900, "hen", "hen", "skip", "peek", "favor", "shuffle");
    t.players[1].hand = cards(950, "egg");
    t = playCards(t, 0, [900, 901], 1);
    expect(t.phase).toEqual({ type: "discardDown", count: 1, midTurn: true });
    t = discardCards(t, [t.players[0].hand[0].id]);
    expect(t.phase.type).toBe("turn");
    expect(t.current).toBe(0); // still your turn
    expect(t.players[0].hand).toHaveLength(4);
  });

  it("so does a Favor, and a draw over the limit still ends the turn", () => {
    let s = startGame(limited);
    s.players[0].hand = cards(900, "favor", "skip", "peek", "hen", "egg");
    s.players[1].hand = cards(950, "rooster");
    s = playCards(s, 0, [900], 1);
    s = giveFavorCard(s, 950);
    expect(s.phase).toEqual({ type: "discardDown", count: 1, midTurn: true });
    s = discardCards(s, [903]);
    expect(s.phase.type).toBe("turn");
    expect(s.current).toBe(0);

    s.deck.unshift({ id: 990, kind: "chick" });
    s.players[0].hand = cards(900, "skip", "peek", "hen", "egg");
    s = drawCard(s);
    expect(s.phase).toEqual({ type: "discardDown", count: 1 });
    s = discardCards(s, [900]);
    expect(s.current).toBe(1); // the draw ended your turn
  });
});

describe("Rooster", () => {
  const setup = (difficulty: "hen" | "rooster") => ({ mode: "solo" as const, count: 2, difficulty, handLimit: null, quick: false, expansion: false });
  /** Nugget's turn, right after you put a chicken back with nothing drawn since. */
  function afterYouPutOneBack(difficulty: "hen" | "rooster", nugget: CardKind[]) {
    const s = startGame(setup(difficulty));
    s.players[0].hand = [];
    s.players[1].hand = nugget.map((kind, i) => ({ id: 900 + i, kind }));
    s.players[2].hand = [{ id: 950, kind: "egg" }];
    s.current = 1;
    s.chickenPutBack = { by: 0, drawsSince: 0 };
    // Really put back somewhere below: what's on top is safe, so "drew" can be told apart from "dodged".
    s.deck = [...s.deck.filter((c) => c.kind !== "chicken"), ...s.deck.filter((c) => c.kind === "chicken")];
    return s;
  }
  const decisions = (s: GameState, n = 200) => Array.from({ length: n }, () => botStep(s));

  it("distrusts the top card right after someone else puts a chicken back: peeks, or dodges", () => {
    const peeks = decisions(afterYouPutOneBack("rooster", ["peek", "skip", "extinguisher"]));
    expect(peeks.every((s) => s.discard.some((c) => c.id === 900))).toBe(true); // always peeks first
    const dodges = decisions(afterYouPutOneBack("rooster", ["skip", "extinguisher"]));
    expect(dodges.every((s) => s.discard.some((c) => c.id === 900) && s.deck.length === afterYouPutOneBack("rooster", []).deck.length)).toBe(true);
  });

  it("draws as usual once a card has come off the top, or when it put the chicken back itself", () => {
    const later = afterYouPutOneBack("rooster", ["skip", "extinguisher"]);
    later.chickenPutBack = { by: 0, drawsSince: 1 };
    expect(decisions(later).some((s) => s.players[1].hand.length === 3)).toBe(true); // drew at least sometimes
    const own = afterYouPutOneBack("rooster", ["skip", "extinguisher"]);
    own.chickenPutBack = { by: 1, drawsSince: 0 };
    expect(decisions(own).some((s) => s.players[1].hand.length === 3)).toBe(true);
  });

  it("Hen doesn't read it", () => {
    const hen = decisions(afterYouPutOneBack("hen", ["skip", "extinguisher"]));
    expect(hen.some((s) => s.players[1].hand.length === 3)).toBe(true);
  });

  it("exposed, steals with a pair from whoever most likely still holds an Extinguisher", () => {
    const s = startGame(setup("rooster"));
    s.players[0].hand = [{ id: 800, kind: "skip" }];
    s.players[1].hand = [{ id: 900, kind: "hen" }, { id: 901, kind: "hen" }, { id: 902, kind: "egg" }, { id: 903, kind: "rooster" }, { id: 904, kind: "chick" }, { id: 905, kind: "favor" }];
    s.players[2].hand = [{ id: 950, kind: "egg" }, { id: 951, kind: "extinguisher" }];
    s.extinguishersUsed[0] = 1; // you've used yours
    s.current = 1;
    const pairs = decisions(s).filter((t) => t.lastPlay?.cardIds.join() === "900,901");
    expect(pairs.length).toBeGreaterThan(100); // 70% of the time
    expect(pairs.every((t) => t.lastPlay?.targetId === 2)).toBe(true);
  });

  it("holds Double Peck rather than playing it for nothing", () => {
    const s = startGame(setup("rooster"));
    s.players[1].hand = [{ id: 900, kind: "peck" }, { id: 901, kind: "extinguisher" }, { id: 902, kind: "egg" }, { id: 903, kind: "hen" }, { id: 904, kind: "chick" }, { id: 905, kind: "rooster" }];
    s.current = 1;
    s.deck = s.deck.filter((c) => c.kind !== "chicken"); // nothing to be afraid of
    expect(decisions(s).every((t) => !t.discard.some((c) => c.id === 900))).toBe(true);
  });
});

