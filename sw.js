// Ma Vidéothèque — service worker (PWA).
// Règles :
// - Il ne touche QUE les fichiers du site (même origine, GET). L'API Scaleway, Google,
//   TMDb et toute autre adresse passent directement par le réseau, sans cache.
// - Réseau d'abord : en ligne, on reçoit toujours la dernière version publiée.
//   La copie locale ne sert que si le réseau ne répond pas (hors ligne ou très lent).
// - Changer VERSION à chaque modification de ce fichier efface les anciennes copies.
"use strict";

const VERSION = "v3";
const CACHE = "videotheque-" + VERSION;
const FICHIERS = ["./", "index.html", "style.css", "theme.js", "app.js", "manifest.webmanifest", "icones/icone-192.png"];
const DELAI_RESEAU_MS = 4000;

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(FICHIERS.map((f) => new Request(f, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((cles) => Promise.all(cles.filter((k) => k.startsWith("videotheque-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // Tout ce qui n'est pas un fichier du site : on ne s'en mêle pas (API, Google, affiches…).
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  if (req.headers.has("Authorization")) return;
  e.respondWith(reseauDabord(req, e));
});

async function reseauDabord(req, e) {
  const reseau = fetch(req, req.mode === "navigate" ? undefined : { cache: "no-cache" }).then((rep) => {
    if (rep.ok && rep.type === "basic") {
      const copie = rep.clone();
      e.waitUntil(caches.open(CACHE).then((c) => c.put(req, copie)));
    }
    return rep;
  });
  // Si le réseau traîne, on sert la copie locale (si elle existe) ; sinon on attend le réseau.
  const lent = new Promise((ok) => setTimeout(ok, DELAI_RESEAU_MS)).then(() => trouver(req));
  try {
    const premier = await Promise.race([reseau, lent]);
    return premier || (await reseau);
  } catch {
    const copie = await trouver(req);
    if (copie) return copie;
    throw new Error("hors ligne");
  }
}

function trouver(req) {
  return caches.match(req, { ignoreSearch: req.mode === "navigate" })
    .then((r) => r || (req.mode === "navigate" ? caches.match("index.html") : undefined));
}
