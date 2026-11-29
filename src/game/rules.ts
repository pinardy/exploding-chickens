// The rules. Every exported function takes a state and returns a new one; the
// input is never mutated. Choices that belong to a player (where to put the
// chicken back, which card to hand over, whether to say No Way) are exposed as
// phases, so humans and bots use the same entry points.

import { isPlain, needsNamedCard, type Card, type CardKind, type PlayKind } from "./cards";
import { narrate } from "./narrate";
import {
  alivePlayers,
  cue,
  currentPlayer,
  forgetPileOrder,
  hasCard,
  nextAlive,
  pileTopDrawn,
  playerById,
  rand,
  setEvent,
  shuffleArray,
  takeFromHand,
  newGame,
  type Player,
  type GameSetup,
  type GameState,
  type PendingAction,
} from "./state";

export function startGame(setup: GameSetup): GameState {
  const s = newGame(setup);
  narrate.intro(s);
  return s;
}

// ---------- turn flow (internal) ----------

function advanceTurn(s: GameState) {
  if (s.winner !== null) return;
  const next = nextAlive(s, s.current);
  s.current = s.players.indexOf(next);
  s.turnsLeft = s.pendingAttack > 0 ? s.pendingAttack : 1;
  s.pendingAttack = 0;
  s.phase = { type: "turn" };
  s.turnsTaken[next.id] += 1;
  narrate.turnStart(s, next);
}

function finishOneTurn(s: GameState) {
  s.turnsLeft -= 1;
  if (s.turnsLeft <= 0) {
    advanceTurn(s);
  } else {
    s.phase = { type: "turn" };
    narrate.turnsLeft(s, currentPlayer(s));
  }
}

function checkWinner(s: GameState) {
  const alive = alivePlayers(s);
  if (alive.length !== 1) return;
  s.winner = alive[0].id;
  s.current = s.players.indexOf(alive[0]);
  s.phase = { type: "gameOver" };
  narrate.winner(s, alive[0]);
}

// ---------- drawing ----------

export function drawCard(state: GameState): GameState {
  const s = structuredClone(state);
  if (s.phase.type !== "turn") return s;
  const card = s.deck.shift();
  if (!card) return s; // can't happen: chickens keep the pile from emptying
  pileTopDrawn(s);
  receiveDraw(s, currentPlayer(s), card);
  return s;
}

/** A drawn card arrives in the current player's hand, or it's a chicken and the trouble starts. */
function receiveDraw(s: GameState, p: Player, card: Card) {
  if (card.kind === "chicken") {
    faceChicken(s, p, card);
    return;
  }
  p.hand.push(card);
  cue(s, "draw");
  narrate.drew(s, p, card);
  if (!overHandLimit(s, p, false)) finishOneTurn(s);
}

/**
 * The current player just gained a card: if that takes them over the hand limit, they discard
 * down before anything else happens. True when it did.
 */
function overHandLimit(s: GameState, p: Player, midTurn: boolean): boolean {
  const over = s.handLimit === null ? 0 : p.hand.length - s.handLimit;
  if (over <= 0) return false;
  narrate.overLimit(s, p, over);
  s.phase = { type: "discardDown", count: over, ...(midTurn ? { midTurn } : {}) };
  return true;
}

/** Hot Chicken tosses it on, an Extinguisher puts it out, otherwise boom. */
function faceChicken(s: GameState, p: Player, card: Card, tossed = false) {
  const hot = hasCard(p, "hot");
  if (hot) {
    s.discard.push(...takeFromHand(p, [hot.id]));
    cue(s, "peck");
    s.turnsLeft = 0;
    advanceTurn(s);
    const next = currentPlayer(s);
    narrate.tossed(s, p, next);
    faceChicken(s, next, card, true);
    return;
  }

  const extinguisher = hasCard(p, "extinguisher");
  if (extinguisher) {
    s.discard.push(...takeFromHand(p, [extinguisher.id]));
    s.extinguishersUsed[p.id] += 1;
    setEvent(s, "defuse", p.id);
    cue(s, "defuse");
    narrate.defused(s, p);
    s.phase = { type: "placeChicken", card, turnContinues: tossed };
    return;
  }

  s.discard.push(card, ...p.hand);
  p.hand = [];
  p.alive = false;
  s.outOrder.push(p.id);
  setEvent(s, "explode", p.id);
  cue(s, "boom");
  narrate.exploded(s, p);
  checkWinner(s);
  if (s.winner === null) {
    s.pendingAttack = 0;
    advanceTurn(s);
  }
}

