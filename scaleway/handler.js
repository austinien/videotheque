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
//   PHOTOS_QUOTA_JOUR   photos analysées par jour (toute la famille), défaut 30
//   OPENAI_MODELE_VISION  modèle qui lit les photos, défaut gpt-6.1-terra
//   OPENAI_EFFORT_VISION  réflexion de l'IA pour lire une photo : low, medium… (défaut : réglage du modèle)
//   OPENAI_MODELE_TEXTE   modèle des tags / résumés à l'import, défaut gpt-6-luna
//   OPENAI_MODELE_RECO    modèle des recommandations, défaut = OPENAI_MODELE_TEXTE
//   OPENAI_EFFORT_RECO    réflexion de l'IA avant de recommander : none, low, medium… défaut low (medium est bien plus lent)
//   RECO_MOTEUR         « make » pour revenir à l'ancien scénario Make (défaut : la fonction elle-même)
//   STOCKAGE            « neon » pour lire et écrire les films dans Neon (défaut : Airtable). Voir docs/neon.md
// Secrets :
//   NEON_DATABASE_URL   adresse de connexion Neon (postgresql://…), utilisée par la copie et par STOCKAGE=neon
//   SESSION_SECRET      >= 32 caractères aléatoires (signature des jetons)
//   AIRTABLE_TOKEN      jeton personnel Airtable limité à la base
//   MAKE_RECOMMANDATION_URL  (seulement si RECO_MOTEUR=make ou sans OPENAI_API_KEY)
//   OPENAI_API_KEY      clé OpenAI restreinte (Responses), pour l'import des photos
//   TMDB_TOKEN          jeton de lecture TMDb (v4 « API Read Access Token »)
//   OMDB_API_KEY        clé OMDb (gratuite, 1000 appels/jour) pour les notes IMDb et Metacritic
// CDthèque (aucun secret : MusicBrainz est public et sans clé) :
//   MUSICBRAINZ_UA      User-Agent envoyé à MusicBrainz (obligatoire chez eux), défaut « MaVideotheque/1.0 (+dépôt GitHub) »

import crypto from "node:crypto";

export { handle };

// ---------- Réglages ----------
const ECHECS_MAX_IP = 20; // connexions Google refusées par IP et par heure
const DEMANDE_MAX = 500;
const TABLE_ACCES = "ACCES";
const TABLE_COMPTEURS = "COMPTEURS";
const F = {
  // noms des champs Airtable (table ACCES)
  identifiant: "Identifiant",
  prenom: "Prénom",
  actif: "Actif",
  admin: "Admin",
  email: "Email Google",
  sub: "Google sub",
  version: "Version session",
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

    if (route === "connexion-google" && methode === "POST") return json(200, await connexionGoogle(lireCorps(event), ip));

    // ----- Routes protégées : le membre vient TOUJOURS de la session -----
    const session = await verifierSession(headers["authorization"]);
    if (route === "session" && methode === "GET") return json(200, { membre: { ...profilPublic(session.acces), ...(copieNeonPossible(session) ? { copieNeon: true } : {}) } });
    if (route === "copier-vers-neon" && methode === "POST") return json(200, await copierVersNeon(session, lireCorps(event)));
    if (route === "deconnexion" && methode === "POST") return json(200, await deconnexion(session, lireCorps(event)));
    if (route === "recommandation" && methode === "POST") {
      const reco = await recommander(session, lireCorps(event));
      // Ancien moteur Make : texte brut, renvoyé tel quel.
      if (reco.texte !== undefined)
        return { statusCode: 200, headers: { ...cors, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body: reco.texte };
      return json(200, reco);
    }
    if (route === "analyser-photo" && methode === "POST")
      return json(200, await analyserPhoto(session, lireCorps(event, PHOTO_CORPS_MAX)));
    if (route === "chercher-tmdb" && methode === "POST") return json(200, await chercherTmdb(session, lireCorps(event)));
    if (route === "importer" && methode === "POST") return json(200, await importer(session, lireCorps(event, 32768)));
    if (route === "avis" && methode === "POST") return json(200, await enregistrerAvis(session, lireCorps(event)));
    if (route === "completer-fiches" && methode === "POST") return json(200, await completerFiches(session, lireCorps(event)));
    if (route === "notes-imdb" && methode === "POST") return json(200, await mettreAJourNotes(session));
    if (route === "foyers" && methode === "GET") return json(200, await foyersPourInterface(session));
    if (route === "foyers" && methode === "POST") return json(200, await enregistrerFoyer(session, lireCorps(event)));
    if (route === "chercher-film" && methode === "POST") return json(200, await chercherFilm(session, lireCorps(event)));
    // CDthèque
    if (route === "musique-catalogue" && methode === "GET") return json(200, await catalogueMusique());
    if (route === "musique-chercher" && methode === "POST") return json(200, await chercherCd(session, lireCorps(event)));
    if (route === "musique-deezer" && methode === "POST") return json(200, await chercherDeezer(session, lireCorps(event, 16384)));
    if (route === "musique-candidats" && methode === "POST") return json(200, await candidatsDepuisNavigateur(session, lireCorps(event, MB_CORPS_MAX)));
    if (route === "musique-analyser-photo" && methode === "POST")
      return json(200, await analyserPhotoCd(session, lireCorps(event, PHOTO_CORPS_MAX)));
    if (route === "musique-importer" && methode === "POST") return json(200, await importerCd(session, lireCorps(event, MB_CORPS_MAX)));

    return json(404, { erreur: "Route inconnue" });
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { erreur: e.message, ...(e.extra || {}) });
    console.error("Erreur passerelle :", e && e.message); // jamais d'URL ni de secret dans les logs
    return json(500, { erreur: "Erreur de la passerelle" });
  }
}

