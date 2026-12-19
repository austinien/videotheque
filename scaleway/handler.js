// Ma Vidéothèque — passerelle Scaleway Functions (V2, authentifiée)
// Runtime Node (ESM), handler : handler.handle — aucune dépendance npm.
//
// Variables d'environnement (non secrètes) :
//   ALLOWED_ORIGIN      ex. https://austinien.github.io (sans / final)
//   GOOGLE_CLIENT_ID    ID client OAuth Web (public)
//   AIRTABLE_BASE_ID    ex. appXXXXXXXXXXXXXX
//   SESSION_JOURS       durée de session, défaut 30
//   RECO_QUOTA_JOUR     recommandations par membre et par jour, défaut 20
//   RECO_QUOTA_TOTAL    recommandations par jour pour toute la famille, défaut 60
// Secrets :
//   SESSION_SECRET      >= 32 caractères aléatoires (signature des jetons)
//   PIN_PEPPER          >= 32 caractères aléatoires (mélangé au PIN avant scrypt)
//   AIRTABLE_TOKEN      jeton personnel Airtable limité à la base
//   MAKE_RECOMMANDATION_URL

import crypto from "node:crypto";

export { handle };

// ---------- Réglages ----------
const PIN_MIN = 6;
const PIN_MAX = 12;
const ECHECS_MAX_COMPTE = 5; // essais PIN ratés avant blocage du compte
const BLOCAGE_MINUTES = 15;
const ECHECS_MAX_IP = 20; // connexions ratées par IP et par heure
const DEMANDE_MAX = 500;
const TABLE_ACCES = "ACCES";
const TABLE_COMPTEURS = "COMPTEURS";
const F = {
  // noms des champs Airtable (table ACCES)
  identifiant: "Identifiant",
  prenom: "Prénom",
  actif: "Actif",
  admin: "Admin",
  hashPin: "Hash PIN",
  email: "Email Google",
  sub: "Google sub",
  version: "Version session",
  echecs: "Échecs PIN",
  bloque: "Bloqué jusqu'à",
  // table COMPTEURS
  cle: "Clé",
  nombre: "Nombre",
  debut: "Début",
};

const env = (k, d) => (process.env[k] !== undefined && process.env[k] !== "" ? process.env[k] : d);

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

// ---------- Point d'entrée ----------
async function handle(event) {
  const headers = normaliserEntetes(event.headers);
  const origin = headers["origin"];
  const allowed = env("ALLOWED_ORIGIN", "");
  const cors = {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
  const json = (status, data) => ({
    statusCode: status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify(data),
  });

  // Un navigateur d'un autre site est refusé (ce n'est pas une authentification,
  // juste une couche en plus : l'authentification est vérifiée plus bas).
  if (origin && origin !== allowed) return json(403, { erreur: "Origine non autorisée" });
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: cors, body: "" };

  try {
    verifierConfiguration();
    const route = (event.path || "/").replace(/\/+$/, "").split("/").pop();
    const methode = event.httpMethod;
    const ip = ipClient(headers);

    if (route === "membres" && methode === "GET") return json(200, await listerMembres());
    if (route === "connexion-pin" && methode === "POST") return json(200, await connexionPin(lireCorps(event), ip));
    if (route === "connexion-google" && methode === "POST") return json(200, await connexionGoogle(lireCorps(event), ip));

    // ----- Routes protégées : le membre vient TOUJOURS de la session -----
    const session = await verifierSession(headers["authorization"]);
    if (route === "session" && methode === "GET") return json(200, { membre: profilPublic(session.acces) });
    if (route === "deconnexion" && methode === "POST") return json(200, await deconnexion(session, lireCorps(event)));
    if (route === "recommandation" && methode === "POST") {
      const texte = await recommander(session, lireCorps(event));
      return {
        statusCode: 200,
        headers: { ...cors, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
        body: texte,
      };
    }
    if (route === "definir-pin" && methode === "POST") return json(200, await definirPin(session, lireCorps(event)));

    return json(404, { erreur: "Route inconnue" });
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { erreur: e.message, ...(e.extra || {}) });
    console.error("Erreur passerelle :", e && e.message); // jamais d'URL ni de secret dans les logs
    return json(500, { erreur: "Erreur de la passerelle" });
  }
}

