// Tests de l'import par photos : OpenAI, TMDb et Airtable sont simulés (fetch remplacé).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const ORIGIN = "https://austinien.github.io";
Object.assign(process.env, {
  ALLOWED_ORIGIN: ORIGIN,
  AIRTABLE_BASE_ID: "appTEST",
  AIRTABLE_TOKEN: "patTEST",
  SESSION_SECRET: "s".repeat(40),
  OPENAI_API_KEY: "sk-test-secret",
  TMDB_TOKEN: "tmdb-test-secret",
  PHOTOS_QUOTA_JOUR: "3",
});
const { handle, _interne } = await import("../handler.js");

// ---------- Faux TMDb ----------
const TMDB = {
  348: { id: 348, title: "Alien, le huitième passager", original_title: "Alien", release_date: "1979-05-25", vote_count: 15000 },
  126889: { id: 126889, title: "Alien: Covenant", original_title: "Alien: Covenant", release_date: "2017-05-09", vote_count: 9000 },
  949: { id: 949, title: "Heat", original_title: "Heat", release_date: "1995-12-15", vote_count: 7000, poster_path: "/heat.jpg" },
  99999: { id: 99999, title: "Heat", original_title: "Heat", release_date: "1986-03-14", vote_count: 200 },
  1640: { id: 1640, title: "Collision", original_title: "Crash", release_date: "2004-09-10", vote_count: 4000 },
  884: { id: 884, title: "Crash", original_title: "Crash", release_date: "1996-07-11", vote_count: 1500 },
  550001: { id: 550001, title: "Crash", original_title: "Crash", release_date: "2020-01-01", vote_count: 3000 },
  9989: { id: 9989, title: "Amour & Amnésie", original_title: "50 First Dates", release_date: "2004-02-13", vote_count: 6000 },
  134000: { id: 134000, title: "Smitty", original_title: "Smitty", release_date: "2012-05-01", vote_count: 40 },
  157336: { id: 157336, title: "Interstellar", original_title: "Interstellar", release_date: "2014-11-05", vote_count: 30000 },
};
// même numéro que le film Alien (348) pour vérifier que films et séries ne se confondent pas
const TV = { 1001: { id: 1001, name: "Il était une fois... les Amériques", original_name: "Il était une fois... les Amériques", first_air_date: "1991-10-01", vote_count: 80, poster_path: "/am.jpg" } };
const DETAILS = {
  949: {
    ...TMDB[949], overview: "Un braqueur et un flic.", runtime: 170, vote_average: 7.94,
    genres: [{ name: "Action" }, { name: "Crime" }],
    credits: { crew: [{ job: "Director", name: "Michael Mann" }, { job: "Writer", name: "X" }], cast: ["Al Pacino", "Robert De Niro", "Val Kilmer", "Jon Voight", "Tom Sizemore", "Ashley Judd"].map((name) => ({ name })) },
  },
};
function rechercheTmdb(q, annee) {
  const n = q.toLowerCase();
  return Object.values(TMDB).filter((f) => (f.title + " " + f.original_title).toLowerCase().includes(n) && (!annee || f.release_date.startsWith(String(annee))));
}

