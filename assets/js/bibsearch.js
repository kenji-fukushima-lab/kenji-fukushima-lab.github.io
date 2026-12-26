import { highlightSearchTerm } from "./highlight-search-term.js";

const normalize = (value) => (value ?? "").toString().trim().toLowerCase();
const normalizeDoi = (value) =>
  normalize(value)
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, "")
    .replace(/^doi:\s*/, "");
const CONTACT_EMAIL = "kenji.fukushima@nig.ac.jp";
const CROSSREF_WORKS_ENDPOINT = "https://api.crossref.org/works";

const parseNumber = (value) => {
  const normalized = (value ?? "").toString().replace(/,/g, "");
  const matched = normalized.match(/-?\d+(\.\d+)?/);
  if (!matched) return 0;
  const parsed = Number.parseFloat(matched[0]);
  return Number.isFinite(parsed) ? parsed : 0;
};

const splitDelimited = (value) =>
  normalize(value)
    .split("||")
    .map((item) => item.trim())
    .filter(Boolean);

const createElement = (tag, className = "") => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
};

const isJapanesePage = document.documentElement.lang.toLowerCase().startsWith("ja");
const OTHER_FACET_VALUE = "__other__";
const ARTICLE_TYPE_ORIGINAL = "__article_type_original__";
const ARTICLE_TYPE_PREPRINT = "__article_type_preprint__";
const ARTICLE_TYPE_REVIEW_OTHERS = "__article_type_review_others__";
const AUTHOR_ROLE_FIRST_VALUE = "__author_role_first__";
const AUTHOR_ROLE_CORRESPONDING_VALUE = "__author_role_corresponding__";
const AUTHOR_ROLE_EITHER_VALUE = "__author_role_either__";
const AUTHOR_ROLE_BOTH_VALUE = "__author_role_both__";

const articleTypeFacetValue = (value) => {
  const normalized = normalize(value);
  if (normalized === "original") return ARTICLE_TYPE_ORIGINAL;
  if (normalized === "preprint") return ARTICLE_TYPE_PREPRINT;
  return ARTICLE_TYPE_REVIEW_OTHERS;
};

const i18n = {
  all: isJapanesePage ? "すべて" : "All",
  any: isJapanesePage ? "指定なし" : "Any",
  showing: isJapanesePage ? "表示中" : "Showing",
  sortedResults: isJapanesePage ? "並び替え結果" : "Sorted results",
  newest: isJapanesePage ? "新着順" : "Newest",
  noResults: isJapanesePage ? "該当する論文がありません。" : "No matching publications.",
  badgeIdle: isJapanesePage ? "外部バッジは未読込です。" : "External badges are not loaded yet.",
  badgeLoading: isJapanesePage ? "外部バッジを読み込み中..." : "Loading external badges...",
  badgeLoaded: isJapanesePage ? "外部バッジを読み込みました。" : "External badges loaded.",
  badgeError: isJapanesePage ? "外部バッジの読み込みに失敗しました。" : "Failed to load external badges.",
  citationHydrating: isJapanesePage ? "被引用数を更新中..." : "Refreshing citation counts...",
  citationHydrated: isJapanesePage ? "被引用数を更新しました。" : "Citation counts refreshed.",
  citationCached: isJapanesePage ? "保存済みの被引用数を表示しています。" : "Showing saved citation counts.",
  citationUnavailable: isJapanesePage ? "取得できなかった被引用数があります。" : "Some citation counts could not be retrieved.",
  leadRoleLabel: isJapanesePage ? "ラボメンバーが(共)筆頭または(共)責任著者" : "Lab (co-)first or (co-)corresponding author",
  otherRoleLabel: isJapanesePage ? "それ以外" : "Other",
  preprintLabel: isJapanesePage ? "プレプリント" : "Preprint",
  paperCountAxisLabel: isJapanesePage ? "論文数" : "Publications",
  firstAuthorRoleFacetOption: isJapanesePage ? "(共)筆頭" : "(co-)first",
  correspondingAuthorRoleFacetOption: isJapanesePage ? "(共)責任" : "(co-)corresponding",
  eitherAuthorRolesFacetOption: isJapanesePage ? "いずれか" : "either",
  bothAuthorRolesFacetOption: isJapanesePage ? "両方" : "both",
  otherFacetOption: isJapanesePage ? "どちらでもない" : "neither",
  crossrefSortLabel: isJapanesePage ? "被引用順（Crossref）" : "Citation (Crossref)",
  dimensionsSortLabel: isJapanesePage ? "被引用順（Dimensions）" : "Citation (Dimensions)",
  altmetricSortLabel: "Altmetric",
  altmetricHint: isJapanesePage
    ? "Altmetric順は`altmetric_score`がある論文を優先して並び替えます。"
    : "Altmetric sort prioritizes publications with `altmetric_score` metadata.",
};

const trackAnalyticsEvent = (eventName, params = {}) => {
  if (!eventName) return;

  const payload = {
    page_path: window.location.pathname,
    ...params,
  };

  if (typeof window.trackSiteEvent === "function") {
    window.trackSiteEvent(eventName, payload);
    return;
  }
  if (typeof window.gtag === "function") {
    window.gtag("event", eventName, payload);
    return;
  }

  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ event: eventName, ...payload });
};

