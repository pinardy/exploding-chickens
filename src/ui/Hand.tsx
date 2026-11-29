import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { CARD_INFO, type Card, type CardKind, type PlayError, type PlayKind } from "../game";
import { CardView } from "./CardView";

const DEAL_STAGGER_MS = 60;
/** How long cards take to slide over when one joins or leaves the hand. */
const GLIDE_MS = 220;
/** When the hand is too wide, cards overlap, but always leave at least this much of each one showing. */
const MIN_VISIBLE_PX = 40;

// Same order as the card list, so matching cards sit next to each other.
const KIND_ORDER = Object.keys(CARD_INFO) as CardKind[];
const byKind = (a: Card, b: Card) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.id - b.id;

interface Props {
  hand: Card[];
  selected: number[];
  /** What the selection would do, an error explaining why it can't, or null when nothing is selected. */
  playable: PlayKind | PlayError | null;
  canDraw: boolean;
  /** Draws need confirming and the first tap has happened. */
  drawArmed: boolean;
  /** It's your move: the hand glows. */
  active: boolean;
  /** Cards the tutorial is pointing at. */
  point?: CardKind[];
  onToggle: (cardId: number) => void;
  onQuickPlay: (cardId: number) => void;
  onHold: (card: Card) => void;
  onPlay: () => void;
  onDraw: () => void;
}

/**
 * Overlap the cards just enough that the whole hand fits the screen, like a
 * hand held in a fan. Past MIN_VISIBLE_PX of overlap the row scrolls instead.
 */
function useFan(count: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [overlap, setOverlap] = useState(0);
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    const fit = () => {
      const card = row.querySelector<HTMLElement>(".card");
      if (!card || count < 2) return setOverlap(0);
      const cs = getComputedStyle(row);
      const room = row.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const gap = parseFloat(cs.columnGap) || 0;
      const w = card.offsetWidth;
      const spill = count * w + (count - 1) * gap - room;
      if (spill <= 0) return setOverlap(0);
      setOverlap(Math.min(spill / (count - 1), w + gap - MIN_VISIBLE_PX));
    };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    ro?.observe(row);
    const first = row.querySelector(".card");
    if (first) ro?.observe(first); // card size setting
    return () => ro?.disconnect();
  }, [count]);
  return { ref, overlap };
}

const calm = () => document.documentElement.dataset.motion === "reduced" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * When a card joins or leaves, the others slide to their new places instead of jumping there.
 * After each render, any card that has moved is started from where it sat at the last paint
 * and eased home. It moves `translate`, which adds to the card's own transform (the lift on
 * select, the deal-in), so neither gets in the other's way.
 */
function useGlide(row: RefObject<HTMLDivElement>, ids: number[]) {
  /** Where each card sat, and how wide the row was, when the screen was last painted. */
  const painted = useRef({ left: new Map<number, number>(), width: 0 });
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const cards = el.querySelectorAll<HTMLElement>(".card");
    // offsetLeft is the laid-out position: scrolling the hand and running animations don't change it.
    const now = { left: new Map(ids.map((id, i) => [id, cards[i].offsetLeft])), width: el.clientWidth };
    const glides: Animation[] = [];
    // Not across a resize or rotation: there everything moves, and nothing is being followed.
    if (now.width === painted.current.width && !calm()) {
      ids.forEach((id, i) => {
        const dx = (painted.current.left.get(id) ?? now.left.get(id)!) - now.left.get(id)!;
        const glide = dx !== 0 && cards[i].animate?.([{ translate: `${dx}px 0` }, { translate: "0 0" }], { duration: GLIDE_MS, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" });
        if (glide) glides.push(glide);
      });
    }
    let shown = false;
    const frame = requestAnimationFrame(() => {
      shown = true;
      painted.current = now;
    });
    return () => {
      // Rendered again before this layout reached the screen (the fan re-fitting): it was only
      // a step on the way, so the next pass starts over from the painted positions.
      if (shown) return;
      cancelAnimationFrame(frame);
      glides.forEach((g) => g.cancel());
    };
  });
}

/** The viewer's cards and the Play / Draw buttons. Tap to select, hold to read, double-tap or swipe up to play. */
export function Hand({ hand, selected, playable, canDraw, drawArmed, active, point, onToggle, onQuickPlay, onHold, onPlay, onDraw }: Props) {
  const sorted = useMemo(() => hand.slice().sort(byKind), [hand]);
  const { ref, overlap } = useFan(sorted.length);
  useGlide(ref, sorted.map((c) => c.id));

  // Each card's entry delay, set once when it first shows up: cards that arrive together (the
  // opening hand, a scramble) are dealt one after another, and a card drawn later comes
  // straight in rather than waiting for its place in the row.
  const dealDelays = useRef(new Map<number, number>()).current;
  let arriving = 0;
  for (const c of sorted) if (!dealDelays.has(c.id)) dealDelays.set(c.id, arriving++ * DEAL_STAGGER_MS);

  const kind = typeof playable === "string" ? playable : null;
  const error = playable && typeof playable !== "string" ? playable.error : null;
  const first = hand.find((c) => c.id === selected[0]);
  const playLabel = kind === "pair" ? "Play pair" : kind === "triple" ? "Play three" : kind && first ? `Play ${CARD_INFO[first.kind].name}` : "Play";
  const info = first && CARD_INFO[first.kind];

  return (
    <div className={`handwrap ${active ? "active" : ""}`}>
      {first && info && (
        <button type="button" className={`selinfo ${error ? "err" : ""}`} onClick={() => onHold(first)} aria-label={`${info.name}: ${info.text} Tap for the full card.`}>
          <span className="text">
            {error ? (
              error
            ) : (
              <>
                <b>{kind === "pair" ? "Pair" : kind === "triple" ? "Three of a kind" : info.name}:</b>{" "}
                {kind === "pair" ? "steal a random card from someone." : kind === "triple" ? "name a card and take it from someone, if they have one." : info.text}
              </>
            )}
          </span>
          <span className="more" aria-hidden="true">
            ⓘ
          </span>
        </button>
      )}
      <div ref={ref} className={`hand ${overlap > 0 ? "fanned" : ""}`} style={{ "--overlap": `${overlap}px` } as CSSProperties}>
        {sorted.length === 0 && <div className="hint empty">No cards in hand.</div>}
        {sorted.map((c) => (
          <CardView
            key={c.id}
            card={c}
            selected={selected.includes(c.id)}
            nudge={point?.includes(c.kind)}
            dealDelay={dealDelays.get(c.id)}
            onClick={() => onToggle(c.id)}
            onHold={() => onHold(c)}
            onSwipeUp={() => onQuickPlay(c.id)}
          />
        ))}
      </div>
      <div className="actions">
        <button type="button" disabled={!kind} onClick={onPlay}>
          {playLabel}
        </button>
        <button type="button" className={`secondary ${drawArmed ? "armed" : ""}`} disabled={!canDraw} onClick={onDraw}>
          {drawArmed ? "Tap again to draw" : "Draw"}
        </button>
      </div>
    </div>
  );
}