// ---------- Faux Airtable ----------
let tables, appelsOpenAI, reponseVision, reponseTags, panneOpenAI, panneTmdb;
function evaluer(formule, id, f) {
  if (!formule) return true;
  const lit = (s) => JSON.parse(s);
  const conds = /^OR\((.*)\)$/.test(formule) ? formule.slice(3, -1).split(/,(?=AND\(|RECORD_ID)/) : [formule];
  return conds.some((c) => {
    let m;
    if ((m = /^AND\(\{ID TMDb\}=(\d+),\{Type\}(!?=)"Série"\)$/.exec(c)))
      return Number(f["ID TMDb"]) === Number(m[1]) && ((f.Type === "Série") === (m[2] === "="));
    if ((m = /^\{([^}]+)\}=("(?:[^"\\]|\\.)*")$/.exec(c))) return String(f[m[1]] ?? "") === lit(m[2]);
    if ((m = /^\{([^}]+)\}=(\d+)$/.exec(c))) return Number(f[m[1]]) === Number(m[2]);
    if ((m = /^RECORD_ID\(\)=("(?:[^"\\]|\\.)*")$/.exec(c))) return id === lit(m[1]);
    throw new Error("Formule non simulée : " + c);
  });
}
let n = 0;
const nouvelId = () => "rec" + String(++n).padStart(14, "0");
globalThis.fetch = async (input, opts = {}) => {
  const url = new URL(String(input));
  const rep = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (url.hostname === "api.openai.com") {
    assert.equal(opts.headers.Authorization, "Bearer sk-test-secret");
    const corps = JSON.parse(opts.body);
    appelsOpenAI.push(corps);
    if (panneOpenAI) return panneOpenAI(rep);
    const res = corps.text.format.name === "boitiers" ? reponseVision : reponseTags;
    return rep(200, { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(res) }] }], usage: { input_tokens: 1500, output_tokens: 300 } });
  }
  if (url.hostname === "api.themoviedb.org") {
    assert.equal(opts.headers.Authorization, "Bearer tmdb-test-secret");
    if (panneTmdb && panneTmdb(url)) return rep(500, {});
    if (url.pathname === "/3/find/tt0113277") return rep(200, { movie_results: [TMDB[949]], tv_results: [] });
    if (url.pathname.startsWith("/3/find/")) return rep(200, { movie_results: [], tv_results: [] });
    if (url.pathname === "/3/search/collection")
      return rep(200, { results: url.searchParams.get("query") === "kenshin" ? [{ id: 9001, name: "Kenshin - Saga" }] : [] });
    if (url.pathname === "/3/collection/9001")
      return rep(200, { parts: [
        { id: 3, title: "Kenshin : La Fin de la légende", original_title: "るろうに剣心 伝説の最期編", release_date: "2014-09-13" },
        { id: 1, title: "Kenshin le vagabond", original_title: "るろうに剣心", release_date: "2012-08-25" },
        { id: 2, title: "Kenshin : Kyoto Inferno", original_title: "るろうに剣心 京都大火編", release_date: "2014-08-01" },
        { id: 4, title: "Kenshin : The Beginning", original_title: "x", release_date: "" },
      ] });
    if (url.pathname === "/3/search/tv")
      return rep(200, { results: url.searchParams.get("query").toLowerCase().includes("amériques") ? [TV[1001]] : [] });
    if (url.pathname === "/3/tv/1001") return rep(200, { ...TV[1001], overview: "Une famille traverse l'histoire de l'Amérique.", episode_run_time: [26], vote_average: 7.3, genres: [{ name: "Animation" }, { name: "Familial" }], created_by: [{ name: "Albert Barillé" }], credits: { cast: [{ name: "Roger Carel" }] } });
    if (url.pathname === "/3/search/person")
      return rep(200, { results: url.searchParams.get("query") === "David Cronenberg" ? [{ id: 224, name: "David Cronenberg" }] : [] });
    if (url.pathname === "/3/person/224/movie_credits") return rep(200, { cast: [], crew: [TMDB[884], { id: 7, title: "La Mouche", original_title: "The Fly", release_date: "1986-08-15" }] });
    if (url.pathname === "/3/search/movie") return rep(200, { results: rechercheTmdb(url.searchParams.get("query"), url.searchParams.get("year")) });
    const id = url.pathname.split("/").pop();
    return DETAILS[id] ? rep(200, DETAILS[id]) : rep(404, {});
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
  const { fields } = JSON.parse(opts.body);
  if (meth === "PATCH") { Object.assign(t[id], fields); return rep(200, { id, fields: t[id] }); }
  if (meth === "POST") {
    const nid = nouvelId();
    t[nid] = { ...fields };
    // lien réciproque FILMS.EXEMPLAIRES comme le ferait Airtable
    if (table === "EXEMPLAIRES") for (const fid of fields.Film || []) (tables.FILMS[fid].EXEMPLAIRES ||= []).push(nid);
    return rep(200, { id: nid, fields: t[nid] });
  }
  throw new Error("méthode " + meth);
};

