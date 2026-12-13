// SVG → formas para extruir.
//
// Dos caminos:
//  1. Vectorial (exacto): el SVG tiene formas rellenas y nada raro → SVGLoader.
//  2. Trazado (fiel): el SVG usa trazos, texto, imágenes… → se rasteriza a un
//     canvas a alta resolución y se extraen los contornos con marching squares.
//     Así funciona CUALQUIER SVG que el navegador sepa dibujar.
//
// El color se ignora a propósito: solo importa la silueta. El material del
// cristal pone el color.

import * as THREE from 'three'
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js'

const RASTER_SIZE = 1024
const EPSILON = 1e-6

/**
 * Comprueba que el texto parece un SVG y devuelve el documento listo para
 * parsear. Añade xmlns si falta (un SVG sin él no se puede parsear como XML).
 */
export function prepareSvgText(svgText) {
  let text = String(svgText ?? '').trim()
  if (!text) throw new Error('El SVG está vacío.')

  // Puede venir con declaración XML, comentarios o BOM por delante.
  const start = text.search(/<svg[\s>]/i)
  if (start < 0) throw new Error('No parece un SVG: falta la etiqueta <svg>.')
  text = text.slice(start)

  if (!/xmlns\s*=/i.test(text.slice(0, text.indexOf('>') + 1))) {
    text = text.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"')
  }
  return text
}

/** Info para decidir el camino: rellenos disponibles, trazos/texto, etc. */
export function analyzeSvgText(svgText) {
  const text = prepareSvgText(svgText)
  const data = new SVGLoader().parse(text)

  let fillPaths = 0
  let strokeOnly = 0
  for (const path of data.paths) {
    const style = path.userData?.style ?? {}
    const fill = style.fill
    const stroke = style.stroke
    const opacity = Number(style.opacity ?? 1)
    const fillOpacity = Number(style.fillOpacity ?? 1)
    const strokeOpacity = Number(style.strokeOpacity ?? 1)
    if (opacity <= 0) continue
    if (fill !== 'none' && fill !== undefined && fillOpacity > 0) fillPaths++
    else if (stroke !== 'none' && stroke !== undefined && strokeOpacity > 0) strokeOnly++
  }

  // SVGLoader no dibuja texto, imágenes ni <use> complejos.
  const hasUnsupported = /<(text|image|foreignObject)\b/i.test(text)

  return {
    hasFills: fillPaths > 0,
    strokeOnly,
    needsRaster: hasUnsupported || strokeOnly > 0,
  }
}

/**
 * Convierte un SVG en `THREE.Shape[]`.
 * @returns {Promise<{ shapes: THREE.Shape[], source: 'vector'|'raster' }>}
 */
export async function svgToShapes(svgText, options = {}) {
  const text = prepareSvgText(svgText)
  const info = analyzeSvgText(text)

  const vectorShapes = info.hasFills ? shapesFromSvgText(text) : []

  if (vectorShapes.length && !info.needsRaster) {
    return { shapes: vectorShapes, source: 'vector' }
  }

  // Trazado: solo posible en un navegador (canvas real).
  if (typeof document !== 'undefined' && document.createElement) {
    try {
      const rasterShapes = await shapesFromRaster(text, options)
      if (rasterShapes.length) return { shapes: rasterShapes, source: 'raster' }
    } catch (error) {
      if (!vectorShapes.length) throw error
      // Si había rellenos, mejor algo que nada.
    }
  }

  if (vectorShapes.length) return { shapes: vectorShapes, source: 'vector' }

  throw new Error('No se pudo interpretar el SVG: no tiene formas visibles.')
}

/** Camino vectorial: todas las formas rellenas del SVG, con sus agujeros. */
export function shapesFromSvgText(svgText) {
  const data = new SVGLoader().parse(prepareSvgText(svgText))
  const shapes = []

  for (const path of data.paths) {
    const style = path.userData?.style ?? {}
    if (style.fill === 'none') continue
    if (Number(style.opacity ?? 1) <= 0) continue
    if (Number(style.fillOpacity ?? 1) <= 0) continue

    for (const shape of SVGLoader.createShapes(path)) {
      if (Math.abs(shapeArea(shape)) > EPSILON) shapes.push(shape)
    }
  }
  return shapes
}

/* ------------------------------------------------------------------ */
/* Trazado por bitmap                                                   */
/* ------------------------------------------------------------------ */

async function shapesFromRaster(svgText, { resolution = RASTER_SIZE } = {}) {
  const { data, width, height } = await rasterizeSvg(svgText, resolution)
  const field = alphaField(data, width, height)
  const rings = traceAlphaField(field, width, height, 0.5)
  return ringsToShapes(rings)
}

