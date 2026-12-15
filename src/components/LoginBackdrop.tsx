"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

// Dezenter WebGL-Hintergrund für den Login: eine langsam drehende Ideen-Konstellation.

const COLORS = ["#C084FC", "#22D3EE", "#A3E635", "#FB923C", "#F472B6"];

function makeDotTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.8)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export default function LoginBackdrop() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      return; // ohne WebGL bleibt der Hintergrund einfach leer
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 1, 100);
    camera.position.set(0, 0, 26);

    const world = new THREE.Group();
    scene.add(world);

    // Knoten: Zentrum, Äste auf einer Kugel, Blätter um die Äste
    const positions: number[] = [];
    const colors: number[] = [];
    const sizes: number[] = [];
    const lines: number[] = [];
    const lineColors: number[] = [];
    const color = new THREE.Color();
    const push = (v: THREE.Vector3, hex: string, size: number) => {
      positions.push(v.x, v.y, v.z);
      color.set(hex);
      colors.push(color.r, color.g, color.b);
      sizes.push(size);
    };
    const link = (a: THREE.Vector3, b: THREE.Vector3, hex: string, alpha: number) => {
      lines.push(a.x, a.y, a.z, b.x, b.y, b.z);
      color.set(hex).multiplyScalar(alpha);
      lineColors.push(color.r, color.g, color.b, color.r, color.g, color.b);
    };

    const center = new THREE.Vector3();
    push(center, "#7C3AED", 1.6);
    const branchCount = 6;
    for (let i = 0; i < branchCount; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / branchCount);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const branch = new THREE.Vector3().setFromSphericalCoords(6.5, phi, theta);
      const hex = COLORS[i % COLORS.length];
      push(branch, hex, 1.0);
      link(center, branch, hex, 0.55);
      const leaves = 3 + (i % 3);
      for (let j = 0; j < leaves; j++) {
        const dir = new THREE.Vector3().randomDirection().multiplyScalar(2.2 + Math.random() * 1.8);
        const leaf = branch.clone().add(dir).add(branch.clone().normalize().multiplyScalar(1.5));
        push(leaf, hex, 0.55);
        link(branch, leaf, hex, 0.3);
      }
    }

    const dot = makeDotTexture();
    const nodeGeo = new THREE.BufferGeometry();
    nodeGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    nodeGeo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    nodeGeo.setAttribute("size", new THREE.Float32BufferAttribute(sizes, 1));
    const nodeMat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: dot }, uScale: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute float size;
        varying vec3 vColor;
        uniform float uScale;
        void main() {
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * uScale * 260.0 / -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec3 vColor;
        void main() {
          vec4 t = texture2D(uMap, gl_PointCoord);
          gl_FragColor = vec4(vColor, t.a);
        }
      `,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    world.add(new THREE.Points(nodeGeo, nodeMat));

    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
    lineGeo.setAttribute("color", new THREE.Float32BufferAttribute(lineColors, 3));
    const lineMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    world.add(new THREE.LineSegments(lineGeo, lineMat));

    // Feiner Sternenstaub
    const dust: number[] = [];
    for (let i = 0; i < 500; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(14 + Math.random() * 30);
      dust.push(v.x, v.y, v.z);
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.Float32BufferAttribute(dust, 3));
    const dustMat = new THREE.PointsMaterial({
      size: 0.12,
      color: "#6B6B88",
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });
    scene.add(new THREE.Points(dustGeo, dustMat));

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const pointer = new THREE.Vector2();
    const onPointer = (e: PointerEvent) => {
      pointer.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("pointermove", onPointer);

    const resize = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      nodeMat.uniforms.uScale.value = renderer.getPixelRatio() * Math.min(1.2, h / 800);
      // Konstellation rechts neben die Login-Karte schieben, wenn Platz da ist
      world.position.x = w > 900 ? 7 : 0;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = (now - start) / 1000;
      world.rotation.y = t * 0.06;
      world.rotation.x = Math.sin(t * 0.05) * 0.25;
      camera.position.x += (pointer.x * 1.6 - camera.position.x) * 0.03;
      camera.position.y += (-pointer.y * 1.2 - camera.position.y) * 0.03;
      camera.lookAt(0, 0, 0);
      renderer.render(scene, camera);
      if (!reduced) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener("pointermove", onPointer);
      nodeGeo.dispose();
      nodeMat.dispose();
      lineGeo.dispose();
      lineMat.dispose();
      dustGeo.dispose();
      dustMat.dispose();
      dot.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={ref} className="login-bg" aria-hidden="true" />;
}
