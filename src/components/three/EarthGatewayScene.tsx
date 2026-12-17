import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { ForexSessionStatus } from '../../types/forex.ts';

interface EarthGatewaySceneProps {
  sessions: ForexSessionStatus[];
}

function latLngToVector3(lat: number, lng: number, radius: number, target = new THREE.Vector3()): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lng + 180) * (Math.PI / 180);
  const x = -(radius * Math.sin(phi) * Math.cos(theta));
  const z = radius * Math.sin(phi) * Math.sin(theta);
  const y = radius * Math.cos(phi);
  return target.set(x, y, z);
}

function createGlobeGridTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#070b14';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle graticule lines
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= canvas.width; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();
  }
  for (let y = 0; y <= canvas.height; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  // Stylized landmass clusters for institutional globe depth
  ctx.fillStyle = 'rgba(14, 165, 233, 0.18)';
  const landBlobs: Array<[number, number, number, number]> = [
    [220, 165, 110, 55], // North America
    [300, 310, 62, 85],  // South America
    [510, 145, 78, 45],  // Europe
    [525, 255, 72, 82],  // Africa
    [680, 165, 145, 75], // Asia
    [825, 345, 58, 38],  // Australia
  ];
  for (const [cx, cy, rx, ry] of landBlobs) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0.15, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function EarthGatewayScene({ sessions }: EarthGatewaySceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sessionsRef = useRef<ForexSessionStatus[]>(sessions);
  sessionsRef.current = sessions;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060a12);
    scene.fog = new THREE.FogExp2(0x060a12, 0.045);

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    camera.position.set(0, 1.4, 7.6);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    // Lighting rig: warm key + cool hemisphere + cyan rim
    const hemiLight = new THREE.HemisphereLight(0x38bdf8, 0x0f172a, 0.7);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfef3c7, 1.4);
    keyLight.position.set(6, 5, 5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x06b6d4, 1.1);
    rimLight.position.set(-6, -2, -5);
    scene.add(rimLight);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.05;
    controls.autoRotate = !isSoftwareGl;
    controls.autoRotateSpeed = 0.35;

    // Post-processing Bloom for GPU devices
    let composer: EffectComposer | null = null;
    if (!isSoftwareGl) {
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.55, 0.45, 0.72);
      composer.addPass(bloomPass);
    }

    // Composite 3D Earth Group
    const globeGroup = new THREE.Group();
    globeGroup.position.set(-1.35, 0, 0);
    scene.add(globeGroup);

    const radius = 2.15;
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const globeTex = createGlobeGridTexture(maxAniso);

    const coreGeo = new THREE.SphereGeometry(radius, 48, 48);
    const coreMat = new THREE.MeshStandardMaterial({
      map: globeTex,
      roughness: 0.58,
      metalness: 0.32,
      emissive: new THREE.Color(0x091629),
      emissiveIntensity: 0.7,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    globeGroup.add(coreMesh);

    // Wireframe Geodesic Shell
    const wireGeo = new THREE.IcosahedronGeometry(radius + 0.03, 3);
    const wireEdges = new THREE.EdgesGeometry(wireGeo);
    const wireMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.24,
    });
    const wireMesh = new THREE.LineSegments(wireEdges, wireMat);
    globeGroup.add(wireMesh);

    // Metallic Orbital Telemetry Rings
    const ringGeo = new THREE.TorusGeometry(radius + 0.42, 0.014, 12, 96);
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.92,
      roughness: 0.18,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.25,
    });
    const eqRing = new THREE.Mesh(ringGeo, ringMat);
    eqRing.rotation.x = Math.PI * 0.44;
    eqRing.rotation.y = 0.2;
    globeGroup.add(eqRing);

    const inclRingGeo = new THREE.TorusGeometry(radius + 0.62, 0.01, 10, 96);
    const inclRing = new THREE.Mesh(inclRingGeo, ringMat);
    inclRing.rotation.x = -Math.PI * 0.28;
    inclRing.rotation.z = 0.45;
    globeGroup.add(inclRing);

    // Session Nodes & Liquidity Arcs
    const sessionHubs: Array<{
      name: ForexSessionStatus['name'];
      beacon: THREE.Mesh;
      pulseRing: THREE.Mesh;
    }> = [];

    const initialSessions = sessionsRef.current;
    const hubPositions: Record<string, THREE.Vector3> = {};

    for (const s of initialSessions) {
      const pos = latLngToVector3(s.lat, s.lng, radius + 0.05);
      hubPositions[s.name] = pos.clone();

      const beaconGeo = new THREE.SphereGeometry(0.068, 16, 16);
      const beaconMat = new THREE.MeshStandardMaterial({
        color: s.color,
        emissive: new THREE.Color(s.color),
        emissiveIntensity: s.isOpen ? 2.1 : 0.45,
        roughness: 0.2,
        metalness: 0.5,
      });
      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.copy(pos);
      globeGroup.add(beacon);

      const pulseGeo = new THREE.RingGeometry(0.085, 0.125, 24);
      const pulseMat = new THREE.MeshBasicMaterial({
        color: s.color,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: s.isOpen ? 0.75 : 0.2,
      });
      const pulseRing = new THREE.Mesh(pulseGeo, pulseMat);
      pulseRing.position.copy(pos);
      pulseRing.lookAt(pos.clone().multiplyScalar(2));
      globeGroup.add(pulseRing);

      sessionHubs.push({ name: s.name, beacon, pulseRing });
    }

    // Curved Liquidity Arcs + Traveling Light Packets
    const arcPairs: Array<[string, string, number]> = [
      ['Sydney', 'Tokyo', 0x38bdf8],
      ['Tokyo', 'London', 0x818cf8],
      ['London', 'New York', 0x10b981],
      ['New York', 'Sydney', 0xf59e0b],
    ];

    const arcPackets: Array<{
      curve: THREE.QuadraticBezierCurve3;
      mesh: THREE.Mesh;
      offset: number;
      speed: number;
    }> = [];

    const packetGeo = new THREE.SphereGeometry(0.036, 10, 10);

    for (let i = 0; i < arcPairs.length; i++) {
      const [fromName, toName, hex] = arcPairs[i];
      const p1 = hubPositions[fromName];
      const p2 = hubPositions[toName];
      if (!p1 || !p2) continue;

      const mid = p1.clone().add(p2).multiplyScalar(0.5);
      const altitude = radius + 0.65 + p1.distanceTo(p2) * 0.24;
      mid.normalize().multiplyScalar(altitude);

      const curve = new THREE.QuadraticBezierCurve3(p1, mid, p2);
      const tubeGeo = new THREE.TubeGeometry(curve, 44, 0.012, 8, false);
      const tubeMat = new THREE.MeshBasicMaterial({
        color: hex,
        transparent: true,
        opacity: 0.45,
      });
      globeGroup.add(new THREE.Mesh(tubeGeo, tubeMat));

      const packetMat = new THREE.MeshBasicMaterial({ color: hex });
      const packetMesh = new THREE.Mesh(packetGeo, packetMat);
      globeGroup.add(packetMesh);
      arcPackets.push({
        curve,
        mesh: packetMesh,
        offset: i * 0.25,
        speed: 0.22 + i * 0.04,
      });
    }

    // Starfield
    const starCount = 420;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      starPositions[i * 3] = (Math.random() - 0.5) * 26;
      starPositions[i * 3 + 1] = (Math.random() - 0.5) * 18;
      starPositions[i * 3 + 2] = -4 - Math.random() * 14;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0x94a3b8,
      size: 0.04,
      transparent: true,
      opacity: 0.55,
    });
    scene.add(new THREE.Points(starGeo, starMat));

    const clock = new THREE.Clock();
    const _vec3 = new THREE.Vector3();
    let frameId = 0;
    let disposed = false;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function renderLoop() {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.1);
      const elapsed = clock.getElapsedTime();

      globeGroup.rotation.y += dt * 0.12;
      eqRing.rotation.z += dt * 0.08;
      inclRing.rotation.y -= dt * 0.06;

      // Update live session open/close pulses
      const liveSessions = sessionsRef.current;
      for (const hub of sessionHubs) {
        const match = liveSessions.find((s) => s.name === hub.name);
        const isOpen = Boolean(match?.isOpen);
        const isKillzone = Boolean(match?.isKillzone);
        const pulseScale = isOpen ? 1 + 0.55 * ((elapsed * (isKillzone ? 1.8 : 1.1)) % 1) : 1;
        hub.pulseRing.scale.setScalar(pulseScale);
        const mat = hub.pulseRing.material as THREE.MeshBasicMaterial;
        mat.opacity = isOpen ? Math.max(0.1, 0.85 - (pulseScale - 1)) : 0.15;
      }

      // Animate liquidity packets along Bezier arcs
      for (const p of arcPackets) {
        const t = (elapsed * p.speed + p.offset) % 1;
        p.curve.getPoint(t, _vec3);
        p.mesh.position.copy(_vec3);
      }

      controls.update();

      if (isSoftwareGl || !composer) {
        renderer.render(scene, camera);
        afterDraw(renderLoop);
      } else {
        composer.render();
        frameId = requestAnimationFrame(renderLoop);
      }
    }

    const handleResize = () => {
      if (!container || disposed) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer?.setSize(w, h);
      globeGroup.position.x = w < 900 ? 0 : -1.35;
    };

    handleResize();
    window.addEventListener('resize', handleResize);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    renderLoop();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      controls.dispose();
      composer?.dispose();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) {
          (obj as THREE.Mesh).geometry.dispose();
        }
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      globeTex.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return <div ref={mountRef} className="absolute inset-0 w-full h-full" />;
}