async function rasterizeSvg(svgText, size) {
  const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)

  try {
    const image = new Image()
    image.decoding = 'sync'
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = () => reject(new Error('El navegador no pudo dibujar el SVG.'))
      image.src = url
    })

    // Aspecto del viewBox: el SVG se dibuja dentro del rectángulo que le doy,
    // así que el rectángulo debe tener su misma proporción para no deformarlo.
    const viewBox = svgText.match(
      /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([-\d.]+)[\s,]+([-\d.]+)\s*["']/i,
    )
    let aspect = viewBox ? Number(viewBox[1]) / Number(viewBox[2]) : 0
    if (!Number.isFinite(aspect) || aspect <= 0) {
      aspect = (image.naturalWidth || 1) / (image.naturalHeight || 1)
    }
    if (!Number.isFinite(aspect) || aspect <= 0) aspect = 1

    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.clearRect(0, 0, size, size)

    const pad = Math.round(size * 0.02)
    const maxSide = size - pad * 2
    const drawWidth = aspect >= 1 ? maxSide : maxSide * aspect
    const drawHeight = aspect >= 1 ? maxSide / aspect : maxSide
    context.drawImage(image, (size - drawWidth) / 2, (size - drawHeight) / 2, drawWidth, drawHeight)

    return {
      data: context.getImageData(0, 0, size, size).data,
      width: size,
      height: size,
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Campo 0..1 a partir del canal alfa. Si el SVG tiene un fondo opaco (esquinas
 * opacas y del mismo color), se elimina por inundación de color desde el borde:
 * así un logo con fondo blanco/negro se recorta igual que uno transparente.
 */
export function alphaField(data, width, height) {
  const field = new Float32Array(width * height)
  for (let i = 0; i < field.length; i++) field[i] = data[i * 4 + 3] / 255

  const corner = (x, y) => {
    const i = (y * width + x) * 4
    return { r: data[i], g: data[i + 1], b: data[i + 2], a: data[i + 3] }
  }

  const corners = [corner(0, 0), corner(width - 1, 0), corner(0, height - 1), corner(width - 1, height - 1)]
  const opaque = corners.every(
    (c) =>
      c.a > 200 &&
      Math.abs(c.r - corners[0].r) < 24 &&
      Math.abs(c.g - corners[0].g) < 24 &&
      Math.abs(c.b - corners[0].b) < 24,
  )

  if (!opaque) return field

  // Inundación desde el borde con tolerancia de color: marca el fondo como 0.
  const { r: fr, g: fg, b: fb } = corners[0]
  const background = new Uint8Array(width * height)
  const stack = new Uint32Array(width * height)
  let top = 0

  const push = (index) => {
    if (background[index]) return
    const i = index * 4
    if (data[i + 3] < 128) return
    if (Math.abs(data[i] - fr) + Math.abs(data[i + 1] - fg) + Math.abs(data[i + 2] - fb) > 90) return
    background[index] = 1
    stack[top++] = index
  }

  for (let x = 0; x < width; x++) {
    push(x)
    push((height - 1) * width + x)
  }
  for (let y = 0; y < height; y++) {
    push(y * width)
    push(y * width + width - 1)
  }

  while (top > 0) {
    const index = stack[--top]
    const x = index % width
    const y = (index / width) | 0
    if (x > 0) push(index - 1)
    if (x < width - 1) push(index + 1)
    if (y > 0) push(index - width)
    if (y < height - 1) push(index + width)
  }

  // Salvaguarda: si la inundación se comió casi todo, no era un fondo.
  let remaining = 0
  for (let i = 0; i < field.length; i++) if (field[i] > 0.5 && !background[i]) remaining++
  if (remaining < field.length * 0.01) return field

  for (let i = 0; i < field.length; i++) if (background[i]) field[i] = 0
  return field
}

/**
 * Isolínea 0.5 de un campo por marching squares con interpolación: los
 * contornos salen suaves (subpíxel), no escalonados.
 * @returns {Array<Array<{x:number,y:number}>>} anillos cerrados en píxeles.
 */
export function traceAlphaField(field, width, height, threshold = 0.5) {
  const at = (x, y) => field[y * width + x]
  const segments = []

  const interpolate = (a, b) => {
    const t = (threshold - a) / (b - a)
    return Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0.5
  }

  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const v0 = at(x, y) // arriba-izquierda
      const v1 = at(x + 1, y) // arriba-derecha
      const v2 = at(x + 1, y + 1) // abajo-derecha
      const v3 = at(x, y + 1) // abajo-izquierda

      const code =
        (v0 >= threshold ? 1 : 0) |
        (v1 >= threshold ? 2 : 0) |
        (v2 >= threshold ? 4 : 0) |
        (v3 >= threshold ? 8 : 0)
      if (code === 0 || code === 15) continue

      const T = { x: x + interpolate(v0, v1), y }
      const R = { x: x + 1, y: y + interpolate(v1, v2) }
      const B = { x: x + interpolate(v3, v2), y: y + 1 }
      const L = { x, y: y + interpolate(v0, v3) }

      const add = (a, b) => segments.push([a, b])
      switch (code) {
        case 1: add(T, L); break
        case 2: add(R, T); break
        case 3: add(R, L); break
        case 4: add(B, R); break
        case 5: {
          const center = (v0 + v1 + v2 + v3) / 4 >= threshold
          if (center) { add(T, R); add(B, L) } else { add(T, L); add(B, R) }
          break
        }
        case 6: add(B, T); break
        case 7: add(B, L); break
        case 8: add(L, B); break
        case 9: add(T, B); break
        case 10: {
          const center = (v0 + v1 + v2 + v3) / 4 >= threshold
          if (center) { add(L, T); add(R, B) } else { add(R, T); add(L, B) }
          break
        }
        case 11: add(R, B); break
        case 12: add(L, R); break
        case 13: add(T, R); break
        case 14: add(L, T); break
        default: break
      }
    }
  }

  return joinRings(segments)
}

