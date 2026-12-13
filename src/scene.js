import * as THREE from 'three'
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { shapesFromSvgText, svgToShapes } from './svg.js'

const DEFAULTS = {
  speed: 1, // multiplicador de la velocidad de balanceo (0 = quieto)
  rockAmplitude: 0.26, // rad ≈ 15°
  rockPeriod: 10, // segundos por balanceo completo
  spinInterval: [12, 28], // rango aleatorio entre vueltas completas
  spinDuration: 2.4, // segundos que tarda una vuelta
  tint: '#ffffff',
  aberration: 0, // px @1080p: el fleco lo pone el canto
  maxPixelRatio: 1.75,
  // Bisel relativo al tamaño del logo. Se suma hacia fuera: si es grande,
  // cierra los huecos finos del SVG (por eso es ajustable).
  bevelScale: 0.012,
}

/**
 * Escena reutilizable: un logo SVG extruido en cristal, girando sobre negro.
 *
 * `svg` debe ser vectorial (formas rellenas) para arrancar de forma síncrona;
 * después `setSvg()` acepta cualquier SVG (traza por bitmap si hace falta).
 */
export function createLogoScene(canvas, options = {}) {
  const opts = { ...DEFAULTS, ...options }
  if (!opts.svg) throw new Error('createLogoScene necesita un SVG: { svg: "<svg…>" }.')

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.maxPixelRatio))
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.06
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.setClearColor(0x000000, 1)

  const scene = new THREE.Scene()
  scene.background = null // negro puro

  // Entorno de estudio procedural: negro con unas pocas tiras de luz. Un
  // entorno "claro" se refleja al 4 % y deja el vidrio gris (parece plástico);
  // con negro, el cristal refleja negro y se lee transparente, con brillos
  // sólo en las aristas.
  const pmrem = new THREE.PMREMGenerator(renderer)
  const envRT = pmrem.fromScene(makeStudioEnv(), 0.02)
  scene.environment = envRT.texture

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200)

  // Luces de contra: detrás y fuera de eje, así solo encienden los cantos y
  // las caras quedan negras (que es lo que hace que el vidrio se lea
  // transparente en vez de gris).
  RectAreaLightUniformsLib.init()
  // Anillo de luces pequeñas alrededor: mantiene el contorno encendido de
  // forma continua (silueta legible) sin que ninguna zona se vaya a blanco.
  const RING = 8
  for (let i = 0; i < RING; i++) {
    const angle = (i / RING) * Math.PI * 2
    const light = new THREE.RectAreaLight(i % 2 ? 0xdcf0ff : 0xffffff, 14, 1.4, 1.4)
    light.position.set(Math.cos(angle) * 4.4, Math.sin(angle) * 3.8, -2.2)
    light.lookAt(0, 0, 0)
    scene.add(light)
  }

  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(opts.tint),
    metalness: 0,
    roughness: 0.01,
    transmission: 1,
    thickness: 0.12,
    ior: 1.65,

    // Dispersión física de three: cada longitud de onda se refracta con un IOR
    // ligeramente distinto, así que el fleco de color aparece solo donde la luz
    // atraviesa el canto. Las caras planas no pueden teñirse.
    dispersion: 3,

    clearcoat: 1,
    clearcoatRoughness: 0.01,
    envMapIntensity: 3.5,
    specularIntensity: 1,
    side: THREE.DoubleSide,
  })

  let bevelScale = opts.bevelScale
  let currentShapes = shapesFromSvgText(opts.svg)
  if (!currentShapes.length) {
    throw new Error('El SVG inicial no tiene formas rellenas: usa scene.setSvg() (async) para trazarlo.')
  }
  let currentSource = 'vector'
  let geometry = null
  let rimGeometry = null
  let halfWidth = 1
  let halfHeight = 1

  const logo = new THREE.Mesh(undefined, material)

  // Cáscara interior opaca: three no deja que un objeto transmisivo se vea a sí
  // mismo (lo excluye del buffer de transmisión), así que el canto de atrás no
  // aparecería nunca. Esta copia con caras traseras sí entra en ese buffer y el
  // cristal la refracta: se ven las aristas de detrás al inclinar el logo.
  const shellMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#0d131b'),
    metalness: 0,
    roughness: 0.05,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
    envMapIntensity: 4.5,
    side: THREE.BackSide,
  })
  const backShell = new THREE.Mesh(undefined, shellMaterial)
  backShell.scale.setScalar(0.945)

  // Canto blanco: un velo aditivo por Fresnel, solo donde la superficie roza la
  // vista. Es lo que hace que las aristas se lean blancas sin depender de que
  // una luz caiga justo en ese ángulo. Sin tinte espectral: blanco puro, así el
  // cristal conserva el color neutro y el brillo del filo es solo luminosidad.
  const rimMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#ffffff') },
      uPower: { value: 2.1 },
      uStrength: { value: 1.16 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPosition.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uPower;
      uniform float uStrength;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        float nDotV = abs(dot(normalize(vWorldNormal), normalize(vViewDir)));
        float fresnel = pow(1.0 - nDotV, uPower);
        gl_FragColor = vec4(uColor * fresnel * uStrength, fresnel);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    // Misma geometría que el cristal: sin desplazar la profundidad, la capa
    // pelea con él y los biseles salen punteados.
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  })
  const rimMesh = new THREE.Mesh(undefined, rimMaterial)

  const pivot = new THREE.Group()
  pivot.add(logo, backShell, rimMesh)
  scene.add(pivot)

  // Post: aberración cromática sutil, lo que le da el aire de lente limpia.
  // Target con MSAA: sin él las aristas llegan a 1 px y el pass las rompe en
  // motas de color.
  const composerTarget = new THREE.WebGLRenderTarget(1, 1, {
    samples: 4,
    type: THREE.HalfFloatType,
  })
  const composer = new EffectComposer(renderer, composerTarget)
  composer.addPass(new RenderPass(scene, camera))
  const caPass = new ShaderPass(ChromaticAberrationShader)
  caPass.uniforms.uAmount.value = opts.aberration
  composer.addPass(caPass)
  composer.addPass(new OutputPass())

  let rockSpeed = opts.speed
  let spinRange = opts.spinInterval
  let running = false
  let raf = 0
  let rockPhase = 0
  let last = 0
  let spinStart = -1
  let spinDir = 1
  let spinAngle = 0
  let nextSpinIn = randomBetween(spinRange[0], spinRange[1])

  function resize() {
    const parent = canvas.parentElement || document.body
    const width = Math.max(1, parent.clientWidth || window.innerWidth)
    const height = Math.max(1, parent.clientHeight || window.innerHeight)
    renderer.setSize(width, height, false)
    composer.setPixelRatio(renderer.getPixelRatio())
    composer.setSize(width, height)

    const aspect = width / height
    camera.aspect = aspect

    // Encuadre independiente del aspect ratio: aguanta 16:9, 21:9, 32:9 y vertical.
    const vFov = THREE.MathUtils.degToRad(camera.fov)
    const distV = halfHeight / Math.tan(vFov / 2)
    const distH = halfWidth / (Math.tan(vFov / 2) * aspect)
    camera.position.set(0, 0, Math.max(distV, distH) * 1.45)
    camera.lookAt(0, 0, 0)
    camera.updateProjectionMatrix()

    caPass.uniforms.uResolution.value.set(width * renderer.getPixelRatio(), height * renderer.getPixelRatio())
    composer.render()
  }

  function frame(now) {
    raf = requestAnimationFrame(frame)

    const dt = Math.min(0.05, (now - last) / 1000 || 0.016)
    last = now

    // Balanceo: se mantiene en su sitio, mira a un lado y al otro.
    rockPhase += dt * rockSpeed * ((Math.PI * 2) / opts.rockPeriod)
    const rock = Math.sin(rockPhase) * opts.rockAmplitude

    // Cada cierto tiempo (aleatorio), una vuelta completa con arranque y
    // frenada suaves. Al terminar son exactamente 2π: misma orientación.
    if (spinStart < 0) {
      nextSpinIn -= dt * rockSpeed
      if (rockSpeed > 0 && nextSpinIn <= 0) {
        spinStart = now
        spinDir = Math.random() < 0.5 ? -1 : 1
      }
    }

    if (spinStart >= 0) {
      const p = Math.min(1, (now - spinStart) / 1000 / opts.spinDuration)
      spinAngle = spinDir * Math.PI * 2 * easeInOutCubic(p)
      if (p >= 1) {
        spinStart = -1
        spinAngle = 0
        nextSpinIn = randomBetween(spinRange[0], spinRange[1])
      }
    }

    pivot.rotation.y = rock + spinAngle
    composer.render()
  }

  function start() {
    if (running) return
    running = true
    last = performance.now()
    raf = requestAnimationFrame(frame)
  }

  function stop() {
    if (!running) return
    running = false
    cancelAnimationFrame(raf)
  }

  function rebuildGeometry() {
    const built = buildLogoGeometry(currentShapes, bevelScale)

    if (geometry) geometry.dispose()
    if (rimGeometry) rimGeometry.dispose()

    geometry = built.geometry
    halfWidth = built.halfWidth
    halfHeight = built.halfHeight

    logo.geometry = geometry
    backShell.geometry = geometry

    // Normales suavizadas solo para el rim: la extrusión va sin indexar (una
    // normal por cara) y con el bisel tan fino el Fresnel parpadeaba faceta a
    // faceta como grano.
    rimGeometry = mergeVertices(geometry.clone(), 1e-4)
    rimGeometry.computeVertexNormals()
    rimMesh.geometry = rimGeometry

    resize()
  }

  rebuildGeometry()

  window.addEventListener('resize', resize)
  resize()
  if (opts.speed !== 0) start()

  return {
    renderer,
    scene,
    camera,
    material,
    resize,
    start,
    stop,

    /** Reemplaza el logo por cualquier SVG (vectorial o trazado). */
    async setSvg(svgText) {
      const { shapes, source } = await svgToShapes(svgText)
      currentShapes = shapes
      currentSource = source
      rebuildGeometry()
      return { source, shapes: shapes.length }
    },

    /** Ajusta el bisel (0.002–0.05 del tamaño del logo) y reconstruye. */
    setBevel(value) {
      bevelScale = Math.min(0.05, Math.max(0.001, Number(value) || DEFAULTS.bevelScale))
      rebuildGeometry()
    },

    getSource() {
      return currentSource
    },

    setSpeed(value) {
      rockSpeed = Math.max(0, Number(value) || 0)
      if (rockSpeed === 0) stop()
      else start()
    },
    setSpinInterval(seconds) {
      const s = Math.max(0, Number(seconds) || 0)
      spinRange = s > 0 ? [s, s * 1.6] : [Infinity, Infinity]
      nextSpinIn = randomBetween(spinRange[0], spinRange[1])
    },
    setAberration(px) {
      caPass.uniforms.uAmount.value = Math.max(0, Number(px) || 0)
    },
    setTint(hex) {
      material.color.set(hex)
    },
    dispose() {
      stop()
      window.removeEventListener('resize', resize)
      geometry?.dispose()
      rimGeometry?.dispose()
      rimMaterial.dispose()
      material.dispose()
      shellMaterial.dispose()
      envRT.dispose()
      pmrem.dispose()
      composer.dispose()
      renderer.dispose()
    },
  }
}

