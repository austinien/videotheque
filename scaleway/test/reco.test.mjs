// Tests de la recommandation interne : Airtable et OpenAI sont simulés (fetch remplacé).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const ORIGIN = "https://austinien.github.io";
Object.assign(process.env, {
  ALLOWED_ORIGIN: ORIGIN,
  AIRTABLE_BASE_ID: "appTEST",
  AIRTABLE_TOKEN: "patTEST",
  SESSION_SECRET: "s".repeat(40),
  OPENAI_API_KEY: "sk-test-secret",
  MAKE_RECOMMANDATION_URL: "https://hook.eu1.make.com/secret-reco",
});
const { handle, _interne } = await import("../handler.js");

let tables, appelsOpenAI, reponseOpenAI, appelsMake, appelsExternes = [], omdbQuotaApres = null;
function evaluer(formule, id, f) {
  if (!formule) return true;
  if (formule === "AND(NOT({À enrichir}),NOT({À vérifier}))") return !f["À enrichir"] && !f["À vérifier"];
  if (formule === "NOT({À vérifier})") return !f["À vérifier"];
  const k = /^\{Clé\}=("(?:[^"\\]|\\.)*")$/.exec(formule);
  if (k) return f["Clé"] === JSON.parse(k[1]);
  const conds = /^OR\((.*)\)$/.test(formule) ? formule.slice(3, -1).split(",") : [formule];
  return conds.some((c) => {
    const m = /^RECORD_ID\(\)=("rec\w+")$/.exec(c);
    if (!m) throw new Error("Formule non simulée : " + c);
    return id === JSON.parse(m[1]);
  });
}
globalThis.fetch = async (input, opts = {}) => {
  const url = new URL(String(input));
  const rep = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (url.hostname === "hook.eu1.make.com") {
    appelsMake.push(Object.fromEntries(url.searchParams));
    return new Response("Texte Make", { status: 200, headers: { "content-type": "text/plain" } });
  }
  if (url.hostname === "api.openai.com") {
    const corps = JSON.parse(opts.body);
    appelsOpenAI.push(corps);
    return rep(200, { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(reponseOpenAI) }] }] });
  }
  if (url.hostname === "api.themoviedb.org") {
    appelsExternes.push(url.pathname);
    const m = /^\/3\/(movie|tv)\/(\d+)\/external_ids$/.exec(url.pathname);
    const ids = { "movie/949": "tt0113277", "movie/76341": "tt1392190", "tv/1001": null };
    const cle = m && `${m[1]}/${m[2]}`;
    return cle in ids ? rep(200, { imdb_id: ids[cle] }) : rep(404, {});
  }
  if (url.hostname === "www.omdbapi.com") {
    appelsExternes.push("omdb:" + url.searchParams.get("i"));
    if (omdbQuotaApres !== null && omdbQuotaApres-- <= 0) return rep(401, { Response: "False", Error: "Request limit reached!" });
    const notes = { tt0113277: { imdbRating: "8.3", Metascore: "76" }, tt1392190: { imdbRating: "8.1", Metascore: "N/A" } };
    return rep(200, notes[url.searchParams.get("i")] ? { Response: "True", ...notes[url.searchParams.get("i")] } : { Response: "False", Error: "Incorrect IMDb ID." });
  }
  assert.equal(url.hostname, "api.airtable.com");
  const [, , , table, id] = url.pathname.split("/").map(decodeURIComponent);
  const t = tables[table];
  const meth = opts.method || "GET";
  if (meth === "GET" && id) return t[id] ? rep(200, { id, fields: t[id] }) : rep(404, {});
  if (meth === "GET") {
    const formule = url.searchParams.get("filterByFormula");
    const max = Number(url.searchParams.get("maxRecords") || 1000);
    const recs = Object.entries(t).filter(([rid, f]) => evaluer(formule, rid, f)).slice(0, max);
    return rep(200, { records: recs.map(([rid, fields]) => ({ id: rid, fields: structuredClone(fields) })) });
  }
  if (meth === "DELETE") { delete t[id]; return rep(200, { id, deleted: true }); }
  const { fields } = JSON.parse(opts.body);
  if (meth === "PATCH") { Object.assign(t[id], fields); return rep(200, { id, fields: t[id] }); }
  if (meth === "POST") { const nid = "rec" + Math.random().toString(36).slice(2, 16).padEnd(14, "0"); t[nid] = { ...fields }; return rep(200, { id: nid, fields: t[nid] }); }
  throw new Error("méthode " + meth);
};

