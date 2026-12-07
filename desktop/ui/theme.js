// Giao diện sáng / tối. Nạp trong <head> để không chớp trắng khi mở app.
// localStorage "theme": "auto" (theo Windows/macOS) | "light" | "dark".
(function () {
  const mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  const get = () => { try { return localStorage.getItem("theme") || "auto"; } catch { return "auto"; } };
  function apply() {
    const mode = get();
    const dark = mode === "dark" || (mode === "auto" && !!mq && mq.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }
  apply();
  if (mq) (mq.addEventListener ? mq.addEventListener("change", apply) : mq.addListener(apply));
  window.mstudoTheme = {
    get,
    set(mode) { try { localStorage.setItem("theme", mode); } catch { /* đầy */ } apply(); },
  };
})();
