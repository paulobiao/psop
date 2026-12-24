import { useEffect, useRef, useState } from 'react';
import { globeToneColor, type GlobeSite } from './globeSites';
import './globe.css';

/**
 * Layer 1 of the Overview: the globe is navigation, not decoration.
 * Sites are markers in their real state colour; clicking one rotates the
 * globe to it, dives in, and opens that site's page (layer 2). Sites with
 * no known location stay in the list as "Location not set" — no marker is
 * invented for them. Canvas only, no external dependency.
 */
const LAND: Array<[number, number, number, number]> = [
  [72, -168, 55, -95], [55, -130, 25, -65], [30, -118, 15, -86], [15, -92, 7, -77],
  [12, -78, -5, -50], [-5, -75, -20, -40], [-20, -70, -40, -55], [-40, -74, -55, -66],
  [70, -20, 58, 30], [58, -10, 43, 30], [43, -10, 36, 28], [60, 30, 45, 60],
  [35, -17, 15, 35], [15, -17, -5, 42], [-5, 12, -35, 36],
  [72, 30, 50, 140], [50, 45, 35, 125], [35, 68, 8, 97], [35, 97, 20, 122], [45, 125, 35, 142],
  [-12, 113, -38, 154], [-38, 166, -46, 178],
];
const isLand = (lat: number, lon: number) =>
  LAND.some(([top, left, bottom, right]) => lat <= top && lat >= bottom && lon >= left && lon <= right);

