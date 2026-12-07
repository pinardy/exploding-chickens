import { Fragment, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { CARD_INFO, type Card, type CardKind, type PlayError, type PlayKind } from "../game";
import { CardView } from "./CardView";

const DEAL_STAGGER_MS = 60;
/** How long cards take to slide over when one joins or leaves the hand. */
const GLIDE_MS = 220;
/** When the hand is too wide, cards overlap, but always leave at least this much of each one showing (a fingertip's worth). */
const MIN_VISIBLE_PX = 44;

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
  /** A tip or the tutorial needs the space above the hand: keep to one row. */
  oneRow?: boolean;
  onToggle: (cardId: number) => void;
  onQuickPlay: (cardId: number) => void;
  onHold: (card: Card) => void;
  onPlay: () => void;
  onDraw: () => void;
}

/**
 * Phones tall enough to give the hand a second row: in portrait the space between the table and
 * the hand goes to the log, which can spare a row of cards.
 */
const TWO_ROWS = "(max-width: 699px) and (min-height: 720px) and (orientation: portrait)";

/**
 * Lay the hand out so it fits the screen. If it fits in one row, it gets one. On a tall phone a
 * hand that would have to overlap gets two rows instead, so every card shows in full (or nearly).
 * Otherwise cards overlap like a hand held in a fan, and past MIN_VISIBLE_PX of overlap the row
 * scrolls.
 */
function useFan(count: number, maxRows: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState({ overlap: 0, rows: 1 });
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    const tall = typeof window.matchMedia === "function" ? window.matchMedia(TWO_ROWS) : null;
    const set = (overlap: number, rows: number) => setLayout((l) => (l.overlap === overlap && l.rows === rows ? l : { overlap, rows }));
    const fit = () => {
      const card = row.querySelector<HTMLElement>(".card");
      if (!card || count < 2) return set(0, 1);
      const cs = getComputedStyle(row);
      // A couple of pixels' slack: a row that fits only to the sub-pixel can round over and wrap.
      const room = row.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2;
      const gap = parseFloat(cs.columnGap) || 0;
      const w = card.offsetWidth;
      const most = w + gap - MIN_VISIBLE_PX;
      /** Overlap needed for `n` cards in one row (0 when they fit side by side). */
      const overlapFor = (n: number) => Math.max(0, (n * w + (n - 1) * gap - room) / Math.max(1, n - 1));
      const one = overlapFor(count);
      if (one === 0) return set(0, 1);
      if (maxRows >= 2 && tall?.matches && count >= 4) {
        const two = overlapFor(Math.ceil(count / 2));
        if (two <= most) return set(two, 2);
      }
      set(Math.min(one, most), 1);
    };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    ro?.observe(row);
    const first = row.querySelector(".card");
    if (first) ro?.observe(first); // card size setting
    tall?.addEventListener?.("change", fit);
    return () => {
      ro?.disconnect();
      tall?.removeEventListener?.("change", fit);
    };
  }, [count, maxRows]);
  return { ref, ...layout };
}

/**
 * In a hand that scrolls sideways, how many cards are out of sight on each side: the row's
 * edges fade and say so, rather than cards silently running off the screen.
 */
