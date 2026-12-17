import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type {
  Candle,
  ConfluenceAnalysis,
  ForexPair,
  IndicatorId,
  OrderBookLevel,
  TradeDirection,
} from '../../types/forex.ts';

interface ForexVolumetric3DProps {
  pair: ForexPair;
  candles: Candle[];
  orderBook: OrderBookLevel[];
  confluence: ConfluenceAnalysis | null;
  enabledIndicators: IndicatorId[];
  orderPreview: {
    direction: TradeDirection;
    entry: number;
    sl: number;
    tp: number;
  };
}

export function ForexVolumetric3D({
  pair,
  candles,
  orderBook,
  confluence,
  enabledIndicators,
  orderPreview,
}: ForexVolumetric3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [cameraPreset, setCameraPreset] = useState<'iso' | 'front' | 'depth'>('iso');
  const dataRef = useRef({
    candles,
    orderBook,
    confluence,
    enabledIndicators,
    orderPreview,
    cameraPreset,
  });
  dataRef.current = {
    candles,
    orderBook,
    confluence,
    enabledIndicators,
    orderPreview,
    cameraPreset,
  };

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

    const width = container.clientWidth || 900;
    const height = container.clientHeight || 420;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070b13);
    scene.fog = new THREE.FogExp2(0x070b13, 0.025);

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 120);
    camera.position.set(11, 7.5, 14.5);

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

    // Studio 3-point lighting
    const hemi = new THREE.HemisphereLight(0x38bdf8, 0x0f172a, 0.75);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfef3c7, 1.35);
    keyLight.position.set(10, 14, 10);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x06b6d4, 0.9);
    rimLight.position.set(-10, 6, -10);
    scene.add(rimLight);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 6;
    controls.maxDistance = 32;
    controls.maxPolarAngle = Math.PI * 0.49;

    let composer: EffectComposer | null = null;
    if (!isSoftwareGl) {
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      composer.addPass(new UnrealBloomPass(new THREE.Vector2(width, height), 0.42, 0.4, 0.78));
    }

    // Floor Grid Platform
    const grid = new THREE.GridHelper(24, 24, 0x1e293b, 0x0f172a);
    grid.position.y = -3.2;
    scene.add(grid);

    // Instanced Candlestick Bodies + Wicks (48 bars)
    const BAR_COUNT = 48;
    const bodyGeo = new THREE.BoxGeometry(0.24, 1, 0.24);
    const bodyMat = new THREE.MeshStandardMaterial({
      roughness: 0.28,
      metalness: 0.35,
    });
    const bodyInst = new THREE.InstancedMesh(bodyGeo, bodyMat, BAR_COUNT);
    bodyInst.frustumCulled = false;
    scene.add(bodyInst);

    const wickGeo = new THREE.BoxGeometry(0.045, 1, 0.045);
    const wickMat = new THREE.MeshStandardMaterial({
      roughness: 0.4,
      metalness: 0.5,
    });
    const wickInst = new THREE.InstancedMesh(wickGeo, wickMat, BAR_COUNT);
    wickInst.frustumCulled = false;
    scene.add(wickInst);

    // Order-Book Liquidity Walls (16 levels: 8 Bid + 8 Ask)
    const WALL_COUNT = 16;
    const wallGeo = new THREE.BoxGeometry(14.5, 0.22, 0.45);
    const wallMat = new THREE.MeshStandardMaterial({
      roughness: 0.25,
      metalness: 0.4,
      transparent: true,
      opacity: 0.65,
    });
    const wallInst = new THREE.InstancedMesh(wallGeo, wallMat, WALL_COUNT);
    wallInst.frustumCulled = false;
    scene.add(wallInst);

    // 3D Entry / SL / TP Laser Planes
    const planeGeo = new THREE.PlaneGeometry(15.5, 4.8);
    const entryPlane = new THREE.Mesh(
      planeGeo,
      new THREE.MeshBasicMaterial({
        color: 0x06b6d4,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    entryPlane.rotation.x = -Math.PI / 2;
    scene.add(entryPlane);

    const slPlane = new THREE.Mesh(
      planeGeo,
      new THREE.MeshBasicMaterial({
        color: 0xf43f5e,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    slPlane.rotation.x = -Math.PI / 2;
    scene.add(slPlane);

    const tpPlane = new THREE.Mesh(
      planeGeo,
      new THREE.MeshBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    tpPlane.rotation.x = -Math.PI / 2;
    scene.add(tpPlane);

    // Dynamic Trend Ribbon Line + SMC Zone Group
    const trendGeo = new THREE.BufferGeometry();
    const trendLine = new THREE.Line(
      trendGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9 }),
    );
    scene.add(trendLine);

    const smcGroup = new THREE.Group();
    scene.add(smcGroup);

    const dummy = new THREE.Object3D();
    const bullColor = new THREE.Color(0x10b981);
    const bearColor = new THREE.Color(0xf43f5e);
    const bidColor = new THREE.Color(0x0ea5e9);
    const askColor = new THREE.Color(0xf43f5e);
    const targetCamPos = new THREE.Vector3(11, 7.5, 14.5);
    let activePreset = 'iso';

    let frameId = 0;
    let disposed = false;
    const clock = new THREE.Clock();

    function syncSceneData() {
      const { candles: rawCandles, orderBook: ob, confluence: conf, enabledIndicators: inds, orderPreview: ord, cameraPreset: preset } =
        dataRef.current;

      if (preset !== activePreset) {
        activePreset = preset;
        if (preset === 'iso') targetCamPos.set(11, 7.5, 14.5);
        else if (preset === 'front') targetCamPos.set(0, 1.5, 16.5);
        else targetCamPos.set(0, 14.5, 6.5);
      }

      const slice = rawCandles.slice(-BAR_COUNT);
      if (slice.length === 0) return;

      const prices = slice.flatMap((c) => [c.high, c.low]);
      if (ord.entry > 0) prices.push(ord.entry);
      if (ord.sl > 0) prices.push(ord.sl);
      if (ord.tp > 0) prices.push(ord.tp);

      const minP = Math.min(...prices);
      const maxP = Math.max(...prices);
      const span = Math.max(1e-5, maxP - minP);
      const toY = (p: number) => ((p - minP) / span) * 5.6 - 2.6;

      // Update Candles
      for (let i = 0; i < BAR_COUNT; i++) {
        const c = slice[i];
        if (!c) {
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          bodyInst.setMatrixAt(i, dummy.matrix);
          wickInst.setMatrixAt(i, dummy.matrix);
          continue;
        }
        const x = (i - (slice.length - 1) / 2) * 0.31;
        const isBull = c.close >= c.open;
        const bodyBottom = toY(Math.min(c.open, c.close));
        const bodyTop = toY(Math.max(c.open, c.close));
        const bodyH = Math.max(0.08, bodyTop - bodyBottom);

        dummy.position.set(x, bodyBottom + bodyH / 2, 0);
        dummy.scale.set(1, bodyH, 1 + Math.min(0.8, c.volume / 2400));
        dummy.updateMatrix();
        bodyInst.setMatrixAt(i, dummy.matrix);
        bodyInst.setColorAt(i, isBull ? bullColor : bearColor);

        const wickLow = toY(c.low);
        const wickHigh = toY(c.high);
        const wickH = Math.max(0.1, wickHigh - wickLow);
        dummy.position.set(x, wickLow + wickH / 2, 0);
        dummy.scale.set(1, wickH, 1);
        dummy.updateMatrix();
        wickInst.setMatrixAt(i, dummy.matrix);
        wickInst.setColorAt(i, isBull ? bullColor : bearColor);
      }
      bodyInst.instanceMatrix.needsUpdate = true;
      if (bodyInst.instanceColor) bodyInst.instanceColor.needsUpdate = true;
      wickInst.instanceMatrix.needsUpdate = true;
      if (wickInst.instanceColor) wickInst.instanceColor.needsUpdate = true;

      // Update 3D Order-Book Liquidity Walls
      for (let i = 0; i < WALL_COUNT; i++) {
        const lvl = ob[i];
        if (!lvl) {
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          wallInst.setMatrixAt(i, dummy.matrix);
          continue;
        }
        const y = THREE.MathUtils.clamp(toY(lvl.price), -3.0, 3.6);
        const depthZ = lvl.side === 'BID' ? -2.2 : 2.2;
        dummy.position.set(0, y, depthZ);
        dummy.scale.set(0.35 + lvl.intensity * 0.65, 1, 0.5 + lvl.intensity * 1.4);
        dummy.updateMatrix();
        wallInst.setMatrixAt(i, dummy.matrix);
        wallInst.setColorAt(i, lvl.side === 'BID' ? bidColor : askColor);
      }
      wallInst.instanceMatrix.needsUpdate = true;
      if (wallInst.instanceColor) wallInst.instanceColor.needsUpdate = true;

      // Update Floating 3D Entry / SL / TP Laser Planes
      entryPlane.visible = ord.entry > 0;
      slPlane.visible = ord.sl > 0;
      tpPlane.visible = ord.tp > 0;
      if (ord.entry > 0) entryPlane.position.y = toY(ord.entry);
      if (ord.sl > 0) slPlane.position.y = toY(ord.sl);
      if (ord.tp > 0) tpPlane.position.y = toY(ord.tp);

      // Update 3D Adaptive Trend Line
      const showTrend = inds.includes('adaptive_trend') && conf;
      trendLine.visible = Boolean(showTrend);
      if (showTrend && conf) {
        const hmaSlice = conf.adaptiveTrend.hma.slice(-slice.length);
        const pts = hmaSlice.map(
          (val, idx) => new THREE.Vector3((idx - (slice.length - 1) / 2) * 0.31, toY(val), 0.35),
        );
        trendGeo.setFromPoints(pts);
      }

      // Rebuild SMC 3D Translucent Boxes
      while (smcGroup.children.length > 0) {
        const child = smcGroup.children[0] as THREE.Mesh;
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
        smcGroup.remove(child);
      }
      if (inds.includes('smc_order_blocks') && conf) {
        for (const z of conf.smcLiquidity.zones.slice(-3)) {
          const y1 = toY(z.priceBottom);
          const y2 = toY(z.priceTop);
          const h = Math.max(0.18, Math.abs(y2 - y1));
          const isBull = z.type === 'BULLISH_OB' || z.type === 'FVG_BULL';
          const box = new THREE.Mesh(
            new THREE.BoxGeometry(12, h, 1.4),
            new THREE.MeshBasicMaterial({
              color: isBull ? 0x10b981 : 0xf43f5e,
              transparent: true,
              opacity: 0.14,
              depthWrite: false,
            }),
          );
          box.position.set(1.2, (y1 + y2) / 2, 0);
          smcGroup.add(box);
        }
      }
    }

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

    let userInteracting = false;
    controls.addEventListener('start', () => {
      userInteracting = true;
    });

    function animate() {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.1);
      syncSceneData();

      if (!userInteracting) {
        camera.position.x = THREE.MathUtils.damp(camera.position.x, targetCamPos.x, 4, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, targetCamPos.y, 4, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, targetCamPos.z, 4, dt);
      }

      controls.update();

      if (isSoftwareGl || !composer) {
        renderer.render(scene, camera);
        afterDraw(animate);
      } else {
        composer.render();
        frameId = requestAnimationFrame(animate);
      }
    }

    const handleResize = () => {
      if (!container || disposed) return;
      const w = container.clientWidth || 900;
      const h = container.clientHeight || 420;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer?.setSize(w, h);
    };

    window.addEventListener('resize', handleResize);
    if (!isSoftwareGl) renderer.compile(scene, camera);
    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      controls.dispose();
      composer?.dispose();
      bodyGeo.dispose();
      bodyMat.dispose();
      wickGeo.dispose();
      wickMat.dispose();
      wallGeo.dispose();
      wallMat.dispose();
      planeGeo.dispose();
      trendGeo.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [pair]);

  return (
    <div className="relative w-full h-full bg-[#070b13] overflow-hidden">
      <div ref={mountRef} className="w-full h-full" />

      {/* Top-Left Minimal Spec Header */}
      <div className="absolute top-3 left-4 pointer-events-none text-xs font-mono text-slate-300">
        {pair} · Volumetric 3D Candles &amp; Order-Book Depth
      </div>

      {/* Unified Compact Bottom Dock (Zero Viewport Occlusion) */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-950/85 border border-white/10 text-xs">
        <span className="text-slate-400 px-1.5 whitespace-nowrap">Camera</span>
        {(
          [
            { id: 'iso', label: 'Isometric' },
            { id: 'front', label: 'Front' },
            { id: 'depth', label: 'Liquidity Top' },
          ] as const
        ).map((cam) => (
          <button
            key={cam.id}
            type="button"
            onClick={() => setCameraPreset(cam.id)}
            className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              cameraPreset === cam.id
                ? 'bg-cyan-500 text-slate-950 font-medium'
                : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            {cam.label}
          </button>
        ))}
      </div>
    </div>
  );
}
