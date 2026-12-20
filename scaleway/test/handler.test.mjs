// Tests de la passerelle : Airtable, Google et Make sont simulés (fetch remplacé).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const ORIGIN = "https://austinien.github.io";
const CLIENT_ID = "123-test.apps.googleusercontent.com";
Object.assign(process.env, {
  ALLOWED_ORIGIN: ORIGIN,
  GOOGLE_CLIENT_ID: CLIENT_ID,
  AIRTABLE_BASE_ID: "appTEST",
  AIRTABLE_TOKEN: "patTEST",
  SESSION_SECRET: "s".repeat(40),
  MAKE_RECOMMANDATION_URL: "https://hook.eu1.make.com/secret-reco",
  RECO_QUOTA_JOUR: "3",
  RECO_QUOTA_TOTAL: "5",
});
const { handle, _interne } = await import("../handler.js");

// ---------- Faux Google ----------
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "kid-test";
const jwk = { ...publicKey.export({ format: "jwk" }), kid: KID, alg: "RS256", use: "sig" };
function jetonGoogle(charge, { kid = KID, cle = privateKey } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = Buffer.from(JSON.stringify({ alg: "RS256", kid, typ: "JWT" })).toString("base64url");
  const c = Buffer.from(
    JSON.stringify({ iss: "https://accounts.google.com", aud: CLIENT_ID, iat: now, exp: now + 3600, email_verified: true, ...charge })
  ).toString("base64url");
  const s = crypto.sign("RSA-SHA256", Buffer.from(`${h}.${c}`), cle).toString("base64url");
  return `${h}.${c}.${s}`;
}

// ---------- Faux Airtable (évalue les quelques formules utilisées) ----------
let tables, appelsMake;
function evaluer(formule, f) {
  const lit = (s) => JSON.parse(s);
  let m;
  if ((m = /^\{([^}]+)\}=("(?:[^"\\]|\\.)*")$/.exec(formule))) return String(f[m[1]] ?? "") === lit(m[2]);
  if ((m = /^AND\(\{(.+?)\}, \{(.+?)\}!=""\)$/.exec(formule))) return !!f[m[1]] && !!f[m[2]];
  if ((m = /^AND\(LOWER\(\{(.+?)\}\)=("(?:[^"\\]|\\.)*"), \{(.+?)\}=""\)$/.exec(formule)))
    return String(f[m[1]] ?? "").toLowerCase() === lit(m[2]) && !f[m[3]];
  throw new Error("Formule non simulée : " + formule);
}
let n = 0;
const nouvelId = () => "rec" + String(++n).padStart(14, "0");
globalThis.fetch = async (input, opts = {}) => {
  const url = new URL(String(input));
  const rep = (status, body, headers = {}) =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
  if (url.hostname === "www.googleapis.com") return rep(200, { keys: [jwk] }, { "cache-control": "max-age=3600" });
  if (url.hostname === "hook.eu1.make.com") {
    appelsMake.push(Object.fromEntries(url.searchParams));
    return rep(200, "Je te propose Alien.", { "content-type": "text/plain; charset=utf-8" });
  }
  assert.equal(url.hostname, "api.airtable.com");
  assert.equal(opts.headers.Authorization, "Bearer patTEST");
  const [, , , table, id] = url.pathname.split("/").map(decodeURIComponent);
  const t = tables[table];
  const meth = opts.method || "GET";
  if (meth === "GET" && id) return t[id] ? rep(200, { id, fields: t[id] }) : rep(404, {});
  if (meth === "GET") {
    const formule = url.searchParams.get("filterByFormula");
    const max = Number(url.searchParams.get("maxRecords"));
    const recs = Object.entries(t).filter(([, f]) => evaluer(formule, f)).slice(0, max);
    return rep(200, { records: recs.map(([id, fields]) => ({ id, fields: structuredClone(fields) })) });
  }
  const { fields } = JSON.parse(opts.body);
  if (meth === "PATCH") {
    for (const [k, v] of Object.entries(fields)) if (v === null) delete t[id][k]; else t[id][k] = v;
    return rep(200, { id, fields: t[id] });
  }
  if (meth === "POST") {
    const nid = nouvelId();
    t[nid] = { ...fields };
    return rep(200, { id: nid, fields: t[nid] });
  }
  throw new Error("méthode " + meth);
};

let TOM, JULIEN, ANNE;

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
  appelsMake = [];
  TOM = nouvelId(); JULIEN = nouvelId(); ANNE = nouvelId();
  tables = {
    ACCES: {
      [TOM]: { Identifiant: "tom", "Prénom": ["Tom"], Actif: true, Admin: true, "Email Google": "Tom@Example.com" },
      [JULIEN]: { Identifiant: "julien", "Prénom": ["Julien"], Actif: true, "Email Google": "julien@example.com" },
      [ANNE]: { Identifiant: "anne-marie", "Prénom": ["Anne-Marie"], Actif: false, "Email Google": "am@example.com" },
    },
    COMPTEURS: {},
  };
});

