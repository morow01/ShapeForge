import type { PrimitiveKind } from "../document/types";

export type FaceModifierKind = "push" | "wall" | "resize" | "offset" | "fillet" | "chamfer";

/** ShapeForge face modifiers: different silhouettes, one restrained line style. */
export function FaceModifierIcon({ kind, className = "tool-icon modifier-icon" }: {
  kind: FaceModifierKind;
  className?: string;
}) {
  const accent = { className: "modifier-accent", fill: "none", strokeWidth: 1.35, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const ghostCorner = <path d="M5.5 19V5h13.5" fill="none" stroke="currentColor" strokeWidth={1.15} strokeDasharray="1.6 1.8" opacity={.4} />;
  let drawing;
  if (kind === "push") drawing = <>
    {/* Face the operation acts on, kept pale so the arrow reads clearly on top of it. */}
    <path d="M4 9 12 5 20 9 12 13Z" fill="currentColor" fillOpacity=".08" stroke="currentColor" strokeWidth={1.3} strokeOpacity={.55} />
    {/* White knockout behind the arrow so it never blends into the face outline it crosses. */}
    <path d="M9 5.2 12 2 15 5.2M12 2V17M9 13.8 12 17 15 13.8" fill="none" stroke="#fff" strokeWidth={4.2} strokeLinecap="round" strokeLinejoin="round" />
    <path {...accent} d="M9 5.2 12 2 15 5.2M12 2V17M9 13.8 12 17 15 13.8" strokeWidth={2.1} />
  </>;
  else if (kind === "wall") drawing = <>
    {/* Outer wall + inner cavity reads as "hollow" without a caption. */}
    <rect x={5} y={5} width={14} height={14} rx={2} fill="none" stroke="currentColor" strokeWidth={1.3} />
    <rect {...accent} x={9} y={9} width={6} height={6} rx={1} strokeDasharray="1.6 1.8" />
    <path {...accent} d="M6.6 6.6 8.6 8.6M17.4 6.6 15.4 8.6M6.6 17.4 8.6 15.4M17.4 17.4 15.4 15.4" />
  </>;
  else if (kind === "resize") drawing = <>
    {/* Corner drag-handles instead of ambiguous inward arrows. */}
    <rect x={6} y={7} width={12} height={10} rx={1.5} fill="none" stroke="currentColor" strokeWidth={1.3} />
    <path {...accent} d="M3 21 8 16M3 21v-4M3 21h4" />
    <path {...accent} d="M21 3 16 8M21 3h-4M21 3v4" />
  </>;
  else if (kind === "offset") drawing = <>
    {/* The actual stepped result: shrinking tiers stacked upward, not a face-plus-arrow
        that read as a duplicate of Push/Pull. */}
    <rect x={4} y={15} width={16} height={6} rx={1} fill="none" stroke="currentColor" strokeWidth={1.3} />
    <rect x={7} y={9} width={10} height={6} rx={1} fill="none" stroke="currentColor" strokeWidth={1.3} />
    <rect {...accent} x={9.5} y={4} width={5} height={5} rx={1} />
  </>;
  else if (kind === "fillet") drawing = <>
    {/* The icon *is* a filleted corner, sharing its anchor points with Chamfer below
        so the two read as one pair. */}
    {ghostCorner}
    <path {...accent} d="M5.5 19V14A9 9 0 0 1 14.5 5H19" strokeWidth={2.4} />
  </>;
  else drawing = <>
    {ghostCorner}
    <path {...accent} d="M5.5 19V14L14.5 5H19" strokeWidth={2.4} />
  </>;
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {drawing}
    </svg>
  );
}

/** Select tool: a cursor-arrow silhouette with a marquee-corner accent. */
export function SelectIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M6 3.4 6 18.6 9.7 15.3 12.4 20.4 15 19.1 12.3 14 17.8 13.8Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path className="icon-accent" d="M15 4.5h4.5V9" fill="none" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="2.4 2.4" />
    </svg>
  );
}

/** Edge finishing tool: one edge drawn bold on a faint box, its own height
 *  exactly matching the box's front edge, with a pick handle at its middle. */
export function EdgeToolIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {/* Same proportioned cube used by Transparency / View Modes, so every
          side reads as equal instead of a squat tray. */}
      <path
        d="M12 3 20 7.5V16.5L12 21 4 16.5V7.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.15"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity=".32"
      />
      <path
        d="M12 12 4 7.5M12 12l8-4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.15"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity=".32"
      />
      <path className="icon-accent" d="M12 12v9" fill="none" strokeWidth="2.4" strokeLinecap="round" />
      <circle className="icon-accent-fill" cx="12" cy="16.5" r="1.4" />
    </svg>
  );
}

/** Add text tool: a filled serif "T" glyph — reads as an actual letterform
 *  (crossbar + flared foot) rather than a plus-sign-like block. */
export function TextToolIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 4H20V7H13.5V17H16V20H8V17H10.5V7H4Z" fill="currentColor" />
    </svg>
  );
}

/** Sketch tool: the pen nib, the same one as the sketch editor's Pen tool. */
export function SketchToolIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3l6 9-3 8H9l-3-8z" />
        <path d="M12 3v7" />
        <path d="M9 20h6" />
      </g>
      <circle cx="12" cy="11.5" r="1.4" fill="currentColor" />
    </svg>
  );
}

/** Move tool: the standard 4-way cross. */
export function MoveToolIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3v18M3 12h18" />
        <path d="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" />
      </g>
    </svg>
  );
}

/** Mirror tool: opposing shapes around a center plane. */
export function MirrorToolIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3v18" strokeDasharray="2 2" />
        <path d="M9 6 4 12l5 6M15 6l5 6-5 6" />
      </g>
    </svg>
  );
}

/** Rotate tool: a pivot arc ending in a small chevron arrowhead, with a
 *  pivot-point dot at the object's centre. */
export function RotateToolIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {/* Exact circle (center 12,12 r=7) so the chevron below lands precisely
          tangent to the arc's end, instead of floating near it. */}
      <path d="M18.06 8.5A7 7 0 1 1 12 5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M9.4 3.3 12 5 9.4 6.7" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <circle className="icon-accent-fill" cx="12" cy="12" r="1.3" />
    </svg>
  );
}

/** Drop-direction arrow: shaft + chevron on the four axes, shaft + corner
 *  bracket on the two diagonals — the same construction as Move's arms and
 *  Resize's corner handles, applied to a single direction. Replaces the
 *  plain ← → ↙ ↗ ↓ ↑ glyphs in the drop-direction menu. */
export function DirectionArrowIcon({
  direction,
  className = "tool-icon",
}: {
  direction: "left" | "right" | "up" | "down" | "front" | "back";
  className?: string;
}) {
  const d =
    direction === "left" ? "M19 12H10M10 8.5 6 12 10 15.5"
    : direction === "right" ? "M5 12h9M14 8.5 18 12 14 15.5"
    : direction === "up" ? "M12 19V10M8.5 10 12 6 15.5 10"
    : direction === "down" ? "M12 5V14M8.5 14 12 18 15.5 14"
    : direction === "front" ? "M19 5 12 12M19 5h-5M19 5v5"
    : "M5 19 12 12M5 19h5M5 19v-5";
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Align tool: two objects meeting a shared dashed guide line — replaces the
 *  old vertical-dots glyph, which read as unrelated to alignment. */
export function AlignToolIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path className="icon-accent" d="M12 3v18" fill="none" strokeWidth="1.6" strokeDasharray="2 2" />
      <rect x="5" y="6" width="7" height="4" rx="1" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="9" y="15" width="10" height="4" rx="1" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

/** Node Align tool: two feature points/nodes connecting with a dashed guide line. */
export function AlignNodeIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="3.5" y="4" width="7" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" opacity="0.65" />
      <rect x="13.5" y="14" width="7" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" opacity="0.65" />
      <path className="icon-accent" d="M10.5 7L13.5 17" fill="none" strokeWidth="1.5" strokeDasharray="2 2" />
      <circle className="icon-accent-fill" cx="10.5" cy="7" r="2.2" stroke="none" />
      <circle className="icon-accent-fill" cx="13.5" cy="17" r="2.2" stroke="none" />
    </svg>
  );
}

export function SettingsIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M9.7 2.8h4.6l.55 2.35c.55.22 1.06.52 1.53.88l2.3-.72 2.3 3.98-1.77 1.63c.04.36.06.72.06 1.08s-.02.72-.06 1.08l1.77 1.63-2.3 3.98-2.3-.72c-.47.36-.98.66-1.53.88l-.55 2.35H9.7l-.55-2.35a7.6 7.6 0 0 1-1.53-.88l-2.3.72-2.3-3.98 1.77-1.63A9.4 9.4 0 0 1 4.73 12c0-.36.02-.72.06-1.08L3.02 9.29l2.3-3.98 2.3.72c.47-.36.98-.66 1.53-.88L9.7 2.8Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="1.55" />
    </svg>
  );
}

/**
 * A wireframe cube you can see through: the three dashed lines are the far
 * edges, all running from the back-bottom corner, which in this projection
 * lands dead centre. Shared by the tool rail and the colour popover so the
 * two ways of toggling transparency read as the same thing.
 */
export function TransparencyIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 3 20 7.5V16.5L12 21 4 16.5V7.5Z" fill="currentColor" opacity=".14" />
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 3 20 7.5V16.5L12 21 4 16.5V7.5Z" />
        <path d="M12 12 4 7.5M12 12l8-4.5M12 12v9" />
        <path d="M12 12V3M12 12l-8 4.5M12 12l8 4.5" opacity=".55" strokeDasharray="2 2" />
      </g>
    </svg>
  );
}