function joinRings(segments) {
  const key = (p) => `${p.x.toFixed(5)},${p.y.toFixed(5)}`
  const nodes = new Map()

  for (let i = 0; i < segments.length; i++) {
    const [a, b] = segments[i]
    if (!nodes.has(key(a))) nodes.set(key(a), [])
    if (!nodes.has(key(b))) nodes.set(key(b), [])
    nodes.get(key(a)).push(i)
    nodes.get(key(b)).push(i)
  }

  const used = new Uint8Array(segments.length)
  const rings = []

  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue
    used[i] = 1
    const [start, second] = segments[i]
    const ring = [start, second]
    let current = key(second)
    let closed = false

    while (!closed) {
      const candidates = nodes.get(current) ?? []
      let next = -1
      for (const index of candidates) {
        if (!used[index]) { next = index; break }
      }
      if (next < 0) break
      used[next] = 1
      const [a, b] = segments[next]
      const nextPoint = key(a) === current ? b : a
      if (key(nextPoint) === key(start)) { closed = true; break }
      ring.push(nextPoint)
      current = key(nextPoint)
    }

    if (closed && ring.length >= 3) rings.push(simplifyRing(ring))
  }

  return rings
}

/** Quita puntos colineales y los que están a menos de 0.05 px del anterior. */
function simplifyRing(ring) {
  const result = []
  for (const point of ring) {
    const last = result[result.length - 1]
    if (last && Math.abs(last.x - point.x) < 0.05 && Math.abs(last.y - point.y) < 0.05) continue
    result.push(point)
  }
  if (result.length < 3) return result

  const out = []
  for (let i = 0; i < result.length; i++) {
    const prev = result[(i - 1 + result.length) % result.length]
    const curr = result[i]
    const next = result[(i + 1) % result.length]
    const cross = (curr.x - prev.x) * (next.y - prev.y) - (curr.y - prev.y) * (next.x - prev.x)
    if (Math.abs(cross) > 1e-3) out.push(curr)
  }
  return out.length >= 3 ? out : result
}

/**
 * Convierte anillos (exteriores y agujeros, sin orden garantizado) en
 * `THREE.Shape[]` anidando cada agujero en su contenedor inmediato.
 */
export function ringsToShapes(rings) {
  const loops = rings
    .map((points) => ({ points, area: Math.abs(signedArea(points)) }))
    .filter((loop) => loop.points.length >= 3 && loop.area > EPSILON)
    .sort((a, b) => b.area - a.area)

  // Para cada anillo, cuántos anillos mayores lo contienen.
  const depths = loops.map((loop, index) => {
    let depth = 0
    for (let j = 0; j < loops.length; j++) {
      if (j === index) continue
      if (loops[j].area <= loop.area) continue
      if (pointInPolygon(loop.points[0], loops[j].points)) depth++
    }
    return depth
  })

  const shapes = []
  const shapeByLoop = new Map()

  for (let i = 0; i < loops.length; i++) {
    if (depths[i] % 2 !== 0) continue // agujero
    const shape = pointsToShape(loops[i].points)
    shapeByLoop.set(i, shape)
    shapes.push(shape)
  }

  for (let i = 0; i < loops.length; i++) {
    if (depths[i] % 2 === 0) continue
    // Contenedor inmediato: el anillo exterior más pequeño que lo contiene.
    let parent = -1
    for (let j = 0; j < loops.length; j++) {
      if (j === i || depths[j] % 2 !== 0) continue
      if (!pointInPolygon(loops[i].points[0], loops[j].points)) continue
      if (parent < 0 || loops[j].area < loops[parent].area) parent = j
    }
    if (parent >= 0) {
      const shape = shapeByLoop.get(parent)
      shape?.holes.push(pointsToPath(loops[i].points))
    }
  }

  return shapes
}

function pointsToShape(points) {
  const shape = new THREE.Shape()
  points.forEach((p, index) => (index === 0 ? shape.moveTo(p.x, p.y) : shape.lineTo(p.x, p.y)))
  shape.closePath()
  return shape
}

function pointsToPath(points) {
  const path = new THREE.Path()
  points.forEach((p, index) => (index === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)))
  path.closePath()
  return path
}

function signedArea(points) {
  let area = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    area += a.x * b.y - b.x * a.y
  }
  return area / 2
}

function pointInPolygon(point, polygon) {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]
    const b = polygon[j]
    const intersects =
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y || 1e-12) + a.x
    if (intersects) inside = !inside
  }
  return inside
}

function shapeArea(shape) {
  const points = shape.getPoints(16)
  const outer = Math.abs(signedArea(points))
  let holes = 0
  for (const hole of shape.holes) holes += Math.abs(signedArea(hole.getPoints(16)))
  return outer - holes
}
