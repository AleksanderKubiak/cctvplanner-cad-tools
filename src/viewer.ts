// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools. This program is free software: you can
// redistribute it and/or modify it under the terms of the GNU General Public
// License, version 3 or (at your option) any later version.
/**
 * The drawing on screen: wheel or pinch to zoom about the pointer, drag to
 * pan, double-click to fit. Redrawn from the drawing's own lines at every
 * zoom, so it stays sharp; only the part on screen is drawn.
 */
import { renderScene, type Scene } from './cad/draw';

export class Viewer {
  private scene: Scene | null = null;
  /** device px = scene unit * k + (ox, oy); scene units are drawing units. */
  private k = 1;
  /** The scale that fits the drawing, which zooming is measured against. */
  private fitK = 1;
  private ox = 0;
  private oy = 0;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private frame = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinch: { d: number; mx: number; my: number } | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = this.local(e.clientX, e.clientY);
      this.zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, this.local(e.clientX, e.clientY));
      this.pinch = null;
    });
    canvas.addEventListener('pointermove', (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (!prev) return;
      const cur = this.local(e.clientX, e.clientY);
      this.pointers.set(e.pointerId, cur);
      if (this.pointers.size === 1) {
        this.ox += cur.x - prev.x;
        this.oy += cur.y - prev.y;
        this.request();
      } else if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const mx = (a.x + b.x) / 2; const my = (a.y + b.y) / 2;
        if (this.pinch && this.pinch.d > 0) {
          this.ox += mx - this.pinch.mx;
          this.oy += my - this.pinch.my;
          this.zoomAt(mx, my, d / this.pinch.d);
        }
        this.pinch = { d, mx, my };
      }
    });
    const up = (e: PointerEvent) => { this.pointers.delete(e.pointerId); this.pinch = null; };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('dblclick', () => this.fit());
  }

  setScene(scene: Scene, refit: boolean): void {
    this.scene = scene;
    if (refit) this.fit(); else this.request();
  }

  fit(): void {
    if (!this.scene) return;
    const { width, height } = this.scene;
    const W = this.canvas.width; const H = this.canvas.height;
    // Clear of the zoom buttons (top right) and the hint (bottom left).
    const d = this.dpr;
    // On a phone the buttons sit in a row along the top instead.
    const narrow = W / d < 560;
    const left = (narrow ? 14 : 24) * d; const right = (narrow ? 14 : 64) * d;
    const top = (narrow ? 64 : 24) * d; const bottom = (narrow ? 60 : 40) * d;
    this.k = Math.min((W - left - right) / width, (H - top - bottom) / height);
    this.fitK = this.k;
    this.ox = left + (W - left - right - width * this.k) / 2;
    this.oy = top + (H - top - bottom - height * this.k) / 2;
    this.request();
  }

  /** Zoom about the middle of the view (the + and - buttons). */
  zoomBy(f: number): void {
    this.zoomAt(this.canvas.width / 2, this.canvas.height / 2, f);
  }

  /** The part of the drawing on screen, in scene units. */
  viewWindow(): { x: number; y: number; w: number; h: number } {
    return { x: -this.ox / this.k, y: -this.oy / this.k, w: this.canvas.width / this.k, h: this.canvas.height / this.k };
  }

  /** Pointer position in device pixels of the canvas. */
  private local(cx: number, cy: number) {
    const r = this.canvas.getBoundingClientRect();
    return { x: (cx - r.left) * this.dpr, y: (cy - r.top) * this.dpr };
  }

  private zoomAt(x: number, y: number, f: number): void {
    // From a twentieth of the whole drawing to about a millionth of it.
    const k = Math.min(Math.max(this.k * f, this.fitK / 20), this.fitK * 1e6);
    const g = k / this.k;
    this.ox = x - (x - this.ox) * g;
    this.oy = y - (y - this.oy) * g;
    this.k = k;
    this.request();
  }

  private resize(): void {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width * this.dpr));
    const h = Math.max(1, Math.round(r.height * this.dpr));
    if (w === this.canvas.width && h === this.canvas.height) return;
    const first = this.canvas.width <= 300;
    this.canvas.width = w;
    this.canvas.height = h;
    if (first) this.fit(); else this.request();
  }

  private request(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  private draw(): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.scene) return;
    renderScene(ctx, this.scene, { k: this.k, ox: this.ox, oy: this.oy }, this.canvas.width, this.canvas.height, {
      hairline: this.dpr,
      minText: 5 * this.dpr,
    });
  }
}