export function SolidCubeIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 3 20 7.5V16.5L12 21 4 16.5V7.5Z" fill="currentColor" opacity=".35" />
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 3 20 7.5V16.5L12 21 4 16.5V7.5Z" />
        <path d="M12 12 4 7.5M12 12l8-4.5M12 12v9" />
      </g>
    </svg>
  );
}

/**
 * A wireframe icon that reflects the active wireframe mode:
 * - "outlined": cube outline, no fill, hidden back edges shown faint grey
 * - "edges": clean cube outline, no fill, no hidden edges at all
 * - "mesh": cube outline with a facet line across each face
 * - "xray": ghosted cube with dashed hidden edges in the teal accent
 * - "transparent": ghosted cube with dashed hidden edges, subtler still
 * - "off" (Solid): plain filled cube, identical to SolidCubeIcon — this is
 *   ShapeForge's default view
 */
export function WireframeIcon({
  mode = "off",
  className = "tool-icon",
}: {
  mode?: "off" | "outlined" | "edges" | "mesh" | "xray" | "transparent" | boolean;
  className?: string;
}) {
  if (mode === "outlined") {
    // Same "see through to the hidden edges" idea as X-Ray, but dialed down
    // to plain light grey instead of the teal accent — was previously
    // identical to Clean Edges, with no hidden-line indication at all.
    return (
      <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3 20 7.5V16.5L12 21 4 16.5V7.5Z" />
          <path d="M12 12 4 7.5M12 12l8-4.5M12 12v9" />
        </g>
        <path d="M12 12V3M12 12l-8 4.5M12 12l8 4.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="2 2" opacity=".35" />
      </svg>
    );
  }
  if (mode === "transparent") {
    return (
      <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M12 3 20 7.5V16.5L12 21 4 16.5V7.5Z" fill="currentColor" opacity=".18" />
        <g
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3 20 7.5V16.5L12 21 4 16.5V7.5Z" />
          <path d="M12 12 4 7.5M12 12l8-4.5M12 12v9" />
        </g>
        <path className="icon-accent" d="M12 12V3M12 12l-8 4.5M12 12l8 4.5" fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="2 2" opacity=".7" />
      </svg>
    );
  }
  if (mode === "edges") {
    return (
      <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <g
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3 20 7.5V16.5L12 21 4 16.5V7.5Z" />
          <path d="M12 12 4 7.5M12 12l8-4.5M12 12v9" />
        </g>
      </svg>
    );
  }
  if (mode === "mesh") {
    // Had no case of its own before — it was silently falling through to
    // the default branch, so it rendered identically to "Solid" and the
    // two became impossible to tell apart in the flyout. A facet line
    // across each face reads as "full triangulated mesh".
    return (
      <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3 20 7.5V16.5L12 21 4 16.5V7.5Z" />
          <path d="M12 12 4 7.5M12 12l8-4.5M12 12v9" />
        </g>
        <path className="icon-accent" d="M4 7.5H20M4 7.5 12 21M20 7.5 12 21" fill="none" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (mode === "xray") {
    return (
      <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <g
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3 20 7.5V16.5L12 21 4 16.5V7.5Z" />
          <path d="M12 12 4 7.5M12 12l8-4.5M12 12v9" />
        </g>
        <path className="icon-accent" d="M12 12V3M12 12l-8 4.5M12 12l8 4.5" fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="2 2" opacity=".85" />
      </svg>
    );
  }
  // Default (solid-shaded) state. Two redesigns of this icon (a split
  // cube, then a split swatch) both ended up looking unrelated to the
  // "Solid" entry in this same flyout, which has always used a plain
  // filled cube (SolidCubeIcon) — so the closed button showed one icon
  // and picking it from the menu showed a completely different one.
  // Reusing that exact icon here keeps the two in sync.
  return <SolidCubeIcon className={className} />;
}

/**
 * Drop: a body falling onto the surface that stops it. The bar underneath is
 * what makes it read as "lands on something" rather than a plain download or
 * move-down arrow.
 */
export type DropDirection = "left" | "right" | "up" | "down" | "front" | "back";

/** How far to turn the downward drop glyph (degrees, clockwise on screen) so
 *  it points the same way as that direction's arrow in the flyout — front and
 *  back are the flyout's diagonals. */
const DROP_ICON_TURN: Record<DropDirection, number> = {
  down: 0,
  left: 90,
  up: 180,
  right: -90,
  front: -135,
  back: 45,
};

export function DropIcon({
  className = "tool-icon",
  direction = "down",
}: {
  className?: string;
  direction?: DropDirection;
}) {
  const turn = DROP_ICON_TURN[direction];
  // A diagonal turn swings the glyph's corners past the 24px box, so it is
  // drawn a little smaller rather than clipped.
  const fit = turn % 90 === 0 ? "" : " translate(12 12) scale(0.8) translate(-12 -12)";
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g transform={`rotate(${turn} 12 12)${fit}`}>
        {/* fill-opacity (not opacity) so the box keeps a crisp, fully-visible outline
            instead of fading the stroke along with the fill. */}
        <rect x="8" y="3" width="8" height="6" rx="1.2" fill="currentColor" fillOpacity=".22" stroke="currentColor" strokeWidth="1.3" />
        {/* Trailing dashes = "just fell from here", not ambiguous side marks. */}
        <path d="M10 .6v1.7M14 .6v1.7" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity=".32" />
        <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 10.5v5" />
          <path d="M8.8 13 12 16.2 15.2 13" />
        </g>
        <path className="icon-accent" d="M4.5 19.5h15" fill="none" strokeWidth="1.8" strokeLinecap="round" />
      </g>
    </svg>
  );
}

/** Illustrator-style flyout indicator: a small folded-corner triangle.
 *  Deliberately a separate, tiny element (not part of DropIcon's own
 *  viewBox) — the icon's viewBox only fills the button's inner 21px glyph
 *  area, so anything drawn inside it is stuck well short of the button's
 *  actual corner no matter where in that viewBox it sits. This renders on
 *  its own, positioned by the caller against the real button edge. */
export function CornerFlyoutMark({ className = "corner-flyout-mark" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 10 10" aria-hidden="true" focusable="false">
      <path d="M10 10 10 2.5 2.5 10Z" fill="currentColor" />
    </svg>
  );
}

/**
 * Snap to Grid toggle icon: a 3x3 grid with an active snap target center point.
 */
export function GridSnapIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 8.5h16M4 15.5h16M8.5 4v16M15.5 4v16" opacity=".55" />
        <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" strokeWidth="1.6" />
      </g>
      <circle className="icon-accent-fill" cx="12" cy="12" r="2.2" fill="currentColor" />
    </svg>
  );
}

/**
 * Hide all lines toggle icon: an isometric cube with a diagonal slash or edge lines.
 */
export function HideLinesIcon({ className = "tool-icon", hidden = false }: { className?: string; hidden?: boolean }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 3.5 19.5 7.8V16.2L12 20.5 4.5 16.2V7.8Z"
        fill="currentColor"
        fillOpacity={hidden ? "0.08" : "0.18"}
      />
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={hidden ? "0.35" : "1"}
      >
        <path d="M12 3.5 19.5 7.8V16.2L12 20.5 4.5 16.2V7.8Z" />
        <path d="M12 12 4.5 7.8M12 12l7.5-4.2M12 12v8.5" />
      </g>
      {hidden && (
        <path
          d="M4 4l16 16"
          fill="none"
          stroke="#ef4444"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

/**
 * Shape Builder: two overlapping outlines with only their shared region
 * filled — the regions, and the fact that you pick between them, is the whole
 * idea, so the icon shows an arrangement rather than a finished solid.
 */
export function ShapeBuilderIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {/* The lens where the two circles meet, drawn as the intersection of
          their paths via even-odd on a single filled shape. */}
      <path
        className="icon-accent-fill"
        d="M12 6.1a6.3 6.3 0 0 1 0 11.8 6.3 6.3 0 0 1 0-11.8Z"
        opacity=".5"
      />
      <g fill="none" stroke="currentColor" strokeWidth="1.7">
        <circle cx="9.2" cy="12" r="6.3" />
        <circle cx="14.8" cy="12" r="6.3" />
      </g>
    </svg>
  );
}

/**
 * Smart Guides / Snapping Magnet Icon:
 * Classic U-magnet with distinct banded magnetic pole caps.
 */
export function MagnetIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {/* Shaded pole tips at bottom */}
      <path
        d="M4.5 15h4.2v4.5H4.5ZM15.3 15h4.2v4.5h-4.2Z"
        fill="currentColor"
        opacity=".2"
      />
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {/* Magnet U-body */}
        <path d="M4.5 19.5V12a7.5 7.5 0 0 1 15 0v7.5h-4.2V12a3.3 3.3 0 0 0-6.6 0v7.5H4.5Z" />
        {/* North/South pole separation bands */}
        <path d="M4.5 15h4.2M15.3 15h4.2" />
      </g>
    </svg>
  );
}

/**
 * Zoom to fit / focus selected object: 4 corner brackets around a solid cube.
 */
export function ZoomToFitIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 8V5a1 1 0 0 1 1-1h3" />
        <path d="M16 4h3a1 1 0 0 1 1 1v3" />
        <path d="M20 16v3a1 1 0 0 1-1 1h-3" />
        <path d="M8 20H5a1 1 0 0 1-1-1v-3" />
      </g>
      <rect className="icon-accent-fill" x="8.5" y="8.5" width="7" height="7" rx="1.5" opacity=".6" />
    </svg>
  );
}