let TOM, JULIEN, ALIEN, EX_ALIEN;
const M_TOM = "recMembreTom00001", M_JULIEN = "recMembreJulien01";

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
  panneOpenAI = panneTmdb = null;
  TOM = nouvelId(); JULIEN = nouvelId(); ALIEN = nouvelId(); EX_ALIEN = nouvelId();
  tables = {
    ACCES: {
      [TOM]: { Identifiant: "tom", "Prénom": ["Tom"], Membre: [M_TOM], Actif: true, Admin: true },
      [JULIEN]: { Identifiant: "julien", "Prénom": ["Julien"], Actif: true },
    },
    COMPTEURS: {},
    MEMBRES: { [M_TOM]: { "Prénom": "Tom" }, [M_JULIEN]: { "Prénom": "Julien" } },
    FILMS: { [ALIEN]: { Titre: "alien", "ID TMDb": 348, EXEMPLAIRES: [EX_ALIEN] } },
    EXEMPLAIRES: { [EX_ALIEN]: { Exemplaire: "alien — DVD", Film: [ALIEN], Support: "DVD" } },
  };
  reponseVision = {
    objets: [
      { titre_lu: "ALIEN", titre_probable: "Alien", annee: 1979, type: "film", support: "DVD", coffret: null, steelbook: false, confiance: "haute" },
      { titre_lu: "HEAT", titre_probable: "Heat", annee: null, type: "film", support: "Blu-ray", coffret: null, steelbook: false, confiance: "haute" },
      { titre_lu: "INTERSTELAR", titre_probable: "Interstellar", annee: 2014, type: "film", support: "UHD Blu-ray", coffret: null, steelbook: true, confiance: "haute" },
      { titre_lu: "Il était une fois les Amériques", titre_probable: "Il était une fois les Amériques", annee: null, type: "serie", support: "DVD", coffret: null, steelbook: false, confiance: "moyenne" },
    ],
  };
  reponseTags = { tags: ["Tendu", "Inspirant", "Intense", "Tendu"], resume: "Un duel entre un flic et un braqueur." };
});

const jetonPour = (rec) => _interne.signer({ r: rec, v: 0, iat: 0, exp: Math.floor(Date.now() / 1000) + 3600 });
const appel = (route, corps, rec = TOM) =>
  handle({ httpMethod: "POST", path: "/" + route, headers: { Origin: ORIGIN, Authorization: "Bearer " + jetonPour(rec) }, body: JSON.stringify(corps) });
const lire = (r) => JSON.parse(r.body);
const IMAGE = "data:image/jpeg;base64," + Buffer.from("faux jpeg").toString("base64");
const nbFilms = () => Object.keys(tables.FILMS).length;
const nbEx = () => Object.keys(tables.EXEMPLAIRES).length;

test("réservé à l'administrateur et aux sessions valides", async () => {
  assert.equal((await appel("analyser-photo", { image: IMAGE }, JULIEN)).statusCode, 403);
  assert.equal((await appel("importer", { elements: [{ tmdbId: 949, support: "DVD" }] }, JULIEN)).statusCode, 403);
  const sans = await handle({ httpMethod: "POST", path: "/analyser-photo", headers: { Origin: ORIGIN }, body: JSON.stringify({ image: IMAGE }) });
  assert.equal(sans.statusCode, 401);
  assert.equal(appelsOpenAI.length, 0);
});

test("analyse : candidats TMDb, existant signalé, série mise de côté, rien d'écrit", async () => {
  const r = await appel("analyser-photo", { image: IMAGE });
  assert.equal(r.statusCode, 200, r.body);
  assert.ok(!r.body.includes("sk-test-secret") && !r.body.includes("tmdb-test-secret"));
  const { elements, usage, modele } = lire(r);
  assert.equal(modele, "gpt-6.1-terra");
  assert.deepEqual(usage, { entree: 1500, sortie: 300 });
  const [alien, heat, inter, serie] = elements;

  assert.equal(alien.choix, 348);
  assert.deepEqual(alien.candidats[0].dejaDansLaBase, { filmId: ALIEN, supports: ["DVD"], exemplaires: 1 });
  assert.equal(alien.doublonProbable, true);

  // sans année, deux « Heat » : le plus connu d'abord, mais à vérifier
  assert.equal(heat.choix, 949);
  assert.equal(heat.candidats.length, 2);
  assert.equal(heat.statut, "a_verifier");
  assert.equal(heat.candidats[0].affiche, "https://image.tmdb.org/t/p/w185/heat.jpg");
  assert.equal(heat.candidats[0].dejaDansLaBase, null);

  assert.equal(inter.statut, "sur");
  assert.equal(inter.steelbook, true);
  assert.equal(inter.support, "UHD Blu-ray");

  assert.equal(serie.media, "serie");
  assert.equal(serie.choix, 1001);
  assert.equal(serie.candidats[0].titre, "Il était une fois... les Amériques");
  assert.equal(serie.candidats[0].annee, 1991);
  assert.equal(serie.candidats[0].dejaDansLaBase, null);

  // l'image est bien envoyée à OpenAI, avec le schéma JSON strict
  const [vision] = appelsOpenAI;
  assert.equal(vision.input[0].content[1].image_url, IMAGE);
  assert.equal(vision.text.format.strict, true);
  assert.equal(vision.store, false);
  // aucune écriture FILMS / EXEMPLAIRES
  assert.equal(nbFilms(), 1);
  assert.equal(nbEx(), 1);
});