function verifierConfiguration() {
  const manquants = ["ALLOWED_ORIGIN", "AIRTABLE_BASE_ID", "AIRTABLE_TOKEN", "SESSION_SECRET", ...(surNeon() ? ["NEON_DATABASE_URL"] : [])].filter((k) => !env(k));
  if (manquants.length) {
    console.error("Configuration incomplète :", manquants.join(", "));
    throw new HttpError(500, "Passerelle mal configurée");
  }
  if (env("SESSION_SECRET").length < 32) {
    console.error("SESSION_SECRET doit faire au moins 32 caractères");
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

function lireCorps(event, max = 4096) {
  let brut = event.body || "";
  if (event.isBase64Encoded) brut = Buffer.from(brut, "base64").toString("utf8");
  if (brut.length > max) throw new HttpError(413, "Requête trop volumineuse");
  if (!brut) return {};
  try {
    const obj = JSON.parse(brut);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error();
    return obj;
  } catch {
    throw new HttpError(400, "JSON invalide");
  }
}

// ---------- Airtable ----------
// Offre gratuite : 1 000 appels API par mois pour tout l'espace de travail. Chaque appel compte :
// on regroupe les créations par 10 (maximum d'Airtable) et on garde quelques lectures en cache.
// `base` : base des films par défaut ; la CDthèque a sa propre base (AIRTABLE_BASE_MUSIQUE).
let appelsAirtable = 0; // compteur pour les tests et les journaux
async function airtable(method, chemin, corps, base = env("AIRTABLE_BASE_ID")) {
  if (surNeon()) {
    const [table, id] = chemin.split("?")[0].split("/").map(decodeURIComponent);
    if (NEON_TABLES[table] || table === TABLE_GENRES) return commeAirtable(method, table, id, new URLSearchParams(chemin.split("?")[1] || ""), corps);
  }
  appelsAirtable++;
  const url = `https://api.airtable.com/v0/${encodeURIComponent(base)}/${chemin}`;
  const r = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${env("AIRTABLE_TOKEN")}`, "Content-Type": "application/json" },
    body: corps ? JSON.stringify(corps) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) {
    console.error("Airtable", method, chemin.split("?")[0], r.status);
    if (r.status === 429) throw new HttpError(503, "Airtable : limite d'appels atteinte, réessaie plus tard");
    throw new Error("Airtable " + r.status);
  }
  return r.json();
}

// ---------- Neon (Postgres) ----------
// Avec STOCKAGE=neon, toutes les tables vivent dans Neon : films, accès et CDthèque.
// Le reste du code ne change pas : commeAirtable() répond dans le format d'Airtable
// (mêmes noms de champs, liens en listes d'identifiants, champs vides absents).
// Les identifiants « rec… » d'Airtable sont conservés par la copie ; les nouveaux commencent par « recNEON ».
const surNeon = () => env("STOCKAGE") === "neon";

// Champs par table : type SQL, et `forme` quand Airtable utilise une liste pour une valeur unique.
const NEON_TABLES = {
  MEMBRES: { "Prénom": { sql: "text" }, "Foyer": { sql: "text" } },
  FILMS: {
    "Titre": { sql: "text" }, "Titre original": { sql: "text" }, "Année": { sql: "integer" },
    "Affiche": { sql: "text", forme: "image" }, "Synopsis": { sql: "text" }, "Durée": { sql: "integer" },
    "Genres": { sql: "text[]" }, "Réalisateurs": { sql: "text" }, "Acteurs principaux": { sql: "text" },
    "Note Metacritic /100": { sql: "numeric" }, "Note TMDb /10": { sql: "numeric" }, "Note IMDb /10": { sql: "numeric" },
    "À voir en priorité": { sql: "boolean" }, "Tags / ambiance": { sql: "text[]" }, "ID TMDb": { sql: "integer" },
    "ID IMDb": { sql: "text" }, "Résumé IA": { sql: "text" }, "À vérifier": { sql: "boolean" }, "À enrichir": { sql: "boolean" },
    "Type": { sql: "text" }, "Notes MAJ le": { sql: "date" },
    "EXEMPLAIRES": { calcul: `(select jsonb_agg(e.id order by e."Créé le", e.id) from "EXEMPLAIRES" e where e."Film" = t.id)` },
  },
  EXEMPLAIRES: {
    "Exemplaire": { sql: "text" }, "Film": { sql: `text references "FILMS"(id) on delete cascade`, forme: "lien" },
    "Support": { sql: "text" }, "Édition": { sql: "text" }, "Coffret": { sql: "text" }, "Steelbook": { sql: "boolean" },
    "Zone": { sql: "text" }, "Emplacement": { sql: "text" }, "Date d'achat": { sql: "date" }, "Prix d'achat": { sql: "numeric" },
    "État": { sql: "text" }, "Prêté à": { sql: "text" }, "Notes": { sql: "text" }, "Propriétaire": { sql: "text[]" },
  },
  AVIS: {
    "Membre": { sql: `text references "MEMBRES"(id) on delete cascade`, forme: "lien" },
    "Film": { sql: `text references "FILMS"(id) on delete cascade`, forme: "lien" },
    "Vu": { sql: "boolean" }, "Note personnelle /10": { sql: "numeric" }, "Date de dernier visionnage": { sql: "date" },
    "À voir en priorité": { sql: "boolean" }, "À revoir": { sql: "boolean" }, "Commentaire": { sql: "text" },
  },
  ACCES: {
    "Identifiant": { sql: "text" }, "Membre": { sql: `text references "MEMBRES"(id) on delete cascade`, forme: "lien" },
    "Actif": { sql: "boolean" }, "Admin": { sql: "boolean" }, "Email Google": { sql: "text" }, "Google sub": { sql: "text" },
    "Version session": { sql: "integer" },
    "Prénom": { calcul: `(select jsonb_build_array(m."Prénom") from "MEMBRES" m where m.id = t."Membre")` },
  },
  COMPTEURS: { "Clé": { sql: "text" }, "Nombre": { sql: "integer" }, "Début": { sql: "timestamptz" } },
  // CDthèque
  ARTISTES: { "Nom": { sql: "text" }, "ID MusicBrainz": { sql: "text" } },
  ALBUMS: {
    "Titre": { sql: "text" }, "Artistes": { sql: "text[]" }, "Année": { sql: "integer" }, "Pochette": { sql: "text", forme: "image" },
    "Genres": { sql: "text[]" }, "Type": { sql: "text" }, "Label": { sql: "text" }, "Pistes": { sql: "text" }, "Durée": { sql: "integer" },
    "Tags / ambiance": { sql: "text[]" }, "Résumé IA": { sql: "text" }, "ID MusicBrainz": { sql: "text" }, "ID Deezer": { sql: "text" },
    "À vérifier": { sql: "boolean" },
    "Exemplaires": { calcul: `(select jsonb_agg(e.id order by e."Créé le", e.id) from "EXEMPLAIRES_MUSIQUE" e where e."Album" = t.id)` },
  },
  EXEMPLAIRES_MUSIQUE: {
    "Exemplaire": { sql: "text" }, "Album": { sql: `text references "ALBUMS"(id) on delete cascade`, forme: "lien" },
    "Support": { sql: "text" }, "Édition": { sql: "text" }, "Code-barres": { sql: "text" }, "ID MusicBrainz release": { sql: "text" },
    "Emplacement": { sql: "text" }, "Prêté à": { sql: "text" }, "Notes": { sql: "text" },
  },
};
// Noms venus de NEON_TABLES uniquement (jamais d'une requête) ; les valeurs passent toujours en paramètres.
const nomSql = (n) => `"${n.replace(/"/g, '""')}"`;
const texteSql = (v) => `'${v.replace(/'/g, "''")}'`;
const colonnesNeon = (table) => Object.entries(NEON_TABLES[table]).filter(([, d]) => d.sql).map(([c]) => c);
const nouvelIdNeon = () => "recNEON" + crypto.randomBytes(5).toString("hex");

// La colonne Foyer est arrivée après la copie des films : ajoutée au premier enregistrement d'un foyer.
const COLONNE_FOYER = `alter table "MEMBRES" add column if not exists "Foyer" text`;

function creationTables() {
  const tables = Object.entries(NEON_TABLES).map(([table, champs]) =>
    `create table if not exists ${nomSql(table)} (id text primary key default ('recNEON' || substr(md5(random()::text), 1, 10)), ` +
    Object.entries(champs).filter(([, d]) => d.sql).map(([c, d]) => `${nomSql(c)} ${d.sql}`).join(", ") +
    `, "Créé le" timestamptz not null default now())`);
  return [
    ...tables,
    COLONNE_FOYER,
    `create index if not exists exemplaires_film on "EXEMPLAIRES" ("Film")`,
    `create index if not exists exemplaires_musique_album on "EXEMPLAIRES_MUSIQUE" ("Album")`,
    `create unique index if not exists avis_membre_film on "AVIS" ("Membre", "Film")`,
  ];
}

// Requêtes SQL par HTTPS (même protocole que le pilote officiel @neondatabase/serverless).
// Une liste de requêtes s'exécute dans une seule transaction. Renvoie les lignes de chaque requête.
async function neon(requetes) {
  if (!requetes.length) return [];
  const adresse = env("NEON_DATABASE_URL", "");
  let hote;
  try {
    const u = new URL(adresse);
    if (!/^postgres(ql)?:$/.test(u.protocol) || !u.hostname.includes(".")) throw new Error();
    hote = u.hostname.replace(/^[^.]+\./, "api.");
  } catch {
    console.error("NEON_DATABASE_URL invalide"); // jamais l'adresse : elle contient le mot de passe
    throw new HttpError(503, "Base Neon mal configurée");
  }
  const r = await fetch(`https://${hote}/sql`, {
    method: "POST",
    headers: { "Neon-Connection-String": adresse, "Neon-Raw-Text-Output": "true", "Content-Type": "application/json" },
    body: JSON.stringify({ queries: requetes.map(([query, params = []]) => ({ query, params })) }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    console.error("Neon", r.status, d.code || "");
    if (r.status === 402 || r.status === 429) throw new HttpError(503, "Neon : limite gratuite atteinte, réessaie plus tard");
    throw new Error("Neon " + r.status);
  }
  return (await r.json()).results.map((x) => x.rows);
}

// Formule Airtable → condition SQL. Ne connaît que les formes utilisées dans ce fichier ; le reste est refusé.
function formuleVersSql(formule, table, params) {
  let i = 0;
  const lire = (re) => {
    re.lastIndex = i;
    const m = re.exec(formule);
    if (m) i = re.lastIndex;
    return m;
  };
  const exiger = (re) => lire(re) || (() => { throw new Error("Formule non prise en charge à la position " + i); })();
  const colonne = () => {
    const c = exiger(/\s*\{([^}]+)\}/y)[1];
    const d = NEON_TABLES[table][c];
    if (!d || !d.sql) throw new Error("Champ inconnu dans une formule : " + c);
    return { sql: `t.${nomSql(c)}`, type: d.sql };
  };
  const condition = () => {
    const f = lire(/\s*(AND|OR|NOT)\(/y);
    if (f) {
      const parts = [condition()];
      while (lire(/\s*,/y)) parts.push(condition());
      exiger(/\s*\)/y);
      return f[1] === "NOT" ? `not (${parts[0]})` : `(${parts.join(f[1] === "AND" ? " and " : " or ")})`;
    }
    let gauche, type = "text";
    if (lire(/\s*RECORD_ID\(\)/y)) gauche = "t.id";
    else if (lire(/\s*LOWER\(/y)) { gauche = `lower(${colonne().sql})`; exiger(/\s*\)/y); }
    else ({ sql: gauche, type } = colonne());
    const op = lire(/\s*(!=|=)/y);
    if (!op) {
      if (type !== "boolean") throw new Error("Condition non prise en charge");
      return `coalesce(${gauche}, false)`;
    }
    const v = exiger(/\s*("(?:[^"\\]|\\.)*"|\d+)/y)[1];
    const texte = v[0] === '"';
    params.push(texte ? v.slice(1, -1).replace(/\\(.)/g, "$1") : v);
    return `${texte ? `coalesce(${gauche}::text, '')` : `coalesce(${gauche}::text, '0')`} ${op[1] === "=" ? "=" : "<>"} $${params.length}`;
  };
  const sql = condition();
  if (i !== formule.length) throw new Error("Formule non prise en charge à la position " + i);
  return sql;
}

// Champs au format Airtable → colonnes (liens à une seule valeur, adresse d'image).
function versColonnes(table, fields) {
  const out = {};
  for (const [c, v] of Object.entries(fields)) {
    const d = NEON_TABLES[table][c];
    if (!d || !d.sql) throw new Error(`Champ inconnu : ${table}.${c}`);
    if (v === undefined) continue;
    if (d.forme === "lien") out[c] = (v || [])[0] || null;
    else if (d.forme === "image") out[c] = ((v || [])[0] || {}).url || null;
    else out[c] = v === "" ? null : v;
  }
  return out;
}

// Ligne Neon → enregistrement Airtable : champs vides absents, comme dans l'API d'Airtable.
function versEnregistrement(table, ligne) {
  const { id, createdTime, fields } = JSON.parse(ligne.j);
  const out = {};
  for (const [c, v] of Object.entries(fields)) {
    if (v === null || v === false || v === "" || (Array.isArray(v) && !v.length)) continue;
    const forme = NEON_TABLES[table][c].forme;
    out[c] = forme === "lien" ? [v] : forme === "image" ? [{ url: v }] : v;
  }
  return { id, createdTime, fields: out };
}

const lectureSql = (table, champs) => {
  const voulus = Object.entries(NEON_TABLES[table]).filter(([c]) => !champs || champs.includes(c));
  return `jsonb_build_object('id', t.id, 'createdTime', t."Créé le", 'fields', jsonb_build_object(${voulus.map(([c, d]) => `${texteSql(c)}, ${d.calcul || `t.${nomSql(c)}`}`).join(", ")}))::text as j`;
};

const insertionSql = (table) => {
  const cols = ["id", "Créé le", ...colonnesNeon(table)].map(nomSql).join(", ");
  return `insert into ${nomSql(table)} (${cols}) select ${cols} from jsonb_populate_recordset(null::${nomSql(table)}, $1::jsonb)`;
};

async function commeAirtable(method, table, id, q, corps) {
  // Pas de table GENRES dans Neon : les genres sont écrits en clair dans FILMS, l'identifiant d'un genre est son nom.
  if (table === TABLE_GENRES) {
    if (method !== "GET" || id) throw new Error("GENRES est en lecture seule");
    const [lignes] = await neon([[`select distinct unnest("Genres") as g from "FILMS" order by g`]]);
    return { records: lignes.map(({ g }) => ({ id: g, fields: { Genre: g } })) };
  }
  const relire = async (ids) => {
    const [lignes] = await neon([[`select ${lectureSql(table)} from ${nomSql(table)} t where t.id in (select jsonb_array_elements_text($1::jsonb))`, [JSON.stringify(ids)]]]);
    const parId = new Map(lignes.map((l) => versEnregistrement(table, l)).map((r) => [r.id, r]));
    if (ids.some((x) => !parId.has(x))) throw new Error("Neon 404");
    return ids.map((x) => parId.get(x));
  };
  if (method === "GET" && id) return (await relire([id]))[0];
  if (method === "GET") {
    const params = [];
    const formule = q.get("filterByFormula");
    const champs = q.getAll("fields[]");
    const ou = formule ? ` where ${formuleVersSql(formule, table, params)}` : "";
    const max = Number(q.get("maxRecords")) || 0;
    const [lignes] = await neon([[`select ${lectureSql(table, champs.length ? champs : null)} from ${nomSql(table)} t${ou} order by t."Créé le", t.id${max ? ` limit ${Math.trunc(max)}` : ""}`, params]]);
    return { records: lignes.map((l) => versEnregistrement(table, l)) };
  }
  if (method === "DELETE" && id) {
    await neon([[`delete from ${nomSql(table)} where id = $1`, [id]]]);
    return { id, deleted: true };
  }
  if (method === "POST") {
    // Une milliseconde d'écart entre les lignes d'un lot : elles gardent leur ordre à la lecture.
    const base = Date.now();
    const lignes = (corps.records || [corps]).map((r, i) => ({ ...versColonnes(table, r.fields), id: nouvelIdNeon(), "Créé le": new Date(base + i).toISOString() }));
    await neon([[insertionSql(table), [JSON.stringify(lignes)]]]);
    const recs = await relire(lignes.map((l) => l.id));
    return corps.records ? { records: recs } : recs[0];
  }
  if (method === "PATCH") {
    const maj = (id ? [{ id, fields: corps.fields }] : corps.records).map((r) => ({ id: r.id, cols: versColonnes(table, r.fields) }));
    await neon(maj.filter((m) => Object.keys(m.cols).length).map((m) => {
      const cols = Object.keys(m.cols).map(nomSql);
      return [`update ${nomSql(table)} t set ${cols.map((c) => `${c} = n.${c}`).join(", ")} from jsonb_populate_record(null::${nomSql(table)}, $1::jsonb) n where t.id = $2`, [JSON.stringify(m.cols), m.id]];
    }));
    const recs = await relire(maj.map((m) => m.id));
    return id ? recs[0] : { records: recs };
  }
  throw new Error("Méthode non prise en charge : " + method);
}

// ----- Copie Airtable → Neon (administrateur, tant que STOCKAGE n'est pas « neon ») -----
// POST /copier-vers-neon {}                → crée les tables, les vide, renvoie la première étape
// POST /copier-vers-neon { table, offset } → copie 100 enregistrements, renvoie l'étape suivante (ou null)
// Airtable est seulement lu. Relancer la copie repart de zéro.
const COPIE_ORDRE = ["MEMBRES", "FILMS", "EXEMPLAIRES", "AVIS", "ACCES"]; // une table liée vient après sa cible
const copieNeonPossible = (session) => !surNeon() && !!env("NEON_DATABASE_URL") && !!session.acces.fields[F.admin];

async function copierVersNeon(session, corps) {
  exigerAdmin(session);
  if (surNeon()) throw new HttpError(409, "L'app utilise déjà Neon : la copie effacerait les nouvelles données");
  if (!env("NEON_DATABASE_URL")) throw new HttpError(503, "Adresse Neon non configurée");

  if (corps.table === undefined) {
    await neon(creationTables().map((x) => [x]));
    // La CDthèque n'est pas concernée par cette copie : ses tables ne sont jamais vidées.
    // Des lignes « recNEON » = l'app a déjà écrit dans Neon : on ne les efface pas.
    const [neuves] = await neon([[COPIE_ORDRE.map((t) => `select id from ${nomSql(t)} where id like 'recNEON%'`).join(" union all ") + " limit 1"]]);
    if (neuves.length) throw new HttpError(409, "Neon contient déjà des ajouts faits par l'app : copie refusée pour ne pas les effacer");
    await neon([[`truncate ${[...COPIE_ORDRE, TABLE_COMPTEURS].map(nomSql).join(", ")}`]]);
    return { suite: { table: COPIE_ORDRE[0] } };
  }

  const { table, offset } = corps;
  if (!COPIE_ORDRE.includes(table) || (offset !== undefined && (typeof offset !== "string" || !/^[\w/]{1,200}$/.test(offset)))) throw new HttpError(400, "Étape de copie invalide");
  const q = new URLSearchParams({ pageSize: "100" });
  if (offset) q.set("offset", offset);
  const page = await airtable("GET", `${encodeURIComponent(table)}?${q}`);
  let recs = page.records || [];
  const lus = recs.length;
  // Les avis vides (sans film ou sans membre) ne veulent rien dire : absence d'avis = non vu.
  if (table === "AVIS") recs = recs.filter((r) => (r.fields[FA.membre] || []).length && (r.fields[FA.film] || []).length);

  let affiches = new Map();
  let nomGenre = new Map();
  if (table === "FILMS") {
    const genres = await enCache("copie:genres", 5 * 60000, () => chercherTout(TABLE_GENRES, "", ["Genre"]));
    nomGenre = new Map(genres.map((g) => [g.id, texteChamp(g.fields.Genre)]));
    affiches = await affichesTmdb(recs);
  }
  const lignes = recs.map((r) => {
    const f = {};
    for (const c of colonnesNeon(table)) if (r.fields[c] !== undefined) f[c] = r.fields[c];
    if (table === "FILMS") {
      f[FF.genres] = (f[FF.genres] || []).map((g) => nomGenre.get(g)).filter(Boolean);
      // Les adresses d'images d'Airtable expirent en quelques heures : on garde celle de TMDb.
      f[FF.affiche] = affiches.has(r.id) ? [{ url: affiches.get(r.id) }] : null;
    }
    return { ...versColonnes(table, f), id: r.id, "Créé le": r.createdTime || new Date().toISOString() };
  });
  if (lignes.length) await neon([[insertionSql(table), [JSON.stringify(lignes)]]]);

  const suivante = COPIE_ORDRE[COPIE_ORDRE.indexOf(table) + 1];
  const suite = page.offset ? { table, offset: page.offset } : suivante ? { table: suivante } : null;
  const reponse = { table, copies: lignes.length, ignores: lus - lignes.length, sansAffiche: table === "FILMS" ? lignes.length - affiches.size : 0, suite };
  if (!suite) {
    const [[c]] = await neon([[`select ${COPIE_ORDRE.map((t) => `(select count(*) from ${nomSql(t)})::text as ${nomSql(t)}`).join(", ")}`]]);
    reponse.dansNeon = Object.fromEntries(Object.entries(c).map(([t, v]) => [t, Number(v)]));
  }
  return reponse;
}

// Affiche actuelle de chaque film sur TMDb, 10 demandes à la fois. Map(id de la fiche → adresse).
async function affichesTmdb(recs) {
  const res = new Map();
  const file = recs.filter((r) => Number.isInteger(r.fields[FF.idTmdb]));
  const travailler = async () => {
    for (let r; (r = file.shift()); ) {
      try {
        const d = await tmdb(`${r.fields[FF.type] === TYPE_SERIE ? "tv" : "movie"}/${r.fields[FF.idTmdb]}`, { language: "fr-FR" });
        if (d && d.poster_path) res.set(r.id, afficheUrl(d.poster_path, "w500"));
      } catch (e) {
        console.error("Affiche TMDb", r.id, e.message);
      }
    }
  };
  await Promise.all(Array.from({ length: 10 }, travailler));
  return res;
}

// Échappe une valeur pour une formule Airtable entre guillemets doubles.
function chaineFormule(v) {
  return '"' + String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

async function chercher(table, formule, max = 1, base) {
  const q = new URLSearchParams({ filterByFormula: formule, maxRecords: String(max) });
  const data = await airtable("GET", `${encodeURIComponent(table)}?${q}`, undefined, base);
  return data.records || [];
}

async function modifier(table, id, fields, base) {
  return airtable("PATCH", `${encodeURIComponent(table)}/${encodeURIComponent(id)}`, { fields, typecast: true }, base);
}

async function creer(table, fields, base) {
  return airtable("POST", encodeURIComponent(table), { fields, typecast: true }, base);
}

// Crée plusieurs enregistrements, 10 par appel (au lieu d'un appel chacun). Renvoie les enregistrements dans l'ordre.
async function creerLot(table, listeFields, base) {
  const out = [];
  for (let i = 0; i < listeFields.length; i += 10) {
    const data = await airtable("POST", encodeURIComponent(table), { records: listeFields.slice(i, i + 10).map((fields) => ({ fields })), typecast: true }, base);
    out.push(...(data.records || []));
  }
  return out;
}

// Modifie plusieurs enregistrements, 10 par appel. maj : [{ id, fields }].
async function modifierLot(table, maj, base) {
  for (let i = 0; i < maj.length; i += 10)
    await airtable("PATCH", encodeURIComponent(table), { records: maj.slice(i, i + 10), typecast: true }, base);
}

// Petit cache en mémoire (il ne vit que tant que la fonction reste chaude) : clé → { valeur, expire }.
const cache = new Map();
async function enCache(cle, dureeMs, calcul) {
  const c = cache.get(cle);
  if (c && c.expire > Date.now()) return c.valeur;
  const valeur = await calcul();
  cache.set(cle, { valeur, expire: Date.now() + dureeMs });
  return valeur;
}
const oublier = (prefixe) => { for (const k of [...cache.keys()]) if (k.startsWith(prefixe)) cache.delete(k); };

// Valeur d'un champ Acteurs / Réalisateurs : texte « A, B » (nouveau format) ou liste (ancien lien PERSONNES).
const nomsPersonnes = (v) =>
  Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(",").map((x) => x.trim()).filter(Boolean) : [];
const texteChamp = (v) => (Array.isArray(v) ? String(v[0] ?? "") : v == null ? "" : String(v));

function profilPublic(rec) {
  const f = rec.fields;
  return { id: f[F.identifiant], prenom: texteChamp(f[F.prenom]), admin: !!f[F.admin] };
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
  // Fiche ACCES gardée 60 s en cache : un écran qui enchaîne plusieurs appels n'en coûte qu'un.
  // « Déconnecter tous mes appareils » vide ce cache ; une autre instance peut garder l'ancienne fiche au plus 60 s.
  let acces;
  try {
    acces = await enCache(`acces:${p.r}`, 60000, () => airtable("GET", `${encodeURIComponent(TABLE_ACCES)}/${p.r}`));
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
    oublier(`acces:${session.acces.id}`);
  }
  return { ok: true };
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

// ---------- Recommandation ----------
async function recommander(session, corps) {
  const demande = typeof corps.demande === "string" ? corps.demande.trim() : "";
  if (demande.length < 3 || demande.length > DEMANDE_MAX)
    throw new HttpError(400, `La demande doit faire entre 3 et ${DEMANDE_MAX} caractères`);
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

  // Moteur par défaut : la fonction elle-même (catalogue complet + OpenAI). Make reste en secours (RECO_MOTEUR=make).
  if (env("RECO_MOTEUR") === "make" || !env("OPENAI_API_KEY")) return recommanderViaMake(session, demande);
  // Films du NAS : choix explicite de la personne, sinon DVD / Blu-ray seulement (texte envoyé à l'IA ~2,5× plus long).
  return recommanderInterne(session, demande, lireFiltres(corps));
}

async function recommanderViaMake(session, demande) {
  if (!env("MAKE_RECOMMANDATION_URL")) throw new HttpError(503, "Recommandations non configurées");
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
  return { texte: await r.text() };
}

// ----- Recommandation interne -----
// 1) tout le catalogue (pas de limite à 10), genres en clair ; 2) les avis du membre de la session
// (absence d'avis = non vu) ; 3) filtre par genre si la demande en nomme un ; 4) OpenAI choisit
// parmi des identifiants connus ; 5) on complète avec affiche, acteurs, réalisateurs depuis Airtable.
const TABLE_GENRES = "GENRES";
const TABLE_PERSONNES = "PERSONNES";
const TABLE_AVIS = "AVIS";
const FA = {
  membre: "Membre", film: "Film", vu: "Vu", note: "Note personnelle /10", date: "Date de dernier visionnage",
  priorite: "À voir en priorité", revoir: "À revoir", commentaire: "Commentaire",
};
const RECO_FILMS_MAX = 9; // l'interface en montre 3, puis « Afficher plus »
const champsCatalogue = () => [FF.titre, FF.annee, FF.duree, FF.genres, FF.tags, FF.noteTmdb, FF.noteImdb, FF.resumeIa, FF.synopsis, FF.type, FF.realisateurs, FF.acteurs, FF.aEnrichir];
const SUPPORT_NAS = "NAS"; // fichiers du NAS, importés à part : hors des recommandations sauf « NAS aussi »
const RESUME_NAS_MAX = 160; // fiches sans résumé IA (NAS) : début du synopsis, court pour limiter le coût

// ---------- Filtres « NAS » et « mon foyer » ----------
// corps.filtres = { nas: true, monFoyer: true } ; seul un vrai booléen compte. Sans précision : NAS masqué, tous les foyers.
// Le foyer lui-même vient toujours de la session, jamais du navigateur.
function lireFiltres(corps) {
  const f = corps.filtres && typeof corps.filtres === "object" ? corps.filtres : {};
  return { nas: f.nas === true, monFoyer: f.monFoyer === true };
}

// Un exemplaire passe les filtres ? membresFoyer : Set des membres de mon foyer, ou null = tous les foyers.
// Sans propriétaire, on ne sait pas chez qui il est : on ne le masque pas.
const exemplairePasse = (x, filtres, membresFoyer) =>
  (filtres.nas || x.support !== SUPPORT_NAS) &&
  (!membresFoyer || !x.proprietaires.length || x.proprietaires.some((id) => membresFoyer.has(id)));

// Un film est visible s'il lui reste un exemplaire. Une fiche sans aucun exemplaire n'est jamais masquée.
const filmPasse = (exemplaires, filtres, membresFoyer) =>
  !exemplaires.length || exemplaires.some((x) => exemplairePasse(x, filtres, membresFoyer));

// Les fiches « À enrichir » restent hors des recommandations, sauf celles du NAS quand il est affiché :
// elles n'ont ni tags ni résumé IA, le synopsis TMDb suffit.
function filmsReco(films, exParFilm, filtres, membresFoyer) {
  return films.filter((f) => {
    const ex = exParFilm.get(f.id) || [];
    if (!filmPasse(ex, filtres, membresFoyer)) return false;
    return !f.fields[FF.aEnrichir] || ex.some((x) => x.support === SUPPORT_NAS && exemplairePasse(x, filtres, membresFoyer));
  });
}

// Map(filmId → [{ support, proprietaires: [id de membre] }]), gardée 5 min en cache (vidée par un import).
async function exemplairesParFilm() {
  return enCache("films:exemplaires", 5 * 60000, async () => {
    const m = new Map();
    for (const e of await chercherTout(TABLE_EXEMPLAIRES, "", [FE.film, FE.support, FE.proprietaire]))
      for (const fid of e.fields[FE.film] || [])
        (m.get(fid) || m.set(fid, []).get(fid)).push({ support: e.fields[FE.support] || null, proprietaires: e.fields[FE.proprietaire] || [] });
    return m;
  });
}
// Notes publiques affichées sur les cartes (null si inconnues).
const notesPubliques = (x) => ({
  imdb: typeof x[FF.noteImdb] === "number" ? x[FF.noteImdb] : null,
  tmdb: typeof x[FF.noteTmdb] === "number" ? x[FF.noteTmdb] : null,
});

const sansAccents = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const tronquer = (s, n) => (s && s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s || "");

// Genres nommés dans la demande : { inclus: Set, exclus: Set } (« pas d'horreur », « sans drame »).
function genresDemandes(demande, nomsGenres) {
  const mots = sansAccents(demande).replace(/[^a-z0-9-]+/g, " ").split(" ").filter(Boolean);
  const inclus = new Set(), exclus = new Set();
  const SYNONYMES = { sf: "science-fiction", "science": "science-fiction", polar: "crime", policier: "crime", "romantique": "romance", "drole": "comedie", "flippant": "horreur", "epouvante": "horreur", "dessin": "animation", "historique": "histoire" };
  const parNorm = new Map(nomsGenres.map((g) => [sansAccents(g), g]));
  mots.forEach((mot, i) => {
    const m = SYNONYMES[mot] || mot;
    for (const [norm, g] of parNorm) {
      // « comédies », « thrillers », « actions » : on tolère un pluriel
      if (m === norm || m === norm + "s" || m === norm + "x") {
        const avant = mots.slice(Math.max(0, i - 2), i);
        (avant.some((a) => ["pas", "sans", "aucun", "aucune", "evite", "eviter", "plus"].includes(a)) ? exclus : inclus).add(g);
      }
    }
  });
  return { inclus, exclus };
}

async function chercherParIds(table, ids, champs) {
  const res = [];
  for (let i = 0; i < ids.length; i += 40)
    res.push(...(await chercherTout(table, ouFormule(ids.slice(i, i + 40).map((id) => `RECORD_ID()=${chaineFormule(id)}`)), champs)));
  return res;
}

function ligneAvis(a) {
  if (!a) return "non vu";
  const f = a.fields, p = [];
  p.push(f[FA.vu] ? "vu" : "pas encore vu");
  if (f[FA.note] != null) p.push(`note ${f[FA.note]}/10`);
  if (f[FA.date]) p.push(`dernier visionnage ${f[FA.date]}`);
  if (f[FA.revoir]) p.push("veut le revoir");
  if (f[FA.priorite]) p.push("à voir en priorité");
  if (f[FA.commentaire]) p.push(`commentaire : ${tronquer(f[FA.commentaire], 160)}`);
  return p.join(", ");
}

const SCHEMA_RECO = {
  type: "object",
  additionalProperties: false,
  required: ["intro", "choix"],
  properties: {
    intro: { type: "string" },
    choix: {
      type: "array",
      maxItems: RECO_FILMS_MAX,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "raison"],
        properties: { id: { type: "string" }, raison: { type: "string" } },
      },
    },
  },
};

async function recommanderInterne(session, demande, filtres) {
  const prenom = texteChamp(session.acces.fields[F.prenom]);
  const membreId = texteChamp(session.acces.fields["Membre"]); // lien ACCES → MEMBRES, vient de la session
  // Catalogue et genres gardés 5 min en cache (vidé par un import) ; les avis sont toujours relus.
  const debut = Date.now();
  const [tous, exParFilm, membresFoyer, genres, avis] = await Promise.all([
    enCache("films:catalogue", 5 * 60000, () => chercherTout(TABLE_FILMS, `NOT({${FF.aVerifier}})`, champsCatalogue())),
    exemplairesParFilm(),
    membresDeMonFoyer(membreId, filtres),
    enCache("films:genres", 5 * 60000, () => chercherTout(TABLE_GENRES, "", ["Genre"])),
    chercherTout(TABLE_AVIS, "", Object.values(FA)),
  ]);
  const films = filmsReco(tous, exParFilm, filtres, membresFoyer);
  if (!films.length) return { intro: "Aucun film ne passe tes filtres. Change-les dans « Filtres », en haut de la page.", films: [] };
  const nomGenre = new Map(genres.map((g) => [g.id, texteChamp(g.fields.Genre)]));
  const genresDe = (f) => (f.fields[FF.genres] || []).map((id) => nomGenre.get(id)).filter(Boolean);
  const avisParFilm = new Map();
  for (const a of avis) if ((a.fields[FA.membre] || []).includes(membreId)) for (const fid of a.fields[FA.film] || []) avisParFilm.set(fid, a);

  // Filtre par genre : uniquement s'il laisse au moins un film.
  const { inclus, exclus } = genresDemandes(demande, [...nomGenre.values()]);
  let candidats = films.filter((f) => !genresDe(f).some((g) => exclus.has(g)));
  if (inclus.size) {
    const filtres = candidats.filter((f) => genresDe(f).some((g) => inclus.has(g)));
    if (filtres.length) candidats = filtres;
  }
  if (!candidats.length) return { intro: "Je n'ai trouvé aucun film qui corresponde dans la vidéothèque.", films: [] };

  const catalogue = candidats
    .map((f) => {
      const x = f.fields;
      return [
        f.id,
        `${x[FF.titre]}${x[FF.annee] ? ` (${x[FF.annee]})` : ""}${x[FF.type] === TYPE_SERIE ? " [série]" : ""}`,
        x[FF.duree] ? `${x[FF.duree]} min` : "durée ?",
        `genres : ${genresDe(f).join(", ") || "?"}`,
        `ambiance : ${(x[FF.tags] || []).join(", ") || "?"}`,
        x[FF.noteImdb] != null ? `IMDb ${x[FF.noteImdb]}/10` : "",
        x[FF.noteTmdb] != null ? `TMDb ${x[FF.noteTmdb]}/10` : "",
        x[FF.resumeIa] ? tronquer(x[FF.resumeIa], 320) : tronquer(x[FF.synopsis], RESUME_NAS_MAX),
      ].filter(Boolean).join(" | ");
    })
    .join("\n");

  // Seulement les films qui ont un avis de ce membre ; tous les autres sont « non vus ».
  const avisConnus = candidats
    .filter((f) => avisParFilm.has(f.id))
    .map((f) => `${f.id} | ${f.fields[FF.titre]} | ${ligneAvis(avisParFilm.get(f.id))}`)
    .join("\n");

  // Ordre voulu : d'abord ce qui ne change pas d'une demande à l'autre (règles, catalogue), puis la personne et sa demande.
  // OpenAI garde ainsi le début du texte en mémoire : une deuxième demande est plus rapide et moins chère.
  const consigne = `Tu es l'assistant de recommandation d'une vidéothèque familiale. À la fin de ce message, tu trouveras la personne à qui tu parles, ses avis et sa demande. Tu la tutoies.

Règles :
- Choisis jusqu'à ${RECO_FILMS_MAX} films UNIQUEMENT dans la liste ci-dessous, du plus pertinent au moins pertinent, en renvoyant leur identifiant (rec…) exact. Les 3 premiers sont affichés d'abord, les suivants sur « Afficher plus » : ne mets que des films qui correspondent vraiment, même s'il y en a moins.
- Respecte d'abord la demande : genre, ambiance, durée, intensité. Un film qui ne correspond pas au genre demandé est un mauvais choix : mieux vaut en proposer moins.
- Par défaut, privilégie les films que la personne n'a pas vus (absent de ses avis = non vu). Un film déjà vu reste possible si elle veut le revoir ou si la demande le justifie.
- Sers-toi des notes et commentaires pour comprendre ses goûts, sans citer les noms de champs.
- raison : une ou deux phrases en français, sans Markdown ni emoji, qui disent concrètement pourquoi CE film répond à CETTE demande. Le résumé de l'histoire est déjà affiché à côté : ne le répète pas, ni le titre, l'année ou la durée. Appuie-toi sur un élément précis (une situation, un personnage, le ton, une scène, le lien avec un film que la personne a aimé ou noté). Interdit : les formules creuses qui iraient à n'importe quel film (« drame inspirant », « récit engagé et émouvant », « lutte marquante », « choix spectaculaire », « captivant », « intense », « incontournable »). Ne recopie pas les tags.
- intro : une phrase courte qui n'annonce pas de nombre de films, ou "" si rien à ajouter. Si aucun film ne convient vraiment, laisse choix vide et explique-le dans intro.
- N'invente aucune information.

FILMS DISPONIBLES (identifiant | titre | durée | genres | ambiance | note | résumé) :
${catalogue}

PERSONNE : ${prenom}

AVIS DE ${prenom} (identifiant | titre | avis). Tout film absent de cette liste est non vu :
${avisConnus || "aucun avis pour l'instant"}

DEMANDE DE ${prenom} : ${demande}
${inclus.size ? `Genre demandé : ${[...inclus].join(", ")}. Ne propose que des films de ce genre.\n` : ""}${exclus.size ? `Genres à éviter : ${[...exclus].join(", ")}.\n` : ""}`;

  const avantIa = Date.now();
  const { resultat, usage } = await openaiJson(
    env("OPENAI_MODELE_RECO", env("OPENAI_MODELE_TEXTE", "gpt-6-luna")),
    [{ type: "input_text", text: consigne }],
    "recommandation",
    SCHEMA_RECO,
    4000, // la réflexion du modèle compte dans cette limite
    env("OPENAI_EFFORT_RECO", "low")
  );
  const apresIa = Date.now();

  const parId = new Map(candidats.map((f) => [f.id, f]));
  const choix = [];
  for (const c of resultat.choix || []) if (parId.has(c.id) && !choix.some((x) => x.id === c.id) && choix.length < RECO_FILMS_MAX) choix.push(c);

  // Compléments pour les cartes : affiche, acteurs, réalisateurs.
  const details = choix.length ? await chercherParIds(TABLE_FILMS, choix.map((c) => c.id), [FF.affiche, FF.synopsis, FF.exemplaires]) : [];
  const synopsisDe = new Map(details.map((d) => [d.id, d.fields[FF.synopsis] || ""]));
  const afficheDe = new Map(details.map((d) => {
    const a = (d.fields[FF.affiche] || [])[0];
    return [d.id, a ? (a.thumbnails && a.thumbnails.large && a.thumbnails.large.url) || a.url : null];
  }));
  // Acteurs et réalisateurs : texte « Nom 1, Nom 2 » depuis la suppression de la table PERSONNES.
  // Les anciennes fiches liées à PERSONNES (identifiants rec…) sont encore lues tant que la table existe.
  const acteursDe = (f) => nomsPersonnes(f.fields[FF.acteurs]).slice(0, 4);
  const realDe = (f) => nomsPersonnes(f.fields[FF.realisateurs]).slice(0, 2);
  const idsPersonnes = [...new Set(choix.flatMap((c) => [...acteursDe(parId.get(c.id)), ...realDe(parId.get(c.id))]).filter((x) => ID_REC.test(x)))];
  let nomPersonne = new Map();
  if (idsPersonnes.length) {
    try {
      const personnes = await chercherParIds(TABLE_PERSONNES, idsPersonnes, ["Nom"]);
      nomPersonne = new Map(personnes.map((p) => [p.id, texteChamp(p.fields.Nom)]));
    } catch (e) {
      console.error("PERSONNES illisible :", e.message);
    }
  }
  const noms = (liste) => liste.map((x) => (ID_REC.test(x) ? nomPersonne.get(x) : x)).filter(Boolean);

  const [famille, proprietaires] = await Promise.all([avisFamilleDe(avis, choix.map((c) => c.id), membreId), proprietairesDe(details, filtres, membresFoyer)]);

  // Journal Scaleway : où part le temps (jamais la demande ni les avis).
  const u = usage || {};
  console.log(
    `Reco${filtres.nas ? " (NAS aussi)" : ""}${membresFoyer ? " (mon foyer)" : ""} : lecture ${avantIa - debut} ms, IA ${apresIa - avantIa} ms, cartes ${Date.now() - apresIa} ms, ${candidats.length} films, ` +
    `jetons ${u.input_tokens ?? "?"} dont ${(u.input_tokens_details || {}).cached_tokens ?? 0} en cache, sortie ${u.output_tokens ?? "?"} dont ${(u.output_tokens_details || {}).reasoning_tokens ?? 0} de réflexion`
  );

  return {
    intro: typeof resultat.intro === "string" ? resultat.intro : "",
    films: choix.map((c) => {
      const f = parId.get(c.id), x = f.fields, a = avisParFilm.get(f.id);
      return {
        titre: x[FF.titre] || "",
        annee: x[FF.annee] || null,
        duree: x[FF.duree] || null,
        serie: x[FF.type] === TYPE_SERIE,
        genres: genresDe(f),
        acteurs: noms(acteursDe(f)),
        realisateurs: noms(realDe(f)),
        affiche: afficheDe.get(f.id) || null,
        notes: notesPubliques(x),
        id: f.id,
        vu: !!(a && a.fields[FA.vu]),
        monAvis: avisPublic(a),
        avisFamille: famille(f.id),
        exemplaires: proprietaires(f.id),
        // L'histoire : le synopsis TMDb (concret : noms, lieux, intrigue), sinon le résumé IA.
        resume: synopsisDe.get(f.id) || x[FF.resumeIa] || "",
        raison: c.raison,
      };
    }),
  };
}

// =====================================================================
// ---------- Avis des membres (table AVIS) ----------
// =====================================================================
// Le membre vient TOUJOURS de la session (lien ACCES → Membre), jamais du corps de la requête.
// Un seul avis par membre et par film. Absence d'avis = non vu ; retirer son avis = redevenir « non vu ».
// POST /avis { film: "rec…", note: 1..10, commentaire?, date?: "AAAA-MM-JJ" | null (null = vu de mémoire) }
// POST /avis { film: "rec…", supprimer: true }
// POST /chercher-film { q: "titre" } → films du catalogue avec mon avis, pour noter un film vu.
const COMMENTAIRE_MAX = 1000;
const RECHERCHE_MAX = 8;
const TABLE_MEMBRES = "MEMBRES";
const ID_REC = /^rec[A-Za-z0-9]{14}$/;

function membreDeSession(session) {
  const id = texteChamp(session.acces.fields["Membre"]);
  if (!ID_REC.test(id)) throw new HttpError(403, "Ton accès n'est relié à aucun membre de la famille");
  return id;
}

// Ce que le navigateur reçoit d'un avis : pas d'identifiant de membre ni de champ interne.
function avisPublic(a) {
  if (!a) return null;
  const f = a.fields;
  return {
    vu: !!f[FA.vu],
    note: typeof f[FA.note] === "number" ? f[FA.note] : null,
    commentaire: f[FA.commentaire] || "",
    date: f[FA.date] || null,
  };
}

async function avisDuMembre(membreId, filmIds, tous) {
  // Filtre en code (les formules Airtable sur les liens renvoient des noms, pas des identifiants).
  tous = tous || (await chercherTout(TABLE_AVIS, "", Object.values(FA)));
  const parFilm = new Map();
  for (const a of tous)
    if ((a.fields[FA.membre] || []).includes(membreId))
      for (const fid of a.fields[FA.film] || []) if (!filmIds || filmIds.includes(fid)) parFilm.set(fid, a);
  return parFilm;
}

// Avis des AUTRES membres (choix de Thomas : toute la famille voit les avis sur les cartes).
// Seulement les films vus ; prénom lu dans MEMBRES. Ne sert qu'à l'affichage, jamais à la consigne de l'IA.
// Renvoie une fonction filmId → [{ prenom, note, commentaire, date }], meilleures notes d'abord.
async function avisFamilleDe(tousLesAvis, filmIds, membreId) {
  const parFilm = new Map();
  for (const a of tousLesAvis) {
    if (!a.fields[FA.vu]) continue;
    const auteur = texteChamp(a.fields[FA.membre]);
    if (!auteur || auteur === membreId) continue;
    for (const fid of a.fields[FA.film] || []) if (filmIds.includes(fid)) (parFilm.get(fid) || parFilm.set(fid, []).get(fid)).push([auteur, a]);
  }
  const auteurs = [...new Set([...parFilm.values()].flat().map(([m]) => m))];
  const membres = auteurs.length ? await chercherParIds(TABLE_MEMBRES, auteurs, ["Prénom"]) : [];
  const prenomDe = new Map(membres.map((m) => [m.id, texteChamp(m.fields["Prénom"])]));
  return (fid) =>
    (parFilm.get(fid) || [])
      .map(([m, a]) => ({ prenom: prenomDe.get(m) || "Quelqu'un", ...avisPublic(a) }))
      .map(({ vu, ...reste }) => reste)
      .sort((x, y) => (y.note ?? 0) - (x.note ?? 0) || x.prenom.localeCompare(y.prenom, "fr"));
}

// ---------- Propriétaire d'un exemplaire (EXEMPLAIRES.Propriétaire → MEMBRES) ----------
// Membres de la famille { id, prenom }, gardés 10 min en cache.
async function listeMembres() {
  return enCache("membres", 10 * 60000, async () =>
    (await chercherTout(TABLE_MEMBRES, "", ["Prénom"]))
      .map((m) => ({ id: m.id, prenom: texteChamp(m.fields["Prénom"]) }))
      .filter((m) => m.prenom)
      .sort((a, b) => a.prenom.localeCompare(b.prenom, "fr")));
}

// fiches : enregistrements FILMS lus avec le champ EXEMPLAIRES.
// Renvoie une fonction filmId → [{ support, proprietaires: [prénom] }], sans les exemplaires dont le propriétaire est vide
// ni ceux que les filtres masquent.
// Une panne ici ne doit pas empêcher d'afficher les films.
async function proprietairesDe(fiches, filtres, membresFoyer) {
  const ids = [...new Set(fiches.flatMap((f) => f.fields[FF.exemplaires] || []))];
  if (!ids.length) return () => [];
  try {
    const [exemplaires, membres] = await Promise.all([
      chercherParIds(TABLE_EXEMPLAIRES, ids, [FE.support, FE.proprietaire]),
      listeMembres(),
    ]);
    const prenomDe = new Map(membres.map((m) => [m.id, m.prenom]));
    const visibles = exemplaires.filter((x) =>
      exemplairePasse({ support: x.fields[FE.support], proprietaires: x.fields[FE.proprietaire] || [] }, filtres, membresFoyer));
    const exParId = new Map(visibles.map((x) => [x.id, {
      support: x.fields[FE.support] || null,
      proprietaires: (x.fields[FE.proprietaire] || []).map((id) => prenomDe.get(id)).filter(Boolean),
    }]));
    const parFilm = new Map(fiches.map((f) => [f.id, (f.fields[FF.exemplaires] || []).map((id) => exParId.get(id)).filter((x) => x && x.proprietaires.length)]));
    return (fid) => parFilm.get(fid) || [];
  } catch (e) {
    console.error("Propriétaires illisibles :", e.message);
    return () => [];
  }
}

// ---------- Foyers (MEMBRES.Foyer, texte libre : « Maison », « Paris »…) ----------
// GET  /foyers                    → { monFoyer, membres? } ; membres (avec leur foyer) seulement pour l'administrateur
// POST /foyers { membre, foyer }  → enregistre le foyer d'un membre (administrateur), "" pour l'enlever
// Deux membres sont dans le même foyer si le nom est le même, sans tenir compte des majuscules ni des accents.
const FOYER_MAX = 40;
const cleFoyer = (nom) => sansAccents(nom).trim();

// Map(membreId → nom du foyer). Tant que la colonne Foyer n'existe pas, personne n'a de foyer.
async function foyersDesMembres() {
  return enCache("foyers", 60000, async () => {
    try {
      const membres = await chercherTout(TABLE_MEMBRES, "", ["Foyer"]);
      return new Map(membres.map((m) => [m.id, texteChamp(m.fields.Foyer).trim()]).filter(([, nom]) => nom));
    } catch (e) {
      console.error("Foyers illisibles :", e.message);
      return new Map();
    }
  });
}

// Set des membres de mon foyer si « mon foyer » est demandé, sinon null (= tous les foyers, aussi si je n'en ai pas).
async function membresDeMonFoyer(membreId, filtres) {
  if (!filtres.monFoyer) return null;
  const foyers = await foyersDesMembres();
  if (!foyers.has(membreId)) return null;
  const mien = cleFoyer(foyers.get(membreId));
  return new Set([...foyers].filter(([, nom]) => cleFoyer(nom) === mien).map(([id]) => id));
}

async function foyersPourInterface(session) {
  const foyers = await foyersDesMembres();
  const reponse = { monFoyer: foyers.get(texteChamp(session.acces.fields["Membre"])) || null };
  if (session.acces.fields[F.admin]) reponse.membres = (await listeMembres()).map((m) => ({ ...m, foyer: foyers.get(m.id) || "" }));
  return reponse;
}

async function enregistrerFoyer(session, corps) {
  exigerAdmin(session);
  if (!surNeon()) throw new HttpError(409, "Les foyers demandent la base Neon");
  const foyer = typeof corps.foyer === "string" ? corps.foyer.trim().replace(/\s+/g, " ") : null;
  if (foyer === null || foyer.length > FOYER_MAX) throw new HttpError(400, `Nom de foyer invalide (${FOYER_MAX} caractères maximum)`);
  if (!(await listeMembres()).some((m) => m.id === corps.membre)) throw new HttpError(400, "Membre inconnu");
  await neon([[COLONNE_FOYER]]);
  await modifier(TABLE_MEMBRES, corps.membre, { Foyer: foyer });
  oublier("foyers");
  return foyersPourInterface(session);
}

function dateValide(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(v + "T00:00:00Z");
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v && t <= Date.now() + 86400000 && v >= "1900-01-01";
}

async function enregistrerAvis(session, corps) {
  const membreId = membreDeSession(session);
  const film = corps.film;
  if (typeof film !== "string" || !ID_REC.test(film)) throw new HttpError(400, "Film invalide");
  let fiche;
  try {
    fiche = await airtable("GET", `${encodeURIComponent(TABLE_FILMS)}/${film}`);
  } catch (e) {
    if (String(e.message).includes("404")) throw new HttpError(404, "Film introuvable");
    throw e;
  }
  const existant = (await avisDuMembre(membreId, [film])).get(film) || null;

  if (corps.supprimer === true) {
    if (existant) await airtable("DELETE", `${encodeURIComponent(TABLE_AVIS)}/${existant.id}`);
    return { ok: true, monAvis: null };
  }

  const note = corps.note;
  if (!Number.isInteger(note) || note < 1 || note > 10) throw new HttpError(400, "La note doit être un nombre entier de 1 à 10");
  const commentaire = corps.commentaire == null ? "" : corps.commentaire;
  if (typeof commentaire !== "string" || commentaire.length > COMMENTAIRE_MAX) throw new HttpError(400, "Commentaire trop long (1000 caractères maximum)");
  const date = corps.date == null || corps.date === "" ? null : corps.date;
  if (date !== null && (typeof date !== "string" || !dateValide(date))) throw new HttpError(400, "Date invalide");

  const champs = { [FA.vu]: true, [FA.note]: note, [FA.commentaire]: commentaire.trim(), [FA.date]: date };
  const rec = existant
    ? await modifier(TABLE_AVIS, existant.id, champs)
    : await creer(TABLE_AVIS, { [FA.membre]: [membreId], [FA.film]: [fiche.id], ...champs });
  return { ok: true, monAvis: avisPublic(rec) };
}

async function chercherFilm(session, corps) {
  const membreId = membreDeSession(session);
  const q = typeof corps.q === "string" ? sansAccents(corps.q.trim()).slice(0, 100) : "";
  if (q.length < 2) throw new HttpError(400, "Tape au moins 2 lettres du titre");
  // Sans « filtres » (ancienne interface, ou « Afficher quand même »), toute la collection est cherchée.
  const filtres = corps.filtres ? lireFiltres(corps) : { nas: true, monFoyer: false };
  const [exParFilm, membresFoyer, films] = await Promise.all([
    corps.filtres ? exemplairesParFilm() : new Map(),
    membresDeMonFoyer(membreId, filtres),
    chercherTout(TABLE_FILMS, "", [FF.titre, FF.titreOriginal, FF.annee, FF.type, FF.noteImdb, FF.noteTmdb]),
  ]);
  const score = (f) => {
    const t = sansAccents(f.fields[FF.titre] || ""), o = sansAccents(f.fields[FF.titreOriginal] || "");
    if (t === q || o === q) return 3;
    if (t.startsWith(q) || o.startsWith(q)) return 2;
    return t.includes(q) || o.includes(q) ? 1 : 0;
  };
  const correspondent = films.map((f) => [score(f), f]).filter(([s]) => s > 0);
  const visibles = correspondent.filter(([, f]) => filmPasse(exParFilm.get(f.id) || [], filtres, membresFoyer));
  const masques = correspondent.length - visibles.length;
  const trouves = visibles
    .sort((a, b) => b[0] - a[0] || String(a[1].fields[FF.titre]).localeCompare(String(b[1].fields[FF.titre]), "fr"))
    .slice(0, RECHERCHE_MAX)
    .map(([, f]) => f);
  if (!trouves.length) return { films: [], masques };
  const ids = trouves.map((f) => f.id);
  const [details, tousLesAvis] = await Promise.all([chercherParIds(TABLE_FILMS, ids, [FF.affiche, FF.exemplaires]), chercherTout(TABLE_AVIS, "", Object.values(FA))]);
  const avis = await avisDuMembre(membreId, ids, tousLesAvis);
  const [famille, proprietaires] = await Promise.all([avisFamilleDe(tousLesAvis, ids, membreId), proprietairesDe(details, filtres, membresFoyer)]);
  const afficheDe = new Map(details.map((d) => {
    const a = (d.fields[FF.affiche] || [])[0];
    return [d.id, a ? (a.thumbnails && a.thumbnails.large && a.thumbnails.large.url) || a.url : null];
  }));
  return {
    masques,
    films: trouves.map((f) => ({
      id: f.id,
      titre: f.fields[FF.titre] || "",
      annee: f.fields[FF.annee] || null,
      serie: f.fields[FF.type] === TYPE_SERIE,
      affiche: afficheDe.get(f.id) || null,
      notes: notesPubliques(f.fields),
      monAvis: avisPublic(avis.get(f.id)),
      avisFamille: famille(f.id),
      exemplaires: proprietaires(f.id),
    })),
  };
}

// =====================================================================
// ---------- Import depuis des photos (réservé à l'administrateur) ----------
// =====================================================================
// 1) POST /analyser-photo { image: "data:image/jpeg;base64,..." }
//    → OpenAI lit la photo, TMDb propose des candidats, Airtable dit ce qui existe déjà.
//    N'écrit RIEN dans Airtable (sauf le compteur de quota).
// 2) POST /importer { elements: [{ tmdbId, support, coffret?, steelbook?, edition?, emplacement?, doublon? }] }
//    → relit TMDb côté serveur, crée le FILM si besoin (dédoublonnage par ID TMDb), puis l'EXEMPLAIRE.

const PHOTO_CORPS_MAX = 4_000_000; // ~3 Mo d'image en base64
const PHOTO_IMAGE_MAX = 3_800_000;
const OBJETS_MAX = 150; // titres retenus par photo
// La réflexion du modèle compte dans cette limite, et chaque boîtier prend une centaine de jetons :
// avec 4000, une étagère bien remplie était coupée en route et toute la photo était perdue.
const PHOTO_SORTIE_MAX = 32000;
const PHOTO_DELAI_MS = 220000; // la fonction Scaleway est limitée à 300 s
const IMPORT_MAX = 40; // éléments par import
const TABLE_FILMS = "FILMS";
const TABLE_EXEMPLAIRES = "EXEMPLAIRES";
const SUPPORTS = ["DVD", "Blu-ray", "UHD Blu-ray", "Blu-ray 3D"]; // = options du champ Support
const TAGS = [
  "Sombre", "Léger", "Drôle", "Mélancolique", "Émouvant", "Oppressant", "Angoissant", "Tendu", "Épique",
  "Romantique", "Feel-good", "Cynique", "Absurde", "Lent", "Contemplatif", "Rythmé", "Intense", "Huis clos",
  "Survie", "Mystère", "Cérébral", "Familial", "Violent", "Gore", "Effrayant", "Spectaculaire", "Aventure",
  "Fantasy", "Héroïque", "Magique", "Poétique", "Historique", "Politique", "Psychologique",
];
const FF = {
  titre: "Titre", titreOriginal: "Titre original", annee: "Année", affiche: "Affiche", synopsis: "Synopsis",
  duree: "Durée", genres: "Genres", realisateurs: "Réalisateurs", acteurs: "Acteurs principaux",
  noteTmdb: "Note TMDb /10", tags: "Tags / ambiance", idTmdb: "ID TMDb", exemplaires: "EXEMPLAIRES",
  resumeIa: "Résumé IA", aVerifier: "À vérifier", aEnrichir: "À enrichir", type: "Type",
  idImdb: "ID IMDb", noteImdb: "Note IMDb /10", noteMetacritic: "Note Metacritic /100", notesMaj: "Notes MAJ le",
};
// Valeurs du champ Type (sélection unique) ; vide = Film (films créés avant les séries).
const TYPE_SERIE = "Série";
const TYPE_FILM = "Film";
const MEDIAS = ["film", "serie"];
// Les ID TMDb des films et des séries sont deux numérotations distinctes : la clé inclut le type.
const cleMedia = (media, id) => `${media}:${id}`;
const FE = {
  nom: "Exemplaire", film: "Film", support: "Support", edition: "Édition", coffret: "Coffret",
  steelbook: "Steelbook", emplacement: "Emplacement", notes: "Notes", proprietaire: "Propriétaire",
};

function exigerAdmin(session) {
  if (!session.acces.fields[F.admin]) throw new HttpError(403, "Réservé à l'administrateur");
}

// ----- OpenAI (API Responses, sortie JSON contrainte par un schéma) -----
// effort : durée de réflexion du modèle. Sans ce réglage, GPT-6 prend « medium », plus lent. Ignoré par les modèles sans réflexion.
async function openaiJson(modele, contenu, nomSchema, schema, maxSortie, effort, delaiMs = 90000) {
  if (!env("OPENAI_API_KEY")) throw new HttpError(503, "OpenAI non configuré");
  let r, data;
  try {
    r = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${env("OPENAI_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modele,
        input: [{ role: "user", content: contenu }],
        text: { format: { type: "json_schema", name: nomSchema, schema, strict: true } },
        max_output_tokens: maxSortie,
        ...(effort && /^(gpt-[5-9]|o\d)/.test(modele) ? { reasoning: { effort } } : {}),
        store: false,
      }),
      signal: AbortSignal.timeout(delaiMs),
    });
    data = await r.json().catch((e) => {
      if (e.name === "TimeoutError" || e.name === "AbortError") throw e;
      return {};
    });
  } catch (e) {
    console.error("OpenAI", modele, nomSchema, e.name);
    if (e.name === "TimeoutError" || e.name === "AbortError") throw new HttpError(504, "L'IA a mis trop de temps à répondre");
    throw new HttpError(502, "OpenAI est injoignable");
  }
  if (!r.ok) {
    const code = (data.error && (data.error.code || data.error.type)) || "";
    console.error("OpenAI", modele, nomSchema, r.status, code);
    // 429 : soit trop de demandes d'un coup (passager), soit plus de crédit (inutile d'insister).
    if (r.status === 429 && /rate_limit/.test(code)) throw new HttpError(503, "OpenAI est saturé, réessaie dans une minute");
    const refus = new HttpError(502, r.status === 429 ? "OpenAI : quota ou crédit épuisé" : `OpenAI a refusé la demande (erreur ${r.status})`);
    refus.statutOpenAI = r.status;
    throw refus;
  }
  if (data.status === "incomplete") {
    const raison = (data.incomplete_details && data.incomplete_details.reason) || "";
    console.error("OpenAI : réponse incomplète", nomSchema, raison, data.usage && data.usage.output_tokens);
    throw new HttpError(502, raison === "content_filter" ? "OpenAI a refusé de traiter ce contenu" : "La réponse de l'IA était trop longue et a été coupée");
  }
  const texte = (data.output || [])
    .flatMap((o) => o.content || [])
    .filter((c) => c.type === "output_text")
    .map((c) => c.text)
    .join("");
  try {
    return { resultat: JSON.parse(texte), usage: data.usage || null };
  } catch {
    console.error("OpenAI : réponse non JSON", nomSchema, data.status);
    throw new HttpError(502, "Réponse illisible d'OpenAI");
  }
}