const ID = (s) => "rec" + s.padEnd(14, "0");
const TOM = ID("tom"), JULIEN = ID("julien"), M_TOM = ID("mtom"), M_JULIEN = ID("mjulien");
const G_ACTION = ID("gaction"), G_THRILLER = ID("gthriller"), G_HORREUR = ID("ghorreur"), G_COMEDIE = ID("gcomedie");
const HEAT = ID("heat"), MADMAX = ID("madmax"), CRASH = ID("crash"), RING = ID("ring"), AMOUR = ID("amour"), BROUILLON = ID("brouillon");
const NAS_SEUL = ID("nasseul"), NAS_VIEUX = ID("nasvieux");
const PACINO = ID("pacino"), DENIRO = ID("deniro"), MANN = ID("mann"), HARDY = ID("hardy");


// Création groupée d'Airtable ({ records: [...] }) : rejouée enregistrement par enregistrement sur le faux Airtable.
const fetchUnitaire = globalThis.fetch;
globalThis.fetch = async (input, opts = {}) => {
  const corps = opts.body && ["POST", "PATCH"].includes(opts.method) && new URL(String(input)).hostname === "api.airtable.com" ? JSON.parse(opts.body) : null;
  if (!corps || !Array.isArray(corps.records)) return fetchUnitaire(input, opts);
  assert.ok(corps.records.length <= 10, "Airtable accepte 10 enregistrements par appel");
  const records = [];
  for (const r of corps.records) {
    const url = opts.method === "PATCH" ? String(input) + "/" + r.id : input;
    records.push(await (await fetchUnitaire(url, { ...opts, body: JSON.stringify({ fields: r.fields, typecast: corps.typecast }) })).json());
  }
  return new Response(JSON.stringify({ records }), { status: 200, headers: { "content-type": "application/json" } });
};

beforeEach(async () => {
  _interne.viderCache();
  appelsOpenAI = [];
  appelsMake = [];
  delete process.env.RECO_MOTEUR;
  tables = {
    ACCES: {
      [TOM]: { Identifiant: "tom", "Prénom": ["Tom"], Membre: [M_TOM], Actif: true, Admin: true },
      [JULIEN]: { Identifiant: "julien", "Prénom": ["Julien"], Membre: [M_JULIEN], Actif: true },
    },
    COMPTEURS: {},
    MEMBRES: { [M_TOM]: { "Prénom": "Tom" }, [M_JULIEN]: { "Prénom": "Julien" } },
    GENRES: {
      [G_ACTION]: { Genre: "Action" }, [G_THRILLER]: { Genre: "Thriller" },
      [G_HORREUR]: { Genre: "Horreur" }, [G_COMEDIE]: { Genre: "Comédie" },
    },
    PERSONNES: { [PACINO]: { Nom: "Al Pacino" }, [DENIRO]: { Nom: "Robert De Niro" }, [MANN]: { Nom: "Michael Mann" }, [HARDY]: { Nom: "Tom Hardy" } },
    FILMS: {
      [HEAT]: {
        Titre: "Heat", "Année": 1995, "Durée": 170, Genres: [G_ACTION, G_THRILLER], "Tags / ambiance": ["Tendu"],
        "Acteurs principaux": [PACINO, DENIRO], "Réalisateurs": [MANN],
        "Résumé IA": "Un braqueur méthodique et un flic obsédé se traquent dans Los Angeles.", Synopsis: "Long synopsis TMDb de Heat.",
        Affiche: [{ url: "https://dl.airtable.com/heat.jpg", thumbnails: { large: { url: "https://dl.airtable.com/heat-large.jpg" } } }],
      },
      [MADMAX]: { "Résumé IA": "Dans un désert, Furiosa fuit avec Max.", Titre: "Mad Max: Fury Road", "Année": 2015, "Durée": 120, Genres: [G_ACTION], "Acteurs principaux": [HARDY] },
      [CRASH]: { Titre: "Crash", "Année": 1996, "Durée": 100, Genres: [G_THRILLER] },
      [RING]: { Titre: "Ring", "Année": 1998, "Durée": 96, Genres: [G_HORREUR] },
      [AMOUR]: { Titre: "Amour & Amnésie", "Année": 2004, "Durée": 99, Genres: [G_COMEDIE] },
      [BROUILLON]: { Titre: "Brouillon", Genres: [G_ACTION], "À vérifier": true },
      [NAS_SEUL]: { Titre: "Fichier du NAS", "Année": 2001, Genres: [G_ACTION], "À enrichir": true, Synopsis: "Un synopsis TMDb très long ".repeat(20) },
      [NAS_VIEUX]: { Titre: "Ancien film passé au NAS", "Année": 1990, Genres: [G_ACTION], "Résumé IA": "Ancienne fiche." },
    },
    EXEMPLAIRES: {
      [ID("ex1")]: { Film: [HEAT], Support: "DVD" },
      [ID("ex2")]: { Film: [HEAT], Support: "NAS" },
      [ID("ex3")]: { Film: [NAS_SEUL], Support: "NAS" },
      [ID("ex4")]: { Film: [NAS_VIEUX], Support: "NAS" },
    },
    AVIS: {
      [ID("a1")]: { Membre: [M_TOM], Film: [MADMAX], Vu: true, "Note personnelle /10": 9 },
      [ID("a2")]: { Membre: [M_JULIEN], Film: [HEAT], Vu: true, Commentaire: "secret de Julien" },
    },
  };
});