function verifierConfiguration() {
  const manquants = ["ALLOWED_ORIGIN", "AIRTABLE_BASE_ID", "AIRTABLE_TOKEN", "SESSION_SECRET", "PIN_PEPPER"].filter(
    (k) => !env(k)
  );
  if (manquants.length) {
    console.error("Configuration incomplète :", manquants.join(", "));
    throw new HttpError(500, "Passerelle mal configurée");
  }
  if (env("SESSION_SECRET").length < 32 || env("PIN_PEPPER").length < 32) {
    console.error("SESSION_SECRET et PIN_PEPPER doivent faire au moins 32 caractères");
    throw new HttpError(500, "Passerelle mal configurée");
  }
}

// ---------- Entrées ----------
function normaliserEntetes(h) {
  const out = {};
  for (const [k, v] of Object.entries(h || {})) out[k.toLowerCase()] = Array.isArray(v) ? v[0] : v;
  return out;
}

function ipClient(headers) {
  const xff = headers["x-forwarded-for"] || "";
  return xff.split(",")[0].trim() || "inconnue";
}

function lireCorps(event) {
  let brut = event.body || "";
  if (event.isBase64Encoded) brut = Buffer.from(brut, "base64").toString("utf8");
  if (brut.length > 4096) throw new HttpError(413, "Requête trop volumineuse");
  if (!brut) return {};
  try {
    const obj = JSON.parse(brut);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error();
    return obj;
  } catch {
    throw new HttpError(400, "JSON invalide");
  }
}

const RE_ID = /^[a-z0-9-]{1,40}$/;
function validerIdentifiant(v) {
  if (typeof v !== "string" || !RE_ID.test(v)) throw new HttpError(400, "Membre invalide");
  return v;
}
function validerPin(v) {
  if (typeof v !== "string" || !new RegExp(`^\\d{${PIN_MIN},${PIN_MAX}}$`).test(v))
    throw new HttpError(400, `Le PIN doit contenir ${PIN_MIN} à ${PIN_MAX} chiffres`);
  return v;
}

// ---------- Airtable ----------
async function airtable(method, chemin, corps) {
  const url = `https://api.airtable.com/v0/${encodeURIComponent(env("AIRTABLE_BASE_ID"))}/${chemin}`;
  const r = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${env("AIRTABLE_TOKEN")}`, "Content-Type": "application/json" },
    body: corps ? JSON.stringify(corps) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) {
    console.error("Airtable", method, chemin.split("?")[0], r.status);
    throw new Error("Airtable " + r.status);
  }
  return r.json();
}

// Échappe une valeur pour une formule Airtable entre guillemets doubles.
function chaineFormule(v) {
  return '"' + String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

async function chercher(table, formule, max = 1) {
  const q = new URLSearchParams({ filterByFormula: formule, maxRecords: String(max) });
  const data = await airtable("GET", `${encodeURIComponent(table)}?${q}`);
  return data.records || [];
}

async function modifier(table, id, fields) {
  return airtable("PATCH", `${encodeURIComponent(table)}/${encodeURIComponent(id)}`, { fields, typecast: true });
}

async function creer(table, fields) {
  return airtable("POST", encodeURIComponent(table), { fields, typecast: true });
}

const texteChamp = (v) => (Array.isArray(v) ? String(v[0] ?? "") : v == null ? "" : String(v));

function profilPublic(rec) {
  const f = rec.fields;
  return { id: f[F.identifiant], prenom: texteChamp(f[F.prenom]), admin: !!f[F.admin] };
}

async function accesParIdentifiant(id) {
  const [rec] = await chercher(TABLE_ACCES, `{${F.identifiant}}=${chaineFormule(id)}`);
  return rec || null;
}

// ---------- /membres ----------
// Seulement les prénoms des comptes actifs qui ont un PIN (pour l'écran de connexion).
async function listerMembres() {
  const recs = await chercher(TABLE_ACCES, `AND({${F.actif}}, {${F.hashPin}}!="")`, 50);
  return recs.map((r) => ({ id: r.fields[F.identifiant], prenom: texteChamp(r.fields[F.prenom]) }));
}

// ---------- PIN (scrypt + poivre) ----------
const SCRYPT = { N: 16384, r: 8, p: 1, len: 32 };

function scryptAsync(secret, sel, p) {
  return new Promise((ok, ko) =>
    crypto.scrypt(secret, sel, p.len, { N: p.N, r: p.r, p: p.p, maxmem: 64 * 1024 * 1024 }, (e, k) =>
      e ? ko(e) : ok(k)
    )
  );
}

function poivrer(pin) {
  return crypto.createHmac("sha256", env("PIN_PEPPER")).update(pin).digest();
}

async function hacherPin(pin) {
  const sel = crypto.randomBytes(16);
  const k = await scryptAsync(poivrer(pin), sel, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${sel.toString("base64")}$${k.toString("base64")}`;
}