/** Put a defused chicken back; `depth` 0 is the top of the pile. */
export function placeChicken(state: GameState, depth: number): GameState {
  const s = structuredClone(state);
  if (s.phase.type !== "placeChicken") return s;
  const idx = Math.max(0, Math.min(s.deck.length, depth));
  const p = currentPlayer(s);
  const mine = s.botKnowledge[p.id];
  s.deck.splice(idx, 0, s.phase.card);
  forgetPileOrder(s);
  s.chickenPutBack = { by: p.id, drawsSince: 0 };
  if (mine) {
    // The bot that put it back knows exactly where it is; nobody else does.
    const known = mine.slice();
    while (known.length < idx) known.push(null);
    known.splice(idx, 0, "chicken");
    s.botKnowledge[p.id] = known;
  }
  cue(s, "pop");
  narrate.placedChicken(s, p, idx);
  if (s.phase.turnContinues) s.phase = { type: "turn" };
  else finishOneTurn(s);
  return s;
}

/** Discard cards to get back under the hand limit. */
export function discardCards(state: GameState, cardIds: number[]): GameState {
  const s = structuredClone(state);
  if (s.phase.type !== "discardDown" || cardIds.length === 0) return s;
  const p = currentPlayer(s);
  const cards = takeFromHand(p, cardIds.slice(0, s.phase.count));
  s.discard.push(...cards);
  cue(s, "pop");
  narrate.discarded(s, p, cards);
  const left = s.phase.count - cards.length;
  if (left > 0) s.phase = { ...s.phase, count: left };
  else if (s.phase.midTurn) s.phase = { type: "turn" };
  else finishOneTurn(s);
  return s;
}

// ---------- playing cards ----------

export interface PlayError {
  error: string;
}

/** What playing these cards would do, or why it can't be done. */
export function canPlay(s: GameState, playerId: number, cardIds: number[]): PlayKind | PlayError {
  if (s.phase.type !== "turn") return { error: "Not now." };
  const p = currentPlayer(s);
  if (p.id !== playerId) return { error: "It isn't your turn." };
  const cards = cardIds.map((id) => p.hand.find((c) => c.id === id)).filter((c): c is Card => !!c);
  if (cards.length !== cardIds.length) return { error: "Card not in hand." };
  if (cards.length === 2 || cards.length === 3) {
    const k = cards[0].kind;
    if (isPlain(k) && cards.every((c) => c.kind === k)) return cards.length === 2 ? "pair" : "triple";
    return { error: `${cards.length === 2 ? "Two" : "Three"} cards only work as matching chickens.` };
  }
  if (cards.length !== 1) return { error: "Play one action card, or two or three matching chickens." };
  switch (cards[0].kind) {
    case "noway":
      return { error: "No Way only cancels someone else's action." };
    case "extinguisher":
      return { error: "Extinguishers are used automatically when you draw a chicken." };
    case "chicken":
      return { error: "You can't play that." };
    case "hot":
      return { error: "Hot Chicken works on its own when you draw a chicken." };
    case "hen":
    case "rooster":
    case "chick":
    case "egg":
      return { error: "Plain chickens work as a pair or three of a kind." };
    default:
      return cards[0].kind;
  }
}

/**
 * Play cards. If anyone else holds No Way the game pauses in a nopeWindow until
 * they all decide (bots via botStep, people via sayNoWay / passOnNope); otherwise
 * the action resolves immediately.
 */
export function playCards(state: GameState, playerId: number, cardIds: number[], targetId?: number, named?: CardKind): GameState {
  const s = structuredClone(state);
  const kind = canPlay(s, playerId, cardIds);
  if (typeof kind !== "string") return s;
  if (needsNamedCard(kind) && !named) return s;
  const p = currentPlayer(s);
  const cards = takeFromHand(p, cardIds);
  s.discard.push(...cards);
  s.lastPlay = { id: s.nextId++, actorId: p.id, cardIds: cardIds.slice(), targetId };
  cue(s, kind === "pair" || kind === "triple" ? "cluck" : "pop");

  const action: PendingAction = { actorId: p.id, kind, cards, targetId, ...(needsNamedCard(kind) ? { named } : {}) };
  narrate.played(s, p, action, targetId !== undefined ? playerById(s, targetId) : null);

  openNopeWindow(s, action, 0, p.id);
  return s;
}

