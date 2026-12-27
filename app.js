// Ma Vidéothèque — interface (GitHub Pages)
// Aucun secret ici : ce fichier est public. L'ID client Google n'est pas un secret.
"use strict";

const API = "https://videothequerposdf5o-videotheque-api.functions.fnc.fr-par.scw.cloud";
const GOOGLE_CLIENT_ID = "954999876781-rqpp07n2mmjb1l65ri3f0sp9fpe6pvpk.apps.googleusercontent.com"; // public, pas un secret

const $ = (id) => document.getElementById(id);
const CLE_JETON = "videotheque.jeton";
const CLE_ONGLET = "videotheque.onglet";
let membreConnecte = null;

// ---------- Appels API ----------
async function api(chemin, { methode = "GET", corps } = {}) {
  const headers = {};
  const jeton = localStorage.getItem(CLE_JETON);
  if (jeton) headers.Authorization = "Bearer " + jeton;
  if (corps) headers["Content-Type"] = "application/json";
  const r = await fetch(API + chemin, { method: methode, headers, body: corps ? JSON.stringify(corps) : undefined });
  const type = r.headers.get("content-type") || "";
  const donnees = type.includes("json") ? await r.json() : await r.text();
  if (r.status === 401 && jeton) {
    deconnecterLocalement("Ta session a expiré, reconnecte-toi.");
  }
  if (!r.ok) throw new Error((donnees && donnees.erreur) || "Erreur " + r.status);
  return donnees;
}

function message(id, texte, ok = false) {
  $(id).textContent = texte || "";
  $(id).classList.toggle("ok", ok);
}

// ---------- Écrans ----------
function afficherConnexion() {
  $("ecran-app").hidden = true;
  $("ecran-connexion").hidden = false;
  initialiserGoogle();
}

function afficherApp(membre) {
  membreConnecte = membre;
  $("ecran-connexion").hidden = true;
  $("ecran-app").hidden = false;
  $("bonjour").replaceChildren("Bonjour ", el("strong", { textContent: membre.prenom }), " 👋");
  $("bloc-import").hidden = !membre.admin;
  $("bloc-ajout-cd").hidden = !membre.admin;
  $("btn-copie-neon").hidden = !membre.copieNeon;
  choisirOnglet(localStorage.getItem(CLE_ONGLET) === "musique" ? "musique" : "films");
  chargerFiltres();
  chargerFoyers();
}

function deconnecterLocalement(texte) {
  localStorage.removeItem(CLE_JETON);
  membreConnecte = null;
  monFoyer = null;
  $("films-avis").replaceChildren();
  message("msg-avis", "");
  dessinerFoyers({});
  membresImport = []; // le propriétaire par défaut dépend de la personne connectée
  $("bloc-proprietaire").hidden = true;
  catalogueMusique = null;
  $("grille-musique").replaceChildren();
  lignesCd = [];
  dessinerLignesCd();
  $("resultat").textContent = "";
  $("resultat").className = "";
  afficherConnexion();
  message("msg-connexion", texte);
}

function sessionOuverte(reponse) {
  localStorage.setItem(CLE_JETON, reponse.jeton);
  message("msg-connexion", "");
  afficherApp(reponse.membre);
}

// ---------- Connexion Google ----------
let googlePret = false;
function initialiserGoogle() {
  if (googlePret || GOOGLE_CLIENT_ID.startsWith("A_REMPLIR")) return;
  const s = document.createElement("script");
  s.src = "https://accounts.google.com/gsi/client";
  s.async = true;
  s.onload = () => {
    google.accounts.id.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: async ({ credential }) => {
        try {
          sessionOuverte(await api("/connexion-google", { methode: "POST", corps: { credential } }));
        } catch (e) {
          message("msg-connexion", e.message);
        }
      },
    });
    googlePret = true;
    dessinerBoutonGoogle();
  };
  s.onerror = () => message("msg-connexion", "Impossible de charger la connexion Google. Vérifie ta connexion internet puis recharge la page.");
  document.head.appendChild(s);
}
// Le bouton Google suit le thème (noir en sombre, contour en clair).
function dessinerBoutonGoogle() {
  if (!googlePret) return;
  const sombre = window.themeVideotheque && window.themeVideotheque.effectif() === "sombre";
  $("google").replaceChildren();
  google.accounts.id.renderButton($("google"), { theme: sombre ? "filled_black" : "outline", size: "large", shape: "pill", text: "continue_with", locale: "fr" });
}
document.addEventListener("theme-change", dessinerBoutonGoogle);

// ---------- Filtres (NAS, mon foyer) ----------
// Retenus sur cet appareil, pour chaque personne. Le serveur déduit le foyer de la session.
let monFoyer = null; // nom de mon foyer, ou null si je n'en ai pas
const cleFiltres = () => "videotheque.filtres." + (membreConnecte ? membreConnecte.id : "");

function filtresActifs() {
  return { nas: $("filtre-nas").checked, monFoyer: !!monFoyer && $("filtre-foyer").checked };
}
function resumerFiltres() {
  const f = filtresActifs();
  $("resume-filtres").textContent = [f.nas ? "avec le NAS" : "sans le NAS", f.monFoyer ? "foyer " + monFoyer : null].filter(Boolean).join(" · ");
}
function chargerFiltres() {
  let f = {};
  try { f = JSON.parse(localStorage.getItem(cleFiltres())) || {}; } catch {}
  $("filtre-nas").checked = f.nas === true;
  $("filtre-foyer").checked = f.monFoyer === true;
  resumerFiltres();
}
for (const id of ["filtre-nas", "filtre-foyer"]) $(id).addEventListener("change", () => {
  localStorage.setItem(cleFiltres(), JSON.stringify({ nas: $("filtre-nas").checked, monFoyer: $("filtre-foyer").checked }));
  resumerFiltres();
  if ($("films-avis").childElementCount || $("msg-avis").childElementCount) chercherFilmAvis();
});

// Mon foyer, et pour l'administrateur le réglage de chacun. Avec un ancien serveur, tout reste masqué.
async function chargerFoyers() {
  const pour = membreConnecte;
  try {
    const r = await api("/foyers");
    if (membreConnecte === pour) dessinerFoyers(r);
  } catch {
    if (membreConnecte === pour) dessinerFoyers({});
  }
}
function dessinerFoyers(r) {
  monFoyer = r.monFoyer || null;
  $("bloc-filtre-foyer").hidden = !monFoyer;
  $("libelle-filtre-foyer").textContent = monFoyer ? "Seulement mon foyer (" + monFoyer + ")" : "";
  resumerFiltres();
  const membres = r.membres || [];
  $("bloc-foyers").hidden = !membres.length;
  $("noms-foyers").replaceChildren(...[...new Set(membres.map((m) => m.foyer).filter(Boolean))].map((nom) => el("option", { value: nom })));
  $("lignes-foyers").replaceChildren(...membres.map((m) => {
    const champ = el("input", { maxLength: 40, placeholder: "Ex. Maison", autocomplete: "off", value: m.foyer });
    champ.setAttribute("list", "noms-foyers");
    champ.dataset.membre = m.id;
    champ.dataset.avant = m.foyer;
    return el("label", { class: "ligne-foyer" }, m.prenom, champ);
  }));
}
$("btn-foyers").addEventListener("click", async () => {
  const changes = [...$("lignes-foyers").querySelectorAll("input")].filter((c) => c.value.trim() !== c.dataset.avant);
  if (!changes.length) return message("msg-foyers", "Rien à enregistrer.");
  $("btn-foyers").disabled = true;
  message("msg-foyers", "Enregistrement…");
  try {
    let r;
    for (const c of changes) {
      r = await api("/foyers", { methode: "POST", corps: { membre: c.dataset.membre, foyer: c.value.trim() } });
      c.dataset.avant = c.value.trim();
    }
    dessinerFoyers(r);
    message("msg-foyers", "Foyers enregistrés.", true);
  } catch (e) {
    message("msg-foyers", e.message);
  } finally {
    $("btn-foyers").disabled = false;
  }
});

// ---------- Recommandation ----------
$("chercher").addEventListener("click", async () => {
  const texte = $("demande").value.trim();
  if (texte.length < 3) {
    $("resultat").className = "";
    $("resultat").textContent = "Dis-moi d'abord ce que tu as envie de regarder 🙂";
    return;
  }
  $("resultat").textContent = "";
  $("resultat").className = "";
  $("chargement").hidden = false;
  $("chercher").disabled = true;
  try {
    afficherRecommandation(await api("/recommandation", { methode: "POST", corps: { demande: texte, filtres: filtresActifs() } }));
  } catch (e) {
    $("resultat").className = "";
    $("resultat").textContent = e.message || "Impossible de contacter la vidéothèque.";
  } finally {
    $("chargement").hidden = true;
    $("chercher").disabled = false;
  }
});

