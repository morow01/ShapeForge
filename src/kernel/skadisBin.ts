import { draw, makeCylinder, makeBaseBox, makeCompound, type Shape3D } from "replicad";
import { binLayout, hookLayout } from "../geometry/skadisBin.ts";

type Point = [number, number];
function prism(points: Point[], plane: "YZ" | "XZ" | "XY", length: number) {
  let path = draw(points[0]);
  for (const point of points.slice(1)) path = path.lineTo(point);
  return path.close().sketchOnPlane(plane).extrude(length) as Shape3D;
}

// Neck and retaining lip share a rounded crown. XZ extrudes toward -Y.
export function makeRoundedHook(params: Record<string, number>, embed = 0) {
  const p = hookLayout(params);
  const r = p.hookWidth / 2;
  const top = p.hookHeight - p.hookDrop - r;
  function capsule(bottom: number, end: number, length: number) {
    return draw([-r, bottom + r]).lineTo([-r, top])
      .threePointsArcTo([r, top], [0, top + r]).lineTo([r, bottom + r])
      .threePointsArcTo([-r, bottom + r], [0, bottom]).close()
      .sketchOnPlane("XZ").extrude(length).translate([0, end, 0]) as Shape3D;
  }
  return capsule(0, p.gap, p.gap + embed).fuse(capsule(-p.hookDrop, p.reach, p.lipThickness)) as Shape3D;
}

// Closed cell outlines in local wall coordinates, centered on the origin.
function cellOutline(style: number, a: number, b: number, flip: boolean): Point[] {
  const arc = (cx: number, cy: number, r: number, angle: number) =>
    Array.from({ length: 9 }, (_, i): Point => {
      const t = angle + i * Math.PI / 8;
      return [cx + r * Math.cos(t), cy + r * Math.sin(t)];
    });
  switch (style) {
    case 1: return Array.from({ length: 6 }, (_, j): Point =>
      [b * Math.sin(j * Math.PI / 3), b * Math.cos(j * Math.PI / 3)]);
    case 3: return [...arc(0, b - a, a, 0), ...arc(0, a - b, a, Math.PI)];
    case 4: return [...arc(a - b, 0, b, -Math.PI / 2), ...arc(b - a, 0, b, Math.PI / 2)];
    case 6: return [[0, b], [a, 0], [0, -b], [-a, 0]];
    case 7: {
      const y = flip ? -b : b;
      return [[-a, -y], [a, -y], [0, y]];
    }
    case 8: return [[-a, -b], [a, -b], ...arc(0, b - a, a, 0)];
    case 9: {
      const d = a * 0.55;
      return [[-a,d],[-d,b],[0,b-d],[d,b],[a,d],[a-d,0],
        [a,-d],[d,-b],[0,d-b],[-d,-b],[-a,-d],[d-a,0]];
    }
    case 10: {
      const y = flip ? -b : b;
      return [[-a,-y*0.5],[-a*0.5,-y],[a,y*0.5],[a*0.5,y]];
    }
    case 11: {
      const wave = Array.from({ length: 13 }, (_, i): Point =>
        [a * (i / 6 - 1), b * 0.56 * Math.sin(i * Math.PI / 6)]);
      return [...wave.map(([x,y]): Point => [x,y-b*0.44]),
        ...wave.reverse().map(([x,y]): Point => [x,y+b*0.44])];
    }
    default: return [[-a,-b],[a,-b],[a,b],[-a,b]];
  }
}