const SCHEMA_PHOTO = {
  type: "object",
  additionalProperties: false,
  required: ["nb_boitiers", "objets", "illisibles"],
  properties: {
    nb_boitiers: { type: "integer" }, // demandé en premier : compter avant de lire évite d'en sauter
    objets: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["titre_lu", "titre_probable", "titre_original", "annee", "personnes", "type", "support", "coffret", "edition", "steelbook", "confiance"],
        properties: {
          titre_lu: { type: "string" },
          titre_probable: { type: "string" },
          titre_original: { type: ["string", "null"] },
          personnes: { type: "array", items: { type: "string" } },
          annee: { type: ["integer", "null"] },
          type: { type: "string", enum: ["film", "serie", "coffret", "inconnu"] },
          support: { type: "string", enum: [...SUPPORTS, "inconnu"] },
          coffret: { type: ["string", "null"] },
          edition: { type: ["string", "null"] },
          steelbook: { type: "boolean" },
          confiance: { type: "string", enum: ["haute", "moyenne", "basse"] },
        },
      },
    },
    illisibles: { type: "array", items: { type: "string" } },
  },
};

const CONSIGNE_PHOTO = `Tu reçois la photo d'une partie d'une collection de films physiques (DVD, Blu-ray, UHD), vus de face ou par la tranche.
Les boîtiers peuvent être debout, couchés en pile, ou à l'envers : lis le texte dans tous les sens.
Ce sont souvent des cartons ou des étagères très remplis, parfois un peu flous ou sombres, avec plusieurs rangées ou piles.
Méthode : parcours la photo zone par zone (chaque rangée, chaque pile, les bords, le fond du carton), sans en sauter.
- nb_boitiers : compte d'abord tous les boîtiers visibles, lisibles ou non.
- objets : ensuite, un élément pour chaque boîtier dont tu lis ou reconnais le titre, de gauche à droite puis de haut en bas.
  Un titre flou, coupé ou en partie caché compte aussi si les mots visibles, les noms ou le visuel suffisent à reconnaître le film : mets confiance à basse.
- illisibles : une courte description en français de chaque boîtier visible que tu ne peux pas reconnaître, avec sa place et la raison (ex. « 3e en partant de la gauche, tranche noire, floue »). Sinon []. N'invente jamais un titre.
Avant de répondre, vérifie que chaque boîtier compté est dans objets ou dans illisibles.
Champs de chaque objet :
- titre_lu : le texte du titre tel qu'il est écrit sur le boîtier.
- titre_probable : le titre du film tel qu'on le chercherait sur TMDb, en français si le boîtier est français. Corrige les fautes de lecture évidentes, n'invente rien.
- titre_original : seulement s'il est écrit sur le boîtier en plus du titre français (ex. « Amour & Amnésie » + « 50 First Dates »), sinon null.
- personnes : les noms d'acteurs ou de réalisateurs écrits sur le boîtier (ex. « de David Cronenberg », « Leslie Howard, Bette Davis »), sinon [] ; ils servent à distinguer les homonymes et les remakes.
- annee : seulement si elle est écrite ou si tu es certain du film (sinon null). Attention aux remakes et homonymes.
- type : film ; serie pour une série TV ou un dessin animé à épisodes (même en film d'animation) ; coffret si le boîtier contient plusieurs films que tu ne peux pas nommer un par un.
  Une série en plusieurs volumes (« 01 » à « 08 », « vol. 5 à 8 », plusieurs coffrets « saison ») ne compte qu'une fois, volumes indiqués dans edition.
  Si un boîtier ou un coffret liste clairement plusieurs films (compilation « Volume 7 » avec 4 titres, coffret « 3 DVD », « 4 DVD »), liste chaque film séparément avec le nom du coffret dans coffret.
- support : "UHD Blu-ray" (bandeau noir, logo 4K Ultra HD), "Blu-ray 3D" (logo 3D), "Blu-ray" (bandeau ou boîtier bleu, logo Blu-ray Disc), "DVD" (logo DVD Video).
  Si le logo n'est pas visible sur ce boîtier, déduis-le de sa hauteur et de son épaisseur comparées aux boîtiers voisins dont le support est lisible (un boîtier DVD est plus haut qu'un Blu-ray). "inconnu" seulement si rien ne permet de trancher.
- edition : mentions comme « Version longue », « Édition spéciale », « Version non censurée », « 2 DVD », volumes d'une série ; sinon null.
- steelbook : true seulement pour un boîtier métallique.
- confiance : haute si le titre est net et sans ambiguïté, basse si tu devines.
Ne prends pas pour des titres : les noms d'éditeurs et de collections (Studio Canal, TF1 Vidéo, Universal, Movie Power, Serial Polar, Les Grands Classiques de l'Horreur…), les codes et numéros.
Plusieurs disques d'un même film (« DVD 1 », « DVD 2 complément », bonus) ne comptent qu'une fois, avec « 2 DVD » dans edition. Ne compte qu'une fois un même boîtier.`;

