// Has to be in the head tag, otherwise a flicker effect will occur.

// Keep the current selection usable even when browser storage is unavailable.
let currentThemeSetting = null;

// Toggle through light, dark, and system theme settings.
let toggleThemeSetting = () => {
  let themeSetting = determineThemeSetting();
  if (themeSetting == "system") {
    setThemeSetting("light");
  } else if (themeSetting == "light") {
    setThemeSetting("dark");
  } else {
    setThemeSetting("system");
  }
};

// Change the theme setting and apply the theme.
let setThemeSetting = (themeSetting) => {
  currentThemeSetting = themeSetting;
  try {
    localStorage.setItem("theme", themeSetting);
  } catch {
    // Storage restrictions prevent persistence, but should not stop the theme.
  }

  applyTheme();
};

// Apply the computed dark or light theme to the website.
let applyTheme = () => {
  const root = document.documentElement;
  const theme = determineComputedTheme();
  // PurgeCSS needs the literal attribute names to retain the theme selectors.
  root.setAttribute("data-theme-setting", currentThemeSetting);
  if (root.dataset.theme === theme) return;

  // Initial rendering should never fade in or delay responsive layout.
  if (root.dataset.theme) transTheme();
  setHighlight(theme);
  setGiscusTheme(theme);

  root.setAttribute("data-theme", theme);

  // Add class to tables.
  let tables = document.getElementsByTagName("table");
  for (let i = 0; i < tables.length; i++) {
    if (theme == "dark") {
      tables[i].classList.add("table-dark");
    } else {
      tables[i].classList.remove("table-dark");
    }
  }

  // Updates the background of medium-zoom overlay.
  if (typeof medium_zoom !== "undefined") {
    medium_zoom.update({
      background: getComputedStyle(document.documentElement).getPropertyValue("--global-bg-color") + "ee", // + 'ee' for trasparency.
    });
  }
};

let setHighlight = (theme) => {
  if (theme == "dark") {
    document.getElementById("highlight_theme_light").media = "none";
    document.getElementById("highlight_theme_dark").media = "";
  } else {
    document.getElementById("highlight_theme_dark").media = "none";
    document.getElementById("highlight_theme_light").media = "";
  }
};

let setGiscusTheme = (theme) => {
  function sendMessage(message) {
    const iframe = document.querySelector("iframe.giscus-frame");
    if (!iframe) return;
    iframe.contentWindow.postMessage({ giscus: message }, "https://giscus.app");
  }

  sendMessage({
    setConfig: {
      theme: theme,
    },
  });
};

let themeTransitionTimer;
let transTheme = () => {
  window.clearTimeout(themeTransitionTimer);
  document.documentElement.classList.add("transition");
  themeTransitionTimer = window.setTimeout(() => {
    document.documentElement.classList.remove("transition");
  }, 500);
};

// Determine the expected state of the theme toggle, which can be "dark", "light", or
// "system". Default is "system".
let determineThemeSetting = () => {
  let themeSetting = currentThemeSetting;
  if (themeSetting === null) {
    try {
      themeSetting = localStorage.getItem("theme");
    } catch {
      // Use the system preference when a saved setting cannot be read.
    }
  }
  if (themeSetting != "dark" && themeSetting != "light" && themeSetting != "system") {
    themeSetting = "system";
  }
  return themeSetting;
};

// Determine the computed theme, which can be "dark" or "light". If the theme setting is
// "system", the computed theme is determined based on the user's system preference.
let determineComputedTheme = () => {
  let themeSetting = determineThemeSetting();
  if (themeSetting == "system") {
    const userPref = window.matchMedia;
    if (userPref && userPref("(prefers-color-scheme: dark)").matches) {
      return "dark";
    } else {
      return "light";
    }
  } else {
    return themeSetting;
  }
};

let initTheme = () => {
  // A failed read must not replace a saved preference with the fallback.
  currentThemeSetting = determineThemeSetting();
  applyTheme();

  // Add event listener to the theme toggle button.
  document.addEventListener("DOMContentLoaded", function () {
    const mode_toggle = document.getElementById("light-toggle");

    mode_toggle.addEventListener("click", function () {
      toggleThemeSetting();
    });
  });

  // Add event listener to the system theme preference change.
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
};
