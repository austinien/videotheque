// Tests de la CDthèque : MusicBrainz et Airtable sont simulés (fetch remplacé).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const ORIGIN = "https://austinien.github.io";
Object.assign(process.env, {
  ALLOWED_ORIGIN: ORIGIN,
  AIRTABLE_BASE_ID: "appTEST",
  AIRTABLE_TOKEN: "patTEST",
  SESSION_SECRET: "s".repeat(40),
  AIRTABLE_BASE_MUSIQUE: "appMUSIQUE",
  MUSICBRAINZ_DELAI_MS: "0",
  OPENAI_API_KEY: "sk-test-secret",
  PHOTOS_QUOTA_JOUR: "2",
});
const { handle, _interne } = await import("../handler.js");

const RG_BREL = "11111111-1111-1111-1111-111111111111";
const REL_BREL_FR = "22222222-2222-2222-2222-222222222222";
const REL_BREL_DE = "33333333-3333-3333-3333-333333333333";
const RG_BO = "44444444-4444-4444-4444-444444444444";
const REL_BO = "55555555-5555-5555-5555-555555555555";
const ART_BREL = "66666666-6666-6666-6666-666666666666";
const credit = [{ name: "Jacques Brel", artist: { id: ART_BREL, name: "Jacques Brel" } }];

const RELEASES = {
  [REL_BREL_FR]: {
    id: REL_BREL_FR, title: "Les Marquises", date: "1977-11-17", country: "FR", barcode: "042281646721",
    "artist-credit": credit, "label-info": [{ label: { name: "Barclay" } }],
    "release-group": { id: RG_BREL, title: "Les Marquises", "primary-type": "Album", "secondary-types": [], "first-release-date": "1977-11-17" },
    "cover-art-archive": { front: true },
    genres: [{ name: "chanson française" }, { name: "pop" }],
    media: [{ format: "CD", tracks: [{ number: "1", title: "Jaurès", length: 183000 }, { number: "2", title: "Les Marquises", length: 241000 }] }],
  },
  [REL_BREL_DE]: {
    id: REL_BREL_DE, title: "Les Marquises", date: "1990", country: "DE", "artist-credit": credit,
    "release-group": { id: RG_BREL, title: "Les Marquises", "primary-type": "Album" }, media: [{ format: "CD" }],
  },
  [REL_BO]: {
    id: REL_BO, title: "Le Grand Bleu", date: "1988", country: "FR", "artist-credit": [{ name: "Éric Serra", artist: { id: "77777777-7777-7777-7777-777777777777", name: "Éric Serra" } }],
    "release-group": { id: RG_BO, title: "Le Grand Bleu", "primary-type": "Album", "secondary-types": ["Soundtrack"] },
    "cover-art-archive": { front: false }, genres: [],
    media: [{ format: "CD", tracks: [] }, { format: "CD", tracks: [] }],
  },
};

