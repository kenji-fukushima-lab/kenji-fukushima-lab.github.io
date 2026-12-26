const searchToggleButton = document.getElementById("search-toggle");
const pagefindShell = document.getElementById("pagefind-modal-shell");
const pagefindDialog = pagefindShell?.querySelector(".pagefind-modal-shell__dialog");
const pagefindRoot = document.getElementById("pagefind-search");
const navbarToggleButton = document.querySelector(".navbar-toggler");
const backgroundElements = new Set();

let pagefindInstance = null;
let pagefindLoadPromise = null;
let lastFocusedElement = null;
let focusRetryTimer = null;

const syncSearchTheme = () => {
  document.documentElement.dataset.pagefindTheme = determineComputedTheme();
};

const collapseNavbarIfNeeded = () => {
  const navbar = document.getElementById("navbarNav");
  if (!navbar) return;
  navbar.classList.remove("show", "collapsing");
  navbar.classList.add("collapse");
  navbar.style.height = "";
  navbarToggleButton?.setAttribute("aria-expanded", "false");
  navbarToggleButton?.classList.add("collapsed");
};

const isSearchModalOpen = () => Boolean(pagefindShell && !pagefindShell.hidden && pagefindShell.getAttribute("aria-hidden") === "false");

const isEditableTarget = (target) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

const isRestorableFocusTarget = (target) =>
  target instanceof HTMLElement &&
  target !== document.body &&
  target !== document.documentElement &&
  !pagefindShell?.contains(target) &&
  !target.closest("[inert]") &&
  target.getClientRects().length > 0;

const clearPendingFocusRetry = () => {
  if (focusRetryTimer !== null) {
    window.clearTimeout(focusRetryTimer);
    focusRetryTimer = null;
  }
};

const setPageBackgroundInert = (isInert) => {
  if (!isInert) {
    for (const element of backgroundElements) element.removeAttribute("inert");
    backgroundElements.clear();
    return;
  }
  for (const element of document.body.children) {
    if (element === pagefindShell || element.tagName === "SCRIPT" || element.hasAttribute("inert")) continue;
    element.setAttribute("inert", "");
    backgroundElements.add(element);
  }
};

const ensurePagefind = () => {
  if (pagefindInstance || !pagefindRoot || typeof PagefindUI === "undefined") {
    return pagefindInstance;
  }

  pagefindRoot.replaceChildren();
  pagefindInstance = new PagefindUI({
    element: "#pagefind-search",
    // Apply the localized label before moving focus to the input.
    autofocus: false,
    showSubResults: true,
  });

  return pagefindInstance;
};

const loadPagefind = () => {
  // Keep search usable without CSS and retry a failed stylesheet on the next open.
  if (!document.querySelector("link[data-pagefind-stylesheet]")) {
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = "/pagefind/pagefind-ui.css";
    stylesheet.dataset.pagefindStylesheet = "";
    stylesheet.addEventListener("error", () => stylesheet.remove(), { once: true });
    document.head.appendChild(stylesheet);
  }

  if (typeof PagefindUI === "function") return Promise.resolve();
  if (pagefindLoadPromise) return pagefindLoadPromise;

  pagefindLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const finish = (loaded) => {
      window.clearTimeout(timeout);
      script.onload = script.onerror = null;
      if (loaded && typeof PagefindUI === "function") {
        resolve();
      } else {
        script.remove();
        reject(new Error("Pagefind could not be loaded"));
      }
    };
    const timeout = window.setTimeout(() => finish(false), 15000);
    script.src = "/pagefind/pagefind-ui.js";
    script.async = true;
    script.onload = () => finish(true);
    script.onerror = () => finish(false);
    document.head.appendChild(script);
  }).finally(() => {
    pagefindLoadPromise = null;
  });
  return pagefindLoadPromise;
};

const focusPagefindInput = (attempt = 0) => {
  if (!isSearchModalOpen()) return false;
  const input = pagefindRoot?.querySelector(".pagefind-ui__search-input");
  if (input instanceof HTMLElement) {
    const label = pagefindDialog?.getAttribute("aria-label");
    if (label) input.setAttribute("aria-label", label);
    input.focus();
    input.select?.();
    return true;
  }

  if (attempt >= 8) {
    return false;
  }

  clearPendingFocusRetry();
  focusRetryTimer = window.setTimeout(
    () => {
      focusRetryTimer = null;
      focusPagefindInput(attempt + 1);
    },
    attempt < 2 ? 60 : 120
  );

  return false;
};

const getSearchModalFocusableElements = () =>
  Array.from(
    pagefindShell?.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    ) || []
  ).filter(
    (element) =>
      element instanceof HTMLElement && !element.hidden && element.getAttribute("aria-hidden") !== "true" && element.getClientRects().length > 0
  );

const restoreFocusAfterClose = () => {
  const target = [lastFocusedElement, searchToggleButton, navbarToggleButton].find(
    (candidate) => isRestorableFocusTarget(candidate) && document.contains(candidate)
  );

  target?.focus({ preventScroll: true });
  lastFocusedElement = null;
};

