# RenderLogo

Renderizador 3D de logos SVG en cristal, con three.js. Cualquier SVG sirve: se extruye, se bisela y se enciende sobre negro.

![Vista previa](docs/render-cristal.png)

## Qué hace

- Toma un SVG y lo convierte en geometría real (no es una imagen).
- Material de cristal con dispersión física (`MeshPhysicalMaterial`), bisel redondo, canto por Fresnel y entorno de estudio procedural.
- Acepta **cualquier** SVG: rellenos, trazos, texto, imágenes incrustadas… El color se ignora; solo importa la silueta.

## Cómo lo usa un SVG

Hay dos caminos:

1. **Vectorial (exacto).** Si el SVG tiene formas rellenas normales, se parsean con `SVGLoader` y se extruyen tal cual.
2. **Trazado (fiel).** Si el SVG usa trazos, texto u otros elementos que no son rellenos, se rasteriza a alta resolución y se extraen los contornos con marching squares. Funciona con todo lo que el navegador sepa dibujar.

## Ejecutar

```bash
npm install
npm run dev        # demo en http://127.0.0.1:5173
npm run build      # build de producción en dist/
npm test           # tests unitarios (vitest + jsdom)
```

Necesita un navegador con WebGL 2.

## La demo

`index.html` monta el logo a la izquierda y un panel a la derecha:

- Arrastra un SVG a la zona de carga (o pulsa para elegirlo).
- Botones de ejemplo: Prisma, Anillo, Estrella, Trazo, Texto, Multicolor.
- Velocidad y bisel ajustables en caliente.

## API

```js
import { createLogoScene } from './src/scene.js'
import logoSvg from './examples/prism.svg?raw'

const scene = createLogoScene(document.querySelector('canvas'), {
  svg: logoSvg,      // SVG inicial (vectorial)
  speed: 1,          // 0 = quieto
})

// Cualquier SVG, en caliente (vectorial o trazado)
const { source, shapes } = await scene.setSvg('<svg …>')
// source: 'vector' | 'raster'

scene.setBevel(0.012)   // bisel relativo al tamaño del logo
scene.setTint('#ffffff')
scene.setSpeed(0)
scene.dispose()
```

Y por separado, el pipeline puro:

```js
import { svgToShapes } from './src/svg.js'

const { shapes, source } = await svgToShapes(svgText)
```

## Estructura

```
src/svg.js       SVG → THREE.Shape[] (vectorial o trazado por bitmap)
src/scene.js     Escena, material, luces, rim, post-proceso y animación
src/landing.js   Demo: carga de archivos, ejemplos y controles
examples/        SVGs de ejemplo
test/            Tests del pipeline de SVG
docs/render-cristal.png  Captura del render
```

## Detalles del material

- `transmission: 1`, `ior: 1.65`, `dispersion: 3`, `clearcoat: 1`.
- Una cáscara interior opaca (`BackSide`, escala 0.945): three excluye los objetos transmisivos de su propio buffer de transmisión, así que sin ella el canto de atrás no se vería a través del frontal.
- El canto blanco es un shader aditivo por Fresnel con normales suavizadas y `polygonOffset` (sin él el bisel puntea por z-fighting).
- Luces `RectAreaLight` en anillo por detrás: solo encienden los cantos, nunca las caras.

## Limitaciones

- El trazado por bitmap trabaja a 1024 px y puede suavizar esquinas muy finas; el bisel es ajustable para compensarlo.
- `createLogoScene` necesita un SVG vectorial para arrancar de forma síncrona; el resto, vía `setSvg()`.
- El color del SVG se descarta a propósito: el logo se ve como una pieza de cristal, no como un dibujo.

## Autor

Javier Guisande Moreira ([@Jgm527](https://github.com/Jgm527))
