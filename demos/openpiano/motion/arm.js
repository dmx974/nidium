// Adapted from qiao/openpiano (fd63b7a). MIT, see ../licenses/OpenPiano.txt.
import { BufferGeometry, BufferAttribute, Quaternion, Vector3, CatmullRomCurve3, LatheGeometry, Vector2 } from "../vendor/geometry.js";
import { ease, pulse } from "./action.js";
const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const radians = 2 * Math.PI;
class Fabric extends BufferGeometry {
  rows;
  around;
  attr;
  profile;
  point = V();
  tangent = V();
  lat = V();
  depth = V();
  constructor(rows, around, shape) {
    super();
    this.rows = rows;
    this.around = around;
    this.attr = new BufferAttribute(new Float32Array(rows * around * 3), 3);
    this.setAttribute("position", this.attr);
    this.profile = new Float32Array(rows * around * 2);
    const tri = [];
    const cloth = new Float32Array(rows * around * 3);
    for (let r = 0; r < rows; r++) {
      const t = r / (rows - 1);
      for (let j = 0; j < around; j++) {
        const angle = j / around * radians;
        const ca = Math.cos(angle);
        const sa = Math.sin(angle);
        const idx = r * around + j;
        cloth[idx * 3] = ca;
        cloth[idx * 3 + 1] = sa;
        cloth[idx * 3 + 2] = t;
        // Cross-section folds depend only on grid coordinates, never on score time.
        const [w, h] = shape(t, angle);
        this.profile[idx * 2] = ca * w;
        this.profile[idx * 2 + 1] = sa * h;
        if (r === rows - 1) continue;
        const a = idx;
        const b = r * around + (j + 1) % around;
        tri.push(a, b, a + around, b, b + around, a + around);
      }
    }
    this.setAttribute("aCloth", new BufferAttribute(cloth, 3));
    this.setIndex(tri);
  }
  surface(curve) {
    const pos = this.attr.array;
    const profile = this.profile;
    const { point, tangent, lat, depth, rows, around } = this;
    for (let i = 0; i < rows; i++) {
      const t = i / (rows - 1);
      curve.getPoint(t, point);
      curve.getTangent(t, tangent);
      lat.set(1, 0, 0).addScaledVector(tangent, -tangent.x).normalize();
      depth.crossVectors(tangent, lat);
      const px = point.x, py = point.y, pz = point.z;
      const lx = lat.x, ly = lat.y, lz = lat.z;
      const dx = depth.x, dy = depth.y, dz = depth.z;
      const rowBase = i * around;
      for (let j = 0; j < around; j++) {
        const idx = rowBase + j;
        const u = profile[idx * 2];
        const v = profile[idx * 2 + 1];
        const out = idx * 3;
        pos[out] = px + u * lx + v * dx;
        pos[out + 1] = py + u * ly + v * dy;
        pos[out + 2] = pz + u * lz + v * dz;
      }
    }
    this.attr.needsUpdate = true;
    this.computeVertexNormals();
  }
}
function folds(t, a) {
  const cuff = ease((t - 9e-3) * 17);
  const inner = pulse(t, 0.119, 0.043);
  const f = pulse(t, 0.51, 0.18);
  const warp = 2.43 * Math.cos(a + 0.7) + 1.23 * Math.sin(a * 3 + 5 * t);
  const pleat = 1.8 * Math.sin(a * 9 + t * 7) + 1.8 * Math.sin(a * 6 - 4 * t);
  const natural = Math.sin(t * 62 + warp) + 0.38 * Math.sin(t * 98 + 4 * a + warp);
  const cloth = cuff * ((3.1 + 3.9 * f) * natural + pleat * (1.35 + inner)) * (0.66 + 0.31 * Math.cos(2 * a + 1.9 * t));
  const radius = (35 + cuff * 15 + 8 * ease(t * 2.07) + 19 * ease((t - 0.52) * 2.7) - inner * 1.6 + cloth) * (1 - 0.93 * ease((t - 0.78) / 0.22));
  return [radius, radius * (0.92 + 0.16 * ease(t * 1.9))];
}
function cuffShape(t, a, side) {
  const lip = pulse(t, 0.061, 0.046) + pulse(t, 0.942, 0.038);
  const hem = 1 - ease(Math.min(t, 1 - t) * 34);
  const flap = Math.cos(a) * side > 0.75 ? ease((Math.sin(a) - 0.46) * 14) : 0;
  const radius = 41.1 + 4.65 * t + 0.84 * lip - 5.45 * hem + 1.35 * flap + Math.cos(5 * a - 3.4 * t) * 0.82 + Math.sin(8 * a + 1.8 * t) * 0.48;
  return [radius, radius * (0.837 + 0.061 * t)];
}
export function arm(side, add) {
  const shirt = new Fabric(58, 36, folds);
  const cuffRows = 25, cuffAround = 42;
  const cuff = new Fabric(cuffRows, cuffAround, (t, a) => cuffShape(t, a, side));
  const button = new LatheGeometry([[0, 0], [4.7, 0], [5.3, 0.38], [5.45, 1.29], [4.89, 2.02], [3.7, 1.44], [0, 1.19]].map(([r, y]) => new Vector2(r, y)), 32);
  const stud = add(button, "brass");
  add(shirt, "velvet", true);
  add(cuff, "linen", true);
  const bones = new Float32Array(17 * 8);
  const rotation = new Quaternion();
  const translation = new Quaternion();
  // Pre-allocate spline control points and scratch vectors to avoid per-frame GC churn.
  const wrist = V();
  const elbow = V();
  const z = V();
  const shirtPts = Array.from({ length: 7 }, () => V());
  const shirtCurve = new CatmullRomCurve3(shirtPts);
  const cuffPts = Array.from({ length: 4 }, () => V());
  const cuffCurve = new CatmullRomCurve3(cuffPts);
  const buttonNormal = V();
  const buttonUp = V(0, 1, 0);
  const cuffOffsets = [39, 59, 79, 99];
  // Exact placket location: midpoint row (t = 0.5) and angle matching 4/84 (right) or 38/84 (left).
  const buttonVertex = Math.round(0.5 * (cuffRows - 1)) * cuffAround + Math.round(cuffAround * (side > 0 ? 2 / 42 : 19 / 42));
  return (joints, shoulder) => {
    // Each rigid bone transform is a dual quaternion. Blending these keeps
    // the flesh at the base of a bent finger from collapsing into the joint.
    for (const [i, bone] of joints.bones.entries()) {
      const e = bone.elements;
      rotation.setFromRotationMatrix(bone).toArray(bones, i * 8);
      translation.set(e[12] / 2, e[13] / 2, e[14] / 2, 0).multiply(rotation);
      translation.toArray(bones, i * 8 + 4);
    }
    wrist.copy(joints.origin);
    elbow.copy(joints.elbow);
    wrist.x *= side;
    elbow.x *= side;
    z.subVectors(elbow, wrist).normalize();
    shirtPts[0].copy(wrist).addScaledVector(z, 85);
    shirtPts[1].lerpVectors(shirtPts[0], elbow, 0.4);
    shirtPts[2].lerpVectors(elbow, wrist, 0.21);
    shirtPts[3].lerpVectors(elbow, shoulder, 0.13).set(shirtPts[3].x + 5 * side, shirtPts[3].y, shirtPts[3].z + 6);
    shirtPts[4].lerpVectors(elbow, shoulder, 0.57).set(shirtPts[4].x + 6 * side, shirtPts[4].y, shirtPts[4].z + 5);
    shirtPts[5].set(shoulder.x + 7 * side, shoulder.y - 9, shoulder.z + 2);
    shirtPts[6].set(shoulder.x - 44 * side, shoulder.y + 37, shoulder.z + 16);
    shirt.surface(shirtCurve);
    for (let k = 0; k < 4; k++) {
      cuffPts[k].copy(wrist).addScaledVector(z, cuffOffsets[k]);
    }
    cuff.surface(cuffCurve);
    // Mount the button directly on the placket, including its twist and
    // the local slope of the cloth as the forearm moves.
    buttonNormal.fromBufferAttribute(cuff.attributes.normal, buttonVertex);
    stud.position.fromBufferAttribute(cuff.attributes.position, buttonVertex).addScaledVector(buttonNormal, -0.33);
    stud.quaternion.setFromUnitVectors(buttonUp, buttonNormal);
    return bones;
  };
}