test("analyse : image invalide, trop lourde, quota de photos", async () => {
  assert.equal((await appel("analyser-photo", { image: "https://exemple.com/a.jpg" })).statusCode, 400);
  assert.equal((await appel("analyser-photo", { image: "data:image/gif;base64,AAAA" })).statusCode, 400);
  const lourde = await appel("analyser-photo", { image: "data:image/jpeg;base64," + "A".repeat(3_900_000) });
  assert.equal(lourde.statusCode, 413);
  for (let i = 0; i < 3; i++) assert.equal((await appel("analyser-photo", { image: IMAGE })).statusCode, 200);
  const r = await appel("analyser-photo", { image: IMAGE });
  assert.equal(r.statusCode, 429);
  assert.equal(lire(r).erreur, "Quota de photos du jour atteint");
  assert.equal(appelsOpenAI.length, 3); // le refus ne coûte rien
});

test("import : nouveau film complet + exemplaire, tags filtrés sur la liste autorisée", async () => {
  const r = await appel("importer", { elements: [{ tmdbId: 949, support: "Blu-ray", emplacement: "Salon, étagère 2", steelbook: false }] });
  assert.equal(r.statusCode, 200, r.body);
  const [res] = lire(r).resultats;
  assert.equal(res.statut, "film_et_exemplaire");
  const film = tables.FILMS[res.filmId];
  assert.equal(film.Titre, "Heat");
  assert.equal(film["Année"], 1995);
  assert.equal(film["Durée"], 170);
  assert.equal(film["Note TMDb /10"], 7.9);
  assert.equal(film["ID TMDb"], 949);
  assert.deepEqual(film.Affiche, [{ url: "https://image.tmdb.org/t/p/w500/heat.jpg" }]);
  assert.equal(film["Réalisateurs"], "Michael Mann");
  assert.equal(film["Acteurs principaux"], "Al Pacino, Robert De Niro, Val Kilmer, Jon Voight, Tom Sizemore");
  assert.deepEqual(film["Tags / ambiance"], ["Tendu", "Intense"]);
  assert.equal(film["Résumé IA"], "Un duel entre un flic et un braqueur.");
  assert.equal(film["À enrichir"], false);
  const ex = tables.EXEMPLAIRES[res.exemplaireId];
  assert.deepEqual(ex.Film, [res.filmId]);
  assert.equal(ex.Support, "Blu-ray");
  assert.equal(ex.Emplacement, "Salon, étagère 2");
  assert.equal(ex.Exemplaire, "Heat — Blu-ray");
  assert.equal(appelsOpenAI.at(-1).model, "gpt-6-luna");
});

test("import : film existant → exemplaire seul ; doublon refusé sauf confirmation ; même film deux fois dans le lot", async () => {
  const r = await appel("importer", {
    elements: [
      { tmdbId: 348, support: "Blu-ray", coffret: "Quadrilogie Alien" },
      { tmdbId: 348, support: "DVD" },
      { tmdbId: 348, support: "Blu-ray" },
      { tmdbId: 348, support: "DVD", doublon: true },
    ],
  });
  const statuts = lire(r).resultats.map((x) => x.statut);
  assert.deepEqual(statuts, ["exemplaire", "doublon", "doublon", "exemplaire"]);
  assert.equal(nbFilms(), 1);
  assert.equal(nbEx(), 3);
  assert.equal(appelsOpenAI.length, 0); // pas de tags pour un film déjà en base
  const coffret = Object.values(tables.EXEMPLAIRES).find((e) => e.Coffret);
  assert.equal(coffret.Exemplaire, "alien — Blu-ray (Quadrilogie Alien)");
});

test("import : données refusées et erreurs isolées", async () => {
  assert.equal((await appel("importer", { elements: [] })).statusCode, 400);
  assert.equal((await appel("importer", { elements: [{ tmdbId: 949, support: "VHS" }] })).statusCode, 400);
  assert.equal((await appel("importer", { elements: [{ tmdbId: "abc", support: "DVD" }] })).statusCode, 400);
  assert.equal((await appel("importer", { elements: [{ tmdbId: 949, support: "DVD", coffret: { x: 1 } }] })).statusCode, 400);
  assert.equal((await appel("importer", { elements: Array(41).fill({ tmdbId: 949, support: "DVD" }) })).statusCode, 400);
  // un ID TMDb inexistant n'empêche pas le reste du lot
  const r = await appel("importer", { elements: [{ tmdbId: 1, support: "DVD" }, { tmdbId: 949, support: "DVD" }] });
  assert.deepEqual(lire(r).resultats.map((x) => x.statut), ["erreur", "film_et_exemplaire"]);
});