let tables, appelsMb, appelsOpenAI, reponseVision, occupe = 0, appelsDeezer = [], deezerQuota = 0;
const DZ_ALBUM = {
  id: 12345678, title: "Hugues Aufray en concert", upc: "602498761234", label: "Barclay", release_date: "1995-03-01", record_type: "album",
  cover_xl: "https://e-cdns-images.dzcdn.net/images/cover/abc/1000x1000.jpg", cover_medium: "https://e-cdns-images.dzcdn.net/images/cover/abc/250x250.jpg",
  artist: { id: 999, name: "Hugues Aufray" }, genres: { data: [{ id: 152, name: "Variété française" }] },
  tracks: { data: [{ title: "Céline", duration: 185 }, { title: "Santiano", duration: 150 }] },
};
let n = 0;
const nouvelId = () => "rec" + String(++n).padStart(14, "0");
function evaluer(formule, id, f) {
  if (!formule) return true;
  const conds = /^OR\((.*)\)$/.test(formule) ? formule.slice(3, -1).split(/,(?=\{|RECORD_ID|LOWER)/) : [formule];
  return conds.some((c) => {
    let m;
    if ((m = /^\{([^}]+)\}=("(?:[^"\\]|\\.)*")$/.exec(c))) return String(f[m[1]] ?? "") === JSON.parse(m[2]);
    if ((m = /^RECORD_ID\(\)=("(?:[^"\\]|\\.)*")$/.exec(c))) return id === JSON.parse(m[1]);
    if ((m = /^LOWER\(\{([^}]+)\}\)=("(?:[^"\\]|\\.)*")$/.exec(c))) return String(f[m[1]] ?? "").toLowerCase() === JSON.parse(m[2]);
    throw new Error("Formule non simulée : " + c);
  });
}
globalThis.fetch = async (input, opts = {}) => {
  const url = new URL(String(input));
  const rep = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (url.hostname === "api.openai.com") {
    assert.equal(opts.headers.Authorization, "Bearer sk-test-secret");
    appelsOpenAI.push(JSON.parse(opts.body));
    return rep(200, { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(reponseVision) }] }], usage: { input_tokens: 1200, output_tokens: 100 } });
  }
  if (url.hostname === "api.deezer.com") {
    appelsDeezer.push(url.pathname + url.search);
    if (deezerQuota > 0) { deezerQuota--; return rep(200, { error: { type: "Exception", message: "Quota limit exceeded", code: 4 } }); }
    if (url.pathname === "/album/upc:0602498761234") return rep(200, DZ_ALBUM);
    if (url.pathname === "/album/" + DZ_ALBUM.id) return rep(200, DZ_ALBUM);
    if (url.pathname.startsWith("/album/")) return rep(200, { error: { type: "DataException", message: "no data", code: 800 } });
    if (url.pathname === "/search/album") {
      const q = url.searchParams.get("q").toLowerCase();
      return rep(200, { data: q.includes("concert") ? [{ id: DZ_ALBUM.id, title: DZ_ALBUM.title, artist: DZ_ALBUM.artist, cover_medium: "https://e-cdns-images.dzcdn.net/images/cover/abc/250x250.jpg", record_type: "album" }] : [] });
    }
    return rep(404, {});
  }
  if (url.hostname === "musicbrainz.org") {
    assert.match(opts.headers["User-Agent"], /MaVideotheque/);
    assert.equal(url.searchParams.get("fmt"), "json");
    appelsMb.push(url.pathname + "?" + url.searchParams.toString());
    if (occupe > 0) { occupe--; return rep(503, {}); }
    if (url.pathname === "/ws/2/release") {
      const q = url.searchParams.get("query").toLowerCase();
      if (q === "barcode:042281646721") return rep(200, { releases: [{ ...RELEASES[REL_BREL_FR], score: 100 }] });
      if (q.includes("marquises")) return rep(200, { releases: [{ ...RELEASES[REL_BREL_DE], score: 100 }, { ...RELEASES[REL_BREL_FR], score: 99 }] });
      if (q.includes("concert")) return rep(200, { releases: [
        { id: "88888888-8888-8888-8888-888888888881", title: "Concert (DVD)", score: 100, "artist-credit": credit, "release-group": { id: "99999999-9999-9999-9999-999999999991", title: "Concert (DVD)" }, media: [{ format: "DVD-Video" }, { format: "DVD-Video" }] },
        { id: "88888888-8888-8888-8888-888888888882", title: "Concert (CD)", score: 90, "artist-credit": credit, "release-group": { id: "99999999-9999-9999-9999-999999999992", title: "Concert (CD)" }, media: [{ format: "CD" }] },
      ] });
      if (q === "barcode:3700000000000") return rep(200, { releases: [] });
      if (q.includes("bleu")) return rep(200, { releases: [{ ...RELEASES[REL_BO], score: 90 }] });
      return rep(200, { releases: [] });
    }
    const [, , , type, id] = url.pathname.split("/");
    if (type === "release" && RELEASES[id]) return rep(200, RELEASES[id]);
    if (type === "release-group" && id === RG_BO) return rep(200, { id: RG_BO, genres: [{ name: "film score" }] });
    return rep(404, {});
  }
  assert.equal(url.hostname, "api.airtable.com");
  const [, , base, table, id] = url.pathname.split("/").map(decodeURIComponent);
  // les tables musique vivent dans leur propre base, les autres dans celle des films
  assert.equal(base, ["ALBUMS", "ARTISTES", "EXEMPLAIRES_MUSIQUE"].includes(table) ? "appMUSIQUE" : "appTEST", table);
  const t = tables[table];
  const meth = opts.method || "GET";
  if (meth === "GET" && id) return t[id] ? rep(200, { id, fields: t[id] }) : rep(404, {});
  if (meth === "GET") {
    const formule = url.searchParams.get("filterByFormula");
    const max = Number(url.searchParams.get("maxRecords") || 1000);
    const recs = Object.entries(t).filter(([rid, f]) => evaluer(formule, rid, f)).slice(0, max);
    return rep(200, { records: recs.map(([rid, fields]) => ({ id: rid, createdTime: "2026-12-20T10:00:00.000Z", fields: structuredClone(fields) })) });
  }
  if (meth === "PATCH") { Object.assign(t[id], JSON.parse(opts.body).fields); return rep(200, { id, fields: t[id] }); }
  if (meth === "POST") {
    const { fields } = JSON.parse(opts.body);
    const nid = nouvelId();
    t[nid] = { ...fields };
    // liens réciproques, comme le ferait Airtable
    if (table === "EXEMPLAIRES_MUSIQUE") for (const a of fields.Album || []) (tables.ALBUMS[a].Exemplaires ||= []).push(nid);
    return rep(200, { id: nid, fields: t[nid] });
  }
  throw new Error("méthode " + meth);
};

