import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  alphaField,
  analyzeSvgText,
  prepareSvgText,
  ringsToShapes,
  shapesFromSvgText,
  svgToShapes,
  traceAlphaField,
} from '../src/svg.js'

const rect = (fill = '#123456') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect x="10" y="10" width="80" height="60" fill="${fill}"/>
</svg>`

const ringsSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
  <path fill="#000" fill-rule="evenodd" d="M10 10h180v180H10z M45 45h110v110H45z"/>
</svg>`

const strokeSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2">
  <path d="M2 12h20"/>
</svg>`

describe('prepareSvgText', () => {
  it('añade xmlns cuando falta', () => {
    const text = prepareSvgText('<svg viewBox="0 0 10 10"><rect width="5" height="5"/></svg>')
    expect(text).toContain('xmlns="http://www.w3.org/2000/svg"')
  })

  it('rechaza lo que no es un SVG', () => {
    expect(() => prepareSvgText('hola')).toThrow()
    expect(() => prepareSvgText('')).toThrow()
  })
})

describe('shapesFromSvgText (vectorial)', () => {
  it('extrae el rectángulo con su área', () => {
    const shapes = shapesFromSvgText(rect())
    expect(shapes).toHaveLength(1)
    const area = Math.abs(THREE.ShapeUtils.area(shapes[0].getPoints(16)))
    expect(area).toBeCloseTo(80 * 60, 0)
  })

  it('ignora el color: la silueta es la misma', () => {
    const a = shapesFromSvgText(rect('#ff0000'))
    const b = shapesFromSvgText(rect('#00ff00'))
    expect(a).toHaveLength(b.length)
    expect(Math.abs(THREE.ShapeUtils.area(a[0].getPoints(16)))).toBeCloseTo(
      Math.abs(THREE.ShapeUtils.area(b[0].getPoints(16))),
      1,
    )
  })

  it('respeta el agujero con fill-rule evenodd', () => {
    const shapes = shapesFromSvgText(ringsSvg)
    expect(shapes).toHaveLength(1)
    expect(shapes[0].holes).toHaveLength(1)
  })

  it('no devuelve nada para un SVG solo de trazo', () => {
    expect(shapesFromSvgText(strokeSvg)).toHaveLength(0)
  })
})

describe('analyzeSvgText', () => {
  it('detecta que un SVG de trazo necesita trazado', () => {
    const info = analyzeSvgText(strokeSvg)
    expect(info.hasFills).toBe(false)
    expect(info.needsRaster).toBe(true)
  })

  it('no rasteriza un SVG relleno normal', () => {
    const info = analyzeSvgText(rect())
    expect(info.hasFills).toBe(true)
    expect(info.needsRaster).toBe(false)
  })
})

describe('svgToShapes', () => {
  it('usa el camino vectorial cuando hay rellenos', async () => {
    const { shapes, source } = await svgToShapes(rect())
    expect(source).toBe('vector')
    expect(shapes.length).toBe(1)
  })
})

describe('traceAlphaField', () => {
  const squareField = () => {
    const width = 20
    const height = 20
    const field = new Float32Array(width * height)
    for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) field[y * width + x] = 1
    return { field, width, height }
  }

  const ringArea = (points) => {
    let area = 0
    for (let i = 0; i < points.length; i++) {
      const a = points[i]
      const b = points[(i + 1) % points.length]
      area += a.x * b.y - b.x * a.y
    }
    return Math.abs(area / 2)
  }

  it('extrae un cuadrado como un anillo cerrado', () => {
    const { field, width, height } = squareField()
    const rings = traceAlphaField(field, width, height)
    expect(rings).toHaveLength(1)
    // Las esquinas se chaflanan medio píxel: el área queda a menos de 1 px² de 100.
    expect(Math.abs(ringArea(rings[0]) - 100)).toBeLessThan(1)
  })

  it('separa exterior y agujero y los anida', () => {
    const width = 30
    const height = 30
    const field = new Float32Array(width * height)
    for (let y = 5; y < 25; y++) {
      for (let x = 5; x < 25; x++) {
        const insideHole = x >= 12 && x < 18 && y >= 12 && y < 18
        field[y * width + x] = insideHole ? 0 : 1
      }
    }
    const rings = traceAlphaField(field, width, height)
    expect(rings).toHaveLength(2)
    const shapes = ringsToShapes(rings)
    expect(shapes).toHaveLength(1)
    expect(shapes[0].holes).toHaveLength(1)
  })

  it('devuelve vacío si no hay nada', () => {
    const field = new Float32Array(100)
    expect(traceAlphaField(field, 10, 10)).toHaveLength(0)
  })
})

describe('alphaField', () => {
  it('recorta un fondo opaco por inundación de color', () => {
    const width = 10
    const height = 10
    const data = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        const isCenter = x >= 3 && x < 7 && y >= 3 && y < 7
        const value = isCenter ? 0 : 255
        data[i] = value
        data[i + 1] = value
        data[i + 2] = value
        data[i + 3] = 255
      }
    }
    const field = alphaField(data, width, height)
    expect(field[0]).toBe(0) // esquina: fondo
    expect(field[5 * width + 5]).toBe(1) // centro: logo
  })
})