// ----- TMDb -----
async function tmdb(chemin, params = {}) {
  if (!env("TMDB_TOKEN")) throw new HttpError(503, "Import photo non configuré (TMDb)");
  const url = new URL(`https://api.themoviedb.org/3/${chemin}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);
  const demander = () => fetch(url, {
    headers: { Authorization: `Bearer ${env("TMDB_TOKEN")}`, Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  // Panne passagère (coupure, limite d'appels, erreur 5xx) : une seule reprise après une courte pause.
  let r = await demander().catch(() => null);
  if (!r || r.status === 429 || r.status >= 500) {
    await new Promise((ok) => setTimeout(ok, 700));
    r = await demander().catch(() => null);
  }
  if (!r) throw new HttpError(502, "TMDb est injoignable");
  if (r.status === 404) return null;
  if (!r.ok) {
    console.error("TMDb", chemin.split("?")[0], r.status);
    throw new HttpError(502, "TMDb n'a pas répondu");
  }
  return r.json();
}

const normaliser = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " et ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// Similarité de Dice sur les bigrammes (0 à 1).
function similarite(a, b) {
  a = normaliser(a);
  b = normaliser(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const bi = (s) => {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) || 0) + 1);
    return m;
  };
  const x = bi(a), y = bi(b);
  let commun = 0;
  for (const [k, n] of x) commun += Math.min(n, y.get(k) || 0);
  return (2 * commun) / (Math.max(a.length - 1, 1) + Math.max(b.length - 1, 1));
}

const anneeDe = (d) => (d && /^\d{4}/.test(d) ? Number(d.slice(0, 4)) : null);
const afficheUrl = (p, taille = "w185") => (p ? `https://image.tmdb.org/t/p/${taille}${p}` : null);

function scorer(film, titre, annee) {
  const sim = Math.max(similarite(titre, film.title), similarite(titre, film.original_title));
  const a = anneeDe(film.release_date);
  let s = sim;
  if (annee && a) s += a === annee ? 0.25 : Math.abs(a - annee) === 1 ? 0.1 : -0.25;
  s += Math.min(Math.log10((film.vote_count || 0) + 1) / 40, 0.1); // départage les homonymes obscurs
  return { s, sim };
}

// Personnes lues sur le boîtier → films de leur filmographie dont le titre ressemble (départage homonymes / remakes).
async function filmsDesPersonnes(personnes, titres) {
  const out = new Map();
  for (const nom of personnes.slice(0, 2)) {
    const res = await tmdb("search/person", { query: nom, language: "fr-FR", include_adult: "false" });
    const p = res && res.results && res.results[0];
    if (!p || similarite(nom, p.name) < 0.7) continue;
    const credits = await tmdb(`person/${p.id}/movie_credits`, { language: "fr-FR" });
    for (const f of [...((credits && credits.cast) || []), ...((credits && credits.crew) || [])]) {
      if (out.has(f.id)) continue;
      const sim = Math.max(...titres.map((t) => Math.max(similarite(t, f.title), similarite(t, f.original_title))));
      if (sim >= 0.7) out.set(f.id, f);
    }
  }
  return out;
}

// Variantes plus courtes d'un titre : partie avant « : » ou « - », puis en retirant les derniers mots.
function raccourcis(titre) {
  const out = [];
  const avant = titre.split(/\s[:\-–]\s|\s*:\s*/)[0].trim();
  if (avant && avant !== titre) out.push(avant);
  const mots = avant.split(/\s+/);
  for (let n = mots.length - 1; n >= 1 && out.length < 3; n--) {
    const q = mots.slice(0, n).join(" ");
    if (q.length >= 3 && !out.includes(q)) out.push(q);
  }
  return out.slice(0, 3);
}

// Coffret non détaillé (« Kenshin : la trilogie ») : on cherche la saga TMDb et on renvoie ses films.
async function filmsDuCoffret(titre) {
  const q = normaliser(titre)
    .replace(/\b(coffret|trilogie|tetralogie|quadrilogie|integrale|saga|collection|la|le|les|l|de|des|du|\d+ ?(dvd|films?|disques?))\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (q.length < 3) return [];
  const res = await tmdb("search/collection", { query: q, language: "fr-FR" });
  const col = ((res && res.results) || []).find((c) => similarite(q, String(c.name || "").replace(/\b(saga|collection)\b/gi, "")) >= 0.5 || normaliser(c.name).includes(q));
  if (!col) return [];
  const d = await tmdb(`collection/${col.id}`, { language: "fr-FR" });
  return ((d && d.parts) || [])
    .filter((f) => f.release_date)
    .sort((a, b) => a.release_date.localeCompare(b.release_date))
    .slice(0, 10)
    .map((f) => ({ saga: col.name, film: f }));
}

// Une série TMDb, présentée avec les mêmes noms de champs qu'un film.
const commeFilm = (t) => ({ ...t, title: t.name, original_title: t.original_name, release_date: t.first_air_date });

async function candidatsTmdb(titre, annee, { titreOriginal = null, personnes = [], media = "film" } = {}) {
  const titres = [titre, titreOriginal].filter(Boolean);
  const chercherFilms =
    media === "serie"
      ? async (q, p) => {
          const r = await tmdb("search/tv", { query: q, language: "fr-FR", include_adult: "false", ...(p.year ? { first_air_date_year: p.year } : {}) });
          return r && { ...r, results: (r.results || []).map(commeFilm) };
        }
      : (q, p) => tmdb("search/movie", { query: q, language: "fr-FR", include_adult: "false", ...p });
  const trouves = new Map();
  for (const q of titres) {
    let res = annee ? await chercherFilms(q, { year: annee }) : null;
    if (!res || !res.results || !res.results.length) res = await chercherFilms(q, {});
    for (const f of ((res && res.results) || []).slice(0, 10)) if (!trouves.has(f.id)) trouves.set(f.id, f);
  }
  // Rien trouvé : on raccourcit le titre (« Smitty le chien » → « Smitty le » → « Smitty »).
  if (!trouves.size) {
    for (const q of raccourcis(titre)) {
      const res = await chercherFilms(q, {});
      for (const f of ((res && res.results) || []).slice(0, 10)) if (!trouves.has(f.id)) trouves.set(f.id, f);
      if (trouves.size) break;
    }
  }
  const parPersonne = personnes.length && media === "film" ? await filmsDesPersonnes(personnes, titres) : new Map();
  for (const [id, f] of parPersonne) if (!trouves.has(id)) trouves.set(id, f);

  const liste = [...trouves.values()]
    .map((f) => {
      const sc = titres.map((t) => scorer(f, t, annee)).sort((x, y) => y.s - x.s)[0];
      const personne = parPersonne.has(f.id);
      return { f, s: sc.s + (personne ? 0.3 : 0), sim: sc.sim, personne };
    })
    .sort((x, y) => y.s - x.s)
    .slice(0, 3);
  return liste.map(({ f, s, sim, personne }) => ({
    tmdbId: f.id,
    titre: f.title,
    titreOriginal: f.original_title,
    annee: anneeDe(f.release_date),
    affiche: afficheUrl(f.poster_path),
    score: Math.round(s * 100) / 100,
    similarite: Math.round(sim * 100) / 100,
    personneConfirmee: personne,
  }));
}

// Exécute fn sur chaque élément avec au plus n appels simultanés.
async function parLots(elements, n, fn) {
  const out = new Array(elements.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, elements.length) }, async () => {
      while (i < elements.length) {
        const k = i++;
        out[k] = await fn(elements[k], k);
      }
    })
  );
  return out;
}