// ---------- Dictée vocale (Web Speech API, gratuite, intégrée au navigateur) ----------
// Pas de bouton si le navigateur ne sait pas faire (ex. Firefox) : le micro du clavier du téléphone reste possible.
(function () {
  const Reconnaissance = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Reconnaissance) return;
  const bouton = $("btn-micro");
  const champ = $("demande");
  let reco = null;
  bouton.hidden = false;

  function arreterAffichage() {
    reco = null;
    bouton.classList.remove("ecoute");
    bouton.setAttribute("aria-pressed", "false");
    bouton.title = "Dicter ma demande";
  }

  bouton.addEventListener("click", () => {
    if (reco) { reco.stop(); return; }
    message("msg-micro", "");
    const debut = champ.value.trim() ? champ.value.trim() + " " : "";
    reco = new Reconnaissance();
    reco.lang = "fr-FR";
    reco.interimResults = true;
    reco.continuous = false;
    reco.maxAlternatives = 1;
    reco.onresult = (e) => {
      let texte = "";
      for (const r of e.results) texte += r[0].transcript;
      champ.value = (debut + texte).slice(0, champ.maxLength);
    };
    reco.onerror = (e) => {
      const erreurs = {
        "not-allowed": "Le micro est bloqué. Autorise-le pour ce site dans les réglages du navigateur.",
        "service-not-allowed": "La dictée n'est pas disponible dans ce navigateur. Utilise le micro du clavier.",
        "no-speech": "Je n'ai rien entendu, réessaie.",
        "audio-capture": "Aucun micro détecté.",
        "network": "La dictée a besoin d'Internet, réessaie.",
      };
      if (e.error !== "aborted") message("msg-micro", erreurs[e.error] || "La dictée n'a pas marché, réessaie.");
    };
    reco.onend = arreterAffichage;
    try {
      reco.start();
      bouton.classList.add("ecoute");
      bouton.setAttribute("aria-pressed", "true");
      bouton.title = "Arrêter la dictée";
    } catch (e) {
      arreterAffichage();
      message("msg-micro", "La dictée n'a pas pu démarrer, réessaie.");
    }
  });
})();

// Réponse JSON { intro, films: [...] } ; l'ancien moteur Make renvoie du texte brut.
const RECO_PAR_PAGE = 3;
// Synopsis replié sur 4 lignes, « Lire la suite » s'il dépasse.
function blocResume(texte) {
  const p = el("p", { class: "reco-resume replie", textContent: texte });
  const lien = el("button", { type: "button", class: "lien-suite", textContent: "Lire la suite", hidden: true });
  lien.addEventListener("click", () => {
    const replie = p.classList.toggle("replie");
    lien.textContent = replie ? "Lire la suite" : "Réduire";
    if (replie) {
      // En réduisant, la carte rétrécit : on la garde en vue au lieu de laisser la suivante prendre sa place.
      const carte = lien.closest(".carte") || p;
      if (carte.getBoundingClientRect().top < 0) carte.scrollIntoView({ block: "start" });
    }
  });
  // La hauteur n'est connue que quand la carte est visible : les cartes d'« Afficher plus » sont cachées au départ.
  // ResizeObserver se déclenche aussi quand elles apparaissent.
  const verifier = () => {
    if (!p.classList.contains("replie") || !p.clientHeight) return;
    lien.hidden = p.scrollHeight <= p.clientHeight + 2;
  };
  if (window.ResizeObserver) new ResizeObserver(verifier).observe(p);
  else requestAnimationFrame(verifier);
  return el("div", {}, p, lien);
}
function afficherRecommandation(r) {
  const zone = $("resultat");
  if (typeof r === "string") { zone.className = ""; zone.textContent = r; return; }
  zone.className = "reco";
  const enfants = [];
  if (r.intro) enfants.push(el("p", { class: "reco-intro", textContent: r.intro }));
  const cartes = [];
  for (const f of r.films || []) {
    const infos = [f.annee, f.duree ? f.duree + " min" : null, f.serie ? "Série" : null].filter(Boolean).join(" · ");
    const badges = (f.genres || []).map((g) => el("span", { class: "badge", textContent: g }));
    const img = f.affiche ? el("img", { alt: "Affiche de " + f.titre, src: f.affiche, loading: "lazy" }) : el("div", { class: "sans-affiche", textContent: "🎬" });
    cartes.push(el("div", { class: "carte carte-reco" }, img,
      el("div", { class: "corps" },
        el("div", { class: "reco-titre", textContent: f.titre }),
        infos ? el("div", { class: "lu", textContent: infos }) : null,
        f.realisateurs && f.realisateurs.length ? el("div", { class: "lu", textContent: "De " + f.realisateurs.join(", ") }) : null,
        f.acteurs && f.acteurs.length ? el("div", { class: "lu", textContent: "Avec " + f.acteurs.join(", ") }) : null,
        ligneNotes(f),
        ligneProprietaires(f),
        el("div", {}, ...badges),
        f.resume ? blocResume(f.resume) : null,
        f.raison ? el("p", { class: "reco-raison" }, el("strong", { textContent: "Pourquoi : " }), f.raison) : null,
        blocFamille(f),
        f.id ? blocAvis(f) : null)));
  }
  // 3 cartes d'abord, puis 3 de plus à chaque clic sur « Afficher plus ».
  cartes.forEach((c, i) => { c.hidden = i >= RECO_PAR_PAGE; });
  enfants.push(...cartes);
  if (cartes.length > RECO_PAR_PAGE) {
    const plus = el("button", { type: "button", class: "secondaire", id: "btn-reco-plus" });
    const majBouton = () => {
      const restants = cartes.filter((c) => c.hidden).length;
      plus.textContent = "Afficher plus (" + restants + ")";
      plus.hidden = restants === 0;
    };
    plus.addEventListener("click", () => {
      const caches = cartes.filter((c) => c.hidden).slice(0, RECO_PAR_PAGE);
      caches.forEach((c) => { c.hidden = false; });
      majBouton();
      if (caches[0]) caches[0].scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    majBouton();
    enfants.push(plus);
  }
  if (!enfants.length) enfants.push(el("p", { textContent: "Je n'ai rien trouvé qui corresponde, essaie autrement 🙂" }));
  zone.replaceChildren(...enfants);
}

// ---------- Avis (note de 1 à 10 + commentaire, le membre vient de la session côté serveur) ----------
// Un bloc par film : affiche mon avis ou le bouton « J'ai vu ce film », et ouvre le formulaire sur place.
let compteurAvis = 0;
function aujourdhui() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function dateFr(iso) {
  const [a, m, j] = iso.split("-");
  return j + "/" + m + "/" + a;
}

function blocAvis(film) {
  const zone = el("div", { class: "avis" });
  const afficher = () => {
    const a = film.monAvis;
    if (!a || !a.vu) {
      const b = el("button", { type: "button", class: "secondaire petit", textContent: "👁️ J'ai vu ce film" });
      b.addEventListener("click", () => formulaire());
      zone.replaceChildren(b);
      return;
    }
    const resume = el("div", { class: "mon-avis" },
      el("strong", { textContent: "Toi" }),
      el("span", { class: "badge ok", textContent: a.note ? a.note + "/10" : "Vu" }),
      el("span", { class: "lu", textContent: a.date ? " le " + dateFr(a.date) : " de mémoire" }));
    const modif = el("button", { type: "button", class: "discret petit", textContent: "Modifier mon avis" });
    modif.addEventListener("click", () => formulaire());
    zone.replaceChildren(resume, a.commentaire ? el("p", { class: "avis-commentaire", textContent: "« " + a.commentaire + " »" }) : null, modif);
  };

  const formulaire = () => {
    const a = film.monAvis || {};
    const n = ++compteurAvis;
    let note = a.note || null;
    const notes = el("div", { class: "notes", role: "radiogroup", "aria-label": "Ta note sur 10" });
    const dessinerNotes = () => notes.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(Number(b.value) === note)));
    for (let i = 1; i <= 10; i++) {
      const b = el("button", { type: "button", role: "radio", value: String(i), textContent: String(i) });
      b.addEventListener("click", () => { note = i; dessinerNotes(); });
      notes.append(b);
    }
    dessinerNotes();
    const memoire = el("input", { type: "checkbox", id: "mem-" + n, checked: a.vu ? !a.date : false });
    const date = el("input", { type: "date", "aria-label": "Date du visionnage", value: a.date || aujourdhui(), max: aujourdhui() });
    const majDate = () => { date.hidden = memoire.checked; };
    memoire.addEventListener("change", majDate);
    majDate();
    const commentaire = el("textarea", { maxLength: 1000, placeholder: "Ton commentaire (facultatif)", value: a.commentaire || "", "aria-label": "Commentaire" });
    const msg = el("div", { class: "message", role: "status" });
    const ok = el("button", { type: "button", class: "petit", textContent: "Enregistrer" });
    const annuler = el("button", { type: "button", class: "secondaire petit", textContent: "Annuler" });
    const retirer = a.vu ? el("button", { type: "button", class: "discret petit", textContent: "Je ne l'ai pas vu (retirer mon avis)" }) : null;

    const envoyer = async (corps) => {
      [ok, annuler, retirer].forEach((b) => b && (b.disabled = true));
      msg.textContent = "";
      try {
        const r = await api("/avis", { methode: "POST", corps: { film: film.id, ...corps } });
        film.monAvis = r.monAvis;
        afficher();
      } catch (e) {
        msg.textContent = e.message;
        [ok, annuler, retirer].forEach((b) => b && (b.disabled = false));
      }
    };
    ok.addEventListener("click", () => {
      if (!note) { msg.textContent = "Choisis une note de 1 à 10."; return; }
      if (!memoire.checked && !date.value) { msg.textContent = "Indique la date, ou coche « de mémoire »."; return; }
      envoyer({ note, commentaire: commentaire.value.trim(), date: memoire.checked ? null : date.value });
    });
    annuler.addEventListener("click", afficher);
    if (retirer) retirer.addEventListener("click", () => envoyer({ supprimer: true }));

    zone.replaceChildren(el("div", { class: "form-avis" },
      el("div", { class: "lu", textContent: "Ta note" }), notes,
      el("div", { class: "ligne" },
        el("span", {}, memoire, " ", el("label", { htmlFor: "mem-" + n, textContent: "Vu il y a longtemps (de mémoire)" }))),
      date, commentaire, msg,
      el("div", { class: "ligne" }, ok, annuler), retirer));
  };

  afficher();
  return zone;
}

