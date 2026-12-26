for (const video of document.querySelectorAll(".outreach-media")) {
  const button = video.querySelector("button");
  const template = video.querySelector("template");
  const panel = document.getElementById(button.getAttribute("aria-controls"));
  const showLabel = button.textContent.trim();
  button.hidden = false;
  button.addEventListener("click", () => {
    const opening = panel.hidden;
    if (opening) {
      panel.append(template.content.cloneNode(true));
    } else {
      // Removing the player also stops playback.
      panel.replaceChildren();
    }
    panel.hidden = !opening;
    button.textContent = opening ? button.dataset.hide : showLabel;
    button.setAttribute("aria-expanded", String(opening));
  });
}