/** Open eye — shown on a visible object's row; click to hide it. */
export function EyeIcon({ className = "tool-icon", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
        <circle cx="12" cy="12" r="2.6" />
      </g>
    </svg>
  );
}

/** Padlock (closed) — a locked object in the Objects panel. */
export function LockIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
        <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
      </g>
    </svg>
  );
}

/** Padlock (open) — an unlocked object in the Objects panel. */
export function UnlockIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
        <path d="M8 10.5V8a4 4 0 0 1 7.6-1.7" />
      </g>
    </svg>
  );
}

/** Home / Reset view icon */
export function HomeIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M3.5 10.5 12 3.5l8.5 7M6 9.5V20a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9.5 21v-6a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Outline Pencil / Edit icon */
export function PencilIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
        <path d="m14.5 5.5 3 3" />
      </g>
    </svg>
  );
}

/** Slashed eye — shown on a hidden object's row; click to show it again. */
export function EyeOffIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2.5 12S6 5.5 12 5.5c1.83 0 3.4.51 4.71 1.24M21.5 12S18 18.5 12 18.5c-1.83 0-3.4-.51-4.71-1.24" />
        <path d="M9.6 10.1a2.6 2.6 0 0 0 3.6 3.6" />
        <path d="M4 4l16 16" />
      </g>
    </svg>
  );
}

/** Projects / Dashboard folder icon */
export function ProjectsIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M2.5 6.5A1.5 1.5 0 0 1 4 5h4.5c.45 0 .88.2 1.18.52l1.3 1.48c.3.32.73.5 1.18.5H20a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 20 19.5H4A1.5 1.5 0 0 1 2.5 18V6.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** New Design / Plus file icon */
export function NewDesignIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14.5 3H5.5A1.5 1.5 0 0 0 4 4.5v15A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5V8.5L14.5 3Z" />
        <path d="M14.5 3v5.5H20" />
        <path d="M12 11.5v6M9 14.5h6" strokeWidth="2" />
      </g>
    </svg>
  );
}

/** TinkerCAD-style Undo curved counter-clockwise arrow */
export function UndoIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M7.5 6.5 3 11l4.5 4.5" />
        <path d="M3 11h11a6 6 0 0 1 6 6v1.5" />
      </g>
    </svg>
  );
}

/** TinkerCAD-style Redo curved clockwise arrow */
export function RedoIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M16.5 6.5l4.5 4.5-4.5 4.5" />
        <path d="M21 11H10a6 6 0 0 0-6 6v1.5" />
      </g>
    </svg>
  );
}

/** Assembly / Group icon: bounding frame enclosing multiple parts */
/** The History panel's toggle: a step list beside a clock hand. */
export function HistoryIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.5 9.5A8.5 8.5 0 1 1 4 15" />
        <path d="M3 5v5h5" />
        <path d="M12 8v4.5l3 2" />
      </g>
    </svg>
  );
}

export function GroupIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="2" width="20" height="20" rx="3" strokeDasharray="3 2" opacity=".6" />
        <rect x="5" y="8" width="7" height="7" rx="1" fill="currentColor" opacity=".18" />
        <circle cx="15.5" cy="14.5" r="3.5" fill="currentColor" opacity=".18" />
        <rect x="5" y="8" width="7" height="7" rx="1" />
        <circle cx="15.5" cy="14.5" r="3.5" />
      </g>
    </svg>
  );
}

/** Combine / Solid Fusion icon: fused overlapping square and circle */
export function CombineIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3.5" y="8.5" width="10.5" height="10.5" rx="1.5" fill="currentColor" opacity=".18" />
        <circle cx="16" cy="8" r="5.5" fill="currentColor" opacity=".18" />
        <path d="M3.5 12v6a1.5 1.5 0 0 0 1.5 1.5h8a1.5 1.5 0 0 0 1.5-1.5v-6" />
        <path d="M11 6.8a5.5 5.5 0 1 1 8.2 6.8" />
        <path d="M3.5 12V10a1.5 1.5 0 0 1 1.5-1.5H11" />
      </g>
    </svg>
  );
}

/** Ungroup / Separate icon: separated square and circle */
export function UngroupIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="10.5" width="9" height="9" rx="1.5" />
        <circle cx="17" cy="7" r="5" />
        <path d="M11.5 7l-2.5-2.5M13.5 13.5l2.5 2.5" strokeDasharray="1.8 1.8" opacity=".8" strokeWidth="1.6" />
      </g>
    </svg>
  );
}

/** Objects panel / hierarchy list icon */
export function ObjectsIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3.5" width="18" height="17" rx="2" />
        <path d="M8.5 3.5v17" />
        <path d="M12 8h6M12 12h6M12 16h4" />
      </g>
    </svg>
  );
}

/** 3D Perspective view cube icon with converging lines (pure outline) */
export function PerspectiveIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {/* Top face spreading out wide with perspective */}
        <path d="M12 2.5 L21.5 3.8 L12 6.5 L2.5 3.8 Z" />
        {/* Center vertical edge */}
        <path d="M12 6.5 V21.5" />
        {/* Left face & tapering outer left edge */}
        <path d="M2.5 3.8 L5.5 15 L12 21.5" />
        {/* Right face & tapering outer right edge */}
        <path d="M21.5 3.8 L18.5 15 L12 21.5" />
      </g>
    </svg>
  );
}

/** Orthographic / Isometric view cube icon with parallel lines (pure outline) */
export function OrthographicIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {/* Top diamond with parallel edges */}
        <path d="M12 2.5 L20.5 7 L12 11.5 L3.5 7 Z" />
        {/* Center vertical edge */}
        <path d="M12 11.5 V21.5" />
        {/* Left vertical edge and bottom seam */}
        <path d="M3.5 7 V17 L12 21.5" />
        {/* Right vertical edge and bottom seam */}
        <path d="M20.5 7 V17 L12 21.5" />
      </g>
    </svg>
  );
}

/** Save project file icon */
export function SaveFileIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 3.5a1.5 1.5 0 0 1 1.5-1.5h11.5l3.5 3.5v14a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 19.5V3.5Z" />
        <path d="M7.5 2v5a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V2" />
        <rect x="7" y="12.5" width="10" height="7" rx="1" />
      </g>
    </svg>
  );
}

/** TinkerCAD-style Export icon (tray with upward arrow) */
export function ExportIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.5 14v4.5A1.5 1.5 0 0 0 5 20h14a1.5 1.5 0 0 0 1.5-1.5V14" />
        <path d="M12 3v12" />
        <path d="m7 7.5 5-5 5 5" />
      </g>
    </svg>
  );
}

/** Import: the mirror of ExportIcon — arrow into the tray instead of out of it. */
export function ImportIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.5 14v4.5A1.5 1.5 0 0 0 5 20h14a1.5 1.5 0 0 0 1.5-1.5V14" />
        <path d="M12 3v12" />
        <path d="m7 9.5 5 5 5-5" />
      </g>
    </svg>
  );
}

/** Small down chevron: a menu-trigger's own "this opens a dropdown" cue. */
export function ChevronDownIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 8l8 8 8-8" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Show Selected Collisions: two touching shapes with their shared contact
 *  seam highlighted — the touching-areas idea the toggle actually controls. */
export function CollisionHighlightIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="7" width="9" height="10" rx="2" />
        <rect x="12" y="7" width="9" height="10" rx="2" />
      </g>
      <path d="M12 8v8" stroke="#00a7a5" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

/**
 * 3D Isometric Vector Icons for Shape Library Primitives
 */
