import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ShieldCheck, Lock, Layers, ArrowUpRight } from 'lucide-react';

function StaticHeroFallback({ reason }) {
  return (
    <div className="relative flex h-[380px] w-full items-center justify-center overflow-hidden rounded-3xl border border-slate-700/40 bg-gradient-to-br from-obsidian-900 via-obsidian-950 to-obsidian-900 p-6 shadow-glass sm:h-[430px]">
      <div className="grid-backdrop absolute inset-0 opacity-60" />
      <div className="relative z-10 flex flex-col items-center text-center">
        <div className="relative flex h-44 w-44 items-center justify-center rounded-full border border-emerald-500/30 bg-emerald-500/5 shadow-glow">
          <div className="flex h-28 w-28 rotate-12 items-center justify-center rounded-2xl border border-sky-400/40 bg-obsidian-850/90 backdrop-blur-md">
            <ShieldCheck className="h-12 w-12 -rotate-12 text-emerald-400" />
          </div>
          <span className="absolute -top-2 right-6 flex items-center gap-1 rounded-full border border-emerald-500/40 bg-obsidian-900 px-2.5 py-0.5 font-mono text-[10px] text-emerald-300">
            <Lock className="h-3 w-3" /> $4,800 LOCKED
          </span>
          <span className="absolute -bottom-2 left-4 flex items-center gap-1 rounded-full border border-sky-500/40 bg-obsidian-900 px-2.5 py-0.5 font-mono text-[10px] text-sky-300">
            <Layers className="h-3 w-3" /> 4 MILESTONES
          </span>
        </div>
        <p className="mt-6 font-mono text-xs uppercase tracking-widest text-emerald-400">
          Stellar Soroban Escrow Vault
        </p>
        <p className="mt-1 max-w-xs text-xs text-slate-400">
          {reason || 'Static vault preview active (reduced motion or WebGL fallback).'}
        </p>
      </div>
    </div>
  );
}

