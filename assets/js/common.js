function setupMobileNavigation() {
  const navbar = document.getElementById("navbar");
  const toggle = navbar?.querySelector(".navbar-toggler");
  const menu = document.getElementById("navbarNav");
  if (!toggle || !menu) return;

  // Pages with optional Bootstrap widgets already have a collapse handler.
  if (!window.jQuery?.fn?.collapse) {
    toggle.addEventListener("click", () => {
      const expanded = menu.classList.toggle("show");
      toggle.classList.toggle("collapsed", !expanded);
      toggle.setAttribute("aria-expanded", String(expanded));
    });
  }

  const mobileMenuOpen = () => menu.classList.contains("show") && toggle.getClientRects().length > 0;

  // The fixed menu must not cover the next link when tabbing into the page.
  navbar.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !navbar.contains(event.relatedTarget) && mobileMenuOpen()) toggle.click();
  });

  navbar.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || !mobileMenuOpen() || menu.querySelector(".dropdown-menu.show")) return;
    event.preventDefault();
    toggle.click();
    toggle.focus();
  });
}

setupMobileNavigation();

document.getElementById("skip-to-main")?.addEventListener("click", (event) => {
  // The publications page uses the URL fragment for its search query.
  event.preventDefault();
  const main = document.getElementById("main-content");
  main.focus({ preventScroll: true });
  main.scrollIntoView({ block: "start" });
});

// Keep disclosure state with each entry when the list is sorted or filtered.
document.addEventListener("click", (event) => {
  const button = event.target.closest(".publication-entry .links button[aria-controls]");
  if (!button) return;

  const opening = button.getAttribute("aria-expanded") === "false";
  for (const control of button.closest(".links").querySelectorAll("button[aria-controls]")) {
    const expanded = control === button && opening;
    control.setAttribute("aria-expanded", String(expanded));
    document.getElementById(control.getAttribute("aria-controls")).hidden = !expanded;
  }
});

window.jQuery?.(function ($) {
  $("a").removeClass("waves-effect waves-light");

  // bootstrap-toc
  if ($("#toc-sidebar").length) {
    // remove related publications years from the TOC
    $(".publications h2").each(function () {
      $(this).attr("data-toc-skip", "");
    });
    var navSelector = "#toc-sidebar";
    var $myNav = $(navSelector);
    Toc.init($myNav);
    $("body").scrollspy({
      target: navSelector,
    });
  }

  // trigger popovers
  $('[data-toggle="popover"]').popover?.({
    trigger: "hover",
  });
});