export function PrimitiveShapeIcon({
  kind,
  className = "shape-icon-svg",
}: {
  kind: PrimitiveKind;
  className?: string;
}) {
  switch (kind) {
    case "sketch":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* An extruded Bézier outline: curved top face over its wall */}
          <path d="M5 20 C5 26 27 26 27 20 V24 C27 30 5 30 5 24 Z" fill="#2087b2" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M5 20 C5 12 12 5 18 8 C24 11 27 14 27 20 C27 26 5 26 5 20 Z" fill="#78d5f8" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M12 9 L22 6" stroke="#1d7a9f" strokeWidth="1" />
          <rect x="16.5" y="6.5" width="3" height="3" fill="#fff" stroke="#1d7a9f" strokeWidth="1" />
        </svg>
      );
    case "box":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Top Face */}
          <path d="M16 4 L27 10 L16 16 L5 10 Z" fill="#78d5f8" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          {/* Left Face */}
          <path d="M5 10 L16 16 V27 L5 21 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          {/* Right Face */}
          <path d="M27 10 L16 16 V27 L27 21 Z" fill="#2087b2" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
      );
    case "cylinder":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="cyl-body-grad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#4bb9e5" />
              <stop offset="50%" stopColor="#309cc8" />
              <stop offset="100%" stopColor="#1e7d9f" />
            </linearGradient>
          </defs>
          {/* Cylinder Body */}
          <path
            d="M6 9 V22 C6 25.5 10.5 27 16 27 C21.5 27 26 25.5 26 22 V9 Z"
            fill="url(#cyl-body-grad)"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Top Ellipse */}
          <ellipse cx="16" cy="9" rx="10" ry="4.5" fill="#78d5f8" stroke="#1d7a9f" strokeWidth="1.2" />
        </svg>
      );
    case "sphere":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          <defs>
            <radialGradient id="sphere-3d-grad" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#c5f0ff" />
              <stop offset="25%" stopColor="#67cdf4" />
              <stop offset="70%" stopColor="#2991bc" />
              <stop offset="100%" stopColor="#156485" />
            </radialGradient>
          </defs>
          <circle cx="16" cy="16" r="11.5" fill="url(#sphere-3d-grad)" stroke="#1d7a9f" strokeWidth="1.2" />
        </svg>
      );
    case "cone":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="cone-body-grad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#67cdf4" />
              <stop offset="45%" stopColor="#33a1ce" />
              <stop offset="100%" stopColor="#1b7294" />
            </linearGradient>
          </defs>
          {/* 3D Round Cone with Curved Elliptical Base */}
          <path
            d="M16 4.5 L5.5 23 C5.5 26.5 10.2 27.5 16 27.5 C21.8 27.5 26.5 26.5 26.5 23 L16 4.5 Z"
            fill="url(#cone-body-grad)"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Curved base contour line */}
          <path
            d="M5.5 23 C5.5 20.2 10.2 19 16 19 C21.8 19 26.5 20.2 26.5 23"
            fill="none"
            stroke="#1d7a9f"
            strokeWidth="1"
            strokeDasharray="2 2"
            opacity=".5"
          />
        </svg>
      );
    case "triangle":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* 3D Triangular Roof Prism */}
          {/* Right sloped roof face (top/side illuminated) */}
          <path
            d="M11 7 L23 5 L29 18 L17 25 Z"
            fill="#78d5f8"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Front triangular face */}
          <path
            d="M11 7 L4 21 L17 25 Z"
            fill="#38a7d5"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "torus":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          <defs>
            <radialGradient id="torus-grad" cx="42%" cy="32%" r="65%">
              <stop offset="0%" stopColor="#89dcfb" />
              <stop offset="50%" stopColor="#35a4d1" />
              <stop offset="100%" stopColor="#186989" />
            </radialGradient>
          </defs>
          {/* Outer Ring & Inner Hole using evenodd fill rule */}
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M16 6.5 C7.5 6.5 1.5 10.5 1.5 16 C1.5 21.5 7.5 25.5 16 25.5 C24.5 25.5 30.5 21.5 30.5 16 C30.5 10.5 24.5 6.5 16 6.5 Z M16 12.2 C12 12.2 9.5 13.8 9.5 16 C9.5 18.2 12 19.8 16 19.8 C20 19.8 22.5 18.2 22.5 16 C22.5 13.8 20 12.2 16 12.2 Z"
            fill="url(#torus-grad)"
            stroke="#1d7a9f"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          {/* Top illuminated rim highlight curve */}
          <path
            d="M5 15.2 C7 10.5 11 8.2 16 8.2 C21 8.2 25 10.5 27 15.2"
            fill="none"
            stroke="#d4f4ff"
            strokeWidth="1.2"
            strokeLinecap="round"
            opacity=".7"
          />
        </svg>
      );
    case "pyramid":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Right sloping facet (illuminated) */}
          <path
            d="M16 4 L28 20 L16 27 Z"
            fill="#78d5f8"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Left sloping facet */}
          <path
            d="M16 4 L4 20 L16 27 Z"
            fill="#38a7d5"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Center ridge seam */}
          <path
            d="M16 4 L16 27"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </svg>
      );
    case "wedge":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Left vertical side wall */}
          <path
            d="M5 8 L18 5 L18 24 L5 24 Z"
            fill="#38a7d5"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Top sloped ramp face (illuminated) */}
          <path
            d="M5 8 L18 5 L28 21 L15 24 Z"
            fill="#78d5f8"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Right sloped triangular side */}
          <path
            d="M18 5 L28 21 L18 24 Z"
            fill="#2087b2"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "polygonPrism":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Top hexagon face (illuminated) */}
          <path
            d="M16 4 L25 8 L25 14 L16 18 L7 14 L7 8 Z"
            fill="#78d5f8"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Left front side */}
          <path
            d="M7 14 L16 18 L16 27 L7 23 Z"
            fill="#38a7d5"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Right front side */}
          <path
            d="M16 18 L25 14 L25 23 L16 27 Z"
            fill="#2087b2"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "hemisphere":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          <defs>
            <radialGradient id="dome-grad" cx="40%" cy="32%" r="65%">
              <stop offset="0%" stopColor="#89dcfb" />
              <stop offset="55%" stopColor="#35a4d1" />
              <stop offset="100%" stopColor="#186989" />
            </radialGradient>
          </defs>
          {/* Dome curved body */}
          <path
            d="M4 22 C4 11 9.5 5 16 5 C22.5 5 28 11 28 22 C28 25.5 22.5 27.5 16 27.5 C9.5 27.5 4 25.5 4 22 Z"
            fill="url(#dome-grad)"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Base ellipse highlight seam */}
          <path
            d="M4 22 C4 25.5 9.5 27.5 16 27.5 C22.5 27.5 28 25.5 28 22"
            fill="none"
            stroke="#1d7a9f"
            strokeWidth="1.2"
          />
        </svg>
      );
    case "capsule":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="capsule-grad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#78d5f8" />
              <stop offset="50%" stopColor="#38a7d5" />
              <stop offset="100%" stopColor="#1d7a9f" />
            </linearGradient>
          </defs>
          {/* 3D Capsule Pill Body */}
          <rect
            x="10.5"
            y="4.5"
            width="11"
            height="23"
            rx="5.5"
            ry="5.5"
            fill="url(#capsule-grad)"
            stroke="#1d7a9f"
            strokeWidth="1.2"
          />
          {/* Subtle 3D highlight strip along left side */}
          <path
            d="M13 10 L13 22"
            stroke="#ffffff"
            strokeWidth="1"
            strokeLinecap="round"
            opacity=".55"
          />
        </svg>
      );
    case "tube":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="tube-outer-grad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#78d5f8" />
              <stop offset="50%" stopColor="#38a7d5" />
              <stop offset="100%" stopColor="#2087b2" />
            </linearGradient>
          </defs>
          {/* Outer Cylindrical Body */}
          <path
            d="M5 8 L5 24 C5 28 27 28 27 24 L27 8 Z"
            fill="url(#tube-outer-grad)"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Dark Inner Bore Depth */}
          <ellipse cx="16" cy="8" rx="6.5" ry="2.6" fill="#186989" stroke="#1d7a9f" strokeWidth="1.1" />
          {/* Top Flat Annular Rim Face */}
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M16 4 C22 4 27 5.8 27 8 C27 10.2 22 12 16 12 C10 12 5 10.2 5 8 C5 5.8 10 4 16 4 Z M16 5.4 C20.5 5.4 22.5 6.5 22.5 8 C22.5 9.5 20.5 10.6 16 10.6 C11.5 10.6 9.5 9.5 9.5 8 C9.5 6.5 11.5 5.4 16 5.4 Z"
            fill="#a6e6fc"
            stroke="#1d7a9f"
            strokeWidth="1.1"
          />
          {/* Bottom Rim Curve */}
          <path
            d="M5 24 C5 28 27 28 27 24"
            fill="none"
            stroke="#1d7a9f"
            strokeWidth="1.2"
          />
        </svg>
      );
    case "paraboloid":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          <defs>
            <radialGradient id="paraboloid-grad" cx="42%" cy="28%" r="70%">
              <stop offset="0%" stopColor="#89dcfb" />
              <stop offset="55%" stopColor="#35a4d1" />
              <stop offset="100%" stopColor="#186989" />
            </radialGradient>
          </defs>
          {/* Parabolic Dome Body */}
          <path
            d="M5 24 C5 13 11 4 16 4 C21 4 27 13 27 24 C27 27.5 22 28.5 16 28.5 C10 28.5 5 27.5 5 24 Z"
            fill="url(#paraboloid-grad)"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Base ellipse highlight rim */}
          <path
            d="M5 24 C5 27.5 10 28.5 16 28.5 C22 28.5 27 27.5 27 24"
            fill="none"
            stroke="#1d7a9f"
            strokeWidth="1.2"
          />
        </svg>
      );
    case "text":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Top Face of 3D T */}
          <path
            d="M6 9 L11 4 L27 4 L22 9 Z"
            fill="#78d5f8"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Right Extrusion Faces */}
          <path
            d="M22 9 L27 4 L27 9 L22 14 Z"
            fill="#2087b2"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path
            d="M17 14 L22 9 L22 22 L17 27 Z"
            fill="#186989"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Front Face of 3D T */}
          <path
            d="M6 9 L22 9 L22 14 L17 14 L17 27 L11 27 L11 14 L6 14 Z"
            fill="#38a7d5"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "connector":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Simplified 3D Interlocking Dovetail Joinery */}
          {/* Lower Base Block with Female Dovetail Slot */}
          <path d="M 4 20 L 16 13.5 L 28 20 L 28 25 L 16 30 L 4 25 Z" fill="#2087b2" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M 16 24 L 16 30" stroke="#1d7a9f" strokeWidth="1.2" />
          {/* Lower Block Top Surface */}
          <path d="M 4 20 L 16 13.5 L 28 20 L 22 23 L 16 24 L 10 23 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1.1" strokeLinejoin="round" />
          {/* Dovetail Socket Recess */}
          <path d="M 10 23 L 13.5 18.5 L 18.5 18.5 L 22 23 L 16 24 Z" fill="#156485" stroke="#1d7a9f" strokeWidth="1.1" strokeLinejoin="round" />
          {/* Upper Mating Key Block sliding into socket */}
          <path d="M 11 5 L 16 2.5 L 21 5 L 18.5 13 L 13.5 13 Z" fill="#78d5f8" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M 11 5 L 13.5 13 L 13.5 17.5 L 11 9.5 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1.1" strokeLinejoin="round" />
          <path d="M 21 5 L 18.5 13 L 18.5 17.5 L 21 9.5 Z" fill="#186989" stroke="#1d7a9f" strokeWidth="1.1" strokeLinejoin="round" />
          <path d="M 13.5 13 L 18.5 13 L 18.5 17.5 L 13.5 17.5 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          {/* Alignment indicator */}
          <path d="M 16 6 L 16 10" stroke="#1d7a9f" strokeWidth="1.2" strokeLinecap="round" strokeDasharray="1.5 1.5" />
        </svg>
      );
    case "threadedRod":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Isometric Hex Bolt Head */}
          <path d="M 12 4 L 20 4 L 24.5 8 L 20 12 L 12 12 L 7.5 8 Z" fill="#78d5f8" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M 7.5 8 L 12 12 L 12 16 L 7.5 12 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M 12 12 L 20 12 L 20 16 L 12 16 Z" fill="#2087b2" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M 20 12 L 24.5 8 L 24.5 12 L 20 16 Z" fill="#186989" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          {/* Threaded Shank with Serrated Profile and Helical Grooves */}
          <path
            d="M 12 16 L 11.2 17.5 L 12 18.5 L 11.2 20 L 12 21 L 11.2 22.5 L 12 23.5 L 11.2 25 L 12 26 L 13.8 28.5 L 18.2 28.5 L 20 26 L 20.8 25 L 20 23.5 L 20.8 22.5 L 20 21 L 20.8 20 L 20 18.5 L 20.8 17.5 L 20 16 Z"
            fill="#38a7d5"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Helical Thread Crests and Grooves */}
          <path d="M 11.2 17.5 L 20.8 16 M 11.2 20 L 20.8 18.5 M 11.2 22.5 L 20.8 21 M 11.2 25 L 20.8 23.5" stroke="#78d5f8" strokeWidth="1.3" strokeLinecap="round" />
          <path d="M 12 18.8 L 20 17.3 M 12 21.3 L 20 19.8 M 12 23.8 L 20 22.3 M 12 26.3 L 20 24.8" stroke="#186989" strokeWidth="0.8" strokeLinecap="round" />
        </svg>
      );
    case "washer":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Washer Outer Cylinder Body */}
          <path
            d="M 3.5 14 L 3.5 18 C 3.5 21.5 9 23.5 16 23.5 C 23 23.5 28.5 21.5 28.5 18 L 28.5 14 Z"
            fill="#38a7d5"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Inner Bore Cavity & Shadow */}
          <ellipse cx="16" cy="14" rx="5.5" ry="2.6" fill="#156485" stroke="#1d7a9f" strokeWidth="1" />
          {/* Top Annular Washer Face */}
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M 16 8.5 C 22.9 8.5 28.5 11 28.5 14 C 28.5 17 22.9 19.5 16 19.5 C 9.1 19.5 3.5 17 3.5 14 C 3.5 11 9.1 8.5 16 8.5 Z M 16 11.4 C 19 11.4 21.5 12.6 21.5 14 C 21.5 15.4 19 16.6 16 16.6 C 13 16.6 10.5 15.4 10.5 14 C 10.5 12.6 13 11.4 16 11.4 Z"
            fill="#78d5f8"
            stroke="#1d7a9f"
            strokeWidth="1.2"
          />
          {/* Bottom Rim Highlight */}
          <path d="M 3.5 18 C 3.5 21.5 9 23.5 16 23.5 C 23 23.5 28.5 21.5 28.5 18" fill="none" stroke="#1d7a9f" strokeWidth="1.2" />
        </svg>
      );
    case "bearing":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          <defs>
            <radialGradient id="bearing-ball-grad" cx="35%" cy="30%" r="65%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="40%" stopColor="#b6eaff" />
              <stop offset="85%" stopColor="#2289b4" />
              <stop offset="100%" stopColor="#0c3547" />
            </radialGradient>
          </defs>
          {/* Outer Race Cylinder Body */}
          <path
            d="M 3.5 13 L 3.5 18 C 3.5 22 9 24 16 24 C 23 24 28.5 22 28.5 18 L 28.5 13 Z"
            fill="#38a7d5"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Recessed Raceway Track */}
          <ellipse cx="16" cy="13" rx="12.5" ry="6.2" fill="#156485" stroke="#1d7a9f" strokeWidth="1" />
          {/* Outer Race Top Rim */}
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M 16 6.8 C 22.9 6.8 28.5 9.6 28.5 13 C 28.5 16.4 22.9 19.2 16 19.2 C 9.1 19.2 3.5 16.4 3.5 13 C 3.5 9.6 9.1 6.8 16 6.8 Z M 16 8.5 C 21.8 8.5 25.5 10.7 25.5 13 C 25.5 15.3 21.8 17.5 16 17.5 C 10.2 17.5 6.5 15.3 6.5 13 C 6.5 10.7 10.2 8.5 16 8.5 Z"
            fill="#78d5f8"
            stroke="#1d7a9f"
            strokeWidth="1.1"
          />
          {/* 6 Precision Steel Balls in Raceway */}
          <circle cx="7.5" cy="13" r="1.9" fill="url(#bearing-ball-grad)" stroke="#1d7a9f" strokeWidth="0.6" />
          <circle cx="11.8" cy="16.4" r="1.9" fill="url(#bearing-ball-grad)" stroke="#1d7a9f" strokeWidth="0.6" />
          <circle cx="20.2" cy="16.4" r="1.9" fill="url(#bearing-ball-grad)" stroke="#1d7a9f" strokeWidth="0.6" />
          <circle cx="24.5" cy="13" r="1.9" fill="url(#bearing-ball-grad)" stroke="#1d7a9f" strokeWidth="0.6" />
          <circle cx="20.2" cy="9.6" r="1.7" fill="url(#bearing-ball-grad)" stroke="#1d7a9f" strokeWidth="0.5" opacity="0.95" />
          <circle cx="11.8" cy="9.6" r="1.7" fill="url(#bearing-ball-grad)" stroke="#1d7a9f" strokeWidth="0.5" opacity="0.95" />
          {/* Inner Race Top Rim */}
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M 16 9.2 C 19.6 9.2 22.5 10.9 22.5 13 C 22.5 15.1 19.6 16.8 16 16.8 C 12.4 16.8 9.5 15.1 9.5 13 C 9.5 10.9 12.4 9.2 16 9.2 Z M 16 10.5 C 18.2 10.5 20 11.6 20 13 C 20 14.4 18.2 15.5 16 15.5 C 13.8 15.5 12 14.4 12 13 C 12 11.6 13.8 10.5 16 10.5 Z"
            fill="#78d5f8"
            stroke="#1d7a9f"
            strokeWidth="1"
          />
          {/* Center Bore Shadow */}
          <ellipse cx="16" cy="13" rx="4" ry="2.2" fill="#0c3547" stroke="#1d7a9f" strokeWidth="0.9" />
          {/* Bottom Outer Rim Outline */}
          <path d="M 3.5 18 C 3.5 22 9 24 16 24 C 23 24 28.5 22 28.5 18" fill="none" stroke="#1d7a9f" strokeWidth="1.2" />
        </svg>
      );
    case "threadedNut":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Hex Nut Top */}
          <path d="M16 4 L27 9.5 L27 15 L16 20.5 L5 15 L5 9.5 Z" fill="#78d5f8" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          {/* Hex Nut Left/Right Faces */}
          <path d="M5 15 L16 20.5 V27 L5 21.5 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M27 15 L16 20.5 V27 L27 21.5 Z" fill="#2087b2" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          {/* Center Hole with Threads */}
          <ellipse cx="16" cy="12.5" rx="5.5" ry="3" fill="#156485" stroke="#1d7a9f" strokeWidth="1" />
          <path d="M12 12.5 C12 14 20 14 20 12.5" fill="none" stroke="#78d5f8" strokeWidth="1" />
        </svg>
      );
    case "star":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* 3D Extruded Star Icon */}
          <path
            d="M16 2.5 L19.5 9.5 L27 10.5 L21.5 15.5 L23 23 L16 19 L9 23 L10.5 15.5 L5 10.5 L12.5 9.5 Z"
            fill="#78d5f8"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path
            d="M23 23 L16 19 L9 23 L9 26.5 L16 22.5 L23 26.5 Z"
            fill="#2087b2"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path
            d="M9 23 L10.5 15.5 L5 10.5 L5 14 L10.5 19 L9 26.5 Z"
            fill="#38a7d5"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "tray":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Isometric Tray / Organizer Bin */}
          <path d="M4 11 L16 5 L28 11 L16 17 Z" fill="#78d5f8" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M7 11.5 L16 7 L25 11.5 L16 16 Z" fill="#156485" stroke="#1d7a9f" strokeWidth="1" strokeLinejoin="round" />
          <path d="M4 11 L16 17 V25 L4 19 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M28 11 L16 17 V25 L28 19 Z" fill="#2087b2" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
      );
    case "gear":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* 3D Isometric Spur Gear Extrusion Base */}
          <path
            d="M 3.2 13.2 L 3.2 18.2 L 7.7 18.8 L 5.4 20.9 L 8.5 22.6 L 12.6 21.3 L 13.7 23.7 L 18.3 23.7 L 19.4 21.3 L 23.5 22.6 L 26.6 20.9 L 24.3 18.8 L 28.8 18.2 L 28.8 13.2 Z"
            fill="#2087b2"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Front Tooth Facets */}
          <path d="M 13.7 18.7 L 13.7 23.7 L 18.3 23.7 L 18.3 18.7 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1" strokeLinejoin="round" />
          <path d="M 5.4 15.9 L 5.4 20.9 L 8.5 22.6 L 8.5 17.6 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1" strokeLinejoin="round" />
          <path d="M 19.4 16.3 L 19.4 21.3 L 23.5 22.6 L 23.5 17.6 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1" strokeLinejoin="round" />
          {/* Top Symmetrical 8-Cog Face */}
          <path
            d="M 13.7 5.3 L 18.3 5.3 L 19.4 7.7 L 23.5 6.4 L 26.6 8.1 L 24.3 10.2 L 28.8 10.8 L 28.8 13.2 L 24.3 13.8 L 26.6 15.9 L 23.5 17.6 L 19.4 16.3 L 18.3 18.7 L 13.7 18.7 L 12.6 16.3 L 8.5 17.6 L 5.4 15.9 L 7.7 13.8 L 3.2 13.2 L 3.2 10.8 L 7.7 10.2 L 5.4 8.1 L 8.5 6.4 L 12.6 7.7 Z"
            fill="#78d5f8"
            stroke="#1d7a9f"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Center Axle Bore */}
          <ellipse cx="16" cy="12" rx="3.6" ry="1.9" fill="#156485" stroke="#1d7a9f" strokeWidth="1" />
        </svg>
      );
    case "ellipsoid":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Isometric 3D Ellipsoid */}
          <defs>
            <radialGradient id="ellipsoid-grad" cx="40%" cy="35%" r="60%">
              <stop offset="0%" stopColor="#78d5f8" />
              <stop offset="60%" stopColor="#38a7d5" />
              <stop offset="100%" stopColor="#1d7a9f" />
            </radialGradient>
          </defs>
          <ellipse cx="16" cy="16" rx="13" ry="8" fill="url(#ellipsoid-grad)" stroke="#1d7a9f" strokeWidth="1.2" />
          <path d="M3 16 C3 19 29 19 29 16" fill="none" stroke="#78d5f8" strokeWidth="1" opacity="0.6" />
        </svg>
      );
    case "spring":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Rear arcs (inside / back of coils) */}
          <path d="M22 6.5 C22 4.5 10 4.5 10 7.5" fill="none" stroke="#1b6e8f" strokeWidth="2.5" strokeLinecap="round" opacity="0.6" />
          <path d="M22 12.5 C22 10.5 10 10.5 10 13.5" fill="none" stroke="#1b6e8f" strokeWidth="2.5" strokeLinecap="round" opacity="0.6" />
          <path d="M22 18.5 C22 16.5 10 16.5 10 19.5" fill="none" stroke="#1b6e8f" strokeWidth="2.5" strokeLinecap="round" opacity="0.6" />
          <path d="M22 24.5 C22 22.5 10 22.5 10 25.5" fill="none" stroke="#1b6e8f" strokeWidth="2.5" strokeLinecap="round" opacity="0.6" />
          {/* Front loops (foreground descending coils) */}
          <path d="M10 7.5 C10 11 22 9.5 22 12.5" fill="none" stroke="#38a7d5" strokeWidth="3" strokeLinecap="round" />
          <path d="M10 7.5 C10 11 22 9.5 22 12.5" fill="none" stroke="#78d5f8" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M10 13.5 C10 17 22 15.5 22 18.5" fill="none" stroke="#38a7d5" strokeWidth="3" strokeLinecap="round" />
          <path d="M10 13.5 C10 17 22 15.5 22 18.5" fill="none" stroke="#78d5f8" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M10 19.5 C10 23 22 21.5 22 24.5" fill="none" stroke="#38a7d5" strokeWidth="3" strokeLinecap="round" />
          <path d="M10 19.5 C10 23 22 21.5 22 24.5" fill="none" stroke="#78d5f8" strokeWidth="1.2" strokeLinecap="round" />
          {/* Top and Bottom Ground End Rings */}
          <ellipse cx="16" cy="5" rx="6" ry="2" fill="none" stroke="#1d7a9f" strokeWidth="2.4" />
          <ellipse cx="16" cy="5" rx="6" ry="2" fill="none" stroke="#78d5f8" strokeWidth="1.2" />
          <ellipse cx="16" cy="27" rx="6" ry="2" fill="none" stroke="#1d7a9f" strokeWidth="2.4" />
          <ellipse cx="16" cy="27" rx="6" ry="2" fill="none" stroke="#38a7d5" strokeWidth="1.2" />
        </svg>
      );
    case "hinge":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Isometric Print-in-Place Hinge */}
          {/* Left Leaf Plate */}
          <path d="M 3 14 L 13 8.5 L 13 22.5 L 3 28 Z" fill="#78d5f8" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M 3 28 L 13 22.5 V 25.5 L 3 31 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1.1" strokeLinejoin="round" />
          <ellipse cx="8" cy="19.5" rx="1.8" ry="1.0" fill="#156485" stroke="#1d7a9f" strokeWidth="0.8" />

          {/* Right Leaf Plate */}
          <path d="M 19 8.5 L 29 14 L 29 28 L 19 22.5 Z" fill="#78d5f8" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M 19 22.5 L 29 28 V 31 L 19 25.5 Z" fill="#2087b2" stroke="#1d7a9f" strokeWidth="1.1" strokeLinejoin="round" />
          <ellipse cx="24" cy="19.5" rx="1.8" ry="1.0" fill="#156485" stroke="#1d7a9f" strokeWidth="0.8" />

          {/* Center Knuckle Barrels (Interlocking Barrels) */}
          <path d="M 13 8.5 C 13 6.8 19 6.8 19 8.5 L 19 12.5 C 19 14.2 13 14.2 13 12.5 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1.1" strokeLinejoin="round" />
          <ellipse cx="16" cy="7.5" rx="3" ry="1.4" fill="#78d5f8" stroke="#1d7a9f" strokeWidth="1" />
          <path d="M 13 13.5 C 13 11.8 19 11.8 19 13.5 L 19 17.5 C 19 19.2 13 19.2 13 17.5 Z" fill="#2087b2" stroke="#1d7a9f" strokeWidth="1.1" strokeLinejoin="round" />
          <path d="M 13 18.5 C 13 16.8 19 16.8 19 18.5 L 19 22.5 C 19 24.2 13 24.2 13 22.5 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1.1" strokeLinejoin="round" />
          <circle cx="16" cy="7.5" r="1.1" fill="#156485" stroke="#1d7a9f" strokeWidth="0.6" />
        </svg>
      );
    case "screwHole":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Surface Plate with Hole Cutout */}
          <path d="M 3 10 L 16 4 L 29 10 L 16 16 Z" fill="#78d5f8" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M 3 10 L 16 16 V 22 L 3 16 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M 29 10 L 16 16 V 22 L 29 16 Z" fill="#2087b2" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />

          {/* Top Countersink Outer Rim */}
          <ellipse cx="16" cy="10" rx="6.5" ry="3" fill="#186989" stroke="#1d7a9f" strokeWidth="1.1" />

          {/* Countersunk Conical Bevel */}
          <path d="M 9.5 10 L 12.5 14 C 12.5 15.5 19.5 15.5 19.5 14 L 22.5 10" fill="#155875" stroke="#1d7a9f" strokeWidth="0.8" />

          {/* Inner Bore Throat Rim */}
          <ellipse cx="16" cy="14" rx="3.5" ry="1.6" fill="#0c3244" stroke="#1d7a9f" strokeWidth="0.9" />

          {/* Deep Hole Shaft going down */}
          <path d="M 12.5 14 V 25.5 C 12.5 27 19.5 27 19.5 25.5 V 14" fill="#082230" stroke="#1d7a9f" strokeWidth="1" strokeDasharray="1.5 1.5" />
          <ellipse cx="16" cy="25.5" rx="3.5" ry="1.6" fill="none" stroke="#38a7d5" strokeWidth="0.8" strokeDasharray="1.5 1.5" />

          {/* 90° Countersink Indicator Accent Lines */}
          <path d="M 11 8.5 L 14 13" fill="none" stroke="#a6e6fc" strokeWidth="0.9" strokeLinecap="round" />
          <path d="M 21 8.5 L 18 13" fill="none" stroke="#a6e6fc" strokeWidth="0.9" strokeLinecap="round" />
        </svg>
      );
    case "skadisHook":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true">
          <path d="M5 5h17q5 0 5 5v14a4 4 0 0 1-8 0V13H5Z" fill="#38a7d5" stroke="#176989" strokeWidth="1.5" />
        </svg>
      );
    case "skadisBin":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true">
          <g stroke="#176989" strokeLinejoin="round" strokeWidth="1.2">
            <path d="M7 8V4h3v3m5-2V2h3v2" fill="#38a7d5" />
            <path d="M3 8l17-4v16L3 24Z" fill="#1988b2" />
            <path d="M20 4l9 10v11l-9-5Z" fill="#78d5f8" />
            <path d="M3 8l9 11v10l-9-5Z" fill="#38a7d5" />
            <path d="M12 19l17-5v11l-17 4Z" fill="#8de0fa" />
          </g>
          <path fill="#176989" d="M15 22l1-2h2l1 2-1 2h-2zm7-2 1-2h2l1 2-1 2h-2z" />
        </svg>
      );
    case "skadisPlug":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true">
          <g stroke="#1d7a9f" strokeLinejoin="round" fill="#78d5f8">
            <rect x="3" y="12" width="26" height="14" rx="7" fill="#38a7d5" />
            <rect x="3" y="10" width="26" height="13" rx="6.5" />
            <path d="M9 14V6l14 0v8Z M9 19v-8h14v8Z" fill="#38a7d5" />
            <path d="M9 6l2-2h10l2 2Z M9 11l2-2h10l2 2Z" />
          </g>
        </svg>
      );
    case "domino":
      return (
        <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
          {/* Stadium Floating Tenon Body */}
          {/* Top Rounded End (Semi-cylinder top) */}
          <path d="M 9 10 C 9 6 23 6 23 10 L 23 22 C 23 26 9 26 9 22 Z" fill="#38a7d5" stroke="#1d7a9f" strokeWidth="1.2" strokeLinejoin="round" />
          {/* Top Cap Arc */}
          <ellipse cx="16" cy="10" rx="7" ry="3.5" fill="#78d5f8" stroke="#1d7a9f" strokeWidth="1.1" />
          {/* Glue Grooves / Ribbing Accents */}
          <path d="M 13 13 V 19" stroke="#1d7a9f" strokeWidth="1" strokeLinecap="round" />
          <path d="M 16 13 V 19" stroke="#1d7a9f" strokeWidth="1" strokeLinecap="round" />
          <path d="M 19 13 V 19" stroke="#1d7a9f" strokeWidth="1" strokeLinecap="round" />
          {/* Bottom Arc Outline */}
          <path d="M 9 22 C 9 25.5 23 25.5 23 22" fill="none" stroke="#1d7a9f" strokeWidth="1.1" />
        </svg>
      );
  }
}

