// Applies the saved theme before first paint. Kept as a file so the CSP can stay script-src 'self'.
(() => {
  try {
    const mode = localStorage.getItem("supportos-theme-mode") || localStorage.getItem("supportos-theme") || "dark";
    const theme = mode === "system" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : mode;
    document.documentElement.classList.toggle("dark", theme !== "light");
    document.documentElement.style.colorScheme = theme === "light" ? "light" : "dark";
    // Palette colours saved by the app (appearance.ts), so the start card matches it.
    const colors = JSON.parse(localStorage.getItem("supportos-startup-colors") || "null");
    if (colors && colors.theme === (theme === "light" ? "light" : "dark")) {
      for (const [key, value] of Object.entries(colors)) {
        if (key.startsWith("--color-") && typeof value === "string") document.documentElement.style.setProperty(key, value);
      }
    }
  } catch {
    document.documentElement.classList.add("dark");
  }
})();