const lire = (r) => JSON.parse(r.body);
async function appel(route, { corps, jeton } = {}) {
  return handle({
    httpMethod: "POST", path: "/" + route,
    headers: { Origin: ORIGIN, "X-Forwarded-For": "1.2.3.4", ...(jeton ? { Authorization: "Bearer " + jeton } : {}) },
    body: JSON.stringify(corps || {}),
  });
}
function jetonPour(recId) {
  const now = Math.floor(Date.now() / 1000);
  return _interne.signer({ r: recId, v: 0, iat: now, exp: now + 3600 });
}

test("action : seuls les films d'action sont envoyés à l'IA, avec les genres en clair", async () => {
  reponseOpenAI = { intro: "", choix: [{ id: HEAT, raison: "Un duel tendu entre un flic et un braqueur." }] };
  const r = await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "action" } });
  assert.equal(r.statusCode, 200, r.body);
  const consigne = appelsOpenAI[0].input[0].content[0].text;
  assert.match(consigne, /Heat \(1995\).*genres : Action, Thriller/);
  assert.match(consigne, /Mad Max/);
  assert.doesNotMatch(consigne, /Crash|Ring|Amour|Brouillon/);
  assert.doesNotMatch(consigne, /rec[a-z0-9]{14} \| .*genres : rec/); // jamais d'identifiants à la place des genres
  assert.equal(appelsOpenAI[0].text.format.name, "recommandation");
});

test("la réponse contient affiche, acteurs, réalisateurs et genres", async () => {
  reponseOpenAI = { intro: "Deux bons choix.", choix: [{ id: HEAT, raison: "R1" }, { id: MADMAX, raison: "R2" }] };
  const r = lire(await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "un film d'action" } }));
  assert.equal(r.intro, "Deux bons choix.");
  assert.deepEqual(r.films[0], {
    titre: "Heat", annee: 1995, duree: 170, serie: false, genres: ["Action", "Thriller"],
    acteurs: ["Al Pacino", "Robert De Niro"], realisateurs: ["Michael Mann"],
    affiche: "https://dl.airtable.com/heat-large.jpg", notes: { imdb: null, tmdb: null }, id: HEAT, vu: false, monAvis: null,
    avisFamille: [{ prenom: "Julien", note: null, commentaire: "secret de Julien", date: null }],
    exemplaires: [], resume: "Long synopsis TMDb de Heat.", raison: "R1",
  });
  assert.equal(r.films[1].acteurs[0], "Tom Hardy");
  assert.equal(r.films[1].affiche, null);
  assert.equal(r.films[1].resume, "Dans un désert, Furiosa fuit avec Max."); // sans synopsis TMDb : résumé IA
  assert.equal(r.films[1].vu, true); // vu par Tom
});

test("avis : seulement ceux du membre de la session ; absence d'avis = non vu", async () => {
  reponseOpenAI = { intro: "", choix: [] };
  await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "action", membre: "Julien" } });
  const consigne = appelsOpenAI[0].input[0].content[0].text;
  const [catalogue, avisDeTom] = consigne.split("AVIS DE Tom");
  assert.match(avisDeTom, /Mad Max.* \| vu, note 9\/10/);
  assert.doesNotMatch(avisDeTom, /Heat/); // absent de ses avis = non vu
  assert.match(avisDeTom, /absent de cette liste est non vu/);
  assert.match(catalogue, /Heat/);
  assert.doesNotMatch(consigne, /secret de Julien|Julien/);
});