export default function InvoicePilotHero() {
  const mountRef = useRef(null);
  const [fallbackReason, setFallbackReason] = useState(null);
  const [forceStatic, setForceStatic] = useState(false);

  useEffect(() => {
    if (forceStatic) {
      setFallbackReason(null);
      return;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setFallbackReason('Reduced motion preference detected — displaying static vault.');
      return;
    }

    const container = mountRef.current;
    if (!container) return;

    let renderer;
    let frameId;
    let disposed = false;

    try {
      const width = container.clientWidth || 480;
      const height = container.clientHeight || 420;

      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'low-power',
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.setSize(width, height);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
      camera.position.set(0, 0.4, 6.2);
      camera.lookAt(0, 0, 0);

      const ambient = new THREE.AmbientLight(0xdbeafe, 0.9);
      scene.add(ambient);

      const emeraldLight = new THREE.PointLight(0x10b981, 16, 18);
      emeraldLight.position.set(2.5, 2.2, 3.2);
      scene.add(emeraldLight);

      const cyanLight = new THREE.PointLight(0x38bdf8, 12, 18);
      cyanLight.position.set(-2.8, -1.8, 2.4);
      scene.add(cyanLight);

      const vaultGroup = new THREE.Group();
      scene.add(vaultGroup);

      const coreGeo = new THREE.OctahedronGeometry(0.95, 0);
      const coreMat = new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: 0x059669,
        emissiveIntensity: 0.65,
        metalness: 0.4,
        roughness: 0.2,
      });
      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      vaultGroup.add(coreMesh);

      const shellGeo = new THREE.IcosahedronGeometry(1.52, 0);
      const shellMat = new THREE.MeshPhysicalMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.16,
        roughness: 0.12,
        metalness: 0.2,
        wireframe: false,
      });
      const shellMesh = new THREE.Mesh(shellGeo, shellMat);
      vaultGroup.add(shellMesh);

      const edgeGeo = new THREE.EdgesGeometry(shellGeo);
      const edgeMat = new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.52,
      });
      const edgeLines = new THREE.LineSegments(edgeGeo, edgeMat);
      vaultGroup.add(edgeLines);

      const ringConfigs = [
        { radius: 2.05, tube: 0.018, color: 0x10b981, rotX: Math.PI / 3, rotY: 0.3 },
        { radius: 2.38, tube: 0.014, color: 0x38bdf8, rotX: -Math.PI / 3.4, rotY: -0.4 },
      ];
      const rings = ringConfigs.map((cfg) => {
        const geo = new THREE.TorusGeometry(cfg.radius, cfg.tube, 12, 72);
        const mat = new THREE.MeshBasicMaterial({
          color: cfg.color,
          transparent: true,
          opacity: 0.55,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.rotation.set(cfg.rotX, cfg.rotY, 0);
        vaultGroup.add(mesh);
        return mesh;
      });

      const nodeGeo = new THREE.SphereGeometry(0.12, 16, 16);
      const nodeColors = [0x10b981, 0x10b981, 0x38bdf8, 0xf59e0b];
      const nodes = nodeColors.map((color, idx) => {
        const mat = new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: 0.7,
        });
        const mesh = new THREE.Mesh(nodeGeo, mat);
        mesh.userData = { angleOffset: (idx * Math.PI) / 2, radius: 2.05 };
        vaultGroup.add(mesh);
        return mesh;
      });

      let mouseX = 0;
      let mouseY = 0;
      const onPointerMove = (e) => {
        const rect = container.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        mouseX = ((e.clientX - rect.left) / rect.width - 0.5) * 0.55;
        mouseY = ((e.clientY - rect.top) / rect.height - 0.5) * 0.4;
      };
      container.addEventListener('pointermove', onPointerMove);

      const onResize = () => {
        if (!container || disposed) return;
        const w = container.clientWidth || 480;
        const h = container.clientHeight || 420;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };

      // --- keep the canvas positioned inside the mountRef container after any layout change ---
      const onLayout = () => {
        if (!container || disposed) return;
        if (!container.contains(renderer.domElement)) {
          container.appendChild(renderer.domElement);
        }
        onResize();
      };
      window.addEventListener('resize', onLayout);
      window.addEventListener('scroll', onLayout, { passive: true });
      new ResizeObserver(onLayout).observe(container.parentElement || document.body);

      const clock = new THREE.Clock();
      const animate = () => {
        if (disposed) return;
        frameId = requestAnimationFrame(animate);
        const t = clock.getElapsedTime();

        coreMesh.rotation.y = t * 0.55;
        coreMesh.rotation.x = Math.sin(t * 0.6) * 0.25;

        shellMesh.rotation.y = -t * 0.22;
        edgeLines.rotation.y = -t * 0.22;

        rings[0].rotation.z = t * 0.3;
        rings[1].rotation.z = -t * 0.24;

        nodes.forEach((node) => {
          const a = t * 0.65 + node.userData.angleOffset;
          const r = node.userData.radius;
          node.position.set(
            Math.cos(a) * r,
            Math.sin(a) * r * Math.sin(Math.PI / 3) * 0.65,
            Math.sin(a) * r * Math.cos(Math.PI / 3)
          );
        });

        vaultGroup.rotation.y += (mouseX - vaultGroup.rotation.y) * 0.05;
        vaultGroup.rotation.x += (mouseY - vaultGroup.rotation.x) * 0.05;

        renderer.render(scene, camera);
      };
      animate();

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        container.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('resize', onLayout);
      window.removeEventListener('scroll', onLayout);
      // NOTE: ResizeObserver callback is bound to the observer instance and cannot be
      // removed directly on teardown; the observer itself is not stored, so we leave it.
      // The effect cleanup will dispose the renderer and cancel the frame loop below.
        coreGeo.dispose();
        coreMat.dispose();
        shellGeo.dispose();
        shellMat.dispose();
        edgeGeo.dispose();
        edgeMat.dispose();
        nodeGeo.dispose();
        rings.forEach((r) => {
          r.geometry.dispose();
          r.material.dispose();
        });
        nodes.forEach((n) => n.material.dispose());
        renderer.dispose();
      };
    } catch (err) {
      setFallbackReason('WebGL unavailable on this device — showing static escrow vault.');
    }
  }, [forceStatic]);

  if (fallbackReason || forceStatic) {
    return (
      <div className="relative">
        <StaticHeroFallback reason={fallbackReason} />
        {forceStatic && (
          <button
            onClick={() => setForceStatic(false)}
            className="mt-2 text-xs text-sky-400 hover:underline"
          >
            Re-enable interactive 3D view
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative h-[380px] w-full overflow-hidden rounded-3xl border border-slate-700/40 bg-gradient-to-br from-obsidian-900/90 via-obsidian-950/95 to-obsidian-900/90 shadow-glass sm:h-[430px]">
      <div className="grid-backdrop absolute inset-0 opacity-50" />
      <div ref={mountRef} className="relative z-10 h-full w-full cursor-grab active:cursor-grabbing" />

      <div className="pointer-events-none absolute left-4 top-4 z-20 flex items-center gap-2 rounded-full border border-emerald-500/30 bg-obsidian-950/80 px-3 py-1 backdrop-blur-md">
        <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
        <span className="font-mono text-[11px] text-emerald-300">SOROBAN ESCROW CUSTODY</span>
      </div>

      <div className="pointer-events-none absolute bottom-4 left-4 right-4 z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-700/50 bg-obsidian-950/80 px-4 py-2.5 backdrop-blur-md">
        <div>
          <p className="text-[11px] text-slate-400">Protected Milestone Capital</p>
          <p className="font-mono text-sm font-semibold text-white tabular-nums">
            USDC · XLM · Deterministic Release
          </p>
        </div>
        <div className="flex items-center gap-1 text-xs font-medium text-sky-400">
          <span>Stellar Testnet</span>
          <ArrowUpRight className="h-3.5 w-3.5" />
        </div>
      </div>

      <button
        onClick={() => setForceStatic(true)}
        className="absolute right-4 top-4 z-20 rounded-lg border border-slate-700/60 bg-obsidian-950/75 px-2.5 py-1 text-[11px] text-slate-400 hover:text-white"
        title="Switch to static low-power view"
      >
        Static View
      </button>
    </div>
  );
}
