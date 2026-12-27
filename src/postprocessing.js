import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { getQualityProfile } from './qualityProfile.js';
import { prefersReducedMotion } from './deviceUtils.js';
import {
  getAtmosphereMode,
  getAtmosphereVisualParams,
  sharedAtmosphereUniforms,
} from './atmosphere.js';

const CINEMATIC_GRADE_SHADER = {
  name: 'MuseoCinematicGradeShader',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignetteStrength: { value: 0.18 },
    uWarmth: { value: 0.02 },
    uContrast: { value: 1.03 },
    uGrainAmount: { value: 0.0055 },
    uShadowTint: { value: new THREE.Vector3(0.98, 0.99, 1.02) },
    uHighlightTint: { value: new THREE.Vector3(1.02, 1.0, 0.97) },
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
    uniform float uTime;
    uniform float uVignetteStrength;
    uniform float uWarmth;
    uniform float uContrast;
    uniform float uGrainAmount;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;

    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 color = texel.rgb;

      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      vec3 splitTone = mix(uShadowTint, uHighlightTint, smoothstep(0.18, 0.85, luma));
      color *= splitTone;

      color.r += uWarmth * (0.28 + 0.55 * luma);
      color.b -= uWarmth * (0.24 + 0.45 * luma);

      color = (color - 0.5) * uContrast + 0.5;

      vec2 centered = (vUv - 0.5) * vec2(1.08, 1.0);
      float dist = length(centered);
      float vignette = 1.0 - smoothstep(0.48, 0.98, dist) * uVignetteStrength;
      color *= vignette;

      float grain = (hash12(gl_FragCoord.xy + fract(uTime * 13.7) * 97.0) - 0.5) * uGrainAmount;
      color += grain;

      gl_FragColor = vec4(clamp(color, 0.0, 1.0), texel.a);
    }
  `,
};

function isObjectHiddenFromAO(obj) {
  if (obj.isPoints || obj.isLine || obj.isReflector || obj.userData?.skipAO) {
    return true;
  }
  if (obj.isMesh && obj.material) {
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    if (mats.every((m) => !m || m.visible === false || m.transparent === true)) {
      return true;
    }
  }
  return false;
}

export function createPostProcessing({
  renderer,
  scene,
  camera,
  quality = getQualityProfile(),
  atmosphereMode = getAtmosphereMode(),
}) {
  let composer = null;
  let renderTarget = null;
  let renderPass = null;
  let gtaoPass = null;
  let bloomPass = null;
  let outputPass = null;
  let gradePass = null;

  let activeSamples = 0;
  let activeGTAOEnabled = false;
  let activeMode = atmosphereMode;
  let activeQuality = quality;
  let lastCssW = Math.max(1, Math.round(window.innerWidth || 1280));
  let lastCssH = Math.max(1, Math.round(window.innerHeight || 720));

  function probeHdrCapabilities(desiredSamples = 0) {
    const gl = renderer?.getContext?.();
    if (!gl) return { hdrRenderable: false, samples: 0 };
    const isWebGL2 = Boolean(renderer?.capabilities?.isWebGL2);
    const hdrRenderable = isWebGL2
      ? Boolean(
          gl.getExtension('EXT_color_buffer_float') ||
            gl.getExtension('EXT_color_buffer_half_float'),
        )
      : Boolean(
          gl.getExtension('EXT_color_buffer_half_float') &&
            gl.getExtension('OES_texture_half_float'),
        );
    if (!hdrRenderable) return { hdrRenderable: false, samples: 0 };

    let samples = 0;
    if (
      isWebGL2 &&
      desiredSamples > 0 &&
      typeof gl.getInternalformatParameter === 'function'
    ) {
      try {
        const supported = gl.getInternalformatParameter(
          gl.RENDERBUFFER,
          gl.RGBA16F,
          gl.SAMPLES,
        );
        if (supported && supported.length) {
          for (let i = 0; i < supported.length; i++) {
            const s = Number(supported[i]);
            if (Number.isFinite(s) && s <= desiredSamples && s > samples) {
              samples = s;
            }
          }
        }
      } catch {
        samples = 0;
      }
    }
    return { hdrRenderable: true, samples };
  }

  function applyAtmosphereToPasses(mode) {
    const p = getAtmosphereVisualParams(mode);
    if (bloomPass) {
      bloomPass.threshold = p.bloomThreshold;
      bloomPass.strength = p.bloomStrength;
      bloomPass.radius = p.bloomRadius;
    }
    if (gradePass) {
      gradePass.uniforms.uVignetteStrength.value = p.vignetteStrength;
      gradePass.uniforms.uWarmth.value = p.warmth;
      gradePass.uniforms.uContrast.value = p.contrast;
      gradePass.uniforms.uGrainAmount.value = prefersReducedMotion() ? 0 : p.grainAmount;
      gradePass.uniforms.uShadowTint.value.set(...p.shadowTint);
      gradePass.uniforms.uHighlightTint.value.set(...p.highlightTint);
    }
  }

  function disposeComposer() {
    if (gtaoPass) {
      gtaoPass.gtaoMaterial?.dispose?.();
      gtaoPass.blendMaterial?.dispose?.();
      gtaoPass.dispose?.();
      gtaoPass = null;
    }
    if (bloomPass) {
      bloomPass.materialHighPassFilter?.dispose?.();
      bloomPass.basic?.dispose?.();
      bloomPass.dispose?.();
      bloomPass = null;
    }
    if (outputPass) {
      outputPass.dispose?.();
      outputPass = null;
    }
    if (gradePass) {
      gradePass.material?.dispose?.();
      gradePass.fsQuad?.dispose?.();
      gradePass = null;
    }
    if (composer) {
      composer.dispose?.();
      composer = null;
    }
    renderTarget = null;
    renderPass = null;
    activeSamples = 0;
    activeGTAOEnabled = false;
  }

  function buildComposer(q) {
    disposeComposer();
    if (!q?.enablePostProcessing) return;

    const { hdrRenderable, samples } = probeHdrCapabilities(q?.msaaSamples || 0);
    if (!hdrRenderable) {
      return;
    }

    const dpr = renderer.getPixelRatio();
    const cssW = Math.max(1, lastCssW);
    const cssH = Math.max(1, lastCssH);
    const physW = Math.max(1, Math.round(cssW * dpr));
    const physH = Math.max(1, Math.round(cssH * dpr));

    renderTarget = new THREE.WebGLRenderTarget(physW, physH, {
      type: THREE.HalfFloatType,
      samples,
    });
    renderTarget.texture.name = 'MuseoComposer.hdrRT';

    composer = new EffectComposer(renderer, renderTarget);
    composer.setPixelRatio(dpr);
    composer.setSize(cssW, cssH);

    renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);

    if (q.enableGTAO) {
      gtaoPass = new GTAOPass(scene, camera, physW, physH);
      gtaoPass.overrideVisibility = function () {
        const cache = this._visibilityCache;
        this.scene.traverse((object) => {
          cache.set(object, object.visible);
          if (isObjectHiddenFromAO(object)) {
            object.visible = false;
          }
        });
      };
      gtaoPass.updateGtaoMaterial({
        radius: 0.45,
        distanceExponent: 1.8,
        thickness: 0.85,
        scale: 1.05,
        samples: q.gtaoSamples || 16,
        distanceFallOff: 1.0,
      });
      gtaoPass.updatePdMaterial({
        lumaPhi: 10,
        depthPhi: 2,
        normalPhi: 3,
        radius: 4,
        radiusExponent: 2,
        rings: 2,
        samples: 16,
      });
      gtaoPass.blendIntensity = 0.68;
      gtaoPass.enabled = true;
      composer.addPass(gtaoPass);
      activeGTAOEnabled = true;
    }

    const params = getAtmosphereVisualParams(activeMode);
    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(cssW, cssH),
      params.bloomStrength,
      params.bloomRadius,
      params.bloomThreshold,
    );
    bloomPass.enabled = Boolean(q.enableBloom);
    composer.addPass(bloomPass);

    outputPass = new OutputPass();
    composer.addPass(outputPass);

    gradePass = new ShaderPass(CINEMATIC_GRADE_SHADER);
    gradePass.enabled = Boolean(q.enableCinematicGrade);
    composer.addPass(gradePass);

    activeSamples = samples;
    applyAtmosphereToPasses(activeMode);
  }

  function applyQuality(nextQuality = getQualityProfile()) {
    activeQuality = nextQuality;
    if (!nextQuality?.enablePostProcessing) {
      disposeComposer();
      return;
    }

    const { hdrRenderable, samples: desiredSamples } = probeHdrCapabilities(
      nextQuality?.msaaSamples || 0,
    );
    if (!hdrRenderable) {
      disposeComposer();
      return;
    }

    const needRebuild =
      !composer ||
      desiredSamples !== activeSamples ||
      (Boolean(nextQuality.enableGTAO) && !gtaoPass);

    if (needRebuild) {
      buildComposer(nextQuality);
      return;
    }

    if (gtaoPass) {
      gtaoPass.enabled = Boolean(nextQuality.enableGTAO);
      activeGTAOEnabled = gtaoPass.enabled;
    }
    if (bloomPass) {
      bloomPass.enabled = Boolean(nextQuality.enableBloom);
    }
    if (gradePass) {
      gradePass.enabled = Boolean(nextQuality.enableCinematicGrade);
    }
    const dpr = renderer.getPixelRatio();
    composer.setPixelRatio(dpr);
    composer.setSize(lastCssW, lastCssH);
  }

  function resize(cssW, cssH, dpr = renderer.getPixelRatio()) {
    if (!Number.isFinite(cssW) || !Number.isFinite(cssH) || cssW <= 0 || cssH <= 0) {
      return;
    }
    lastCssW = Math.round(cssW);
    lastCssH = Math.round(cssH);
    if (!composer) return;
    composer.setPixelRatio(dpr);
    composer.setSize(lastCssW, lastCssH);
    if (bloomPass) {
      bloomPass.resolution.set(lastCssW, lastCssH);
    }
  }

  function setAtmosphere(mode) {
    activeMode = mode;
    applyAtmosphereToPasses(mode);
  }

  function render(dt = 0.016) {
    if (!composer || !activeQuality?.enablePostProcessing) {
      renderer.render(scene, camera);
      return;
    }
    if (gradePass) {
      const reduced = prefersReducedMotion();
      gradePass.uniforms.uTime.value = reduced ? 0 : sharedAtmosphereUniforms.uTime.value;
      gradePass.uniforms.uGrainAmount.value = reduced
        ? 0
        : getAtmosphereVisualParams(activeMode).grainAmount;
    }
    composer.render(dt);
  }

  function dispose() {
    disposeComposer();
  }

  buildComposer(quality);

  return {
    render,
    resize,
    applyQuality,
    setAtmosphere,
    dispose,
    isEnabled: () => Boolean(composer),
    isGTAOActive: () => Boolean(activeGTAOEnabled && gtaoPass?.enabled),
  };
}