export function makeSkadisBin(params: Record<string, number>) {
  const p = binLayout(params);
  const { width, depth, height, wall, base, innerWidth, innerDepth, front } = p;
  // Build from y=0 at the front. YZ extrudes toward +X, XZ toward -Y.
  const outer = prism(p.side, "YZ", width).translate([-width / 2, 0, 0]);
  const shell = p.edge ? outer.intersect(prism(p.outline, "XY", height + 1)) as Shape3D : outer;
  const cavity = prism(p.inside, "XY", height).translate([0,0,base]);
  let body = shell.cut(cavity) as Shape3D;
  const low = p.accessStyle === 1;
  const notchWidth = width - 2 * Math.min(width/2 - 2, Math.max(wall, p.sideMargin));
  const notchZ = low ? Math.min(front, Math.max(base + 2, p.lowFront)) : front - (front - base) * p.notch / 100;
  const openings = low ? [{x: 0, width: notchWidth}]
    : p.bays.map(bay => ({ x: bay.x, width: bay.width * 0.65 }));
  if (notchZ < front) {
    const length = wall + p.edge * 1.5 + 2;
    for (const opening of openings) {
      body = body.cut(makeBaseBox(opening.width, length, height)
        .translate([opening.x, length/2 - 1, notchZ])) as Shape3D;
    }
  }

  // Cut each divider before joining it, so crossing partitions retain their webs.
  function perforate(part: Shape3D, divider?: { side: boolean; at: number; cap: number }) {
    if (!p.pattern) return part;
    const cutters: Shape3D[] = [];
    const { pattern, cell, border } = p;
    const gap = p.density === 0 ? 8 : p.density === 2 ? 2 : 3;
    const stagger = pattern === 1 || pattern === 2;
    const a = cell * (pattern === 3 ? 0.24 : pattern === 4 || pattern === 11 ? 0.85 : 0.5);
    const b = stagger ? cell / Math.sqrt(3) : cell *
      (pattern === 3 ? 0.85 : pattern === 4 ? 0.24 : pattern === 11 ? 0.32 : pattern === 8 ? 0.65 : 0.5);
    const pitch = 2 * a + gap;
    const rowPitch = stagger ? pitch * Math.sqrt(3) / 2 : 2 * b + gap;
    const bottom = base + border + p.bottomBrim;
    const top = border + p.topBrim;
    for (const side of [true, false]) {
      if (divider ? divider.side !== side : p.patternFaces === (side ? 1 : 2)) continue;
      const inset = divider ? p.dividerGap : 0;
      const lead = side && !divider ? Math.min(innerDepth * 0.7,
        p.containerShape === 7 ? depth * 0.65 : p.edge * (p.containerShape === 11 ? 1.5 : 1)) : 0;
      const margin = !side && !divider ? p.edge : 0;
      const span = (side ? innerDepth - lead - (divider ? 0 : p.rearEdge) : innerWidth - 2 * margin) - 2 * inset;
      const start = (side ? wall + lead : -innerWidth / 2 + margin) + inset;
      const limit = (u: number) => divider ? Math.min(divider.cap, p.rimHeight(side ? u : divider.at-wall/2))
        : side ? p.rimHeight(u) : front;
      const frontLength = wall + 2 + p.edge * 1.5;
      // Stop at the inner surface when dividers occupy the cavity.
      const starts = divider ? [divider.at + (side ? -1 : 1) * (wall/2 + 1)]
        : !side ? [frontLength - 1] : [-width/2 - 1];
      const length = divider ? wall + 2 : side ? width + 2 : frontLength;
      const cutOutline = (points: Point[]) => {
        for (const offset of starts) {
          cutters.push(side ? prism(points, "YZ", length).translate([offset, 0, 0])
            : prism(points, "XZ", length).translate([0, offset, 0]));
        }
      };
      if (pattern === 12) {
        // Follow the sampled rim. Leave a post at each front divider.
        if (side) {
          const left = start + border, right = start + span - border;
          if (right - left < 2 || limit(right) - top < bottom + 2) continue;
          let lo = left, hi = right;
          if (limit(lo) - top < bottom + 2) {
            for (let k = 0; k < 24; k++) {
              const mid = (lo + hi) / 2;
              if (limit(mid) - top < bottom + 2) lo = mid;
              else hi = mid;
            }
            lo = hi;
          }
          if (right - lo < 2) continue;
          const rim = p.side.filter(([y]) => y > lo + 0.001 && y < right - 0.001)
            .map(([y]): Point => [y,limit(y)-top]);
          cutOutline([[lo,bottom],[right,bottom],[right,limit(right)-top],
            ...rim,[lo,limit(lo)-top]]);
        } else {
          const end = (divider ? limit(0) : notchZ) - top;
          for (const bay of p.bays) {
            const left = Math.max(start, bay.x - bay.width/2) + border;
            const right = Math.min(start + span, bay.x + bay.width/2) - border;
            if (right-left >= 2 && end >= bottom + 2)
              cutOutline([[left,bottom],[right,bottom],[right,end],[left,end]]);
          }
        }
        continue;
      }
      for (let row = 0; ; row++) {
        const z = bottom + b + row * rowPitch;
        if (z + b + top > (side ? height : limit(0))) break;
        const n = Math.floor((span - 2 * border - 2 * a) / pitch) + 1 - (stagger ? row % 2 : 0);
        for (let i = 0; i < n; i++) {
          const u = start + span / 2 + (i - (n - 1) / 2) * pitch;
          if (z + b + top > limit(u - a)) continue;
          if (!divider && !side && notchZ < front && z + b + top > notchZ &&
              openings.some(o => Math.abs(o.x - u) < o.width / 2 + a + border)) continue;
          if (pattern === 2) {
            for (const offset of starts) cutters.push(makeCylinder(a, length,
              side ? [offset,u,z] : [u,offset,z], side ? [1,0,0] : [0,-1,0]));
          } else {
            cutOutline(cellOutline(pattern, a, b, (i + row) % 2 === 1)
              .map(([x,y]) => [x + u, y + z]));
          }
        }
      }
    }
    return cutters.length ? part.cut(makeCompound(cutters) as Shape3D) as Shape3D : part;
  }
  body = perforate(body);
  const cap = p.dividerMode ? Math.min(height, base + Math.max(2,p.dividerHeight)) : height;
  const endGap = p.dividerGap;
  for (const side of [true,false]) {
    const count = side ? p.columns : p.gridRows;
    for (let i=1; i<count; i++) {
      const at = side ? p.bays[i-1].x + (p.bays[i-1].width + wall)/2 : wall/2 + i*(innerDepth+wall)/count;
      // Leave space behind lengthwise dividers for the quarter-turn flanges.
      const rearGap = p.clip ? Math.max(4, endGap) : endGap;
      const slab = makeBaseBox(side ? wall : innerWidth-2*endGap, side ? innerDepth-endGap-rearGap : wall, cap)
        .translate([side ? at : 0, side ? wall+(innerDepth+endGap-rearGap)/2 : at, 0]);
      let partition = slab.intersect(shell) as Shape3D;
      if (p.dividerStyle) partition = perforate(partition,{side,at,cap});
      body = body.fuse(partition) as Shape3D;
    }
  }

  // A 4 mm wide tab has 13 mm of vertical space in a nominal 5 x 15 slot.
  // Taper from a 6.2 mm root to a 5 mm neck, with a 6 mm drop behind the board.
  const { gap, reach } = p;
  const hook: Point[] = [[-1, 0], [gap - 0.3, 0], [gap, -0.3], [gap, -5.3],
    [gap + 0.7, -6], [reach - 0.7, -6], [reach, -5.3], [reach, 4],
    [reach - 1, 5], [3, 5], [0, 6.2], [-1, 6.2]];
  const clips: Shape3D[] = [];
  for (let r = 0; r < p.rows; r++) {
    for (let i = 0; i < p.count; i++) {
      const x = (i - (p.count - 1) / 2) * p.spacing;
      const z = height - 12 - r * 40;
      if (p.clip) {
        // Quarter-turn fastener. The flange sits inside the bin, the bar behind the board.
        const slot = draw([-2.65,-5]).lineTo([-2.65,5]).threePointsArcTo([2.65,5],[0,7.65])
          .lineTo([2.65,-5]).threePointsArcTo([-2.65,-5],[0,-7.65]).close()
          .sketchOnPlane("XZ").extrude(p.back + 2).translate([x,depth+1,z]);
        body = body.cut(slot as Shape3D) as Shape3D;
        const shaft = p.back + p.board + 0.6;
        const clip = makeCylinder(9,3).fuse(makeCylinder(2.15,shaft+3.1))
          .fuse(makeBaseBox(4.2,10,3).translate([0,0,shaft+3]))
          .fuse(makeCylinder(2.1,3,[0,5,shaft+3]))
          .fuse(makeCylinder(2.1,3,[0,-5,shaft+3]));
        clips.push(clip.translate([(i-(p.count-1)/2)*21,-12-r*21,0]) as Shape3D);
        continue;
      }
      const tab = p.hookStyle === 1 ? makeRoundedHook(params, 1).translate([x, depth, z])
        : prism(hook, "YZ", 4).translate([x - 2, depth, z]);
      body = body.fuse(tab) as Shape3D;
    }
  }
  if (clips.length) {
    return (makeCompound([body,...clips]) as Shape3D).translate([0,(p.rows*21-depth)/2,0]);
  }
  return body.translate([0, -(depth + reach) / 2, 0]);
}