let TOM, JULIEN;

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

beforeEach(() => {
  _interne.viderCache();
  appelsMb = []; appelsOpenAI = []; occupe = 0; appelsDeezer = []; deezerQuota = 0;
  reponseVision = { disques: [
    { titre: "Les Marquises", artiste: "Jacques Brel", code_barres: "0 42281 64672 1", support: "CD", confiance: "haute" },
    { titre: "Le Grand Bleu", artiste: "Various Artists", code_barres: "3700000000000", support: "Coffret CD", confiance: "basse" },
    { titre: null, artiste: null, code_barres: null, support: "inconnu", confiance: "basse" },
  ] };
  TOM = nouvelId(); JULIEN = nouvelId();
  tables = {
    ACCES: {
      [TOM]: { Identifiant: "tom", "Prénom": ["Tom"], Actif: true, Admin: true },
      [JULIEN]: { Identifiant: "julien", "Prénom": ["Julien"], Actif: true },
    },
    COMPTEURS: {}, ALBUMS: {}, ARTISTES: {}, EXEMPLAIRES_MUSIQUE: {},
  };
});

const jetonPour = (rec) => _interne.signer({ r: rec, v: 0, iat: 0, exp: Math.floor(Date.now() / 1000) + 3600 });
const appel = (route, corps, rec = TOM, methode = "POST") =>
  handle({ httpMethod: methode, path: "/" + route, headers: { Origin: ORIGIN, Authorization: "Bearer " + jetonPour(rec) }, body: corps ? JSON.stringify(corps) : "" });
const lire = (r) => JSON.parse(r.body);

test("recherche et import réservés à l'administrateur, catalogue ouvert à la famille", async () => {
  assert.equal((await appel("musique-chercher", { q: "marquises" }, JULIEN)).statusCode, 403);
  assert.equal((await appel("musique-importer", { elements: [{ releaseId: REL_BREL_FR, support: "CD" }] }, JULIEN)).statusCode, 403);
  assert.equal((await appel("musique-catalogue", null, JULIEN, "GET")).statusCode, 200);
  const sans = await handle({ httpMethod: "GET", path: "/musique-catalogue", headers: { Origin: ORIGIN } });
  assert.equal(sans.statusCode, 401);
  assert.equal(appelsMb.length, 0);
});

