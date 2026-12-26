// The head script sets the theme before the browser has parsed any tables.
for (const table of document.querySelectorAll("table")) {
  table.classList.toggle("table-dark", document.documentElement.dataset.theme === "dark");
  if (!table.parentElement.closest('[class*="news"], [class*="card"], [class*="archive"], code')) {
    table.classList.add("table-hover");
  }
}