const appel = (methode, route, { corps, jeton, origin = ORIGIN, ip = "1.2.3.4" } = {}) =>
  handle({
    httpMethod: methode,
    path: "/" + route,
    headers: { Origin: origin, "X-Forwarded-For": ip, ...(jeton ? { Authorization: "Bearer " + jeton } : {}) },
    body: corps ? JSON.stringify(corps) : "",
  });
const lire = (r) => JSON.parse(r.body);
const EMAILS = { tom: "tom@example.com", julien: "julien@example.com" };
async function connecter(membre = "tom") {
  const credential = jetonGoogle({ sub: "sub-" + membre, email: EMAILS[membre] });
  const r = await appel("POST", "connexion-google", { corps: { credential } });
  assert.equal(r.statusCode, 200, r.body);
  return lire(r).jeton;
}

test("CORS : seule l'origine GitHub Pages est acceptée", async () => {
  const ok = await appel("OPTIONS", "recommandation");
  assert.equal(ok.statusCode, 204);
  assert.equal(ok.headers["Access-Control-Allow-Origin"], ORIGIN);
  const credential = jetonGoogle({ sub: "sub-tom", email: "tom@example.com" });
  const ko = await appel("POST", "connexion-google", { origin: "https://evil.example", corps: { credential } });
  assert.equal(ko.statusCode, 403);
});

test("connexion par PIN retirée : les anciennes routes n'existent plus", async () => {
  // sans jeton : refus avant toute autre chose
  for (const [m, route] of [["GET", "membres"], ["POST", "connexion-pin"], ["POST", "definir-pin"]])
    assert.equal((await appel(m, route, { corps: { membre: "tom", pin: "482915" } })).statusCode, 401, route);
  // même connecté : route inconnue
  const jeton = await connecter();
  for (const [m, route] of [["GET", "membres"], ["POST", "connexion-pin"], ["POST", "definir-pin"]])
    assert.equal((await appel(m, route, { jeton, corps: { pin: "804172" } })).statusCode, 404, route);
});

test("limite par IP : 20 connexions Google refusées par heure", async () => {
  for (let i = 0; i < 20; i++)
    await appel("POST", "connexion-google", { corps: { credential: jetonGoogle({ sub: "x" + i, email: "inconnu@example.com" }) }, ip: "6.6.6.6" });
  const bon = () => ({ credential: jetonGoogle({ sub: "sub-tom", email: "tom@example.com" }) });
  assert.equal((await appel("POST", "connexion-google", { corps: bon(), ip: "6.6.6.6" })).statusCode, 429);
  assert.equal((await appel("POST", "connexion-google", { corps: bon(), ip: "7.7.7.7" })).statusCode, 200);
  // l'IP n'est pas stockée en clair
  assert.ok(Object.values(tables.COMPTEURS).every((c) => !c["Clé"].includes("6.6.6.6")));
});

test("Google : un compte désactivé est refusé", async () => {
  const r = await appel("POST", "connexion-google", { corps: { credential: jetonGoogle({ sub: "sub-am", email: "am@example.com" }) } });
  assert.equal(r.statusCode, 403);
  assert.equal(tables.ACCES[ANNE]["Google sub"], undefined);
});

test("routes protégées : sans jeton, jeton falsifié, expiré, révoqué, compte désactivé", async () => {
  assert.equal((await appel("POST", "recommandation", { corps: { demande: "un film" } })).statusCode, 401);
  const jeton = await connecter();
  const [c, s] = jeton.split(".");
  const charge = JSON.parse(Buffer.from(c, "base64url"));
  const falsifie = Buffer.from(JSON.stringify({ ...charge, r: JULIEN })).toString("base64url") + "." + s;
  assert.equal((await appel("GET", "session", { jeton: falsifie })).statusCode, 401);
  const expire = _interne.signer({ ...charge, exp: Math.floor(Date.now() / 1000) - 10 });
  assert.equal(lire(await appel("GET", "session", { jeton: expire })).erreur, "Session expirée");
  assert.equal((await appel("GET", "session", { jeton })).statusCode, 200);
  // déconnexion de tous les appareils
  assert.equal((await appel("POST", "deconnexion", { jeton, corps: { partout: true } })).statusCode, 200);
  assert.equal(lire(await appel("GET", "session", { jeton })).erreur, "Session révoquée");
  const j2 = await connecter();
  tables.ACCES[TOM].Actif = false;
  // la fiche ACCES reste 60 s en cache : la désactivation prend effet à son expiration
  assert.equal((await appel("GET", "session", { jeton: j2 })).statusCode, 200);
  _interne.viderCache();
  assert.equal(lire(await appel("GET", "session", { jeton: j2 })).erreur, "Compte désactivé");
});