// Notes publiques : « IMDb 8,3 · TMDb 7,9 ».
function ligneNotes(film) {
  const n = film.notes || {};
  const f = (v) => String(v).replace(".", ",");
  const parts = [n.imdb != null ? "IMDb " + f(n.imdb) : null, n.tmdb != null ? "TMDb " + f(n.tmdb) : null].filter(Boolean);
  return parts.length ? el("div", { class: "notes-publiques", textContent: "★ " + parts.join(" · ") }) : null;
}

// À qui appartiennent les exemplaires : « 📀 DVD à Tom · Blu-ray à Julien ».
function ligneProprietaires(film) {
  const parts = [...new Set((film.exemplaires || []).map((x) => (x.support || "Exemplaire") + " à " + x.proprietaires.join(" et ")))];
  return parts.length ? el("div", { class: "lu", textContent: "📀 " + parts.join(" · ") }) : null;
}

// Avis des autres membres (lecture seule) : « Julien 8/10 · de mémoire · “commentaire” ».
function blocFamille(film) {
  const liste = film.avisFamille || [];
  if (!liste.length) return null;
  return el("ul", { class: "avis-famille", "aria-label": "Avis de la famille" },
    ...liste.map((a) => el("li", {},
      el("strong", { textContent: a.prenom }),
      el("span", { class: "badge ok", textContent: a.note ? a.note + "/10" : "Vu" }),
      el("span", { class: "lu", textContent: a.date ? "le " + dateFr(a.date) : "de mémoire" }),
      a.commentaire ? el("div", { class: "avis-commentaire", textContent: "« " + a.commentaire + " »" }) : null)));
}

// tout : cherche aussi dans ce que les filtres masquent (« Afficher quand même »).
async function chercherFilmAvis(tout = false) {
  const q = $("titre-avis").value.trim();
  if (q.length < 2) return message("msg-avis", "Tape au moins 2 lettres du titre.");
  message("msg-avis", "");
  $("btn-chercher-film").disabled = true;
  try {
    const r = await api("/chercher-film", { methode: "POST", corps: tout ? { q } : { q, filtres: filtresActifs() } });
    if (r.masques) {
      const voir = el("button", { type: "button", class: "discret petit", textContent: "Afficher quand même" });
      voir.addEventListener("click", () => chercherFilmAvis(true));
      $("msg-avis").replaceChildren(r.masques > 1 ? r.masques + " films masqués par tes filtres. " : "1 film masqué par tes filtres. ", voir);
    } else if (!r.films.length) message("msg-avis", "Aucun film de la vidéothèque ne correspond.");
    $("films-avis").replaceChildren(...r.films.map((f) => {
      const img = f.affiche ? el("img", { alt: "Affiche de " + f.titre, src: f.affiche, loading: "lazy" }) : el("div", { class: "sans-affiche", textContent: "🎬" });
      const infos = [f.annee, f.serie ? "Série" : null].filter(Boolean).join(" · ");
      return el("div", { class: "carte carte-reco" }, img,
        el("div", { class: "corps" },
          el("div", { class: "reco-titre", textContent: f.titre }),
          infos ? el("div", { class: "lu", textContent: infos }) : null,
          ligneNotes(f),
          ligneProprietaires(f),
          blocFamille(f),
          blocAvis(f)));
    }));
  } catch (e) {
    message("msg-avis", e.message);
  } finally {
    $("btn-chercher-film").disabled = false;
  }
}
$("btn-chercher-film").addEventListener("click", () => chercherFilmAvis());
$("titre-avis").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); chercherFilmAvis(); } });

// ---------- Compte ----------
$("btn-deconnexion").addEventListener("click", () => deconnecterLocalement(""));
$("btn-deconnexion-partout").addEventListener("click", async () => {
  try {
    await api("/deconnexion", { methode: "POST", corps: { partout: true } });
  } catch {}
  deconnecterLocalement("Tous tes appareils ont été déconnectés.");
});

// ---------- Import depuis des photos (admin) ----------
// Rien n'est écrit dans Airtable avant « Importer la sélection ».
const SUPPORTS = ["DVD", "Blu-ray", "UHD Blu-ray", "Blu-ray 3D"];
const STATUTS = {
  sur: ["Identifié", "ok"],
  a_verifier: ["À vérifier", "alerte"],
  introuvable: ["Introuvable sur TMDb", "alerte"],
  a_identifier: ["Coffret ou titre à identifier", "alerte"],
};
let lignesImport = [];
let membresImport = []; // [{ id, prenom }], reçus avec la lecture d'une photo

function optionsProprietaire() {
  return [el("option", { value: "", textContent: "Propriétaire ?" }), ...membresImport.map((m) => el("option", { value: m.id, textContent: "À " + m.prenom }))];
}

// Le propriétaire du lot est la personne connectée par défaut ; chaque carte peut en avoir un autre.
function recevoirMembres(r) {
  if (!Array.isArray(r.membres) || membresImport.length) return;
  membresImport = r.membres;
  $("proprietaire").replaceChildren(...optionsProprietaire());
  $("proprietaire").value = membresImport.some((m) => m.id === r.moi) ? r.moi : "";
  $("bloc-proprietaire").hidden = !membresImport.length;
}

$("proprietaire").addEventListener("change", () => {
  // Changer le propriétaire du lot l'applique à toutes les cartes pas encore importées.
  for (const l of lignesImport) if (!(l.resultat && l.resultat.ok)) l.proprietaire = $("proprietaire").value;
  dessinerCartes();
});

function el(tag, props = {}, ...enfants) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k in e) e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...enfants.filter((x) => x !== null && x !== undefined));
  return e;
}

// Réduit la photo et la convertit en JPEG pour limiter le coût et la taille.
// Films : 3200 px, pour que les petites tranches d'un carton restent lisibles.
const IMAGE_MAX = 3_700_000; // le serveur refuse au-delà de 3,8 M de caractères
async function preparerPhoto(fichier, cote = 2048) {
  const bitmap = await createImageBitmap(fichier);
  const echelle = Math.min(1, cote / Math.max(bitmap.width, bitmap.height));
  const canvas = el("canvas", { width: Math.round(bitmap.width * echelle), height: Math.round(bitmap.height * echelle) });
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let image;
  for (const qualite of [0.85, 0.75, 0.6, 0.45]) {
    image = canvas.toDataURL("image/jpeg", qualite);
    if (image.length <= IMAGE_MAX) break;
  }
  return image;
}

function choixCourant(ligne) {
  return ligne.element.candidats.find((c) => c.tmdbId === ligne.choix) || null;
}

function dejaDansLaListe(ligne) {
  return lignesImport.some((l) => l !== ligne && l.importer && l.choix === ligne.choix && l.element.media === ligne.element.media && l.support === ligne.support && l.n < ligne.n);
}

// Ordre d'affichage : d'abord ce qui demande une action, à la fin ce qui est déjà dans la collection.
// Calculé une seule fois, à l'arrivée de la carte : elle ne change pas de place pendant qu'on la corrige.
function rangCarte(ligne) {
  const e = ligne.element;
  if (!e.candidats.length) return 0; // bloquée : titre à corriger
  if (e.doublonProbable || ligne.doublonListe) return 3;
  if (e.statut !== "sur" || ligne.supportSuppose || !ligne.importer) return 1; // à vérifier
  return 2;
}