test("recherche par titre : une ligne par album, édition française préférée", async () => {
  const r = await appel("musique-chercher", { q: "marquises", artiste: "brel" });
  assert.equal(r.statusCode, 200);
  const { candidats, codeBarres } = lire(r);
  assert.equal(codeBarres, null);
  assert.equal(candidats.length, 1);
  assert.equal(candidats[0].releaseId, REL_BREL_FR);
  assert.equal(candidats[0].artistes, "Jacques Brel");
  assert.equal(candidats[0].annee, 1977);
  assert.equal(candidats[0].label, "Barclay");
  assert.equal(candidats[0].dejaDansLaBase, null);
  assert.match(candidats[0].pochette, new RegExp(`coverartarchive.org/release-group/${RG_BREL}/front-250`));
  assert.match(appelsMb[0], /query=release%3A%28marquises%29\+AND\+artist%3A%28brel%29/);
});

test("recherche par code-barres (espaces tolérés)", async () => {
  const { candidats, codeBarres } = lire(await appel("musique-chercher", { q: "0 42281 64672 1" }));
  assert.equal(codeBarres, "042281646721");
  assert.equal(candidats[0].releaseId, REL_BREL_FR);
});

test("recherche vide refusée sans appeler MusicBrainz", async () => {
  assert.equal((await appel("musique-chercher", { q: " " })).statusCode, 400);
  assert.equal(appelsMb.length, 0);
});

test("import : crée artiste, album, exemplaire ; puis doublon détecté", async () => {
  const r = lire(await appel("musique-importer", { elements: [{ releaseId: REL_BREL_FR, support: "CD", emplacement: "Salon" }] }));
  assert.equal(r.resultats[0].statut, "album_et_exemplaire");
  const [album] = Object.values(tables.ALBUMS);
  assert.equal(album.Titre, "Les Marquises");
  assert.equal(album["ID MusicBrainz"], RG_BREL);
  assert.equal(album["Année"], 1977);
  assert.deepEqual(album.Genres, ["Chanson française", "Pop"]);
  assert.equal(album.Type, "Album");
  assert.equal(album.Label, "Barclay");
  assert.equal(album.Pistes, "1. Jaurès (3:03)\n2. Les Marquises (4:01)");
  assert.equal(album["Durée"], 7);
  assert.equal(album.Pochette[0].url, `https://coverartarchive.org/release/${REL_BREL_FR}/front-500`);
  const [artiste] = Object.values(tables.ARTISTES);
  assert.deepEqual(artiste, { Nom: "Jacques Brel", "ID MusicBrainz": ART_BREL });
  const [ex] = Object.values(tables.EXEMPLAIRES_MUSIQUE);
  assert.equal(ex.Support, "CD");
  assert.equal(ex.Emplacement, "Salon");
  assert.equal(ex["Code-barres"], "042281646721");

  // même album, même support : refusé sans confirmation
  const d = lire(await appel("musique-importer", { elements: [{ releaseId: REL_BREL_DE, support: "CD" }] }));
  assert.equal(d.resultats[0].statut, "doublon");
  // autre support : nouvel exemplaire sur le même album, artiste réutilisé
  const v = lire(await appel("musique-importer", { elements: [{ releaseId: REL_BREL_DE, support: "Vinyle" }] }));
  assert.equal(v.resultats[0].statut, "exemplaire");
  // confirmation explicite d'un 2e CD
  const c = lire(await appel("musique-importer", { elements: [{ releaseId: REL_BREL_FR, support: "CD", doublon: true }] }));
  assert.equal(c.resultats[0].statut, "exemplaire");
  assert.equal(Object.keys(tables.ALBUMS).length, 1);
  assert.equal(Object.keys(tables.ARTISTES).length, 1);
  assert.equal(Object.keys(tables.EXEMPLAIRES_MUSIQUE).length, 3);

  // la recherche signale l'album déjà présent
  const { candidats } = lire(await appel("musique-chercher", { q: "marquises" }));
  assert.equal(candidats[0].dejaDansLaBase.exemplaires.length, 3);
});