test("session : une seule lecture d'ACCES pour plusieurs appels rapprochés", async () => {
  const jeton = await connecter();
  const avant = _interne.appelsAirtable();
  for (let i = 0; i < 3; i++) assert.equal((await appel("GET", "session", { jeton })).statusCode, 200);
  assert.equal(_interne.appelsAirtable() - avant, 1);
});

test("recommandation : le membre vient de la session, pas du paramètre", async () => {
  const jeton = await connecter("julien");
  const r = await appel("POST", "recommandation", { jeton, corps: { demande: "un film qui fait peur", membre: "Tom" } });
  assert.equal(r.statusCode, 200);
  assert.equal(r.body, "Je te propose Alien.");
  assert.deepEqual(appelsMake, [{ membre: "Julien", demande: "un film qui fait peur" }]);
});

test("recommandation : validation de la demande et quotas", async () => {
  const jeton = await connecter("julien");
  assert.equal((await appel("POST", "recommandation", { jeton, corps: { demande: "" } })).statusCode, 400);
  assert.equal((await appel("POST", "recommandation", { jeton, corps: { demande: "x".repeat(501) } })).statusCode, 400);
  for (let i = 0; i < 3; i++) assert.equal((await appel("POST", "recommandation", { jeton, corps: { demande: "comédie" } })).statusCode, 200);
  assert.equal((await appel("POST", "recommandation", { jeton, corps: { demande: "comédie" } })).statusCode, 429);
  // quota familial (5) : Tom a encore droit à 3 mais le total est à 3/5
  const jt = await connecter();
  assert.equal((await appel("POST", "recommandation", { jeton: jt, corps: { demande: "drame" } })).statusCode, 200);
  assert.equal((await appel("POST", "recommandation", { jeton: jt, corps: { demande: "drame" } })).statusCode, 200);
  const r = await appel("POST", "recommandation", { jeton: jt, corps: { demande: "drame" } });
  assert.equal(lire(r).erreur, "Quota familial du jour atteint");
  assert.equal(appelsMake.length, 5);
});

test("Google : première connexion par email autorisé puis association du sub", async () => {
  const r = await appel("POST", "connexion-google", { corps: { credential: jetonGoogle({ sub: "111", email: "tom@example.com" }) } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(lire(r).membre.id, "tom");
  assert.equal(tables.ACCES[TOM]["Google sub"], "111");
  // un autre compte Google avec le même email ne peut plus prendre la place
  const r2 = await appel("POST", "connexion-google", { corps: { credential: jetonGoogle({ sub: "222", email: "tom@example.com" }) } });
  assert.equal(r2.statusCode, 403);
  // reconnexion par sub
  assert.equal((await appel("POST", "connexion-google", { corps: { credential: jetonGoogle({ sub: "111", email: "autre@example.com" }) } })).statusCode, 200);
});

test("Google : refus si non autorisé, non vérifié, mauvaise audience, expiré, mauvais émetteur, signature invalide", async () => {
  const essai = (cred) => appel("POST", "connexion-google", { corps: { credential: cred } });
  assert.equal((await essai(jetonGoogle({ sub: "333", email: "inconnu@example.com" }))).statusCode, 403);
  assert.equal((await essai(jetonGoogle({ sub: "111", email: "tom@example.com", email_verified: false }))).statusCode, 401);
  assert.equal((await essai(jetonGoogle({ sub: "111", email: "tom@example.com", aud: "autre-client" }))).statusCode, 401);
  assert.equal((await essai(jetonGoogle({ sub: "111", email: "tom@example.com", exp: Math.floor(Date.now() / 1000) - 120 }))).statusCode, 401);
  assert.equal((await essai(jetonGoogle({ sub: "111", email: "tom@example.com", iss: "https://evil.example" }))).statusCode, 401);
  const autre = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  assert.equal((await essai(jetonGoogle({ sub: "111", email: "tom@example.com" }, { cle: autre }))).statusCode, 401);
  assert.equal((await essai("pas.un.jeton")).statusCode, 401);
  // un email seul envoyé par le navigateur n'est jamais accepté
  assert.equal((await appel("POST", "connexion-google", { corps: { email: "tom@example.com" } })).statusCode, 400);
  assert.equal(tables.ACCES[TOM]["Google sub"], undefined);
});

test("échappement des formules Airtable", () => {
  assert.equal(_interne.chaineFormule('a"b\\c'), '"a\\"b\\\\c"');
});

test("configuration manquante : erreur propre, pas de détail", async () => {
  const s = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "court";
  const r = await appel("GET", "session");
  process.env.SESSION_SECRET = s;
  assert.equal(r.statusCode, 500);
  assert.equal(lire(r).erreur, "Passerelle mal configurée");
});
