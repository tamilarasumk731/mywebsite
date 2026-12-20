/* ========================================================================
 * Universal Lean WebGL Liquid Glass Renderer (Desktop + All Phones)
 * - Desktop: 1 shared WebGL context (#lg-cards-webgl-canvas, z-index: 0)
 *   for all 24 .lg-glass cards (top floating dock uses liquid-glass-js).
 * - Mobile/Touch: 4 lean WebGL contexts TOTAL (down from 10!), ZERO html2canvas:
 *     1. #lg-cards-webgl-canvas (z-index: 0) — all 24 cards
 *     2. Attached inside .liquid-dock-shell — dock pill (capsule SDF)
 *     3. Attached inside theme toggle button — circle SDF
 *     4. Attached inside scroll-to-top button — circle SDF
 *   Attaching each chrome canvas directly INSIDE its own DOM element makes
 *   it physically impossible to lag, detach, or leave ghost shapes behind
 *   buttons during mobile scroll or URL-bar resize (~4.4MB total VRAM).
 * - Automatic webglcontextlost recovery falls back cleanly to CSS glass.
 * ======================================================================== */

(function () {
  function getTheme() {
    return document.documentElement.getAttribute('data-theme') || 'light';
  }

  function getTintOpacity() {
    return getTheme() === 'dark' ? 0.14 : 0.22;
  }

  function supportsSvgBackdropRefraction() {
    const ua = navigator.userAgent || '';
    const isFirefox = /Firefox\//.test(ua);
    const isChromium = /(Chrome|Chromium|Edg|OPR|Brave|SamsungBrowser)\//.test(ua);
    const hasBackdrop =
      typeof CSS !== 'undefined' &&
      CSS.supports &&
      (CSS.supports('backdrop-filter', 'blur(1px)') ||
        CSS.supports('-webkit-backdrop-filter', 'blur(1px)'));
    return isChromium && !isFirefox && hasBackdrop;
  }

  function pillSDF2D(px, py, w, h) {
    const r = Math.min(w, h) * 0.5;
    const cy = h * 0.5;
    const x0 = r;
    const x1 = w - r;
    if (x1 > x0) {
      const t = Math.max(0, Math.min(1, (px - x0) / (x1 - x0)));
      const cx = x0 + t * (x1 - x0);
      return Math.hypot(px - cx, py - cy) - r;
    }
    return Math.hypot(px - w * 0.5, py - cy) - r;
  }

  function circleSDF2D(px, py, w, h) {
    const r = Math.min(w, h) * 0.5;
    return Math.hypot(px - w * 0.5, py - h * 0.5) - r;
  }

  function buildLensMapDataURL(width, height, isCircle, bezelWidth) {
    const scale = Math.min(1, 256 / Math.max(width, height));
    const cw = Math.max(24, Math.round(width * scale));
    const ch = Math.max(24, Math.round(height * scale));
    const bezel = Math.max(5, bezelWidth * scale);
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const img = ctx.createImageData(cw, ch);
    const data = img.data;
    const eps = 1.25;
    const sdfFn = isCircle ? circleSDF2D : pillSDF2D;

    for (let y = 0; y < ch; y++) {
      const py = y + 0.5;
      for (let x = 0; x < cw; x++) {
        const px = x + 0.5;
        const idx = (y * cw + x) * 4;
        const distInward = -sdfFn(px, py, cw, ch);

        if (distInward >= bezel) {
          data[idx] = 128;
          data[idx + 1] = 128;
          data[idx + 2] = 128;
          data[idx + 3] = 255;
          continue;
        }

        const t = 1 - Math.max(0, Math.min(bezel, distInward)) / bezel;
        const strength = Math.pow(t, 1.75);
        const gx = sdfFn(px + eps, py, cw, ch) - sdfFn(px - eps, py, cw, ch);
        const gy = sdfFn(px, py + eps, cw, ch) - sdfFn(px, py - eps, cw, ch);
        const len = Math.hypot(gx, gy) || 1;
        // Pull strictly inward along SDF normal for clean convex lens bend (no dark fringes)
        const dx = -(gx / len) * strength;
        const dy = -(gy / len) * strength;

        data[idx] = Math.max(0, Math.min(255, Math.round(128 + dx * 127)));
        data[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + dy * 127)));
        data[idx + 2] = 128;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }

  function createChromeSvgDefs() {
    let svg = document.getElementById('lg-chrome-svg-defs');
    if (svg) return svg;
    const svgNS = 'http://www.w3.org/2000/svg';
    svg = document.createElementNS(svgNS, 'svg');
    svg.id = 'lg-chrome-svg-defs';
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.position = 'fixed';
    svg.style.top = '0';
    svg.style.left = '0';
    svg.style.width = '0';
    svg.style.height = '0';
    svg.style.pointerEvents = 'none';
    svg.style.overflow = 'hidden';
    svg.appendChild(document.createElementNS(svgNS, 'defs'));
    document.body.appendChild(svg);
    return svg;
  }

  function attachSvgRefractionFilter(el, isCircle, filterCache) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 12 || rect.height < 12) return;

    const qw = Math.round(rect.width / 4) * 4;
    const qh = Math.round(rect.height / 4) * 4;
    const key = `${qw}x${qh}_${isCircle ? 'c' : 'p'}`;
    let id = filterCache.get(key);

    if (!id) {
      const bezel = isCircle ? Math.min(qw, qh) * 0.34 : Math.min(qw, qh) * 0.38;
      const dispScale = isCircle ? 18 : 22;
      const mapUrl = buildLensMapDataURL(qw, qh, isCircle, bezel);
      if (!mapUrl) return;

      const svgNS = 'http://www.w3.org/2000/svg';
      const xlinkNS = 'http://www.w3.org/1999/xlink';
      const defs = createChromeSvgDefs().querySelector('defs');
      id = `lg-chrome-lens-${filterCache.size}`;

      const filter = document.createElementNS(svgNS, 'filter');
      filter.setAttribute('id', id);
      filter.setAttribute('x', '0');
      filter.setAttribute('y', '0');
      filter.setAttribute('width', String(qw));
      filter.setAttribute('height', String(qh));
      filter.setAttribute('filterUnits', 'userSpaceOnUse');
      filter.setAttribute('primitiveUnits', 'userSpaceOnUse');
      filter.setAttribute('color-interpolation-filters', 'sRGB');

      const feImage = document.createElementNS(svgNS, 'feImage');
      feImage.setAttribute('href', mapUrl);
      feImage.setAttributeNS(xlinkNS, 'xlink:href', mapUrl);
      feImage.setAttribute('x', '0');
      feImage.setAttribute('y', '0');
      feImage.setAttribute('width', String(qw));
      feImage.setAttribute('height', String(qh));
      feImage.setAttribute('preserveAspectRatio', 'none');
      feImage.setAttribute('result', 'lensMap');

      const feDisp = document.createElementNS(svgNS, 'feDisplacementMap');
      feDisp.setAttribute('in', 'SourceGraphic');
      feDisp.setAttribute('in2', 'lensMap');
      feDisp.setAttribute('scale', String(dispScale));
      feDisp.setAttribute('xChannelSelector', 'R');
      feDisp.setAttribute('yChannelSelector', 'G');

      filter.appendChild(feImage);
      filter.appendChild(feDisp);
      defs.appendChild(filter);
      filterCache.set(key, id);
    }

    if (el.dataset.lgSvgLens !== id) {
      el.dataset.lgSvgLens = id;
      el.style.setProperty('--lg-chrome-filter', `url(#${id})`);
      el.classList.add('lg-has-svg-refraction');
    }
  }

  function isMobileDevice() {
    const ua = navigator.userAgent || '';
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
    return (
      window.matchMedia &&
      window.matchMedia('(pointer: coarse)').matches &&
      window.innerWidth <= 900
    );
  }

  function getControls() {
    const c = window.glassControls || {};
    return {
      edgeIntensity: c.edgeIntensity !== undefined ? c.edgeIntensity : 0.018,
      rimIntensity: c.rimIntensity !== undefined ? c.rimIntensity : 0.075,
      baseIntensity: c.baseIntensity !== undefined ? c.baseIntensity : 0.008,
      edgeDistance: c.edgeDistance !== undefined ? c.edgeDistance : 0.16,
      rimDistance: c.rimDistance !== undefined ? c.rimDistance : 0.72,
      baseDistance: c.baseDistance !== undefined ? c.baseDistance : 0.1,
      cornerBoost: c.cornerBoost !== undefined ? c.cornerBoost : 0.022,
      rippleEffect: c.rippleEffect !== undefined ? c.rippleEffect : 0.03,
      blurRadius: c.blurRadius !== undefined ? c.blurRadius : 6.0
    };
  }

  function extractSvgDataUrlFromCss() {
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue('--bg-image')
      .trim();
    const match = raw.match(
      /url\(\s*"(data:image\/svg\+xml,[^"]+)"\s*\)|url\(\s*'(data:image\/svg\+xml,[^']+)'\s*\)/
    );
    if (!match) return null;

    let dataUrl = match[1] || match[2];
    try {
      const prefix = 'data:image/svg+xml,';
      const decoded = decodeURIComponent(dataUrl.slice(prefix.length));
      const svgOpenTag = decoded.match(/<svg\b[^>]*>/);
      if (svgOpenTag && !/\bwidth=/.test(svgOpenTag[0])) {
        const sized = decoded.replace(
          /<svg\b/,
          '<svg width="1440" height="900"'
        );
        dataUrl = prefix + encodeURIComponent(sized);
      }
    } catch (e) {
      // Fallback to raw data URL if decoding fails
    }
    return dataUrl;
  }

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('Liquid glass shader compile error:', gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function createProgram(gl, vsSource, fsSource) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
    if (!vs || !fs) return null;

    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error('Liquid glass program link error:', gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      return null;
    }
    return program;
  }

  const VS_SOURCE = `
    attribute vec2 a_position;
    attribute vec2 a_texcoord;
    varying vec2 v_texcoord;

    void main() {
      gl_Position = vec4(a_position, 0.0, 1.0);
      v_texcoord = a_texcoord;
    }
  `;

  function buildFragmentShader(isMobile, isChrome) {
    const blurBound = isMobile ? '2.0' : '4.0';
    const blurDistMax = isMobile ? '2.5' : '4.0';
    const ambientSamples = isMobile ? '3.0' : '5.0';

    return `
      precision mediump float;

      uniform sampler2D u_image;
      uniform vec2 u_resolution;
      uniform vec2 u_cardTopLeft;
      uniform vec2 u_viewportSize;
      uniform vec2 u_coverSize;
      uniform vec2 u_coverOffset;
      uniform float u_blurRadius;
      uniform float u_borderRadius;
      uniform float u_shapeType;
      uniform float u_warp;
      uniform float u_edgeIntensity;
      uniform float u_rimIntensity;
      uniform float u_baseIntensity;
      uniform float u_edgeDistance;
      uniform float u_rimDistance;
      uniform float u_baseDistance;
      uniform float u_cornerBoost;
      uniform float u_rippleEffect;
      uniform float u_tintOpacity;
      uniform float u_opacity;
      uniform float u_hover;
      uniform float u_isDark;

      varying vec2 v_texcoord;

      float roundedRectDistance(vec2 coord, vec2 size, float radius) {
        vec2 center = size * 0.5;
        float r = min(radius, min(center.x, center.y));
        vec2 pixelCoord = coord * size;
        vec2 toCorner = abs(pixelCoord - center) - (center - r);
        float outsideCorner = length(max(toCorner, 0.0));
        float insideCorner = min(max(toCorner.x, toCorner.y), 0.0);
        return outsideCorner + insideCorner - r;
      }

      float pillDistance(vec2 coord, vec2 size, float radius) {
        vec2 center = size * 0.5;
        vec2 pixelCoord = coord * size;
        float r = min(radius, min(center.x, center.y));
        vec2 capsuleStart = vec2(r, center.y);
        vec2 capsuleEnd = vec2(size.x - r, center.y);
        vec2 capsuleAxis = capsuleEnd - capsuleStart;
        float lenSq = dot(capsuleAxis, capsuleAxis);
        if (lenSq > 0.0001) {
          vec2 toPoint = pixelCoord - capsuleStart;
          float t = clamp(dot(toPoint, capsuleAxis) / lenSq, 0.0, 1.0);
          return length(pixelCoord - (capsuleStart + t * capsuleAxis)) - r;
        }
        return length(pixelCoord - center) - r;
      }

      float circleDistance(vec2 coord, vec2 size, float radius) {
        vec2 pixelCoord = coord * size;
        vec2 centerPixel = size * 0.5;
        return length(pixelCoord - centerPixel) - radius;
      }

      float shapeSDF(vec2 coord, vec2 size, float radius) {
        if (u_shapeType > 1.5) return circleDistance(coord, size, min(size.x, size.y) * 0.5);
        if (u_shapeType > 0.5) return pillDistance(coord, size, min(size.x, size.y) * 0.5);
        return roundedRectDistance(coord, size, radius);
      }

      vec2 shapeNormalAt(vec2 coord, vec2 size, float radius) {
        float eps = 1.5;
        vec2 d = vec2(eps) / max(size, vec2(4.0));
        float gx = shapeSDF(coord + vec2(d.x, 0.0), size, radius)
                 - shapeSDF(coord - vec2(d.x, 0.0), size, radius);
        float gy = shapeSDF(coord + vec2(0.0, d.y), size, radius)
                 - shapeSDF(coord - vec2(0.0, d.y), size, radius);
        vec2 g = vec2(gx, gy);
        float len = length(g);
        if (len > 0.0001) return g / len;
        vec2 fallback = coord - vec2(0.5);
        float flen = length(fallback);
        return flen > 0.0001 ? fallback / flen : vec2(0.0, -1.0);
      }

      vec3 sampleScene(vec2 uv) {
        return texture2D(u_image, clamp(uv, 0.001, 0.999)).rgb;
      }

      void main() {
        vec2 coord = v_texcoord;
        float minDim = max(1.0, min(u_resolution.x, u_resolution.y));
        float clampedRadius = min(u_borderRadius, minDim * 0.5);

        float maskDistance = shapeSDF(coord, u_resolution, clampedRadius);
        float mask = 1.0 - smoothstep(-1.0, 1.0, maskDistance);
        if (mask < 0.004) discard;

        vec2 vpPixel = u_cardTopLeft + coord * u_resolution;
        vec2 baseUV = (vpPixel - u_coverOffset) / max(u_coverSize, vec2(1.0));

        float distFromEdgeShape = max(-maskDistance, 0.0);
        vec2 shapeNormal = shapeNormalAt(coord, u_resolution, clampedRadius);

        float distFromLeft = coord.x;
        float distFromRight = 1.0 - coord.x;
        float distFromTop = coord.y;
        float distFromBottom = 1.0 - coord.y;
        float distFromEdge = distFromEdgeShape / minDim;

        float baseIntensity = 1.0 - exp(-distFromEdgeShape * u_baseDistance);
        float edgeIntensity = exp(-distFromEdgeShape * u_edgeDistance);
        float rimIntensity = exp(-distFromEdgeShape * u_rimDistance);

        float baseComponent = u_warp > 0.5 ? baseIntensity * u_baseIntensity : 0.0;
        float totalIntensity = baseComponent + edgeIntensity * u_edgeIntensity + rimIntensity * u_rimIntensity;
        vec2 baseRefraction = shapeNormal * totalIntensity;

        float cornerProximityX = min(distFromLeft, distFromRight);
        float cornerProximityY = min(distFromTop, distFromBottom);
        float cornerDistance = max(cornerProximityX, cornerProximityY);
        float cornerNormalized = cornerDistance * minDim;
        float cornerBoost = exp(-cornerNormalized * 0.3) * u_cornerBoost;
        vec2 cornerRefraction = shapeNormal * cornerBoost;

        vec2 perpendicular = vec2(-shapeNormal.y, shapeNormal.x);
        float rippleWave = sin(distFromEdge * 25.0) * u_rippleEffect * rimIntensity;
        vec2 textureRefraction = perpendicular * rippleWave;

        vec2 totalRefraction = baseRefraction + cornerRefraction + textureRefraction;
        // Calibrated lip bend: crisp physical edge refraction without stretching
        // across small 44px pills/circles
        float refractScale = ${isChrome ? '0.26' : '0.42'};
        vec2 refractPixels = totalRefraction * min(u_viewportSize.x, u_viewportSize.y) * refractScale;
        vec2 textureCoord = clamp(baseUV + refractPixels / max(u_coverSize, vec2(1.0)), 0.001, 0.999);

        // Weighted circular Gaussian blur
        vec3 color = vec3(0.0);
        vec2 texelSize = 1.0 / max(u_coverSize, vec2(1.0));
        float sigma = max(0.45, u_blurRadius * ${isChrome ? '0.10' : '0.30'});
        vec2 blurStep = texelSize * (sigma * ${isMobile ? '1.35' : '0.85'});
        float totalWeight = 0.0;

        for (float i = -${blurBound}; i <= ${blurBound}; i += 1.0) {
          for (float j = -${blurBound}; j <= ${blurBound}; j += 1.0) {
            float d = length(vec2(i, j));
            if (d > ${blurDistMax}) continue;
            float w = exp(-(d * d) / (2.0 * sigma * sigma));
            color += sampleScene(textureCoord + vec2(i, j) * blurStep) * w;
            totalWeight += w;
          }
        }
        color /= max(totalWeight, 0.0001);

        // Vertical glass tint gradient (identical to dashersw/liquid-glass-js)
        float gradientPosition = coord.y;
        float effectiveTint = u_tintOpacity + u_hover * 0.06;
        ${isChrome ? 'effectiveTint *= 0.35;' : ''}
        vec3 topTint = vec3(1.0, 1.0, 1.0);
        vec3 bottomTint = vec3(0.7, 0.7, 0.7);
        vec3 gradientTint = mix(topTint, bottomTint, gradientPosition);
        vec3 tintedColor = mix(color, gradientTint, effectiveTint);

        // Sampled ambient gradient across the element's vertical band
        float topY = clamp((u_cardTopLeft.y + u_resolution.y * 0.12 - u_coverOffset.y) / max(u_coverSize.y, 1.0), 0.001, 0.999);
        float midY = clamp((u_cardTopLeft.y + u_resolution.y * 0.50 - u_coverOffset.y) / max(u_coverSize.y, 1.0), 0.001, 0.999);
        float botY = clamp((u_cardTopLeft.y + u_resolution.y * 0.88 - u_coverOffset.y) / max(u_coverSize.y, 1.0), 0.001, 0.999);

        vec3 topColor = vec3(0.0);
        vec3 midColor = vec3(0.0);
        vec3 botColor = vec3(0.0);
        for (float s = 0.0; s < ${ambientSamples}; s += 1.0) {
          float frac = (s + 0.5) / ${ambientSamples};
          float sx = clamp((u_cardTopLeft.x + u_resolution.x * frac - u_coverOffset.x) / max(u_coverSize.x, 1.0), 0.001, 0.999);
          topColor += texture2D(u_image, vec2(sx, topY)).rgb;
          midColor += texture2D(u_image, vec2(sx, midY)).rgb;
          botColor += texture2D(u_image, vec2(sx, botY)).rgb;
        }
        topColor /= ${ambientSamples};
        midColor /= ${ambientSamples};
        botColor /= ${ambientSamples};

        vec3 sampledGradient;
        if (gradientPosition < 0.1) {
          sampledGradient = topColor;
        } else if (gradientPosition > 0.9) {
          sampledGradient = botColor;
        } else {
          float tPos = (gradientPosition - 0.1) / 0.8;
          sampledGradient = tPos < 0.5
            ? mix(topColor, midColor, tPos * 2.0)
            : mix(midColor, botColor, (tPos - 0.5) * 2.0);
        }

        vec3 finalRgb = mix(tintedColor, sampledGradient, effectiveTint * 0.3);

        // Clean specular liquid meniscus rim (top lip + subtle bottom caustic bounce)
        float rimBand = exp(-distFromEdgeShape * ${isChrome ? '0.48' : '0.48'}) * (${isChrome ? '0.28' : '0.20'} + u_hover * 0.08);
        float topRim = rimBand * smoothstep(0.58, 0.0, coord.y);
        float botRim = rimBand * ${isChrome ? '0.45' : '0.42'} * smoothstep(0.60, 1.0, coord.y);
        finalRgb = mix(finalRgb, vec3(1.0), clamp(topRim + botRim, 0.0, 0.38));

        gl_FragColor = vec4(finalRgb, mask * u_opacity);
      }
    `;
  }

  function setupGLContext(canvas, isMobile, isChrome, onLost) {
    const gl = canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: true,
      powerPreference: isMobile ? 'default' : 'high-performance'
    });
    if (!gl) {
      canvas.remove();
      return null;
    }

    const program = createProgram(gl, VS_SOURCE, buildFragmentShader(isMobile, isChrome));
    if (!program) {
      canvas.remove();
      return null;
    }

    gl.useProgram(program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);

    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const texBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, texBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 0]),
      gl.STATIC_DRAW
    );

    const posLoc = gl.getAttribLocation(program, 'a_position');
    const texLoc = gl.getAttribLocation(program, 'a_texcoord');
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, texBuf);
    gl.enableVertexAttribArray(texLoc);
    gl.vertexAttribPointer(texLoc, 2, gl.FLOAT, false, 0, 0);

    const locs = {
      image: gl.getUniformLocation(program, 'u_image'),
      resolution: gl.getUniformLocation(program, 'u_resolution'),
      cardTopLeft: gl.getUniformLocation(program, 'u_cardTopLeft'),
      viewportSize: gl.getUniformLocation(program, 'u_viewportSize'),
      coverSize: gl.getUniformLocation(program, 'u_coverSize'),
      coverOffset: gl.getUniformLocation(program, 'u_coverOffset'),
      blurRadius: gl.getUniformLocation(program, 'u_blurRadius'),
      borderRadius: gl.getUniformLocation(program, 'u_borderRadius'),
      shapeType: gl.getUniformLocation(program, 'u_shapeType'),
      warp: gl.getUniformLocation(program, 'u_warp'),
      edgeIntensity: gl.getUniformLocation(program, 'u_edgeIntensity'),
      rimIntensity: gl.getUniformLocation(program, 'u_rimIntensity'),
      baseIntensity: gl.getUniformLocation(program, 'u_baseIntensity'),
      edgeDistance: gl.getUniformLocation(program, 'u_edgeDistance'),
      rimDistance: gl.getUniformLocation(program, 'u_rimDistance'),
      baseDistance: gl.getUniformLocation(program, 'u_baseDistance'),
      cornerBoost: gl.getUniformLocation(program, 'u_cornerBoost'),
      rippleEffect: gl.getUniformLocation(program, 'u_rippleEffect'),
      tintOpacity: gl.getUniformLocation(program, 'u_tintOpacity'),
      opacity: gl.getUniformLocation(program, 'u_opacity'),
      hover: gl.getUniformLocation(program, 'u_hover'),
      isDark: gl.getUniformLocation(program, 'u_isDark')
    };

    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(locs.image, 0);

    const ctxObj = {
      canvas: canvas,
      gl: gl,
      program: program,
      locs: locs,
      texture: texture,
      contextLost: false
    };

    canvas.addEventListener('webglcontextlost', function (e) {
      e.preventDefault();
      ctxObj.contextLost = true;
      canvas.style.display = 'none';
      if (onLost) onLost(ctxObj);
    });

    return ctxObj;
  }

  function bindSharedUniforms(layer, vpW, vpH, cover, ctrl, tint, isDark) {
    const gl = layer.gl;
    const locs = layer.locs;
    gl.useProgram(layer.program);
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, layer.canvas.width, layer.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.uniform2f(locs.viewportSize, vpW, vpH);
    gl.uniform2f(locs.coverSize, cover.coverW, cover.coverH);
    gl.uniform2f(locs.coverOffset, cover.offsetX, cover.offsetY);
    gl.uniform1f(locs.blurRadius, ctrl.blurRadius);
    gl.uniform1f(locs.warp, 0.0);
    gl.uniform1f(locs.edgeIntensity, ctrl.edgeIntensity);
    gl.uniform1f(locs.rimIntensity, ctrl.rimIntensity);
    gl.uniform1f(locs.baseIntensity, ctrl.baseIntensity);
    gl.uniform1f(locs.edgeDistance, ctrl.edgeDistance);
    gl.uniform1f(locs.rimDistance, ctrl.rimDistance);
    gl.uniform1f(locs.baseDistance, ctrl.baseDistance);
    gl.uniform1f(locs.cornerBoost, ctrl.cornerBoost);
    gl.uniform1f(locs.rippleEffect, ctrl.rippleEffect);
    gl.uniform1f(locs.tintOpacity, tint);
    gl.uniform1f(locs.isDark, isDark ? 1.0 : 0.0);
  }

  function initSharedGlass() {
    const cards = Array.from(document.querySelectorAll('.lg-glass'));
    if (!cards.length) return;

    const isMobile = isMobileDevice();
    const useSvgChromeLens = isMobile && supportsSvgBackdropRefraction();
    const svgFilterCache = new Map();

    // Remove any stale full-screen chrome overlay if present
    const staleOverlay = document.getElementById('lg-chrome-webgl-canvas');
    if (staleOverlay) staleOverlay.remove();

    // 1. Shared cards WebGL context (behind .lg-page text)
    const cardsCanvas = document.createElement('canvas');
    cardsCanvas.id = 'lg-cards-webgl-canvas';
    cardsCanvas.className = 'lg-cards-webgl-canvas';
    cardsCanvas.setAttribute('aria-hidden', 'true');
    document.body.insertBefore(cardsCanvas, document.body.firstChild);

    const cardsLayer = setupGLContext(cardsCanvas, isMobile, false, function () {
      document.body.classList.remove('lg-cards-webgl-ready');
    });

    // 2. Mobile floating chrome refraction:
    //    - Chromium/Android Chrome: REAL live GPU SVG <feDisplacementMap> bending
    //      actual text (tamilmk.tech, cards, icons) & wallpaper with ZERO WebGL contexts
    //    - iOS Safari / Firefox Mobile: lean pure-wallpaper attached WebGL canvases
    const attachedItems = [];
    let lastWallpaperCanvas = null;
    let lastSmallWallpaperCanvas = null;

    function attachChromeCanvas(el, shapeType) {
      if (!el || el.dataset.lgAttached === 'true') return;
      el.dataset.lgAttached = 'true';

      const c = document.createElement('canvas');
      c.className = 'lg-attached-glass-canvas';
      c.setAttribute('aria-hidden', 'true');
      el.insertBefore(c, el.firstChild);

      const layer = setupGLContext(c, true, true, function () {
        el.classList.remove('lg-has-attached-webgl');
      });
      if (!layer) return;

      if (lastSmallWallpaperCanvas) {
        layer.gl.bindTexture(layer.gl.TEXTURE_2D, layer.texture);
        layer.gl.texImage2D(layer.gl.TEXTURE_2D, 0, layer.gl.RGBA, layer.gl.RGBA, layer.gl.UNSIGNED_BYTE, lastSmallWallpaperCanvas);
        el.classList.add('lg-has-attached-webgl');
      }

      attachedItems.push({ el: el, layer: layer, shapeType: shapeType });
    }

    function ensureMobileChromeAttached() {
      if (!isMobile) return;
      const dockShell = document.querySelector('.liquid-dock-shell');
      const themeBtn = document.querySelector('#liquid-theme-slot .glass-button');
      const scrollTopBtn = document.querySelector('#liquid-scroll-top .glass-button');

      if (useSvgChromeLens) {
        attachSvgRefractionFilter(dockShell, false, svgFilterCache);
        attachSvgRefractionFilter(themeBtn, true, svgFilterCache);
        attachSvgRefractionFilter(scrollTopBtn, true, svgFilterCache);
        return;
      }

      attachChromeCanvas(dockShell, 1.0);
      attachChromeCanvas(themeBtn, 2.0);
      attachChromeCanvas(scrollTopBtn, 2.0);
    }

    if (!cardsLayer && !isMobile) return;

    let textureReady = false;
    let imgAspect = 1440 / 900;
    let vpW = window.innerWidth;
    let vpH = window.innerHeight;
    let renderRaf = 0;
    let animEndTime = 0;
    let lastTheme = getTheme();

    const cardState = cards.map(function (el) {
      const state = { el: el, hovered: false, hoverMix: 0, radius: 26 };
      if (!isMobile && el.classList.contains('lg-glass-interactive')) {
        el.addEventListener('pointerenter', function () {
          state.hovered = true;
          keepAnimatingFor(420);
        });
        el.addEventListener('pointerleave', function () {
          state.hovered = false;
          keepAnimatingFor(420);
        });
      }
      return state;
    });

    function resizeLayers() {
      if (cardsLayer && !cardsLayer.contextLost) {
        const cRect = cardsLayer.canvas.getBoundingClientRect();
        vpW = cRect.width || document.documentElement.clientWidth || window.innerWidth;
        vpH = cRect.height || document.documentElement.clientHeight || window.innerHeight;
        cardsLayer.canvas.width = Math.max(1, Math.round(vpW));
        cardsLayer.canvas.height = Math.max(1, Math.round(vpH));
      } else {
        vpW = document.documentElement.clientWidth || window.innerWidth;
        vpH = document.documentElement.clientHeight || window.innerHeight;
      }

      cardState.forEach(function (item) {
        const computed = window.getComputedStyle(item.el);
        item.radius = parseFloat(computed.borderTopLeftRadius) || 26;
      });
    }

    function computeCoverGeometry() {
      const vpAspect = vpW / Math.max(1, vpH);
      let coverW, coverH;
      if (vpAspect > imgAspect) {
        coverW = vpW;
        coverH = vpW / imgAspect;
      } else {
        coverH = vpH;
        coverW = vpH * imgAspect;
      }
      return {
        coverW: coverW,
        coverH: coverH,
        offsetX: (vpW - coverW) * 0.5,
        offsetY: (vpH - coverH) * 0.5
      };
    }

    function uploadWallpaperTexture() {
      const svgUrl = extractSvgDataUrlFromCss();
      if (!svgUrl) return;

      const img = new Image();
      img.onload = function () {
        const texW = isMobile ? 1024 : 1440;
        const texH = isMobile ? 640 : 900;
        const off = document.createElement('canvas');
        off.width = texW;
        off.height = texH;
        const ctx = off.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, texW, texH);
        lastWallpaperCanvas = off;
        imgAspect = texW / texH;

        if (cardsLayer && !cardsLayer.contextLost) {
          cardsLayer.gl.bindTexture(cardsLayer.gl.TEXTURE_2D, cardsLayer.texture);
          cardsLayer.gl.texImage2D(cardsLayer.gl.TEXTURE_2D, 0, cardsLayer.gl.RGBA, cardsLayer.gl.RGBA, cardsLayer.gl.UNSIGNED_BYTE, off);
          document.body.classList.add('lg-cards-webgl-ready');
        }

        if (isMobile) {
          if (useSvgChromeLens) {
            ensureMobileChromeAttached();
          } else {
            // Tiny 512x320 texture for attached chrome buttons (~0.6MB VRAM each)
            const small = document.createElement('canvas');
            small.width = 512;
            small.height = 320;
            const sctx = small.getContext('2d');
            if (sctx) {
              sctx.drawImage(off, 0, 0, 512, 320);
              lastSmallWallpaperCanvas = small;
              ensureMobileChromeAttached();
              attachedItems.forEach(function (item) {
                if (item.layer.contextLost) return;
                item.layer.gl.bindTexture(item.layer.gl.TEXTURE_2D, item.layer.texture);
                item.layer.gl.texImage2D(item.layer.gl.TEXTURE_2D, 0, item.layer.gl.RGBA, item.layer.gl.RGBA, item.layer.gl.UNSIGNED_BYTE, small);
                item.el.classList.add('lg-has-attached-webgl');
              });
            }
          }
        }

        textureReady = true;
        scheduleRender();
      };
      img.src = svgUrl;
    }

    function renderFrame(now) {
      renderRaf = 0;
      if (!textureReady) return;

      const ctrl = getControls();
      const tint = getTintOpacity();
      const isDark = getTheme() === 'dark';

      // Sync canvas coordinate frame live with actual fixed canvas box (fixes mobile URL-bar drift)
      let cRectLeft = 0;
      let cRectBottom = vpH;
      if (cardsLayer && !cardsLayer.contextLost) {
        const cr = cardsLayer.canvas.getBoundingClientRect();
        cRectLeft = cr.left;
        cRectBottom = cr.bottom;
        vpW = cr.width || vpW;
        vpH = cr.height || vpH;
        const targetW = Math.max(1, Math.round(vpW));
        const targetH = Math.max(1, Math.round(vpH));
        if (cardsLayer.canvas.width !== targetW || cardsLayer.canvas.height !== targetH) {
          cardsLayer.canvas.width = targetW;
          cardsLayer.canvas.height = targetH;
        }
      }

      const cover = computeCoverGeometry();
      let needsAnotherFrame = false;

      // 1. Collect visible cards
      const visibleCards = [];
      for (let i = 0; i < cardState.length; i++) {
        const item = cardState[i];
        const targetHover = item.hovered ? 1 : 0;
        const diff = targetHover - item.hoverMix;
        if (Math.abs(diff) > 0.005) {
          item.hoverMix += diff * 0.18;
          needsAnotherFrame = true;
        } else {
          item.hoverMix = targetHover;
        }

        const rect = item.el.getBoundingClientRect();
        if (
          rect.width < 2 ||
          rect.height < 2 ||
          rect.bottom <= -4 ||
          rect.top >= vpH + 4 ||
          rect.right <= -4 ||
          rect.left >= vpW + 4
        ) {
          continue;
        }

        const opacity = parseFloat(window.getComputedStyle(item.el).opacity);
        if (opacity <= 0.01) continue;

        visibleCards.push({ rect: rect, radius: item.radius, opacity: opacity, hover: item.hoverMix });
      }

      // 2. Render all visible .lg-glass cards relative to actual canvas box
      if (cardsLayer && !cardsLayer.contextLost) {
        bindSharedUniforms(cardsLayer, vpW, vpH, cover, ctrl, tint, isDark);
        cardsLayer.gl.enable(cardsLayer.gl.SCISSOR_TEST);
        for (let i = 0; i < visibleCards.length; i++) {
          const c = visibleCards[i];
          const r = c.rect;
          const vx = Math.round(r.left - cRectLeft);
          const vy = Math.round(cRectBottom - r.bottom);
          const vw = Math.max(1, Math.round(r.width));
          const vh = Math.max(1, Math.round(r.height));
          const sx = Math.max(0, vx);
          const sy = Math.max(0, vy);
          const ex = Math.min(cardsLayer.canvas.width, vx + vw);
          const ey = Math.min(cardsLayer.canvas.height, vy + vh);
          if (ex <= sx || ey <= sy) continue;

          cardsLayer.gl.viewport(vx, vy, vw, vh);
          cardsLayer.gl.scissor(sx, sy, ex - sx, ey - sy);
          cardsLayer.gl.uniform2f(cardsLayer.locs.resolution, r.width, r.height);
          cardsLayer.gl.uniform2f(cardsLayer.locs.cardTopLeft, r.left, r.top);
          cardsLayer.gl.uniform1f(cardsLayer.locs.borderRadius, c.radius);
          cardsLayer.gl.uniform1f(cardsLayer.locs.shapeType, 0.0);
          cardsLayer.gl.uniform1f(cardsLayer.locs.opacity, c.opacity);
          cardsLayer.gl.uniform1f(cardsLayer.locs.hover, c.hover);
          cardsLayer.gl.drawArrays(cardsLayer.gl.TRIANGLES, 0, 6);
        }
        cardsLayer.gl.disable(cardsLayer.gl.SCISSOR_TEST);
      }

      // 3. Render each atomically attached mobile chrome canvas (zero detachment possible!)
      if (isMobile && attachedItems.length) {
        for (let i = 0; i < attachedItems.length; i++) {
          const item = attachedItems[i];
          if (item.layer.contextLost) continue;
          const r = item.el.getBoundingClientRect();
          if (r.width < 4 || r.height < 4) continue;

          const tw = Math.max(1, Math.round(r.width));
          const th = Math.max(1, Math.round(r.height));
          if (item.layer.canvas.width !== tw || item.layer.canvas.height !== th) {
            item.layer.canvas.width = tw;
            item.layer.canvas.height = th;
          }

          bindSharedUniforms(item.layer, vpW, vpH, cover, ctrl, tint, isDark);

          item.layer.gl.uniform2f(item.layer.locs.resolution, r.width, r.height);
          item.layer.gl.uniform2f(item.layer.locs.cardTopLeft, r.left, r.top);
          item.layer.gl.uniform1f(item.layer.locs.borderRadius, r.height * 0.5);
          item.layer.gl.uniform1f(item.layer.locs.shapeType, item.shapeType);
          item.layer.gl.uniform1f(item.layer.locs.opacity, 1.0);
          item.layer.gl.uniform1f(item.layer.locs.hover, 0.0);
          item.layer.gl.drawArrays(item.layer.gl.TRIANGLES, 0, 6);
        }
      }

      if (needsAnotherFrame || (now && now < animEndTime)) {
        scheduleRender();
      }
    }

    function scheduleRender() {
      if (!renderRaf) {
        renderRaf = requestAnimationFrame(renderFrame);
      }
    }

    function keepAnimatingFor(ms) {
      animEndTime = Math.max(animEndTime, performance.now() + ms);
      scheduleRender();
    }

    window.addEventListener('scroll', scheduleRender, { passive: true });
    window.addEventListener('resize', function () {
      ensureMobileChromeAttached();
      resizeLayers();
      scheduleRender();
    }, { passive: true });

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', function () {
        resizeLayers();
        scheduleRender();
      }, { passive: true });
      window.visualViewport.addEventListener('scroll', scheduleRender, { passive: true });
    }

    cards.forEach(function (card) {
      card.addEventListener('transitionrun', function () {
        keepAnimatingFor(700);
      });
      card.addEventListener('transitionend', scheduleRender);
      card.addEventListener('transitioncancel', scheduleRender);
    });

    if ('MutationObserver' in window) {
      const themeObserver = new MutationObserver(function () {
        const current = getTheme();
        if (current !== lastTheme) {
          lastTheme = current;
          uploadWallpaperTexture();
        }
      });
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme']
      });
    }

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () {
        resizeLayers();
        scheduleRender();
      });
    }

    if ('ResizeObserver' in window) {
      const ro = new ResizeObserver(function () {
        resizeLayers();
        scheduleRender();
      });
      ro.observe(document.body);
    }

    resizeLayers();
    uploadWallpaperTexture();

    window.refreshLiquidGlassCards = function () {
      ensureMobileChromeAttached();
      resizeLayers();
      scheduleRender();
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSharedGlass);
  } else {
    initSharedGlass();
  }
})();
