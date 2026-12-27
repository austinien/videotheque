// Neon : copie depuis Airtable puis fonctionnement de l'app sur une vraie base Postgres (PGlite, en mémoire).
// Seuls le transport HTTPS de Neon, Airtable, TMDb et OpenAI sont simulés.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";

const ORIGIN = "https://austinien.github.io";
const DSN = "postgresql://proprietaire:motdepasse@ep-test-123-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require";
Object.assign(process.env, {
  ALLOWED_ORIGIN: ORIGIN, AIRTABLE_BASE_ID: "appFILMS", AIRTABLE_TOKEN: "patTEST", SESSION_SECRET: "s".repeat(40),
  OPENAI_API_KEY: "sk-test", TMDB_TOKEN: "tmdb-test", NEON_DATABASE_URL: DSN,
});
const { handle, _interne } = await import("../handler.js");

const rid = (x) => "rec" + x.padEnd(14, "x");
const TOM = rid("Tom"), JULIEN = rid("Julien"), A_TOM = rid("AccesTom"), A_JULIEN = rid("AccesJulien");
const ALIEN = rid("Alien"), SERIE = rid("Serie"), ENRICHIR = rid("Enrichir"), SF = rid("SF"), HORREUR = rid("Horreur");
const RELEASE = "d6ba59eb-2032-4919-8aff-138076f83939", GROUPE = "f5f5f462-ad69-3db4-9c1b-a88aec7790e3", ARTISTE = "f8e2ddaf-f556-4e1f-8ab2-f111bc6410ee";
let airtable, appelsAirtable, tmdbEnPanne, derniereConsigne;
const db = new PGlite();

function donnees() {
  const t = {
    MEMBRES: { [TOM]: { "Prénom": "Tom", AVIS: [rid("Avis1")] }, [JULIEN]: { "Prénom": "Julien" } },
    ACCES: {
      [A_TOM]: { Identifiant: "tom", Membre: [TOM], "Prénom": ["Tom"], Actif: true, Admin: true, "Hash PIN": "secret", "Email Google": "tom@example.com" },
      [A_JULIEN]: { Identifiant: "julien", Membre: [JULIEN], "Prénom": ["Julien"], Actif: true },
    },
    GENRES: { [SF]: { Genre: "Science-Fiction" }, [HORREUR]: { Genre: "Horreur" } },
    FILMS: {
      [ALIEN]: { Titre: 'Alien, le "huitième" passager', "ID TMDb": 348, "Année": 1979, "Durée": 117, Genres: [SF, HORREUR], "Tags / ambiance": ["Tendu"], "Note TMDb /10": 8.1, "Résumé IA": "L'équipage", Affiche: [{ url: "https://dl.airtable.com/expire.jpg" }], "Notes MAJ le": "2026-12-20" },
      [SERIE]: { Titre: "Série homonyme", "ID TMDb": 348, Type: "Série" },
      [ENRICHIR]: { Titre: "À compléter", "ID TMDb": 5, "À enrichir": true },
    },
    EXEMPLAIRES: { [rid("Ex1")]: { Exemplaire: "Alien — DVD", Film: [ALIEN], Support: "DVD", "Propriétaire": [TOM, JULIEN] } },
    AVIS: {
      [rid("Avis1")]: { Membre: [TOM], Film: [ALIEN], Vu: true, "Note personnelle /10": 9, "Date de dernier visionnage": "2026-09-02" },
      [rid("AvisVide")]: {},
    },
  };
  for (let i = 0; i < 230; i++) {
    t.FILMS[rid("F" + i)] = { Titre: "Film " + i, "ID TMDb": 10000 + i };
    t.EXEMPLAIRES[rid("E" + i)] = { Film: [rid("F" + i)], Support: "DVD" };
  }
  return t;
}