function dessinerCartes() {
  const cartes = lignesImport.map((ligne) => {
    const e = ligne.element;
    const c = choixCourant(ligne);
    const [libelle, classe] = STATUTS[e.statut] || ["?", ""];
    const badges = [el("span", { class: "badge " + classe, textContent: libelle })];
    if (e.media === "serie") badges.push(el("span", { class: "badge", textContent: "Série" }));
    if (e.saga) badges.push(el("span", { class: "badge", textContent: "Coffret détaillé : " + e.saga }));
    if (c && c.dejaDansLaBase) {
      const sup = c.dejaDansLaBase.supports.join(", ") || "sans exemplaire";
      const doublon = ligne.support && c.dejaDansLaBase.supports.includes(ligne.support);
      badges.push(el("span", { class: "badge " + (doublon ? "alerte" : ""), textContent: "Déjà dans la base (" + sup + ")" }));
    } else if (c && c.libre) badges.push(el("span", { class: "badge alerte", textContent: "Sans fiche TMDb" }));
    else if (c) badges.push(el("span", { class: "badge ok", textContent: e.media === "serie" ? "Nouvelle série" : "Nouveau film" }));
    if (c && ligne.supportSuppose) badges.push(el("span", { class: "badge alerte", textContent: "Support supposé, vérifie" }));
    if (c && c.personneConfirmee) badges.push(el("span", { class: "badge ok", textContent: "Confirmé par le casting" }));
    if (dejaDansLaListe(ligne)) badges.push(el("span", { class: "badge alerte", textContent: "Déjà dans la liste" }));

    const corps = el("div", { class: "corps" },
      el("div", { class: "lu", textContent: (ligne.photo ? "Photo " + ligne.photo + " · " : "") + (e.titreLu ? "Lu : « " + e.titreLu + " »" : "Ajouté à la main") + (e.titreOriginal ? " / " + e.titreOriginal : "") + (e.edition ? " · " + e.edition : "") + (e.coffret ? " · coffret " + e.coffret : "") + (e.personnes && e.personnes.length ? " · " + e.personnes.join(", ") : "") }),
      el("div", {}, ...badges));

    if (e.candidats.length) {
      const select = el("select", { "aria-label": "Film TMDb" },
        ...e.candidats.map((k) => el("option", { value: String(k.tmdbId), textContent: k.titre + (k.annee ? " (" + k.annee + ")" : "") + (k.titreOriginal && k.titreOriginal !== k.titre ? " · " + k.titreOriginal : "") })));
      select.value = String(ligne.choix);
      select.addEventListener("change", () => { ligne.choix = Number(select.value); dessinerCartes(); });
      const support = el("select", { "aria-label": "Support" },
        el("option", { value: "", textContent: "Support ?" }), ...SUPPORTS.map((s) => el("option", { value: s, textContent: s })));
      support.value = ligne.support || "";
      support.addEventListener("change", () => { ligne.support = support.value || null; ligne.supportSuppose = false; dessinerCartes(); });
      const coche = el("input", { type: "checkbox", checked: ligne.importer, id: "imp-" + ligne.n });
      coche.addEventListener("change", () => { ligne.importer = coche.checked; dessinerCartes(); });
      const steel = el("input", { type: "checkbox", checked: ligne.steelbook, id: "steel-" + ligne.n });
      steel.addEventListener("change", () => { ligne.steelbook = steel.checked; });
      const proprietaire = membresImport.length ? el("select", { "aria-label": "Propriétaire" }, ...optionsProprietaire()) : null;
      if (proprietaire) {
        proprietaire.value = ligne.proprietaire || "";
        proprietaire.addEventListener("change", () => { ligne.proprietaire = proprietaire.value; });
      }
      corps.append(select, support, ...(proprietaire ? [proprietaire] : []),
        el("div", { class: "ligne" },
          el("span", {}, coche, " ", el("label", { htmlFor: "imp-" + ligne.n, textContent: "Importer" })),
          el("span", {}, steel, " ", el("label", { htmlFor: "steel-" + ligne.n, textContent: "Steelbook" }))));
      if (ligne.resultat) corps.append(el("div", { class: "badge " + (ligne.resultat.ok ? "ok" : "alerte"), textContent: ligne.resultat.texte }));
    }
    if (!(ligne.resultat && ligne.resultat.ok)) corps.append(blocCorrection(ligne));
    const img = c && c.affiche ? el("img", { alt: "", src: c.affiche }) : el("div", { class: "sans-affiche" });
    const etat = !e.candidats.length ? e.statut : ligne.resultat && ligne.resultat.ok ? "importe" : ligne.importer ? e.statut : "ignore";
    return el("div", { class: "carte " + etat }, img, corps);
  });
  $("cartes").replaceChildren(...cartes);
  const n = lignesImport.filter((l) => l.importer).length;
  $("btn-importer").hidden = !lignesImport.length;
  $("btn-vider").hidden = !lignesImport.length;
  $("btn-importer").textContent = "Importer la sélection (" + n + ")";
}

// Corriger une carte : autre titre, film ou série, ou ajout sans fiche TMDb.
function blocCorrection(ligne) {
  const e = ligne.element;
  const k = (ligne.correction ||= { titre: e.titreProbable || e.titreLu || "", media: e.media || "film", ouvert: !e.candidats.length, texte: "" });
  const titre = el("input", { type: "text", maxLength: 200, value: k.titre, placeholder: "Titre du DVD", "aria-label": "Titre à chercher" });
  titre.addEventListener("input", () => { k.titre = titre.value; });
  const media = el("select", { "aria-label": "Film ou série" }, el("option", { value: "film", textContent: "Film" }), el("option", { value: "serie", textContent: "Série" }));
  media.value = k.media;
  media.addEventListener("change", () => { k.media = media.value; });
  const appliquer = (candidats) => {
    e.media = k.media;
    e.candidats = candidats;
    e.saga = null;
    e.statut = "a_verifier";
    ligne.choix = candidats[0].tmdbId;
    ligne.confirmerDoublon = false;
    ligne.resultat = null;
    const deja = candidats[0].dejaDansLaBase;
    ligne.importer = !(deja && ligne.support && deja.supports.includes(ligne.support));
    if (dejaDansLaListe(ligne)) ligne.importer = false;
    k.ouvert = false;
    k.texte = "";
  };
  const chercher = el("button", { type: "button", class: "petit", textContent: k.enCours ? "Recherche…" : "Chercher", disabled: !!k.enCours });
  const lancer = async () => {
    if (k.enCours) return;
    if (!k.titre.trim()) { k.texte = "Écris un titre."; return dessinerCartes(); }
    k.enCours = true;
    k.texte = "";
    dessinerCartes();
    try {
      const r = await api("/chercher-tmdb", { methode: "POST", corps: { titre: k.titre, media: k.media } });
      const premiers = !membresImport.length;
      recevoirMembres(r);
      if (premiers && !ligne.proprietaire) ligne.proprietaire = $("proprietaire").value;
      if (r.candidats.length) appliquer(r.candidats);
      else k.texte = "Rien trouvé. Essaie un autre titre, ou ajoute-le sans fiche.";
    } catch (err) {
      k.texte = err.message;
    } finally {
      k.enCours = false;
      dessinerCartes();
    }
  };
  chercher.addEventListener("click", lancer);
  titre.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); lancer(); } });
  const sansFiche = el("button", { type: "button", class: "petit", textContent: "Ajouter sans fiche" });
  sansFiche.addEventListener("click", () => {
    const t = k.titre.trim();
    if (!t) k.texte = "Écris un titre.";
    // Numéro négatif propre à la carte : jamais confondu avec un ID TMDb ni avec une autre carte.
    else appliquer([{ tmdbId: -ligne.n, libre: true, titre: t, annee: null, affiche: null, dejaDansLaBase: null }]);
    dessinerCartes();
  });
  const bloc = el("details", { class: "correction", open: k.ouvert },
    el("summary", { textContent: "✏️ Corriger le titre" }), titre, media,
    el("div", { class: "ligne" }, chercher, sansFiche),
    k.texte ? el("div", { class: "lu", role: "status", textContent: k.texte }) : null);
  bloc.addEventListener("toggle", () => { k.ouvert = bloc.open; });
  return bloc;
}

$("btn-ajout-titre").addEventListener("click", () => {
  lignesImport.unshift({ rang: -1, n: ++compteurLignes, photo: null, element: { titreLu: "", candidats: [], statut: "a_identifier", personnes: [] }, choix: null, support: "DVD", steelbook: false, proprietaire: $("proprietaire").value, importer: false });
  dessinerCartes();
  $("cartes").querySelector("input[type=text]").focus();
});

let compteurLignes = 0;
const PHOTOS_MAX = 30; // en attente à la fois ; le serveur garde son quota journalier
let numeroPhoto = 0; // rang de chaque photo choisie, lue ou non : c'est le numéro affiché partout
let photosIncompletes = []; // [{ numero, illisibles }] : boîtiers vus mais non reconnus
let photosEchouees = []; // [{ fichier, numero, cause }], gardées pour pouvoir les relire

function ajouterResultat(r, photo) {
  // Support non lu : on propose le support le plus fréquent de la photo, signalé « supposé ».
  const freq = {};
  r.elements.forEach((e) => { if (e.support) freq[e.support] = (freq[e.support] || 0) + 1; });
  const supportPhoto = Object.keys(freq).sort((a, b) => freq[b] - freq[a])[0] || null;
  for (const e of r.elements) {
    const ligne = { n: ++compteurLignes, photo, element: e, choix: e.choix, support: e.support || supportPhoto, supportSuppose: !e.support && !!supportPhoto, steelbook: e.steelbook, proprietaire: $("proprietaire").value, importer: false };
    ligne.importer = (e.media === "film" || e.media === "serie") && !!e.choix && !e.doublonProbable && !e.typeIncertain && e.confianceLecture !== "basse"; // titre deviné : à cocher soi-même
    lignesImport.push(ligne);
    // Les photos se recoupent : un même film + support déjà dans la liste n'est pas recoché.
    if (dejaDansLaListe(ligne)) { ligne.importer = false; ligne.doublonListe = true; }
    ligne.rang = rangCarte(ligne);
  }
  lignesImport.sort((a, b) => a.rang - b.rang); // tri stable : l'ordre des photos est gardé dans chaque groupe
}

// File d'attente : on peut reprendre une photo pendant que la précédente est lue.
const file = []; // [{ fichier, numero }]
let fileEnCours = false;
let bilanFile = null;

function ajouterAFile(fichiers) {
  ajouterPhotos(fichiers.map((fichier) => ({ fichier, numero: ++numeroPhoto })));
}

function ajouterPhotos(photos) {
  if (!photos.length) return;
  if (!bilanFile) bilanFile = { lus: 0, boitiers: 0, vus: 0, entree: 0, sortie: 0, vues: 0, total: 0 };
  const place = Math.max(0, PHOTOS_MAX - file.length);
  for (const p of photos.slice(0, place)) { file.push(p); bilanFile.total++; }
  for (const p of photos.slice(place)) photosEchouees.push({ ...p, cause: "pas envoyée, " + PHOTOS_MAX + " photos au maximum à la fois" });
  if (!fileEnCours) traiterFile();
}

// Photos non lues : une ligne par photo avec sa cause, et un bouton pour les relire sans les rechoisir.
function dessinerEchecs() {
  const n = photosEchouees.length;
  const incompletes = photosIncompletes.length
    ? [el("strong", { textContent: "DVD vus mais non reconnus" }),
      el("ul", {}, ...photosIncompletes.flatMap((p) => p.illisibles.map((t) => el("li", { textContent: "Photo " + p.numero + " : " + t })))),
      el("p", { textContent: "Reprends-les de plus près, tranches bien nettes." })]
    : [];
  if (!n) return $("echecs-photos").replaceChildren(...incompletes);
  const relire = el("button", { type: "button", class: "secondaire", disabled: fileEnCours, textContent: n > 1 ? "🔁 Relire ces " + n + " photos" : "🔁 Relire cette photo" });
  relire.addEventListener("click", () => {
    const photos = photosEchouees.map(({ fichier, numero }) => ({ fichier, numero }));
    photosEchouees = [];
    ajouterPhotos(photos);
  });
  $("echecs-photos").replaceChildren(
    el("strong", { textContent: n > 1 ? n + " photos non lues" : "1 photo non lue" }),
    el("ul", {}, ...photosEchouees.map((p) => el("li", { textContent: "Photo " + p.numero + (p.fichier.name ? " (" + p.fichier.name + ")" : "") + " : " + p.cause }))),
    relire,
    ...incompletes
  );
}