/* ------------------------------------------------------------------ */

function makeStudioEnv() {
  const env = new THREE.Scene()
  env.background = new THREE.Color(0x000000)

  const panel = (w, h, intensity, position, rotation) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xffffff).multiplyScalar(intensity),
        side: THREE.DoubleSide,
      }),
    )
    mesh.position.set(...position)
    mesh.rotation.set(...rotation)
    env.add(mesh)
  }

  const HALF_PI = Math.PI / 2
  // Todo el entorno va DETRÁS del logo. Con un panel delante, al inclinarse el
  // cristal su reflejo cae entero sobre la cara plana y aparece el bloque
  // blanco. Detrás solo lo ven los cantos.
  panel(0.9, 13, 7, [-7, 0.5, -4], [0, HALF_PI * 0.75, 0]) // vertical izq.
  panel(0.7, 9, 5, [7.5, 1.5, -4], [0, -HALF_PI * 0.7, 0]) // vertical dcha.
  panel(15, 0.8, 5, [0, 6.5, -5], [0, 0, 0]) // horizontal arriba
  panel(2.2, 2.2, 4, [3.2, 4.2, -5], [0, 0, 0]) // highlight cuadrado
  panel(1.1, 8, 3, [-3.5, -3, -5], [0, 0.15, 0]) // tira baja, contraluz

  return env
}