globalThis.fetch = async (input, opts = {}) => {
  const url = new URL(String(input));
  const rep = (status, body) => new Response(JSON.stringify(body), { status });
  if (url.hostname === "api.eu-central-1.aws.neon.tech") {
    assert.equal(url.pathname, "/sql");
    assert.equal(opts.headers["Neon-Connection-String"], DSN);
    try {
      const results = await db.transaction(async (tx) => {
        const out = [];
        for (const { query, params } of JSON.parse(opts.body).queries) out.push({ rows: (await tx.query(query, params)).rows });
        return out;
      });
      return rep(200, { results });
    } catch (e) {
      return rep(400, { message: e.message, code: e.code });
    }
  }
  if (url.hostname === "api.themoviedb.org") {
    if (tmdbEnPanne) return rep(500, {});
    const [, , media, id] = url.pathname.split("/");
    if (media === "movie" && id === "949")
      return rep(200, { id: 949, title: "Heat", original_title: "Heat", release_date: "1995-12-15", overview: "Un braqueur.", runtime: 170, vote_average: 7.94, poster_path: "/heat.jpg", genres: [{ name: "Crime" }], credits: { crew: [{ job: "Director", name: "Michael Mann" }], cast: [{ name: "Al Pacino" }] } });
    return id === "5" ? rep(404, {}) : rep(200, { poster_path: `/${media}-${id}.jpg` });
  }
  if (url.hostname === "musicbrainz.org") {
    if (url.pathname.includes("/release-group/")) return rep(200, { genres: [{ name: "rock", count: 3 }] });
    return rep(200, {
      id: RELEASE, title: "Idéal standard", date: "2005", barcode: "094634360401", "cover-art-archive": { front: true },
      "artist-credit": [{ name: "Jean-Louis Aubert", artist: { id: ARTISTE, name: "Jean-Louis Aubert" } }],
      "release-group": { id: GROUPE, title: "Idéal standard", "first-release-date": "2005", "primary-type": "Album" },
      media: [{ tracks: [{ title: "Parle-moi", length: 221000 }] }], "label-info": [{ label: { name: "Virgin" } }], genres: [],
    });
  }
  if (url.hostname === "api.openai.com") {
    const corps = JSON.parse(opts.body);
    derniereConsigne = JSON.stringify(corps);
    const texte = corps.text.format.name === "tags" || derniereConsigne.includes("Analyse ") ? { tags: ["Tendu"], resume: "Duel." } : { intro: "Voici", choix: [{ id: ALIEN, raison: "Culte" }] };
    return rep(200, { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(texte) }] }] });
  }
  assert.equal(url.hostname, "api.airtable.com");
  appelsAirtable++;
  assert.equal(opts.method, "GET", "Airtable ne doit jamais être modifié");
  const [, , , table, id] = url.pathname.split("/").map(decodeURIComponent);
  if (id) return airtable[table][id] ? rep(200, { id, fields: airtable[table][id] }) : rep(404, {});
  const tous = Object.entries(airtable[table]);
  const debut = Number((url.searchParams.get("offset") || "itr/0").split("/")[1]);
  return rep(200, {
    records: tous.slice(debut, debut + 100).map(([i, fields]) => ({ id: i, createdTime: "2026-12-19T12:00:00.000Z", fields })),
    ...(debut + 100 < tous.length ? { offset: `itr/${debut + 100}` } : {}),
  });
};

const jeton = (r) => _interne.signer({ r, v: 0, iat: 0, exp: Math.floor(Date.now() / 1000) + 3600 });
const appel = async (route, corps, qui = A_TOM) => {
  const r = await handle({ httpMethod: corps ? "POST" : "GET", path: "/" + route, headers: { origin: ORIGIN, authorization: "Bearer " + jeton(qui) }, body: corps && JSON.stringify(corps) });
  return { statut: r.statusCode, ...JSON.parse(r.body) };
};
async function copier() {
  let { suite, statut, ...reste } = await appel("copier-vers-neon", {});
  if (statut !== 200) return { statut, ...reste };
  const total = {};
  let r;
  while (suite) {
    r = await appel("copier-vers-neon", suite);
    assert.equal(r.statut, 200);
    total[r.table] = (total[r.table] || 0) + r.copies;
    suite = r.suite;
  }
  return { total, dansNeon: r.dansNeon };
}

before(() => { console.error = () => {}; });
beforeEach(async () => {
  _interne.viderCache();
  delete process.env.STOCKAGE;
  airtable = donnees();
  tmdbEnPanne = false;
  await db.exec("drop schema public cascade; create schema public;");
  await copier();
  process.env.STOCKAGE = "neon";
  _interne.viderCache();
  appelsAirtable = 0;
});

test("copie : tout arrive, par pages, liens et genres compris", async () => {
  delete process.env.STOCKAGE;
  const { total, dansNeon } = await copier(); // relancer ne crée pas de doublon
  assert.deepEqual(total, { MEMBRES: 2, FILMS: 233, EXEMPLAIRES: 231, AVIS: 1, ACCES: 2 });
  assert.deepEqual(dansNeon, total);
  const f = (await db.query(`select * from "FILMS" where id = $1`, [ALIEN])).rows[0];
  assert.deepEqual(f.Genres, ["Science-Fiction", "Horreur"]);
  assert.equal(f.Affiche, "https://image.tmdb.org/t/p/w500/movie-348.jpg");
  assert.equal(f.Titre, 'Alien, le "huitième" passager');
  const colonnes = (await db.query(`select column_name from information_schema.columns where table_name = 'ACCES'`)).rows.map((x) => x.column_name);
  assert.ok(!colonnes.includes("Hash PIN"));
});