test("jusqu'à 9 films, dans l'ordre de l'IA", async () => {
  // catalogue de 12 films d'action en plus
  const ids = [];
  for (let i = 0; i < 12; i++) { const id = ID("act" + "abcdefghijkl"[i]); ids.push(id); tables.FILMS[id] = { Titre: "Action " + i, Genres: [G_ACTION] }; }
  reponseOpenAI = { intro: "", choix: ids.map((id) => ({ id, raison: "r" })) };
  const r = lire(await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "action" } }));
  assert.deepEqual(r.films.map((f) => f.titre), Array.from({ length: 9 }, (_, i) => "Action " + i));
  assert.match(appelsOpenAI[0].input[0].content[0].text, /jusqu'à 9 films/);
  assert.equal(appelsOpenAI[0].text.format.schema.properties.choix.maxItems, 9);
});

test("identifiants inventés ou hors filtre ignorés, doublons retirés", async () => {
  reponseOpenAI = { intro: "", choix: [{ id: ID("invente"), raison: "x" }, { id: RING, raison: "x" }, { id: HEAT, raison: "ok" }, { id: HEAT, raison: "doublon" }] };
  const r = lire(await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "action" } }));
  assert.deepEqual(r.films.map((f) => f.titre), ["Heat"]);
});

test("genres exclus et demande sans genre", async () => {
  reponseOpenAI = { intro: "", choix: [] };
  await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "un truc sympa, pas d'horreur" } });
  let consigne = appelsOpenAI[0].input[0].content[0].text;
  assert.doesNotMatch(consigne, /Ring/);
  assert.match(consigne, /Amour/);
  await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "un film pour ce soir" } });
  consigne = appelsOpenAI[1].input[0].content[0].text;
  for (const t of ["Heat", "Mad Max", "Crash", "Ring", "Amour"]) assert.match(consigne, new RegExp(t));
});

test("détection des genres : pluriels, accents, synonymes, négation", () => {
  const g = ["Action", "Comédie", "Horreur", "Science-Fiction", "Crime"];
  const f = (d) => { const r = _interne.genresDemandes(d, g); return [[...r.inclus], [...r.exclus]]; };
  assert.deepEqual(f("action"), [["Action"], []]);
  assert.deepEqual(f("des comedies"), [["Comédie"], []]);
  assert.deepEqual(f("de la SF mais sans horreur"), [["Science-Fiction"], ["Horreur"]]);
  assert.deepEqual(f("un polar"), [["Crime"], []]);
  assert.deepEqual(f("un film calme"), [[], []]);
});

test("RECO_MOTEUR=make : retour à l'ancien scénario, texte brut", async () => {
  process.env.RECO_MOTEUR = "make";
  const r = await appel("recommandation", { jeton: jetonPour(JULIEN), corps: { demande: "action" } });
  assert.equal(r.body, "Texte Make");
  assert.deepEqual(appelsMake, [{ membre: "Julien", demande: "action" }]);
  assert.equal(appelsOpenAI.length, 0);
});

// ---------- Avis ----------
const avisDe = (membre, film) => Object.entries(tables.AVIS).filter(([, a]) => a.Membre.includes(membre) && a.Film.includes(film));

test("avis : mon avis à part, ceux de la famille sur la carte, jamais dans la consigne de l'IA", async () => {
  tables.AVIS[ID("a3")] = { Membre: [M_JULIEN], Film: [MADMAX], Vu: true, "Note personnelle /10": 6, Commentaire: "trop de bruit", "Date de dernier visionnage": "2026-11-02" };
  tables.AVIS[ID("a4")] = { Membre: [M_JULIEN], Film: [CRASH], Vu: false, "À voir en priorité": true }; // pas vu : pas affiché
  reponseOpenAI = { intro: "", choix: [{ id: HEAT, raison: "R1" }, { id: MADMAX, raison: "R2" }] };
  const r = lire(await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "action" } }));
  assert.equal(r.films[0].monAvis, null); // Julien a vu Heat, pas Tom
  assert.deepEqual(r.films[0].avisFamille.map((a) => a.prenom), ["Julien"]);
  assert.deepEqual(r.films[1].monAvis, { vu: true, note: 9, commentaire: "", date: null });
  assert.deepEqual(r.films[1].avisFamille, [{ prenom: "Julien", note: 6, commentaire: "trop de bruit", date: "2026-11-02" }]);
  assert.doesNotMatch(JSON.stringify(r), /rec(mtom|mjulien)/); // pas d'identifiant de membre
  const consigne = appelsOpenAI[0].input[0].content[0].text;
  assert.doesNotMatch(consigne, /secret de Julien|trop de bruit|Julien/);
});