test("analyse : les noms lus sur le boîtier et le titre original départagent les homonymes", async () => {
  reponseVision = {
    objets: [
      { titre_lu: "Crash", titre_probable: "Crash", titre_original: null, personnes: ["David Cronenberg"], annee: null, type: "film", support: "DVD", coffret: null, edition: null, steelbook: false, confiance: "haute" },
      { titre_lu: "Crash", titre_probable: "Crash", titre_original: null, personnes: [], annee: null, type: "film", support: "DVD", coffret: null, edition: null, steelbook: false, confiance: "haute" },
      { titre_lu: "AMOUR & AMNÉSIE", titre_probable: "Amour et amnésie", titre_original: "50 First Dates", personnes: [], annee: null, type: "film", support: "DVD", coffret: "Spécial hits comédies", edition: "Version longue", steelbook: false, confiance: "haute" },
    ],
  };
  const [cronenberg, sansIndice, amour] = lire(await appel("analyser-photo", { image: IMAGE })).elements;
  assert.equal(cronenberg.choix, 884);
  assert.equal(cronenberg.candidats[0].personneConfirmee, true);
  assert.equal(cronenberg.statut, "sur");
  assert.equal(sansIndice.statut, "a_verifier");
  assert.equal(amour.choix, 9989);
  assert.equal(amour.edition, "Version longue");
  assert.equal(amour.coffret, "Spécial hits comédies");
});

test("séries : import avec le Type Série, créateurs, et pas de confusion avec un film de même ID TMDb", async () => {
  const r = await appel("importer", { elements: [{ tmdbId: 1001, media: "serie", support: "DVD", edition: "Intégrale 6 DVD" }] });
  const [res] = lire(r).resultats;
  assert.equal(res.statut, "film_et_exemplaire", r.body);
  const serie = tables.FILMS[res.filmId];
  assert.equal(serie.Type, "Série");
  assert.equal(serie.Titre, "Il était une fois... les Amériques");
  assert.equal(serie["Année"], 1991);
  assert.equal(serie["Durée"], 26);
  assert.equal(serie["Réalisateurs"], "Albert Barillé");
  assert.equal(tables.EXEMPLAIRES[res.exemplaireId]["Édition"], "Intégrale 6 DVD");
  assert.match(appelsOpenAI.at(-1).input[0].content[0].text, /^Analyse la série suivante/);
  // un 2e import de la série est un doublon, mais le film d'ID identique reste distinct
  const r2 = await appel("importer", { elements: [{ tmdbId: 1001, media: "serie", support: "DVD" }, { tmdbId: 348, media: "film", support: "Blu-ray" }] });
  assert.deepEqual(lire(r2).resultats.map((x) => x.statut), ["doublon", "exemplaire"]);
  tables.FILMS[ALIEN]["ID TMDb"] = 1001; // même numéro, mais c'est un film
  const r3 = await appel("importer", { elements: [{ tmdbId: 1001, media: "serie", support: "Blu-ray" }] });
  assert.equal(lire(r3).resultats[0].filmId, res.filmId);
  assert.equal((await appel("importer", { elements: [{ tmdbId: 1001, media: "jeu", support: "DVD" }] })).statusCode, 400);
});

test("analyse : titre raccourci si introuvable, coffret détaillé par la saga TMDb", async () => {
  reponseVision = {
    objets: [
      { titre_lu: "SMITTY LE CHIEN", titre_probable: "Smitty le chien", titre_original: null, personnes: [], annee: null, type: "film", support: "DVD", coffret: null, edition: null, steelbook: false, confiance: "haute" },
      { titre_lu: "Kenshin : la trilogie", titre_probable: "Kenshin : la trilogie", titre_original: null, personnes: [], annee: null, type: "coffret", support: "DVD", coffret: null, edition: "3 DVD", steelbook: false, confiance: "haute" },
      { titre_lu: "Coffret mystère", titre_probable: "Coffret mystère", titre_original: null, personnes: [], annee: null, type: "coffret", support: "DVD", coffret: null, edition: null, steelbook: false, confiance: "basse" },
    ],
  };
  const { elements } = lire(await appel("analyser-photo", { image: IMAGE }));
  const [smitty, ...reste] = elements;
  assert.equal(smitty.choix, 134000);
  assert.equal(smitty.statut, "a_verifier");
  const kenshin = reste.filter((e) => e.saga);
  assert.deepEqual(kenshin.map((e) => e.choix), [1, 2, 3]); // ordre de sortie, film sans date écarté
  assert.ok(kenshin.every((e) => e.media === "film" && e.coffret === "Kenshin : la trilogie" && e.edition === "3 DVD" && e.statut === "sur"));
  const mystere = reste.at(-1);
  assert.equal(mystere.statut, "a_identifier");
  assert.deepEqual(_interne.raccourcis("Kenshin : la trilogie"), ["Kenshin"]);
});