// ----- Airtable : ce qui existe déjà -----
async function chercherTout(table, formule, champs, base) {
  const recs = [];
  let offset;
  do {
    const q = new URLSearchParams({ pageSize: "100" });
    if (formule) q.set("filterByFormula", formule);
    for (const c of champs || []) q.append("fields[]", c);
    if (offset) q.set("offset", offset);
    const data = await airtable("GET", `${encodeURIComponent(table)}?${q}`, undefined, base);
    recs.push(...(data.records || []));
    offset = data.offset;
  } while (offset);
  return recs;
}

const ouFormule = (conds) => (conds.length === 1 ? conds[0] : `OR(${conds.join(",")})`);

// refs : [{ media, id }]. Renvoie Map(cleMedia → { filmId, titre, exemplaires: [{id, support, coffret}] }).
async function existantsParTmdb(refs) {
  const vus = new Map();
  for (const r of refs) if (MEDIAS.includes(r.media) && Number.isInteger(r.id) && r.id > 0) vus.set(cleMedia(r.media, r.id), r);
  const uniques = [...vus.values()];
  const res = new Map();
  for (let i = 0; i < uniques.length; i += 30) {
    const lot = uniques.slice(i, i + 30);
    const films = await chercherTout(
      TABLE_FILMS,
      ouFormule(lot.map((r) => `AND({${FF.idTmdb}}=${r.id},{${FF.type}}${r.media === "serie" ? "=" : "!="}${chaineFormule(TYPE_SERIE)})`)),
      [FF.titre, FF.idTmdb, FF.exemplaires, FF.type]
    );
    for (const f of films) {
      const media = f.fields[FF.type] === TYPE_SERIE ? "serie" : "film";
      res.set(cleMedia(media, Number(f.fields[FF.idTmdb])), { filmId: f.id, titre: f.fields[FF.titre], exIds: f.fields[FF.exemplaires] || [], exemplaires: [] });
    }
  }
  return joindreExemplaires(res);
}

// Fiches créées à la main (sans ID TMDb) : reconnues par leur titre. refs : [{ cle, titre }].
async function existantsParTitre(refs) {
  const res = new Map();
  for (const { cle, titre } of refs) {
    if (res.has(cle)) continue;
    const films = await chercherTout(TABLE_FILMS, `{${FF.titre}}=${chaineFormule(titre)}`, [FF.titre, FF.idTmdb, FF.exemplaires, FF.type]);
    const f = films.find((x) => !x.fields[FF.idTmdb] && (x.fields[FF.type] === TYPE_SERIE) === cle.startsWith("libre:serie:"));
    if (f) res.set(cle, { filmId: f.id, titre: f.fields[FF.titre], exIds: f.fields[FF.exemplaires] || [], exemplaires: [] });
  }
  return joindreExemplaires(res);
}

// Complète chaque film trouvé avec ses exemplaires (support, coffret).
async function joindreExemplaires(res) {
  const exIds = [...res.values()].flatMap((v) => v.exIds);
  const exParId = new Map();
  for (let i = 0; i < exIds.length; i += 40) {
    const lot = exIds.slice(i, i + 40);
    const ex = await chercherTout(
      TABLE_EXEMPLAIRES,
      ouFormule(lot.map((id) => `RECORD_ID()=${chaineFormule(id)}`)),
      [FE.support, FE.coffret]
    );
    for (const e of ex) exParId.set(e.id, { id: e.id, support: e.fields[FE.support] || null, coffret: e.fields[FE.coffret] || null });
  }
  for (const v of res.values()) {
    v.exemplaires = v.exIds.map((id) => exParId.get(id)).filter(Boolean);
    delete v.exIds;
  }
  return res;
}

// Ajoute à chaque candidat ce que la collection contient déjà.
async function signalerExistants(elements) {
  const existants = await existantsParTmdb(elements.flatMap((e) => e.candidats.map((c) => ({ media: e.media, id: c.tmdbId }))));
  for (const e of elements) {
    for (const c of e.candidats) {
      const ex = existants.get(cleMedia(e.media, c.tmdbId));
      c.dejaDansLaBase = ex ? { filmId: ex.filmId, supports: ex.exemplaires.map((x) => x.support).filter(Boolean), exemplaires: ex.exemplaires.length } : null;
    }
  }
}

// Type inconnu : cherche parmi les films et les séries, et garde la catégorie dont le titre ressemble le plus (film à égalité).
async function candidatsToutMedia(titre, annee, { titreOriginal = null, personnes = [] } = {}) {
  const film = await candidatsTmdb(titre, annee, { titreOriginal, personnes, media: "film" });
  const serie = await candidatsTmdb(titre, annee, { titreOriginal, media: "serie" });
  const mieux = (l) => (l.length ? l[0].similarite : 0);
  return mieux(serie) > mieux(film) ? { media: "serie", candidats: serie } : { media: "film", candidats: film };
}

// ----- /chercher-tmdb { titre, media } : corriger une carte ou ajouter un DVD sans photo (gratuit, n'écrit rien) -----
async function chercherTmdb(session, corps) {
  exigerAdmin(session);
  if (!env("TMDB_TOKEN")) throw new HttpError(503, "Import photo non configuré");
  if (typeof corps.titre !== "string") throw new HttpError(400, "Titre invalide");
  let titre = corps.titre.trim().slice(0, 200);
  if (!titre) throw new HttpError(400, "Écris un titre");
  if (!MEDIAS.includes(corps.media)) throw new HttpError(400, "Type invalide");
  // « Jane Eyre 2011 » ou « Jane Eyre (2011) » : l'année en fin de titre sert de filtre.
  const m = /^(.+?)[\s(]+((?:18|19|20)\d{2})\)?$/.exec(titre);
  let candidats = m ? await candidatsTmdb(m[1].trim(), Number(m[2]), { media: corps.media }) : [];
  if (!candidats.length) candidats = await candidatsTmdb(titre, null, { media: corps.media });
  const element = { media: corps.media, candidats };
  await signalerExistants([element]);
  return { ...element, membres: await listeMembres(), moi: texteChamp(session.acces.fields["Membre"]) || null };
}

// ----- /analyser-photo -----
async function analyserPhoto(session, corps) {
  exigerAdmin(session);
  const image = corps.image;
  if (typeof image !== "string" || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image))
    throw new HttpError(400, "Image invalide (JPEG, PNG ou WebP attendu)");
  if (image.length > PHOTO_IMAGE_MAX) throw new HttpError(413, "Photo trop lourde, réduis-la");
  if (!env("OPENAI_API_KEY") || !env("TMDB_TOKEN")) throw new HttpError(503, "Import photo non configuré");

  // Quota avant tout appel payant.
  const jour = new Date().toISOString().slice(0, 10);
  const cle = `photo:total:${jour}`;
  const compteur = await lireCompteur(cle, 24 * HEURE);
  if (compteur.nombre >= Number(env("PHOTOS_QUOTA_JOUR", 30))) throw new HttpError(429, "Quota de photos du jour atteint");
  await incrementerCompteur(cle, compteur);

  const modele = env("OPENAI_MODELE_VISION", "gpt-6.1-terra");
  const lireAvec = (detail) => openaiJson(
    modele,
    [
      { type: "input_text", text: CONSIGNE_PHOTO },
      { type: "input_image", image_url: image, detail },
    ],
    "boitiers",
    SCHEMA_PHOTO,
    PHOTO_SORTIE_MAX,
    env("OPENAI_EFFORT_VISION"),
    PHOTO_DELAI_MS
  );
  // « original » garde la netteté de la photo ; « high » la réduit à environ 1800 px, trop peu pour les tranches d'un carton.
  // Un modèle qui ne connaît pas « original » répond 400 : on relit alors en « high ».
  const { resultat, usage } = await lireAvec("original").catch((e) => {
    if (e.statutOpenAI !== 400) throw e;
    return lireAvec("high");
  });
  const lus = Array.isArray(resultat.objets) ? resultat.objets : [];
  const objets = lus.slice(0, OBJETS_MAX);
  // Jamais de coupe silencieuse : les titres au-delà de la limite sont signalés à l'écran.
  const enTrop = lus.length > OBJETS_MAX ? [`${lus.length - OBJETS_MAX} titres lus en trop pour une seule photo : photographie ce carton en deux fois`] : [];

  const elements = (await parLots(objets, 5, async (o) => {
    const titre = String(o.titre_probable || o.titre_lu || "").slice(0, 200).trim();
    const annee = Number.isInteger(o.annee) && o.annee > 1880 && o.annee < 2100 ? o.annee : null;
    const base = {
      titreLu: String(o.titre_lu || "").slice(0, 200),
      titreProbable: titre,
      anneeLue: annee,
      type: o.type,
      support: SUPPORTS.includes(o.support) ? o.support : null,
      titreOriginal: o.titre_original ? String(o.titre_original).slice(0, 200) : null,
      personnes: (Array.isArray(o.personnes) ? o.personnes : []).filter((x) => typeof x === "string" && x.trim()).slice(0, 4).map((x) => x.slice(0, 80)),
      coffret: o.coffret ? String(o.coffret).slice(0, 200) : null,
      edition: o.edition ? String(o.edition).slice(0, 200) : null,
      steelbook: o.steelbook === true,
      confianceLecture: o.confiance,
      candidats: [],
    };
    try {
      if (o.type === "coffret" && titre) {
        const parts = await filmsDuCoffret(titre);
        if (parts.length)
          return parts.map(({ saga, film: f }) => ({
            ...base,
            titreProbable: f.title,
            type: "film",
            media: "film",
            coffret: base.coffret || base.titreLu,
            saga,
            candidats: [{
              tmdbId: f.id, titre: f.title, titreOriginal: f.original_title, annee: anneeDe(f.release_date),
              affiche: afficheUrl(f.poster_path), score: 1, similarite: 1, personneConfirmee: false,
            }],
          }));
      }
      if (!titre) return base;
      if (!MEDIAS.includes(o.type)) {
        // Film, série ou coffret mal cerné par l'IA (ex. « Jane Eyre ») : on cherche quand même, la carte reste à vérifier.
        const { media, candidats } = await candidatsToutMedia(titre, annee, base);
        return candidats.length ? { ...base, media, candidats, typeIncertain: true } : base;
      }
      base.media = o.type;
      base.candidats = await candidatsTmdb(titre, annee, { titreOriginal: base.titreOriginal, personnes: base.personnes, media: o.type });
      return base;
    } catch (e) {
      // Un titre que TMDb n'a pas pu chercher ne doit pas faire perdre toute la photo : sa carte sort « introuvable ».
      console.error("TMDb : titre non cherché", e.message);
      return { ...base, ...(MEDIAS.includes(o.type) ? { media: o.type } : {}), candidats: [], rechercheEchouee: true };
    }
  })).flat();

  await signalerExistants(elements);
  for (const e of elements) {
    const meilleur = e.candidats[0];
    const ecart = e.candidats[1] ? meilleur.score - e.candidats[1].score : 1;
    e.statut =
      e.typeIncertain ? "a_verifier"
      : !MEDIAS.includes(e.type) ? "a_identifier"
      : !meilleur ? "introuvable"
      : (meilleur.similarite >= 0.8 || meilleur.personneConfirmee) && ecart >= 0.15 && e.confianceLecture !== "basse" && e.support ? "sur"
      : "a_verifier";
    e.choix = meilleur ? meilleur.tmdbId : null;
    if (meilleur && e.support && meilleur.dejaDansLaBase && meilleur.dejaDansLaBase.supports.includes(e.support))
      e.doublonProbable = true;
  }
  return {
    modele,
    membres: await listeMembres(), // choix du propriétaire
    moi: texteChamp(session.acces.fields["Membre"]) || null, // proposé par défaut
    usage: usage ? { entree: usage.input_tokens, sortie: usage.output_tokens } : null,
    boitiersVus: Number.isInteger(resultat.nb_boitiers) ? resultat.nb_boitiers : null,
    illisibles: enTrop.concat(Array.isArray(resultat.illisibles) ? resultat.illisibles : []).filter((x) => typeof x === "string" && x.trim()).slice(0, 40).map((x) => x.trim().slice(0, 160)),
    elements,
  };
}

// ----- Tags et résumé IA (à l'import, modèle texte peu coûteux) -----
const SCHEMA_TAGS = {
  type: "object",
  additionalProperties: false,
  required: ["tags", "resume"],
  properties: {
    tags: { type: "array", items: { type: "string", enum: TAGS } },
    resume: { type: "string" },
  },
};

async function tagsEtResume(d, media = "film") {
  const quoi = media === "serie" ? "la série" : "le film";
  const texte = `Analyse ${quoi} suivant${media === "serie" ? "e" : ""} à partir de son titre, synopsis, genres et durée.
Choisis uniquement les tags pertinents (3 à 6) dans la liste autorisée.
Écris un résumé de 2 phrases maximum, court, naturel, sans spoiler, qui permet de comprendre rapidement le genre d'œuvre.
Titre : ${d.title} (${anneeDe(d.release_date) || "?"})
Synopsis : ${(d.overview || "").slice(0, 1500)}
Genres : ${(d.genres || []).map((g) => g.name).join(", ")}
Durée : ${d.runtime || "?"} min${media === "serie" ? " par épisode" : ""}`;
  const { resultat } = await openaiJson(env("OPENAI_MODELE_TEXTE", "gpt-6-luna"), [{ type: "input_text", text: texte }], "tags_resume", SCHEMA_TAGS, 400);
  return {
    tags: [...new Set((resultat.tags || []).filter((t) => TAGS.includes(t)))].slice(0, 6),
    resume: String(resultat.resume || "").slice(0, 600),
  };
}

// ----- /importer -----
function validerElement(e) {
  if (!e || typeof e !== "object") throw new HttpError(400, "Élément invalide");
  // titreLibre : DVD absent de TMDb (concert, promo…), ajouté avec son seul titre.
  const libre = e.titreLibre !== undefined && e.titreLibre !== null;
  if (libre && (typeof e.titreLibre !== "string" || !e.titreLibre.trim())) throw new HttpError(400, "Titre invalide");
  const tmdbId = libre ? null : Number(e.tmdbId);
  if (!libre && (!Number.isInteger(tmdbId) || tmdbId <= 0)) throw new HttpError(400, "ID TMDb invalide");
  if (!SUPPORTS.includes(e.support)) throw new HttpError(400, "Support invalide");
  const media = e.media === undefined ? "film" : e.media;
  if (!MEDIAS.includes(media)) throw new HttpError(400, "Type invalide");
  const texte = (v, max) => (v === undefined || v === null || v === "" ? null : typeof v === "string" ? v.trim().slice(0, max) : (() => { throw new HttpError(400, "Champ texte invalide"); })());
  const proprietaire = e.proprietaire === undefined || e.proprietaire === null || e.proprietaire === "" ? null : e.proprietaire;
  if (proprietaire !== null && (typeof proprietaire !== "string" || !ID_REC.test(proprietaire))) throw new HttpError(400, "Propriétaire invalide");
  return {
    tmdbId,
    titreLibre: libre ? e.titreLibre.trim().slice(0, 200) : null,
    media,
    proprietaire,
    support: e.support,
    coffret: texte(e.coffret, 200),
    edition: texte(e.edition, 200),
    emplacement: texte(e.emplacement, 100),
    steelbook: e.steelbook === true,
    doublon: e.doublon === true,
  };
}

// Détails d'un film ou d'une série, présentés avec les mêmes noms de champs. null si l'ID n'existe pas.
async function detailsTmdb(media, id) {
  if (media !== "serie") return tmdb(`movie/${id}`, { language: "fr-FR", append_to_response: "credits" });
  const t = await tmdb(`tv/${id}`, { language: "fr-FR", append_to_response: "credits" });
  return t && {
    ...commeFilm(t),
    runtime: (t.episode_run_time || [])[0] || null,
    // pas de « réalisateur » pour une série : on garde les créateurs
    credits: { cast: (t.credits && t.credits.cast) || [], crew: (t.created_by || []).map((c) => ({ job: "Director", name: c.name })) },
  };
}

// Champs FILMS tirés de TMDb (sans le titre).
const champsTmdb = (d) => ({
  [FF.titreOriginal]: d.original_title,
  [FF.annee]: anneeDe(d.release_date),
  [FF.synopsis]: d.overview || undefined,
  [FF.duree]: d.runtime || undefined,
  [FF.noteTmdb]: typeof d.vote_average === "number" ? Math.round(d.vote_average * 10) / 10 : undefined,
  [FF.idTmdb]: d.id,
  [FF.affiche]: d.poster_path ? [{ url: afficheUrl(d.poster_path, "w500") }] : undefined,
  [FF.genres]: (d.genres || []).map((g) => g.name),
  // Texte « Nom 1, Nom 2 » : plus de fiche PERSONNES (offre gratuite limitée à 1 000 enregistrements).
  [FF.realisateurs]: ((d.credits && d.credits.crew) || []).filter((c) => c.job === "Director").map((c) => c.name).join(", ") || undefined,
  [FF.acteurs]: ((d.credits && d.credits.cast) || []).slice(0, 5).map((c) => c.name).join(", ") || undefined,
});

