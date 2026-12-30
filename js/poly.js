// 几何判定：点是否在多边形 / 城市范围内（坐标 [lng, lat]，GCJ02）
window.pointInPolygon = function (point, ring) {
  const x = point[0], y = point[1];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
};
window.pointInCity = function (point, city) {
  if (!city || !city.bounds) return false;
  for (const poly of city.bounds) {
    if (!poly || !poly.length) continue;
    const outer = poly[0];
    if (!window.pointInPolygon(point, outer)) continue;
    let inHole = false;
    for (let i = 1; i < poly.length; i++) {
      if (window.pointInPolygon(point, poly[i])) { inHole = true; break; }
    }
    if (!inHole) return true;
  }
  return false;
};
// 按经纬度查找所属城市（遍历 369 城，命中返回城市对象）
window.findCityAt = function (point) {
  const cities = window.CITIES_MAP;
  if (!cities) return null;
  for (const c of cities) {
    if (window.pointInCity(point, c)) return c;
  }
  return null;
};