async function lirePhoto(fichier) {
  let image;
  try {
    image = await preparerPhoto(fichier, 3200);
  } catch {
    throw new Error("le navigateur n'arrive pas à ouvrir cette image, essaie en JPEG");
  }
  try {
    return await api("/analyser-photo", { methode: "POST", corps: { image } });
  } catch (e) {
    if (e instanceof TypeError) throw new Error("la connexion a été coupée pendant la lecture");
    throw e;
  }
}

async function traiterFile() {
  fileEnCours = true;
  $("btn-importer").disabled = true;
  const b = bilanFile;
  dessinerEchecs();
  try {
    while (file.length) {
      const { fichier, numero } = file.shift();
      b.vues++;
      message("msg-import", "Lecture de la photo " + numero + " (" + b.vues + " sur " + b.total + ")… 20 secondes à 2 minutes chacune." + (file.length ? "" : " Tu peux déjà prendre la suivante."));
      try {
        const r = await lirePhoto(fichier);
        recevoirMembres(r);
        ajouterResultat(r, numero);
        if (r.illisibles && r.illisibles.length) photosIncompletes.push({ numero, illisibles: r.illisibles });
        b.vus += Math.max(r.boitiersVus || 0, r.elements.length);
        dessinerEchecs();
        b.lus++;
        b.boitiers += r.elements.length;
        if (r.usage) { b.entree += r.usage.entree; b.sortie += r.usage.sortie; }
        dessinerCartes();
      } catch (e) {
        photosEchouees.push({ fichier, numero, cause: e.message });
        if (/quota|crédit|Connexion requise|Session|administrateur/i.test(e.message)) // inutile d'insister
          for (const p of file.splice(0)) photosEchouees.push({ ...p, cause: "pas envoyée, arrêt après la photo " + numero });
        dessinerEchecs();
      }
    }
  } finally {
    const bilan = b.lus + " photo(s) lue(s), " + b.boitiers + " titre(s) lu(s)" + (b.vus > b.boitiers ? " pour " + b.vus + " boîtiers visibles" : "") + (b.entree ? " · " + b.entree + " + " + b.sortie + " jetons" : "") + ".";
    const echecs = photosEchouees.length;
    message("msg-import", bilan + (b.lus ? " Vérifie les cartes orange, puis importe." : "") + (echecs ? " Les photos non lues sont listées ci-dessous." : ""), !echecs);
    bilanFile = null;
    fileEnCours = false;
    $("btn-importer").disabled = false;
    dessinerCartes();
    dessinerEchecs();
  }
}

$("photo").addEventListener("change", () => {
  ajouterAFile([...$("photo").files]);
  $("photo").value = "";
});
$("btn-camera").addEventListener("click", () => $("camera").click());
$("camera").addEventListener("change", () => {
  ajouterAFile([...$("camera").files]);
  $("camera").value = "";
});

$("btn-importer").addEventListener("click", async () => {
  const choisies = lignesImport.filter((l) => l.importer && !(l.resultat && l.resultat.ok));
  if (!choisies.length) return message("msg-import", "Rien de coché à importer.");
  if (choisies.some((l) => !l.support)) return message("msg-import", "Choisis le support de chaque film coché.");
  const emplacement = $("emplacement").value.trim();
  $("btn-importer").disabled = true;
  message("msg-import", "Import en cours…");
  try {
    for (let i = 0; i < choisies.length; i += 40) {
      const lot = choisies.slice(i, i + 40);
      const r = await api("/importer", {
        methode: "POST",
        corps: {
          elements: lot.map((l) => ({
            ...(choixCourant(l).libre ? { titreLibre: choixCourant(l).titre } : { tmdbId: l.choix }), media: l.element.media, support: l.support, steelbook: l.steelbook,
            coffret: l.element.coffret || undefined, edition: l.element.edition || undefined, emplacement: emplacement || undefined,
            proprietaire: l.proprietaire || undefined,
            doublon: l.confirmerDoublon === true,
          })),
        },
      });
      r.resultats.forEach((res, k) => {
        const l = lot[k];
        const ok = res.statut === "film_et_exemplaire" || res.statut === "exemplaire";
        l.resultat = { ok, texte: ok ? (res.statut === "exemplaire" ? "Exemplaire ajouté" : (l.element.media === "serie" ? "Série" : "Film") + " et exemplaire ajoutés") : res.message || "Erreur" };
        if (ok) l.importer = false;
        // Un doublon refusé : un 2e clic sur Importer le confirmera.
        if (res.statut === "doublon") { l.confirmerDoublon = true; l.resultat.texte += " · recoche et réimporte si c'est un 2e exemplaire"; l.importer = false; }
      });
    }
    const ok = choisies.filter((l) => l.resultat && l.resultat.ok).length;
    // Import terminé : on ne garde que les cartes qui attendent encore quelque chose.
    lignesImport = lignesImport.filter((l) => !(l.resultat && l.resultat.ok) && !((l.element.doublonProbable || l.doublonListe) && !l.importer && !l.resultat));
    const reste = lignesImport.length;
    message("msg-import", ok + " sur " + choisies.length + " importé(s)." + (reste ? " Il reste " + reste + " carte(s) non importée(s) ci-dessous : corrige-les ou vide la liste." : " La liste est vide."), ok === choisies.length);
    if (!reste && !fileEnCours && !photosEchouees.length) { photosIncompletes = []; numeroPhoto = 0; dessinerEchecs(); }
  } catch (e) {
    message("msg-import", e.message);
  } finally {
    $("btn-importer").disabled = false;
    dessinerCartes();
    $("msg-import").scrollIntoView({ block: "center" }); // la liste a raccourci : le bilan doit rester visible
  }
});

// Affiches, fiches incomplètes, tags et résumés IA : le serveur ne remplit que les champs vides,
// 40 fiches par appel. On rappelle tant qu'il en reste ; les fiches restées incomplètes sont sautées (decalage).
$("btn-completer").addEventListener("click", async () => {
  const bouton = $("btn-completer");
  bouton.disabled = true;
  let decalage = 0, total = 0, arret = null, reste = 0;
  const aVoir = [];
  try {
    for (;;) {
      message("msg-completer", "Compléments en cours… " + total + " fiche(s) complétée(s)", true);
      const r = await api("/completer-fiches", { methode: "POST", corps: { decalage } });
      total += r.completees.length;
      aVoir.push(...r.restantes);
      reste = r.nonTraitees;
      arret = r.arret;
      if (arret || !reste || r.decalage === undefined) break;
      decalage = r.decalage;
    }
    const texte = (total ? total + " fiche(s) complétée(s)." : aVoir.length ? "Aucune fiche complétée." : "Toutes les fiches sont déjà complètes.")
      + (aVoir.length ? " À voir à la main : " + aVoir.map((f) => f.titre + " (" + f.raison + ")").join(", ") + "." : "")
      + (arret ? " Arrêt : " + arret + ". Il en reste " + reste + ", réessaie plus tard." : "");
    message("msg-completer", texte, !aVoir.length && !arret);
  } catch (e) {
    message("msg-completer", (total ? total + " fiche(s) complétée(s) avant l'erreur. " : "") + e.message);
  } finally {
    bouton.disabled = false;
  }
});

// Notes IMDb (admin) : rappelle le serveur par lots de 20 tant qu'il reste des films.
$("btn-notes-imdb").addEventListener("click", async () => {
  const bouton = $("btn-notes-imdb");
  bouton.disabled = true;
  let total = 0, sans = 0, avant = Infinity;
  try {
    for (;;) {
      message("msg-notes", "Mise à jour des notes… " + total + " film(s) noté(s)");
      const r = await api("/notes-imdb", { methode: "POST" });
      total += r.misAJour;
      sans += r.sansNote;
      if (r.arret) { message("msg-notes", total + " film(s) mis à jour. " + r.arret + "."); break; }
      if (!r.restants || r.restants >= avant) {
        message("msg-notes", total + " film(s) mis à jour" + (sans ? ", " + sans + " sans note IMDb" : "") + (r.restants ? ", " + r.restants + " en erreur" : "") + ".", !r.restants);
        break;
      }
      avant = r.restants;
    }
  } catch (e) {
    message("msg-notes", e.message);
  } finally {
    bouton.disabled = false;
  }
});