async function importer(session, corps) {
  exigerAdmin(session);
  if (!Array.isArray(corps.elements) || !corps.elements.length) throw new HttpError(400, "Rien à importer");
  if (corps.elements.length > IMPORT_MAX) throw new HttpError(400, `${IMPORT_MAX} éléments maximum par import`);
  const elements = corps.elements.map(validerElement);
  if (!env("TMDB_TOKEN")) throw new HttpError(503, "Import photo non configuré");

  if (elements.some((e) => e.proprietaire)) {
    const membres = new Set((await listeMembres()).map((m) => m.id));
    if (elements.some((e) => e.proprietaire && !membres.has(e.proprietaire))) throw new HttpError(400, "Propriétaire inconnu");
  }

  const cleElement = (e) => (e.titreLibre ? `libre:${e.media}:${normaliser(e.titreLibre) || e.titreLibre}` : cleMedia(e.media, e.tmdbId));
  const existants = new Map([
    ...(await existantsParTmdb(elements.filter((e) => !e.titreLibre).map((e) => ({ media: e.media, id: e.tmdbId })))),
    ...(await existantsParTitre(elements.filter((e) => e.titreLibre).map((e) => ({ cle: cleElement(e), titre: e.titreLibre })))),
  ]);
  const jour = new Date().toISOString().slice(0, 10);
  const resultats = new Array(elements.length);

  // 1) Ce qu'il faut créer : les fiches FILMS manquantes (une seule par film, même s'il revient dans le lot)
  //    et les exemplaires. Les supports déjà prévus dans ce lot comptent pour les doublons.
  const aCreer = new Map(); // cle → { d, champs, exemplaires: [{ e, k }] }
  const exemplaires = []; // { e, k, cle }
  const supportsPrevus = new Map(); // cle → Set(support)
  for (const [k, e] of elements.entries()) {
    const cle = cleElement(e);
    const film = existants.get(cle);
    const prevus = supportsPrevus.get(cle) || new Set();
    const deja = (film ? film.exemplaires.some((x) => x.support === e.support) : false) || prevus.has(e.support);
    if (deja && !e.doublon) {
      resultats[k] = { tmdbId: e.tmdbId, statut: "doublon", titre: film ? film.titre : null, message: `Déjà présent en ${e.support}` };
      continue;
    }
    prevus.add(e.support);
    supportsPrevus.set(cle, prevus);
    exemplaires.push({ e, k, cle });
    if (!film && !aCreer.has(cle)) aCreer.set(cle, null);
  }

  // 2) Détails TMDb (+ tags IA) des nouveaux films, puis création groupée (10 fiches par appel Airtable).
  const echecs = new Map(); // cle → message
  const nouveaux = [];
  for (const cle of aCreer.keys()) {
    const e = exemplaires.find((x) => x.cle === cle).e;
    if (e.titreLibre) {
      // Sans fiche TMDb : titre et type seulement, à compléter plus tard (« À vérifier » coché).
      nouveaux.push({ cle, champs: { [FF.titre]: e.titreLibre, [FF.aEnrichir]: false, [FF.aVerifier]: true, [FF.type]: e.media === "serie" ? TYPE_SERIE : TYPE_FILM } });
      continue;
    }
    try {
      const d = await detailsTmdb(e.media, e.tmdbId);
      if (!d) throw new HttpError(404, e.media === "serie" ? "Série introuvable sur TMDb" : "Film introuvable sur TMDb");
      let ia = null;
      if (env("OPENAI_API_KEY")) {
        try {
          ia = await tagsEtResume(d, e.media);
        } catch (err) {
          console.error("Tags IA :", err.message);
        }
      }
      const champs = {
        [FF.titre]: d.title,
        ...champsTmdb(d),
        [FF.tags]: ia ? ia.tags : undefined,
        [FF.resumeIa]: ia ? ia.resume : undefined,
        [FF.aEnrichir]: false,
        [FF.aVerifier]: false,
        [FF.type]: e.media === "serie" ? TYPE_SERIE : TYPE_FILM,
      };
      for (const c of Object.keys(champs)) if (champs[c] === undefined || champs[c] === null) delete champs[c];
      nouveaux.push({ cle, champs });
    } catch (err) {
      if (!(err instanceof HttpError)) console.error("Import", e.tmdbId, err.message);
      echecs.set(cle, err instanceof HttpError ? err.message : "Erreur d'import");
    }
  }
  try {
    const recs = await creerLot(TABLE_FILMS, nouveaux.map((n) => n.champs));
    nouveaux.forEach((n, i) => existants.set(n.cle, { filmId: recs[i].id, titre: n.champs[FF.titre], exemplaires: [], cree: true }));
  } catch (err) {
    console.error("Import FILMS", err.message);
    for (const n of nouveaux) echecs.set(n.cle, "Erreur d'import");
  }

  // 3) Exemplaires, eux aussi 10 par appel.
  const prets = exemplaires.filter((x) => !echecs.has(x.cle));
  for (const x of exemplaires) if (echecs.has(x.cle)) resultats[x.k] = { tmdbId: x.e.tmdbId, statut: "erreur", message: echecs.get(x.cle) };
  try {
    const recs = await creerLot(TABLE_EXEMPLAIRES, prets.map(({ e, cle }) => {
      const film = existants.get(cle);
      return {
        [FE.nom]: `${film.titre} — ${e.support}${e.coffret ? ` (${e.coffret})` : ""}`,
        [FE.film]: [film.filmId],
        [FE.support]: e.support,
        ...(e.coffret ? { [FE.coffret]: e.coffret } : {}),
        ...(e.edition ? { [FE.edition]: e.edition } : {}),
        ...(e.emplacement ? { [FE.emplacement]: e.emplacement } : {}),
        ...(e.proprietaire ? { [FE.proprietaire]: [e.proprietaire] } : {}),
        [FE.steelbook]: e.steelbook,
        [FE.notes]: `Importé depuis une photo le ${jour}`,
      };
    }));
    const vus = new Set();
    prets.forEach(({ e, k, cle }, i) => {
      const film = existants.get(cle);
      const filmCree = film.cree && !vus.has(cle);
      vus.add(cle);
      resultats[k] = { tmdbId: e.tmdbId, media: e.media, statut: filmCree ? "film_et_exemplaire" : "exemplaire", titre: film.titre, filmId: film.filmId, exemplaireId: recs[i].id };
    });
  } catch (err) {
    console.error("Import EXEMPLAIRES", err.message);
    for (const { e, k } of prets) resultats[k] = { tmdbId: e.tmdbId, statut: "erreur", message: "Erreur d'import" };
  }
  // Un exemplaire de plus change aussi ce que les filtres montrent, même sans nouvelle fiche.
  if (nouveaux.length || resultats.some((r) => r && r.exemplaireId)) oublier("films:");
  return { resultats };
}

// =====================================================================
// ---------- Fiches incomplètes (affiche ou ID TMDb manquants), réservé à l'administrateur ----------
// =====================================================================
// POST /completer-fiches { decalage? } : remplit seulement les champs VIDES à partir de TMDb, n'écrase jamais rien.
// Fiche retrouvée par son ID TMDb, sinon son ID IMDb, sinon le même titre et la même année. Dans le doute, elle est laissée telle quelle.
// Avec une clé OpenAI, les fiches déjà reliées à TMDb mais sans tags ou sans résumé IA sont aussi traitées (environ 1 centime pour 40).
// L'interface rappelle la route tant qu'il en reste ; decalage = fiches déjà vues mais restées incomplètes, sautées au tour suivant.
const FICHES_LOT = 40;

async function retrouverIdTmdb(f, media) {
  const imdb = f.fields[FF.idImdb];
  if (/^tt\d{5,10}$/.test(imdb || "")) {
    const r = await tmdb(`find/${imdb}`, { external_source: "imdb_id", language: "fr-FR" });
    const [trouve] = (r && (media === "serie" ? r.tv_results : r.movie_results)) || [];
    if (trouve) return trouve.id;
  }
  const annee = f.fields[FF.annee];
  if (!annee) return null;
  const exacts = (await candidatsTmdb(f.fields[FF.titre], annee, { media })).filter((c) => c.similarite === 1 && c.annee === annee);
  return exacts.length === 1 ? exacts[0].tmdbId : null;
}

async function completerFiches(session, corps = {}) {
  exigerAdmin(session);
  const decalage = corps.decalage === undefined ? 0 : corps.decalage;
  if (!Number.isInteger(decalage) || decalage < 0) throw new HttpError(400, "Décalage invalide");
  if (!env("TMDB_TOKEN")) throw new HttpError(503, "Jeton TMDb non configuré");
  const films = await chercherTout(TABLE_FILMS, "");
  const mediaDe = (f) => (f.fields[FF.type] === TYPE_SERIE ? "serie" : "film");
  const vide = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
  const pris = new Map(films.filter((f) => f.fields[FF.idTmdb]).map((f) => [cleMedia(mediaDe(f), Number(f.fields[FF.idTmdb])), f.id]));
  const ia = Boolean(env("OPENAI_API_KEY"));
  const sansIa = (f) => vide(f.fields[FF.resumeIa]) || vide(f.fields[FF.tags]);
  // Ordre fixe (affiche ou ID manquants d'abord) pour que le décalage saute bien les mêmes fiches d'un appel à l'autre.
  const rang = (f) => (vide(f.fields[FF.affiche]) || vide(f.fields[FF.idTmdb]) ? 0 : 1);
  const incompletes = films
    .filter((f) => f.fields[FF.titre] && (vide(f.fields[FF.affiche]) || vide(f.fields[FF.idTmdb]) || (ia && sansIa(f))))
    .sort((a, b) => rang(a) - rang(b) || String(a.id).localeCompare(String(b.id)));
  const lot = incompletes.slice(decalage, decalage + FICHES_LOT);
  const majs = [], completees = [], restantes = [];
  let arret = null; // OpenAI à court de crédit ou saturé : inutile de continuer
  await parLots(lot, 5, async (f) => {
    const titre = f.fields[FF.titre], media = mediaDe(f);
    const laisser = (raison) => restantes.push({ titre, raison });
    try {
      const id = Number(f.fields[FF.idTmdb]) || (await retrouverIdTmdb(f, media));
      if (!id) return laisser("pas trouvée sur TMDb");
      const cle = cleMedia(media, id);
      if (pris.has(cle) && pris.get(cle) !== f.id) return laisser("déjà dans la collection sous une autre fiche");
      pris.set(cle, f.id);
      const d = await detailsTmdb(media, id);
      if (!d) return laisser("pas trouvée sur TMDb");
      const champs = Object.fromEntries(Object.entries(champsTmdb(d)).filter(([c, v]) => vide(f.fields[c]) && !vide(v)));
      if (ia && !arret && sansIa(f)) {
        try {
          const r = await tagsEtResume(d, media);
          if (vide(f.fields[FF.resumeIa]) && r.resume) champs[FF.resumeIa] = r.resume;
          if (vide(f.fields[FF.tags]) && r.tags.length) champs[FF.tags] = r.tags;
        } catch (err) {
          console.error("Tags IA :", err.message);
          if (err instanceof HttpError && err.status >= 500) arret = err.message;
        }
      }
      if (Object.keys(champs).length) {
        majs.push({ id: f.id, fields: champs });
        completees.push(titre);
      }
      if (vide(f.fields[FF.affiche]) && !champs[FF.affiche]) laisser("pas d'affiche sur TMDb");
    } catch (err) {
      console.error("Fiche", f.id, err.message);
      laisser("erreur, réessaie plus tard");
    }
  });
  await modifierLot(TABLE_FILMS, majs);
  if (majs.length) oublier("films:");
  // Toute fiche du lot qui n'a pas reçu tout ce qui lui manquait reste dans la liste : le prochain appel la saute.
  const majParId = new Map(majs.map((m) => [m.id, m.fields]));
  const encoreIncomplete = (f) => {
    const c = { ...f.fields, ...(majParId.get(f.id) || {}) };
    return vide(c[FF.affiche]) || vide(c[FF.idTmdb]) || (ia && sansIa({ fields: c }));
  };
  return {
    completees,
    restantes,
    nonTraitees: Math.max(0, incompletes.length - decalage - lot.length),
    decalage: decalage + lot.filter(encoreIncomplete).length,
    arret,
  };
}

// =====================================================================
// ---------- Notes IMDb et Metacritic (OMDb), réservé à l'administrateur ----------
// =====================================================================
// POST /notes-imdb : traite au plus NOTES_LOT films sans notes ou dont les notes ont plus de NOTES_JOURS jours.
// ID IMDb lu sur TMDb (external_ids), puis notes lues sur OMDb. L'interface rappelle la route tant qu'il en reste.
// OMDb gratuit = 1000 appels/jour : un film = 1 appel OMDb.
const NOTES_LOT = 20;
const NOTES_JOURS = 30;

async function omdb(idImdb) {
  const url = new URL("https://www.omdbapi.com/");
  url.searchParams.set("apikey", env("OMDB_API_KEY"));
  url.searchParams.set("i", idImdb);
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (r.status === 401) {
    const d = await r.json().catch(() => ({}));
    if (/limit/i.test(d.Error || "")) throw new HttpError(429, "Quota OMDb du jour atteint, on continuera demain");
    throw new HttpError(503, "Clé OMDb refusée");
  }
  if (!r.ok) {
    console.error("OMDb", r.status); // jamais l'URL : elle contient la clé
    throw new Error("OMDb " + r.status);
  }
  const d = await r.json();
  if (d.Response === "False") {
    if (/limit/i.test(d.Error || "")) throw new HttpError(429, "Quota OMDb du jour atteint, on continuera demain");
    return { imdb: null, metacritic: null };
  }
  const nombre = (v) => (v && v !== "N/A" && !Number.isNaN(Number(v)) ? Number(v) : null);
  return { imdb: nombre(d.imdbRating), metacritic: nombre(d.Metascore) };
}

async function mettreAJourNotes(session) {
  exigerAdmin(session);
  if (!env("OMDB_API_KEY")) throw new HttpError(503, "Notes IMDb non configurées (clé OMDb manquante)");
  const films = await chercherTout(TABLE_FILMS, "", [FF.titre, FF.idTmdb, FF.idImdb, FF.type, FF.notesMaj]);
  const limite = new Date(Date.now() - NOTES_JOURS * 86400000).toISOString().slice(0, 10);
  const aFaire = films.filter((f) => !f.fields[FF.notesMaj] || f.fields[FF.notesMaj] < limite);
  const lot = aFaire.slice(0, NOTES_LOT);
  const jour = new Date().toISOString().slice(0, 10);
  let misAJour = 0, sansNote = 0, quota = null;
  const majs = []; // écrites ensemble à la fin, 10 par appel Airtable

  for (const f of lot) {
    try {
      let idImdb = f.fields[FF.idImdb] || null;
      if (!idImdb && Number.isInteger(f.fields[FF.idTmdb]) && env("TMDB_TOKEN")) {
        const serie = f.fields[FF.type] === TYPE_SERIE;
        const ext = await tmdb(`${serie ? "tv" : "movie"}/${f.fields[FF.idTmdb]}/external_ids`);
        idImdb = ext && /^tt\d{5,10}$/.test(ext.imdb_id || "") ? ext.imdb_id : null;
      }
      const champs = { [FF.notesMaj]: jour };
      if (idImdb) {
        const n = await omdb(idImdb);
        champs[FF.idImdb] = idImdb;
        if (n.imdb !== null) champs[FF.noteImdb] = n.imdb;
        if (n.metacritic !== null) champs[FF.noteMetacritic] = n.metacritic;
        if (n.imdb !== null) misAJour++;
        else sansNote++;
      } else sansNote++;
      majs.push({ id: f.id, fields: champs });
    } catch (e) {
      if (e instanceof HttpError && (e.status === 429 || e.status === 503)) { quota = e.message; break; }
      console.error("Notes IMDb", f.id, e.message);
      sansNote++;
    }
  }
  await modifierLot(TABLE_FILMS, majs);
  if (majs.length) oublier("films:");
  const traites = misAJour + sansNote;
  return { misAJour, sansNote, restants: aFaire.length - traites, arret: quota };
}

// =====================================================================
// ---------- CDthèque (tables ARTISTES, ALBUMS, EXEMPLAIRES_MUSIQUE) ----------
// =====================================================================
// GET  /musique-catalogue                    → tout le catalogue (tout membre connecté)
// POST /musique-chercher { q, artiste? }      → candidats MusicBrainz (admin) ; q = titre ou code-barres
// POST /musique-analyser-photo { image }      → disques lus par OpenAI (admin, quota photos partagé) + candidats MusicBrainz
// POST /musique-candidats { groupes: [[release MusicBrainz…]] } → mêmes candidats, à partir de recherches
//      faites par le navigateur (admin). N'appelle pas MusicBrainz.
// POST /musique-importer { elements: [{ releaseId, support, emplacement?, edition?, doublon?, release?, genresRg? }] } (admin)
//      → utilise la fiche MusicBrainz lue par le navigateur (release), sinon la relit côté serveur, crée ARTISTES / ALBUM si besoin (dédoublonnage par ID MusicBrainz
//        du « release group »), puis l'EXEMPLAIRE. Seule la lecture de photo utilise OpenAI (payant).
// MusicBrainz : gratuit, sans clé, 1 requête par seconde et User-Agent identifiable obligatoires.
// Il compte cette limite par adresse IP, et les adresses de sortie de Scaleway sont partagées : depuis le
// 20 déc., c'est donc le navigateur (adresse IP de la maison) qui interroge MusicBrainz en priorité.
// Le serveur garde ses propres appels en secours. Seul un admin peut envoyer ces fiches, et le serveur
// ne garde que les champs utiles, raccourcis et vérifiés (identifiants, code-barres, genres, adresses de pochette).

const TABLE_ALBUMS = "ALBUMS";
// Sur Airtable, la CDthèque a sa propre base (offre gratuite : 1 000 enregistrements par base). Sans effet avec STOCKAGE=neon.
// Sans AIRTABLE_BASE_MUSIQUE, les tables musique sont cherchées dans la base des films.
const baseMusique = () => env("AIRTABLE_BASE_MUSIQUE", env("AIRTABLE_BASE_ID"));
const TABLE_ARTISTES = "ARTISTES";
const TABLE_EX_MUSIQUE = "EXEMPLAIRES_MUSIQUE";
const FAL = {
  titre: "Titre", artistes: "Artistes", annee: "Année", pochette: "Pochette", genres: "Genres", type: "Type",
  label: "Label", pistes: "Pistes", duree: "Durée", tags: "Tags / ambiance", resumeIa: "Résumé IA",
  idMb: "ID MusicBrainz", idDeezer: "ID Deezer", aVerifier: "À vérifier", exemplaires: "Exemplaires",
};
const FAR = { nom: "Nom", idMb: "ID MusicBrainz" };
const FEM = {
  nom: "Exemplaire", album: "Album", support: "Support", edition: "Édition", codeBarres: "Code-barres",
  idRelease: "ID MusicBrainz release", emplacement: "Emplacement", pretA: "Prêté à", notes: "Notes",
};
const SUPPORTS_MUSIQUE = ["CD", "Vinyle", "Coffret CD", "Cassette", "SACD"]; // = options du champ Support
const IMPORT_CD_MAX = 10; // 1 à 2 appels MusicBrainz par album, à 1 par seconde
const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ARTISTES_DIVERS = "89ad4ac3-39f7-470e-963a-56509c546377"; // « Various Artists » chez MusicBrainz
// Albums trouvés par Deezer (secours quand MusicBrainz ne connaît pas le disque ou ne répond pas) : « dz:123456 ».
const DEEZER_ID = /^dz:(\d{1,15})$/;
const cleAlbumValide = (c) => MBID.test(c || "") || DEEZER_ID.test(c || "");

