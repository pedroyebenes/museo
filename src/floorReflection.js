import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { getQualityProfile } from './qualityProfile.js';
import { sharedAtmosphereUniforms } from './atmosphere.js';
import { getMaterialRenderer } from './proceduralTextureUtils.js';

const FLOOR_REFLECTION_SHADER = {
  name: 'MuseoFloorReflectionShader',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uTexSize: { value: new THREE.Vector2(1024, 1024) },
    uBlurSpread: { value: 1.5 },
    uBaseOpacity: { value: 0.08 },
    uFresnelBoost: { value: 0.34 },
    uFade: { value: 1 },
    uAtmosphereBoost: sharedAtmosphereUniforms.uReflectionBoost,
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorldPos;

    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vWorldPos = worldPos.xyz;
      gl_Position = projectionMatrix * viewMatrix * worldPos;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    uniform vec2 uTexSize;
    uniform float uBlurSpread;
    uniform float uBaseOpacity;
    uniform float uFresnelBoost;
    uniform float uAtmosphereBoost;
    uniform float uFade;

    varying vec4 vUv;
    varying vec3 vWorldPos;

    void main() {
      vec2 projUv = clamp(vUv.xy / max(vUv.w, 0.0001), 0.0, 1.0);
      vec2 texel = (uBlurSpread / max(uTexSize, vec2(1.0)));

      vec3 refl = texture2D(tDiffuse, projUv).rgb * 0.24;
      refl += texture2D(tDiffuse, clamp(projUv + vec2( texel.x,  0.0), 0.0, 1.0)).rgb * 0.12;
      refl += texture2D(tDiffuse, clamp(projUv + vec2(-texel.x,  0.0), 0.0, 1.0)).rgb * 0.12;
      refl += texture2D(tDiffuse, clamp(projUv + vec2( 0.0,  texel.y), 0.0, 1.0)).rgb * 0.12;
      refl += texture2D(tDiffuse, clamp(projUv + vec2( 0.0, -texel.y), 0.0, 1.0)).rgb * 0.12;
      refl += texture2D(tDiffuse, clamp(projUv + vec2( texel.x,  texel.y) * 0.85, 0.0, 1.0)).rgb * 0.07;
      refl += texture2D(tDiffuse, clamp(projUv + vec2(-texel.x,  texel.y) * 0.85, 0.0, 1.0)).rgb * 0.07;
      refl += texture2D(tDiffuse, clamp(projUv + vec2( texel.x, -texel.y) * 0.85, 0.0, 1.0)).rgb * 0.07;
      refl += texture2D(tDiffuse, clamp(projUv + vec2(-texel.x, -texel.y) * 0.85, 0.0, 1.0)).rgb * 0.07;

      vec3 viewDir = normalize(cameraPosition - vWorldPos);
      float ndv = clamp(dot(vec3(0.0, 1.0, 0.0), viewDir), 0.0, 1.0);
      float fresnel = pow(1.0 - ndv, 3.2);
      float alpha = clamp((uBaseOpacity + uFresnelBoost * fresnel) * uAtmosphereBoost, 0.0, 0.48) * uFade;

      gl_FragColor = vec4(refl * color, alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
};

function supportsHalfFloatRenderTarget() {
  const renderer = getMaterialRenderer();
  const gl = renderer?.getContext?.();
  if (!gl) return true;
  if (renderer?.capabilities?.isWebGL2) {
    return Boolean(
      gl.getExtension('EXT_color_buffer_float') ||
        gl.getExtension('EXT_color_buffer_half_float'),
    );
  }
  return Boolean(
    gl.getExtension('EXT_color_buffer_half_float') &&
      gl.getExtension('OES_texture_half_float'),
  );
}

export function createFloorReflection(
  geometry,
  { surface = 'marble', quality = getQualityProfile() } = {},
) {
  if (!quality?.enableFloorReflections || !supportsHalfFloatRenderTarget()) {
    geometry?.dispose?.();
    return null;
  }

  const size = quality.floorReflectionSize || 1024;
  const isParquet = surface === 'parquet';

  // Blurred 9-tap planar floor reflection intentionally disables MSAA for predictable GPU cost
  const reflector = new Reflector(geometry, {
    color: isParquet ? 0xe7d6bc : 0xf4eee2,
    textureWidth: size,
    textureHeight: size,
    clipBias: 0.003,
    multisample: 0,
    shader: FLOOR_REFLECTION_SHADER,
  });

  const mat = reflector.material;
  mat.uniforms.uTexSize.value.set(size, size);
  mat.uniforms.uBlurSpread.value = isParquet ? 2.5 : 1.5;
  mat.uniforms.uBaseOpacity.value = isParquet ? 0.04 : 0.08;
  mat.uniforms.uFresnelBoost.value = isParquet ? 0.22 : 0.34;
  mat.uniforms.uAtmosphereBoost = sharedAtmosphereUniforms.uReflectionBoost;
  mat.transparent = true;
  mat.depthWrite = false;
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -1;
  mat.polygonOffsetUnits = -1;

  const origBeforeRender = reflector.onBeforeRender;
  reflector.onBeforeRender = function (r, s, c, g, m, grp) {
    if (!reflector.visible || s.overrideMaterial) return;
    origBeforeRender.call(this, r, s, c, g, m, grp);
  };

  reflector.rotation.x = -Math.PI / 2;
  reflector.position.y = 0.002;
  reflector.name = 'floor:reflection';
  reflector.userData.qualityFeature = 'floorReflection';
  reflector.userData.skipAO = true;
  reflector.renderOrder = 1;
  reflector.raycast = () => {};

  return reflector;
}