test("bande originale : genres lus sur l'album, pochette de l'album, double CD", async () => {
  lire(await appel("musique-importer", { elements: [{ releaseId: REL_BO, support: "Coffret CD" }] }));
  const [album] = Object.values(tables.ALBUMS);
  assert.equal(album.Type, "Bande originale");
  assert.deepEqual(album.Genres, ["Bande originale"]);
  assert.equal(album.Pochette[0].url, `https://coverartarchive.org/release-group/${RG_BO}/front-500`);
  assert.ok(appelsMb.some((u) => u.startsWith(`/ws/2/release-group/${RG_BO}`)));
});

test("import : entrées invalides refusées", async () => {
  assert.equal((await appel("musique-importer", { elements: [{ releaseId: "pas-un-mbid", support: "CD" }] })).statusCode, 400);
  assert.equal((await appel("musique-importer", { elements: [{ releaseId: REL_BO, support: "DVD" }] })).statusCode, 400);
  assert.equal((await appel("musique-importer", { elements: Array(11).fill({ releaseId: REL_BO, support: "CD" }) })).statusCode, 400);
  const r = lire(await appel("musique-importer", { elements: [{ releaseId: "99999999-9999-9999-9999-999999999999", support: "CD" }] }));
  assert.equal(r.resultats[0].statut, "erreur");
});

test("catalogue : artistes et exemplaires résolus", async () => {
  await appel("musique-importer", { elements: [{ releaseId: REL_BREL_FR, support: "CD", emplacement: "Salon" }] });
  const { albums } = lire(await appel("musique-catalogue", null, JULIEN, "GET"));
  assert.equal(albums.length, 1);
  assert.deepEqual(albums[0].artistes, ["Jacques Brel"]);
  assert.deepEqual(albums[0].exemplaires, [{ support: "CD", emplacement: "Salon", edition: null, pretA: null }]);
  assert.equal(albums[0].pochette, `https://coverartarchive.org/release/${REL_BREL_FR}/front-500`);
});

test("utilitaires : genres, type, échappement Lucene", () => {
  assert.deepEqual(_interne.genresMusique([{ name: "hard rock" }, { name: "heavy metal" }, { name: "rap" }, { name: "polka" }]), ["Rock", "Métal", "Hip-hop"]);
  assert.equal(_interne.typeAlbum({ "primary-type": "Album", "secondary-types": ["Compilation"] }), "Compilation");
  assert.equal(_interne.typeAlbum({ "primary-type": "EP" }), "Single / EP");
  assert.equal(_interne.lucene('AC/DC: "Back"'), 'AC\\/DC\\: \\"Back\\"');
});

const IMAGE = "data:image/jpeg;base64," + Buffer.from("faux jpeg").toString("base64");

test("photo : lue par OpenAI, code-barres d'abord, puis titre ; rien écrit dans les tables", async () => {
  assert.equal((await appel("musique-analyser-photo", { image: IMAGE }, JULIEN)).statusCode, 403);
  assert.equal(appelsOpenAI.length, 0);
  const r = await appel("musique-analyser-photo", { image: IMAGE });
  assert.equal(r.statusCode, 200);
  const { disques, jetons } = lire(r);
  assert.equal(disques.length, 2); // le disque illisible est écarté
  assert.equal(disques[0].lu.codeBarres, "042281646721");
  assert.equal(disques[0].candidats[0].releaseId, REL_BREL_FR);
  // code-barres inconnu → recherche par titre, sans « Various Artists » comme artiste
  assert.equal(disques[1].candidats[0].releaseId, REL_BO);
  assert.equal(disques[1].support, "Coffret CD");
  assert.ok(appelsMb.some((u) => u.includes("query=release%3A%28Le+Grand+Bleu%29&")));
  assert.ok(!appelsMb.some((u) => /Various/.test(u)));
  assert.deepEqual(jetons, { entree: 1200, sortie: 100 });
  assert.equal(appelsOpenAI[0].store, false);
  assert.equal(appelsOpenAI[0].text.format.name, "disques");
  assert.equal(Object.keys(tables.ALBUMS).length, 0);
  assert.equal(Object.keys(tables.EXEMPLAIRES_MUSIQUE).length, 0);
});

