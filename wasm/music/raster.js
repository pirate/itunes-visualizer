/** Binary coverage for the CoreGraphics paths issued by Music. */
export function rasterEllipse(rect, width, height, writeSpan) {
  const [left, bottom, w, h] = rect, rx = Math.abs(w / 2), ry = Math.abs(h / 2);
  if (!rx || !ry) return;
  const cx = left + w / 2, cy = bottom + h / 2;
  const firstY = Math.max(0, Math.floor(cy - ry)), lastY = Math.min(height, Math.ceil(cy + ry));
  if (cx + rx <= 0 || cx - rx >= width || firstY >= lastY) return;
  // A pixel is covered when its square intersects the filled ellipse. Find
  // the closest Y in each pixel row, then its exact horizontal intersection.
  // This preserves Quartz's binary coverage without visiting unrelated pixels
  // or constructing a Canvas path for each original waveform dot.
  for (let y = firstY; y < lastY; y++) {
    const distance = Math.max(y - cy, 0, cy - y - 1) / ry;
    if (distance >= 1) continue;
    const extent = rx * Math.sqrt(1 - distance * distance);
    const firstX = Math.max(0, Math.floor(cx - extent)), lastX = Math.min(width, Math.ceil(cx + extent));
    if (firstX < lastX) writeSpan(height - y - 1, firstX, lastX);
  }
}

export function rasterCoverage(subpaths, width, height, strokeWidth, cap = 'butt', join = 'miter', miterLimit = 10) {
  const pixels = new Set();
  const pixel = (x, y) => { if (x >= 0 && y >= 0 && x < width && y < height) pixels.add((height - y - 1) * width + x); };
  const clip = (polygon, axis, limit, sign) => {
    const output = [];
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length];
      const insideA = (a[axis] - limit) * sign >= 0, insideB = (b[axis] - limit) * sign >= 0;
      if (insideA) output.push(a);
      if (insideA !== insideB) {
        const t = (limit - a[axis]) / (b[axis] - a[axis]);
        output.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      }
    }
    return output;
  };
  const polygon = points => {
    if (points.length < 3) return;
    const left = Math.max(0, Math.floor(Math.min(...points.map(point => point[0]))));
    const right = Math.min(width, Math.ceil(Math.max(...points.map(point => point[0]))));
    const bottom = Math.max(0, Math.floor(Math.min(...points.map(point => point[1]))));
    const top = Math.min(height, Math.ceil(Math.max(...points.map(point => point[1]))));
    if (points.length === 4 && points.every((point, i) => point[0] === points[(i + 1) % 4][0] || point[1] === points[(i + 1) % 4][1])) {
      // Rectangular clears/fills are common whole-frame operations. Their
      // coverage is exactly the clipped integer extent; avoid allocating four
      // clipped polygons for every pixel of an already rectangular region.
      for (let y = bottom; y < top; y++) for (let x = left; x < right; x++) pixel(x, y);
      return;
    }
    for (let y = bottom; y < top; y++) {
      // A diagonal stroke can span the whole image while crossing only a few
      // pixels per row. Clip its strip once and visit just those candidates.
      const row = clip(clip(points, 1, y, 1), 1, y + 1, -1);
      if (row.length < 3) continue;
      let xMin = right, xMax = left;
      for (const point of row) {
        xMin = Math.min(xMin, point[0]);
        xMax = Math.max(xMax, point[0]);
      }
      const first = Math.max(left, Math.floor(xMin)), end = Math.min(right, Math.ceil(xMax));
      for (let x = first; x < end; x++) {
        const area = clip(clip(row, 0, x, 1), 0, x + 1, -1);
        let sum = 0;
        // Translate to the pixel before computing its intersection area.
        for (let i = 0; i < area.length; i++) {
          const a = area[i], b = area[(i + 1) % area.length];
          sum += (a[0] - x) * (b[1] - y) - (a[1] - y) * (b[0] - x);
        }
        if (Math.abs(sum) > 1e-12) pixel(x, y);
      }
    }
  };
  const thinLine = (a, b) => {
    // Quartz's aliased thin-line path samples the line at dominant-axis pixel centers.
    // Axis-aligned segments retain half-open end coverage, matching native
    // CGContextStrokeLineSegments/CGContextStrokePath, including fractional ends.
    if (a[0] === b[0]) {
      for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1]))); y < Math.min(height, Math.ceil(Math.max(a[1], b[1]))); y++) pixel(Math.floor(a[0]), y);
      return;
    }
    if (a[1] === b[1]) {
      for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0]))); x < Math.min(width, Math.ceil(Math.max(a[0], b[0]))); x++) pixel(x, Math.floor(a[1]));
      return;
    }
    const dx = b[0] - a[0], dy = b[1] - a[1];
    if (Math.abs(dx) >= Math.abs(dy)) {
      for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0]))); x <= Math.min(width - 1, Math.floor(Math.max(a[0], b[0]))); x++) pixel(x, Math.floor(a[1] + (x + 0.5 - a[0]) * dy / dx));
    } else {
      for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1]))); y <= Math.min(height - 1, Math.floor(Math.max(a[1], b[1]))); y++) pixel(Math.floor(a[0] + (y + 0.5 - a[1]) * dx / dy), y);
    }
  };
  for (const path of subpaths) {
    const points = path.points;
    if (strokeWidth === null) { polygon(points); continue; }
    const count = path.closed ? points.length : points.length - 1, segments = [];
    for (let index = 0; index < count; index++) {
      const a = points[index], b = points[(index + 1) % points.length];
      if (strokeWidth <= 1 && cap === 'butt') { thinLine(a, b); continue; }
      const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
      if (!length) continue;
      const half = Math.max(1, strokeWidth) / 2, direction = [dx / length, dy / length], normal = [-dy / length * half, dx / length * half];
      let start = a, end = b;
      if (cap === 'square' && !path.closed) {
        if (index === 0) start = [a[0] - direction[0] * half, a[1] - direction[1] * half];
        if (index === count - 1) end = [b[0] + direction[0] * half, b[1] + direction[1] * half];
      }
      polygon([[start[0] + normal[0], start[1] + normal[1]], [end[0] + normal[0], end[1] + normal[1]], [end[0] - normal[0], end[1] - normal[1]], [start[0] - normal[0], start[1] - normal[1]]]);
      segments.push({ a, b, normal, direction, half });
    }
    const joinCount = path.closed ? segments.length : segments.length - 1;
    for (let index = 0; index < joinCount; index++) {
      const a = segments[index], b = segments[(index + 1) % segments.length], center = a.b;
      const cross = a.direction[0] * b.direction[1] - a.direction[1] * b.direction[0];
      if (Math.abs(cross) < 1e-12) continue;
      const sign = cross > 0 ? -1 : 1;
      const p = [center[0] + sign * a.normal[0], center[1] + sign * a.normal[1]], q = [center[0] + sign * b.normal[0], center[1] + sign * b.normal[1]];
      const t = ((q[0] - p[0]) * b.direction[1] - (q[1] - p[1]) * b.direction[0]) / cross;
      const tip = [p[0] + t * a.direction[0], p[1] + t * a.direction[1]];
      if (join === 'miter' && Math.hypot(tip[0] - center[0], tip[1] - center[1]) <= a.half * miterLimit) polygon([center, p, tip, q]);
      else if (join === 'bevel' || join === 'miter') polygon([center, p, q]);
      else throw new Error('Aliased round path joins require circular coverage');
    }
    if (cap === 'round' && segments.length) throw new Error('Aliased round path caps require circular coverage');
  }
  return pixels;
}
