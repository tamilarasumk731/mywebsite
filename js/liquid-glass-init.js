/* ========================================================================
 * Apple Liquid Glass Runtime + dashersw/liquid-glass-js Integration
 * Total WebGL contexts: 10 (1 dock + 6 nav buttons + theme + top + cards)
 * ======================================================================== */

(function () {
  // Subtle, clean Apple Liquid Glass refraction values
  window.glassControls = {
    edgeIntensity: 0.018,
    rimIntensity: 0.075,
    baseIntensity: 0.008,
    edgeDistance: 0.16,
    rimDistance: 0.72,
    baseDistance: 0.1,
    cornerBoost: 0.022,
    rippleEffect: 0.03,
    blurRadius: 6.0,
    tintOpacity: 0.18
  };

  function getTheme() {
    return document.documentElement.getAttribute('data-theme') || 'light';
  }

  function getTintOpacity() {
    return getTheme() === 'dark' ? 0.14 : 0.24;
  }

  function getThemeGlyph() {
    return getTheme() === 'dark' ? '☀' : '☾';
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

  function shouldIgnoreSnapshotElement(element) {
    if (!element || !element.classList) return false;
    return (
      element.classList.contains('glass-container') ||
      element.classList.contains('glass-button') ||
      element.classList.contains('glass-button-text') ||
      element.classList.contains('liquid-dock-bar') ||
      element.classList.contains('liquid-dock-wrapper') ||
      element.classList.contains('liquid-theme-slot') ||
      element.classList.contains('liquid-scroll-top') ||
      element.classList.contains('lg-scroll-progress') ||
      element.classList.contains('lg-sheen') ||
      element.classList.contains('lg-cards-webgl-canvas') ||
      element.classList.contains('lg-chrome-webgl-canvas')
    );
  }

  function smoothScrollTo(selector) {
    const target = document.querySelector(selector);
    if (!target) return;
    const offset = window.innerWidth <= 720 ? 16 : 86;
    window.scrollTo({
      top: Math.max(0, target.getBoundingClientRect().top + window.scrollY - offset),
      behavior: 'smooth'
    });
  }

  function markReadyWhenInitialized() {
    if (typeof Container === 'undefined') return;
    let attempts = 0;
    const timer = setInterval(function () {
      attempts += 1;
      let allReady = true;
      Container.instances.forEach(function (instance) {
        if (instance.webglInitialized && instance.element) {
          instance.element.classList.add('webgl-ready');
        } else {
          allReady = false;
        }
      });
      if (allReady || attempts > 30) {
        clearInterval(timer);
      }
    }, 120);
  }

  function recaptureSnapshot() {
    if (isMobileDevice()) return;
    if (typeof Container === 'undefined' || typeof html2canvas === 'undefined') return;
    if (Container.isCapturing) return;

    Container.pageSnapshot = null;
    Container.isCapturing = true;
    Container.waitingForSnapshot = Container.instances.slice();

    const cfg = Container.getSnapshotOptions
      ? Container.getSnapshotOptions(shouldIgnoreSnapshotElement)
      : {
          docW: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth, window.innerWidth),
          docH: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, window.innerHeight),
          options: {
            scale: 1,
            useCORS: true,
            allowTaint: true,
            backgroundColor: null,
            ignoreElements: shouldIgnoreSnapshotElement
          }
        };

    html2canvas(document.body, cfg.options)
      .then(function (snapshot) {
        Container.pageSnapshot = snapshot;
        Container.snapshotCssWidth = cfg.docW;
        Container.snapshotCssHeight = cfg.docH;
        Container.isCapturing = false;

        const img = new Image();
        img.src = snapshot.toDataURL();
        img.onload = function () {
          const tint = getTintOpacity();

          Container.instances.forEach(function (instance) {
            instance.tintOpacity = tint;
            if (!instance.gl_refs || !instance.gl_refs.gl) return;
            const gl = instance.gl_refs.gl;

            if (instance.gl_refs.tintOpacityLoc) {
              gl.uniform1f(instance.gl_refs.tintOpacityLoc, tint);
            }

            if (typeof Button !== 'undefined' && instance instanceof Button && instance.parent && instance.isNestedGlass) {
              const containerCanvas = instance.parent.canvas;
              if (containerCanvas && containerCanvas.width > 0 && containerCanvas.height > 0) {
                gl.bindTexture(gl.TEXTURE_2D, instance.gl_refs.texture);
                gl.texImage2D(
                  gl.TEXTURE_2D,
                  0,
                  gl.RGBA,
                  containerCanvas.width,
                  containerCanvas.height,
                  0,
                  gl.RGBA,
                  gl.UNSIGNED_BYTE,
                  null
                );
                gl.uniform2f(instance.gl_refs.textureSizeLoc, containerCanvas.width, containerCanvas.height);
                if (instance.gl_refs.containerSizeLoc) {
                  gl.uniform2f(instance.gl_refs.containerSizeLoc, instance.parent.width, instance.parent.height);
                }
              }
            } else {
              gl.bindTexture(gl.TEXTURE_2D, instance.gl_refs.texture);
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
              gl.uniform2f(instance.gl_refs.textureSizeLoc, cfg.docW, cfg.docH);
              if (instance.gl_refs.pageHeightLoc) {
                gl.uniform1f(instance.gl_refs.pageHeightLoc, cfg.docH);
              }
            }

            if (instance.element) {
              instance.element.classList.add('webgl-ready');
            }
            if (instance.render) {
              instance.render();
            }
          });
        };

        Container.waitingForSnapshot = [];
      })
      .catch(function (error) {
        console.warn('Liquid glass snapshot capture skipped:', error);
        Container.isCapturing = false;
        Container.waitingForSnapshot = [];
      });
  }

  let themeButtonInstance = null;

  window.toggleTheme = function () {
    const next = getTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('theme', next);

    if (themeButtonInstance && themeButtonInstance.textElement) {
      themeButtonInstance.textElement.textContent = getThemeGlyph();
      themeButtonInstance.element.setAttribute('title', next === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    }

    setTimeout(recaptureSnapshot, 120);
  };

  function setupRevealAnimations() {
    const elements = document.querySelectorAll('.reveal');
    if (!elements.length) return;

    if (!('IntersectionObserver' in window)) {
      elements.forEach(function (el) {
        el.classList.add('is-visible');
      });
      return;
    }

    const observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
    );

    elements.forEach(function (el) {
      observer.observe(el);
    });
  }

  function setupActiveNavTracking(navButtons) {
    const sections = navButtons
      .map(function (entry) {
        return {
          el: document.querySelector(entry.target),
          btn: entry.btn
        };
      })
      .filter(function (s) {
        return !!s.el;
      });

    if (!sections.length) return;

    function updateActive() {
      const scrollMid = window.scrollY + window.innerHeight * 0.35;
      const atBottom =
        window.innerHeight + window.scrollY >=
        Math.max(document.body.scrollHeight, document.documentElement.scrollHeight) - 8;
      let activeIndex = -1;

      if (atBottom) {
        activeIndex = sections.length - 1;
      } else {
        sections.forEach(function (s, idx) {
          if (scrollMid >= s.el.offsetTop) {
            activeIndex = idx;
          }
        });
      }

      const dockWrapper = document.getElementById('liquid-dock');
      sections.forEach(function (s, idx) {
        if (idx === activeIndex) {
          const wasActive = s.btn.element.classList.contains('is-active');
          s.btn.element.classList.add('is-active');
          // On horizontally scrollable mobile dock, gently keep active pill in view
          if (!wasActive && dockWrapper && dockWrapper.scrollWidth > dockWrapper.clientWidth + 4) {
            const btnLeft = s.btn.element.offsetLeft;
            const btnWidth = s.btn.element.offsetWidth;
            const targetScroll = Math.max(
              0,
              Math.min(
                dockWrapper.scrollWidth - dockWrapper.clientWidth,
                btnLeft - (dockWrapper.clientWidth - btnWidth) * 0.5
              )
            );
            dockWrapper.scrollTo({ left: targetScroll, behavior: 'smooth' });
          }
        } else {
          s.btn.element.classList.remove('is-active');
        }
      });
    }

    window.addEventListener('scroll', updateActive, { passive: true });
    updateActive();
  }

  function initCssGlassChrome(dockWrapper, themeSlot, scrollTopWrapper, navItems) {
    document.body.classList.add('lg-mobile-css-glass');

    if (dockWrapper && !dockWrapper.dataset.initialized) {
      dockWrapper.dataset.initialized = 'true';

      // Wrap dockWrapper in a non-scrolling shell so the attached WebGL pill canvas
      // stays stationary while nav buttons glide smoothly inside the wrapper
      if (dockWrapper.parentNode && !dockWrapper.parentNode.classList.contains('liquid-dock-shell')) {
        const shell = document.createElement('div');
        shell.className = 'liquid-dock-shell';
        dockWrapper.parentNode.insertBefore(shell, dockWrapper);
        shell.appendChild(dockWrapper);
      }

      const pill = document.createElement('div');
      pill.className = 'glass-container glass-container-pill is-css-glass';
      const navButtons = [];

      navItems.forEach(function (item) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'glass-button is-css-glass';
        const label = document.createElement('span');
        label.className = 'glass-button-text';
        label.textContent = item.label;
        btn.appendChild(label);
        btn.addEventListener('click', function () {
          btn.blur();
          smoothScrollTo(item.target);
        });
        pill.appendChild(btn);
        navButtons.push({ target: item.target, btn: { element: btn } });
      });

      dockWrapper.appendChild(pill);
      dockWrapper.scrollLeft = 0;
      setupActiveNavTracking(navButtons);
    }

    if (themeSlot && !themeSlot.dataset.initialized) {
      themeSlot.dataset.initialized = 'true';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'glass-button glass-button-circle is-css-glass';
      btn.setAttribute('aria-label', 'Toggle color theme');
      btn.setAttribute('title', getTheme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
      const glyph = document.createElement('span');
      glyph.className = 'glass-button-text';
      glyph.textContent = getThemeGlyph();
      btn.appendChild(glyph);
      btn.addEventListener('click', function () {
        window.toggleTheme();
      });
      themeButtonInstance = { element: btn, textElement: glyph };
      themeSlot.appendChild(btn);
    }

    if (scrollTopWrapper && !scrollTopWrapper.dataset.initialized) {
      scrollTopWrapper.dataset.initialized = 'true';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'glass-button glass-button-circle is-css-glass';
      btn.setAttribute('aria-label', 'Back to top');
      btn.setAttribute('title', 'Back to top');
      const glyph = document.createElement('span');
      glyph.className = 'glass-button-text';
      glyph.textContent = '↑';
      btn.appendChild(glyph);
      btn.addEventListener('click', function () {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      scrollTopWrapper.appendChild(btn);

      function updateScrollTop() {
        if (window.scrollY > 280) {
          scrollTopWrapper.classList.add('visible');
        } else {
          scrollTopWrapper.classList.remove('visible');
        }
      }
      window.addEventListener('scroll', updateScrollTop, { passive: true });
      updateScrollTop();
    }
  }

  function initLiquidGlass() {
    const dockWrapper = document.getElementById('liquid-dock');
    const themeSlot = document.getElementById('liquid-theme-slot');
    const scrollTopWrapper = document.getElementById('liquid-scroll-top');
    const navItems = [
      { label: 'About', target: '#fh5co-about' },
      { label: 'Journey', target: '#fh5co-resume' },
      { label: 'Hackathons', target: '#fh5co-features' },
      { label: 'Skills', target: '#fh5co-skills' },
      { label: 'Projects', target: '#fh5co-work' },
      { label: 'Contact', target: '#fh5co-started' }
    ];

    // On real mobile/touch devices, use native GPU CSS liquid glass instead of
    // 10 WebGL contexts + large html2canvas snapshots (prevents mobile GPU crashes)
    if (isMobileDevice()) {
      initCssGlassChrome(dockWrapper, themeSlot, scrollTopWrapper, navItems);
      if (window.refreshLiquidGlassCards) {
        window.refreshLiquidGlassCards();
      }
      setupRevealAnimations();
      return;
    }

    // Patch Container.capturePageSnapshot ignoreElements to also skip our fixed chrome
    if (typeof Container !== 'undefined' && typeof Button !== 'undefined') {
      let currentIsMobile = window.innerWidth <= 720;
      const tint = getTintOpacity();

      function getNavMetrics(mobile) {
        return mobile
          ? { fontSize: 11, paddingX: 16, paddingY: 16 }
          : { fontSize: 14, paddingX: 28, paddingY: 17 };
      }

      // 1. Floating Pill Dock with nested WebGL glass buttons
      let navDockInstance = null;
      const navButtons = [];
      if (dockWrapper && !dockWrapper.dataset.initialized) {
        dockWrapper.dataset.initialized = 'true';

        navDockInstance = new Container({
          borderRadius: 28,
          type: 'pill',
          tintOpacity: tint
        });

        const metrics = getNavMetrics(currentIsMobile);
        navItems.forEach(function (item) {
          const btn = new Button({
            text: item.label,
            size: metrics.fontSize,
            paddingX: metrics.paddingX,
            paddingY: metrics.paddingY,
            type: 'pill',
            tintOpacity: tint,
            onClick: function () {
              smoothScrollTo(item.target);
            }
          });
          navDockInstance.addChild(btn);
          navButtons.push({ target: item.target, btn: btn });
        });

        dockWrapper.appendChild(navDockInstance.element);
        dockWrapper.scrollLeft = 0;
        setupActiveNavTracking(navButtons);
      }

      // 2. Circular WebGL Theme Toggle Button beside the dock
      if (themeSlot && !themeSlot.dataset.initialized) {
        themeSlot.dataset.initialized = 'true';

        themeButtonInstance = new Button({
          text: getThemeGlyph(),
          size: currentIsMobile ? 16 : 18,
          type: 'circle',
          tintOpacity: tint,
          onClick: function () {
            window.toggleTheme();
          }
        });

        themeButtonInstance.element.setAttribute(
          'title',
          getTheme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
        );
        themeSlot.appendChild(themeButtonInstance.element);
      }

      // 3. Circular WebGL Scroll-to-Top Button
      if (scrollTopWrapper && !scrollTopWrapper.dataset.initialized) {
        scrollTopWrapper.dataset.initialized = 'true';

        const topBtn = new Button({
          text: '↑',
          size: 18,
          type: 'circle',
          tintOpacity: tint,
          onClick: function () {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        });

        topBtn.element.setAttribute('title', 'Back to top');
        scrollTopWrapper.appendChild(topBtn.element);

        function updateScrollTop() {
          if (window.scrollY > 280) {
            scrollTopWrapper.classList.add('visible');
          } else {
            scrollTopWrapper.classList.remove('visible');
          }
        }

        window.addEventListener('scroll', updateScrollTop, { passive: true });
        updateScrollTop();
      }

      markReadyWhenInitialized();

      // Re-size dock cleanly when crossing desktop/mobile breakpoint + recapture
      function syncResponsiveDock() {
        const nextIsMobile = window.innerWidth <= 720;
        if (nextIsMobile !== currentIsMobile) {
          currentIsMobile = nextIsMobile;
          const metrics = getNavMetrics(currentIsMobile);
          navButtons.forEach(function (entry) {
            if (entry.btn.setFontSize) {
              entry.btn.setFontSize(metrics.fontSize, metrics.paddingX, metrics.paddingY);
            }
          });
          if (themeButtonInstance && themeButtonInstance.setFontSize) {
            themeButtonInstance.setFontSize(currentIsMobile ? 16 : 18);
          }
        }
        if (navDockInstance && navDockInstance.updateSizeFromDOM) {
          navDockInstance.updateSizeFromDOM();
        }
        if (dockWrapper && dockWrapper.scrollWidth <= dockWrapper.clientWidth + 2) {
          dockWrapper.scrollLeft = 0;
        }
      }

      let resizeTimer;
      window.addEventListener('resize', function () {
        syncResponsiveDock();
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(recaptureSnapshot, 320);
      });

      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(function () {
          setTimeout(recaptureSnapshot, 250);
        });
      }
    }

    setupRevealAnimations();
  }

  // Apply saved theme immediately to avoid flash
  const savedTheme = localStorage.getItem('theme') || 'light';
  document.documentElement.setAttribute('data-theme', savedTheme);

  if (document.readyState === 'complete') {
    initLiquidGlass();
  } else {
    window.addEventListener('load', function () {
      setTimeout(initLiquidGlass, 100);
    });
  }
})();
