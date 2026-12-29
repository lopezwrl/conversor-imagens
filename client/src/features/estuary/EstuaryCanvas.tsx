import { useEffect, useRef, useState } from "react";
import { useSection } from "../../state/section";

const VERTEX_SHADER = `
attribute vec2 a_pos;
varying vec2 v_uv;

void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

/**
 * Rio / Estuário WebGL interativo e de alta visibilidade:
 * - Duas águas se encontrando em movimento fluido contínuo:
 *   Bordô (#60011D) e Azul-Petróleo (#0B3B46)
 * - No encontro das águas, correntes vivas de Dourado (#BC9200) e Creme (#FDE2B9)
 *   se misturam como água doce e salgada.
 * - Interage em tempo real com o cursor do usuário (criando redemoinhos dourados
 *   e deslocando suavemente a maré).
 * - Nos estúdios (Fotos e Documentos), o rio permanece visível na margem lateral
 *   para que as 4 cores estejam sempre vivas na tela.
 */
const FRAGMENT_SHADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

varying vec2 v_uv;

uniform vec2 u_res;
uniform float u_time;
uniform float u_split;
uniform vec2 u_mouse;
uniform float u_mouseEnergy;

// 2D Simplex Noise (suave, sem artefatos de grade quadrada)
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
  const vec4 C = vec4(
    0.211324865405187,   // (3.0 - sqrt(3.0)) / 6.0
    0.366025403784439,   // 0.5 * (sqrt(3.0) - 1.0)
    -0.577350269189626,  // -1.0 + 2.0 * C.x
    0.024390243902439    // 1.0 / 41.0
  );

  vec2 i  = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);

  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;

  i = mod289(i);
  vec3 p = permute(
    permute(i.y + vec3(0.0, i1.y, 1.0))
    + i.x + vec3(0.0, i1.x, 1.0)
  );

  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;

  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;

  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);

  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float fbm2(vec2 p) {
  float v = 0.65 * snoise(p);
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  v += 0.35 * snoise(rot * p * 1.95 + vec2(1.7, 3.1));
  return v; // ~[-1, 1]
}

// Dither leve para eliminar banding em gradientes escuros
float dither(vec2 coord) {
  return fract(sin(dot(coord, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
}

void main() {
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
  float aspect = u_res.x / max(1.0, u_res.y);
  vec2 p = vec2(uv.x * aspect, uv.y);

  // Movimento fluido contínuo e leve
  float t = u_time * 0.22;

  // Interação do cursor (ativa apenas quando o usuário move o ponteiro)
  vec2 m = vec2(u_mouse.x * aspect, u_mouse.y);
  vec2 dMouse = p - m;
  float distMouse = length(dMouse);
  float mouseRipple = exp(-distMouse * 3.6) * sin(distMouse * 11.0 - u_time * 4.0) * 0.038 * u_mouseEnergy;
  float mousePush = exp(-distMouse * 2.8) * (u_mouse.x - 0.5) * 0.07 * u_mouseEnergy;
  float mouseGlow = exp(-distMouse * 4.0) * 0.25 * u_mouseEnergy;

  // Correntes orgânicas ultraleves (6 avaliações de simplex por pixel)
  vec2 q = vec2(
    snoise(p * 1.10 + vec2(0.0, -t * 0.75)),
    snoise(p * 1.10 + vec2(5.2,  t * 0.65))
  );

  vec2 r = vec2(
    snoise(p * 1.55 + 0.55 * q + vec2(1.7, -t * 0.90)),
    snoise(p * 1.55 + 0.55 * q + vec2(8.3,  t * 0.80))
  );

  float flow = fbm2(p * 1.40 + 0.65 * r + vec2(0.0, -t * 0.50));
  float flow01 = flow * 0.5 + 0.5;

  // Curva sinuosa suave do encontro dos rios
  float riverCurve =
    q.x * 0.10 +
    r.y * 0.08 +
    sin(uv.y * 3.6 - t * 2.2) * 0.035 +
    mouseRipple -
    mousePush;

  float signedDist = (uv.x - u_split) + riverCurve;

  // Transição orgânica larga entre Bordô (esquerda) e Petróleo (direita)
  float band = 0.24;
  float baseMix = smoothstep(-band, band, signedDist);
  float confluence = exp(-pow(signedDist / (band * 0.95), 2.0));

  // Línguas suaves de água doce e salgada se entrelaçando
  float tongues = smoothstep(-0.38, 0.38, flow * 0.55 + signedDist * 2.3);
  float waterMix = mix(baseMix, tongues, confluence * 0.55);

  // Paleta fiel às 4 cores do projeto
  vec3 bordoDeep  = vec3(0.18, 0.004, 0.055);
  vec3 bordoMid   = vec3(0.376, 0.004, 0.114);  // #60011D
  vec3 bordoLight = vec3(0.49, 0.025, 0.175);

  vec3 petrolDeep  = vec3(0.018, 0.115, 0.140);
  vec3 petrolMid   = vec3(0.043, 0.231, 0.275); // #0B3B46
  vec3 petrolLight = vec3(0.075, 0.33, 0.39);

  vec3 gold  = vec3(0.737, 0.573, 0.0);         // #BC9200
  vec3 cream = vec3(0.992, 0.886, 0.725);       // #FDE2B9

  // Caustics suaves dentro de cada água
  float waveA = smoothstep(0.15, 0.88, flow01);
  float waveB = smoothstep(0.20, 0.90, r.x * 0.5 + 0.5);

  vec3 leftRiver = mix(bordoDeep, bordoMid, 0.45 + 0.55 * waveA);
  leftRiver = mix(leftRiver, bordoLight, smoothstep(0.45, 0.95, waveB) * 0.45);

  vec3 rightRiver = mix(petrolDeep, petrolMid, 0.45 + 0.55 * (1.0 - waveA * 0.55));
  rightRiver = mix(rightRiver, petrolLight, smoothstep(0.45, 0.95, waveB) * 0.45);

  vec3 color = mix(leftRiver, rightRiver, waterMix);

  // Filamentos dourados suaves e contínuos na zona de encontro (sem linhas serrilhadas)
  float ribbon = exp(-pow((waterMix - 0.5) * 3.4, 2.0)) * confluence;
  float shimmer = smoothstep(0.30, 0.85, flow01) * confluence;
  float fineVein = exp(-pow((flow - 0.08) * 3.2, 2.0)) * confluence * 0.55;

  float goldAmount = clamp(ribbon * 0.42 + fineVein * 0.30 + shimmer * 0.14 + mouseGlow * 0.45, 0.0, 0.62);
  float creamAmount = clamp(pow(ribbon, 2.2) * 0.22 + mouseGlow * 0.12, 0.0, 0.28);

  color = mix(color, gold, goldAmount);
  color = mix(color, cream, creamAmount);

  // Vinheta sutil nas bordas para dar profundidade editorial
  vec2 centered = uv - 0.5;
  float vignette = 1.0 - dot(centered, centered) * 0.32;
  color *= vignette;

  // Dither sutil contra banding
  color += dither(gl_FragCoord.xy) / 255.0;

  gl_FragColor = vec4(color, 1.0);
}
`;

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

