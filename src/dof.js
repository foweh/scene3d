import * as THREE from 'three';

// 轻量景深：320×180 两次可分离模糊（横 + 竖，各 9 采样），按视空间深度算弥散圆
// f/11 以上跳过 pass（基本全清晰），省一半开销

function passMat(depth, dir, w, h) {
  return new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: null },
      tDepth: { value: depth },
      near: { value: 0.05 },
      far: { value: 60 },
      focus: { value: 3.0 },
      maxR: { value: 2.0 },
      texel: { value: new THREE.Vector2(dir[0] / w, dir[1] / h) },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      precision mediump float;
      varying vec2 vUv;
      uniform sampler2D tColor;
      uniform sampler2D tDepth;
      uniform float near, far, focus, maxR;
      uniform vec2 texel;
      float viewZ(vec2 uv) {
        float d = texture2D(tDepth, uv).x;
        return (near * far) / (far - d * (far - near));
      }
      float cocAt(vec2 uv) {
        float z = viewZ(uv);
        return clamp(abs(z - focus) / max(focus, 0.15), 0.0, 1.0) * maxR;
      }
      void main() {
        float r = cocAt(vUv);
        if (r < 0.25) { gl_FragColor = texture2D(tColor, vUv); return; }
        vec3 sum = texture2D(tColor, vUv).rgb;
        float wsum = 1.0;
        for (int i = 1; i <= 4; i++) {
          float k = float(i) / 4.0;
          float w = 1.0 - k * 0.55;
          vec2 off = texel * r * k;
          sum += texture2D(tColor, vUv + off).rgb * w;
          sum += texture2D(tColor, vUv - off).rgb * w;
          wsum += 2.0 * w;
        }
        gl_FragColor = vec4(sum / wsum, 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
}

export function buildBokehPass({ rt, rtCam, w, h }) {
  const rtOut = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
  const rtTmp = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });

  const hMat = passMat(rt.depthTexture, [1, 0], w, h);
  const vMat = passMat(rt.depthTexture, [0, 1], w, h);

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), hMat);
  const postScene = new THREE.Scene();
  postScene.add(quad);
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  let skipped = false;

  function setFstop(f) {
    skipped = f >= 11;
    const maxR = THREE.MathUtils.clamp(9 / f - 0.4, 0, 6);
    hMat.uniforms.maxR.value = maxR;
    vMat.uniforms.maxR.value = maxR;
    hMat.uniforms.near.value = vMat.uniforms.near.value = rtCam.near;
    hMat.uniforms.far.value = vMat.uniforms.far.value = rtCam.far;
  }
  setFstop(2.0);

  function setFocus(dist) {
    hMat.uniforms.focus.value = Math.max(0.2, dist);
    vMat.uniforms.focus.value = Math.max(0.2, dist);
  }

  function render(renderer, scene, camera) {
    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
    if (skipped) {
      renderer.setRenderTarget(null);
      return rt;
    }
    // 横向
    quad.material = hMat;
    hMat.uniforms.tColor.value = rt.texture;
    renderer.setRenderTarget(rtTmp);
    renderer.render(postScene, postCam);
    // 纵向
    quad.material = vMat;
    vMat.uniforms.tColor.value = rtTmp.texture;
    renderer.setRenderTarget(rtOut);
    renderer.render(postScene, postCam);
    renderer.setRenderTarget(null);
    return rtOut;
  }

  return { render, setFstop, setFocus };
}
