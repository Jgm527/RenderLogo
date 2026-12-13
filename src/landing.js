import { createLogoScene } from './scene.js'
import defaultSvg from '../examples/prism.svg?raw'

// Todos los SVG de examples/ entran como texto: la UI los ofrece como muestra.
const exampleModules = import.meta.glob('../examples/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
})

const EXAMPLE_LABELS = {
  prism: 'Prisma',
  rings: 'Anillo',
  star: 'Estrella',
  stroke: 'Trazo',
  text: 'Texto',
  multicolor: 'Multicolor',
}

const canvas = document.getElementById('scene')
const statusEl = document.getElementById('status')
const fileInput = document.getElementById('file')
const drop = document.getElementById('drop')
const speedInput = document.getElementById('speed')
const bevelInput = document.getElementById('bevel')
const motionButton = document.getElementById('motion')
const examplesEl = document.getElementById('examples')

// `?motion=1` fuerza el balanceo y `?motion=0` lo para.
const motionParam = new URLSearchParams(window.location.search).get('motion')
const prefersReducedMotion = motionParam
  ? motionParam !== '1'
  : (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)

const scene = createLogoScene(canvas, { svg: defaultSvg, speed: prefersReducedMotion ? 0 : 1 })
window.__logoScene = scene

let playing = !prefersReducedMotion
speedInput.value = playing ? '1' : '0'
updateMotionLabel()

function setStatus(message, isError = false) {
  statusEl.textContent = message
  statusEl.classList.toggle('is-error', isError)
}

async function loadSvg(text, name) {
  setStatus(`${name} · procesando…`)
  try {
    const { source, shapes } = await scene.setSvg(text)
    const kind = source === 'raster' ? 'trazado' : 'vectorial'
    setStatus(`${name} · ${kind} · ${shapes} forma${shapes === 1 ? '' : 's'}`)
  } catch (error) {
    setStatus(error?.message || 'No se pudo cargar el SVG.', true)
  }
}

/* Archivos ----------------------------------------------------------- */

function readFile(file) {
  if (!file) return
  if (!/\.svg$/i.test(file.name) && file.type !== 'image/svg+xml') {
    setStatus('Tiene que ser un archivo .svg', true)
    return
  }
  const reader = new FileReader()
  reader.onload = () => loadSvg(String(reader.result), file.name)
  reader.onerror = () => setStatus('No se pudo leer el archivo.', true)
  reader.readAsText(file)
}

drop.addEventListener('click', () => fileInput.click())
drop.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    fileInput.click()
  }
})
fileInput.addEventListener('change', () => readFile(fileInput.files?.[0]))

window.addEventListener('dragover', (event) => {
  event.preventDefault()
  drop.classList.add('is-over')
})
window.addEventListener('dragleave', (event) => {
  if (event.relatedTarget === null) drop.classList.remove('is-over')
})
window.addEventListener('drop', (event) => {
  event.preventDefault()
  drop.classList.remove('is-over')
  readFile(event.dataTransfer?.files?.[0])
})

/* Ejemplos ----------------------------------------------------------- */

for (const [path, svg] of Object.entries(exampleModules)) {
  const id = path.split('/').pop().replace(/\.svg$/i, '')
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'chip'
  button.textContent = EXAMPLE_LABELS[id] ?? id
  button.addEventListener('click', () => loadSvg(svg, `${EXAMPLE_LABELS[id] ?? id}.svg`))
  examplesEl.append(button)
}

/* Controles ---------------------------------------------------------- */

speedInput.addEventListener('input', () => {
  const speed = Number(speedInput.value)
  scene.setSpeed(speed)
  playing = speed > 0
  updateMotionLabel()
})

bevelInput.addEventListener('input', () => {
  scene.setBevel(Number(bevelInput.value) / 1000)
})

motionButton.addEventListener('click', () => {
  playing = !playing
  speedInput.value = playing ? '1' : '0'
  scene.setSpeed(playing ? 1 : 0)
  updateMotionLabel()
})

function updateMotionLabel() {
  motionButton.textContent = playing ? 'Pausar' : 'Animar'
}

// No gastar GPU si el hero no se ve o la pestaña está oculta.
if ('IntersectionObserver' in window) {
  new IntersectionObserver(
    ([entry]) => (entry.isIntersecting && playing ? scene.start() : scene.stop()),
    { threshold: 0 },
  ).observe(canvas)

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) scene.stop()
    else if (playing) scene.start()
  })
}