/**
 * Who gets a say on the latest card or No Way: anyone else holding a No Way. In pass & play
 * every other person gets asked whether or not they hold one, so that the question coming up
 * at all doesn't tell the table someone has a No Way.
 */
function nopeCandidates(s: GameState, excludeId: number): number[] {
  return alivePlayers(s)
    .filter((o) => o.id !== excludeId && (hasCard(o, "noway") || (s.mode === "hotseat" && o.isHuman)))
    .map((o) => o.id);
}

/** Give everyone else their chance to object, or settle the card at once if nobody can. */
function openNopeWindow(s: GameState, action: PendingAction, noWays: number, lastById: number) {
  const candidates = nopeCandidates(s, lastById);
  if (candidates.length > 0) {
    s.phase = { type: "nopeWindow", action, candidates, noWays, ...(noWays > 0 ? { lastNoWayBy: lastById } : {}) };
  } else {
    settleAction(s, action, noWays);
  }
}

/** Nobody else objects: an odd number of No Ways cancels the card, an even number lets it through. */
function settleAction(s: GameState, action: PendingAction, noWays: number) {
  s.phase = { type: "turn" };
  if (noWays % 2 === 1) {
    narrate.cancelled(s, playerById(s, action.actorId));
    return;
  }
  if (noWays > 0) narrate.goesAhead(s, playerById(s, action.actorId), action);
  resolveAction(s, action);
}

/**
 * A candidate plays No Way: on the card if nobody has yet, otherwise on the last No Way. Everyone
 * else (the card's player included) then gets the chance to answer it with another.
 */
export function sayNoWay(state: GameState, playerId: number): GameState {
  const s = structuredClone(state);
  if (s.phase.type !== "nopeWindow" || !s.phase.candidates.includes(playerId)) return s;
  const h = playerById(s, playerId);
  const card = hasCard(h, "noway");
  if (!card) return s;
  const { action, lastNoWayBy } = s.phase;
  const noWays = (s.phase.noWays ?? 0) + 1;
  s.discard.push(...takeFromHand(h, [card.id]));
  s.lastPlay = { id: s.nextId++, actorId: h.id, cardIds: [card.id] };
  cue(s, "buzz");
  narrate.noWay(s, h, playerById(s, noWays === 1 ? action.actorId : lastNoWayBy!), noWays);
  openNopeWindow(s, action, noWays, h.id);
  return s;
}

/** Some candidates decline to object. When nobody is left to decide, the card is settled. */
export function passOnNope(state: GameState, playerIds: number[]): GameState {
  const s = structuredClone(state);
  if (s.phase.type !== "nopeWindow") return s;
  const remaining = s.phase.candidates.filter((id) => !playerIds.includes(id));
  if (remaining.length > 0) {
    s.phase = { ...s.phase, candidates: remaining };
  } else {
    settleAction(s, s.phase.action, s.phase.noWays ?? 0);
  }
  return s;
}

/** Everyone still deciding lets it happen (the window timed out). */
export function letItHappen(state: GameState): GameState {
  return state.phase.type === "nopeWindow" ? passOnNope(state, state.phase.candidates) : state;
}