// Copie Airtable → Neon (admin) : le serveur copie 100 enregistrements par appel et indique l'étape suivante.
// Le bouton n'apparaît que si Neon est configuré et pas encore utilisé par l'app.
$("btn-copie-neon").addEventListener("click", async () => {
  const bouton = $("btn-copie-neon");
  bouton.disabled = true;
  const copies = {};
  let sansAffiche = 0, dansNeon = null;
  try {
    message("msg-neon", "Préparation des tables…");
    let { suite } = await api("/copier-vers-neon", { methode: "POST", corps: {} });
    while (suite) {
      const r = await api("/copier-vers-neon", { methode: "POST", corps: suite });
      copies[r.table] = (copies[r.table] || 0) + r.copies;
      sansAffiche += r.sansAffiche;
      dansNeon = r.dansNeon;
      suite = r.suite;
      message("msg-neon", "Copie… " + (copies.FILMS || 0) + " fiches, " + (copies.EXEMPLAIRES || 0) + " exemplaires");
    }
    const complet = !!dansNeon && Object.keys(copies).every((t) => copies[t] === dansNeon[t]);
    message("msg-neon", complet
      ? "Copie terminée et vérifiée : " + copies.FILMS + " fiches, " + copies.EXEMPLAIRES + " exemplaires, " + copies.AVIS + " avis" + (sansAffiche ? " (" + sansAffiche + " sans affiche)" : "") + "."
      : "Copie incomplète : relance-la.", complet);
  } catch (e) {
    message("msg-neon", "Copie interrompue : " + e.message + ". Tu peux la relancer.");
  } finally {
    bouton.disabled = false;
  }
});

$("btn-vider").addEventListener("click", () => { lignesImport = []; photosEchouees = []; photosIncompletes = []; if (!fileEnCours) numeroPhoto = 0; dessinerCartes(); dessinerEchecs(); message("msg-import", ""); });

// ---------- Démarrage ----------
// ---------- Onglets Films / Musique ----------
function choisirOnglet(nom) {
  const musique = nom === "musique";
  $("vue-films").hidden = musique;
  $("vue-musique").hidden = !musique;
  $("onglet-films").setAttribute("aria-selected", String(!musique));
  $("onglet-musique").setAttribute("aria-selected", String(musique));
  localStorage.setItem(CLE_ONGLET, nom);
  if (musique && !catalogueMusique && !chargementMusique) chargerCatalogueMusique();
}
$("onglet-films").addEventListener("click", () => choisirOnglet("films"));
$("onglet-musique").addEventListener("click", () => choisirOnglet("musique"));

// ---------- CDthèque : catalogue (filtré et trié dans le navigateur) ----------
const SUPPORTS_MUSIQUE = ["CD", "Vinyle", "Coffret CD", "Cassette", "SACD"]; // = options du champ Support (EXEMPLAIRES_MUSIQUE)
let catalogueMusique = null;
let chargementMusique = false;

const sansAccents = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const triFr = (a, b) => a.localeCompare(b, "fr", { sensitivity: "base" });

async function chargerCatalogueMusique() {
  chargementMusique = true;
  message("msg-musique", "");
  $("compte-musique").textContent = "Chargement de la CDthèque…";
  try {
    const { albums } = await api("/musique-catalogue");
    catalogueMusique = albums;
    remplirFiltresMusique();
    dessinerCatalogueMusique();
  } catch (e) {
    $("compte-musique").textContent = "";
    message("msg-musique", e.message);
  } finally {
    chargementMusique = false;
  }
}

function remplirFiltresMusique() {
  const remplir = (id, valeurs, tous) => {
    const sel = $(id), actuel = sel.value;
    sel.replaceChildren(el("option", { value: "", textContent: tous }), ...valeurs.map((v) => el("option", { value: v, textContent: v })));
    sel.value = valeurs.includes(actuel) ? actuel : "";
  };
  remplir("genre-musique", [...new Set(catalogueMusique.flatMap((a) => a.genres))].sort(triFr), "Tous les genres");
  remplir("support-musique", [...new Set(catalogueMusique.flatMap((a) => a.exemplaires.map((x) => x.support)).filter(Boolean))].sort(triFr), "Tous les supports");
}

function dessinerCatalogueMusique() {
  if (!catalogueMusique) return;
  const mots = sansAccents($("filtre-musique").value).split(/\s+/).filter(Boolean);
  const genre = $("genre-musique").value, support = $("support-musique").value, tri = $("tri-musique").value;
  const texte = (a) => sansAccents([a.titre, ...a.artistes, a.annee, a.label, ...a.genres, ...a.tags, ...a.exemplaires.map((x) => x.emplacement)].join(" "));
  const premierArtiste = (a) => a.artistes[0] || "";
  const liste = catalogueMusique
    .filter((a) => (!genre || a.genres.includes(genre)) && (!support || a.exemplaires.some((x) => x.support === support)))
    .filter((a) => { const t = texte(a); return mots.every((m) => t.includes(m)); })
    .sort((a, b) =>
      tri === "titre" ? triFr(a.titre, b.titre)
      : tri === "annee" ? (b.annee || 0) - (a.annee || 0) || triFr(a.titre, b.titre)
      : tri === "ajout" ? String(b.ajout || "").localeCompare(String(a.ajout || ""))
      : triFr(premierArtiste(a), premierArtiste(b)) || (a.annee || 0) - (b.annee || 0));
  const total = catalogueMusique.length;
  $("compte-musique").textContent = !total ? "La CDthèque est vide pour l'instant."
    : liste.length === total ? total + (total > 1 ? " albums" : " album")
    : liste.length + " sur " + total + " albums";
  $("grille-musique").replaceChildren(...liste.map(carteAlbum));
}

function carteAlbum(a) {
  const pochette = a.pochette ? el("img", { alt: "", src: a.pochette, loading: "lazy" }) : el("div", { class: "sans-pochette", textContent: "🎵" });
  if (a.pochette) pochette.addEventListener("error", () => pochette.replaceWith(el("div", { class: "sans-pochette", textContent: "🎵" })), { once: true });
  const lieux = a.exemplaires.map((x) => [x.support, x.emplacement].filter(Boolean).join(" · ") + (x.pretA ? " (prêté à " + x.pretA + ")" : ""));
  const details = el("div", { class: "details-album", hidden: true },
    a.type && a.type !== "Album" ? el("span", { class: "badge", textContent: a.type }) : null,
    ...a.genres.map((g) => el("span", { class: "badge", textContent: g })),
    ...a.tags.map((g) => el("span", { class: "badge ok", textContent: g })),
    a.label || a.duree ? el("div", { class: "lu", textContent: [a.label, a.duree ? a.duree + " min" : null].filter(Boolean).join(" · ") }) : null,
    a.pistes ? el("pre", { class: "pistes", textContent: a.pistes }) : null);
  const bouton = el("button", { type: "button", class: "album", "aria-expanded": "false" },
    pochette,
    el("span", { class: "album-titre", textContent: a.titre }),
    el("span", { class: "lu", textContent: [a.artistes.join(", "), a.annee].filter(Boolean).join(" · ") }),
    ...lieux.map((l) => el("span", { class: "album-lieu", textContent: l })));
  const carte = el("div", { class: "carte-album" }, bouton, details);
  bouton.addEventListener("click", () => {
    const ouvert = details.hidden;
    details.hidden = !ouvert;
    carte.classList.toggle("ouverte", ouvert);
    bouton.setAttribute("aria-expanded", String(ouvert));
  });
  return carte;
}

for (const id of ["genre-musique", "support-musique", "tri-musique"]) $(id).addEventListener("change", dessinerCatalogueMusique);
$("filtre-musique").addEventListener("input", dessinerCatalogueMusique);

// ---------- CDthèque : ajout d'un CD (administrateur, via MusicBrainz) ----------
$("cd-support").replaceChildren(...SUPPORTS_MUSIQUE.map((s) => el("option", { value: s, textContent: s })));

// MusicBrainz est interrogé depuis le navigateur : il limite à 1 requête par seconde et par adresse IP,
// et celles de Scaleway sont partagées avec d'autres clients (d'où les « MusicBrainz est occupé »).
// La fonction Scaleway ne fait plus que trier les résultats et écrire dans Airtable. Si MusicBrainz
// ne répond pas ou ne connaît pas le disque, le serveur cherche sur Deezer.
const MB = "https://musicbrainz.org/ws/2/";
const attendreMs = (ms) => new Promise((r) => setTimeout(r, ms));
let fileMb = Promise.resolve();
let dernierMb = 0;
function mbNavigateur(chemin, params = {}) {
  const p = fileMb.then(async () => {
    const url = new URL(MB + chemin);
    for (const [k, v] of Object.entries({ ...params, fmt: "json" })) url.searchParams.set(k, v);
    for (const relance of [2000, 4000, 0]) {
      const attente = dernierMb + 1100 - Date.now();
      if (attente > 0) await attendreMs(attente);
      dernierMb = Date.now();
      let r;
      try {
        r = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
      } catch (e) {
        // Un refus de MusicBrainz arrive parfois sans en-tête CORS : le navigateur le voit comme une erreur réseau.
        if (!relance) throw e;
        await attendreMs(relance);
        continue;
      }
      if (r.status === 404) return null;
      if ((r.status === 503 || r.status === 429) && relance) { await attendreMs(relance); continue; }
      if (!r.ok) throw new Error("MusicBrainz " + r.status);
      return r.json();
    }
  });
  fileMb = p.catch(() => {});
  return p;
}