test("photo : quota journalier vérifié avant OpenAI, image invalide refusée", async () => {
  assert.equal((await appel("musique-analyser-photo", { image: "pas une image" })).statusCode, 400);
  reponseVision = { disques: [] };
  assert.equal((await appel("musique-analyser-photo", { image: IMAGE })).statusCode, 200);
  assert.equal((await appel("musique-analyser-photo", { image: IMAGE })).statusCode, 200);
  const r = await appel("musique-analyser-photo", { image: IMAGE });
  assert.equal(r.statusCode, 429);
  assert.equal(appelsOpenAI.length, 2);
});

test("MusicBrainz occupé : relance automatique, puis message si ça dure", async () => {
  occupe = 2;
  const r = lire(await appel("musique-chercher", { q: "marquises" }));
  assert.equal(r.candidats[0].releaseId, REL_BREL_FR);
  assert.equal(appelsMb.length, 3);
  occupe = 10;
  const k = await appel("musique-chercher", { q: "marquises" });
  assert.equal(k.statusCode, 503);
  assert.equal(appelsMb.length, 3 + 4); // 1 essai + 3 relances
});

test("photo : un disque introuvable faute de temps n'empêche pas les autres", async () => {
  occupe = 4; // le premier disque échoue après ses 3 relances
  const { disques } = lire(await appel("musique-analyser-photo", { image: IMAGE }));
  assert.equal(disques[0].erreur, "MusicBrainz est occupé, réessaie dans quelques secondes");
  assert.equal(disques[0].candidats.length, 0);
  assert.equal(disques[1].candidats[0].releaseId, REL_BO);
});

test("les éditions vidéo passent après les CD", async () => {
  const { candidats } = lire(await appel("musique-chercher", { q: "concert" }));
  assert.deepEqual(candidats.map((c) => c.titre), ["Concert (CD)"]);
});

test("import groupé : 10 CD en une poignée d'appels Airtable", async () => {
  // 10 éditions différentes de 2 albums : 2 albums, 1 artiste, 10 exemplaires (doublons confirmés)
  const elements = Array.from({ length: 10 }, (_, i) => ({ releaseId: i % 2 ? REL_BREL_FR : REL_BO, support: "CD", doublon: true }));
  const avant = _interne.appelsAirtable();
  const { resultats } = lire(await appel("musique-importer", { elements }));
  const appels = _interne.appelsAirtable() - avant;
  assert.deepEqual(resultats.map((r) => r.statut), ["album_et_exemplaire", "album_et_exemplaire", ...Array(8).fill("exemplaire")]);
  assert.equal(Object.keys(tables.ALBUMS).length, 2);
  assert.equal(Object.keys(tables.ARTISTES).length, 2);
  assert.equal(Object.keys(tables.EXEMPLAIRES_MUSIQUE).length, 10);
  // session 1 + albums existants 1 + artistes 1 + création artistes 1 + albums 1 + exemplaires 1
  assert.ok(appels <= 6, `${appels} appels Airtable`);
});

test("dans un même lot, le 2e exemplaire du même support est un doublon sans confirmation", async () => {
  const { resultats } = lire(await appel("musique-importer", { elements: [{ releaseId: REL_BREL_FR, support: "CD" }, { releaseId: REL_BREL_DE, support: "CD" }] }));
  assert.deepEqual(resultats.map((r) => r.statut), ["album_et_exemplaire", "doublon"]);
});