function buildLogoGeometry(shapes, bevelScale) {
  if (!shapes.length) throw new Error('El SVG no tiene formas visibles.')

  // Medida real del logo para que el bisel y el grosor sean proporcionales.
  const probe = new THREE.ExtrudeGeometry(shapes, { depth: 1, bevelEnabled: false, curveSegments: 16 })
  probe.computeBoundingBox()
  const raw = probe.boundingBox.getSize(new THREE.Vector3())
  probe.dispose()
  const rawMax = Math.max(raw.x, raw.y) || 1

  const geometry = new THREE.ExtrudeGeometry(shapes, {
    // Grosor contenido: con una losa muy gruesa, al girar se ve la pared
    // lateral entera y se enciende como un bloque blanco.
    depth: 0.03 * rawMax,
    bevelEnabled: true,
    // Más redondo que la primera versión: el bisel se lleva casi todo el
    // grosor de la losa, así que al inclinarse se ve el canto de atrás a
    // través del frontal.
    bevelThickness: 0.075 * rawMax,
    // Ojo: bevelSize se suma hacia fuera y engorda el contorno, así que tiene
    // que quedar muy por debajo del aire más fino entre trazos.
    bevelSize: bevelScale * rawMax,
    bevelSegments: 24,
    curveSegments: 32,
  })

  geometry.center()
  // El SVG viene con la Y hacia abajo: rotación propia (det +1, normales intactas)
  // en lugar de un espejo con escala negativa.
  geometry.rotateX(Math.PI)
  geometry.computeBoundingBox()

  const size = geometry.boundingBox.getSize(new THREE.Vector3())
  const scale = 2 / Math.max(size.x, size.y) // el logo mide 2 unidades de alto/ancho
  geometry.scale(scale, scale, scale)
  geometry.computeBoundingBox()
  geometry.center()

  const s = geometry.boundingBox.getSize(new THREE.Vector3())
  // al girar, el grosor también cuenta como ancho aparente
  const halfWidth = Math.hypot(s.x / 2, s.z / 2)
  return { geometry, halfWidth, halfHeight: s.y / 2 }
}

