// Ma Vidéothèque — thème clair / sombre.
// Chargé dans <head> (sans defer) pour appliquer le thème avant l'affichage, sans flash.
// « auto » suit le réglage du téléphone ou de l'ordinateur (prefers-color-scheme).
"use strict";

(function () {
  const CLE = "videotheque.theme";
  const media = window.matchMedia("(prefers-color-scheme: dark)");

  function choix() {
    const v = localStorage.getItem(CLE);
    return v === "clair" || v === "sombre" ? v : "auto";
  }

  function effectif() {
    const c = choix();
    return c === "auto" ? (media.matches ? "sombre" : "clair") : c;
  }

  function appliquer() {
    const c = choix();
    const e = effectif();
    const html = document.documentElement;
    html.dataset.theme = e;
    html.dataset.choixTheme = c;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = e === "sombre" ? "#121216" : "#f6f4f1";
    document.querySelectorAll("[data-choix-theme]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.choixTheme === c)));
    document.dispatchEvent(new CustomEvent("theme-change", { detail: e }));
  }

  function definir(c) {
    if (c === "auto") localStorage.removeItem(CLE);
    else localStorage.setItem(CLE, c);
    appliquer();
  }

  media.addEventListener("change", () => { if (choix() === "auto") appliquer(); });
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll("[data-choix-theme]").forEach((b) => b.addEventListener("click", () => definir(b.dataset.choixTheme)));
    appliquer();
  });

  window.themeVideotheque = { effectif, definir };
  appliquer();
})();