// ----- MusicBrainz interrogé par le navigateur (adresse IP de la maison) -----

test("candidats à partir de recherches faites par le navigateur, sans appeler MusicBrainz", async () => {
  assert.equal((await appel("musique-candidats", { groupes: [[RELEASES[REL_BREL_FR]]] }, JULIEN)).statusCode, 403);
  const r = await appel("musique-candidats", { groupes: [
    [{ ...RELEASES[REL_BREL_DE], score: 100 }, { ...RELEASES[REL_BREL_FR], score: 99, champInconnu: "x".repeat(5000) }],
    [],
    [{ ...RELEASES[REL_BO], score: 90 }, { id: "pas-un-mbid" }, null],
  ] });
  assert.equal(r.statusCode, 200);
  const { groupes } = lire(r);
  assert.equal(groupes.length, 3);
  assert.equal(groupes[0][0].releaseId, REL_BREL_FR); // édition française préférée, comme côté serveur
  assert.equal(groupes[0][0].label, "Barclay");
  assert.deepEqual(groupes[1], []);
  assert.equal(groupes[2].length, 1);
  assert.equal(groupes[2][0].type, "Bande originale");
  assert.equal(appelsMb.length, 0);
  assert.equal((await appel("musique-candidats", { groupes: [] })).statusCode, 400);
  assert.equal((await appel("musique-candidats", { groupes: Array(21).fill([]) })).statusCode, 400);
});

test("photo sans recherche serveur : le navigateur cherchera lui-même", async () => {
  const { disques } = lire(await appel("musique-analyser-photo", { image: IMAGE, rechercher: false }));
  assert.equal(disques.length, 2);
  assert.deepEqual(disques.map((d) => d.candidats), [[], []]);
  assert.equal(appelsMb.length, 0);
});

test("import avec la fiche lue par le navigateur : aucun appel MusicBrainz côté serveur", async () => {
  const { resultats } = lire(await appel("musique-importer", { elements: [
    { releaseId: REL_BREL_FR, support: "CD", release: RELEASES[REL_BREL_FR] },
    { releaseId: REL_BO, support: "Coffret CD", release: RELEASES[REL_BO], genresRg: [{ name: "film score" }] },
  ] }));
  assert.deepEqual(resultats.map((r) => r.statut), ["album_et_exemplaire", "album_et_exemplaire"]);
  assert.equal(appelsMb.length, 0);
  const albums = Object.values(tables.ALBUMS);
  assert.equal(albums[0].Pistes, "1. Jaurès (3:03)\n2. Les Marquises (4:01)");
  assert.deepEqual(albums[0].Genres, ["Chanson française", "Pop"]);
  assert.equal(albums[0].Pochette[0].url, `https://coverartarchive.org/release/${REL_BREL_FR}/front-500`);
  assert.deepEqual(albums[1].Genres, ["Bande originale"]);
  assert.equal(Object.values(tables.EXEMPLAIRES_MUSIQUE)[0]["Code-barres"], "042281646721");
});

test("import : fiche du navigateur qui ne correspond pas à l'ID refusée", async () => {
  const r = await appel("musique-importer", { elements: [{ releaseId: REL_BO, support: "CD", release: RELEASES[REL_BREL_FR] }] });
  assert.equal(r.statusCode, 400);
  assert.equal(Object.keys(tables.ALBUMS).length, 0);
});

// ----- Deezer, en secours de MusicBrainz -----

