// Adapted from Pankaj Parashar's reading position indicator:
// https://css-tricks.com/reading-position-indicator/
(() => {
  const progress = document.getElementById("progress");
  const navbar = document.getElementById("navbar");
  if (!progress || !navbar) return;

  const root = document.scrollingElement || document.documentElement;
  const toggle = navbar.querySelector(".navbar-toggler");
  const fallback = "max" in progress ? null : progress.querySelector(".progress-bar");

  function updatePosition() {
    const position = Math.max(0, Math.min(root.scrollTop, progress.max));
    if (fallback) {
      fallback.style.width = `${(position / progress.max) * 100}%`;
    } else {
      progress.value = position;
    }
  }

  function updateRange() {
    // A progress element needs a positive maximum even on a single screen.
    progress.max = Math.max(1, root.scrollHeight - root.clientHeight);
    updatePosition();
  }

  function updateLayout() {
    // An open mobile menu overlays the page. Its links must not become
    // permanent padding when the viewport changes while the menu is open.
    if (!toggle?.getClientRects().length || !navbar.querySelector("#navbarNav.show, #navbarNav.collapsing")) {
      const offset = `${navbar.getBoundingClientRect().height}px`;
      if (document.body.classList.contains("fixed-top-nav")) document.body.style.paddingTop = offset;
      progress.style.top = offset;
      if (fallback) fallback.parentElement.style.top = offset;
    }
    updateRange();
  }

  updateLayout();
  window.addEventListener("load", updateLayout);
  window.addEventListener("resize", updateLayout);
  document.addEventListener("scroll", updatePosition, { passive: true });

  // Filters, expandable abstracts and lazy images change the page height
  // independently of viewport resize events.
  if ("ResizeObserver" in window) {
    new ResizeObserver(updateRange).observe(document.body, { box: "border-box" });
  }
})();