const ChromaticAberrationShader = {
  uniforms: {
    tDiffuse: { value: null },
    uAmount: { value: 1.2 },
    uResolution: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uAmount;
    uniform vec2 uResolution;
    varying vec2 vUv;

    float lumaAt(vec2 uv) {
      return dot(texture2D(tDiffuse, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
    }

    void main() {
      vec3 color = texture2D(tDiffuse, vUv).rgb;

      // Máscara de canto: el gradiente de luminancia es enorme en una arista
      // (blanco contra negro) y nulo en una cara plana. Ahí, y solo ahí, se
      // separan los canales; las caras salen exactamente como estaban.
      vec2 texel = 1.0 / uResolution;
      float l = lumaAt(vUv);
      float gx = lumaAt(vUv + vec2(texel.x, 0.0)) - lumaAt(vUv - vec2(texel.x, 0.0));
      float gy = lumaAt(vUv + vec2(0.0, texel.y)) - lumaAt(vUv - vec2(0.0, texel.y));
      vec2 grad = vec2(gx, gy);
      float edge = length(grad);
      float gate = smoothstep(0.04, 0.16, edge) * smoothstep(0.08, 0.28, l);

      if (gate > 0.002) {
        // Se desplaza a lo largo del gradiente, o sea perpendicular a la
        // arista: rojo a un lado del filo, azul al otro, verde en el centro.
        vec2 dir = edge > 1e-6 ? grad / edge : vec2(0.0, 1.0);
        float px = uAmount * gate * (uResolution.y / 1080.0);
        vec2 offset = dir * px * texel;

        // Fleco espectral: cada canal se busca a una distancia distinta del
        // filo, así que hacia fuera del canto aparecen tres bandas separadas
        // (rojo, verde y azul) en vez de una sola línea verde. Se SUMA con
        // max(), nunca sustituye, para que el núcleo blanco no se pierda.
        float r = color.r;
        float g = color.g;
        float b = color.b;
        r = max(r, texture2D(tDiffuse, vUv + offset * 0.6).r);
        g = max(g, texture2D(tDiffuse, vUv + offset * 1.2).g);
        b = max(b, texture2D(tDiffuse, vUv + offset * 1.9).b);
        b = max(b, texture2D(tDiffuse, vUv - offset * 0.6).b);
        g = max(g, texture2D(tDiffuse, vUv - offset * 1.2).g);
        r = max(r, texture2D(tDiffuse, vUv - offset * 1.9).r);
        color = mix(color, vec3(r, g, b), gate);
      }

      gl_FragColor = vec4(color, 1.0);
    }
  `,
}

function easeInOutCubic(x) {
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
}

function randomBetween(min, max) {
  return min + Math.random() * (max - min)
}
