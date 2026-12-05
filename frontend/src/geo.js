// 地理投影：经纬度 → 3D 平面坐标（等距圆柱 + 纬度余弦修正，保持版图真实形状）
import * as THREE from "three";

export const GEO = {
  LON0: 120.15,
  LAT0: 29.15,
  SCALE: 6.0,
};

const COS = Math.cos((GEO.LAT0 * Math.PI) / 180);

export function project(lon, lat) {
  return [(lon - GEO.LON0) * COS * GEO.SCALE, -(lat - GEO.LAT0) * GEO.SCALE];
}

export function unproject(x, z) {
  return [x / (COS * GEO.SCALE) + GEO.LON0, -z / GEO.SCALE + GEO.LAT0];
}

/** 计算 geo.js 中所有环的投影包围盒，用于相机取景 */
export function geoBounds(geo) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const eat = (ring) => {
    for (const [lon, lat] of ring) {
      const [x, z] = project(lon, lat);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  };
  geo.cities.forEach((c) => c.rings.forEach(eat));
  geo.outline.forEach(eat);
  return { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, w: maxX - minX, h: maxZ - minZ };
}

/** 把一个经纬度环转成 THREE.Shape（形状平面为 XY，y 取 -z，之后 rotateX(-90°) 落到地面） */
export function ringToShape(ring) {
  const shape = new THREE.Shape();
  ring.forEach(([lon, lat], i) => {
    const [x, z] = project(lon, lat);
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  shape.closePath();
  return shape;
}

/** 环 → 平面点数组（用于 LineLoop） */
export function ringToPoints(ring, y = 0) {
  return ring.map(([lon, lat]) => {
    const [x, z] = project(lon, lat);
    return new THREE.Vector3(x, y, z);
  });
}

/** 环的投影面积（用于岛屿排序与拾取优先级） */
export function ringArea(ring) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, z1] = project(ring[i][0], ring[i][1]);
    const [x2, z2] = project(ring[(i + 1) % ring.length][0], ring[(i + 1) % ring.length][1]);
    s += x1 * z2 - x2 * z1;
  }
  return Math.abs(s) / 2;
}
