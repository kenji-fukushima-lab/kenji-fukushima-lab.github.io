(() => {
  const button = document.querySelector("[data-access-map]");
  if (!button) return;
  const panel = document.getElementById(button.getAttribute("aria-controls"));
  const noticeId = button.getAttribute("aria-describedby");
  const loadLabel = button.textContent.trim();
  let source;
  try {
    source = new URL(button.dataset.mapSrc);
  } catch {
    return;
  }
  if (source.origin !== "https://www.google.com" || source.pathname !== "/maps") return;

  button.hidden = false;
  button.addEventListener("click", () => {
    const opening = panel.hidden;
    if (opening) {
      const map = document.createElement("iframe");
      map.className = "access-map";
      map.title = button.dataset.mapTitle;
      map.src = source.href;
      map.allowFullscreen = true;
      map.referrerPolicy = "no-referrer-when-downgrade";
      panel.appendChild(map);
      button.removeAttribute("aria-describedby");
    } else {
      panel.replaceChildren();
      button.setAttribute("aria-describedby", noticeId);
    }
    panel.hidden = !opening;
    button.textContent = opening ? button.dataset.mapHide : loadLabel;
    button.setAttribute("aria-expanded", String(opening));
  });
})();
