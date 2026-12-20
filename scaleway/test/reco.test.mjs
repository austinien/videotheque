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

let tables, appelsOpenAI, reponseOpenAI, appelsMake;
function evaluer(formule, id, f) {
  if (!formule) return true;
  if (formule === "AND(NOT({À enrichir}),NOT({À vérifier}))") return !f["À enrichir"] && !f["À vérifier"];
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
  if (meth === "POST") { const nid = "rec" + Math.random().toString(36).slice(2, 16).padEnd(14, "0"); t[nid] = { ...fields }; return rep(200, { id: nid, fields: t[nid] }); }
  throw new Error("méthode " + meth);
};

const ID = (s) => "rec" + s.padEnd(14, "0");
const TOM = ID("tom"), JULIEN = ID("julien"), M_TOM = ID("mtom"), M_JULIEN = ID("mjulien");
const G_ACTION = ID("gaction"), G_THRILLER = ID("gthriller"), G_HORREUR = ID("ghorreur"), G_COMEDIE = ID("gcomedie");
const HEAT = ID("heat"), MADMAX = ID("madmax"), CRASH = ID("crash"), RING = ID("ring"), AMOUR = ID("amour"), BROUILLON = ID("brouillon");
const PACINO = ID("pacino"), DENIRO = ID("deniro"), MANN = ID("mann"), HARDY = ID("hardy");

beforeEach(async () => {
  appelsOpenAI = [];
  appelsMake = [];
  delete process.env.RECO_MOTEUR;
  tables = {
    ACCES: {
      [TOM]: { Identifiant: "tom", "Prénom": ["Tom"], Membre: [M_TOM], Actif: true, Admin: true },
      [JULIEN]: { Identifiant: "julien", "Prénom": ["Julien"], Membre: [M_JULIEN], Actif: true },
    },
    COMPTEURS: {},
    GENRES: {
      [G_ACTION]: { Genre: "Action" }, [G_THRILLER]: { Genre: "Thriller" },
      [G_HORREUR]: { Genre: "Horreur" }, [G_COMEDIE]: { Genre: "Comédie" },
    },
    PERSONNES: { [PACINO]: { Nom: "Al Pacino" }, [DENIRO]: { Nom: "Robert De Niro" }, [MANN]: { Nom: "Michael Mann" }, [HARDY]: { Nom: "Tom Hardy" } },
    FILMS: {
      [HEAT]: {
        Titre: "Heat", "Année": 1995, "Durée": 170, Genres: [G_ACTION, G_THRILLER], "Tags / ambiance": ["Tendu"],
        "Acteurs principaux": [PACINO, DENIRO], "Réalisateurs": [MANN],
        Affiche: [{ url: "https://dl.airtable.com/heat.jpg", thumbnails: { large: { url: "https://dl.airtable.com/heat-large.jpg" } } }],
      },
      [MADMAX]: { Titre: "Mad Max: Fury Road", "Année": 2015, "Durée": 120, Genres: [G_ACTION], "Acteurs principaux": [HARDY] },
      [CRASH]: { Titre: "Crash", "Année": 1996, "Durée": 100, Genres: [G_THRILLER] },
      [RING]: { Titre: "Ring", "Année": 1998, "Durée": 96, Genres: [G_HORREUR] },
      [AMOUR]: { Titre: "Amour & Amnésie", "Année": 2004, "Durée": 99, Genres: [G_COMEDIE] },
      [BROUILLON]: { Titre: "Brouillon", Genres: [G_ACTION], "À vérifier": true },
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
    affiche: "https://dl.airtable.com/heat-large.jpg", vu: false, raison: "R1",
  });
  assert.equal(r.films[1].acteurs[0], "Tom Hardy");
  assert.equal(r.films[1].affiche, null);
  assert.equal(r.films[1].vu, true); // vu par Tom
});

test("avis : seulement ceux du membre de la session ; absence d'avis = non vu", async () => {
  reponseOpenAI = { intro: "", choix: [] };
  await appel("recommandation", { jeton: jetonPour(TOM), corps: { demande: "action", membre: "Julien" } });
  const consigne = appelsOpenAI[0].input[0].content[0].text;
  assert.match(consigne, /Mad Max.*Tom : vu, note 9\/10/);
  assert.match(consigne, /Heat.*Tom : non vu/);
  assert.doesNotMatch(consigne, /secret de Julien|Julien/);
});

test("identifiants inventés ou hors filtre ignorés, 3 films maximum", async () => {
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
