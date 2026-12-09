const TAU = Math.PI * 2;
const DEFAULT_VIEW = { yaw: -.45, pitch: .29, zoom: 1 };
const COLORS = {
  steel: [127, 147, 176],
  dark: [52, 65, 87],
  bevel: [187, 199, 222],
  charcoal: [29, 37, 54],
  pane: [83, 106, 170],
  light: [167, 193, 255],
  white: [211, 226, 255],
};

function polygon(faces, vertices, material = 'steel') {
  faces.push({ vertices, material });
}

function prism(faces, edge, bands, spin = 0, offset = [0, 0, 0]) {
  const loops = bands.map(([radius, elevation]) =>
    Array.from({ length: edge }, (_, index) => {
      const angle = spin + index * TAU / edge;
      return [
        offset[0] + Math.cos(angle) * radius,
        offset[1] + elevation,
        offset[2] + Math.sin(angle) * radius,
      ];
    }));
  polygon(faces, loops[0], 'dark');
  for (let layer = 0; layer < bands.length - 1; layer++) {
    const material = bands[layer][2];
    for (let index = 0; index < edge; index++) {
      const next = (index + 1) % edge;
      polygon(faces, [loops[layer][index], loops[layer + 1][index], loops[layer + 1][next], loops[layer][next]], material);
    }
  }
  polygon(faces, [...loops.at(-1)].reverse(), 'bevel');
}

function ring(faces, options) {
  const { count, sections = 3, angle = 0, gap = .09, inner, outer, y, depth, material } = options;
  for (let sector = 0; sector < count; sector++) {
    const left = angle + sector * TAU / count + gap / 2;
    const right = angle + (sector + 1) * TAU / count - gap / 2;
    for (let section = 0; section < sections; section++) {
      const start = left + (right - left) * section / sections;
      const end = left + (right - left) * (section + 1) / sections;
      const point = (r, a, up) => [Math.cos(a) * r, y + up * depth, Math.sin(a) * r];
      const low = [point(inner, start, 0), point(outer, start, 0), point(outer, end, 0), point(inner, end, 0)];
      const high = [point(inner, start, 1), point(outer, start, 1), point(outer, end, 1), point(inner, end, 1)];
      polygon(faces, high, material);
      polygon(faces, [...low].reverse(), 'charcoal');
      polygon(faces, [low[1], low[2], high[2], high[1]], 'dark');
      polygon(faces, [low[3], low[0], high[0], high[3]], 'dark');
      if (section === 0) polygon(faces, [low[0], low[1], high[1], high[0]], 'bevel');
      if (section === sections - 1) polygon(faces, [low[2], low[3], high[3], high[2]], 'bevel');
    }
  }
}

function antenna(faces, angle) {
  const turn = ([x, y, z]) => [x * Math.cos(angle) + z * Math.sin(angle), y, z * Math.cos(angle) - x * Math.sin(angle)];
  const blade = [
    [.26, -.8, -.07], [.76, -.6, -.08], [1.01, .22, -.055], [.68, .71, -.065], [.47, .28, -.075],
    [.26, -.8, .07], [.76, -.6, .08], [1.01, .22, .055], [.68, .71, .065], [.47, .28, .075],
  ];
  const polygons = [
    [[0, 1, 2, 3, 4], 'dark'], [[9, 8, 7, 6, 5], 'steel'], [[1, 0, 5, 6], 'charcoal'],
    [[2, 1, 6, 7], 'pane'], [[3, 2, 7, 8], 'bevel'], [[4, 3, 8, 9], 'bevel'], [[0, 4, 9, 5], 'dark'],
  ];
  for (const [indices, material] of polygons) polygon(faces, indices.map(index => turn(blade[index])), material);
}