/** 3D Printer build plate toggle icon with bed grid and vertical Z-axis */
export function BuildPlateIcon({ className = "topbar-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M2.5 13.5L12 18.5L21.5 13.5L12 8.5L2.5 13.5Z" />
      <path d="M2.5 13.5V16L12 21L21.5 16V13.5" />
      <path d="M7.25 11L16.75 16" strokeWidth="1.2" strokeOpacity="0.7" />
      <path d="M16.75 11L7.25 16" strokeWidth="1.2" strokeOpacity="0.7" />
      <path d="M12 13.5V5.5M9.5 7.5L12 5L14.5 7.5" strokeWidth="1.5" />
    </svg>
  );
}

/** View cube toggle: an isometric cube with its top face shaded. */
export function ViewCubeIcon({ className = "topbar-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M12 3L20 7.5V16.5L12 21L4 16.5V7.5L12 3Z" />
      <path d="M12 3L20 7.5L12 12L4 7.5L12 3Z" fill="currentColor" fillOpacity="0.22" />
      <path d="M12 12V21" />
    </svg>
  );
}

/** Folder open icon */
export function FolderOpenIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M4 6.5A1.5 1.5 0 0 1 5.5 5h3.5c.4 0 .78.16 1.06.44l1.5 1.5c.28.28.66.44 1.06.44H18.5A1.5 1.5 0 0 1 20 8.88V11H5.5" />
      <path d="M2.5 20l2.2-8.2A1.5 1.5 0 0 1 6.15 10.7h15.2a1.5 1.5 0 0 1 1.45 1.9l-2.2 7.4" />
    </svg>
  );
}

