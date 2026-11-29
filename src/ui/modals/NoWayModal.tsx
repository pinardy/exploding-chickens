import { useState, type CSSProperties } from "react";
import { type Player, actionLabel, askingFor, type PendingAction } from "../../game";
import { Modal } from "./Modal";

interface Props {
  action: PendingAction;
  actor: Player;
  /** The people being asked. In pass & play that's everyone but whoever spoke last, holding a No Way or not. */
  candidates: Player[];
  /** How many No Ways have been said so far: odd means the card is currently off. */
  noWays: number;
  /** Who said the latest No Way, if any. */
  lastNoWayBy: Player | null;
  viewerId: number;
  hotseat: boolean;
  seconds: number;
  onNoWay: (playerId: number) => void;
  onLetItHappen: () => void;
}

/** A timed chance to cancel the card just played, or to answer a No Way with another. */
export function NoWayModal({ action, actor, candidates, noWays, lastNoWayBy, viewerId, hotseat, seconds, onNoWay, onLetItHappen }: Props) {
  /** Someone in pass & play tapped their button without holding a No Way. */
  const [empty, setEmpty] = useState<string | null>(null);
  const name = (p: Player) => (p.id === viewerId && !hotseat ? "you" : p.name);
  const card = `${actionLabel(action)}${askingFor(action)}`;
  const off = noWays % 2 === 1;

  const title =
    noWays === 0
      ? `${actor.name} played ${card}${action.targetId === viewerId && !hotseat ? " on you" : ""}`
      : `${capitalise(name(lastNoWayBy!))} said No Way${noWays > 1 ? " back" : ""}!`;
  const status =
    noWays === 0 ? null : off ? `${capitalise(possessive(name(actor)))} ${actionLabel(action)} is off… unless someone answers.` : `${capitalise(possessive(name(actor)))} ${actionLabel(action)} is back on… unless someone answers.`;

  const press = (p: Player) => {
    if (!p.hand.some((c) => c.kind === "noway")) return setEmpty(p.name);
    setEmpty(null);
    onNoWay(p.id);
  };

  return (
    <Modal title={title}>
      {status && <p className="noway-status">{status}</p>}
      <p>{hotseat ? "Anyone with a No Way card can answer. Quick!" : off ? "Answer with a No Way of your own?" : "Cancel it with No Way?"}</p>
      {empty && (
        <p className="noway-empty" role="status">
          {empty} has no No Way card.
        </p>
      )}
      {/* keyed on the action and the No Ways so far, so the bar restarts for each new chance */}
      <div className="countdown" key={`${action.cards[0].id}-${noWays}`} style={{ "--secs": `${seconds}s` } as CSSProperties}>
        <i />
      </div>
      <div className="buttons">
        <button type="button" className="ghost" onClick={onLetItHappen}>
          {off ? "Leave it off" : "Let it happen"}
        </button>
        {candidates.map((p) => (
          <button key={p.id} type="button" className="danger wide" onClick={() => press(p)}>
            ✋ {hotseat ? `${p.name}: No Way!` : noWays > 0 ? "No Way back!" : "No Way!"}
          </button>
        ))}
      </div>
    </Modal>
  );
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const possessive = (s: string) => (s === "you" ? "your" : `${s}’s`);