function geometry() {
  const pedestal = [];
  const core = [];
  const orbit = [];
  prism(pedestal, 8, [[1.14, -1.32, 'charcoal'], [1.21, -1.29, 'dark'], [1.21, -1.19, 'steel'], [1.13, -1.16, 'dark'], [1.03, -1.16]], TAU / 16);
  prism(pedestal, 8, [[.61, -1.17, 'dark'], [.58, -1.10, 'bevel'], [.48, -1.08]], TAU / 16);
  ring(pedestal, { count: 8, sections: 1, angle: TAU / 16, gap: .22, inner: .77, outer: 1.06, y: -1.16, depth: .018, material: 'pane' });
  ring(pedestal, { count: 8, sections: 1, gap: .48, inner: .92, outer: 1.02, y: -1.14, depth: .011, material: 'light' });

  prism(core, 6, [[.035, -.96, 'bevel'], [.23, -.75, 'dark'], [.35, -.48, 'steel'], [.36, -.16, 'bevel'], [.29, -.09, 'pane'], [.29, .045, 'light'], [.34, .13, 'dark'], [.36, .44, 'steel'], [.25, .75, 'bevel'], [.055, 1.02, 'bevel'], [.03, 1.05]], TAU / 12);
  prism(core, 6, [[.045, 1.07, 'pane'], [.075, 1.09, 'light'], [.009, 1.22]], TAU / 12);
  for (let index = 0; index < 3; index++) antenna(core, index * TAU / 3);

  ring(orbit, { count: 6, sections: 4, gap: .2, inner: 1.12, outer: 1.24, y: -.027, depth: .054, material: 'steel' });
  ring(orbit, { count: 6, sections: 2, gap: .48, inner: 1.23, outer: 1.31, y: -.01, depth: .031, material: 'pane' });
  ring(orbit, { count: 6, sections: 2, gap: .62, inner: 1.268, outer: 1.307, y: .024, depth: .006, material: 'white' });
  return { pedestal, core, orbit };
}

function rotateX([x, y, z], angle) {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return [x, y * cosine - z * sine, y * sine + z * cosine];
}

function rotateY([x, y, z], angle) {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return [x * cosine + z * sine, y, z * cosine - x * sine];
}

function rotateZ([x, y, z], angle) {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return [x * cosine - y * sine, x * sine + y * cosine, z];
}

function panelShade(vertices, material) {
  if (material === 'light' || material === 'white') return 1.08;
  const [a, b, c] = vertices;
  const AB = b.map((coordinate, index) => coordinate - a[index]);
  const AC = c.map((coordinate, index) => coordinate - a[index]);
  const normal = [AB[1] * AC[2] - AB[2] * AC[1], AB[2] * AC[0] - AB[0] * AC[2], AB[0] * AC[1] - AB[1] * AC[0]];
  const facing = Math.abs((-.43 * normal[0] + .73 * normal[1] + .54 * normal[2]) / (Math.hypot(...normal) || 1));
  return .54 + facing * .62;
}

function swatch(material, multiplier) {
  return `rgb(${COLORS[material].map(channel => Math.min(255, Math.round(channel * multiplier))).join(',')})`;
}

function clamp(value, lower, upper) {
  return Math.min(upper, Math.max(lower, value));
}

