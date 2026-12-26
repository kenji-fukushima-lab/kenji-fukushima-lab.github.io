function setupMobileNavigation() {
  const navbar = document.getElementById("navbar");
  const toggle = navbar?.querySelector(".navbar-toggler");
  const menu = document.getElementById("navbarNav");
  if (!toggle || !menu) return;

  // Bootstrap's collapse plugin is unavailable if the jQuery CDN fails.
  if (!window.jQuery?.fn?.collapse) {
    toggle.addEventListener("click", () => {
      const expanded = menu.classList.toggle("show");
      toggle.classList.toggle("collapsed", !expanded);
      toggle.setAttribute("aria-expanded", String(expanded));
    });
  }

  navbar.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || !menu.classList.contains("show")) return;
    if (!toggle.getClientRects().length || menu.querySelector(".dropdown-menu.show")) return;
    event.preventDefault();
    toggle.click();
    toggle.focus();
  });
}

setupMobileNavigation();

window.jQuery?.(function ($) {
  // add toggle functionality to abstract, award and bibtex buttons
  $(document).on("click", "a.abstract", function () {
    $(this).parent().parent().find(".abstract.hidden").toggleClass("open");
    $(this).parent().parent().find(".award.hidden.open").toggleClass("open");
    $(this).parent().parent().find(".bibtex.hidden.open").toggleClass("open");
  });
  $(document).on("click", "a.award", function () {
    $(this).parent().parent().find(".abstract.hidden.open").toggleClass("open");
    $(this).parent().parent().find(".award.hidden").toggleClass("open");
    $(this).parent().parent().find(".bibtex.hidden.open").toggleClass("open");
  });
  $(document).on("click", "a.bibtex", function () {
    $(this).parent().parent().find(".abstract.hidden.open").toggleClass("open");
    $(this).parent().parent().find(".award.hidden.open").toggleClass("open");
    $(this).parent().parent().find(".bibtex.hidden").toggleClass("open");
  });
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
  $('[data-toggle="popover"]').popover({
    trigger: "hover",
  });
});
