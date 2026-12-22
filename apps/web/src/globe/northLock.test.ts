import { Cartesian3, Math as CMath, Matrix3, Quaternion } from 'cesium';
import { describe, expect, it } from 'vitest';
import { headingAt } from './northLock';

const at = Cartesian3.fromDegrees(-112, 33);
const up = Cartesian3.normalize(at, new Cartesian3());
const east = Cartesian3.normalize(
  Cartesian3.cross(Cartesian3.UNIT_Z, up, new Cartesian3()),
  new Cartesian3(),
);
const spin = (v: Cartesian3, deg: number) =>
  Matrix3.multiplyByVector(
    Matrix3.fromQuaternion(Quaternion.fromAxisAngle(up, CMath.toRadians(deg))),
    v,
    new Cartesian3(),
  );

describe('headingAt', () => {
  it('is 0 with north up, and measures the turn clockwise', () => {
    expect(headingAt(at, east)).toBeCloseTo(0);
    for (const deg of [14, -30, 120])
      expect(CMath.toDegrees(headingAt(at, spin(east, -deg))!)).toBeCloseTo(deg);
  });
  it('gives up next to the poles', () => {
    expect(headingAt(Cartesian3.fromDegrees(0, 88), east)).toBeUndefined();
  });
});
