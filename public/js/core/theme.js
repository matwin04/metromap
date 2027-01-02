// =========================
// THEME
// Light and dark mode for the Bootstrap UI and the map. The header button
// cycles System -> Light -> Dark; the choice is remembered. "System" follows the
// device's setting and changes with it. The inline script in views/partials/head.html applies
// the saved choice before anything draws, so there's no flash.
// =========================

const THEME_CHOICES = {
  auto: { icon: "mdi-theme-light-dark", label: "Theme: system" },
  light: { icon: "mdi-white-balance-sunny", label: "Theme: light" },
  dark: { icon: "mdi-weather-night", label: "Theme: dark" }
};
const THEME_ORDER = ["auto", "light", "dark"];
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

function themeChoice() {
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  return Object.hasOwn(THEME_CHOICES, saved) ? saved : "auto";
}

function currentTheme() {
  const choice = themeChoice();
  return choice === "auto" ? (systemDark.matches ? "dark" : "light") : choice;
}

function applyTheme() {
  document.documentElement.dataset.bsTheme = currentTheme();
  const button = document.getElementById("theme-toggle");
  if (!button) return;
  const { icon, label } = THEME_CHOICES[themeChoice()];
  button.innerHTML = `<i class="mdi ${icon}" aria-hidden="true"></i>`;
  button.title = label;
  button.setAttribute("aria-label", `${label} (click to change)`);
}

function cycleTheme() {
  const next = THEME_ORDER[(THEME_ORDER.indexOf(themeChoice()) + 1) % THEME_ORDER.length];
  if (next === "auto") localStorage.removeItem(THEME_STORAGE_KEY);
  else localStorage.setItem(THEME_STORAGE_KEY, next);
  applyTheme();
}

document.getElementById("theme-toggle")?.addEventListener("click", cycleTheme);
systemDark.addEventListener("change", applyTheme);
applyTheme();
