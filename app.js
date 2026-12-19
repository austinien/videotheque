// Ma Vidéothèque — interface (GitHub Pages)
// Aucun secret ici : ce fichier est public. L'ID client Google n'est pas un secret.
"use strict";

const API = "https://videothequerposdf5o-videotheque-api.functions.fnc.fr-par.scw.cloud";
const GOOGLE_CLIENT_ID = "954999876781-rqpp07n2mmjb1l65ri3f0sp9fpe6pvpk.apps.googleusercontent.com"; // public, pas un secret

const $ = (id) => document.getElementById(id);
const CLE_JETON = "videotheque.jeton";
const CLE_PROFIL = "videotheque.profil";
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
  if (r.status === 401 && jeton && chemin !== "/connexion-pin") {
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
  chargerProfils();
  initialiserGoogle();
}

function afficherApp(membre) {
  membreConnecte = membre;
  $("ecran-connexion").hidden = true;
  $("ecran-app").hidden = false;
  $("bonjour").textContent = "Connecté·e en tant que " + membre.prenom;
  $("bloc-admin").hidden = !membre.admin;
  if (membre.admin) chargerMembresAdmin();
}

function deconnecterLocalement(texte) {
  localStorage.removeItem(CLE_JETON);
  membreConnecte = null;
  $("resultat").textContent = "";
  afficherConnexion();
  message("msg-connexion", texte);
}

function sessionOuverte(reponse) {
  localStorage.setItem(CLE_JETON, reponse.jeton);
  localStorage.setItem(CLE_PROFIL, reponse.membre.id);
  $("pin").value = "";
  message("msg-connexion", "");
  afficherApp(reponse.membre);
}

// ---------- Connexion PIN ----------
async function chargerProfils() {
  const select = $("profil");
  try {
    const membres = await api("/membres");
    select.replaceChildren();
    membres.forEach((m) => select.appendChild(new Option(m.prenom, m.id)));
    const sauve = localStorage.getItem(CLE_PROFIL);
    if (membres.some((m) => m.id === sauve)) select.value = sauve;
  } catch (e) {
    select.replaceChildren(new Option("Impossible de charger les profils", ""));
  }
}

$("btn-pin").addEventListener("click", async () => {
  const pin = $("pin").value.trim();
  if (!/^\d{6,12}$/.test(pin)) return message("msg-connexion", "Le PIN fait au moins 6 chiffres.");
  $("btn-pin").disabled = true;
  try {
    sessionOuverte(await api("/connexion-pin", { methode: "POST", corps: { membre: $("profil").value, pin } }));
  } catch (e) {
    message("msg-connexion", e.message);
  } finally {
    $("btn-pin").disabled = false;
  }
});
$("pin").addEventListener("keydown", (e) => { if (e.key === "Enter") $("btn-pin").click(); });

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
    google.accounts.id.renderButton($("google"), { theme: "filled_black", size: "large", text: "continue_with", locale: "fr" });
    $("bloc-google").hidden = false;
    googlePret = true;
  };
  document.head.appendChild(s);
}

// ---------- Recommandation ----------
$("chercher").addEventListener("click", async () => {
  const texte = $("demande").value.trim();
  if (texte.length < 3) {
    $("resultat").textContent = "Dis-moi d'abord ce que tu as envie de regarder 🙂";
    return;
  }
  $("resultat").textContent = "";
  $("chargement").hidden = false;
  $("chercher").disabled = true;
  try {
    $("resultat").textContent = await api("/recommandation", { methode: "POST", corps: { demande: texte } });
  } catch (e) {
    $("resultat").textContent = e.message || "Impossible de contacter la vidéothèque.";
  } finally {
    $("chargement").hidden = true;
    $("chercher").disabled = false;
  }
});

// ---------- Compte ----------
async function enregistrerPin(champ, membre) {
  const pin = $(champ).value.trim();
  if (!/^\d{6,12}$/.test(pin)) return message("msg-compte", "Le PIN doit faire 6 à 12 chiffres.");
  try {
    const r = await api("/definir-pin", { methode: "POST", corps: membre ? { pin, membre } : { pin } });
    $(champ).value = "";
    message("msg-compte", "PIN enregistré pour " + r.membre.prenom + ".", true);
  } catch (e) {
    message("msg-compte", e.message);
  }
}
$("btn-mon-pin").addEventListener("click", () => enregistrerPin("nouveau-pin"));
$("btn-admin-pin").addEventListener("click", () => enregistrerPin("admin-pin", $("admin-membre").value.trim().toLowerCase()));

async function chargerMembresAdmin() {
  // Suggestions : membres ayant déjà un PIN. Pour un nouveau membre, saisir l'identifiant de la table ACCES.
  try {
    const membres = await api("/membres");
    $("liste-membres").replaceChildren(...membres.map((m) => new Option(m.prenom, m.id)));
  } catch {}
}

$("btn-deconnexion").addEventListener("click", () => deconnecterLocalement(""));
$("btn-deconnexion-partout").addEventListener("click", async () => {
  try {
    await api("/deconnexion", { methode: "POST", corps: { partout: true } });
  } catch {}
  deconnecterLocalement("Tous tes appareils ont été déconnectés.");
});

// ---------- Démarrage ----------
(async () => {
  if (!localStorage.getItem(CLE_JETON)) return afficherConnexion();
  try {
    afficherApp((await api("/session")).membre);
  } catch {
    if (!membreConnecte && $("ecran-connexion").hidden) afficherConnexion();
  }
})();
