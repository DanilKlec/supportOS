// Applies the saved theme before first paint. Kept as a file so the CSP can stay script-src 'self'.
(() => {
  try {
    const mode = localStorage.getItem("supportos-theme-mode") || localStorage.getItem("supportos-theme") || "dark";
    const theme = mode === "system" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : mode;
    document.documentElement.classList.toggle("dark", theme !== "light");
    document.documentElement.style.colorScheme = theme === "light" ? "light" : "dark";
  } catch {
    document.documentElement.classList.add("dark");
  }
})();