// Genres MusicBrainz (anglais, très détaillés) → options du champ Genres d'ALBUMS. Le reste est ignoré.
const GENRES_MUSIQUE = [
  [/metal/, "Métal"],
  [/hip ?hop|rap\b|trap/, "Hip-hop"],
  [/soul|r&b|rhythm and blues|funk|motown/, "Soul / R&B"],
  [/blues/, "Blues"],
  [/jazz|swing|bebop/, "Jazz"],
  [/classical|classique|baroque|opera|opéra|symphon|romantic|chamber|choral/, "Classique"],
  [/soundtrack|film score|score|films\/jeux|bandes? originales?/, "Bande originale"],
  [/children|jeunesse|enfant/, "Enfants"],
  [/chanson|variété française|french pop/, "Chanson française"],
  [/electro|électro|house|techno|trance|ambient|drum and bass|dance|disco|synth/, "Électronique"],
  [/reggae|ska|dub\b/, "Reggae"],
  [/folk|country|bluegrass|singer-songwriter/, "Folk"],
  [/world|latin|african|africaine|afro|bossa|salsa|celtic|flamenco|fado|samba|musiques? du monde|brésil/, "Musiques du monde"],
  [/rock|punk|grunge|indie|alternative|new wave|britpop/, "Rock"],
  [/pop/, "Pop"],
];
function genresMusique(liste) {
  const out = new Set();
  for (const g of liste || []) {
    const nom = String(g.name || g).toLowerCase();
    const trouve = GENRES_MUSIQUE.find(([re]) => re.test(nom));
    if (trouve) out.add(trouve[1]);
  }
  return [...out].slice(0, 4);
}

function typeAlbum(rg) {
  const sec = (rg && rg["secondary-types"]) || [];
  if (sec.includes("Soundtrack")) return "Bande originale";
  if (sec.includes("Compilation")) return "Compilation";
  if (sec.includes("Live")) return "Live";
  const p = rg && rg["primary-type"];
  if (p === "Single" || p === "EP") return "Single / EP";
  return "Album";
}