function resolveAction(s: GameState, a: PendingAction) {
  const p = playerById(s, a.actorId);
  switch (a.kind) {
    case "skip":
      narrate.skipped(s, p);
      finishOneTurn(s);
      return;

    case "peck": {
      const turns = s.turnsLeft > 1 ? s.turnsLeft + 2 : 2;
      s.pendingAttack = turns;
      s.turnsLeft = 0;
      cue(s, "peck");
      narrate.pecked(s, p, nextAlive(s, s.current), turns);
      advanceTurn(s);
      return;
    }

    case "reverse":
      s.direction = s.direction === 1 ? -1 : 1;
      narrate.reversed(s, p);
      finishOneTurn(s);
      return;

    case "escape":
      narrate.escaped(s, p, s.turnsLeft);
      s.turnsLeft = 0;
      advanceTurn(s);
      return;

    case "bottom": {
      const card = s.deck.pop()!;
      // Positions from the top don't move, but anything known about the old bottom card is gone.
      for (const k of Object.keys(s.botKnowledge)) {
        const known = s.botKnowledge[Number(k)];
        if (known.length > s.deck.length) known.length = s.deck.length;
      }
      narrate.drewFromBottom(s, p);
      receiveDraw(s, p, card);
      return;
    }

    case "careful": {
      const idx = s.deck.findIndex((c) => c.kind !== "chicken");
      narrate.carefulPeck(s, p, idx !== -1);
      if (idx === -1) {
        finishOneTurn(s);
        return;
      }
      const [card] = s.deck.splice(idx, 1);
      for (const k of Object.keys(s.botKnowledge)) s.botKnowledge[Number(k)].splice(idx, 1);
      if (idx === 0 && s.chickenPutBack) s.chickenPutBack = { ...s.chickenPutBack, drawsSince: s.chickenPutBack.drawsSince + 1 };
      receiveDraw(s, p, card);
      return;
    }

    case "fox": {
      const t = playerById(s, a.targetId!);
      const eaten = t.hand.filter((c) => c.kind === "favor" || isPlain(c.kind));
      s.discard.push(...takeFromHand(t, eaten.map((c) => c.id)));
      cue(s, "cluck");
      narrate.foxed(s, t, eaten.length);
      return;
    }

    case "scramble": {
      const alive = alivePlayers(s);
      const pool = shuffleArray(alive.flatMap((q) => q.hand));
      for (const q of alive) q.hand = pool.splice(0, q.hand.length);
      cue(s, "shuffle");
      narrate.scrambled(s);
      return;
    }

    case "shuffle":
      s.deck = shuffleArray(s.deck);
      forgetPileOrder(s);
      s.chickenPutBack = null;
      cue(s, "shuffle");
      narrate.shuffled(s);
      return;

    case "peek": {
      const top = s.deck.slice(0, 3);
      cue(s, "peek");
      // Fill in the top three; whatever was already known deeper down (a chicken put back) stays known.
      const known = s.botKnowledge[p.id].slice();
      top.forEach((c, i) => (known[i] = c.kind));
      s.botKnowledge[p.id] = known;
      if (p.isHuman) {
        s.phase = { type: "peek", cards: top };
      } else {
        narrate.botPeeked(s, p, top[0]?.kind === "chicken");
      }
      return;
    }

    case "favor": {
      const t = playerById(s, a.targetId!);
      if (!t.alive || t.hand.length === 0) narrate.nothingToTake(s, t, "give");
      else s.phase = { type: "favorGive", giverId: t.id, toId: p.id };
      return;
    }

    case "pair": {
      const t = playerById(s, a.targetId!);
      if (!t.alive || t.hand.length === 0) {
        narrate.nothingToTake(s, t, "steal");
        return;
      }
      const stolen = t.hand.splice(rand(t.hand.length), 1)[0];
      p.hand.push(stolen);
      cue(s, "cluck");
      narrate.stole(s, p, t, stolen);
      overHandLimit(s, p, true);
      return;
    }

    case "triple": {
      const t = playerById(s, a.targetId!);
      const wanted = t.alive ? t.hand.find((c) => c.kind === a.named) : undefined;
      if (wanted) {
        p.hand.push(...takeFromHand(t, [wanted.id]));
        cue(s, "cluck");
      }
      narrate.namedTake(s, p, t, a.named!, !!wanted);
      if (wanted) overHandLimit(s, p, true);
      return;
    }
  }
}

export function dismissPeek(state: GameState): GameState {
  if (state.phase.type !== "peek") return state;
  return { ...state, phase: { type: "turn" } };
}

export function giveFavorCard(state: GameState, cardId: number): GameState {
  const s = structuredClone(state);
  if (s.phase.type !== "favorGive") return s;
  const giver = playerById(s, s.phase.giverId);
  const to = playerById(s, s.phase.toId);
  const [card] = takeFromHand(giver, [cardId]);
  to.hand.push(card);
  cue(s, "cluck");
  narrate.handedOver(s, giver, to, card);
  s.phase = { type: "turn" };
  overHandLimit(s, to, true);
  return s;
}

export function clearEvent(state: GameState): GameState {
  return state.event ? { ...state, event: null } : state;
}

// ---------- who acts next ----------

/** The person who must act now (and should be holding the phone), or null. */
export function activeHuman(s: GameState): number | null {
  if (s.winner !== null) return null;
  const actor = s.phase.type === "favorGive" ? playerById(s, s.phase.giverId) : currentPlayer(s);
  return actor.isHuman ? actor.id : null;
}

/** Whether `p` is the human currently allowed to play cards or draw. */
export function isTurnOf(s: GameState, playerId: number): boolean {
  return s.phase.type === "turn" && currentPlayer(s).id === playerId && playerById(s, playerId).alive;
}