/** Duplicate / Copy icon: overlapping documents */
export function DuplicateIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="8" y="8" width="13" height="13" rx="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </svg>
  );
}

/** Trash can delete icon */
export function TrashIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <line x1="10" y1="11" x2="10" y2="17" />
      <line x1="14" y1="11" x2="14" y2="17" />
    </svg>
  );
}

/** Plus / Add icon */
export function PlusIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** Spacing / Object Spacing Tool Icon: two objects with a gap/alignment dimension indicator */
export function SpacingToolIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="3" y="5" width="5.5" height="14" rx="1" fill="currentColor" fillOpacity="0.18" />
      <rect x="15.5" y="5" width="5.5" height="14" rx="1" fill="currentColor" fillOpacity="0.18" />
      <path className="icon-accent" d="M8.5 12h7" strokeWidth="1.6" />
      <path className="icon-accent" d="M10.5 10l-2 2 2 2" strokeWidth="1.6" />
      <path className="icon-accent" d="M13.5 10l2 2-2 2" strokeWidth="1.6" />
    </svg>
  );
}

/** Joinery Tool Icon: clean interlocking parts with clearance seam */
export function JoineryToolIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {/* Left block with male interlocking tab */}
      <path d="M 3 5 H 9 V 9 H 16 V 15 H 9 V 19 H 3 Z" fill="currentColor" fillOpacity="0.15" />
      {/* Right block with female mating slot */}
      <path d="M 21 5 H 11 V 7.5 H 17.5 V 16.5 H 11 V 19 H 21 Z" fill="currentColor" fillOpacity="0.08" />
    </svg>
  );
}

