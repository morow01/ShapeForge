import { draw, type Shape3D } from "replicad";

/** Cap prints face down. Two cantilevers grip the straight sides of the slot. */
export function makeSkadisPlug({ boardThickness = 5, gripWidth = 5.3, capThickness = 1.2 }: Record<string, number>) {
  const z = capThickness;
  const shoulder = z + boardThickness;
  const lip = gripWidth / 2;
  let plug = draw([-4, -5]).lineTo([-4, 5])
    .threePointsArcTo([4, 5], [0, 9]).lineTo([4, -5])
    .threePointsArcTo([-4, -5], [0, -9]).close()
    .sketchOnPlane("XY").extrude(z) as Shape3D;

  // 4.6 mm neck, 0.9 mm wall. Ramp both ways for insertion and removal.
  for (const sign of [-1, 1]) {
    const tab = draw([sign * 1.4, z - 0.2])
      .lineTo([sign * 2.3, z - 0.2])
      .lineTo([sign * 2.3, shoulder - 0.2])
      .lineTo([sign * lip, shoulder + 0.4])
      .lineTo([sign * 2, shoulder + 1.3])
      .lineTo([sign * 1.4, shoulder + 1.3])
      .close().sketchOnPlane("XZ").extrude(9).translate([0, 4.5, 0]) as Shape3D;
    plug = plug.fuse(tab) as Shape3D;
  }
  return plug;
}