async function verifierPin(pin, stocke) {
  const parts = String(stocke || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") {
    await hacherPin(pin); // temps constant approximatif
    return false;
  }
  const p = { N: +parts[1], r: +parts[2], p: +parts[3], len: 32 };
  const attendu = Buffer.from(parts[5], "base64");
  p.len = attendu.length;
  const k = await scryptAsync(poivrer(pin), Buffer.from(parts[4], "base64"), p);
  return k.length === attendu.length && crypto.timingSafeEqual(k, attendu);
}

// ---------- Compteurs (limitation d'essais, quotas) ----------
const hacherCle = (s) => crypto.createHmac("sha256", env("SESSION_SECRET")).update(s).digest("hex").slice(0, 32);

// Lit un compteur sur une fenêtre glissante simple ; renvoie {rec, nombre}.
async function lireCompteur(cle, fenetreMs) {
  const [rec] = await chercher(TABLE_COMPTEURS, `{${F.cle}}=${chaineFormule(cle)}`);
  if (!rec) return { rec: null, nombre: 0 };
  const debut = Date.parse(rec.fields[F.debut] || 0);
  const expire = !debut || Date.now() - debut > fenetreMs;
  return { rec, nombre: expire ? 0 : Number(rec.fields[F.nombre] || 0), expire };
}

async function incrementerCompteur(cle, etat) {
  const maintenant = new Date().toISOString();
  if (!etat.rec) return creer(TABLE_COMPTEURS, { [F.cle]: cle, [F.nombre]: 1, [F.debut]: maintenant });
  if (etat.expire) return modifier(TABLE_COMPTEURS, etat.rec.id, { [F.nombre]: 1, [F.debut]: maintenant });
  return modifier(TABLE_COMPTEURS, etat.rec.id, { [F.nombre]: etat.nombre + 1 });
}

const HEURE = 3600 * 1000;
async function verifierIp(ip) {
  const cle = "ip:" + hacherCle(ip);
  const etat = await lireCompteur(cle, HEURE);
  if (etat.nombre >= ECHECS_MAX_IP) throw new HttpError(429, "Trop de tentatives, réessaie plus tard");
  return { cle, etat };
}
async function echecIp(ctx) {
  await incrementerCompteur(ctx.cle, ctx.etat);
}

// ---------- Sessions (jeton signé HMAC) ----------
const b64url = (buf) => Buffer.from(buf).toString("base64url");

function signer(payload) {
  const corps = b64url(JSON.stringify(payload));
  const sig = crypto.createHmac("sha256", env("SESSION_SECRET")).update(corps).digest("base64url");
  return `${corps}.${sig}`;
}

async function creerSession(rec) {
  const jours = Number(env("SESSION_JOURS", 30));
  const now = Math.floor(Date.now() / 1000);
  const exp = now + Math.round(jours * 86400);
  const jeton = signer({ r: rec.id, v: Number(rec.fields[F.version] || 0), iat: now, exp });
  return { jeton, expire: new Date(exp * 1000).toISOString(), membre: profilPublic(rec) };
}

async function verifierSession(authorization) {
  const m = /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(authorization || "");
  if (!m) throw new HttpError(401, "Connexion requise");
  const attendu = crypto.createHmac("sha256", env("SESSION_SECRET")).update(m[1]).digest();
  const recu = Buffer.from(m[2], "base64url");
  if (recu.length !== attendu.length || !crypto.timingSafeEqual(recu, attendu))
    throw new HttpError(401, "Session invalide");
  let p;
  try {
    p = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
  } catch {
    throw new HttpError(401, "Session invalide");
  }
  if (!p.exp || p.exp < Date.now() / 1000) throw new HttpError(401, "Session expirée");
  if (typeof p.r !== "string" || !/^rec[A-Za-z0-9]{14}$/.test(p.r)) throw new HttpError(401, "Session invalide");
  let acces;
  try {
    acces = await airtable("GET", `${encodeURIComponent(TABLE_ACCES)}/${p.r}`);
  } catch (e) {
    if (String(e.message).includes("404")) throw new HttpError(401, "Session invalide");
    throw e;
  }
  if (!acces.fields[F.actif]) throw new HttpError(401, "Compte désactivé");
  if (Number(acces.fields[F.version] || 0) !== p.v) throw new HttpError(401, "Session révoquée");
  return { acces, payload: p };
}