const openPagefindShell = () => {
  if (!pagefindShell) return;

  if (!isSearchModalOpen()) {
    lastFocusedElement = isRestorableFocusTarget(document.activeElement) ? document.activeElement : searchToggleButton;
  }

  clearPendingFocusRetry();
  pagefindShell.hidden = false;
  pagefindShell.inert = false;
  pagefindShell.setAttribute("aria-hidden", "false");
  document.body.classList.add("pagefind-modal-open");
  setPageBackgroundInert(true);
  pagefindShell.classList.add("is-open");
  pagefindDialog?.focus({ preventScroll: true });
  window.requestAnimationFrame(() => {
    if (!isSearchModalOpen()) return;
    if (!(document.activeElement instanceof HTMLElement) || !pagefindShell.contains(document.activeElement)) {
      pagefindDialog?.focus({ preventScroll: true });
    }
    focusPagefindInput();
  });
};

const closeSearchModal = () => {
  if (!isSearchModalOpen()) return;

  clearPendingFocusRetry();
  pagefindShell.classList.remove("is-open");
  pagefindShell.inert = true;
  pagefindShell.setAttribute("aria-hidden", "true");
  document.body.classList.remove("pagefind-modal-open");
  setPageBackgroundInert(false);
  restoreFocusAfterClose();
  window.setTimeout(() => {
    if (pagefindShell.getAttribute("aria-hidden") === "true") {
      pagefindShell.hidden = true;
    }
  }, 180);
};

const openSearchModal = async () => {
  collapseNavbarIfNeeded();
  syncSearchTheme();
  openPagefindShell();

  const japanese = document.documentElement.lang.startsWith("ja");
  if (pagefindRoot && !pagefindInstance) {
    pagefindRoot.textContent = japanese ? "検索を読み込んでいます…" : "Loading search…";
  }
  try {
    await loadPagefind();
    if (!isSearchModalOpen()) return;
    ensurePagefind();
    focusPagefindInput();
  } catch (error) {
    console.error(error);
    if (pagefindRoot && isSearchModalOpen()) {
      clearPendingFocusRetry();
      const message = japanese
        ? "検索を読み込めませんでした。検索を閉じて、もう一度お試しください。"
        : "Search could not be loaded. Close search and try again.";
      const alert = document.createElement("p");
      alert.setAttribute("role", "alert");
      alert.textContent = message;
      pagefindRoot.replaceChildren(alert);
    }
  }
};

const trapFocusWithinSearchModal = (event) => {
  if (event.key !== "Tab" || !isSearchModalOpen()) return;

  const focusableElements = getSearchModalFocusableElements();
  event.preventDefault();

  if (!focusableElements.length) {
    pagefindDialog?.focus({ preventScroll: true });
    return;
  }

  const activeElement = document.activeElement;
  const activeIndex = focusableElements.indexOf(activeElement);
  const nextIndex = event.shiftKey
    ? activeIndex <= 0
      ? focusableElements.length - 1
      : activeIndex - 1
    : activeIndex === -1 || activeIndex === focusableElements.length - 1
      ? 0
      : activeIndex + 1;

  focusableElements[nextIndex]?.focus({ preventScroll: true });
};

document.querySelectorAll("[data-pagefind-close]").forEach((element) => {
  element.addEventListener("click", closeSearchModal);
});

// Same-page results navigate without unloading the dialog. Release the page
// before the browser follows the fragment, including a repeated selection.
pagefindRoot?.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest("a[href]");
  if (!link?.hash || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
  if (link.origin !== location.origin || link.pathname !== location.pathname || link.search !== location.search) return;

  const fragment = link.hash.slice(1);
  let section;
  try {
    section = document.getElementById(decodeURIComponent(fragment));
  } catch {
    section = document.getElementById(fragment);
  }
  if (section?.matches("h1, h2, h3, h4, h5, h6")) {
    if (!section.hasAttribute("tabindex")) {
      section.tabIndex = -1;
      section.addEventListener("blur", () => section.removeAttribute("tabindex"), { once: true });
    }
    lastFocusedElement = section;
  }
  closeSearchModal();
});

document.addEventListener("focusin", (event) => {
  if (!isSearchModalOpen()) return;
  if (pagefindShell.contains(event.target)) return;

  const focusableElements = getSearchModalFocusableElements();
  (focusableElements[0] || pagefindDialog)?.focus({ preventScroll: true });
});

const handleGlobalSearchKeydown = (event) => {
  const isSearchShortcut = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k";

  if (isSearchShortcut && !document.querySelector("dialog[open]") && (!isEditableTarget(event.target) || isSearchModalOpen())) {
    event.preventDefault();
    openSearchModal();
    return;
  }

  if (event.key === "Escape" && isSearchModalOpen()) {
    event.preventDefault();
    closeSearchModal();
    return;
  }

  trapFocusWithinSearchModal(event);
};

document.addEventListener("keydown", handleGlobalSearchKeydown, true);

syncSearchTheme();

window.openSearchModal = openSearchModal;
window.closeSearchModal = closeSearchModal;
