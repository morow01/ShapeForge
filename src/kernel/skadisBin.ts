import { draw, makeCylinder, makeBaseBox, makeCompound, type Shape3D } from "replicad";
import { binLayout, hookLayout } from "../geometry/skadisBin.ts";

type Point = [number, number];
function prism(points: Point[], plane: "YZ" | "XZ", length: number) {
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
  let body: Shape3D = outer;
  const notchWidth = p.compartment * 0.65;
  const notchZ = front - (front - base) * p.notch / 100;
  const centres = Array.from({ length: p.columns }, (_, i) =>
    (i - (p.columns - 1) / 2) * (p.compartment + wall));
  for (const x of centres) {
    const cavity = makeBaseBox(p.compartment, innerDepth, height)
      .translate([x, wall + innerDepth / 2, base]);
    body = body.cut(cavity) as Shape3D;
    if (p.notch) {
      body = body.cut(makeBaseBox(notchWidth, wall + 2, height)
        .translate([x, wall / 2, notchZ])) as Shape3D;
    }
  }

  if (p.pattern) {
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
      if (p.patternFaces === (side ? 1 : 2)) continue;
      const span = side ? innerDepth : innerWidth;
      const start = side ? wall : -innerWidth / 2;
      // Stop at the inner surface when dividers occupy the cavity.
      const starts = !side ? [wall + 1] : p.columns === 1
        ? [-width / 2 - 1] : [-width / 2 - 1, width / 2 - wall - 1];
      const length = (side && p.columns === 1 ? width : wall) + 2;
      const cutOutline = (points: Point[]) => {
        for (const offset of starts) {
          cutters.push(side ? prism(points, "YZ", length).translate([offset, 0, 0])
            : prism(points, "XZ", length).translate([0, offset, 0]));
        }
      };
      if (pattern === 12) {
        // Follow the sampled rim. Leave a post at each front divider.
        if (side) {
          const left = wall + border, right = wall + innerDepth - border;
          if (right - left < 2 || p.rimHeight(right) - top < bottom + 2) continue;
          let lo = left, hi = right;
          if (p.rimHeight(lo) - top < bottom + 2) {
            for (let k = 0; k < 24; k++) {
              const mid = (lo + hi) / 2;
              if (p.rimHeight(mid) - top < bottom + 2) lo = mid;
              else hi = mid;
            }
            lo = hi;
          }
          if (right - lo < 2) continue;
          const rim = p.side.filter(([y]) => y > lo + 0.001 && y < right - 0.001)
            .map(([y,z]): Point => [y,z-top]);
          cutOutline([[lo,bottom],[right,bottom],[right,p.rimHeight(right)-top],
            ...rim,[lo,p.rimHeight(lo)-top]]);
        } else {
          const half = p.compartment / 2 - border;
          const end = notchZ - top;
          if (half >= 1 && end >= bottom + 2) {
            for (const x of centres) cutOutline([[x-half,bottom],[x+half,bottom],[x+half,end],[x-half,end]]);
          }
        }
        continue;
      }
      for (let row = 0; ; row++) {
        const z = bottom + b + row * rowPitch;
        if (z + b + top > (side ? height : front)) break;
        const n = Math.floor((span - 2 * border - 2 * a) / pitch) + 1 - (stagger ? row % 2 : 0);
        for (let i = 0; i < n; i++) {
          const u = start + span / 2 + (i - (n - 1) / 2) * pitch;
          if (z + b + top > (side ? p.rimHeight(u - a) : front)) continue;
          if (!side && p.notch && z + b + top > notchZ &&
              centres.some(x => Math.abs(x - u) < notchWidth / 2 + a + border)) continue;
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
    if (cutters.length) body = body.cut(makeCompound(cutters) as Shape3D) as Shape3D;
  }

  // A 4 mm wide tab has 13 mm of vertical space in a nominal 5 x 15 slot.
  // Taper from a 6.2 mm root to a 5 mm neck, with a 6 mm drop behind the board.
  const { gap, reach } = p;
  const hook: Point[] = [[-1, 0], [gap - 0.3, 0], [gap, -0.3], [gap, -5.3],
    [gap + 0.7, -6], [reach - 0.7, -6], [reach, -5.3], [reach, 4],
    [reach - 1, 5], [3, 5], [0, 6.2], [-1, 6.2]];
  for (let r = 0; r < p.rows; r++) {
    for (let i = 0; i < p.count; i++) {
      const x = (i - (p.count - 1) / 2) * p.spacing;
      const z = height - 12 - r * 40;
      const tab = p.hookStyle === 1 ? makeRoundedHook(params, 1).translate([x, depth, z])
        : prism(hook, "YZ", 4).translate([x - 2, depth, z]);
      body = body.fuse(tab) as Shape3D;
    }
  }
  return body.translate([0, -(depth + reach) / 2, 0]);
}