test("copie : TMDb en panne, les fiches passent quand même sans affiche", async () => {
  delete process.env.STOCKAGE;
  tmdbEnPanne = true;
  assert.equal((await copier()).total.FILMS, 233);
});

test("copie : réservée à l'admin, refusée une fois sur Neon ou si l'app y a déjà écrit", async () => {
  assert.equal((await appel("copier-vers-neon", {})).statut, 409);
  assert.equal((await appel("importer", { elements: [{ tmdbId: 949, support: "DVD", steelbook: false }] })).statut, 200);
  delete process.env.STOCKAGE;
  _interne.viderCache();
  assert.equal((await appel("copier-vers-neon", {}, A_JULIEN)).statut, 403);
  assert.equal((await appel("copier-vers-neon", {})).statut, 409);
  assert.equal((await appel("copier-vers-neon", { table: "pg_user" })).statut, 400);
  assert.equal(Number((await db.query(`select count(*) as n from "FILMS"`)).rows[0].n), 234);
});

test("bouton de copie : annoncé à l'admin seulement, et seulement avant la bascule", async () => {
  assert.equal((await appel("session")).membre.copieNeon, undefined);
  delete process.env.STOCKAGE;
  _interne.viderCache();
  assert.equal((await appel("session")).membre.copieNeon, true);
  assert.equal((await appel("session", null, A_JULIEN)).membre.copieNeon, undefined);
});

test("import : nouveau film puis doublon, sans confondre film et série de même numéro", async () => {
  const element = { tmdbId: 949, support: "DVD", coffret: "Mann", steelbook: false };
  const r = await appel("importer", { elements: [element, { tmdbId: 348, support: "Blu-ray", steelbook: false }, { tmdbId: 348, support: "DVD", steelbook: false }] });
  assert.deepEqual(r.resultats.map((x) => x.statut), ["film_et_exemplaire", "exemplaire", "doublon"]);
  assert.equal(r.resultats[1].filmId, ALIEN);
  const heat = (await db.query(`select * from "FILMS" where "ID TMDb" = 949`)).rows[0];
  assert.deepEqual([heat.Titre, heat["Réalisateurs"], heat.Genres, heat.Affiche], ["Heat", "Michael Mann", ["Crime"], "https://image.tmdb.org/t/p/w500/heat.jpg"]);
  assert.match(heat.id, /^recNEON[0-9a-f]{10}$/);
  assert.equal((await appel("importer", { elements: [element] })).resultats[0].statut, "doublon");
  // sans fiche TMDb : titre avec guillemets et apostrophe, retrouvé dans Postgres
  const libre = { titreLibre: `L'effet "Papayon"`, support: "DVD", steelbook: false };
  assert.equal((await appel("importer", { elements: [libre] })).resultats[0].statut, "film_et_exemplaire");
  assert.equal((await appel("importer", { elements: [libre] })).resultats[0].statut, "doublon");
  assert.equal(appelsAirtable, 0);
});

test("avis : individuel, modifiable, supprimable", async () => {
  const film = rid("F1");
  assert.equal((await appel("avis", { film, note: 7, commentaire: "L'été \"parfait\"", date: "2026-12-01" })).monAvis.note, 7);
  assert.deepEqual((await appel("avis", { film, note: 8, commentaire: "", date: null })).monAvis, { vu: true, note: 8, commentaire: "", date: null });
  const deTom = (await appel("chercher-film", { q: "Film 1" })).films.find((f) => f.id === film);
  const deJulien = (await appel("chercher-film", { q: "Film 1" }, A_JULIEN)).films.find((f) => f.id === film);
  assert.equal(deTom.monAvis.note, 8);
  assert.equal(deJulien.monAvis, null); // absence d'avis = non vu
  assert.deepEqual(deJulien.avisFamille.map((a) => [a.prenom, a.note]), [["Tom", 8]]);
  assert.equal((await appel("avis", { film, supprimer: true })).monAvis, null);
  assert.equal(Number((await db.query(`select count(*) as n from "AVIS"`)).rows[0].n), 1);
  assert.equal((await appel("avis", { film: rid("Inconnu"), note: 5 })).statut, 404);
});

test("recommandation : catalogue, genres, affiche, avis et compteurs lus dans Neon", async () => {
  const r = await appel("recommandation", { demande: "un film d'horreur" });
  assert.equal(r.statut, 200);
  assert.equal(r.films[0].id, ALIEN);
  assert.equal(r.films[0].affiche, "https://image.tmdb.org/t/p/w500/movie-348.jpg");
  assert.deepEqual(r.films[0].genres, ["Science-Fiction", "Horreur"]);
  assert.equal(r.films[0].monAvis.date, "2026-09-02");
  assert.ok(!derniereConsigne.includes("Film 12 ")); // filtre par genre
  assert.ok(!derniereConsigne.includes("À compléter")); // « À enrichir » écarté
  await appel("recommandation", { demande: "un film d'horreur" });
  assert.deepEqual((await db.query(`select "Nombre" as n from "COMPTEURS"`)).rows.map((x) => x.n), [2, 2]);
  assert.equal(appelsAirtable, 0);
});