async function deconnexion(session, corps) {
  // Côté navigateur, la déconnexion simple consiste à oublier le jeton.
  // { partout: true } révoque toutes les sessions du membre sur tous les appareils.
  if (corps.partout === true) {
    await modifier(TABLE_ACCES, session.acces.id, { [F.version]: Number(session.acces.fields[F.version] || 0) + 1 });
  }
  return { ok: true };
}

// ---------- Connexion PIN ----------
async function connexionPin(corps, ip) {
  const id = validerIdentifiant(corps.membre);
  const pin = validerPin(corps.pin);
  const ctxIp = await verifierIp(ip);

  const rec = await accesParIdentifiant(id);
  if (!rec || !rec.fields[F.actif] || !rec.fields[F.hashPin]) {
    await hacherPin(pin); // même durée de réponse qu'un vrai essai
    await echecIp(ctxIp);
    throw new HttpError(401, "Profil ou PIN incorrect");
  }
  const bloque = Date.parse(rec.fields[F.bloque] || 0);
  if (bloque && bloque > Date.now()) {
    const minutes = Math.ceil((bloque - Date.now()) / 60000);
    throw new HttpError(429, `Trop d'essais. Réessaie dans ${minutes} min.`, { reessayerDansMinutes: minutes });
  }

  if (!(await verifierPin(pin, rec.fields[F.hashPin]))) {
    const echecs = Number(rec.fields[F.echecs] || 0) + 1;
    const maj = { [F.echecs]: echecs };
    if (echecs >= ECHECS_MAX_COMPTE) {
      maj[F.echecs] = 0;
      maj[F.bloque] = new Date(Date.now() + BLOCAGE_MINUTES * 60000).toISOString();
    }
    await modifier(TABLE_ACCES, rec.id, maj);
    await echecIp(ctxIp);
    throw new HttpError(401, "Profil ou PIN incorrect");
  }

  if (rec.fields[F.echecs]) await modifier(TABLE_ACCES, rec.id, { [F.echecs]: 0 });
  return creerSession(rec);
}

// ---------- Connexion Google ----------
let cacheCles = { cles: null, expire: 0 };