function useOffscreen(row: RefObject<HTMLDivElement>, scrolls: boolean, deps: unknown[]) {
  const [hidden, setHidden] = useState({ left: 0, right: 0 });
  const measure = useCallback(() => {
    const el = row.current;
    if (!el || !scrolls || el.scrollWidth <= el.clientWidth + 1) return setHidden((h) => (h.left || h.right ? { left: 0, right: 0 } : h));
    const cards = [...el.querySelectorAll<HTMLElement>(".card")];
    const from = el.scrollLeft + 12;
    const to = el.scrollLeft + el.clientWidth - 12;
    let left = 0;
    let right = 0;
    cards.forEach((c, i) => {
      // The part of the card you can see: up to where the next one starts covering it.
      const start = c.offsetLeft;
      const end = i < cards.length - 1 ? Math.min(c.offsetLeft + c.offsetWidth, cards[i + 1].offsetLeft) : c.offsetLeft + c.offsetWidth;
      if (end <= from) left++;
      else if (start >= to) right++;
    });
    setHidden((h) => (h.left === left && h.right === right ? h : { left, right }));
  }, [row, scrolls]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-measure when the hand's layout changes
  useLayoutEffect(measure, [measure, ...deps]);
  return { hidden, measure };
}

const calm = () => document.documentElement.dataset.motion === "reduced" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * When a card joins or leaves, the others slide to their new places instead of jumping there
 * (across to the other row, too, when the hand has two). After each render, any card that has
 * moved is started from where it sat at the last paint and eased home. It moves `translate`,
 * which adds to the card's own transform (the lift on select, the deal-in), so neither gets in
 * the other's way.
 */
function useGlide(row: RefObject<HTMLDivElement>, ids: number[]) {
  /** Where each card sat, and how wide the row was, when the screen was last painted. */
  const painted = useRef({ at: new Map<number, [number, number]>(), width: 0 });
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const cards = el.querySelectorAll<HTMLElement>(".card");
    // offsetLeft/Top are the laid-out position: scrolling the hand and running animations don't change them.
    const now = { at: new Map(ids.map((id, i): [number, [number, number]] => [id, [cards[i].offsetLeft, cards[i].offsetTop]])), width: el.clientWidth };
    const glides: Animation[] = [];
    // Not across a resize or rotation: there everything moves, and nothing is being followed.
    if (now.width === painted.current.width && !calm()) {
      ids.forEach((id, i) => {
        const [x, y] = now.at.get(id)!;
        const [x0, y0] = painted.current.at.get(id) ?? [x, y];
        const moved = x0 !== x || y0 !== y;
        const glide = moved && cards[i].animate?.([{ translate: `${x0 - x}px ${y0 - y}px` }, { translate: "0 0" }], { duration: GLIDE_MS, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" });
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
export function Hand({ hand, selected, playable, canDraw, drawArmed, active, point, oneRow, onToggle, onQuickPlay, onHold, onPlay, onDraw }: Props) {
  const sorted = useMemo(() => hand.slice().sort(byKind), [hand]);
  const { ref, overlap, rows } = useFan(sorted.length, oneRow ? 1 : 2);
  useGlide(ref, sorted.map((c) => c.id));
  const { hidden, measure } = useOffscreen(ref, rows === 1, [sorted.length, overlap, rows]);
  /** With two rows, the first card of the second row. */
  const breakAt = rows === 2 ? Math.ceil(sorted.length / 2) : -1;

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
      <div className={["hand-frame", hidden.left > 0 && "more-left", hidden.right > 0 && "more-right"].filter(Boolean).join(" ")}>
        <div
          ref={ref}
          className={["hand", overlap > 0 && "fanned", rows === 2 && "two-rows"].filter(Boolean).join(" ")}
          style={{ "--overlap": `${overlap}px` } as CSSProperties}
          onScroll={measure}
        >
          {sorted.length === 0 && <div className="hint empty">No cards in hand.</div>}
          {sorted.map((c, i) => (
            // Keyed by card, so a card that moves to the other row stays the same element (no re-deal).
            <Fragment key={c.id}>
              {i === breakAt && <span className="hand-break" aria-hidden="true" />}
              <CardView
                card={c}
                selected={selected.includes(c.id)}
                nudge={point?.includes(c.kind)}
                dealDelay={dealDelays.get(c.id)}
                onClick={() => onToggle(c.id)}
                onHold={() => onHold(c)}
                onSwipeUp={() => onQuickPlay(c.id)}
              />
            </Fragment>
          ))}
        </div>
        {hidden.left > 0 && (
          <span className="hand-more left" aria-hidden="true">
            ‹ {hidden.left}
          </span>
        )}
        {hidden.right > 0 && (
          <span className="hand-more right" aria-hidden="true">
            {hidden.right} ›
          </span>
        )}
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