test("avis : création de mémoire (sans date), le membre vient de la session", async () => {
  const r = await appel("avis", { jeton: jetonPour(TOM), corps: { film: HEAT, note: 8, commentaire: "  Culte  ", date: null, membre: M_JULIEN } });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(lire(r).monAvis, { vu: true, note: 8, commentaire: "Culte", date: null });
  const tom = avisDe(M_TOM, HEAT);
  assert.equal(tom.length, 1);
  assert.deepEqual(tom[0][1].Membre, [M_TOM]);
  assert.equal(avisDe(M_JULIEN, HEAT)[0][1].Commentaire, "secret de Julien"); // intact
});

test("avis : un deuxième envoi modifie l'avis existant au lieu d'en créer un autre", async () => {
  const j = jetonPour(TOM);
  await appel("avis", { jeton: j, corps: { film: MADMAX, note: 7, date: "2026-12-01" } });
  const avant = Object.keys(tables.AVIS).length;
  const r = lire(await appel("avis", { jeton: j, corps: { film: MADMAX, note: 10, commentaire: "encore mieux", date: null } }));
  assert.equal(Object.keys(tables.AVIS).length, avant);
  assert.deepEqual(r.monAvis, { vu: true, note: 10, commentaire: "encore mieux", date: null });
});

test("avis : retirer son avis remet le film en « non vu », sans toucher aux autres", async () => {
  const r = await appel("avis", { jeton: jetonPour(TOM), corps: { film: MADMAX, supprimer: true } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(avisDe(M_TOM, MADMAX).length, 0);
  assert.equal(avisDe(M_JULIEN, HEAT).length, 1);
  const rj = await appel("avis", { jeton: jetonPour(JULIEN), corps: { film: MADMAX, supprimer: true } });
  assert.equal(rj.statusCode, 200);
});

test("avis : valeurs refusées", async () => {
  const j = jetonPour(TOM);
  for (const corps of [
    { film: HEAT, note: 0 }, { film: HEAT, note: 11 }, { film: HEAT, note: 7.5 }, { film: HEAT, note: "8" }, { film: HEAT },
    { film: HEAT, note: 8, date: "2026-02-30" }, { film: HEAT, note: 8, date: "2999-01-01" }, { film: HEAT, note: 8, commentaire: "x".repeat(1001) },
    { film: "pas-un-id", note: 8 },
  ]) assert.equal((await appel("avis", { jeton: j, corps })).statusCode, 400, JSON.stringify(corps));
  assert.equal((await appel("avis", { jeton: j, corps: { film: ID("inconnu"), note: 8 } })).statusCode, 404);
  assert.equal((await appel("avis", { corps: { film: HEAT, note: 8 } })).statusCode, 401);
  assert.equal(avisDe(M_TOM, HEAT).length, 0);
});

test("avis : un accès sans membre relié ne peut rien écrire", async () => {
  tables.ACCES[ID("orphelin")] = { Identifiant: "x", Actif: true };
  const r = await appel("avis", { jeton: jetonPour(ID("orphelin")), corps: { film: HEAT, note: 8 } });
  assert.equal(r.statusCode, 403);
});

test("chercher-film : par titre (sans accents), avec mon avis", async () => {
  const r = lire(await appel("chercher-film", { jeton: jetonPour(TOM), corps: { q: "mad" } }));
  assert.equal(r.films.length, 1);
  assert.equal(r.films[0].id, MADMAX);
  assert.equal(r.films[0].monAvis.note, 9);
  const a = lire(await appel("chercher-film", { jeton: jetonPour(TOM), corps: { q: "amnesie" } }));
  assert.equal(a.films[0].titre, "Amour & Amnésie");
  assert.equal(a.films[0].monAvis, null);
  const h = lire(await appel("chercher-film", { jeton: jetonPour(TOM), corps: { q: "heat" } }));
  assert.equal(h.films[0].affiche, "https://dl.airtable.com/heat-large.jpg");
  assert.equal(h.films[0].monAvis, null); // l'avis de Julien n'est pas « mon » avis
  assert.deepEqual(h.films[0].avisFamille, [{ prenom: "Julien", note: null, commentaire: "secret de Julien", date: null }]);
  const j = lire(await appel("chercher-film", { jeton: jetonPour(JULIEN), corps: { q: "heat" } }));
  assert.equal(j.films[0].monAvis.commentaire, "secret de Julien");
  assert.deepEqual(j.films[0].avisFamille, []);
  assert.equal((await appel("chercher-film", { jeton: jetonPour(TOM), corps: { q: "a" } })).statusCode, 400);
});

// ---------- Notes IMDb (OMDb) ----------
test("notes IMDb : réservé à l'admin, clé OMDb nécessaire", async () => {
  process.env.TMDB_TOKEN = "tmdb-test";
  delete process.env.OMDB_API_KEY;
  assert.equal((await appel("notes-imdb", { jeton: jetonPour(JULIEN) })).statusCode, 403);
  assert.equal((await appel("notes-imdb", { jeton: jetonPour(TOM) })).statusCode, 503);
});

test("notes IMDb : ID IMDb via TMDb, notes via OMDb, puis affichées sur les cartes", async () => {
  process.env.TMDB_TOKEN = "tmdb-test";
  process.env.OMDB_API_KEY = "omdb-secret";
  appelsExternes = [];
  omdbQuotaApres = null;
  Object.assign(tables.FILMS[HEAT], { "ID TMDb": 949 });
  Object.assign(tables.FILMS[MADMAX], { "ID TMDb": 76341, "ID IMDb": "tt1392190" });
  Object.assign(tables.FILMS[CRASH], { "Notes MAJ le": new Date().toISOString().slice(0, 10), "Note IMDb /10": 7 }); // récent : ignoré
  const r = await appel("notes-imdb", { jeton: jetonPour(TOM) });
  assert.equal(r.statusCode, 200, r.body);
  const b = lire(r);
  assert.equal(b.misAJour, 2);
  assert.equal(b.restants, 0);
  assert.equal(tables.FILMS[HEAT]["ID IMDb"], "tt0113277");
  assert.equal(tables.FILMS[HEAT]["Note IMDb /10"], 8.3);
  assert.equal(tables.FILMS[HEAT]["Note Metacritic /100"], 76);
  assert.equal(tables.FILMS[MADMAX]["Note IMDb /10"], 8.1);
  assert.equal(tables.FILMS[MADMAX]["Note Metacritic /100"], undefined);
  assert.ok(tables.FILMS[RING]["Notes MAJ le"]); // sans ID TMDb : daté pour ne pas réessayer
  assert.ok(!appelsExternes.includes("/3/movie/76341/external_ids")); // ID IMDb déjà connu
  assert.ok(!appelsExternes.some((a) => a.includes("crash")));
  assert.doesNotMatch(JSON.stringify(b), /omdb-secret/);

  tables.FILMS[HEAT]["Note TMDb /10"] = 7.9;
  reponseOpenAI = { intro: "", choix: [{ id: HEAT, raison: "R1" }] };
  const reco = lire(await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "action" } }));
  assert.deepEqual(reco.films[0].notes, { imdb: 8.3, tmdb: 7.9 });
  assert.match(appelsOpenAI[0].input[0].content[0].text, /Heat \(1995\).*IMDb 8\.3\/10 \| TMDb 7\.9\/10/);
  const c = lire(await appel("chercher-film", { jeton: jetonPour(TOM), corps: { q: "mad max" } }));
  assert.deepEqual(c.films[0].notes, { imdb: 8.1, tmdb: null });
});

