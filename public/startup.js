// Runs independently of the application bundle, including on a failed download.
(() => {
  // The start card is plain HTML; switch it to the agent's interface language.
  let english = false;
  try {
    english = localStorage.getItem("supportos-ui-locale") === "en";
  } catch {}
  if (english) {
    document.documentElement.lang = "en";
    const text = (selector, value) => {
      const node = document.querySelector(selector);
      if (node) node.textContent = value;
    };
    document.getElementById("startup-screen")?.setAttribute("aria-label", "Loading SupportOS");
    text("#startup-screen h1", "Opening SupportOS");
    text("#startup-message", "Loading your workspace and checking access…");
    text("#startup-retry", "Reload");
  }
  window.supportosRecover = async () => {
    const cleanup = async () => {
      if ("serviceWorker" in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.filter(registration => registration.scope === `${location.origin}/`).map(registration => registration.unregister()));
      }
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter(key => (key.startsWith("workbox-precache-") && key.endsWith(`${location.origin}/`)) || key === "supportos-assets-v1").map(key => caches.delete(key)));
      }
    };
    // Recovery must still work if a browser cache API is unavailable or hangs.
    await Promise.race([cleanup().catch(() => undefined), new Promise(resolve => setTimeout(resolve, 2500))]);
    location.reload();
  };
  const showFailure = () => {
    const message = document.getElementById("startup-message");
    const action = document.getElementById("startup-retry");
    if (message) message.textContent = english ? "Couldn't load the app. Check your connection and try again." : "Не удалось загрузить приложение. Проверьте соединение и повторите попытку.";
    if (action) action.hidden = false;
  };
  document.getElementById("startup-retry")?.addEventListener("click", () => void window.supportosRecover());
  window.addEventListener("error", showFailure, true);
  window.addEventListener("unhandledrejection", showFailure);
  setTimeout(showFailure, 15000);
  // Keep the start card until the application has painted its first element.
  const app = document.getElementById("app");
  const release = () => {
    if (!app?.firstElementChild) return false;
    document.getElementById("startup-screen")?.remove();
    return true;
  };
  if (app && !release()) {
    const observer = new MutationObserver(() => {
      if (release()) observer.disconnect();
    });
    observer.observe(app, { childList: true });
  }
})();
