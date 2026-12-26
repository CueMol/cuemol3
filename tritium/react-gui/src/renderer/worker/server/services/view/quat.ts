/**
 * @file worker/server/services/view/quat.ts
 * @description The view rotation as numbers: quaternions and CueMol's
 * rotation matrix, for code that states a camera in another program's terms.
 *
 * Pure. A quaternion is `[a, x, y, z]` with `a` the scalar part, the order
 * `set_view` takes. A matrix is `[row][col]` and is the one
 * `LQuat::toRotMatrix` gives, the transpose of the textbook matrix: its rows
 * are the screen's x, y and z axes in the scene's coordinates.
 */

/** A quaternion in CueMol's order: `a` the scalar part. */
export type Quat = [number, number, number, number]

/** CueMol's rotation matrix for `q` (`LQuat::toRotMatrix`), as [row][col]. */
export function quatToMatrix(q: Quat): number[][] {
  const [a, x, y, z] = q
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y + z * a), 2 * (z * x - y * a)],
    [2 * (x * y - z * a), 1 - 2 * (z * z + x * x), 2 * (y * z + x * a)],
    [2 * (z * x + y * a), 2 * (y * z - x * a), 1 - 2 * (x * x + y * y)],
  ]
}

/** The unit quaternion whose `quatToMatrix` is `m` (Shepperd's method). */
export function matrixToQuat(m: readonly (readonly number[])[]): Quat {
  const tr = m[0][0] + m[1][1] + m[2][2]
  let q: Quat
  if (tr > 0) {
    const a = 0.5 * Math.sqrt(1 + tr)
    q = [a, (m[1][2] - m[2][1]) / (4 * a), (m[2][0] - m[0][2]) / (4 * a), (m[0][1] - m[1][0]) / (4 * a)]
  } else if (m[0][0] >= m[1][1] && m[0][0] >= m[2][2]) {
    const x = 0.5 * Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2])
    q = [(m[1][2] - m[2][1]) / (4 * x), x, (m[0][1] + m[1][0]) / (4 * x), (m[0][2] + m[2][0]) / (4 * x)]
  } else if (m[1][1] >= m[2][2]) {
    const y = 0.5 * Math.sqrt(1 - m[0][0] + m[1][1] - m[2][2])
    q = [(m[2][0] - m[0][2]) / (4 * y), (m[0][1] + m[1][0]) / (4 * y), y, (m[1][2] + m[2][1]) / (4 * y)]
  } else {
    const z = 0.5 * Math.sqrt(1 - m[0][0] - m[1][1] + m[2][2])
    q = [(m[0][1] - m[1][0]) / (4 * z), (m[0][2] + m[2][0]) / (4 * z), (m[1][2] + m[2][1]) / (4 * z), z]
  }
  const n = Math.hypot(...q) || 1
  return q.map((v) => v / n) as Quat
}

/** Hamilton product. */
export function quatMul(p: Quat, q: Quat): Quat {
  const [a1, b1, c1, d1] = p
  const [a2, b2, c2, d2] = q
  return [
    a1 * a2 - b1 * b2 - c1 * c2 - d1 * d2,
    a1 * b2 + b1 * a2 + c1 * d2 - d1 * c2,
    a1 * c2 - b1 * d2 + c1 * a2 + d1 * b2,
    a1 * d2 + b1 * c2 - c1 * b2 + d1 * a2,
  ]
}

/** The rotation by `deg` degrees about the unit axis `u`. */
export function quatAxisAngle(u: readonly [number, number, number], deg: number): Quat {
  const h = (deg * Math.PI) / 360
  const s = Math.sin(h)
  return [Math.cos(h), u[0] * s, u[1] * s, u[2] * s]
}
