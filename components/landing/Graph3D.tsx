'use client';

import { useEffect, useRef } from 'react';
import { makeGraph, frame, planPath, sceneFor } from '@/utils/graph3d.mjs';

/**
 * 랜딩 배경 — 천천히 도는 3D 그래프. 노드는 에이전트·지식, 간선 위의 점은 오가는 신호다.
 * 읽고 있는 절(scene)에 따라 장면이 바뀐다: 계획 경로에 불이 들어오고, 실행 중에는 신호가 빨라지고,
 * 채점을 통과하면 경로 색이 바뀐다. 무엇을 어디에 그릴지는 utils/graph3d.mjs 가 정한다.
 *
 * 움직임을 줄이도록 설정한 기기에서는 장면이 바뀔 때만 한 번 그린다. 탭이 가려지면 쉰다.
 */
export function Graph3D({ scene = 'hero', className = '' }: { scene?: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const target = useRef(sceneFor(scene));
  const redraw = useRef<() => void>(() => {});

  useEffect(() => {
    target.current = sceneFor(scene);
    redraw.current();
  }, [scene]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const graph = makeGraph(window.innerWidth < 640 ? 70 : 150, 20261209);
    const path = planPath(graph, 7);
    const pointer = { x: 0, y: 0 };
    const eased = { x: 0, y: 0 };
    const now = { ...target.current, good: 0 };
    let width = 0, height = 0, raf = 0, last = performance.now(), clock = 12, pulseClock = 12;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = () => {
      const stamp = performance.now();
      const dt = still ? 0 : Math.min(0.05, (stamp - last) / 1000);
      last = stamp;
      // 장면 값은 목표로 조금씩 다가간다 — 절이 바뀔 때 뚝 끊기지 않게. 움직임을 줄인 기기에서는 바로 맞춘다.
      const k = still ? 1 : 0.045;
      const to = target.current;
      const wide = width >= 1024;
      now.shift += ((wide ? to.shift : 0) - now.shift) * k;          // 좁은 화면에서는 글 뒤 가운데에 둔다
      now.zoom += (to.zoom - now.zoom) * k;
      now.lit += (to.lit - now.lit) * k;
      now.energy += (to.energy - now.energy) * k;
      now.dim += ((wide ? to.dim : Math.min(to.dim, 0.42)) - now.dim) * k;
      now.good += ((to.tint === 'good' ? 1 : 0) - now.good) * k;
      eased.x += (pointer.x - eased.x) * 0.04;
      eased.y += (pointer.y - eased.y) * 0.04;
      clock += dt;
      pulseClock += dt * now.energy;

      const view = { width, height, distance: 3.2, zoom: (width > height ? 1 : 1.2) * now.zoom, cx: width / 2 + width * now.shift };
      const s = frame(graph, clock, view, eased, { path, lit: now.lit, pulseT: pulseClock });
      // 켜진 경로의 색: 평소엔 하늘색, 채점을 통과하면 초록으로 넘어간다
      const g = now.good;
      const litRgb = `${Math.round(125 + (52 - 125) * g)}, ${Math.round(211)}, ${Math.round(252 + (153 - 252) * g)}`;

      ctx.clearRect(0, 0, width, height);
      ctx.globalAlpha = Math.max(0, Math.min(1, now.dim));
      for (const e of s.edges) {
        ctx.lineWidth = e.lit ? 1.8 : 1;
        ctx.strokeStyle = e.lit ? `rgba(${litRgb}, ${Math.min(1, e.alpha * 1.6 + 0.25)})` : `rgba(129, 140, 248, ${e.alpha * 0.7})`;
        ctx.beginPath();
        ctx.moveTo(e.x1, e.y1);
        ctx.lineTo(e.x2, e.y2);
        ctx.stroke();
      }
      for (const p of s.pulses) {
        ctx.fillStyle = p.lit ? `rgba(255, 255, 255, ${Math.min(1, p.alpha + 0.3)})` : `rgba(125, 211, 252, ${Math.min(1, p.alpha)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const n of s.nodes) {
        if (n.hub || n.lit) {
          const reach = n.r * (n.lit ? 7 : 5);
          const glow = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, reach);
          glow.addColorStop(0, n.lit ? `rgba(${litRgb}, ${Math.min(0.6, n.alpha * 0.6)})` : `rgba(129, 140, 248, ${n.alpha * 0.35})`);
          glow.addColorStop(1, 'rgba(129, 140, 248, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(n.x, n.y, reach, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = n.lit ? `rgba(${litRgb}, ${Math.min(1, n.alpha + 0.3)})`
          : n.hub ? `rgba(224, 231, 255, ${n.alpha})` : `rgba(165, 180, 252, ${n.alpha * 0.9})`;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.lit ? Math.max(n.r, 3.2) : n.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (!still) raf = requestAnimationFrame(draw);
    };

    const onPointer = (e: PointerEvent) => {
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    const onResize = () => { resize(); if (still) draw(); };
    const onVisibility = () => {
      cancelAnimationFrame(raf);
      last = performance.now();
      if (!document.hidden && !still) raf = requestAnimationFrame(draw);
    };

    resize();
    draw();
    redraw.current = () => { if (still) draw(); };
    window.addEventListener('resize', onResize);
    if (!still) window.addEventListener('pointermove', onPointer, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelAnimationFrame(raf);
      redraw.current = () => {};
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return <canvas ref={ref} aria-hidden="true" className={`pointer-events-none ${className}`} />;
}
