(() => {
  const GALLERY_SELECTOR = "[data-home-hero]";
  const MOBILE_MEDIA_QUERY = "(max-width: 575px)";
  const TABLET_MEDIA_QUERY = "(max-width: 960px)";
  const FADE_OUT_DELAY = 220;

  function positiveInteger(value, fallback) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  function randomInteger(maximum) {
    if (maximum <= 1) {
      return 0;
    }

    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      const randomValues = new Uint32Array(1);
      window.crypto.getRandomValues(randomValues);
      return randomValues[0] % maximum;
    }

    return Math.floor(Math.random() * maximum);
  }

  function shuffle(values) {
    const shuffled = values.slice();

    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = randomInteger(index + 1);
      [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
    }

    return shuffled;
  }

  function readImages(root) {
    const source = root.querySelector("[data-home-hero-images]");

    if (!source) {
      return [];
    }

    try {
      const images = JSON.parse(source.textContent || "[]");

      if (!Array.isArray(images)) {
        return [];
      }

      return images
        .map((image) => {
          if (!image || typeof image.src !== "string" || image.src.trim() === "") {
            return null;
          }

          return {
            mobileSrc: typeof image.mobileSrc === "string" && image.mobileSrc.trim() !== "" ? image.mobileSrc : null,
            src: image.src,
          };
        })
        .filter(Boolean);
    } catch (error) {
      return [];
    }
  }

  function sourceForImage(image, isMobile) {
    return isMobile && image.mobileSrc ? image.mobileSrc : image.src;
  }

  function createTile(image, isMobile) {
    const tile = document.createElement("div");
    tile.className = "home-hero-gallery__tile";

    const element = document.createElement("img");
    element.alt = "";
    element.decoding = "async";
    element.loading = "eager";
    element.src = sourceForImage(image, isMobile);

    tile.appendChild(element);
    return tile;
  }

  function mediaChangeListener(mediaQuery, callback) {
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", callback);
    } else if (typeof mediaQuery.addListener === "function") {
      mediaQuery.addListener(callback);
    }
  }

  function initializeGallery(root) {
    if (root.dataset.homeHeroInitialized === "true") {
      return;
    }

    root.dataset.homeHeroInitialized = "true";

    const grid = root.querySelector("[data-home-hero-grid]");
    const toggle = root.querySelector(".home-hero-gallery__toggle");
    const images = shuffle(readImages(root));
    if (!grid || !toggle || images.length === 0) return;

    const mobileMedia = window.matchMedia(MOBILE_MEDIA_QUERY);
    const tabletMedia = window.matchMedia(TABLET_MEDIA_QUERY);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const desktopCount = positiveInteger(root.dataset.desktopCount, 14);
    const tabletCount = positiveInteger(root.dataset.tabletCount, 8);
    const mobileCount = positiveInteger(root.dataset.mobileCount, 6);
    const initialDelay = positiveInteger(root.dataset.initialDelay, 3500);
    const swapInterval = positiveInteger(root.dataset.swapInterval, 2800);
    let visibleCount = 0;
    let isMobile = mobileMedia.matches;
    let isInViewport = true;
    let pausedByUser = false;
    let pausedForMotion = motion.matches;
    let swapTimer;
    let fadeTimer;
    let pendingImage = null;

    function schedule(delay = swapInterval) {
      window.clearTimeout(swapTimer);
      window.clearTimeout(fadeTimer);
      pendingImage = null;
      grid.querySelector(".is-changing")?.classList.remove("is-changing");

      const paused = pausedByUser || pausedForMotion;
      const label = paused ? toggle.dataset.resume : toggle.dataset.pause;
      toggle.setAttribute("aria-label", label);
      toggle.title = label;
      toggle.classList.toggle("is-paused", paused);
      toggle.hidden = visibleCount === images.length;
      if (!toggle.hidden && !paused && isInViewport && !document.hidden) {
        swapTimer = window.setTimeout(swapOneTile, delay);
      }
    }

    function render() {
      const count = Math.min(images.length, mobileMedia.matches ? mobileCount : tabletMedia.matches ? tabletCount : desktopCount);
      if (count === visibleCount && isMobile === mobileMedia.matches) return;

      // Keep the same order when a resize crosses one or both breakpoints.
      visibleCount = count;
      isMobile = mobileMedia.matches;
      grid.replaceChildren(...images.slice(0, count).map((image) => createTile(image, isMobile)));
      schedule(initialDelay);
    }

    function swapOneTile() {
      swapTimer = window.setTimeout(swapOneTile, swapInterval);
      if (pendingImage) return;

      // Swap one visible image with one outside the grid only after it loads.
      const slot = randomInteger(visibleCount);
      const next = visibleCount + randomInteger(images.length - visibleCount);
      const current = grid.children[slot].querySelector("img");
      const preload = new window.Image();
      pendingImage = preload;

      function replace() {
        if (pendingImage !== preload) return;
        [images[slot], images[next]] = [images[next], images[slot]];
        current.src = preload.src;
        current.classList.remove("is-changing");
        pendingImage = null;
      }

      preload.onload = () => {
        if (pendingImage !== preload) return;
        if (motion.matches) {
          replace();
        } else {
          current.classList.add("is-changing");
          fadeTimer = window.setTimeout(replace, FADE_OUT_DELAY);
        }
      };
      preload.onerror = () => {
        if (pendingImage === preload) pendingImage = null;
      };
      preload.src = sourceForImage(images[next], isMobile);
    }

    toggle.addEventListener("click", () => {
      pausedByUser = !(pausedByUser || pausedForMotion);
      pausedForMotion = false;
      schedule();
    });
    mediaChangeListener(motion, () => {
      pausedForMotion = motion.matches;
      schedule();
    });
    mediaChangeListener(mobileMedia, render);
    mediaChangeListener(tabletMedia, render);
    document.addEventListener("visibilitychange", () => schedule());

    if (typeof window.IntersectionObserver === "function") {
      const observer = new window.IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (isInViewport === entry.isIntersecting) continue;
          isInViewport = entry.isIntersecting;
          schedule();
        }
      });
      observer.observe(root);
    }
    render();
  }

  function initialize() {
    document.querySelectorAll(GALLERY_SELECTOR).forEach(initializeGallery);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize, { once: true });
  } else {
    initialize();
  }
})();