// ----- Appels MusicBrainz, espacés d'au moins 1,1 s dans une même instance -----
let dernierAppelMb = 0;
const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
// MusicBrainz limite à 1 requête par seconde et par adresse IP. Les fonctions Scaleway partagent leurs
// adresses de sortie : un 503 peut donc arriver même en respectant le délai. On relance alors
// automatiquement (après 2 s, 4 s, puis 8 s), sans dépasser l'échéance éventuelle de l'appelant.
const MB_RELANCES = [2000, 4000, 8000];
async function musicbrainz(chemin, params = {}, { echeance = Infinity } = {}) {
  const url = new URL(`https://musicbrainz.org/ws/2/${chemin}`);
  for (const [k, v] of Object.entries({ ...params, fmt: "json" })) url.searchParams.set(k, v);
  const echelle = Number(env("MUSICBRAINZ_DELAI_MS", 1100)) / 1100; // 0 dans les tests
  for (let essai = 0; ; essai++) {
    const delai = dernierAppelMb + Number(env("MUSICBRAINZ_DELAI_MS", 1100)) - Date.now();
    if (delai > 0) await attendre(delai);
    dernierAppelMb = Date.now();
    const r = await fetch(url, {
      headers: { "User-Agent": env("MUSICBRAINZ_UA", "MaVideotheque/1.0 ( https://github.com/austinien/videotheque )"), Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (r.status === 404) return null;
    if (r.status === 503 || r.status === 429) {
      const pause = MB_RELANCES[essai] * echelle;
      if (essai >= MB_RELANCES.length || Date.now() + pause > echeance) throw new HttpError(503, "MusicBrainz est occupé, réessaie dans quelques secondes");
      await attendre(pause);
      continue;
    }
    if (!r.ok) {
      console.error("MusicBrainz", chemin.split("?")[0], r.status);
      throw new HttpError(502, "MusicBrainz n'a pas répondu");
    }
    return r.json();
  }
}

// Échappe un texte pour la syntaxe de recherche Lucene de MusicBrainz.
const lucene = (s) => String(s).replace(/([+\-!(){}[\]^"~*?:\\/]|&&|\|\|)/g, "\\$1");
const nomArtistes = (credit) => (credit || []).map((c) => (c.name || (c.artist && c.artist.name) || "") + (c.joinphrase || "")).join("").trim();
const pochetteRg = (rgId, taille = 250) => `https://coverartarchive.org/release-group/${rgId}/front-${taille}`;

function formatDisques(media) {
  const n = new Map();
  for (const m of media || []) {
    const f = m.format || "?";
    n.set(f, (n.get(f) || 0) + 1);
  }
  return [...n].map(([f, k]) => (k > 1 ? `${k} × ${f}` : f)).join(" + ");
}

// Albums déjà présents : Map(clé → { albumId, titre, exIds }). Clé = ID release group MusicBrainz ou « dz:<ID Deezer> ».
const conditionCle = (c) => (DEEZER_ID.test(c) ? `{${FAL.idDeezer}}=${chaineFormule(c.slice(3))}` : `{${FAL.idMb}}=${chaineFormule(c)}`);
async function albumsParMbid(ids) {
  const res = new Map();
  const uniques = [...new Set(ids.filter(cleAlbumValide))];
  for (let i = 0; i < uniques.length; i += 30) {
    const lot = uniques.slice(i, i + 30);
    const recs = await chercherTout(TABLE_ALBUMS, ouFormule(lot.map(conditionCle)), [FAL.titre, FAL.idMb, FAL.idDeezer, FAL.exemplaires], baseMusique());
    for (const r of recs) {
      const v = { albumId: r.id, titre: r.fields[FAL.titre], exIds: r.fields[FAL.exemplaires] || [] };
      if (r.fields[FAL.idMb]) res.set(r.fields[FAL.idMb], v);
      if (r.fields[FAL.idDeezer]) res.set("dz:" + r.fields[FAL.idDeezer], v);
    }
  }
  return res;
}

async function supportsDesExemplaires(exIds) {
  const parId = new Map();
  for (let i = 0; i < exIds.length; i += 40) {
    const lot = exIds.slice(i, i + 40);
    const recs = await chercherTout(TABLE_EX_MUSIQUE, ouFormule(lot.map((id) => `RECORD_ID()=${chaineFormule(id)}`)), [FEM.support, FEM.emplacement], baseMusique());
    for (const r of recs) parId.set(r.id, { support: r.fields[FEM.support] || null, emplacement: r.fields[FEM.emplacement] || null });
  }
  return parId;
}

// ----- /musique-chercher -----
// Recherche MusicBrainz : une ligne par album (release group), en gardant l'édition la plus pertinente,
// de préférence un CD français. Renvoie [{ r, rg }].
const VIDEO = /DVD|Blu-ray|VHS|HD-DVD|LaserDisc/i;
const estVideo = (r) => (r.media || []).length > 0 && (r.media || []).every((m) => VIDEO.test(m.format || ""));
async function lignesMusicbrainz({ codeBarres, q, artiste }, limite = 8, options = {}) {
  const parties = [];
  if (codeBarres) parties.push(`barcode:${codeBarres}`);
  else if (q) parties.push(`release:(${lucene(q)})`);
  if (artiste) parties.push(`artist:(${lucene(artiste)})`);
  if (!parties.length) return [];
  const data = await musicbrainz("release", { query: parties.join(" AND "), limit: "25" }, options);
  return lignesDepuisReleases((data && data.releases) || [], limite);
}

function lignesDepuisReleases(releases, limite = 8) {
  const parRg = new Map();
  // Les éditions vidéo (concert en DVD…) ne sont gardées que s'il n'y a rien d'autre.
  const audio = releases.filter((r) => !estVideo(r));
  for (const r of audio.length ? audio : releases) {
    const rg = r["release-group"];
    if (!rg || !MBID.test(rg.id || "")) continue;
    const bonus = (r.country === "FR" ? 2 : 0) + ((r.media || []).some((m) => /CD/.test(m.format || "")) ? 1 : 0);
    const score = (r.score || 0) + bonus;
    const actuel = parRg.get(rg.id);
    if (actuel && actuel.score >= score) continue;
    parRg.set(rg.id, { score, r, rg });
  }
  return [...parRg.values()].sort((a, b) => b.score - a.score).slice(0, limite);
}

// Transforme des lignes MusicBrainz en candidats pour l'écran, en signalant ce qui est déjà dans la CDthèque.
// groupes : tableau de tableaux de lignes ; renvoie le même découpage.
async function candidatsCd(groupes) {
  const existants = await albumsParMbid(groupes.flat().map((l) => l.rg.id));
  const exIds = [...existants.values()].flatMap((v) => v.exIds);
  const exemplaires = exIds.length ? await supportsDesExemplaires(exIds) : new Map();
  return groupes.map((lignes) =>
    lignes.map(({ r, rg }) => {
      const deja = existants.get(rg.id);
      return {
        releaseId: r.id,
        titre: r.title || rg.title || "",
        artistes: nomArtistes(r["artist-credit"]),
        annee: anneeDe(r.date) || anneeDe(rg["first-release-date"]),
        pays: r.country || null,
        format: formatDisques(r.media),
        label: ((r["label-info"] || [])[0] || {}).label ? r["label-info"][0].label.name : null,
        codeBarres: r.barcode || null,
        type: typeAlbum(rg),
        pochette: pochetteRg(rg.id),
        dejaDansLaBase: deja
          ? { titre: deja.titre, exemplaires: deja.exIds.map((id) => exemplaires.get(id)).filter(Boolean) }
          : null,
      };
    })
  );
}

const codeBarresDe = (v) => {
  const chiffres = String(v || "").replace(/[\s-]/g, "");
  return /^\d{8,14}$/.test(chiffres) ? chiffres : null;
};

async function chercherCd(session, corps) {
  exigerAdmin(session);
  const q = typeof corps.q === "string" ? corps.q.trim().slice(0, 120) : "";
  const artiste = typeof corps.artiste === "string" ? corps.artiste.trim().slice(0, 120) : "";
  const codeBarres = codeBarresDe(q);
  if (!codeBarres && q.length < 2 && artiste.length < 2) throw new HttpError(400, "Tape un titre, un artiste ou un code-barres");
  const lignes = await lignesMusicbrainz({ codeBarres, q, artiste });
  const [candidats] = await candidatsCd([lignes]);
  return { codeBarres, candidats };
}

// ----- /musique-candidats : résultats de recherche lus par le navigateur -----
const MB_CORPS_MAX = 400_000;
const texteMb = (v, max = 300) => (typeof v === "string" ? v.slice(0, max) : undefined);
const tableauMb = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
function creditsMb(v) {
  return tableauMb(v, 20)
    .filter((c) => c && typeof c === "object")
    .map((c) => ({
      name: texteMb(c.name, 200),
      joinphrase: texteMb(c.joinphrase, 20),
      artist: c.artist && typeof c.artist === "object" ? { id: MBID.test(c.artist.id || "") ? c.artist.id : undefined, name: texteMb(c.artist.name, 200) } : undefined,
    }));
}
function groupeMb(rg) {
  if (!rg || typeof rg !== "object" || !MBID.test(rg.id || "")) return undefined;
  return {
    id: rg.id,
    title: texteMb(rg.title),
    "first-release-date": texteMb(rg["first-release-date"], 10),
    "primary-type": texteMb(rg["primary-type"], 30),
    "secondary-types": tableauMb(rg["secondary-types"], 5).filter((t) => typeof t === "string").map((t) => t.slice(0, 30)),
  };
}
// Ne garde d'une fiche « release » envoyée par le navigateur que ce que le serveur utilise.
function releaseMb(r, { pistes = false } = {}) {
  if (!r || typeof r !== "object" || !MBID.test(r.id || "")) return null;
  return {
    id: r.id,
    title: texteMb(r.title),
    date: texteMb(r.date, 10),
    country: texteMb(r.country, 4),
    score: Number.isFinite(r.score) ? r.score : 0,
    barcode: codeBarresDe(r.barcode),
    "artist-credit": creditsMb(r["artist-credit"]),
    "release-group": groupeMb(r["release-group"]),
    "label-info": tableauMb(r["label-info"], 3).map((l) => ({ label: l && l.label && typeof l.label === "object" ? { name: texteMb(l.label.name, 200) } : undefined })),
    genres: tableauMb(r.genres, 20).map((g) => ({ name: texteMb(g && g.name, 60) })),
    "cover-art-archive": { front: !!(r["cover-art-archive"] && r["cover-art-archive"].front === true) },
    media: tableauMb(r.media, 12).map((m) => ({
      format: texteMb(m && m.format, 30),
      title: texteMb(m && m.title, 200),
      tracks: pistes ? tableauMb(m && m.tracks, 150).map((t) => ({ number: texteMb(String((t && (t.number || t.position)) || ""), 10), title: texteMb(t && t.title, 200) || "", length: Number.isFinite(t && t.length) ? t.length : undefined })) : [],
    })),
  };
}

async function candidatsDepuisNavigateur(session, corps) {
  exigerAdmin(session);
  if (!Array.isArray(corps.groupes) || !corps.groupes.length || corps.groupes.length > 20) throw new HttpError(400, "Groupes invalides");
  const groupes = corps.groupes.map((g) => lignesDepuisReleases(tableauMb(g, 25).map((r) => releaseMb(r)).filter(Boolean), Number(corps.limite) === 3 ? 3 : 8));
  return { groupes: await candidatsCd(groupes) };
}

// ----- Deezer : secours gratuit et sans clé, bien fourni en albums français (pochettes, pistes, label) -----
// Limite : 50 requêtes par 5 secondes. Appelé par le serveur, car Deezer n'autorise pas les navigateurs (CORS).
async function deezer(chemin, params = {}) {
  const url = new URL(`https://api.deezer.com/${chemin}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const r = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) {
    console.error("Deezer", chemin.split("/")[0], r.status);
    throw new HttpError(502, "Deezer n'a pas répondu");
  }
  const d = await r.json();
  if (d && d.error) {
    if (d.error.code === 800) return null; // rien trouvé
    if (d.error.code === 4) throw new HttpError(503, "Deezer est occupé, réessaie dans quelques secondes");
    throw new HttpError(502, "Deezer n'a pas répondu");
  }
  return d;
}

// Pochettes : seulement les serveurs d'images de Deezer.
const urlDeezer = (u) => {
  try {
    const url = new URL(u);
    return url.protocol === "https:" && /(^|\.)dzcdn\.net$/.test(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
};
const typeDeezer = (t) => (t === "compile" ? "Compilation" : t === "ep" || t === "single" ? "Single / EP" : "Album");
const guillemets = (t) => String(t).replace(/"/g, " ");
const artisteUtile = (a) => (a && !/^various artists$/i.test(a) ? a : "");
// Un même disque peut avoir un code EAN à 13 chiffres ou UPC à 12 (sans le 0 de tête).
const variantesCode = (c) => [...new Set([c, c.length === 12 ? "0" + c : null, c.length === 13 && c[0] === "0" ? c.slice(1) : null].filter(Boolean))];

// Même enchaînement que pour MusicBrainz : code-barres, puis titre + artiste, puis titre seul. 3 albums au plus.
async function albumsDeezer(lu) {
  const trouves = new Map();
  if (lu.codeBarres) {
    for (const code of variantesCode(lu.codeBarres)) {
      const a = await deezer(`album/upc:${code}`);
      if (a && a.id) {
        trouves.set(a.id, a);
        break;
      }
    }
  }
  const artiste = artisteUtile(lu.artiste);
  const essais = [];
  if (lu.titre && artiste) essais.push(`artist:"${guillemets(artiste)}" album:"${guillemets(lu.titre)}"`, `${lu.titre} ${artiste}`);
  if (lu.titre) essais.push(lu.titre);
  else if (artiste) essais.push(`artist:"${guillemets(artiste)}"`);
  for (const q of essais) {
    if (trouves.size) break;
    const d = await deezer("search/album", { q, limit: "5" });
    for (const a of (d && d.data) || []) if (a && a.id) trouves.set(a.id, a);
  }
  return [...trouves.values()].slice(0, 3);
}

async function chercherDeezer(session, corps) {
  exigerAdmin(session);
  if (!Array.isArray(corps.disques) || !corps.disques.length || corps.disques.length > 20) throw new HttpError(400, "Disques invalides");
  const texte = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 120) : null);
  const lus = corps.disques.map((d) => ({ titre: texte(d && d.titre), artiste: texte(d && d.artiste), codeBarres: codeBarresDe(d && d.codeBarres) }));
  const trouves = [];
  for (const lu of lus) {
    try {
      trouves.push({ albums: lu.titre || lu.artiste || lu.codeBarres ? await albumsDeezer(lu) : [] });
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      trouves.push({ albums: [], erreur: e.message });
    }
  }
  const existants = await albumsParMbid(trouves.flatMap((t) => t.albums.map((a) => "dz:" + a.id)));
  const exIds = [...existants.values()].flatMap((v) => v.exIds);
  const exemplaires = exIds.length ? await supportsDesExemplaires(exIds) : new Map();
  return {
    disques: trouves.map((t) => ({
      erreur: t.erreur || null,
      candidats: t.albums.map((a) => {
        const deja = existants.get("dz:" + a.id);
        return {
          releaseId: "dz:" + a.id,
          source: "deezer",
          titre: String(a.title || "").slice(0, 300),
          artistes: String((a.artist && a.artist.name) || "").slice(0, 300),
          annee: anneeDe(a.release_date),
          pays: null,
          format: "trouvé sur Deezer",
          label: a.label ? String(a.label).slice(0, 200) : null,
          codeBarres: codeBarresDe(a.upc),
          type: typeDeezer(a.record_type),
          pochette: urlDeezer(a.cover_medium),
          dejaDansLaBase: deja ? { titre: deja.titre, exemplaires: deja.exIds.map((id) => exemplaires.get(id)).filter(Boolean) } : null,
        };
      }),
    })),
  };
}

// Fiche Deezer complète mise au format d'une « release » MusicBrainz, pour réutiliser l'import.
function releaseDepuisDeezer(a) {
  const nom = String((a.artist && a.artist.name) || "").slice(0, 200);
  const date = typeof a.release_date === "string" ? a.release_date.slice(0, 10) : undefined;
  const cle = "dz:" + a.id;
  return {
    id: cle,
    deezerId: String(a.id),
    title: String(a.title || "").slice(0, 300),
    date,
    barcode: codeBarresDe(a.upc),
    "artist-credit": nom ? [{ name: nom, artist: { id: null, name: nom } }] : [],
    "release-group": { id: cle, title: String(a.title || "").slice(0, 300), "first-release-date": date, "primary-type": a.record_type === "ep" || a.record_type === "single" ? "EP" : "Album", "secondary-types": a.record_type === "compile" ? ["Compilation"] : [] },
    "label-info": a.label ? [{ label: { name: String(a.label).slice(0, 200) } }] : [],
    genres: ((a.genres && a.genres.data) || []).slice(0, 10).map((g) => ({ name: String((g && g.name) || "").slice(0, 60) })),
    media: [{ format: "CD", tracks: ((a.tracks && a.tracks.data) || []).slice(0, 150).map((t, i) => ({ number: String(i + 1), title: String((t && t.title) || "").slice(0, 200), length: Number.isFinite(t && t.duration) ? t.duration * 1000 : undefined })) }],
    pochetteDeezer: urlDeezer(a.cover_xl || a.cover_big),
  };
}

// ----- /musique-analyser-photo : pochette, dos du boîtier ou tranches, lus par OpenAI -----
// Même quota journalier que les photos de films (compteur partagé). N'écrit rien dans Airtable.
const CD_PHOTO_MAX = 15; // disques retenus par photo (chaque disque = 1 appel MusicBrainz, à 1 par seconde)
const SCHEMA_PHOTO_CD = {
  type: "object",
  additionalProperties: false,
  required: ["disques"],
  properties: {
    disques: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["titre", "artiste", "code_barres", "support", "confiance"],
        properties: {
          titre: { type: ["string", "null"] },
          artiste: { type: ["string", "null"] },
          code_barres: { type: ["string", "null"] },
          support: { type: "string", enum: [...SUPPORTS_MUSIQUE, "inconnu"] },
          confiance: { type: "string", enum: ["haute", "moyenne", "basse"] },
        },
      },
    },
  },
};
const CONSIGNE_PHOTO_CD = `Tu reçois la photo d'un ou plusieurs disques de musique (CD, vinyles, coffrets) : pochette de face, dos du boîtier avec code-barres, ou une étagère vue par les tranches.
Les boîtiers peuvent être debout, couchés ou à l'envers : lis le texte dans tous les sens.
Liste chaque disque dont tu peux lire le titre de l'album ou le code-barres, de gauche à droite puis de haut en bas.
- titre : le titre de l'album tel qu'on le chercherait sur MusicBrainz, sans le nom de l'artiste ; null si illisible. Corrige les fautes de lecture évidentes, n'invente rien.
- artiste : l'artiste ou le groupe principal ; « Various Artists » pour une compilation multi-artistes ; null si illisible.
- code_barres : seulement si les chiffres sous le code-barres sont nettement lisibles (8 à 14 chiffres, sans espaces), sinon null. Ne devine jamais un chiffre.
- support : CD, Vinyle, Coffret CD (plusieurs CD dans un même coffret), Cassette, SACD, ou "inconnu".
- confiance : haute si titre et artiste sont nets, basse si tu devines.
Ignore les disques coupés au bord de la photo dont tu ne lis rien d'utile, les noms de maisons de disques et les numéros de catalogue. Ne compte qu'une fois un même disque.`;

async function analyserPhotoCd(session, corps) {
  exigerAdmin(session);
  const image = corps.image;
  if (typeof image !== "string" || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image))
    throw new HttpError(400, "Image invalide (JPEG, PNG ou WebP attendu)");
  if (image.length > PHOTO_IMAGE_MAX) throw new HttpError(413, "Photo trop lourde, réduis-la");
  if (!env("OPENAI_API_KEY")) throw new HttpError(503, "Lecture de photo non configurée (OpenAI)");

  // Quota avant tout appel payant (même compteur que les photos de films).
  const jour = new Date().toISOString().slice(0, 10);
  const cle = `photo:total:${jour}`;
  const compteur = await lireCompteur(cle, 24 * HEURE);
  if (compteur.nombre >= Number(env("PHOTOS_QUOTA_JOUR", 30))) throw new HttpError(429, "Quota de photos du jour atteint");
  await incrementerCompteur(cle, compteur);

  const { resultat, usage } = await openaiJson(
    env("OPENAI_MODELE_VISION", "gpt-6.1-terra"),
    [
      { type: "input_text", text: CONSIGNE_PHOTO_CD },
      { type: "input_image", image_url: image, detail: "high" },
    ],
    "disques",
    SCHEMA_PHOTO_CD,
    PHOTO_SORTIE_MAX,
    env("OPENAI_EFFORT_VISION"),
    PHOTO_DELAI_MS
  );
  const texte = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 120) : null);
  const disques = (Array.isArray(resultat.disques) ? resultat.disques : [])
    .map((d) => ({
      titre: texte(d.titre),
      artiste: texte(d.artiste),
      codeBarres: codeBarresDe(d.code_barres),
      support: SUPPORTS_MUSIQUE.includes(d.support) ? d.support : null,
      confiance: ["haute", "moyenne", "basse"].includes(d.confiance) ? d.confiance : "basse",
    }))
    .filter((d) => d.codeBarres || d.titre || d.artiste)
    .slice(0, CD_PHOTO_MAX);

  // Séquentiel : MusicBrainz n'accepte qu'une requête par seconde. Au-delà de l'échéance, les disques
  // restants sont renvoyés « à réessayer » : l'écran propose alors un bouton Réessayer (route musique-chercher).
  // rechercher:false : le navigateur cherche lui-même sur MusicBrainz (voir /musique-candidats).
  const rechercher = corps.rechercher !== false;
  const echeance = Date.now() + Number(env("CD_PHOTO_BUDGET_MS", 60000));
  const groupes = [];
  for (const d of disques) {
    if (!rechercher) {
      groupes.push([]);
      continue;
    }
    let lignes = [];
    try {
      const opt = { echeance };
      if (Date.now() > echeance) throw new HttpError(503, "Pas eu le temps de chercher ce disque");
      if (d.codeBarres) lignes = await lignesMusicbrainz({ codeBarres: d.codeBarres }, 3, opt);
      // code-barres inconnu ou absent : titre + artiste (sauf « Various Artists »), puis titre seul
      const artiste = d.artiste && !/^various artists$/i.test(d.artiste) ? d.artiste : "";
      if (!lignes.length && (d.titre || artiste)) lignes = await lignesMusicbrainz({ q: d.titre || "", artiste }, 3, opt);
      if (!lignes.length && d.titre && artiste) lignes = await lignesMusicbrainz({ q: d.titre }, 3, opt);
    } catch (e) {
      if (e instanceof HttpError && e.status === 503) d.erreur = e.message;
      else throw e;
    }
    groupes.push(lignes);
  }
  const candidats = rechercher ? await candidatsCd(groupes) : groupes;
  return {
    disques: disques.map((d, i) => ({ lu: { titre: d.titre, artiste: d.artiste, codeBarres: d.codeBarres }, support: d.support, confiance: d.confiance, erreur: d.erreur || null, candidats: candidats[i] })),
    jetons: usage ? { entree: usage.input_tokens || 0, sortie: usage.output_tokens || 0 } : null,
  };
}

// ----- /musique-importer -----
function validerElementCd(e) {
  if (!e || typeof e !== "object") throw new HttpError(400, "Élément invalide");
  if (typeof e.releaseId !== "string" || !cleAlbumValide(e.releaseId)) throw new HttpError(400, "ID MusicBrainz invalide");
  if (!SUPPORTS_MUSIQUE.includes(e.support)) throw new HttpError(400, "Support invalide");
  const texte = (v, max) => (v === undefined || v === null || v === "" ? null : typeof v === "string" ? v.trim().slice(0, max) : (() => { throw new HttpError(400, "Champ texte invalide"); })());
  const release = e.release === undefined || e.release === null || !MBID.test(e.releaseId) ? null : releaseMb(e.release, { pistes: true });
  if (e.release && (!release || release.id !== e.releaseId)) throw new HttpError(400, "Fiche MusicBrainz invalide");
  const genresRg = Array.isArray(e.genresRg) ? e.genresRg.slice(0, 20).map((g) => ({ name: texteMb(g && g.name, 60) })) : null;
  return { releaseId: e.releaseId, support: e.support, edition: texte(e.edition, 200), emplacement: texte(e.emplacement, 100), doublon: e.doublon === true, release, genresRg };
}

const dureeTexte = (ms) => {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const s = Math.round(ms / 1000);
  return ` (${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")})`;
};

function pistesTexte(media) {
  const plusieurs = (media || []).length > 1;
  const lignes = [];
  let total = 0;
  (media || []).forEach((m, i) => {
    if (plusieurs) lignes.push(`— Disque ${i + 1}${m.title ? " : " + m.title : ""}`);
    for (const t of m.tracks || []) {
      total += t.length || 0;
      lignes.push(`${t.number || t.position}. ${t.title}${dureeTexte(t.length)}`);
    }
  });
  return { texte: lignes.join("\n").slice(0, 20000), minutes: total ? Math.round(total / 60000) : null };
}

// Artistes : une lecture pour tout le lot, puis création groupée de ceux qui manquent.
// credits : liste d'« artist-credit » MusicBrainz ; renvoie Map(MBID artiste → identifiant Airtable).
const cleArtiste = (c) => (c && c.artist ? (MBID.test(c.artist.id || "") ? c.artist.id : c.artist.name ? "nom:" + c.artist.name.toLowerCase() : null) : null);
async function idsArtistes(credits) {
  const parMbid = new Map();
  const parNom = new Map(); // artistes venus de Deezer, sans ID MusicBrainz : retrouvés par leur nom
  for (const c of credits.flat()) {
    if (c && c.artist && MBID.test(c.artist.id || "")) parMbid.set(c.artist.id, c.artist.name);
    else if (c && c.artist && c.artist.name) parNom.set("nom:" + c.artist.name.toLowerCase(), c.artist.name);
  }
  const ids = new Map();
  const noms = [...parNom.keys()];
  for (let i = 0; i < noms.length; i += 30) {
    const lot = noms.slice(i, i + 30);
    const recs = await chercherTout(TABLE_ARTISTES, ouFormule(lot.map((k) => `LOWER({${FAR.nom}})=${chaineFormule(k.slice(4))}`)), [FAR.nom], baseMusique());
    for (const r of recs) ids.set("nom:" + String(r.fields[FAR.nom] || "").toLowerCase(), r.id);
  }
  const nomsManquants = noms.filter((k) => !ids.has(k));
  const creesNoms = await creerLot(TABLE_ARTISTES, nomsManquants.map((k) => ({ [FAR.nom]: parNom.get(k) })), baseMusique());
  nomsManquants.forEach((k, i) => ids.set(k, creesNoms[i].id));
  const mbids = [...parMbid.keys()];
  for (let i = 0; i < mbids.length; i += 30) {
    const lot = mbids.slice(i, i + 30);
    const recs = await chercherTout(TABLE_ARTISTES, ouFormule(lot.map((id) => `{${FAR.idMb}}=${chaineFormule(id)}`)), [FAR.idMb], baseMusique());
    for (const r of recs) ids.set(r.fields[FAR.idMb], r.id);
  }
  const manquants = mbids.filter((id) => !ids.has(id));
  const crees = await creerLot(TABLE_ARTISTES, manquants.map((id) => ({ [FAR.nom]: id === ARTISTES_DIVERS ? "Artistes divers" : parMbid.get(id), [FAR.idMb]: id })), baseMusique());
  manquants.forEach((id, i) => ids.set(id, crees[i].id));
  return ids;
}

// Import groupé : MusicBrainz est relu pour chaque album (1 requête par seconde), mais Airtable ne reçoit
// qu'une poignée d'appels pour tout le lot (lectures groupées, créations par 10).
async function importerCd(session, corps) {
  exigerAdmin(session);
  if (!Array.isArray(corps.elements) || !corps.elements.length) throw new HttpError(400, "Rien à importer");
  if (corps.elements.length > IMPORT_CD_MAX) throw new HttpError(400, `${IMPORT_CD_MAX} albums maximum par import`);
  const elements = corps.elements.map(validerElementCd);
  const jour = new Date().toISOString().slice(0, 10);
  const resultats = new Array(elements.length);
  const erreur = (k, err) => {
    if (!(err instanceof HttpError)) console.error("Import CD", elements[k].releaseId, err.message);
    resultats[k] = { releaseId: elements[k].releaseId, statut: "erreur", message: err instanceof HttpError ? err.message : "Erreur d'import" };
  };

  // 1) MusicBrainz, une édition après l'autre.
  const infos = [];
  for (const [k, e] of elements.entries()) {
    try {
      let r;
      if (DEEZER_ID.test(e.releaseId)) {
        const a = await deezer(`album/${e.releaseId.slice(3)}`);
        if (!a || !a.id) throw new HttpError(404, "Album introuvable sur Deezer");
        r = releaseDepuisDeezer(a);
      } else {
        r = e.release || (await musicbrainz(`release/${e.releaseId}`, { inc: "artist-credits labels recordings release-groups genres" }));
      }
      if (!r || !r["release-group"] || !cleAlbumValide(r["release-group"].id)) throw new HttpError(404, "Album introuvable sur MusicBrainz");
      infos[k] = r;
    } catch (err) {
      erreur(k, err);
    }
  }

  try {
    // 2) Ce qui existe déjà (2 lectures pour tout le lot), et les doublons, y compris à l'intérieur du lot.
    const existants = await albumsParMbid(infos.filter(Boolean).map((r) => r["release-group"].id));
    const exIds = [...existants.values()].flatMap((v) => v.exIds);
    const exemplairesExistants = exIds.length ? await supportsDesExemplaires(exIds) : new Map();
    const supports = new Map([...existants].map(([rg, v]) => [rg, new Set(v.exIds.map((id) => (exemplairesExistants.get(id) || {}).support).filter(Boolean))]));
    const aCreer = new Map(); // rg → r
    const exemplaires = []; // { k, e, r, rg }
    for (const [k, e] of elements.entries()) {
      const r = infos[k];
      if (!r) continue;
      const rg = r["release-group"].id;
      const sup = supports.get(rg) || new Set();
      if (sup.has(e.support) && !e.doublon) {
        resultats[k] = { releaseId: e.releaseId, statut: "doublon", titre: (existants.get(rg) || {}).titre || r["release-group"].title, message: `Déjà présent en ${e.support}` };
        continue;
      }
      sup.add(e.support);
      supports.set(rg, sup);
      if (!existants.has(rg) && !aCreer.has(rg)) aCreer.set(rg, r);
      exemplaires.push({ k, e, r, rg });
    }

    // 3) Nouveaux albums : artistes (1 lecture + 1 création groupée), puis albums 10 par appel.
    const artistes = await idsArtistes([...aCreer.values()].map((r) => r["artist-credit"] || []));
    const nouveaux = [];
    for (const [rg, r] of aCreer) {
      let genres = genresMusique(r.genres);
      const e = elements[exemplaires.find((x) => x.rg === rg).k];
      if (!genres.length && e.release) genres = genresMusique(e.genresRg); // lu par le navigateur, pas de relance serveur
      else if (!genres.length && MBID.test(rg)) {
        try {
          const g = await musicbrainz(`release-group/${rg}`, { inc: "genres" });
          genres = genresMusique(g && g.genres);
        } catch {
          genres = []; // les genres sont facultatifs
        }
      }
      const pistes = pistesTexte(r.media);
      const label = ((r["label-info"] || []).find((l) => l.label) || {}).label;
      const champs = {
        [FAL.titre]: r["release-group"].title || r.title,
        [FAL.artistes]: [...new Set((r["artist-credit"] || []).map((c) => artistes.get(cleArtiste(c))).filter(Boolean))],
        [FAL.annee]: anneeDe(r["release-group"]["first-release-date"]) || anneeDe(r.date),
        [FAL.genres]: genres,
        [FAL.type]: typeAlbum(r["release-group"]),
        [FAL.label]: label ? label.name : undefined,
        [FAL.pistes]: pistes.texte || undefined,
        [FAL.duree]: pistes.minutes || undefined,
        ...(r.deezerId ? { [FAL.idDeezer]: r.deezerId } : { [FAL.idMb]: rg }),
        // Pochette de l'édition si elle existe, sinon celle de l'album (Airtable en fait une copie, Neon garde l'adresse).
        [FAL.pochette]: r.deezerId
          ? r.pochetteDeezer ? [{ url: r.pochetteDeezer }] : undefined
          : [{ url: r["cover-art-archive"] && r["cover-art-archive"].front ? `https://coverartarchive.org/release/${r.id}/front-500` : pochetteRg(rg, 500) }],
      };
      for (const c of Object.keys(champs)) if (champs[c] === undefined || champs[c] === null || (Array.isArray(champs[c]) && !champs[c].length)) delete champs[c];
      nouveaux.push({ rg, champs });
    }
    const albums = await creerLot(TABLE_ALBUMS, nouveaux.map((n) => n.champs), baseMusique());
    nouveaux.forEach((n, i) => existants.set(n.rg, { albumId: albums[i].id, titre: n.champs[FAL.titre], exIds: [], cree: true }));

    // 4) Exemplaires, 10 par appel.
    const recs = await creerLot(TABLE_EX_MUSIQUE, exemplaires.map(({ e, r, rg }) => {
      const album = existants.get(rg);
      return {
        [FEM.nom]: `${album.titre} — ${e.support}`,
        [FEM.album]: [album.albumId],
        [FEM.support]: e.support,
        ...(MBID.test(r.id) ? { [FEM.idRelease]: r.id } : {}),
        ...(r.barcode ? { [FEM.codeBarres]: r.barcode } : {}),
        ...(e.edition ? { [FEM.edition]: e.edition } : {}),
        ...(e.emplacement ? { [FEM.emplacement]: e.emplacement } : {}),
        [FEM.notes]: `Ajouté depuis l'app le ${jour}${r.deezerId ? " (fiche Deezer)" : ""}`,
      };
    }), baseMusique());
    const vus = new Set();
    exemplaires.forEach(({ k, e, rg }, i) => {
      const album = existants.get(rg);
      resultats[k] = { releaseId: e.releaseId, statut: album.cree && !vus.has(rg) ? "album_et_exemplaire" : "exemplaire", titre: album.titre, albumId: album.albumId, exemplaireId: recs[i].id };
      vus.add(rg);
    });
  } catch (err) {
    for (const k of elements.keys()) if (!resultats[k]) erreur(k, err);
  }
  oublier("musique:");
  return { resultats };
}

// ----- /musique-catalogue -----
async function catalogueMusique() {
  // Gardé 2 min en cache (vidé par un import) : ouvrir l'onglet plusieurs fois ne coûte pas 3 appels à chaque fois.
  const [albums, artistes, exemplaires] = await enCache("musique:catalogue", 2 * 60000, () => Promise.all([
    chercherTout(TABLE_ALBUMS, "", [FAL.titre, FAL.artistes, FAL.annee, FAL.pochette, FAL.genres, FAL.type, FAL.label, FAL.pistes, FAL.duree, FAL.tags, FAL.exemplaires], baseMusique()),
    chercherTout(TABLE_ARTISTES, "", [FAR.nom], baseMusique()),
    chercherTout(TABLE_EX_MUSIQUE, "", [FEM.support, FEM.emplacement, FEM.edition, FEM.pretA], baseMusique()),
  ]));
  const nomDe = new Map(artistes.map((a) => [a.id, a.fields[FAR.nom] || ""]));
  const exDe = new Map(exemplaires.map((x) => [x.id, x.fields]));
  return {
    albums: albums.map((a) => {
      const f = a.fields;
      const p = (f[FAL.pochette] || [])[0];
      return {
        id: a.id,
        titre: f[FAL.titre] || "",
        artistes: (f[FAL.artistes] || []).map((id) => nomDe.get(id)).filter(Boolean),
        annee: f[FAL.annee] || null,
        pochette: p ? (p.thumbnails && p.thumbnails.large && p.thumbnails.large.url) || p.url : null,
        genres: f[FAL.genres] || [],
        tags: f[FAL.tags] || [],
        type: f[FAL.type] || null,
        label: f[FAL.label] || null,
        duree: f[FAL.duree] || null,
        pistes: f[FAL.pistes] || "",
        ajout: a.createdTime || null,
        exemplaires: (f[FAL.exemplaires] || [])
          .map((id) => exDe.get(id))
          .filter(Boolean)
          .map((x) => ({ support: x[FEM.support] || null, emplacement: x[FEM.emplacement] || null, edition: x[FEM.edition] || null, pretA: x[FEM.pretA] || null })),
      };
    }),
  };
}

// Exporté pour les tests uniquement.
export const _interne = { viderCache: () => cache.clear(), appelsAirtable: () => appelsAirtable, nomsPersonnes, genresDemandes, formuleVersSql, signer, chaineFormule, verifierJetonGoogle, cacheCles: () => cacheCles, similarite, scorer, raccourcis, genresMusique, typeAlbum, lucene };