export function mountScene(canvas) {
  const ctx = canvas?.getContext('2d');
  if (!ctx) return () => {};
  const model = geometry();
  const view = { ...DEFAULT_VIEW };
  const shown = { ...view };
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const interactions = new AbortController();
  let width = 0;
  let height = 0;
  let pointer = null;
  let frame = 0;
  let previous = 0;
  let simulated = 0;
  let disposed = false;
  let focused = false;

  function invalidate() {
    if (!frame && !disposed) frame = requestAnimationFrame(draw);
  }

  function draw(now) {
    frame = 0;
    if (disposed || !width || !height) return;
    const elapsed = previous ? Math.min((now - previous) / 1000, .05) : 0;
    previous = now;
    if (!motion.matches && !pointer && !focused) simulated += elapsed;

    const inertia = motion.matches ? 1 : 1 - Math.exp(-19 * elapsed);
    for (const key of Object.keys(shown)) shown[key] += (view[key] - shown[key]) * inertia;
    const t = simulated;
    const cx = width * .54;
    const cy = height * .48;
    const scale = Math.min(width * .29, height * .30) * shown.zoom;
    const yaw = shown.yaw + t * .16;
    const project = ([x, y, z]) => {
      const perspective = 6 / (6 - z);
      return [cx + x * scale * perspective, cy - y * scale * perspective];
    };
    const camera = point => rotateX(rotateY(point, yaw), shown.pitch);
    const visible = [];

    function queue(faces, transform) {
      for (const face of faces) {
        const vertices = face.vertices.map(point => camera(transform(point)));
        visible.push({
          points: vertices.map(project),
          depth: vertices.reduce((sum, point) => sum + point[2], 0) / vertices.length,
          shade: panelShade(vertices, face.material),
          material: face.material,
        });
      }
    }

    ctx.clearRect(0, 0, width, height);
    const glow = ctx.createRadialGradient(cx, cy, 1, cx, cy, scale * 1.7);
    glow.addColorStop(0, '#9eb6ff37');
    glow.addColorStop(.55, '#5071b82e');
    glow.addColorStop(1, '#5071b800');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    const base = project(camera([0, -1.35, 0]));
    ctx.save();
    ctx.translate(base[0], base[1]);
    ctx.scale(1, .27);
    const shadow = ctx.createRadialGradient(0, 0, 1, 0, 0, scale * 1.61);
    shadow.addColorStop(0, '#030509e5');
    shadow.addColorStop(.68, '#0305097a');
    shadow.addColorStop(1, '#03050900');
    ctx.fillStyle = shadow;
    ctx.fillRect(-scale * 2, -scale * 2, scale * 4, scale * 4);
    ctx.restore();

    queue(model.pedestal, point => point);
    queue(model.core, ([x, y, z]) => [x, y + Math.sin(t * 1.35) * .065, z]);
    queue(model.orbit, point => rotateZ(rotateX(rotateY(point, -t * .27), -.29 + Math.cos(t * .7) * .10), .39));
    visible.sort((a, b) => a.depth - b.depth);

    for (const face of visible) {
      const [first, ...others] = face.points;
      ctx.beginPath();
      ctx.moveTo(...first);
      for (const point of others) ctx.lineTo(...point);
      ctx.closePath();
      const minY = Math.min(...face.points.map(point => point[1]));
      const maxY = Math.max(...face.points.map(point => point[1]));
      const gradient = ctx.createLinearGradient(0, minY, 0, Math.max(minY + .2, maxY));
      gradient.addColorStop(0, swatch(face.material, face.shade * 1.18));
      gradient.addColorStop(.55, swatch(face.material, face.shade));
      gradient.addColorStop(1, swatch(face.material, face.shade * .76));
      ctx.fillStyle = gradient;
      ctx.fill();
      ctx.strokeStyle = face.material === 'light' || face.material === 'white' ? '#b9c9ffaf' : '#0a101c8f';
      ctx.lineWidth = face.material === 'light' || face.material === 'white' ? .85 : .62;
      ctx.stroke();
    }

    ctx.save();
    ctx.translate(base[0], base[1]);
    ctx.strokeStyle = '#9bade966';
    ctx.setLineDash([2, 5]);
    ctx.beginPath();
    ctx.ellipse(0, 0, scale * 1.48, scale * .31, 0, .12, Math.PI - .12);
    ctx.stroke();
    ctx.restore();

    if (!motion.matches && (!document.hidden || pointer)) invalidate();
  }

  const observer = new ResizeObserver(entries => {
    const rect = entries[0].contentRect;
    width = rect.width;
    height = rect.height;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(width * pixelRatio));
    canvas.height = Math.max(1, Math.round(height * pixelRatio));
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    invalidate();
  });
  observer.observe(canvas);

  const listen = (target, type, listener, options = {}) => {
    target.addEventListener(type, listener, { ...options, signal: interactions.signal });
  };
  const reset = () => {
    Object.assign(view, DEFAULT_VIEW);
    simulated = 0;
    invalidate();
  };
  listen(canvas, 'pointerdown', event => {
    if (event.button !== 0 || pointer) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
    invalidate();
  });
  listen(canvas, 'pointermove', event => {
    if (pointer?.id !== event.pointerId) return;
    view.yaw += (event.clientX - pointer.x) * .012;
    view.pitch = clamp(view.pitch + (event.clientY - pointer.y) * .009, -1, 1.25);
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    invalidate();
  });
  listen(canvas, 'lostpointercapture', event => {
    if (pointer?.id === event.pointerId) pointer = null;
    invalidate();
  });
  listen(canvas, 'wheel', event => {
    event.preventDefault();
    view.zoom = clamp(view.zoom * Math.exp(-event.deltaY * .0014), .65, 1.5);
    invalidate();
  }, { passive: false });
  listen(canvas, 'dblclick', reset);
  listen(canvas, 'focus', () => { focused = true; });
  listen(canvas, 'blur', () => { focused = false; invalidate(); });
  listen(canvas, 'keydown', event => {
    switch (event.key) {
      case 'ArrowLeft': view.yaw -= .15; break;
      case 'ArrowRight': view.yaw += .15; break;
      case 'ArrowUp': view.pitch = clamp(view.pitch - .1, -1, 1.25); break;
      case 'ArrowDown': view.pitch = clamp(view.pitch + .1, -1, 1.25); break;
      case '+': case '=': view.zoom = clamp(view.zoom + .08, .65, 1.5); break;
      case '-': view.zoom = clamp(view.zoom - .08, .65, 1.5); break;
      case 'Home': reset(); break;
      default: return;
    }
    event.preventDefault();
    invalidate();
  });
  listen(motion, 'change', invalidate);
  listen(document, 'visibilitychange', () => { if (!document.hidden) invalidate(); });

  return () => {
    disposed = true;
    interactions.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
}
