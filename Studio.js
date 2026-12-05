// Design studio: draw an outline with the Pencil, add holes, set a thickness,
// and turn the sketch into OpenSCAD code.
//
// The sketch area covers SPAN x SPAN millimetres. Inside this file every point
// is stored in millimetres, with (0, 0) at the bottom-left corner, which is
// how OpenSCAD thinks about it too.
 
const SPAN = 120;     // how many mm the square sketch area covers
const MIN_STEP = 0.4; // ignore pencil movements smaller than this (mm)
const MIN_HOLE = 1;   // smallest hole radius that counts (mm)
 
export function initStudio({ onCode, setStatus }) {
  const $ = (id) => document.getElementById(id);
  const canvas = $("sketch");
  const ctx = canvas.getContext("2d");
 
  const toolOutline = $("tool-outline");
  const toolHole = $("tool-hole");
  const thickness = $("thickness");
  const detail = $("detail");
  const pencilOnly = $("pencil-only");
 
  // What has been drawn so far
  let shape = { outline: null, holes: [] };
  let history = [];            // earlier versions, for Undo
  let tool = "outline";
  let live = null;             // the stroke being drawn right now
  let cssSize = 0;
 
  // ---------- sizing ----------
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    cssSize = canvas.clientWidth;
    if (!cssSize) return; // tab is hidden
    canvas.width = Math.round(cssSize * dpr);
    canvas.height = Math.round(cssSize * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }
  new ResizeObserver(resize).observe(canvas);
 
  // ---------- coordinate conversion ----------
  function eventToMm(e) {
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * SPAN;
    const y = SPAN - ((e.clientY - rect.top) / rect.height) * SPAN;
    return { x, y };
  }
  const px = (mm) => (mm / SPAN) * cssSize;
  const py = (mm) => cssSize - (mm / SPAN) * cssSize;
 
  // ---------- drawing ----------
  function color(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
 
  function drawGrid() {
    ctx.lineWidth = 1;
    for (let mm = 0; mm <= SPAN; mm += 10) {
      ctx.strokeStyle = mm % 50 === 0 ? color("--muted") : color("--line");
      ctx.globalAlpha = mm % 50 === 0 ? 0.7 : 1;
      ctx.beginPath();
      ctx.moveTo(px(mm), 0);
      ctx.lineTo(px(mm), cssSize);
      ctx.moveTo(0, py(mm));
      ctx.lineTo(cssSize, py(mm));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
 
  function tracePath(points) {
    ctx.beginPath();
    points.forEach((p, i) => (i === 0 ? ctx.moveTo(px(p.x), py(p.y)) : ctx.lineTo(px(p.x), py(p.y))));
  }
 
  function draw() {
    if (!cssSize) return;
    ctx.clearRect(0, 0, cssSize, cssSize);
    drawGrid();
 
    const accent = color("--accent");
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
 
    if (shape.outline) {
      tracePath(shape.outline);
      ctx.closePath();
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = accent;
      ctx.stroke();
    }
 
    shape.holes.forEach((h) => {
      ctx.beginPath();
      ctx.arc(px(h.x), py(h.y), px(h.r), 0, Math.PI * 2);
      ctx.fillStyle = color("--surface");
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = color("--ink");
      ctx.stroke();
    });
 
    if (live && live.kind === "outline" && live.points.length > 1) {
      tracePath(live.points);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = color("--ink");
      ctx.stroke();
    }
    if (live && live.kind === "hole") {
      ctx.beginPath();
      ctx.arc(px(live.x), py(live.y), px(live.r), 0, Math.PI * 2);
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = color("--ink");
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
 
  // ---------- simplifying a freehand line ----------
  // Ramer-Douglas-Peucker: drops points that sit within `eps` mm of a straight
  // line between their neighbours, which turns a wobbly stroke into clean edges.
  function simplify(points, eps) {
    if (points.length < 3) return points;
    const keep = new Array(points.length).fill(false);
    keep[0] = keep[points.length - 1] = true;
    const stack = [[0, points.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      let maxDist = 0;
      let index = -1;
      for (let i = a + 1; i < b; i++) {
        const d = distanceToSegment(points[i], points[a], points[b]);
        if (d > maxDist) { maxDist = d; index = i; }
      }
      if (maxDist > eps && index !== -1) {
        keep[index] = true;
        stack.push([a, index], [index, b]);
      }
    }
    return points.filter((_, i) => keep[i]);
  }
 
  function distanceToSegment(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    let t = lengthSq === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }
 
  // ---------- pencil / touch / mouse input ----------
  function remember() {
    history.push(JSON.stringify(shape));
    if (history.length > 50) history.shift();
  }
 
  canvas.addEventListener("pointerdown", (e) => {
    if (pencilOnly.checked && e.pointerType !== "pen") return;
    canvas.setPointerCapture(e.pointerId);
    const p = eventToMm(e);
    live = tool === "outline"
      ? { kind: "outline", points: [p], pointerId: e.pointerId }
      : { kind: "hole", x: p.x, y: p.y, r: 0, pointerId: e.pointerId };
    draw();
  });
 
  canvas.addEventListener("pointermove", (e) => {
    if (!live || e.pointerId !== live.pointerId) return;
    // Pencil reports many tiny moves between frames; use all of them.
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of events.length ? events : [e]) {
      const p = eventToMm(ev);
      if (live.kind === "outline") {
        const last = live.points[live.points.length - 1];
        if (Math.hypot(p.x - last.x, p.y - last.y) >= MIN_STEP) live.points.push(p);
      } else {
        live.r = Math.hypot(p.x - live.x, p.y - live.y);
      }
    }
    draw();
  });
 
  function finishStroke(e) {
    if (!live || e.pointerId !== live.pointerId) return;
    const finished = live;
    live = null;
 
    if (finished.kind === "outline" && finished.points.length >= 3) {
      remember();
      shape.outline = simplify(finished.points, Number(detail.value));
      if (shape.outline.length < 3) shape.outline = null;
    } else if (finished.kind === "hole" && finished.r >= MIN_HOLE) {
      remember();
      shape.holes.push({ x: finished.x, y: finished.y, r: finished.r });
    }
    draw();
  }
  canvas.addEventListener("pointerup", finishStroke);
  canvas.addEventListener("pointercancel", finishStroke);
 
  // ---------- buttons and sliders ----------
  function setTool(name) {
    tool = name;
    toolOutline.setAttribute("aria-pressed", String(name === "outline"));
    toolHole.setAttribute("aria-pressed", String(name === "hole"));
  }
  toolOutline.addEventListener("click", () => setTool("outline"));
  toolHole.addEventListener("click", () => setTool("hole"));
 
  $("undo").addEventListener("click", () => {
    if (!history.length) return;
    shape = JSON.parse(history.pop());
    draw();
  });
 
  $("clear").addEventListener("click", () => {
    if (!shape.outline && !shape.holes.length) return;
    remember();
    shape = { outline: null, holes: [] };
    draw();
  });
 
  thickness.addEventListener("input", () => { $("thickness-out").textContent = thickness.value; });
  detail.addEventListener("input", () => { $("detail-out").textContent = detail.value; });
 
  // ---------- sketch -> OpenSCAD ----------
  const n = (value) => Number(value.toFixed(1));
 
  function buildCode() {
    const points = shape.outline.map((p) => `[${n(p.x)}, ${n(p.y)}]`).join(",\n      ");
    const holes = shape.holes
      .map((h) => `    translate([${n(h.x)}, ${n(h.y)}]) circle(r = ${n(h.r)}, $fn = 48);`)
      .join("\n");
 
    return `// Made in the Design studio (1 unit = 1 mm)
thickness = ${thickness.value};   // change this number to make it thicker or thinner
 
linear_extrude(height = thickness)
  difference() {
    polygon(points = [
      ${points}
    ]);
${holes}
  }
`;
  }
 
  $("make3d").addEventListener("click", () => {
    if (!shape.outline) {
      setStatus("Draw an outline first.", true);
      return;
    }
    onCode(buildCode());
  });
}
 