const defaultFacetConfig = [
  { id: "facet-year", key: "year", labeler: (value) => value.toString() },
  {
    id: "facet-article-type",
    key: "articleType",
    labeler: (value) => value,
    fixedOptions: [
      { value: ARTICLE_TYPE_ORIGINAL, label: isJapanesePage ? "原著論文" : "Original" },
      { value: ARTICLE_TYPE_PREPRINT, label: i18n.preprintLabel },
      { value: ARTICLE_TYPE_REVIEW_OTHERS, label: isJapanesePage ? "総説・その他" : "Review / Other" },
    ],
  },
  {
    id: "facet-author-role",
    key: "authorRole",
    labeler: (value) => value,
    defaultLabel: i18n.any,
    fixedOptions: [
      { value: AUTHOR_ROLE_FIRST_VALUE, label: i18n.firstAuthorRoleFacetOption },
      { value: AUTHOR_ROLE_CORRESPONDING_VALUE, label: i18n.correspondingAuthorRoleFacetOption },
      { value: AUTHOR_ROLE_EITHER_VALUE, label: i18n.eitherAuthorRolesFacetOption },
      { value: AUTHOR_ROLE_BOTH_VALUE, label: i18n.bothAuthorRolesFacetOption },
      { value: OTHER_FACET_VALUE, label: i18n.otherFacetOption },
    ],
  },
];