test("notes IMDb : quota OMDb atteint, on s'arrête proprement", async () => {
  process.env.TMDB_TOKEN = "tmdb-test";
  process.env.OMDB_API_KEY = "omdb-secret";
  Object.assign(tables.FILMS[HEAT], { "ID TMDb": 949 });
  Object.assign(tables.FILMS[MADMAX], { "ID TMDb": 76341 });
  omdbQuotaApres = 0;
  const b = lire(await appel("notes-imdb", { jeton: jetonPour(TOM) }));
  omdbQuotaApres = null;
  assert.match(b.arret, /Quota OMDb/);
  assert.equal(tables.FILMS[HEAT]["Notes MAJ le"], undefined); // sera repris demain
  assert.ok(b.restants > 0);
});

test("acteurs et réalisateurs en texte, table PERSONNES supprimée", async () => {
  // Ce que fait Airtable quand on supprime PERSONNES : les liens deviennent du texte « A, B ».
  delete tables.PERSONNES;
  tables.FILMS[HEAT]["Acteurs principaux"] = "Al Pacino, Robert De Niro, Val Kilmer, Jon Voight, Tom Sizemore";
  tables.FILMS[HEAT]["Réalisateurs"] = "Michael Mann";
  reponseOpenAI = { intro: "", choix: [{ id: HEAT, raison: "R1" }] };
  const r = await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "un film d'action" } });
  assert.equal(r.statusCode, 200);
  const f = lire(r).films[0];
  assert.deepEqual(f.acteurs, ["Al Pacino", "Robert De Niro", "Val Kilmer", "Jon Voight"]);
  assert.deepEqual(f.realisateurs, ["Michael Mann"]);
});

