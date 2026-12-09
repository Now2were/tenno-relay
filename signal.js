export function mountSignal(canvas, surface) {
  const context = canvas.getContext('2d');
  if (!context) return () => {};
  const events = new AbortController();
  const cell = 12;
  const pointer = { x: .66, y: .52 };
  let frame = 0;

  function draw() {
    frame = 0;
    const width = canvas.width;
    const height = canvas.height;
    const x = Math.round(pointer.x * width / cell) * cell;
    const y = Math.round(pointer.y * height / cell) * cell;
    context.clearRect(0, 0, width, height);
    for (let column = 0; column < width; column += cell) {
      for (let row = 0; row < height; row += cell) {
        const horizontal = Math.abs(column - x) / cell;
        const vertical = Math.abs(row - y) / cell;
        const distance = horizontal + vertical;
        const seed = ((column / cell * 17 + row / cell * 37) % 29);
        const strength = Math.max(0, 1 - distance / 17);
        context.fillStyle = `rgba(182,140,251,${.11 + strength * .44})`;
        context.fillRect(column, row, 1, 1);
        if (strength > .12 && seed < 8) {
          context.fillStyle = `rgba(198,140,255,${strength * (.1 + seed * .083)})`;
          const length = Math.min(10, 2 + Math.floor(strength * (seed + 2)));
          context.fillRect(column, row, length, seed % 3 + 1);
        }
      }
    }

    context.fillStyle = '#b88eff46';
    context.fillRect(0, y, width, 1);
    context.fillRect(x, 0, 1, height);
    context.fillStyle = '#d7afffb0';
    for (const offset of [-36, -24, 24, 36]) {
      context.fillRect(x + offset, y, 4, 1);
      context.fillRect(x, y + offset, 1, 4);
    }
    context.fillStyle = '#e9cfff';
    context.fillRect(x - 2, y - 2, 5, 5);
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function resize() {
    canvas.width = Math.max(1, canvas.clientWidth);
    canvas.height = Math.max(1, canvas.clientHeight);
    schedule();
  }

  surface.addEventListener('pointermove', event => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = Math.min(.98, Math.max(.02, (event.clientX - rect.left) / rect.width));
    pointer.y = Math.min(.98, Math.max(.02, (event.clientY - rect.top) / rect.height));
    schedule();
  }, { signal: events.signal });
  surface.addEventListener('pointerleave', () => {
    pointer.x = .66;
    pointer.y = .52;
    schedule();
  }, { signal: events.signal });

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  return () => {
    events.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
}