test("similarité de titres tolérante aux accents et à la ponctuation", () => {
  assert.equal(_interne.similarite("L'Odyssée de Pi", "l odyssee de pi"), 1);
  assert.ok(_interne.similarite("Interstelar", "Interstellar") > 0.85);
  assert.ok(_interne.similarite("Heat", "Collateral") < 0.2);
});

test("propriétaire : membres proposés à l'analyse, enregistré sur l'exemplaire, refusé si inconnu", async () => {
  const a = lire(await appel("analyser-photo", { image: IMAGE }));
  assert.deepEqual(a.membres, [{ id: M_JULIEN, prenom: "Julien" }, { id: M_TOM, prenom: "Tom" }]);
  assert.equal(a.moi, M_TOM);

  const r = await appel("importer", { elements: [{ tmdbId: 949, support: "DVD", proprietaire: M_JULIEN }, { tmdbId: 348, support: "Blu-ray" }] });
  const [avec, sans] = lire(r).resultats.map((x) => tables.EXEMPLAIRES[x.exemplaireId]);
  assert.deepEqual(avec["Propriétaire"], [M_JULIEN]);
  assert.ok(!("Propriétaire" in sans)); // non choisi = laissé vide

  const avant = nbEx();
  for (const proprietaire of ["recInconnu0000001", "Julien", { x: 1 }])
    assert.equal((await appel("importer", { elements: [{ tmdbId: 949, support: "Blu-ray", proprietaire }] })).statusCode, 400);
  assert.equal(nbEx(), avant);
});

test("photo : la cause de l'échec est claire (réponse coupée, délai, saturation, crédit)", async () => {
  const essai = async (panne) => {
    tables.COMPTEURS = {};
    _interne.viderCache();
    panneOpenAI = panne;
    const r = await appel("analyser-photo", { image: IMAGE });
    return [r.statusCode, lire(r).erreur];
  };
  assert.deepEqual(
    await essai((rep) => rep(200, { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [{ content: [{ type: "output_text", text: '{"objets":[{"titre_lu":"AL' }] }] })),
    [502, "La réponse de l'IA était trop longue et a été coupée"]
  );
  assert.deepEqual(await essai(() => { throw new DOMException("délai", "TimeoutError"); }), [504, "L'IA a mis trop de temps à répondre"]);
  assert.deepEqual(await essai((rep) => rep(429, { error: { code: "rate_limit_exceeded" } })), [503, "OpenAI est saturé, réessaie dans une minute"]);
  assert.deepEqual(await essai((rep) => rep(429, { error: { code: "insufficient_quota" } })), [502, "OpenAI : quota ou crédit épuisé"]);
  assert.ok(appelsOpenAI.every((a) => a.max_output_tokens === 32000 && a.reasoning === undefined));
});

test("photo : une panne TMDb sur un titre ne fait pas perdre les autres", async () => {
  panneTmdb = (url) => url.searchParams.get("query") === "Heat";
  const r = await appel("analyser-photo", { image: IMAGE });
  assert.equal(r.statusCode, 200, r.body);
  const [alien, heat, inter] = lire(r).elements;
  assert.equal(alien.choix, 348);
  assert.equal(inter.choix, 157336);
  assert.equal(heat.statut, "introuvable");
  assert.equal(heat.rechercheEchouee, true);
  // panne passagère : la reprise suffit
  let fois = 0;
  panneTmdb = (url) => url.searchParams.get("query") === "Heat" && fois++ === 0;
  assert.equal(lire(await appel("analyser-photo", { image: IMAGE })).elements[1].choix, 949);
});

test("photo : pleine résolution, repli si le modèle la refuse, boîtiers non reconnus signalés", async () => {
  Object.assign(reponseVision, { nb_boitiers: 6, illisibles: ["3e en partant de la gauche, floue", " "] });
  const detail = (a) => a.input[0].content[1].detail;
  const r = lire(await appel("analyser-photo", { image: IMAGE }));
  assert.equal(r.boitiersVus, 6);
  assert.deepEqual(r.illisibles, ["3e en partant de la gauche, floue"]);
  panneOpenAI = (rep) => {
    if (detail(appelsOpenAI.at(-1)) === "original") return rep(400, { error: { code: "invalid_value" } });
    panneOpenAI = null;
    return rep(200, { status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(reponseVision) }] }] });
  };
  assert.equal((await appel("analyser-photo", { image: IMAGE })).statusCode, 200);
  assert.deepEqual(appelsOpenAI.map(detail), ["original", "original", "high"]);
  assert.equal(Object.values(tables.COMPTEURS)[0].Nombre, 2); // le repli ne compte pas une photo de plus
});

