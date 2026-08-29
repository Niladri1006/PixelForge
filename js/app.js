// ============ App shell: routing + theme ============

const VIEWS = ["home", "tool", "pdfconvert", "compress"];

function setView(name) {
  VIEWS.forEach((v) => {
    document.getElementById(`view-${v}`).hidden = v !== name;
  });
  document.getElementById("mobile-menu").hidden = true;
  window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
}

function initNav() {
  document.querySelectorAll("[data-nav]").forEach((el) => {
    el.addEventListener("click", () => setView(el.dataset.nav));
  });
  document.getElementById("logo-home-btn").addEventListener("click", () => setView("home"));

  const menuToggle = document.getElementById("menu-toggle");
  const mobileMenu = document.getElementById("mobile-menu");
  menuToggle.addEventListener("click", () => { mobileMenu.hidden = !mobileMenu.hidden; });
}

function initTheme() {
  const root = document.documentElement;
  const stored = localStorage.getItem("pixelforge-theme");
  if (stored) root.setAttribute("data-theme", stored);

  const toggle = () => {
    const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    root.setAttribute("data-theme", next);
    localStorage.setItem("pixelforge-theme", next);
  };
  document.getElementById("theme-toggle").addEventListener("click", toggle);
  document.getElementById("mobile-theme-toggle").addEventListener("click", toggle);
}

document.addEventListener("DOMContentLoaded", () => {
  initNav();
  initTheme();
  PdfTool.init();
  BgTool.init();
  CompressTool.init();
  if (window.lucide) lucide.createIcons();
});