document.addEventListener("DOMContentLoaded", () => {
  const publicationsRoot = document.querySelector(".publications");
  const searchInput = document.getElementById("bibsearch");
  if (!publicationsRoot || !searchInput) {
    return;
  }

  const sortSelect = document.getElementById("pub-sort");
  const resetButton = document.getElementById("pub-reset-filters");
  const badgeLoadButton = document.getElementById("pub-load-badges");
  const activeCountNode = document.getElementById("pub-active-count");
  const badgeStatusNode = document.getElementById("pub-badge-status");
  const yearChartCanvas = document.getElementById("pub-chart-year");
  const yearDetails = document.getElementById("pub-year-counts");

  const bibliographyItems = Array.from(publicationsRoot.querySelectorAll("ol.bibliography > li"));
  if (!bibliographyItems.length) {
    return;
  }

  const entries = bibliographyItems
    .map((listItem, index) => {
      const publicationEntry = listItem.querySelector(".publication-entry");
      if (!publicationEntry) return null;
      const year = Number.parseInt(publicationEntry.dataset.year ?? "0", 10) || 0;
      const month = Number.parseInt(publicationEntry.dataset.month ?? "0", 10) || 0;
      const firstAuthor = normalize(publicationEntry.dataset.firstAuthor);
      const corresponding = splitDelimited(publicationEntry.dataset.corresponding);
      const coFirst = splitDelimited(publicationEntry.dataset.coFirst);
      const labMembers = splitDelimited(publicationEntry.dataset.labMembers);
      const articleType = articleTypeFacetValue(publicationEntry.dataset.articleType);
      const citationCount = parseNumber(publicationEntry.dataset.crossrefCount ?? publicationEntry.dataset.citationCount);
      const dimensionsCitationCount = parseNumber(publicationEntry.dataset.dimensionsCount);
      const altmetricScore = parseNumber(publicationEntry.dataset.altmetricScore);
      const doi = normalizeDoi(publicationEntry.dataset.doi);

      const labMemberSet = new Set(labMembers);
      const hasLabFirstAuthorRole = (firstAuthor && labMemberSet.has(firstAuthor)) || coFirst.some((name) => labMemberSet.has(name));
      const hasLabCorrespondingAuthorRole = corresponding.some((name) => labMemberSet.has(name));
      let authorRole = OTHER_FACET_VALUE;
      if (hasLabFirstAuthorRole && hasLabCorrespondingAuthorRole) {
        authorRole = AUTHOR_ROLE_BOTH_VALUE;
      } else if (hasLabFirstAuthorRole) {
        authorRole = AUTHOR_ROLE_FIRST_VALUE;
      } else if (hasLabCorrespondingAuthorRole) {
        authorRole = AUTHOR_ROLE_CORRESPONDING_VALUE;
      }

      return {
        index,
        listItem,
        publicationEntry,
        title: normalize(listItem.querySelector(".publication-title .title")?.textContent),
        searchText: normalize(listItem.textContent),
        year,
        month,
        articleType,
        firstAuthor,
        corresponding,
        coFirst,
        labMembers,
        citationCount,
        dimensionsCitationCount,
        altmetricScore,
        hasLabFirstAuthorRole,
        hasLabCorrespondingAuthorRole,
        authorRole,
        leadRole: hasLabFirstAuthorRole || hasLabCorrespondingAuthorRole,
        doi,
      };
    })
    .filter(Boolean);
  const hasExternalAltmetricEmbeds = entries.some((entry) => Boolean(entry.listItem.querySelector(".altmetric-embed")));

  const availableYears = entries.map((entry) => entry.year).filter((year) => Number.isInteger(year) && year > 0);
  const minYear = availableYears.length ? Math.min(...availableYears) : new Date().getFullYear();
  const maxYear = availableYears.length ? Math.max(...availableYears) : minYear;
  const fullYearRange = Array.from({ length: maxYear - minYear + 1 }, (_, offset) => (minYear + offset).toString());

  const resultsContainer = createElement("div", "publications-results");
  resultsContainer.id = "publications-results";
  publicationsRoot.querySelectorAll("h2.bibliography, ol.bibliography").forEach((node) => node.remove());
  publicationsRoot.appendChild(resultsContainer);

  let currentSort = sortSelect?.value || "newest";
  if (currentSort === "citations") {
    currentSort = "crossref-citations";
    if (sortSelect) sortSelect.value = "crossref-citations";
  }
  let badgeState = "idle";
  let badgeLoadPromise = null;
  let altmetricRefreshTimerId = null;
  let altmetricRefreshAttempts = 0;
  let altmetricCallbackHooked = false;
  let citationStatus = "";
  let citationSeedPromise = null;
  let citationHydrationPromise = null;
  let inputDebounceId = null;
  let lastTrackedSearch = "";
  let yearChart;
  let lastYearChartKey;
  const hiddenChartRoles = new Set();

  if (!hasExternalAltmetricEmbeds && badgeLoadButton) badgeLoadButton.style.display = "none";

  const setBadgeStatus = (status) => {
    badgeState = status;
    if (!badgeStatusNode) return;
    const message = isCrossrefCitationSort(currentSort) && citationStatus;
    badgeStatusNode.hidden = !hasExternalAltmetricEmbeds && !message;
    if (message) {
      badgeStatusNode.textContent = message;
      return;
    }
    if (status === "loading") badgeStatusNode.textContent = i18n.badgeLoading;
    else if (status === "loaded") badgeStatusNode.textContent = i18n.badgeLoaded;
    else if (status === "error") badgeStatusNode.textContent = i18n.badgeError;
    else badgeStatusNode.textContent = i18n.badgeIdle;
  };

  const populateFacet = (selectId, values, labeler, prependOptions = [], defaultLabel = i18n.all) => {
    const select = document.getElementById(selectId);
    if (!select) return;
    const currentValue = select.value;
    select.innerHTML = "";
    const defaultOption = document.createElement("option");
    defaultOption.value = "";
    defaultOption.textContent = defaultLabel;
    select.appendChild(defaultOption);

    prependOptions.forEach((prependOption) => {
      const option = document.createElement("option");
      option.value = prependOption.value;
      option.textContent = prependOption.label;
      select.appendChild(option);
    });

    values.forEach((value) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = labeler(value);
      select.appendChild(option);
    });

    if (currentValue && Array.from(select.options).some((option) => option.value === currentValue)) {
      select.value = currentValue;
    }
  };

  const initializeFacets = () => {
    defaultFacetConfig.forEach((facet) => {
      if (facet.fixedOptions) {
        populateFacet(facet.id, [], facet.labeler, facet.fixedOptions, facet.defaultLabel || i18n.all);
        return;
      }
      const items = facet.isList
        ? entries.flatMap((entry) => entry[facet.key])
        : entries.map((entry) => (facet.key === "year" ? entry.year.toString() : entry[facet.key]));
      const values = [...new Set(items.filter(Boolean))];
      // Years need only numeric order. Avoid initializing the browser's locale
      // collator for a string sort that would immediately be overwritten.
      const sortableValues =
        facet.key === "year" ? values.sort((a, b) => Number.parseInt(b, 10) - Number.parseInt(a, 10)) : values.sort((a, b) => a.localeCompare(b));
      populateFacet(facet.id, sortableValues, facet.labeler, [], facet.defaultLabel || i18n.all);
    });
  };

  const getActiveFilters = () => {
    const filters = {};
    defaultFacetConfig.forEach((facet) => {
      const select = document.getElementById(facet.id);
      filters[facet.key] = normalize(select?.value);
    });
    return filters;
  };

  const matchesFilters = (entry, search, filters) => {
    if (search && !entry.searchText.includes(search)) return false;
    if (filters.year && entry.year.toString() !== filters.year) return false;
    if (filters.articleType && entry.articleType !== filters.articleType) return false;
    if (filters.authorRole === AUTHOR_ROLE_FIRST_VALUE && !entry.hasLabFirstAuthorRole) return false;
    if (filters.authorRole === AUTHOR_ROLE_CORRESPONDING_VALUE && !entry.hasLabCorrespondingAuthorRole) return false;
    if (filters.authorRole === AUTHOR_ROLE_EITHER_VALUE && !(entry.hasLabFirstAuthorRole || entry.hasLabCorrespondingAuthorRole)) {
      return false;
    }
    if (filters.authorRole === AUTHOR_ROLE_BOTH_VALUE && !(entry.hasLabFirstAuthorRole && entry.hasLabCorrespondingAuthorRole)) {
      return false;
    }
    if (filters.authorRole === OTHER_FACET_VALUE && (entry.hasLabFirstAuthorRole || entry.hasLabCorrespondingAuthorRole)) {
      return false;
    }
    return true;
  };

  const compareByNewest = (a, b) => {
    if (a.year !== b.year) return b.year - a.year;
    if (a.month !== b.month) return b.month - a.month;
    return a.index - b.index;
  };

  const isCrossrefCitationSort = (sortValue) => sortValue === "crossref-citations" || sortValue === "citations";

  const sortLabelForDisplay = (sortValue) => {
    if (isCrossrefCitationSort(sortValue)) return i18n.crossrefSortLabel;
    if (sortValue === "dimensions-citations") return i18n.dimensionsSortLabel;
    if (sortValue === "altmetric") return i18n.altmetricSortLabel;
    return i18n.newest;
  };

  const sortEntries = (filteredEntries) => {
    const next = [...filteredEntries];
    if (isCrossrefCitationSort(currentSort)) {
      next.sort((a, b) => {
        if (b.citationCount !== a.citationCount) return b.citationCount - a.citationCount;
        return compareByNewest(a, b);
      });
      return next;
    }
    if (currentSort === "dimensions-citations") {
      next.sort((a, b) => {
        if (b.dimensionsCitationCount !== a.dimensionsCitationCount) {
          return b.dimensionsCitationCount - a.dimensionsCitationCount;
        }
        return compareByNewest(a, b);
      });
      return next;
    }
    if (currentSort === "altmetric") {
      next.sort((a, b) => {
        if (b.altmetricScore !== a.altmetricScore) return b.altmetricScore - a.altmetricScore;
        return compareByNewest(a, b);
      });
      return next;
    }
    next.sort(compareByNewest);
    return next;
  };

  const renderResultGroups = (sortedEntries) => {
    resultsContainer.innerHTML = "";
    if (!sortedEntries.length) {
      const emptyState = createElement("p", "pub-empty-state");
      emptyState.textContent = i18n.noResults;
      resultsContainer.appendChild(emptyState);
      return;
    }

    if (currentSort === "newest") {
      const byYear = new Map();
      sortedEntries.forEach((entry) => {
        if (!byYear.has(entry.year)) byYear.set(entry.year, []);
        byYear.get(entry.year).push(entry);
      });

      [...byYear.keys()]
        .sort((a, b) => b - a)
        .forEach((year) => {
          const heading = createElement("h2", "bibliography");
          heading.textContent = year.toString();
          const list = createElement("ol", "bibliography");
          byYear.get(year).forEach((entry) => list.appendChild(entry.listItem));
          resultsContainer.append(heading, list);
        });
      return;
    }

    const heading = createElement("h2", "bibliography pub-sorted-heading");
    heading.textContent = `${i18n.sortedResults} (${sortLabelForDisplay(currentSort)})`;
    const list = createElement("ol", "bibliography");
    sortedEntries.forEach((entry) => list.appendChild(entry.listItem));
    resultsContainer.append(heading, list);
  };

  const updateActiveCount = (visibleCount) => {
    if (!activeCountNode) return;
    activeCountNode.textContent = `${i18n.showing}: ${visibleCount} / ${entries.length}`;
  };

  const highlightSearch = (search) => {
    // Some browsers do not expose the CSS Highlight API at all.
    if (typeof CSS === "undefined" || !("highlights" in CSS) || !CSS.highlights) return;
    try {
      highlightSearchTerm({
        search,
        selector: "#publications-results li",
      });
    } catch {
      // Keep search/sort functional even if highlight rendering fails.
    }
  };

  const getChartPalette = () => {
    const rootStyle = getComputedStyle(document.documentElement);
    const themeColor = rootStyle.getPropertyValue("--global-theme-color").trim() || "#2f7f75";
    const textColor = rootStyle.getPropertyValue("--global-text-color").trim() || "#334155";
    const dividerColor = rootStyle.getPropertyValue("--global-divider-color").trim() || "#cbd5e1";
    const secondaryColor = rootStyle.getPropertyValue("--global-text-color-light").trim() || "#94a3b8";
    return { themeColor, textColor, dividerColor, secondaryColor };
  };

  // Build the table only when it is open, using the same counts as the chart.
  let pendingYearCounts;
  const renderYearTable = () => {
    if (!yearDetails.open || !pendingYearCounts) return;
    const body = yearDetails.querySelector("tbody");
    body.replaceChildren();
    for (let index = fullYearRange.length - 1; index >= 0; index--) {
      const lead = pendingYearCounts.lead[index];
      const other = pendingYearCounts.other[index];
      const total = lead.total + other.total;
      if (!total) continue;
      const row = body.insertRow();
      const year = createElement("th");
      year.scope = "row";
      year.textContent = fullYearRange[index];
      row.appendChild(year);
      for (const count of [lead, other, { total, preprints: lead.preprints + other.preprints }]) {
        row.insertCell().textContent = count.preprints ? `${count.total} (${count.preprints})` : String(count.total);
      }
    }
    if (!body.rows.length) {
      const message = body.insertRow().insertCell();
      message.colSpan = 4;
      message.textContent = i18n.noResults;
    }
    pendingYearCounts = null;
  };

  if (yearDetails && yearChartCanvas) {
    yearDetails.hidden = false;
    yearDetails.addEventListener("toggle", renderYearTable);
    // A blocked Chart.js download should not leave an empty canvas.
    if (!window.Chart) {
      yearChartCanvas.parentElement.hidden = true;
      yearDetails.open = true;
    }
  }

  const updateDashboard = (visibleEntries) => {
    if (!yearChartCanvas) return;

    const countsByRole = {
      lead: fullYearRange.map(() => ({ total: 0, preprints: 0 })),
      other: fullYearRange.map(() => ({ total: 0, preprints: 0 })),
    };
    for (const entry of visibleEntries) {
      const count = countsByRole[entry.leadRole ? "lead" : "other"][entry.year - minYear];
      if (!count) continue;
      count.total += 1;
      if (entry.articleType === ARTICLE_TYPE_PREPRINT) count.preprints += 1;
    }

    const chartKey = `${document.documentElement.dataset.theme}:${JSON.stringify(countsByRole)}`;
    if (chartKey === lastYearChartKey) return;
    if (yearDetails) {
      pendingYearCounts = countsByRole;
      renderYearTable();
    }
    if (!window.Chart) {
      lastYearChartKey = chartKey;
      return;
    }
    const palette = getChartPalette();
    const preprintBorderWidth = 2;

    const createUnitDatasets = (role, label, color) => {
      const counts = countsByRole[role];
      const max = Math.max(...counts.map(({ total }) => total));
      return Array.from({ length: max }, (_, unitLevel) => {
        // Place the preprints at the top of each author role's portion of the stack.
        const isPreprint = counts.map(({ total, preprints }) => unitLevel >= total - preprints && unitLevel < total);
        const borderColor = isPreprint.map((preprint) => (preprint ? palette.textColor : palette.dividerColor));
        const borderWidth = isPreprint.map((preprint) => (preprint ? preprintBorderWidth : 1));
        return {
          label,
          data: counts.map(({ total }) => (total > unitLevel ? 1 : 0)),
          backgroundColor: color,
          borderColor,
          borderWidth,
          hoverBorderColor: borderColor,
          hoverBorderWidth: borderWidth,
          borderSkipped: false,
          stack: "publication-counts",
          hidden: hiddenChartRoles.has(role),
          unitRole: role,
          unitLevel,
        };
      });
    };

    const datasets = [
      ...createUnitDatasets("lead", i18n.leadRoleLabel, palette.themeColor),
      ...createUnitDatasets("other", i18n.otherRoleLabel, palette.secondaryColor),
    ];
    const options = {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: {
          labels: {
            color: palette.textColor,
            boxWidth: 20,
            generateLabels: (chart) => {
              const labels = [];
              chart.data.datasets.forEach((dataset, datasetIndex) => {
                if (dataset.unitLevel !== 0) return;
                labels.push({
                  text: dataset.label,
                  fillStyle: dataset.backgroundColor,
                  strokeStyle: palette.dividerColor,
                  fontColor: palette.textColor,
                  lineWidth: 1,
                  hidden: !chart.isDatasetVisible(datasetIndex),
                  datasetIndex,
                });
              });
              labels.push({
                text: i18n.preprintLabel,
                fillStyle: "transparent",
                strokeStyle: palette.textColor,
                fontColor: palette.textColor,
                lineWidth: preprintBorderWidth,
              });
              return labels;
            },
          },
          onClick: (_, { datasetIndex }, { chart }) => {
            const role = chart.data.datasets[datasetIndex]?.unitRole;
            if (!role) return;
            const hidden = !hiddenChartRoles.has(role);
            if (hidden) hiddenChartRoles.add(role);
            else hiddenChartRoles.delete(role);
            for (const dataset of chart.data.datasets) {
              if (dataset.unitRole === role) dataset.hidden = hidden;
            }
            chart.update();
          },
        },
        tooltip: {
          filter: ({ raw }) => raw > 0,
          callbacks: {
            label: ({ dataset, dataIndex }) => {
              const { total, preprints } = countsByRole[dataset.unitRole][dataIndex];
              const roleTotal = `${dataset.label}: ${total}`;
              return dataset.unitLevel >= total - preprints ? [roleTotal, i18n.preprintLabel] : roleTotal;
            },
          },
        },
      },
      scales: {
        x: {
          stacked: true,
          ticks: { color: palette.textColor },
          grid: { color: palette.dividerColor },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          ticks: { color: palette.textColor, precision: 0, stepSize: 1 },
          title: {
            display: true,
            text: i18n.paperCountAxisLabel,
            color: palette.textColor,
          },
          grid: { color: palette.dividerColor },
        },
      },
    };
    if (yearChart) {
      yearChart.data.datasets = datasets;
      yearChart.options = options;
      yearChart.update();
    } else {
      yearChart = new window.Chart(yearChartCanvas, { type: "bar", data: { labels: fullYearRange, datasets }, options });
    }
    lastYearChartKey = chartKey;
  };

  const updateCitationCount = (entry, count) => {
    if (count < entry.citationCount) return false;
    const changed = count > entry.citationCount;
    if (changed) {
      entry.citationCount = count;
      entry.publicationEntry.dataset.crossrefCount = count;
      entry.publicationEntry.dataset.citationCount = count;
    } else if (count !== 0) return false;
    // A confirmed zero replaces the dash used for an unknown count.
    const badge = entry.publicationEntry.querySelector(".citation-badge-crossref .citation-badge-count");
    if (badge && badge.textContent !== String(count)) {
      badge.textContent = count;
      entry.searchText = normalize(entry.listItem.textContent);
    }
    return changed;
  };

  const seedCitationCountsFromStatic = () => {
    if (citationSeedPromise) return citationSeedPromise;
    citationSeedPromise = fetch("/assets/data/citation-counts.json", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        const counts = payload?.counts;
        if (!counts || typeof counts !== "object") return;
        let hasUpdate = false;
        entries.forEach((entry) => {
          const key = normalizeDoi(entry.doi);
          if (!key) return;
          const staticCount = counts[key];
          if (!Number.isSafeInteger(staticCount) || staticCount < 0) return;
          if (updateCitationCount(entry, staticCount)) hasUpdate = true;
        });
        if (hasUpdate && isCrossrefCitationSort(currentSort)) {
          applyFiltersAndRender();
        }
      })
      .catch(() => {
        // Keep runtime fetch path even if local cache is unavailable.
      });
    return citationSeedPromise;
  };

  const injectScript = (id, src) =>
    new Promise((resolve, reject) => {
      const existing = document.getElementById(id);
      if (existing) {
        resolve(existing);
        return;
      }
      const script = document.createElement("script");
      script.id = id;
      script.src = src;
      script.async = true;
      script.onload = () => resolve(script);
      script.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(script);
    });

  const refreshBadgeEmbeds = () => {
    if (typeof window._altmetric_embed_init === "function") {
      window._altmetric_embed_init();
    }
  };

  const extractAltmetricScore = (badge) => {
    if (!badge) return 0;

    const candidates = [
      badge.getAttribute("data-score"),
      badge.getAttribute("data-altmetric-score"),
      badge.getAttribute("aria-label"),
      badge.getAttribute("title"),
      badge.dataset?.score,
      badge.textContent,
      ...Array.from(badge.querySelectorAll("a, span, img")).map((node) => {
        if (node.tagName === "IMG") return node.getAttribute("alt");
        return `${node.getAttribute("aria-label") || ""} ${node.textContent || ""}`.trim();
      }),
    ];

    for (const candidate of candidates) {
      const score = parseNumber(candidate);
      if (score > 0) return score;
    }
    return 0;
  };

  const updateAltmetricScoreFromPayload = (payload) => {
    if (!payload || typeof payload !== "object") return false;
    const score = parseNumber(payload.score);
    if (score <= 0) return false;

    const payloadDoi = normalizeDoi(payload.doi);
    const payloadAltmetricId = normalize(payload.altmetric_id);
    let hasUpdate = false;

    entries.forEach((entry) => {
      const badge = entry.listItem.querySelector(".altmetric-embed");
      const badgeDoi = normalizeDoi(badge?.dataset?.doi || badge?.getAttribute("data-doi"));
      const badgeAltmetricId = normalize(badge?.dataset?.altmetricId || badge?.getAttribute("data-altmetric-id"));
      const doiMatches = payloadDoi && (entry.doi === payloadDoi || badgeDoi === payloadDoi);
      const altmetricIdMatches = payloadAltmetricId && badgeAltmetricId && payloadAltmetricId === badgeAltmetricId;

      if (!doiMatches && !altmetricIdMatches) return;
      if (score > entry.altmetricScore) {
        entry.altmetricScore = score;
        hasUpdate = true;
      }
    });

    return hasUpdate;
  };

  const parseAltmetricFromDom = () => {
    let hasUpdate = false;
    entries.forEach((entry) => {
      const badge = entry.listItem.querySelector(".altmetric-embed");
      if (!badge) return;
      const score = extractAltmetricScore(badge);
      if (score > entry.altmetricScore) {
        entry.altmetricScore = score;
        hasUpdate = true;
      }
    });
    return hasUpdate;
  };

  const scheduleAltmetricParseRefresh = () => {
    clearTimeout(altmetricRefreshTimerId);
    altmetricRefreshAttempts = 0;

    const poll = () => {
      altmetricRefreshAttempts += 1;
      const hasUpdate = parseAltmetricFromDom();
      if (hasUpdate && currentSort === "altmetric") {
        applyFiltersAndRender();
      }

      if (altmetricRefreshAttempts >= 20) return;
      const delay = altmetricRefreshAttempts < 6 ? 400 : 1000;
      altmetricRefreshTimerId = setTimeout(poll, delay);
    };

    altmetricRefreshTimerId = setTimeout(poll, 250);
  };

  const hookAltmetricEmbedCallback = () => {
    if (altmetricCallbackHooked) return;
    const callback = window._altmetric?.embed_callback;
    if (typeof callback !== "function") return;

    window._altmetric.embed_callback = (...args) => {
      const hasPayloadUpdate = updateAltmetricScoreFromPayload(args[0]);
      const result = callback.apply(window._altmetric, args);
      const hasDomUpdate = parseAltmetricFromDom();
      if ((hasPayloadUpdate || hasDomUpdate) && currentSort === "altmetric") {
        applyFiltersAndRender();
      }
      return result;
    };
    altmetricCallbackHooked = true;
  };

  const loadExternalBadges = () => {
    if (!hasExternalAltmetricEmbeds) {
      setBadgeStatus("loaded");
      badgeLoadPromise = Promise.resolve();
      return badgeLoadPromise;
    }
    if (badgeLoadPromise) return badgeLoadPromise;
    setBadgeStatus("loading");
    badgeLoadPromise = injectScript("pub-altmetric-script", "https://d1bxh8uas1mnw7.cloudfront.net/assets/embed.js")
      .then(() => {
        hookAltmetricEmbedCallback();
        refreshBadgeEmbeds();
        parseAltmetricFromDom();
        scheduleAltmetricParseRefresh();
        setBadgeStatus("loaded");
        trackAnalyticsEvent("publications_badges_loaded", {
          publication_count: entries.length,
        });
        applyFiltersAndRender();
      })
      .catch(() => {
        setBadgeStatus("error");
        trackAnalyticsEvent("publications_badges_load_error", {
          publication_count: entries.length,
        });
      });
    return badgeLoadPromise;
  };

  const observeBadgesInViewport = () => {
    if (!hasExternalAltmetricEmbeds) return;
    if (!("IntersectionObserver" in window)) return;
    const firstBadgeRow = entries.find((entry) => entry.listItem.querySelector(".badges"))?.listItem;
    if (!firstBadgeRow) return;
    const observer = new IntersectionObserver(
      (observedEntries) => {
        if (observedEntries.some((entry) => entry.isIntersecting)) {
          loadExternalBadges();
          observer.disconnect();
        }
      },
      { rootMargin: "120px 0px" }
    );
    observer.observe(firstBadgeRow);
  };

  const citationCache = new Map();
  const readCitationCache = (doi) => {
    try {
      const value = citationCache.get(doi) || JSON.parse(window.localStorage.getItem(`crossref-count:v1:${doi}`) || "null");
      if (!value || !Number.isFinite(value.expiresAt) || value.expiresAt > Date.now() + 24 * 60 * 60_000) return null;
      if (value.count !== null && (!Number.isSafeInteger(value.count) || value.count < 0)) return null;
      return value;
    } catch {
      return citationCache.get(doi) || null;
    }
  };
  const writeCitationCache = (doi, count) => {
    const value = { count, expiresAt: Date.now() + (count === null ? 60_000 : 24 * 60 * 60_000) };
    citationCache.set(doi, value);
    try {
      window.localStorage.setItem(`crossref-count:v1:${doi}`, JSON.stringify(value));
    } catch {
      // Continue with the page's in-memory result when storage is unavailable.
    }
  };
  const fetchCrossrefCitationCount = async (doi) => {
    const controller = new AbortController();
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("Crossref request timed out"));
        }, 8000);
      });
      const request = (async () => {
        const response = await fetch(`${CROSSREF_WORKS_ENDPOINT}/${encodeURIComponent(doi)}?mailto=${encodeURIComponent(CONTACT_EMAIL)}`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`Crossref returned ${response.status}`);
        const payload = await response.json();
        const count = payload?.message?.["is-referenced-by-count"];
        if (!Number.isSafeInteger(count) || count < 0) throw new Error("Invalid Crossref count");
        writeCitationCache(doi, count);
        return count;
      })();
      return await Promise.race([request, timeout]);
    } catch (error) {
      writeCitationCache(doi, null);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  const hydrateCitationCounts = async () => {
    if (citationHydrationPromise) return citationHydrationPromise;
    citationHydrationPromise = (async () => {
      await seedCitationCountsFromStatic();
      let failed = false;
      const candidates = entries.filter((entry) => {
        if (!entry.doi) return false;
        const cached = readCitationCache(entry.doi);
        if (cached && cached.count !== null) updateCitationCount(entry, cached.count);
        if (cached && cached.expiresAt > Date.now()) {
          if (cached.count === null) failed = true;
          return false;
        }
        return Boolean(cached) || entry.citationCount <= 0;
      });
      let cursor = 0;
      if (candidates.length) {
        citationStatus = i18n.citationHydrating;
        setBadgeStatus(badgeState);
      }
      await Promise.all(
        Array.from({ length: Math.min(4, candidates.length) }, async () => {
          while (cursor < candidates.length) {
            const currentIndex = cursor;
            cursor += 1;
            const target = candidates[currentIndex];
            try {
              updateCitationCount(target, await fetchCrossrefCitationCount(target.doi));
            } catch {
              failed = true;
            }
          }
        })
      );
      citationStatus = failed ? i18n.citationUnavailable : candidates.length ? i18n.citationHydrated : i18n.citationCached;
      setBadgeStatus(badgeState);
    })().finally(() => {
      citationHydrationPromise = null;
    });
    return citationHydrationPromise;
  };

  let lastRenderedEntries = [...entries];
  let lastRenderedSort = null;

  const applyFiltersAndRender = () => {
    const searchTerm = normalize(searchInput.value);
    const filters = getActiveFilters();
    const filtered = entries.filter((entry) => matchesFilters(entry, searchTerm, filters));
    const sorted = sortEntries(filtered);

    if (currentSort !== lastRenderedSort) setBadgeStatus(badgeState);
    const resultsChanged =
      currentSort !== lastRenderedSort ||
      sorted.length !== lastRenderedEntries.length ||
      sorted.some((entry, index) => entry !== lastRenderedEntries[index]);
    if (resultsChanged) renderResultGroups(sorted);
    updateActiveCount(sorted.length);
    highlightSearch(searchTerm);
    updateDashboard(sorted);

    if (currentSort === "altmetric" && activeCountNode && sorted.every((entry) => entry.altmetricScore <= 0)) {
      activeCountNode.textContent = `${activeCountNode.textContent} | ${i18n.altmetricHint}`;
    }
    if (badgeState === "loaded") {
      refreshBadgeEmbeds();
    }

    lastRenderedEntries = sorted;
    lastRenderedSort = currentSort;
  };

  const syncHashWithSearch = () => {
    const value = searchInput.value.trim();
    const nextHash = value ? `#${encodeURIComponent(value)}` : "";
    history.replaceState(null, "", `${window.location.pathname}${window.location.search}${nextHash}`);
  };

  const onSearchInput = () => {
    clearTimeout(inputDebounceId);
    inputDebounceId = setTimeout(() => {
      syncHashWithSearch();
      applyFiltersAndRender();
      const normalizedSearch = normalize(searchInput.value);
      if (normalizedSearch !== lastTrackedSearch) {
        lastTrackedSearch = normalizedSearch;
        trackAnalyticsEvent("publications_search", {
          query_length: normalizedSearch.length,
        });
      }
    }, 250);
  };

  const resetFilters = () => {
    searchInput.value = "";
    defaultFacetConfig.forEach((facet) => {
      const select = document.getElementById(facet.id);
      if (select) select.value = "";
    });
    if (sortSelect) {
      sortSelect.value = "newest";
      currentSort = "newest";
    }
    syncHashWithSearch();
    applyFiltersAndRender();
    trackAnalyticsEvent("publications_filters_reset");
  };

  const initializeFromHash = () => {
    const hashValue = window.location.hash.replace(/^#/, "");
    try {
      searchInput.value = decodeURIComponent(hashValue);
    } catch (error) {
      if (!(error instanceof URIError)) throw error;
      // A malformed percent escape is still a literal search query.
      searchInput.value = hashValue;
    }
  };

  searchInput.addEventListener("input", onSearchInput);
  window.addEventListener("hashchange", () => {
    initializeFromHash();
    applyFiltersAndRender();
  });

  defaultFacetConfig.forEach((facet) => {
    const select = document.getElementById(facet.id);
    if (!select) return;
    select.addEventListener("change", () => {
      applyFiltersAndRender();
      trackAnalyticsEvent("publications_filter_change", {
        filter_name: facet.key,
        filter_value: select.value || "all",
      });
    });
  });

  if (sortSelect) {
    sortSelect.addEventListener("change", () => {
      currentSort = sortSelect.value;
      applyFiltersAndRender();

      if (isCrossrefCitationSort(currentSort)) {
        hydrateCitationCounts().then(() => {
          if (isCrossrefCitationSort(currentSort)) applyFiltersAndRender();
        });
      } else if (currentSort === "altmetric" && hasExternalAltmetricEmbeds && badgeState !== "loaded") {
        loadExternalBadges().finally(() => {
          if (currentSort === "altmetric") applyFiltersAndRender();
        });
      } else if (currentSort === "altmetric" && hasExternalAltmetricEmbeds) {
        parseAltmetricFromDom();
        scheduleAltmetricParseRefresh();
        applyFiltersAndRender();
      }

      trackAnalyticsEvent("publications_sort_change", {
        sort: currentSort,
      });
    });
  }

  if (resetButton) {
    resetButton.addEventListener("click", resetFilters);
  }

  if (badgeLoadButton) {
    badgeLoadButton.addEventListener("click", () => {
      trackAnalyticsEvent("publications_badges_load_click");
      loadExternalBadges();
    });
  }

  setBadgeStatus("idle");
  initializeFacets();
  initializeFromHash();
  seedCitationCountsFromStatic();
  applyFiltersAndRender();
  if (yearChart) {
    const themeObserver = new MutationObserver(() => updateDashboard(lastRenderedEntries));
    themeObserver.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  }
  observeBadgesInViewport();
});