interface GlobePoint { lat: number; lon: number; land: boolean }
const POINTS: GlobePoint[] = (() => {
  const points: GlobePoint[] = [];
  const total = 5200;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < total; i += 1) {
    const y = 1 - (i / (total - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    const lat = (Math.asin(y) * 180) / Math.PI;
    const lon = (Math.atan2(Math.sin(theta) * r, Math.cos(theta) * r) * 180) / Math.PI;
    points.push({ lat, lon, land: isLand(lat, lon) });
  }
  return points;
})();

export default function GlobeOverview({ sites, onOpen }: {
  sites: GlobeSite[];
  onOpen: (siteId: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sitesRef = useRef(sites);
  sitesRef.current = sites;
  const [diving, setDiving] = useState<string | null>(null);
  const diveRef = useRef<{ site: GlobeSite; frames: number } | null>(null);

  const open = (site: GlobeSite) => {
    if (!site.location) { onOpen(site.id); return; }
    if (diveRef.current) return;
    setDiving(site.id);
    diveRef.current = { site, frames: 0 };
  };
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    let width = 0; let height = 0; let raf = 0;
    let rot = (52 * Math.PI) / 180; let tilt = 0.32; let zoom = 1; let zoomTarget = 1;
    let dragging = false; let lastX = 0; let lastY = 0; let moved = 0;
    const markers = new Map<string, { x: number; y: number; z: number }>();

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth; height = canvas.clientHeight;
      canvas.width = width * dpr; canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const project = (lat: number, lon: number, cx: number, cy: number, radius: number) => {
      const phi = (lat * Math.PI) / 180;
      const lambda = (lon * Math.PI) / 180 + rot;
      const x = Math.cos(phi) * Math.sin(lambda);
      const y = Math.sin(phi);
      const z = Math.cos(phi) * Math.cos(lambda);
      const y2 = y * Math.cos(tilt) - z * Math.sin(tilt);
      const z2 = y * Math.sin(tilt) + z * Math.cos(tilt);
      return { x: cx + x * radius, y: cy - y2 * radius, z: z2 };
    };

    const draw = (now: number) => {
      ctx.clearRect(0, 0, width, height);
      const cx = width * 0.64; const cy = height * 0.54;
      const radius = Math.min(width, height) * 0.40 * zoom;
      const halo = ctx.createRadialGradient(cx, cy, radius * 0.7, cx, cy, radius * 1.45);
      halo.addColorStop(0, 'rgba(53,170,244,.16)'); halo.addColorStop(1, 'rgba(53,170,244,0)');
      ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, radius * 1.45, 0, 7); ctx.fill();
      const disc = ctx.createRadialGradient(cx - radius * 0.35, cy - radius * 0.4, radius * 0.1, cx, cy, radius);
      disc.addColorStop(0, '#10365e'); disc.addColorStop(0.65, '#0a2242'); disc.addColorStop(1, '#061426');
      ctx.fillStyle = disc; ctx.beginPath(); ctx.arc(cx, cy, radius, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(94,200,240,.35)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(cx, cy, radius, 0, 7); ctx.stroke();
      ctx.strokeStyle = 'rgba(94,180,220,.10)';
      for (let lat = -60; lat <= 60; lat += 30) {
        ctx.beginPath(); let started = false;
        for (let lon = -180; lon <= 180; lon += 3) {
          const p = project(lat, lon, cx, cy, radius);
          if (p.z > 0.02) { if (started) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); started = true; }
          else started = false;
        }
        ctx.stroke();
      }
      for (const point of POINTS) {
        const p = project(point.lat, point.lon, cx, cy, radius);
        if (p.z <= 0.03) continue;
        const alpha = 0.15 + 0.85 * p.z;
        ctx.fillStyle = point.land ? `rgba(120,215,250,${0.75 * alpha})` : `rgba(70,130,180,${0.20 * alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, point.land ? Math.min(1.55 * zoom, 2.4) : 1.0, 0, 7);
        ctx.fill();
      }
      const located = sitesRef.current.filter((site) => site.location);
      ctx.strokeStyle = 'rgba(53,211,244,.28)'; ctx.lineWidth = 1.1;
      for (let i = 0; i < located.length; i += 1) for (let j = i + 1; j < located.length; j += 1) {
        const a = located[i].location!; const b = located[j].location!;
        ctx.beginPath(); let started = false;
        for (let t = 0; t <= 1.0001; t += 0.04) {
          const lift = 1 + Math.sin(t * Math.PI) * 0.16;
          const p = project(a.lat + (b.lat - a.lat) * t, a.lon + (b.lon - a.lon) * t, cx, cy, radius * lift);
          if (p.z > 0.05) { if (started) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); started = true; }
          else started = false;
        }
        ctx.stroke();
      }
      const pulse = (now % 1800) / 1800;
      markers.clear();
      for (const site of located) {
        const p = project(site.location!.lat, site.location!.lon, cx, cy, radius);
        markers.set(site.id, p);
        if (p.z <= 0.05) continue;
        const color = globeToneColor(site.tone);
        ctx.strokeStyle = color; ctx.globalAlpha = (1 - pulse) * 0.55; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(p.x, p.y, 8 + pulse * 20, 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
        ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = 14;
        ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(232,242,250,.95)';
        ctx.font = '600 13px -apple-system, "Segoe UI", Roboto, sans-serif';
        ctx.fillText(site.name, p.x + 14, p.y - 6);
        ctx.fillStyle = 'rgba(147,174,196,.95)';
        ctx.font = '12px -apple-system, "Segoe UI", Roboto, sans-serif';
        ctx.fillText(site.label, p.x + 14, p.y + 12);
      }
      const dive = diveRef.current;
      if (!dragging && !dive) rot += 0.0016;
      zoom += (zoomTarget - zoom) * 0.055;
      if (dive?.site.location) {
        zoomTarget = 2.6;
        const targetRot = (-dive.site.location.lon * Math.PI) / 180;
        const diff = (((targetRot - rot + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        rot += diff * 0.06;
        tilt += ((dive.site.location.lat * Math.PI) / 180 * 0.75 - tilt) * 0.06;
        dive.frames += 1;
        if (dive.frames > 52) {
          const { id } = dive.site;
          diveRef.current = null; zoomTarget = 1; zoom = 1; tilt = 0.32;
          onOpen(id);
        }
      }
      raf = window.requestAnimationFrame(draw);
    };
    raf = window.requestAnimationFrame(draw);

    const down = (event: PointerEvent) => {
      dragging = true; moved = 0; lastX = event.clientX; lastY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (!dragging) return;
      moved += Math.abs(event.clientX - lastX) + Math.abs(event.clientY - lastY);
      rot += (event.clientX - lastX) * 0.005;
      tilt = Math.max(-0.9, Math.min(0.9, tilt + (event.clientY - lastY) * 0.003));
      lastX = event.clientX; lastY = event.clientY;
    };
    const up = (event: PointerEvent) => {
      dragging = false;
      if (moved > 6) return;
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left; const y = event.clientY - rect.top;
      for (const site of sitesRef.current) {
        const marker = markers.get(site.id);
        if (marker && marker.z > 0.05 && Math.hypot(x - marker.x, y - marker.y) < 34) {
          openRef.current(site);
          return;
        }
      }
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
    };
  }, [onOpen]);

  const needsReview = sites.filter((site) => site.tone === 'warning' || site.tone === 'critical').length;
  const totalDevices = sites.reduce((sum, site) => sum + site.devices, 0);

  return (
    <section className="globe-layer" aria-label="Sites on the globe">
      <canvas ref={canvasRef} className="globe-canvas" />
      <div className="globe-title">
        <div className="globe-kicker">Physical Security Observability</div>
        <h1>Every site.<br />One honest picture.</h1>
        <p>Choose a site. PSOP shows only what the equipment itself proved — nothing inherited, nothing assumed.</p>
        <div className="globe-verdict">
          {sites.length} site{sites.length === 1 ? '' : 's'} · {needsReview ? `${needsReview} need${needsReview === 1 ? 's' : ''} review` : 'all operational'}
        </div>
      </div>
      <div className="globe-hint">Drag to rotate<br />Click a marker to dive in</div>
      <div className="globe-sites">
        {sites.map((site) => (
          <button key={site.id} type="button" className="globe-site-card" onClick={() => open(site)}
            disabled={diving !== null} aria-label={`Open ${site.name}`}>
            <span className="globe-site-dot" style={{ background: globeToneColor(site.tone), boxShadow: `0 0 10px ${globeToneColor(site.tone)}` }} />
            <span className="globe-site-text">
              <b>{site.name}</b>
              <span>{site.location ? site.location.label : 'Location not set'} · {site.detail}</span>
              <span className="globe-site-state" style={{ color: globeToneColor(site.tone) }}>{site.label}</span>
            </span>
            <span className="globe-site-go">→</span>
          </button>
        ))}
        {sites.length === 0 && <p className="globe-empty">No sites yet. Register a site to see it here.</p>}
      </div>
      <div className="globe-foot"><b>{totalDevices} devices</b> across {sites.length} site{sites.length === 1 ? '' : 's'}</div>
    </section>
  );
}
