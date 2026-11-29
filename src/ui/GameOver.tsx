import { isYou, playerById, type GameState, type Player } from "../game";
import type { Difficulty } from "../game";
import { ordinal } from "./format";
import type { Stats } from "./stats";

interface Props {
  state: GameState;
  /** Whose phone it is: in solo, you. */
  viewerId: number;
  /** Lifetime tally including this game, once it's been recorded. */
  stats: Stats | null;
  onPlayAgain: () => void;
  onMenu: () => void;
  /** The end of the tutorial: what else is in the deck, and where to go next. */
  tutorial?: boolean;
}

/** Winner first, then everyone else from last out to first out. */
function standings(state: GameState): Player[] {
  const winner = state.winner !== null ? [playerById(state, state.winner)] : [];
  const rest = [...state.outOrder].reverse().map((id) => playerById(state, id));
  const unplaced = state.players.filter((p) => !winner.includes(p) && !rest.includes(p));
  return [...winner, ...rest, ...unplaced];
}

export function GameOver({ state, viewerId, stats, onPlayAgain, onMenu, tutorial }: Props) {
  if (tutorial) return <TutorialOver onReplay={onPlayAgain} onPlay={onMenu} />;
  const winner = playerById(state, state.winner!);
  const viewer = playerById(state, viewerId);
  const solo = state.mode === "solo";
  const won = solo && winner.id === viewer.id;
  const table = standings(state);
  const place = table.indexOf(viewer) + 1;
  const turns = state.turnsTaken[viewer.id];

  return (
    <div className="over" role="dialog" aria-modal="true" aria-labelledby="over-title">
      <div className="trophy">{won || !solo ? "🏆" : "🍗"}</div>
      <h2 id="over-title">{won ? "You win!" : `${winner.name} wins!`}</h2>
      {solo ? (
        <p>
          {won ? "Last chicken standing. " : `You finished ${ordinal(place)} of ${table.length}. `}
          You lasted {turns} turn{turns === 1 ? "" : "s"}.
        </p>
      ) : (
        <p>Last chicken standing. The coop is theirs.</p>
      )}

      <ol className="standings">
        {table.map((p, i) => (
          <li key={p.id} className={p.id === viewer.id && solo ? "me" : ""}>
            <span className="place">{ordinal(i + 1)}</span>
            <span className="who">
              {i === 0 ? p.avatar : "🍗"} {isYou(state, p) ? "You" : p.name}
            </span>
            <span className="turns">
              {state.turnsTaken[p.id]} turn{state.turnsTaken[p.id] === 1 ? "" : "s"}
            </span>
          </li>
        ))}
      </ol>

      {solo && stats && <Record stats={stats} difficulty={state.difficulty} won={won} />}

      {/* eslint-disable-next-line jsx-a11y/no-autofocus -- the game is over; this is the next step */}
      <button type="button" autoFocus onClick={onPlayAgain}>
        Play again
      </button>
      <button type="button" className="ghost" onClick={onMenu}>
        Back to menu
      </button>
    </div>
  );
}

const LEVEL_NAMES: Record<Difficulty, string> = { chick: "Chick", hen: "Hen", rooster: "Rooster" };

/** Your record at this difficulty, and the win streak. */
function Record({ stats, difficulty, won }: { stats: Stats; difficulty: Difficulty; won: boolean }) {
  const level = stats.byLevel[difficulty];
  const newBest = won && stats.streak > 1 && stats.streak === stats.bestStreak;
  return (
    <p className="record">
      Against {LEVEL_NAMES[difficulty]} bots: {level.wins} win{level.wins === 1 ? "" : "s"} in {level.games} game{level.games === 1 ? "" : "s"}
      {won ? (
        <>
          <br />
          {stats.streak} win{stats.streak === 1 ? "" : "s"} in a row{newBest ? " · a new best! 🔥" : ` · best ${stats.bestStreak}`}
        </>
      ) : (
        stats.bestStreak > 0 && (
          <>
            <br />
            Win streak reset · best {stats.bestStreak}
          </>
        )
      )}
    </p>
  );
}

/** The tutorial is won: the rest of the deck in a few lines, then a real game. */
function TutorialOver({ onReplay, onPlay }: { onReplay: () => void; onPlay: () => void }) {
  return (
    <div className="over" role="dialog" aria-modal="true" aria-labelledby="over-title">
      <div className="trophy">🏆</div>
      <h2 id="over-title">You win!</h2>
      <p>Last chicken standing wins. That’s the whole game. A few more cards you’ll meet:</p>
      <ul className="tutorial-cards">
        <li>✋ <b>No Way</b> cancels someone’s card, and can be answered with another.</li>
        <li>⚡ <b>Double Peck</b> ends your turn and makes the next player take two.</li>
        <li>🤝 <b>Favor</b> makes someone hand you a card of their choice.</li>
        <li>🔀 <b>Coop Shuffle</b> shuffles the pile, and everyone’s Peeks with it.</li>
      </ul>
      <p className="tutorial-tip">Press and hold any card to read what it does.</p>
      {/* eslint-disable-next-line jsx-a11y/no-autofocus -- the tutorial is over; this is the next step */}
      <button type="button" autoFocus onClick={onPlay}>
        Play a game
      </button>
      <button type="button" className="ghost" onClick={onReplay}>
        Replay the tutorial
      </button>
    </div>
  );
}