const lucene = (t) => String(t).replace(/([+\-!(){}[\]^"~*?:\\/]|&&|\|\|)/g, "\\$1");
const codeBarresTexte = (t) => { const c = String(t || "").replace(/[\s-]/g, ""); return /^\d{8,14}$/.test(c) ? c : null; };

// Ne garde que ce que le serveur utilise : la requête reste légère.
function allegerRelease(r, pistes = false) {
  const rg = r["release-group"] || {};
  return {
    id: r.id, title: r.title, date: r.date, country: r.country, score: r.score, barcode: r.barcode,
    "artist-credit": (r["artist-credit"] || []).map((c) => ({ name: c.name, joinphrase: c.joinphrase, artist: c.artist && { id: c.artist.id, name: c.artist.name } })),
    "release-group": { id: rg.id, title: rg.title, "first-release-date": rg["first-release-date"], "primary-type": rg["primary-type"], "secondary-types": rg["secondary-types"] },
    "label-info": (r["label-info"] || []).slice(0, 3).map((l) => ({ label: l.label && { name: l.label.name } })),
    genres: (r.genres || []).map((g) => ({ name: g.name })),
    "cover-art-archive": { front: !!(r["cover-art-archive"] && r["cover-art-archive"].front) },
    media: (r.media || []).map((m) => ({ format: m.format, title: m.title, tracks: pistes ? (m.tracks || []).map((t) => ({ number: t.number || String(t.position || ""), title: t.title, length: t.length })) : [] })),
  };
}

async function releasesMb({ codeBarres, q, artiste }) {
  const parties = [];
  if (codeBarres) parties.push("barcode:" + codeBarres);
  else if (q) parties.push("release:(" + lucene(q) + ")");
  if (artiste) parties.push("artist:(" + lucene(artiste) + ")");
  if (!parties.length) return [];
  const d = await mbNavigateur("release", { query: parties.join(" AND "), limit: "25" });
  return ((d && d.releases) || []).map((r) => allegerRelease(r));
}

// Même enchaînement que le serveur : code-barres, puis titre + artiste (sauf « Various Artists »), puis titre seul.
const artisteUtile = (a) => (a && !/^various artists$/i.test(a) ? a : "");
async function releasesDisque(lu) {
  let rel = [];
  const artiste = artisteUtile(lu.artiste);
  if (lu.codeBarres) rel = await releasesMb({ codeBarres: lu.codeBarres });
  if (!rel.length && (lu.titre || artiste)) rel = await releasesMb({ q: lu.titre || "", artiste });
  if (!rel.length && lu.titre && artiste) rel = await releasesMb({ q: lu.titre });
  return rel;
}

// Cherche plusieurs disques : MusicBrainz par le navigateur, puis le serveur trie et repère ce qui est déjà
// dans la CDthèque (un seul appel). Les disques que MusicBrainz ne trouve pas, ou quand il ne répond pas,
// sont cherchés sur Deezer par le serveur (un seul appel aussi). Renvoie [{ candidats, erreur }] dans l'ordre.
async function chercherDisques(lus, limite = 3, suivi = () => {}) {
  const res = lus.map(() => ({ candidats: [], erreur: null }));
  const groupes = [], index = [], pourDeezer = [];
  for (const [i, lu] of lus.entries()) {
    suivi(i);
    try {
      const rel = await releasesDisque(lu);
      if (rel.length) {
        groupes.push(rel);
        index.push(i);
      } else pourDeezer.push(i);
    } catch {
      pourDeezer.push(i);
    }
  }
  for (let k = 0; k < groupes.length; k += 20) {
    const { groupes: c } = await api("/musique-candidats", { methode: "POST", corps: { groupes: groupes.slice(k, k + 20), limite } });
    c.forEach((cands, j) => { res[index[k + j]].candidats = cands; });
  }
  for (let k = 0; k < pourDeezer.length; k += 20) {
    const paquet = pourDeezer.slice(k, k + 20);
    try {
      const { disques } = await api("/musique-deezer", { methode: "POST", corps: { disques: paquet.map((i) => lus[i]) } });
      disques.forEach((d, j) => { res[paquet[j]].candidats = d.candidats; res[paquet[j]].erreur = d.erreur; });
    } catch (e) {
      for (const i of paquet) res[i].erreur = e.message;
    }
  }
  return res;
}

// Élément d'import avec la fiche complète lue par le navigateur (sinon le serveur la relit lui-même).
async function elementImport(releaseId, support, extra = {}) {
  const e = { releaseId, support, ...extra };
  if (releaseId.startsWith("dz:")) return e; // fiche Deezer : lue par le serveur
  try {
    const r = await mbNavigateur("release/" + releaseId, { inc: "artist-credits labels recordings release-groups genres" });
    if (!r) return e;
    e.release = allegerRelease(r, true);
    const rg = r["release-group"];
    if (!(r.genres || []).length && rg && rg.id) {
      const g = await mbNavigateur("release-group/" + rg.id, { inc: "genres" }).catch(() => null);
      e.genresRg = ((g && g.genres) || []).map((x) => ({ name: x.name }));
    }
  } catch {
    delete e.release;
  }
  return e;
}

async function chercherCd() {
  const q = $("cd-titre").value.trim(), artiste = $("cd-artiste").value.trim();
  if (q.length < 2 && artiste.length < 2) return message("msg-cd", "Tape un titre, un artiste ou un code-barres.");
  const bouton = $("btn-chercher-cd");
  bouton.disabled = true;
  message("msg-cd", "Je cherche sur MusicBrainz…", true);
  lignesCd = [];
  dessinerLignesCd();
  try {
    const codeBarres = codeBarresTexte(q);
    const [res] = await chercherDisques([codeBarres ? { codeBarres } : { titre: q, artiste }], 8);
    if (res.erreur) return message("msg-cd", res.erreur);
    const r = { codeBarres, candidats: res.candidats };
    if (!r.candidats.length) return message("msg-cd", r.codeBarres ? "Ce code-barres n'est connu ni de MusicBrainz ni de Deezer. Essaie avec le titre et l'artiste." : "Rien trouvé. Vérifie l'orthographe ou essaie sans l'artiste.");
    message("msg-cd", "");
    $("cd-candidats").replaceChildren(...r.candidats.map(carteCandidatCd));
  } catch (e) {
    message("msg-cd", e.message);
  } finally {
    bouton.disabled = false;
  }
}

function carteCandidatCd(c) {
  const img = el("img", { alt: "", src: c.pochette, loading: "lazy" });
  img.addEventListener("error", () => img.replaceWith(el("div", { class: "sans-affiche", textContent: "🎵" })), { once: true });
  const infos = [c.annee, c.format, c.pays, c.label].filter(Boolean).join(" · ");
  const deja = c.dejaDansLaBase;
  const lieux = deja ? deja.exemplaires.map((x) => [x.support, x.emplacement].filter(Boolean).join(", ")).join(" ; ") : "";
  const etat = el("div", {});
  const bouton = el("button", { type: "button", class: "petit", textContent: "➕ Ajouter" });
  let confirmer = false;
  bouton.addEventListener("click", async () => {
    const support = $("cd-support").value;
    if (!confirmer && deja && deja.exemplaires.some((x) => x.support === support)) {
      confirmer = true;
      bouton.textContent = "Oui, c'est un 2e exemplaire";
      etat.replaceChildren(el("span", { class: "badge alerte", textContent: "Déjà en " + support + " : reclique pour confirmer" }));
      return;
    }
    bouton.disabled = true;
    try {
      const element = await elementImport(c.releaseId, support, { emplacement: $("cd-emplacement").value.trim(), doublon: confirmer });
      const { resultats: [r] } = await api("/musique-importer", { methode: "POST", corps: { elements: [element] } });
      if (r.statut === "erreur" || r.statut === "doublon") {
        etat.replaceChildren(el("span", { class: "badge alerte", textContent: r.message }));
        bouton.disabled = false;
        return;
      }
      etat.replaceChildren(el("span", { class: "badge ok", textContent: r.statut === "album_et_exemplaire" ? "Ajouté à la CDthèque ✓" : "Exemplaire ajouté ✓" }));
      bouton.hidden = true;
      catalogueMusique = null; // rechargé à l'affichage suivant
      chargerCatalogueMusique();
    } catch (e) {
      etat.replaceChildren(el("span", { class: "badge alerte", textContent: e.message }));
      bouton.disabled = false;
    }
  });
  return el("div", { class: "carte" }, img,
    el("div", { class: "corps" },
      el("div", { class: "reco-titre", textContent: c.titre }),
      el("div", { class: "lu", textContent: c.artistes }),
      infos ? el("div", { class: "lu", textContent: infos }) : null,
      el("div", {},
        c.type !== "Album" ? el("span", { class: "badge", textContent: c.type }) : null,
        deja ? el("span", { class: "badge alerte", textContent: "Déjà dans la CDthèque" + (lieux ? " (" + lieux + ")" : "") }) : el("span", { class: "badge ok", textContent: "Nouvel album" })),
      bouton, etat));
}

// Photo : code-barres lu par le téléphone quand il sait le faire (gratuit), sinon lecture par OpenAI.
async function codesBarresLocaux(fichier) {
  if (!("BarcodeDetector" in window)) return [];
  try {
    const formats = await BarcodeDetector.getSupportedFormats();
    const voulus = ["ean_13", "ean_8", "upc_a", "upc_e"].filter((f) => formats.includes(f));
    if (!voulus.length) return [];
    const bitmap = await createImageBitmap(fichier);
    const codes = await new BarcodeDetector({ formats: voulus }).detect(bitmap);
    bitmap.close();
    return [...new Set(codes.map((c) => c.rawValue).filter((v) => /^\d{8,14}$/.test(v)))];
  } catch {
    return [];
  }
}

// Résultats d'une photo : une ligne par disque lu, avec l'album choisi (coché) parmi les candidats.
// « Ajouter la sélection » lit chaque fiche sur MusicBrainz (1 par seconde), puis envoie par paquets de 10.
let lignesCd = [];
let numeroLigneCd = 0;

function nouvelleLigneCd(lu, candidats, extra = {}) {
  const ligne = { n: ++numeroLigneCd, lu, candidats, support: extra.support || null, note: extra.note || null, erreur: extra.erreur || null, choix: null, resultat: null };
  choisirParDefaut(ligne);
  return ligne;
}

function supportLigne(ligne) {
  return ligne.support || $("cd-support").value;
}

// Premier candidat coché, sauf s'il est déjà dans la CDthèque avec le même support.
function choisirParDefaut(ligne) {
  const c = ligne.candidats[0];
  const deja = c && c.dejaDansLaBase && c.dejaDansLaBase.exemplaires.some((x) => x.support === supportLigne(ligne));
  ligne.choix = c && !deja ? c.releaseId : null;
}

function libelleLu(lu) {
  return [lu.artiste, lu.titre].filter(Boolean).join(" — ") || (lu.codeBarres ? "Code-barres " + lu.codeBarres : "?");
}

async function reessayerLigne(ligne, bouton) {
  bouton.disabled = true;
  bouton.textContent = "Je cherche…";
  try {
    const [r] = await chercherDisques([ligne.lu]);
    ligne.candidats = r.candidats;
    ligne.erreur = r.erreur || (r.candidats.length ? null : "Toujours rien sur MusicBrainz ni Deezer : tape le titre plus haut.");
    choisirParDefaut(ligne);
  } catch (e) {
    ligne.erreur = e.message;
  }
  dessinerLignesCd();
}

function carteChoixCd(ligne, c) {
  const img = el("img", { alt: "", src: c.pochette, loading: "lazy" });
  img.addEventListener("error", () => img.replaceWith(el("div", { class: "sans-affiche", textContent: "🎵" })), { once: true });
  const infos = [c.annee, c.format, c.pays, c.label].filter(Boolean).join(" · ");
  const deja = c.dejaDansLaBase;
  const lieux = deja ? deja.exemplaires.map((x) => [x.support, x.emplacement].filter(Boolean).join(", ")).join(" ; ") : "";
  const id = "cd-" + ligne.n + "-" + c.releaseId;
  const coche = el("input", { type: "checkbox", id, checked: ligne.choix === c.releaseId, disabled: !!(ligne.resultat && ligne.resultat.ok) });
  coche.addEventListener("change", () => { ligne.choix = coche.checked ? c.releaseId : null; dessinerLignesCd(); });
  const choisi = ligne.choix === c.releaseId;
  return el("div", { class: "carte" + (choisi ? " choisie" : " ignore") }, img,
    el("div", { class: "corps" },
      el("div", { class: "reco-titre", textContent: c.titre }),
      el("div", { class: "lu", textContent: c.artistes }),
      infos ? el("div", { class: "lu", textContent: infos }) : null,
      el("div", {},
        c.type !== "Album" ? el("span", { class: "badge", textContent: c.type }) : null,
        deja ? el("span", { class: "badge alerte", textContent: "Déjà dans la CDthèque" + (lieux ? " (" + lieux + ")" : "") }) : el("span", { class: "badge ok", textContent: "Nouvel album" })),
      el("div", { class: "ligne" }, el("span", {}, coche, " ", el("label", { htmlFor: id, textContent: "À ajouter" })))));
}

function dessinerLignesCd() {
  const groupes = lignesCd.map((ligne) => {
    const enfants = [el("div", { class: "lu groupe-titre", textContent: "Lu : « " + libelleLu(ligne.lu) + " »" })];
    if (ligne.note) enfants.push(el("span", { class: "badge alerte", textContent: ligne.note }));
    if (ligne.resultat) enfants.push(el("span", { class: "badge " + (ligne.resultat.ok ? "ok" : "alerte"), textContent: ligne.resultat.texte }));
    if (ligne.candidats.length) {
      const support = el("select", { "aria-label": "Support" }, ...SUPPORTS_MUSIQUE.map((s) => el("option", { value: s, textContent: s })));
      support.value = supportLigne(ligne);
      support.addEventListener("change", () => { ligne.support = support.value; });
      enfants.push(support, ...ligne.candidats.map((c) => carteChoixCd(ligne, c)));
    } else {
      enfants.push(el("div", { class: "lu", textContent: ligne.erreur || "Aucun album trouvé sur MusicBrainz ni Deezer." }));
      const bouton = el("button", { type: "button", class: "petit secondaire", textContent: "🔁 Réessayer" });
      bouton.addEventListener("click", () => reessayerLigne(ligne, bouton));
      enfants.push(bouton);
    }
    return el("div", { class: "groupe-cd" }, ...enfants);
  });
  $("cd-candidats").replaceChildren(...groupes);
  const n = lignesCd.filter((l) => l.choix && !(l.resultat && l.resultat.ok)).length;
  $("btn-ajouter-cds").hidden = !lignesCd.length;
  $("btn-ajouter-cds").disabled = !n;
  $("btn-ajouter-cds").textContent = "Ajouter la sélection (" + n + ")";
}

$("btn-ajouter-cds").addEventListener("click", async () => {
  const aFaire = lignesCd.filter((l) => l.choix && !(l.resultat && l.resultat.ok));
  if (!aFaire.length) return;
  const bouton = $("btn-ajouter-cds");
  bouton.disabled = true;
  const emplacement = $("cd-emplacement").value.trim();
  let ajoutes = 0, echecs = 0;
  try {
    for (let i = 0; i < aFaire.length; i += 10) {
      const paquet = aFaire.slice(i, i + 10);
      try {
        const elements = [];
        for (const [k, l] of paquet.entries()) {
          message("msg-cd", "Je lis les fiches MusicBrainz… " + (i + k + 1) + " sur " + aFaire.length, true);
          elements.push(await elementImport(l.choix, supportLigne(l), { emplacement }));
        }
        message("msg-cd", "J'enregistre dans la CDthèque…", true);
        const { resultats } = await api("/musique-importer", { methode: "POST", corps: { elements } });
        resultats.forEach((r, k) => {
          const ok = r.statut === "album_et_exemplaire" || r.statut === "exemplaire";
          paquet[k].resultat = { ok, texte: ok ? "Ajouté ✓" : r.message || "Non ajouté" };
          ok ? ajoutes++ : echecs++;
        });
      } catch (e) {
        for (const l of paquet) l.resultat = { ok: false, texte: e.message };
        echecs += paquet.length;
      }
      dessinerLignesCd();
    }
  } finally {
    message("msg-cd", ajoutes + (ajoutes > 1 ? " CD ajoutés" : " CD ajouté") + (echecs ? ", " + echecs + " non ajouté(s) : regarde les badges orange." : "."), !echecs);
    dessinerLignesCd();
    if (ajoutes) chargerCatalogueMusique();
  }
});

async function photoCd(fichier) {
  if (!fichier) return;
  const bouton = $("btn-photo-cd");
  bouton.disabled = true;
  lignesCd = [];
  dessinerLignesCd();
  try {
    const codes = await codesBarresLocaux(fichier);
    if (codes.length) {
      message("msg-cd", "Code-barres lu par le téléphone, je cherche sur MusicBrainz…", true);
      const res = await chercherDisques(codes.slice(0, 20).map((code) => ({ codeBarres: code })));
      res.forEach((r, i) => { if (r.candidats.length) lignesCd.push(nouvelleLigneCd({ codeBarres: codes[i] }, r.candidats)); });
      if (lignesCd.length) {
        message("msg-cd", "");
        return dessinerLignesCd();
      }
    }
    message("msg-cd", (codes.length ? "Code-barres inconnu de MusicBrainz, " : "") + "je lis la photo… (20 secondes à 1 minute)", true);
    const r = await api("/musique-analyser-photo", { methode: "POST", corps: { image: await preparerPhoto(fichier), rechercher: false } });
    if (!r.disques.length) return message("msg-cd", "Je n'ai rien pu lire sur cette photo. Essaie plus près, ou tape le titre.");
    const jetons = r.jetons ? " (" + (r.jetons.entree + r.jetons.sortie) + " jetons)" : "";
    const trouves = await chercherDisques(r.disques.map((d) => d.lu), 3, (i) => message("msg-cd", r.disques.length + " disques lus" + jetons + ". Je cherche sur MusicBrainz… " + (i + 1) + " sur " + r.disques.length, true));
    r.disques.forEach((d, i) => Object.assign(d, trouves[i]));
    const nonTrouves = r.disques.filter((d) => !d.candidats.length).length;
    message("msg-cd", r.disques.length + (r.disques.length > 1 ? " disques lus" : " disque lu") + jetons + ". Décoche ce qui ne va pas, puis « Ajouter la sélection »." + (nonTrouves ? " " + nonTrouves + " à réessayer." : ""), true);
    lignesCd = r.disques.map((d) => nouvelleLigneCd(d.lu, d.candidats, {
      support: SUPPORTS_MUSIQUE.includes(d.support) ? d.support : null,
      erreur: d.erreur,
      note: d.confiance === "basse" && d.candidats.length ? "Lecture incertaine, vérifie" : null,
    }));
    dessinerLignesCd();
  } catch (e) {
    message("msg-cd", e.message);
  } finally {
    bouton.disabled = false;
    $("photo-cd").value = "";
    $("camera-cd").value = "";
  }
}

$("btn-photo-cd").addEventListener("click", () => $("camera-cd").click());
$("camera-cd").addEventListener("change", () => photoCd($("camera-cd").files[0]));
$("photo-cd").addEventListener("change", () => photoCd($("photo-cd").files[0]));
$("btn-chercher-cd").addEventListener("click", chercherCd);
for (const id of ["cd-titre", "cd-artiste"]) $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); chercherCd(); } });

(async () => {
  if (!localStorage.getItem(CLE_JETON)) return afficherConnexion();
  try {
    afficherApp((await api("/session")).membre);
  } catch {
    if (!membreConnecte && $("ecran-connexion").hidden) afficherConnexion();
  }
})();

// ---------- Application installable (PWA) ----------
// Le service worker ne met en cache que les fichiers du site, jamais l'API ni Google (voir sw.js).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => {
      // Une app installée peut rester ouverte des jours : on vérifie les mises à jour à chaque retour.
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
    }).catch(() => {});
  });
}