async function clesGoogle(forcer = false) {
  if (!forcer && cacheCles.cles && cacheCles.expire > Date.now()) return cacheCles.cles;
  const r = await fetch("https://www.googleapis.com/oauth2/v3/certs", { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error("Google certs " + r.status);
  const maxAge = Number((/max-age=(\d+)/.exec(r.headers.get("cache-control") || "") || [])[1] || 3600);
  const { keys } = await r.json();
  cacheCles = { cles: keys, expire: Date.now() + Math.min(maxAge, 86400) * 1000 };
  return keys;
}

async function verifierJetonGoogle(idToken) {
  if (typeof idToken !== "string" || idToken.length > 4096) throw new HttpError(400, "Jeton Google invalide");
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new HttpError(401, "Jeton Google invalide");
  let entete, charge;
  try {
    entete = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    charge = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw new HttpError(401, "Jeton Google invalide");
  }
  if (entete.alg !== "RS256" || typeof entete.kid !== "string") throw new HttpError(401, "Jeton Google invalide");

  let jwk = (await clesGoogle()).find((k) => k.kid === entete.kid);
  if (!jwk) jwk = (await clesGoogle(true)).find((k) => k.kid === entete.kid); // rotation des clés
  if (!jwk) throw new HttpError(401, "Jeton Google invalide");

  const cle = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const ok = crypto.verify(
    "RSA-SHA256",
    Buffer.from(`${parts[0]}.${parts[1]}`),
    cle,
    Buffer.from(parts[2], "base64url")
  );
  if (!ok) throw new HttpError(401, "Jeton Google invalide");

  const now = Date.now() / 1000;
  const marge = 60;
  if (!["accounts.google.com", "https://accounts.google.com"].includes(charge.iss))
    throw new HttpError(401, "Jeton Google invalide");
  if (charge.aud !== env("GOOGLE_CLIENT_ID")) throw new HttpError(401, "Jeton Google invalide");
  if (typeof charge.exp !== "number" || charge.exp + marge < now) throw new HttpError(401, "Jeton Google expiré");
  if (typeof charge.iat === "number" && charge.iat - marge > now) throw new HttpError(401, "Jeton Google invalide");
  if (charge.email_verified !== true && charge.email_verified !== "true")
    throw new HttpError(401, "Adresse Google non vérifiée");
  if (typeof charge.sub !== "string" || !/^[0-9A-Za-z_-]{1,255}$/.test(charge.sub))
    throw new HttpError(401, "Jeton Google invalide");
  if (typeof charge.email !== "string") throw new HttpError(401, "Jeton Google invalide");
  return { sub: charge.sub, email: charge.email.toLowerCase() };
}

async function connexionGoogle(corps, ip) {
  if (!env("GOOGLE_CLIENT_ID")) throw new HttpError(503, "Connexion Google non configurée");
  const ctxIp = await verifierIp(ip);
  let g;
  try {
    g = await verifierJetonGoogle(corps.credential);
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) await echecIp(ctxIp);
    throw e;
  }

  // 1) compte déjà associé à ce sub Google
  let [rec] = await chercher(TABLE_ACCES, `{${F.sub}}=${chaineFormule(g.sub)}`);
  // 2) sinon première connexion : email autorisé, pas encore associé → on associe le sub
  if (!rec) {
    const [parEmail] = await chercher(
      TABLE_ACCES,
      `AND(LOWER({${F.email}})=${chaineFormule(g.email)}, {${F.sub}}="")`
    );
    if (parEmail && parEmail.fields[F.actif]) {
      await modifier(TABLE_ACCES, parEmail.id, { [F.sub]: g.sub });
      parEmail.fields[F.sub] = g.sub;
      rec = parEmail;
    }
  }
  if (!rec || !rec.fields[F.actif]) {
    await echecIp(ctxIp);
    throw new HttpError(403, "Ce compte Google n'est pas autorisé");
  }
  return creerSession(rec);
}

// ---------- Définir / changer un PIN ----------
// Un membre change son propre PIN ; un admin peut définir le PIN d'un autre membre.
async function definirPin(session, corps) {
  const pin = validerPin(corps.pin);
  if (/^(\d)\1+$/.test(pin) || "0123456789012".includes(pin) || "9876543210987".includes(pin))
    throw new HttpError(400, "PIN trop simple (évite 111111 ou 123456)");
  let cible = session.acces;
  if (corps.membre !== undefined && corps.membre !== cible.fields[F.identifiant]) {
    if (!session.acces.fields[F.admin]) throw new HttpError(403, "Réservé à l'administrateur");
    cible = await accesParIdentifiant(validerIdentifiant(corps.membre));
    if (!cible) throw new HttpError(404, "Membre inconnu");
  }
  await modifier(TABLE_ACCES, cible.id, {
    [F.hashPin]: await hacherPin(pin),
    [F.echecs]: 0,
    [F.bloque]: null,
  });
  return { ok: true, membre: profilPublic(cible) };
}

// ---------- Recommandation ----------
async function recommander(session, corps) {
  const demande = typeof corps.demande === "string" ? corps.demande.trim() : "";
  if (demande.length < 3 || demande.length > DEMANDE_MAX)
    throw new HttpError(400, `La demande doit faire entre 3 et ${DEMANDE_MAX} caractères`);
  if (!env("MAKE_RECOMMANDATION_URL")) throw new HttpError(503, "Recommandations non configurées");

  const jour = new Date().toISOString().slice(0, 10);
  const id = session.acces.fields[F.identifiant];
  const quotaMembre = Number(env("RECO_QUOTA_JOUR", 20));
  const quotaTotal = Number(env("RECO_QUOTA_TOTAL", 60));
  const JOUR = 24 * HEURE;
  const [cMembre, cTotal] = await Promise.all([
    lireCompteur(`reco:${id}:${jour}`, JOUR),
    lireCompteur(`reco:total:${jour}`, JOUR),
  ]);
  if (cMembre.nombre >= quotaMembre) throw new HttpError(429, "Quota de recommandations du jour atteint");
  if (cTotal.nombre >= quotaTotal) throw new HttpError(429, "Quota familial du jour atteint");
  await Promise.all([
    incrementerCompteur(`reco:${id}:${jour}`, cMembre),
    incrementerCompteur(`reco:total:${jour}`, cTotal),
  ]);

  // Le scénario Make existant attend `membre` = prénom (champ principal de MEMBRES).
  // Il vient de la session, jamais du navigateur.
  const url = new URL(env("MAKE_RECOMMANDATION_URL"));
  url.searchParams.set("membre", texteChamp(session.acces.fields[F.prenom]));
  url.searchParams.set("demande", demande);
  const r = await fetch(url, { signal: AbortSignal.timeout(40000) });
  if (!r.ok) {
    console.error("Make recommandation", r.status);
    throw new HttpError(502, "La vidéothèque n'a pas répondu");
  }
  return r.text();
}

// Exporté pour les tests uniquement.
export const _interne = { hacherPin, verifierPin, signer, chaineFormule, verifierJetonGoogle, cacheCles: () => cacheCles };
