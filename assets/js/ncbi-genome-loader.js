(() => {
  const scriptId = "ncbi-sviewer-script";
  const scriptSrc = "https://www.ncbi.nlm.nih.gov/projects/sviewer/js/sviewer.js";
  const viewerReady = () => typeof window.SeqView?.App?.findAppByDivId === "function";
  let loadPromise = null;

  // Share one deadline across the download and the viewer's asynchronous startup.
  const loadViewerScript = () => {
    if (viewerReady()) return Promise.resolve();
    if (loadPromise) return loadPromise;

    loadPromise = new Promise((resolve, reject) => {
      const script = document.getElementById(scriptId) || document.createElement("script");
      const cleanup = () => {
        window.clearTimeout(timeout);
        window.clearInterval(poll);
        script.removeEventListener("error", fail);
        script.removeEventListener("load", checkReady);
      };
      const fail = () => {
        cleanup();
        script.remove();
        reject(new Error("NCBI viewer unavailable"));
      };
      const checkReady = () => {
        if (!viewerReady()) return;
        cleanup();
        resolve();
      };
      const timeout = window.setTimeout(fail, 15000);
      const poll = window.setInterval(checkReady, 100);
      script.addEventListener("error", fail);
      script.addEventListener("load", checkReady);
      if (!script.isConnected) {
        script.id = scriptId;
        script.src = scriptSrc;
        script.async = true;
        document.head.appendChild(script);
      }
    }).finally(() => {
      loadPromise = null;
    });
    return loadPromise;
  };

  for (const button of document.querySelectorAll("[data-ncbi-load]")) {
    const viewer = document.getElementById(button.dataset.ncbiLoad);
    if (!viewer) continue;

    const loading = button.parentElement.querySelector("[data-ncbi-loading]");
    const error = button.parentElement.querySelector("[data-ncbi-error]");
    button.hidden = false;
    button.addEventListener("click", async () => {
      if (!loading.hidden) return;
      error.hidden = true;
      loading.hidden = false;
      button.setAttribute("aria-disabled", "true");

      try {
        // The script can initialize the selected panel itself and needs its dimensions.
        viewer.hidden = false;
        await loadViewerScript();
        const App = window.SeqView.App;
        if (!App.findAppByDivId(viewer.id)) {
          const app = new App(viewer.id);
          app.load();
        }
        if (document.activeElement === button) viewer.focus();
        button.remove();
      } catch {
        viewer.hidden = true;
        button.removeAttribute("aria-disabled");
        error.hidden = false;
      } finally {
        loading.hidden = true;
      }
    });
  }
})();
