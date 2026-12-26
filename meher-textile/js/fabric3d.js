// fabric3d.js — a 3D piece of cloth in the product's colour that you can turn by dragging (Three.js, loaded from a CDN only when someone opens the 3D view).
// The weave is drawn on a canvas, the cloth is a flat grid of points that is waved slowly. With "reduce motion" switched on in the device, it stays still.
let threeLoading = null, stopCurrent = null;
function loadThree() {
  if (window.THREE) return Promise.resolve(window.THREE);
  return threeLoading || (threeLoading = new Promise((ok, fail) => { const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"; s.onload = () => ok(window.THREE); s.onerror = () => { threeLoading = null; fail(new Error("The 3D viewer could not load")); }; document.head.appendChild(s); }));
}
function unmountFabric() { if (stopCurrent) { stopCurrent(); stopCurrent = null; } }
async function mountFabric(el, hex) {
  unmountFabric(); const THREE = await loadThree();
  const w = el.clientWidth || 320, h = el.clientHeight || 400, scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, w / h, 0.1, 100); camera.position.set(0, 0, 6);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); renderer.setSize(w, h); renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); el.innerHTML = ""; el.appendChild(renderer.domElement);
  const cv = document.createElement("canvas"); cv.width = cv.height = 128; const g = cv.getContext("2d"); g.fillStyle = hex; g.fillRect(0, 0, 128, 128);        // the weave: fine lines over the colour
  g.lineWidth = 1; for (let i = 0; i < 128; i += 4) { g.strokeStyle = "rgba(0,0,0,.18)"; g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(128, i); g.stroke(); g.strokeStyle = "rgba(255,255,255,.12)"; g.beginPath(); g.moveTo(i + 2, 0); g.lineTo(i + 2, 128); g.stroke(); }
  const tex = new THREE.CanvasTexture(cv); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(6, 8);
  const geo = new THREE.PlaneGeometry(2.6, 3.4, 40, 50), mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.95 }), mesh = new THREE.Mesh(geo, mat); scene.add(mesh);
  scene.add(new THREE.AmbientLight(0xffffff, 0.7)); const light = new THREE.DirectionalLight(0xffffff, 0.9); light.position.set(2, 3, 4); scene.add(light);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches, pos = geo.attributes.position; let t = 0, ry = -0.3, dragging = false, lastX = 0, raf = 0;
  const down = e => { dragging = true; lastX = e.clientX; }, move = e => { if (dragging) { ry += (e.clientX - lastX) * 0.01; lastX = e.clientX; } }, up = () => { dragging = false; };
  renderer.domElement.addEventListener("pointerdown", down); window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  (function frame() {
    raf = requestAnimationFrame(frame); if (!reduce) t += 0.02;
    for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), y = pos.getY(i); pos.setZ(i, Math.sin(x * 2.2 + t) * 0.14 + Math.sin(y * 1.8 + t * 0.7) * 0.09); }     // gentle waves
    pos.needsUpdate = true; geo.computeVertexNormals(); mesh.rotation.y = ry; renderer.render(scene, camera);
  })();
  stopCurrent = () => { cancelAnimationFrame(raf); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); geo.dispose(); mat.dispose(); tex.dispose(); renderer.dispose(); };
}