test("photo : un gros carton n'est jamais coupé en silence", async () => {
  const [, , inter] = reponseVision.objets;
  reponseVision.objets = Array.from({ length: 100 }, () => inter);
  let r = lire(await appel("analyser-photo", { image: IMAGE }));
  assert.equal(r.elements.length, 100);
  assert.deepEqual(r.illisibles, []);
  reponseVision.objets = Array.from({ length: 153 }, () => inter);
  r = lire(await appel("analyser-photo", { image: IMAGE }));
  assert.equal(r.elements.length, 150);
  assert.match(r.illisibles[0], /^3 titres lus en trop/);
});

test("carte au type incertain : cherchée quand même, à vérifier", async () => {
  reponseVision.objets = [
    { ...reponseVision.objets[2], type: "inconnu" },
    { ...reponseVision.objets[3], type: "inconnu" },
    { ...reponseVision.objets[2], type: "inconnu", titre_lu: "De Palmas Live 2002", titre_probable: "De Palmas Live 2002" },
  ];
  const [film, serie, rien] = lire(await appel("analyser-photo", { image: IMAGE })).elements;
  assert.deepEqual([film.media, film.choix, film.statut, film.typeIncertain], ["film", 157336, "a_verifier", true]);
  assert.deepEqual([serie.media, serie.choix], ["serie", 1001]);
  assert.deepEqual([rien.statut, rien.candidats], ["a_identifier", []]);
});

test("chercher-tmdb : admin seulement, année en fin de titre, existant signalé, rien d'écrit", async () => {
  assert.equal((await appel("chercher-tmdb", { titre: "Crash", media: "film" }, JULIEN)).statusCode, 403);
  assert.equal((await appel("chercher-tmdb", { titre: " ", media: "film" })).statusCode, 400);
  assert.equal((await appel("chercher-tmdb", { titre: "Crash", media: "disque" })).statusCode, 400);
  for (const titre of ["Crash 1996", "Crash (1996)"]) assert.equal(lire(await appel("chercher-tmdb", { titre, media: "film" })).candidats[0].tmdbId, 884);
  const r = lire(await appel("chercher-tmdb", { titre: "Alien", media: "film" }));
  assert.equal(r.candidats.find((c) => c.tmdbId === 348).dejaDansLaBase.exemplaires, 1);
  assert.equal(r.membres.length, 2);
  assert.deepEqual(lire(await appel("chercher-tmdb", { titre: "Zzz", media: "film" })).candidats, []);
  assert.equal(nbFilms(), 1);
  assert.equal(appelsOpenAI.length, 0);
  assert.equal(Object.keys(tables.COMPTEURS).length, 0);
});

test("import sans fiche TMDb : titre seul, reconnu ensuite par son titre", async () => {
  const live = { titreLibre: "De Palmas Live 2002", support: "DVD" };
  const [a, b, heat] = lire(await appel("importer", { elements: [live, { ...live, titreLibre: "de palmas, live 2002" }, { tmdbId: 949, support: "DVD" }] })).resultats;
  assert.deepEqual([a.statut, b.statut, heat.statut], ["film_et_exemplaire", "doublon", "film_et_exemplaire"]);
  const fiche = tables.FILMS[a.filmId];
  assert.equal(fiche.Titre, "De Palmas Live 2002");
  assert.equal(fiche["ID TMDb"], undefined);
  assert.equal(fiche["À vérifier"], true);
  assert.equal(lire(await appel("importer", { elements: [live] })).resultats[0].statut, "doublon");
  assert.equal(lire(await appel("importer", { elements: [{ ...live, support: "Blu-ray" }] })).resultats[0].statut, "exemplaire");
  // une fiche TMDb du même titre n'est pas confondue avec un ajout à la main
  assert.equal(lire(await appel("importer", { elements: [{ titreLibre: "alien", support: "DVD" }] })).resultats[0].statut, "film_et_exemplaire");
  assert.equal((await appel("importer", { elements: [{ titreLibre: " ", support: "DVD" }] })).statusCode, 400);
});

