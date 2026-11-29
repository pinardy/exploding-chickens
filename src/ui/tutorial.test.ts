import { describe, expect, it } from "vitest";
import { activeBot, clearEvent, dismissPeek, drawCard, placeChicken, playCards, type GameState } from "../game";
import { TUTORIAL_STEPS, tutorialBotStep, tutorialGame } from "./tutorial";

/** Let the bot (and the clock) run until it's a person's move. */
function runBots(s: GameState): GameState {
  for (let i = 0; i < 50; i++) {
    if (s.event) s = clearEvent(s);
    else if (activeBot(s) !== null) s = tutorialBotStep(s);
    else return s;
  }
  throw new Error("bot never finished");
}

describe("tutorial", () => {
  it("plays out the same way every time, each step finishing in order, and you win", () => {
    for (let run = 0; run < 50; run++) {
      let s = tutorialGame();
      let step = 0;
      const advance = () => {
        while (step < TUTORIAL_STEPS.length && TUTORIAL_STEPS[step].done?.(s)) step++;
      };
      const card = (kind: string) => s.players[0].hand.filter((c) => c.kind === kind).map((c) => c.id);

      expect(TUTORIAL_STEPS[step].next).toBe(true);
      step++; // Next
      s = playCards(s, 0, card("peek"));
      advance();
      expect(s.phase.type === "peek" && s.phase.cards.map((c) => c.kind)).toEqual(["chicken", "chick", "rooster"]);
      s = dismissPeek(s);
      advance();
      s = playCards(s, 0, card("skip"));
      advance();
      s = runBots(s);
      advance();
      expect(step).toBe(5);
      expect(s.players[1].hand.map((c) => c.kind)).toEqual(["extinguisher"]);
      expect(s.deck[0].kind).toBe("chicken"); // Nugget put it back on top
      step++; // Next
      s = playCards(s, 0, card("hen"), 1);
      advance();
      expect(card("extinguisher")).toHaveLength(2);
      expect(s.players[1].hand).toHaveLength(0);
      s = drawCard(s);
      s = clearEvent(s);
      advance();
      expect(s.phase.type).toBe("placeChicken");
      s = placeChicken(s, 0);
      advance();
      s = runBots(s);
      advance();
      expect(step).toBe(TUTORIAL_STEPS.length);
      expect(s.winner).toBe(0);
    }
  });
});