/** Round Pin / Dowel Icon */
export function RoundPinIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <ellipse cx="12" cy="6" rx="6" ry="2.8" fill="currentColor" fillOpacity="0.15" />
      <path d="M6 6v12c0 1.55 2.69 2.8 6 2.8s6-1.25 6-2.8V6" />
      <path d="M6 12c0 1.55 2.69 2.8 6 2.8s6-1.25 6-2.8" strokeDasharray="1.5 2" strokeWidth="1.0" opacity="0.6" />
    </svg>
  );
}

/** Square Pin / Key Icon */
export function SquarePinIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M12 3l7 4-7 4-7-4 7-4z" fill="currentColor" fillOpacity="0.15" />
      <path d="M5 7v10l7 4 7-4V7" />
      <path d="M12 11v10" strokeWidth="1.1" />
    </svg>
  );
}

/** Tenon & Mortise Tab Icon */
export function TenonIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="4" y="6" width="16" height="12" rx="3" fill="currentColor" fillOpacity="0.15" />
      <line x1="4" y1="12" x2="20" y2="12" strokeDasharray="2 2" strokeWidth="1.0" opacity="0.6" />
      <circle cx="8" cy="12" r="1.3" fill="currentColor" />
      <circle cx="16" cy="12" r="1.3" fill="currentColor" />
    </svg>
  );
}

/** Festool Domino / Rounded Mortise Joint Icon */
export function DominoJointIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {/* Joint face */}
      <rect x="2" y="4" width="20" height="16" rx="2" fill="currentColor" fillOpacity="0.08" strokeWidth="1.1" />
      {/* Festool Domino routed mortise slot pocket */}
      <rect x="4.5" y="8" width="15" height="8" rx="4" fill="currentColor" fillOpacity="0.4" strokeWidth="1.2" />
      {/* Mortise cavity depth floor */}
      <path d="M7.5 12h9" strokeWidth="1.0" strokeDasharray="2 1.5" opacity="0.75" />
    </svg>
  );
}

/** Mortise Pocket Hole Icon (Festool rounded slot mortise cavity in part face) */
export function MortiseHoleIcon({ className = "tool-icon", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="2.5" y="3.5" width="19" height="17" rx="2.5" fill="currentColor" fillOpacity="0.08" strokeWidth="1.1" />
      <rect x="5.5" y="8" width="13" height="8" rx="4" fill="currentColor" fillOpacity="0.38" strokeWidth="1.2" />
      <path d="M8.5 12h7" strokeWidth="0.9" strokeDasharray="2 1.5" opacity="0.7" />
    </svg>
  );
}

/** Integrated Tenon Joint Icon (Base body with protruding rounded tenon tab) */
export function IntegratedTenonIcon({ className = "tool-icon", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M3 4h5v16H3z" fill="currentColor" fillOpacity="0.12" strokeWidth="1.1" />
      <path d="M8 7.5h8.5a4.5 4.5 0 0 1 0 9H8" fill="currentColor" fillOpacity="0.32" strokeWidth="1.2" />
      <line x1="8" y1="4" x2="8" y2="20" strokeWidth="1.2" />
      <line x1="12" y1="10" x2="12" y2="14" strokeWidth="1.0" opacity="0.7" />
    </svg>
  );
}

/** Dovetail Rail Icon */
export function DovetailRailIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M6 19l2.5-12h7L18 19H6z" fill="currentColor" fillOpacity="0.15" />
      <path d="M8.5 7l-2.5 12h12l-2.5-12" />
      <line x1="6" y1="19" x2="18" y2="19" strokeWidth="1.3" />
    </svg>
  );
}

/** Tolerance Tight (0.15mm) Icon */
export function ToleranceTightIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M4 12h5M20 12h-5" />
      <path d="M7 9l-3 3 3 3M17 9l3 3-3 3" />
      <rect x="10" y="7" width="4" height="10" rx="1" fill="currentColor" fillOpacity="0.2" />
    </svg>
  );
}

/** Tolerance Standard (0.20mm) Icon */
export function ToleranceStandardIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="8" />
      <path d="M9 12l2 2 4-4" strokeWidth="1.4" />
    </svg>
  );
}

/** Tolerance Loose (0.30mm) Icon */
export function ToleranceLooseIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M9 12H3M15 12h6" />
      <path d="M5 9L2 12l3 3M19 9l3 3-3 3" />
      <rect x="10.5" y="7" width="3" height="10" rx="0.8" fill="currentColor" fillOpacity="0.2" />
    </svg>
  );
}

/** Print-in-Place Hinge Joint Icon */
export function HingeJointIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {/* Left Leaf Plate */}
      <rect x="3" y="6" width="6" height="12" rx="1" fill="currentColor" fillOpacity="0.15" />
      {/* Right Leaf Plate */}
      <rect x="15" y="6" width="6" height="12" rx="1" fill="currentColor" fillOpacity="0.15" />
      {/* Alternating Knuckles along Center Axis */}
      <rect x="9.5" y="5" width="5" height="3.5" rx="1" fill="currentColor" fillOpacity="0.35" />
      <rect x="9.5" y="10.2" width="5" height="3.5" rx="1" fill="currentColor" fillOpacity="0.2" />
      <rect x="9.5" y="15.5" width="5" height="3.5" rx="1" fill="currentColor" fillOpacity="0.35" />
      {/* Central Pivot Pin Axis */}
      <line x1="12" y1="3.5" x2="12" y2="20.5" strokeWidth="1.1" />
    </svg>
  );
}