test("Deezer : code-barres (UPC à 12 chiffres), puis titre ; réservé à l'admin", async () => {
  assert.equal((await appel("musique-deezer", { disques: [{ codeBarres: "602498761234" }] }, JULIEN)).statusCode, 403);
  const r = await appel("musique-deezer", { disques: [
    { codeBarres: "602498761234" },
    { titre: "En concert", artiste: "Hugues Aufray" },
    { titre: "Introuvable", artiste: null },
  ] });
  assert.equal(r.statusCode, 200);
  const { disques } = lire(r);
  assert.equal(disques[0].candidats[0].releaseId, "dz:12345678");
  assert.equal(disques[0].candidats[0].annee, 1995);
  assert.equal(disques[0].candidats[0].pochette, "https://e-cdns-images.dzcdn.net/images/cover/abc/250x250.jpg");
  assert.ok(appelsDeezer.includes("/album/upc:0602498761234"));
  assert.equal(disques[1].candidats[0].releaseId, "dz:12345678");
  assert.deepEqual(disques[2].candidats, []);
  assert.equal(appelsMb.length, 0);
  assert.equal((await appel("musique-deezer", { disques: [] })).statusCode, 400);
});

test("Deezer occupé : le disque est signalé, les autres continuent", async () => {
  deezerQuota = 1;
  const { disques } = lire(await appel("musique-deezer", { disques: [{ codeBarres: "602498761234" }, { titre: "concert" }] }));
  assert.equal(disques[0].erreur, "Deezer est occupé, réessaie dans quelques secondes");
  assert.equal(disques[1].candidats[0].releaseId, "dz:12345678");
});

test("import d'un album Deezer : ID Deezer, artiste retrouvé par son nom, doublon détecté", async () => {
  const r = lire(await appel("musique-importer", { elements: [{ releaseId: "dz:12345678", support: "CD", emplacement: "Tiroir 2" }] }));
  assert.equal(r.resultats[0].statut, "album_et_exemplaire");
  const [album] = Object.values(tables.ALBUMS);
  assert.equal(album.Titre, "Hugues Aufray en concert");
  assert.equal(album["ID Deezer"], "12345678");
  assert.equal(album["ID MusicBrainz"], undefined);
  assert.equal(album["Année"], 1995);
  assert.deepEqual(album.Genres, ["Chanson française"]);
  assert.equal(album.Label, "Barclay");
  assert.equal(album.Pistes, "1. Céline (3:05)\n2. Santiano (2:30)");
  assert.equal(album.Pochette[0].url, "https://e-cdns-images.dzcdn.net/images/cover/abc/1000x1000.jpg");
  assert.deepEqual(Object.values(tables.ARTISTES), [{ Nom: "Hugues Aufray" }]);
  const [ex] = Object.values(tables.EXEMPLAIRES_MUSIQUE);
  assert.equal(ex["Code-barres"], "602498761234");
  assert.equal(ex["ID MusicBrainz release"], undefined);
  assert.match(ex.Notes, /fiche Deezer/);
  assert.equal(appelsMb.length, 0);

  // même album : doublon ; la recherche Deezer le signale ; l'artiste n'est pas recréé
  const d = lire(await appel("musique-importer", { elements: [{ releaseId: "dz:12345678", support: "CD" }] }));
  assert.equal(d.resultats[0].statut, "doublon");
  const { disques } = lire(await appel("musique-deezer", { disques: [{ titre: "concert" }] }));
  assert.equal(disques[0].candidats[0].dejaDansLaBase.exemplaires[0].emplacement, "Tiroir 2");
  tables.ALBUMS = {}; tables.EXEMPLAIRES_MUSIQUE = {};
  lire(await appel("musique-importer", { elements: [{ releaseId: "dz:12345678", support: "CD" }] }));
  assert.equal(Object.keys(tables.ARTISTES).length, 1);
});

test("import Deezer : identifiant invalide ou inconnu", async () => {
  assert.equal((await appel("musique-importer", { elements: [{ releaseId: "dz:abc", support: "CD" }] })).statusCode, 400);
  const r = lire(await appel("musique-importer", { elements: [{ releaseId: "dz:1", support: "CD" }] }));
  assert.equal(r.resultats[0].statut, "erreur");
  assert.equal(r.resultats[0].message, "Album introuvable sur Deezer");
});