test("compléter les fiches : champs vides seulement, doublons et doutes laissés", async () => {
  assert.equal((await appel("completer-fiches", {}, JULIEN)).statusCode, 403);
  const [parTmdb, parTitre, sansAnnee, doublon, complete] = [1, 2, 3, 4, 5].map(nouvelId);
  const ia = { "Résumé IA": "Déjà là", "Tags / ambiance": ["Tendu"] }; // complètes côté IA : pas d'appel OpenAI ici
  Object.assign(tables.FILMS[ALIEN], { Affiche: [{ url: "x" }], ...ia });
  Object.assign(tables.FILMS, {
    [parTmdb]: { Titre: "Heat", "ID IMDb": "tt0113277", Synopsis: "Mon texte", "Résumé IA": "Mon résumé", "Tags / ambiance": ["Tendu"], "À vérifier": true },
    [sansAnnee]: { Titre: "De Palmas Live 2002" },
    [doublon]: { Titre: "Alien", "Année": 1979 },
    [parTitre]: { Titre: "Smitty", "Année": 1999 },
    [complete]: { Titre: "Crash", "ID TMDb": 884, Affiche: [{ url: "y" }], ...ia },
  });
  const avant = structuredClone(tables.FILMS);
  const r = await appel("completer-fiches", {});
  assert.equal(r.statusCode, 200, r.body);
  const { completees, restantes, nonTraitees } = lire(r);
  assert.deepEqual(completees, ["Heat"]);
  assert.deepEqual(restantes.map((x) => x.titre).sort(), ["Alien", "De Palmas Live 2002", "Smitty"]);
  assert.match(restantes.find((x) => x.titre === "Alien").raison, /déjà dans la collection|pas trouvée/);
  assert.equal(nonTraitees, 0);
  const heat = tables.FILMS[parTmdb];
  assert.equal(heat["ID TMDb"], 949);
  assert.deepEqual(heat.Affiche, [{ url: "https://image.tmdb.org/t/p/w500/heat.jpg" }]);
  assert.equal(heat["Année"], 1995);
  assert.equal(heat.Synopsis, "Mon texte");
  assert.equal(heat["Résumé IA"], "Mon résumé");
  assert.equal(heat["À vérifier"], true);
  for (const id of [ALIEN, parTitre, sansAnnee, doublon, complete]) assert.deepEqual(tables.FILMS[id], avant[id]);
  assert.equal(appelsOpenAI.length, 0);
});

test("compléter les fiches : tags et résumé IA des fiches déjà reliées à TMDb, sans rien écraser", async () => {
  const [heat, crash] = [1, 2].map(nouvelId);
  Object.assign(tables.FILMS, {
    [heat]: { Titre: "Heat", "ID TMDb": 949, Affiche: [{ url: "h" }], Synopsis: "Mon texte", "Tags / ambiance": ["Drôle"] },
    [crash]: { Titre: "Crash", "ID TMDb": 884, Affiche: [{ url: "c" }] }, // absent de TMDb : reste incomplète
  });
  const r = lire(await appel("completer-fiches", {}));
  assert.deepEqual(r.completees, ["Heat"]);
  assert.deepEqual(r.restantes.map((x) => x.titre).sort(), ["Crash", "alien"]);
  assert.equal(r.nonTraitees, 0);
  assert.equal(r.decalage, 2); // alien et Crash, sautées au prochain appel
  assert.equal(r.arret, null);
  assert.equal(appelsOpenAI.length, 1);
  assert.equal(tables.FILMS[heat]["Résumé IA"], "Un duel entre un flic et un braqueur.");
  assert.deepEqual(tables.FILMS[heat]["Tags / ambiance"], ["Drôle"]);
  assert.equal(tables.FILMS[heat].Synopsis, "Mon texte");

  // le décalage saute les fiches déjà vues
  const fin = lire(await appel("completer-fiches", { decalage: 2 }));
  assert.deepEqual([fin.completees, fin.restantes, fin.nonTraitees, fin.decalage], [[], [], 0, 2]);
  assert.equal((await appel("completer-fiches", { decalage: -1 })).statusCode, 400);

  // OpenAI sans crédit : arrêt annoncé, rien d'écrit
  delete tables.FILMS[heat]["Résumé IA"];
  panneOpenAI = (rep) => rep(429, { error: { code: "insufficient_quota" } });
  const panne = lire(await appel("completer-fiches", {}));
  assert.match(panne.arret, /quota ou crédit/);
  assert.equal(tables.FILMS[heat]["Résumé IA"], undefined);
});