/** Cantilever Snap-Fit Joint Icon for Joinery Tool */
export function SnapJointIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {/* Base mounting pad on left */}
      <rect x="3" y="8" width="4" height="8" rx="0.8" fill="currentColor" fillOpacity="0.2" />
      {/* Cantilever flex beam extending right */}
      <path d="M 7 9.5 H 14 L 17 12 L 14 14.5 H 7 Z" fill="currentColor" fillOpacity="0.15" />
      {/* Female catch undercut lip on right */}
      <path d="M 21 6 V 18 H 17 V 15.5 H 18.5 V 8.5 H 17 V 6 Z" fill="currentColor" fillOpacity="0.25" />
    </svg>
  );
}

/** 2D Technical Blueprint Icon */
export function BlueprintIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {/* Blueprint Sheet */}
      <rect x="3" y="3" width="18" height="18" rx="2" fill="currentColor" fillOpacity="0.1" />
      {/* Ortho layout grid lines */}
      <line x1="3" y1="12" x2="21" y2="12" strokeDasharray="2 2" strokeWidth="1" opacity="0.6" />
      <line x1="12" y1="3" x2="12" y2="21" strokeDasharray="2 2" strokeWidth="1" opacity="0.6" />
      {/* Dimension marks */}
      <path d="M6 7h4M6 7l1.5-1.5M6 7l1.5 1.5M10 7l-1.5-1.5M10 7l-1.5 1.5" strokeWidth="1.2" />
      <rect x="14" y="6" width="4" height="4" fill="currentColor" fillOpacity="0.3" strokeWidth="1" />
      <rect x="5.5" y="14" width="4" height="4" fill="currentColor" fillOpacity="0.3" strokeWidth="1" />
    </svg>
  );
}

/** 3D Exploded Assembly View Icon */
export function ExplodeIcon({ className = "tool-icon" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {/* Center box */}
      <rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" fillOpacity="0.35" />
      {/* 4 outward explosion arrows */}
      <path d="M7 7L3 3M3 3h3.5M3 3v3.5" strokeWidth="1.5" />
      <path d="M17 7l4-4M21 3h-3.5M21 3v3.5" strokeWidth="1.5" />
      <path d="M7 17l-4 4M3 21h3.5M3 21v-3.5" strokeWidth="1.5" />
      <path d="M17 17l4 4M21 21h-3.5M21 21v-3.5" strokeWidth="1.5" />
    </svg>
  );
}

/** Interactive Plane Cut / Slicing Tool Icon */
export function CutToolIcon({ className = "tool-icon", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {/* Top half of split cube */}
      <path d="M 5 9 L 12 5 L 19 9 L 12 13 Z" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1.3" />
      <path d="M 5 9 V 10.5 L 12 14.5 L 19 10.5 V 9" stroke="currentColor" strokeWidth="1.3" />
      {/* Cutting laser / blade plane */}
      <line x1="2" y1="12" x2="22" y2="12" stroke="#ff761a" strokeWidth="2" strokeDasharray="3 2" className="icon-accent" />
      {/* Bottom half of split cube */}
      <path d="M 5 13.5 L 12 17.5 L 19 13.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M 5 13.5 V 17 L 12 21 L 19 17 V 13.5" fill="currentColor" fillOpacity="0.2" stroke="currentColor" strokeWidth="1.3" />
      <line x1="12" y1="17.5" x2="12" y2="21" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

/** Split 2 Parts Icon */
export function SplitToolIcon({ className = "tool-icon", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="4" y="4" width="16" height="6" rx="1.5" fill="currentColor" fillOpacity="0.25" />
      <rect x="4" y="14" width="16" height="6" rx="1.5" fill="currentColor" fillOpacity="0.25" />
      <path d="M12 10v4M9 12h6" stroke="#ff761a" strokeWidth="1.8" className="icon-accent" />
    </svg>
  );
}

/** Keep Top / Keep Bottom Icon — the Split icon's two slabs, with the half the
 *  cut throws away faded, dashed and crossed out. */
export function KeepHalfIcon({ keep, stacked = true, className = "tool-icon", style }: {
  /** Which slab survives: the top / left one ("first") or the bottom / right one ("second"). */
  keep: "first" | "second";
  /** Slabs one above the other (a horizontal cut) rather than side by side. */
  stacked?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const firstKept = keep === "first";
  const dropped = { fill: "currentColor", fillOpacity: 0.06, strokeOpacity: 0.45, strokeDasharray: "2 2" } as const;
  const kept = { fill: "currentColor", fillOpacity: 0.25 } as const;
  // Slab rectangles and the centre of the one that gets crossed out.
  const slabs = stacked
    ? [{ x: 4, y: 4, w: 16, h: 6, cx: 12, cy: 7 }, { x: 4, y: 14, w: 16, h: 6, cx: 12, cy: 17 }]
    : [{ x: 4, y: 4, w: 7, h: 16, cx: 7.5, cy: 12 }, { x: 13, y: 4, w: 7, h: 16, cx: 16.5, cy: 12 }];
  const gone = slabs[firstKept ? 1 : 0];
  const dx = stacked ? 2.5 : 2;
  const dy = stacked ? 2 : 2.5;
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {slabs.map((s, i) => (
        <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} rx="1.5" {...((i === 0) === firstKept ? kept : dropped)} />
      ))}
      <path
        d={`M${gone.cx - dx} ${gone.cy - dy}L${gone.cx + dx} ${gone.cy + dy}M${gone.cx + dx} ${gone.cy - dy}L${gone.cx - dx} ${gone.cy + dy}`}
        stroke="#ff761a"
        strokeWidth="1.8"
        className="icon-accent"
      />
    </svg>
  );
}

/** Cut-plane orientation icon: a small isometric box with a translucent plane
 *  through its middle. Z is up; XZ is the face turned toward the viewer and YZ
 *  the side face, so each icon shows where that cut goes through the model. */
export function CutPlaneIcon({ plane, className = "cut-plane-icon", style }: { plane: "xy" | "xz" | "yz"; className?: string; style?: React.CSSProperties }) {
  const pt = (x: number, y: number, z: number) =>
    `${(5 + 6.93 * (x + y)).toFixed(2)} ${(15 + 4 * (x - y) - 8 * z).toFixed(2)}`;
  const lo = -0.1;
  const hi = 1.1;
  const corners: Record<typeof plane, [number, number, number][]> = {
    xy: [[lo, lo, 0.5], [hi, lo, 0.5], [hi, hi, 0.5], [lo, hi, 0.5]],
    xz: [[lo, 0.5, lo], [hi, 0.5, lo], [hi, 0.5, hi], [lo, 0.5, hi]],
    yz: [[0.5, lo, lo], [0.5, hi, lo], [0.5, hi, hi], [0.5, lo, hi]],
  };
  const planePath = `M${corners[plane].map(([x, y, z]) => pt(x, y, z)).join("L")}Z`;
  return (
    <svg className={className} style={style} width="30" height="30" viewBox="0 0 24 24" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {/* Box: silhouette plus the three edges meeting at the near corner. */}
      <path
        d={`M${pt(0, 0, 0)}L${pt(1, 0, 0)}L${pt(1, 1, 0)}L${pt(1, 1, 1)}L${pt(0, 1, 1)}L${pt(0, 0, 1)}ZM${pt(1, 0, 1)}L${pt(0, 0, 1)}M${pt(1, 0, 1)}L${pt(1, 1, 1)}M${pt(1, 0, 1)}L${pt(1, 0, 0)}`}
        stroke="currentColor"
        strokeOpacity="0.55"
        strokeWidth="1.1"
      />
      <path d={planePath} fill="#ff761a" fillOpacity="0.38" stroke="#ff761a" strokeWidth="1.3" />
    </svg>
  );
}

/** Lay Flat on Bed Icon */
export function LayFlatIcon({ className = "tool-icon", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {/* Build plate bed line */}
      <line x1="3" y1="20" x2="21" y2="20" stroke="currentColor" strokeWidth="2" strokeDasharray="2 2" opacity="0.6" />
      {/* Model resting flat */}
      <path d="M 6 20 L 8 10 L 16 10 L 18 20 Z" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1.5" />
      {/* Downward alignment arrow */}
      <path d="M 12 4 V 14 M 9 11 L 12 14 L 15 11" stroke="#00c4cc" strokeWidth="1.8" className="icon-accent" />
    </svg>
  );
}

/** Set Gap / Apply Gap tool button icon */
export function SetGapIcon({ className = "tool-icon", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="2.5" y="4.5" width="4" height="15" rx="1" fill="currentColor" fillOpacity="0.2" />
      <rect x="17.5" y="4.5" width="4" height="15" rx="1" fill="currentColor" fillOpacity="0.2" />
      <line x1="6.5" y1="12" x2="17.5" y2="12" strokeWidth="1.8" />
      <path d="M9.5 9.5L6.5 12l3 2.5M14.5 9.5l3 2.5-3 2.5" strokeWidth="1.8" />
    </svg>
  );
}

/** Snap Flush (0 mm) tool button icon */
export function SnapFlushIcon({ className = "tool-icon", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M3.5 5.5h7.5v13H3.5a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1Z" fill="currentColor" fillOpacity="0.15" />
      <path d="M13 5.5h7.5a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H13v-13Z" fill="currentColor" fillOpacity="0.25" />
      <line x1="12" y1="3.5" x2="12" y2="20.5" stroke="#00a7a5" strokeWidth="2" />
      <path d="M9.5 12h-3M17.5 12h-3" strokeWidth="1.5" strokeDasharray="1.5 1.5" />
    </svg>
  );
}