test("catalogue gardé en cache entre deux recommandations", async () => {
  reponseOpenAI = { intro: "", choix: [{ id: HEAT, raison: "R1" }] };
  await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "un film d'action" } });
  const avant = _interne.appelsAirtable();
  await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "un film d'action" } });
  const second = _interne.appelsAirtable() - avant;
  _interne.viderCache();
  const avant2 = _interne.appelsAirtable();
  await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "un film d'action" } });
  assert.ok(second <= _interne.appelsAirtable() - avant2 - 3, `cache : ${second} appels au lieu de ${_interne.appelsAirtable() - avant2}`);
});

test("propriétaire : affiché sur les cartes, exemplaires sans propriétaire ignorés, panne sans effet", async () => {
  const [E1, E2, E3] = [ID("ex1"), ID("ex2"), ID("ex3")];
  tables.EXEMPLAIRES = {
    [E1]: { Support: "DVD", "Propriétaire": [M_TOM] },
    [E2]: { Support: "Blu-ray", "Propriétaire": [M_JULIEN, M_TOM] },
    [E3]: { Support: "DVD" },
  };
  tables.FILMS[HEAT].EXEMPLAIRES = [E1, E2, E3];
  const attendu = [{ support: "DVD", proprietaires: ["Tom"] }, { support: "Blu-ray", proprietaires: ["Julien", "Tom"] }];
  reponseOpenAI = { intro: "", choix: [{ id: HEAT, raison: "R1" }] };
  const reco = () => appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "action" } });
  assert.deepEqual(lire(await reco()).films[0].exemplaires, attendu);
  assert.deepEqual(lire(await appel("chercher-film", { jeton: jetonPour(TOM), corps: { q: "heat" } })).films[0].exemplaires, attendu);
  delete tables.EXEMPLAIRES;
  const r = await reco();
  assert.equal(r.statusCode, 200);
  assert.deepEqual(lire(r).films[0].exemplaires, []);
});

test("vitesse : réflexion courte, et début du texte identique d'une demande et d'un membre à l'autre", async () => {
  reponseOpenAI = { intro: "", choix: [{ id: HEAT, raison: "Un duel." }] };
  await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "un film pour ce soir" } });
  await appel("recommandation", { jeton: jetonPour(JULIEN), corps: { demande: "quelque chose de court" } });
  const [a, b] = appelsOpenAI.map((x) => x.input[0].content[0].text);
  assert.deepEqual(appelsOpenAI[0].reasoning, { effort: "low" });
  const commun = a.split("PERSONNE :")[0];
  assert.ok(commun.includes("FILMS DISPONIBLES") && commun.includes("Heat"));
  assert.ok(b.startsWith(commun));
  assert.ok(!commun.includes("ce soir"));
});

