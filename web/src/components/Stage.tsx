import { useEffect, useRef, useState } from 'react'
import Icon from './Icons'

// Each foil strip tumbles in world space. Project its four corners with a perspective camera.
// The canvas is decorative: the poster and entire booking flow work without motion or canvas.
export default function Stage() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    const el = canvas.current
    const hero = el?.parentElement
    if (!el || !hero || paused || !window.matchMedia || !window.IntersectionObserver || !window.ResizeObserver) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const ctx = el.getContext('2d')
    if (!ctx) return
    let w = 0, h = 0
    let visible = false
    let frame = 0
    let last = 0
    let t = 0
    let targetX = 0, targetY = 0, cameraX = 0, cameraY = 0
    const foils = Array.from({ length: 78 }, (_, i) => ({
      x: Math.random(), y: Math.random(), z: 0.55 + Math.random() * 1.8,
      speed: 0.025 + Math.random() * 0.035, angle: i * 2.4, spin: 1 + Math.random() * 2,
      color: ['#ffffff', '#d6afff', '#ffb4e1', '#ada0ff'][i % 4],
    }))
    const resize = () => {
      const dpr = Math.min(devicePixelRatio, 1.5)
      w = el.clientWidth
      h = el.clientHeight
      el.width = Math.round(w * dpr)
      el.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const draw = (ms: number) => {
      frame = requestAnimationFrame(draw)
      if (ms - last < 30) return
      t += Math.min((ms - last) / 1000, 0.06)
      last = ms
      cameraX += (targetX - cameraX) * 0.1
      cameraY += (targetY - cameraY) * 0.1
      ctx.clearRect(0, 0, w, h)
      for (const f of foils) {
        const angle = f.angle + t * f.spin
        const z = f.z + Math.sin(angle * 0.3) * 0.13
        const y = ((f.y + t * f.speed) % 1) * 1.28 - 0.14
        const x = f.x + Math.sin(angle * 0.62) * 0.04
        const cx = x*w - cameraX*48/z, cy = y*h - cameraY*30/z
        const cos = Math.cos(angle), sin = Math.sin(angle)
        const tilt = Math.sin(angle * 1.7)
        ctx.fillStyle = f.color
        ctx.globalAlpha = Math.max(0, Math.min(0.8, x * 1.9 - 0.4, (1-y)*3)) * (0.35 + 0.65*Math.abs(tilt))
        ctx.beginPath()
        for (let j = 0; j < 4; j++) {
          const u = j === 0 || j === 3 ? -3 : 3
          const v = j < 2 ? -1.25 : 1.25
          const scale = 1 / (z + v * Math.cos(angle*1.7) / 400)
          ctx.lineTo(cx + (u*cos - v*tilt*sin)*scale, cy + (u*sin + v*tilt*cos)*scale)
        }
        ctx.fill()
      }
    }
    const update = () => {
      cancelAnimationFrame(frame)
      if (visible && !document.hidden && !reduced.matches) frame = requestAnimationFrame(draw)
      else ctx.clearRect(0, 0, el.width, el.height)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      const rect = el.getBoundingClientRect()
      targetX = (e.clientX - rect.left) / rect.width - 0.5
      targetY = (e.clientY - rect.top) / rect.height - 0.5
    }
    const reset = () => { targetX = targetY = 0 }
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update() })
    const sizing = new ResizeObserver(resize)
    sizing.observe(el)
    observer.observe(el)
    hero.addEventListener('pointermove', move)
    hero.addEventListener('pointerleave', reset)
    reduced.addEventListener('change', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      cancelAnimationFrame(frame)
      sizing.disconnect()
      observer.disconnect()
      hero.removeEventListener('pointermove', move)
      hero.removeEventListener('pointerleave', reset)
      reduced.removeEventListener('change', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [paused])

  return <>
    <canvas className="stage-fx" ref={canvas} aria-hidden="true" />
    <button type="button" className="motion circle" aria-label={paused ? 'Resume animation' : 'Pause animation'}
      onClick={() => setPaused(!paused)}>
      <Icon name={paused ? 'play' : 'pause'} size={15} fill={paused} />
    </button>
  </>
}