test("session : révoquée partout, compte désactivé refusé", async () => {
  assert.equal((await appel("deconnexion", { partout: true })).statut, 200);
  assert.equal((await appel("session")).statut, 401);
  await db.query(`update "ACCES" set "Actif" = false where id = $1`, [A_JULIEN]);
  assert.equal((await appel("session", null, A_JULIEN)).statut, 401);
});

test("formules : valeurs en paramètres, formes inconnues refusées", () => {
  const p = [];
  const piege = `x"' ); drop table "FILMS"; --`;
  const sql = _interne.formuleVersSql(`AND(LOWER({Email Google})=${_interne.chaineFormule(piege)}, {Google sub}="")`, "ACCES", p);
  assert.deepEqual(p, [piege, ""]);
  assert.ok(!sql.includes("drop"));
  assert.throws(() => _interne.formuleVersSql(`{Inconnu}="x"`, "ACCES", []));
  assert.throws(() => _interne.formuleVersSql(`{Actif}) or (1=1`, "ACCES", []));
});

test("panne Neon : message générique, jamais l'adresse de connexion", async () => {
  await db.exec(`drop table "ACCES"`);
  const r = await appel("session");
  assert.equal(r.statut, 500);
  assert.ok(!JSON.stringify(r).includes("motdepasse"));
});

test("CDthèque : ajout, doublon, catalogue et date d'ajout dans Neon, sans Airtable", async () => {
  const element = { releaseId: RELEASE, support: "CD", emplacement: "Salon" };
  assert.equal((await appel("musique-importer", { elements: [element] })).resultats[0].statut, "album_et_exemplaire");
  assert.equal((await appel("musique-importer", { elements: [element] })).resultats[0].statut, "doublon");
  assert.equal((await appel("musique-importer", { elements: [{ ...element, support: "Vinyle" }] })).resultats[0].statut, "exemplaire");
  const { albums } = await appel("musique-catalogue");
  assert.equal(albums.length, 1);
  assert.deepEqual(albums[0].artistes, ["Jean-Louis Aubert"]);
  assert.equal(albums[0].pochette, `https://coverartarchive.org/release/${RELEASE}/front-500`);
  assert.deepEqual(albums[0].exemplaires.map((x) => [x.support, x.emplacement]), [["CD", "Salon"], ["Vinyle", "Salon"]]);
  assert.ok(Date.parse(albums[0].ajout) > Date.now() - 60000);
  assert.equal(appelsAirtable, 0);
});

test("copie des films : ne vide jamais la CDthèque", async () => {
  await db.query(`insert into "ARTISTES" ("Nom") values ('Hugues Aufray')`);
  delete process.env.STOCKAGE;
  _interne.viderCache();
  assert.equal((await copier()).total.FILMS, 233);
  assert.equal((await db.query(`select 1 from "ARTISTES"`)).rows.length, 1);
});

test("foyers : colonne ajoutée au premier enregistrement, réglage réservé à l'admin", async () => {
  await db.exec(`alter table "MEMBRES" drop column "Foyer"`); // la base actuelle, copiée avant les foyers
  let r = await appel("foyers");
  assert.equal(r.statut, 200);
  assert.equal(r.monFoyer, null);
  assert.deepEqual(r.membres, [{ id: JULIEN, prenom: "Julien", foyer: "" }, { id: TOM, prenom: "Tom", foyer: "" }]);
  assert.equal((await appel("recommandation", { demande: "un film tendu", filtres: { monFoyer: true } })).statut, 200);

  assert.equal((await appel("foyers", { membre: JULIEN, foyer: "Paris" }, A_JULIEN)).statut, 403);
  assert.equal((await appel("foyers", { membre: ALIEN, foyer: "Paris" })).statut, 400);
  assert.equal((await appel("foyers", { membre: JULIEN, foyer: "x".repeat(41) })).statut, 400);

  r = await appel("foyers", { membre: JULIEN, foyer: "  Paris " });
  assert.equal(r.membres[0].foyer, "Paris");
  r = await appel("foyers", undefined, A_JULIEN);
  assert.deepEqual(r, { statut: 200, monFoyer: "Paris" }); // pas la liste des membres
  r = await appel("foyers", { membre: JULIEN, foyer: "" });
  assert.equal(r.membres[0].foyer, "");
  assert.equal((await db.query(`select "Prénom" from "MEMBRES" where id = $1`, [JULIEN])).rows[0]["Prénom"], "Julien");
});