test("NAS : exclu par défaut, ajouté avec « NAS aussi » (synopsis raccourci si pas de résumé IA)", async () => {
  reponseOpenAI = { intro: "", choix: [{ id: NAS_SEUL, raison: "r" }, { id: HEAT, raison: "r" }] };
  const jeton = jetonPour(TOM);
  let r = lire(await appel("recommandation", { jeton, corps: { demande: "un film d'action" } }));
  let consigne = appelsOpenAI.at(-1).input[0].content[0].text;
  assert.ok(!consigne.includes(NAS_SEUL) && !consigne.includes(NAS_VIEUX), "fichiers NAS seuls absents par défaut");
  assert.ok(consigne.includes(HEAT), "un film en DVD et en NAS reste proposé");
  assert.deepEqual(r.films.map((f) => f.id), [HEAT]);

  r = lire(await appel("recommandation", { jeton, corps: { demande: "un film d'action", filtres: { nas: true } } }));
  consigne = appelsOpenAI.at(-1).input[0].content[0].text;
  assert.ok(consigne.includes(NAS_SEUL) && consigne.includes(NAS_VIEUX));
  const ligne = consigne.split("\n").find((l) => l.startsWith(NAS_SEUL));
  assert.ok(ligne.includes("Un synopsis TMDb") && ligne.length < 300, "synopsis tronqué : " + ligne.length);
  assert.deepEqual(r.films.map((f) => f.id), [NAS_SEUL, HEAT]);

  assert.deepEqual(r.films.map((f) => f.exemplaires), [[], []]); // aucun propriétaire renseigné ici

  // « nas » doit être exactement true
  await appel("recommandation", { jeton, corps: { demande: "un film d'action", filtres: { nas: "oui" } } });
  assert.ok(!appelsOpenAI.at(-1).input[0].content[0].text.includes(NAS_SEUL));
});

test("filtres : mon foyer vient de la session, le NAS reste masqué sans la case", async () => {
  tables.MEMBRES[M_TOM].Foyer = "Maison";
  tables.MEMBRES[M_JULIEN].Foyer = "Paris";
  tables.EXEMPLAIRES = {
    [ID("e1")]: { Film: [HEAT], Support: "DVD", "Propriétaire": [M_JULIEN] },
    [ID("e2")]: { Film: [HEAT], Support: "NAS", "Propriétaire": [M_TOM] },
    [ID("e3")]: { Film: [MADMAX], Support: "DVD", "Propriétaire": [M_TOM] },
  };
  tables.FILMS[HEAT].EXEMPLAIRES = [ID("e1"), ID("e2")];
  const consigne = async (qui, filtres) => {
    reponseOpenAI = { intro: "", choix: [{ id: HEAT, raison: "r" }] };
    const r = lire(await appel("recommandation", { jeton: jetonPour(qui), corps: { demande: "un film d'action", filtres } }));
    return { texte: appelsOpenAI.at(-1).input[0].content[0].text, films: r.films };
  };
  let r = await consigne(TOM, { monFoyer: true });
  assert.ok(!r.texte.includes(HEAT) && r.texte.includes(MADMAX), "Tom : son Heat n'est que sur le NAS");
  r = await consigne(TOM, { monFoyer: true, nas: true });
  assert.deepEqual(r.films[0].exemplaires, [{ support: "NAS", proprietaires: ["Tom"] }]);
  r = await consigne(JULIEN, { monFoyer: true, nas: true, foyer: "Maison" });
  assert.ok(r.texte.includes(HEAT) && !r.texte.includes(MADMAX), "le foyer envoyé par le navigateur est ignoré");
  assert.deepEqual(r.films[0].exemplaires, [{ support: "DVD", proprietaires: ["Julien"] }]);
  r = await consigne(TOM, {});
  assert.deepEqual(r.films[0].exemplaires, [{ support: "DVD", proprietaires: ["Julien"] }], "copie NAS masquée sur la carte");

  // Sans foyer, le filtre ne masque rien.
  _interne.viderCache();
  delete tables.MEMBRES[M_TOM].Foyer;
  r = await consigne(TOM, { monFoyer: true });
  assert.ok(r.texte.includes(HEAT) && r.texte.includes(MADMAX));
});

test("filtres : tout est masqué, message clair sans appeler l'IA", async () => {
  for (const f of Object.keys(tables.FILMS)) if (f !== NAS_SEUL) delete tables.FILMS[f];
  const r = lire(await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "un film d'action" } }));
  assert.match(r.intro, /tes filtres/);
  assert.deepEqual([r.films, appelsOpenAI.length], [[], 0]);
});

test("chercher-film : films masqués comptés, et trouvés sans filtre", async () => {
  const chercher = async (corps) => lire(await appel("chercher-film", { jeton: jetonPour(TOM), corps }));
  let r = await chercher({ q: "nas", filtres: {} });
  assert.deepEqual([r.films.length, r.masques], [0, 2]);
  r = await chercher({ q: "nas", filtres: { nas: true } });
  assert.deepEqual([r.films.length, r.masques], [2, 0]);
  r = await chercher({ q: "nas" });
  assert.deepEqual([r.films.length, r.masques], [2, 0]);
});