export function EstuaryCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { section, portalHover, portalDrag } = useSection();
  const [fallback, setFallback] = useState(false);

  // Posição alvo do encontro dos rios:
  // No Início: 0.50 (e reage ao hover/drag).
  // Em Fotos: 0.82 (Bordô domina, mas o rio Petróleo + Ouro continua correndo vivo na margem direita!).
  // Em Documentos: 0.18 (Petróleo domina, mas o rio Bordô + Ouro continua correndo vivo na margem esquerda!).
  const splitTargetRef = useRef(0.5);

  useEffect(() => {
    if (section === "photos") {
      splitTargetRef.current = 0.84;
    } else if (section === "docs") {
      splitTargetRef.current = 0.16;
    } else {
      const focus = portalDrag || portalHover;
      splitTargetRef.current =
        portalDrag === "photos"
          ? 0.64
          : portalDrag === "docs"
          ? 0.36
          : focus === "photos"
          ? 0.57
          : focus === "docs"
          ? 0.43
          : 0.5;
    }
  }, [section, portalHover, portalDrag]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    });

    if (!gl) {
      setFallback(true);
      return;
    }

    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) {
      setFallback(true);
      return;
    }

    const prog = gl.createProgram();
    if (!prog) {
      setFallback(true);
      return;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      setFallback(true);
      return;
    }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const aPos = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, "u_res");
    const uTime = gl.getUniformLocation(prog, "u_time");
    const uSplit = gl.getUniformLocation(prog, "u_split");
    const uMouse = gl.getUniformLocation(prog, "u_mouse");
    const uMouseEnergy = gl.getUniformLocation(prog, "u_mouseEnergy");

    // Resolução interna otimizada (máx. 960px de largura):
    // o shader é puramente fluido/suave e o navegador aplica filtro bilinear na escala,
    // mantendo 60fps constantes até em GPUs integradas.
    const resize = () => {
      const scale = Math.min(0.55, 960 / Math.max(1, window.innerWidth));
      const w = Math.max(320, Math.floor(window.innerWidth * scale));
      const h = Math.max(200, Math.floor(window.innerHeight * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    };

    resize();
    window.addEventListener("resize", resize);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setFallback(true);
    };
    canvas.addEventListener("webglcontextlost", onContextLost);

    let targetMouseX = 0.5;
    let targetMouseY = 0.5;
    let curMouseX = 0.5;
    let curMouseY = 0.5;
    let mouseEnergy = 0.0;

    const onPointerMove = (e: PointerEvent) => {
      targetMouseX = e.clientX / Math.max(1, window.innerWidth);
      targetMouseY = e.clientY / Math.max(1, window.innerHeight);
      mouseEnergy = 1.0;
    };

    const onPointerLeave = () => {
      mouseEnergy *= 0.4;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave, { passive: true });

    let curSplit = splitTargetRef.current;
    let rafId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);
      if (document.hidden) return;

      curSplit += (splitTargetRef.current - curSplit) * 0.06;
      curMouseX += (targetMouseX - curMouseX) * 0.09;
      curMouseY += (targetMouseY - curMouseY) * 0.09;
      mouseEnergy *= 0.94;
      if (mouseEnergy < 0.002) mouseEnergy = 0.0;

      const elapsed = (now - start) * 0.001;

      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, elapsed);
      gl.uniform1f(uSplit, curSplit);
      gl.uniform2f(uMouse, curMouseX, curMouseY);
      gl.uniform1f(uMouseEnergy, mouseEnergy);

      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
      style={
        fallback
          ? {
              background:
                "linear-gradient(105deg, #60011D 0%, #60011D 42%, #BC9200 50%, #0B3B46 58%, #0B3B46 100%)",
            }
          : undefined
      }
    />
  );
}
