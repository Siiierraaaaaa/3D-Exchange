import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { initStudio } from "./studio.js";

// ---------------------------------------------------------------
// SETTINGS YOU MAY NEED TO CHANGE
// ---------------------------------------------------------------
// Where the OpenSCAD engine (WebAssembly) is loaded from.
// If the status line says the engine failed to load, this path is
// the first thing to check.
const OPENSCAD_URL = "https://cdn.jsdelivr.net/npm/openscad-wasm@0.0.4/openscad.js";

// ---------------------------------------------------------------
// STARTER CODE: the cord hider from earlier
// ---------------------------------------------------------------
const CORD_HIDER = `// ---- Change these numbers to fit your cords ----
cable_w = 20;    // width of the space for cords (mm)
cable_h = 10;    // height of the space for cords (mm)
wall    = 2;     // thickness of the plastic (mm)
seg_len = 40;    // length of one piece (mm). Use 150 for the full piece
clr     = 0.3;   // loose-fit gap, raise to 0.4 if too tight

outer_w = cable_w + 2*wall;
lid_w   = cable_w - 2*clr;
$fn = 24;

module base() {
  difference() {
    union() {
      cube([outer_w, seg_len, wall]);
      cube([wall, seg_len, wall + cable_h]);
      translate([outer_w - wall, 0, 0]) cube([wall, seg_len, wall + cable_h]);
      translate([outer_w/2 - 5, seg_len, 0]) cube([10, 8, wall]);
    }
    translate([outer_w/2 - 5 - clr, -0.01, -0.01])
      cube([10 + 2*clr, 8.5, wall + 0.02]);
    for (y = [seg_len*0.25, seg_len*0.75]) {
      translate([wall, y, wall + cable_h - 1]) sphere(r = 1.2);
      translate([outer_w - wall, y, wall + cable_h - 1]) sphere(r = 1.2);
    }
  }
}

module lid() {
  cube([lid_w, seg_len, 2]);
  for (y = [seg_len*0.25, seg_len*0.75]) {
    translate([0, y, 1]) sphere(r = 1);
    translate([lid_w, y, 1]) sphere(r = 1);
  }
}

base();
translate([outer_w + 15, 0, 0]) lid();
`;

// ---------------------------------------------------------------
// THE AI HOOK
// This is the one place an AI gets plugged in later.
// It takes the text you typed and must return OpenSCAD code.
// For now it ignores the prompt and returns the starter code.
// ---------------------------------------------------------------
async function generateCode(prompt) {
  return CORD_HIDER;
}

// ---------------------------------------------------------------
// Page elements
// ---------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const statusEl = $("status");
const promptEl = $("prompt");
const codeEl = $("code");
const logEl = $("log");
const sizeEl = $("size");
const renderBtn = $("render");
const exportBtn = $("export");
const generateBtn = $("generate");

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", isError);
}

function log(text) {
  logEl.textContent += text + "\n";
  logEl.scrollTop = logEl.scrollHeight;
}

// Remember the last code between visits (private to this iPad)
function loadSavedCode() {
  try { return localStorage.getItem("stl-maker-code"); } catch { return null; }
}
function saveCode(code) {
  try { localStorage.setItem("stl-maker-code", code); } catch { /* storage unavailable */ }
}

codeEl.value = loadSavedCode() || CORD_HIDER;
codeEl.addEventListener("input", () => saveCode(codeEl.value));

// ---------------------------------------------------------------
// 3D viewer
// ---------------------------------------------------------------
const viewerEl = $("viewer");
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
camera.up.set(0, 0, 1); // OpenSCAD uses Z as "up"
camera.position.set(120, -160, 110);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(window.devicePixelRatio);
viewerEl.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.minDistance = 5;

scene.add(new THREE.HemisphereLight(0xffffff, 0xdb9c85, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(80, -120, 200);
scene.add(sun);

const grid = new THREE.GridHelper(400, 40, 0xdb9c85, 0xf0cfd4);
grid.rotation.x = Math.PI / 2; // lay the grid flat in OpenSCAD's X/Y plane
scene.add(grid);

let currentMesh = null;
let lastStl = null;
let fitInfo = null;

function resize() {
  const w = viewerEl.clientWidth;
  const h = viewerEl.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewerEl);
resize();

(function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
})();

function showStl(bytes) {
  const geometry = new STLLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  geometry.computeVertexNormals();

  if (currentMesh) {
    scene.remove(currentMesh);
    currentMesh.geometry.dispose();
  }
  const material = new THREE.MeshStandardMaterial({ color: 0xe56d84, roughness: 0.5, metalness: 0.05 });
  currentMesh = new THREE.Mesh(geometry, material);
  scene.add(currentMesh);

  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const size = new THREE.Vector3();
  box.getSize(size);
  const center = new THREE.Vector3();
  box.getCenter(center);

  sizeEl.textContent = `Size: ${size.x.toFixed(1)} × ${size.y.toFixed(1)} × ${size.z.toFixed(1)} mm (width × length × height)`;

  fitInfo = { center, reach: Math.max(size.x, size.y, size.z) * 1.8 + 20 };
  fitView();
}

// Put the camera back so the whole model is in view
function fitView() {
  if (!fitInfo) return;
  const { center, reach } = fitInfo;
  controls.target.copy(center);
  camera.position.set(center.x + reach * 0.6, center.y - reach, center.z + reach * 0.7);
  controls.update();
}

// Move the camera closer to (factor < 1) or farther from (factor > 1) the model
function zoom(factor) {
  const offset = camera.position.clone().sub(controls.target).multiplyScalar(factor);
  camera.position.copy(controls.target).add(offset);
  controls.update();
}

$("zoom-in").addEventListener("click", () => zoom(0.75));
$("zoom-out").addEventListener("click", () => zoom(1.33));
$("zoom-fit").addEventListener("click", fitView);

// ---------------------------------------------------------------
// OpenSCAD engine
// ---------------------------------------------------------------
let OpenSCAD = null;

async function loadEngine() {
  try {
    const module = await import(OPENSCAD_URL);
    OpenSCAD = module.default;
    setStatus("Ready. Press Render.");
  } catch (err) {
    setStatus("The OpenSCAD engine failed to load. See Engine messages below.", true);
    log("Could not load: " + OPENSCAD_URL);
    log(String(err));
  }
}

async function renderCode() {
  if (!OpenSCAD) {
    setStatus("The engine isn't loaded yet.", true);
    return;
  }
  renderBtn.disabled = true;
  exportBtn.disabled = true;
  logEl.textContent = "";
  setStatus("Rendering…");

  try {
    // A fresh engine each time keeps every render clean.
    const instance = await OpenSCAD({
      noInitialRun: true,
      print: (t) => log(t),
      printErr: (t) => log(t),
    });
    instance.FS.writeFile("/input.scad", codeEl.value);
    const exitCode = instance.callMain(["/input.scad", "-o", "/out.stl"]);
    if (exitCode !== 0) throw new Error("OpenSCAD reported an error (code " + exitCode + ").");

    const bytes = instance.FS.readFile("/out.stl", { encoding: "binary" });
    lastStl = bytes;
    showStl(bytes);
    exportBtn.disabled = false;
    setStatus("Rendered.");
  } catch (err) {
    setStatus("Render failed. Open Engine messages for details.", true);
    log(String(err.message || err));
  } finally {
    renderBtn.disabled = false;
  }
}

// ---------------------------------------------------------------
// Export
// ---------------------------------------------------------------
async function exportStl() {
  if (!lastStl) return;
  const blob = new Blob([lastStl], { type: "model/stl" });
  const file = new File([blob], "model.stl", { type: "model/stl" });

  // On iPad, the share sheet is the easiest way to reach Files or a slicer app.
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "model.stl" });
      return;
    } catch (err) {
      if (err && err.name === "AbortError") return; // person closed the sheet
    }
  }

  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "model.stl";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

// ---------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------
generateBtn.addEventListener("click", async () => {
  generateBtn.disabled = true;
  setStatus("Generating code…");
  try {
    const code = await generateCode(promptEl.value.trim());
    codeEl.value = code;
    saveCode(code);
    setStatus("Code ready. Press Render.");
  } catch (err) {
    setStatus("Code generation failed.", true);
    log(String(err.message || err));
  } finally {
    generateBtn.disabled = false;
  }
});

renderBtn.addEventListener("click", renderCode);
exportBtn.addEventListener("click", exportStl);

// Tabs: Code / Design studio
const tabButtons = document.querySelectorAll("[data-tab]");
function showTab(name) {
  tabButtons.forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  $("tab-code").hidden = name !== "code";
  $("tab-studio").hidden = name !== "studio";
}
tabButtons.forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

// Design studio: a finished sketch becomes code, then renders straight away
initStudio({
  setStatus,
  onCode: (code) => {
    codeEl.value = code;
    saveCode(code);
    renderCode();
  },
});

loadEngine();
