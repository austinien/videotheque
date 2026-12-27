// Base Neon pour les tests : une vraie base Postgres en mémoire (PGlite), jointe comme Neon par HTTPS simulé.
// Les tests décrivent leurs données dans un objet { TABLE: { id: champs } } ; il est recopié dans Postgres avant
// une requête s'il a changé, et relu après chaque écriture de la fonction.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";

export const DSN = "postgresql://proprietaire:motdepasse@ep-test-123-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require";
const HOTE = "api.eu-central-1.aws.neon.tech";

// donnees : fonction qui renvoie l'objet { TABLE: { id: champs } } du test en cours.
export function fausseBase({ NEON_TABLES, nomSql }, donnees) {
  const db = new PGlite();
  let dernier = null;
  const base = { db, appels: 0, panne: null }; // panne : (sql) => true pour simuler une erreur sur une requête

  // Tables vides, comme sur Neon. À appeler avant chaque test.
  base.reinitialiser = async () => {
    base.appels = 0;
    base.panne = null;
    dernier = null;
    await db.exec("drop schema public cascade; create schema public;");
    for (const [table, champs] of Object.entries(NEON_TABLES)) {
      const colonnes = Object.entries(champs).filter(([, d]) => d.sql).map(([c, d]) => `${nomSql(c)} ${d.sql}`);
      await db.exec(`create table ${nomSql(table)} (id text primary key, ${colonnes.join(", ")}, "Créé le" timestamptz not null default now())`);
    }
    await db.exec(`create unique index avis_membre_film on "AVIS" ("Membre", "Film")`);
  };

  async function charger() {
    const tables = donnees();
    const etat = JSON.stringify(tables);
    if (etat === dernier) return;
    const debut = Date.now() - 86400000;
    await db.exec("set session_replication_role = replica"); // l'ordre des tables liées ne compte pas ici
    for (const table of Object.keys(tables)) assert.ok(NEON_TABLES[table], "table inconnue : " + table);
    for (const [table, defs] of Object.entries(NEON_TABLES)) {
      const lignes = Object.entries(tables[table] || {}).map(([id, champs], i) => {
        const ligne = { id, "Créé le": new Date(debut + i).toISOString() };
        for (const [c, v] of Object.entries(champs)) {
          assert.ok(defs[c], `champ inconnu : ${table}.${c}`);
          if (defs[c].sql) ligne[c] = defs[c].forme === "lien" ? v[0] : defs[c].forme === "image" ? v[0].url : v;
        }
        return ligne;
      });
      await db.exec(`delete from ${nomSql(table)}`);
      if (lignes.length) await db.query(`insert into ${nomSql(table)} select * from jsonb_populate_recordset(null::${nomSql(table)}, $1::jsonb)`, [JSON.stringify(lignes)]);
    }
    await db.exec("set session_replication_role = origin");
    dernier = etat;
  }

  async function relire() {
    const tables = donnees();
    for (const [table, defs] of Object.entries(NEON_TABLES)) {
      const calculs = Object.entries(defs).filter(([, d]) => d.calcul).map(([c, d]) => `, ${d.calcul} as ${nomSql(c)}`).join("");
      const { rows } = await db.query(`select to_jsonb(x) as j from (select t.*${calculs} from ${nomSql(table)} t order by t."Créé le", t.id) x`);
      if (!tables[table] && !rows.length) continue;
      tables[table] = Object.fromEntries(rows.map(({ j: { id, "Créé le": _, ...champs } }) => [id, Object.fromEntries(
        Object.entries(champs).filter(([, v]) => v !== null).map(([c, v]) => [c, defs[c].forme === "lien" ? [v] : defs[c].forme === "image" ? [{ url: v }] : v]))]));
    }
    dernier = JSON.stringify(tables);
  }

  // Réponse à un appel de la fonction, ou null si l'adresse n'est pas celle de Neon.
  base.repondre = async (url, opts) => {
    if (url.hostname !== HOTE) return null;
    assert.equal(url.pathname, "/sql");
    assert.equal(opts.headers["Neon-Connection-String"], DSN);
    const rep = (status, corps) => new Response(JSON.stringify(corps), { status });
    const { queries } = JSON.parse(opts.body);
    base.appels++;
    if (base.panne && queries.some((q) => base.panne(q.query))) return rep(500, {});
    try {
      await charger();
      const results = await db.transaction(async (tx) => {
        const out = [];
        for (const { query, params } of queries) out.push({ rows: (await tx.query(query, params)).rows });
        return out;
      });
      if (queries.some((q) => !/^select/i.test(q.query))) await relire();
      return rep(200, { results });
    } catch (e) {
      if (e instanceof assert.AssertionError) throw e;
      return rep(400, { message: e.message, code: e.code });
    }
  };

  // Les requêtes simultanées de la fonction passent une par une : le chargement n'est jamais entrecoupé.
  const repondre = base.repondre;
  let file = Promise.resolve();
  base.repondre = (url, opts) => {
    if (url.hostname !== HOTE) return Promise.resolve(null);
    const r = file.then(() => repondre(url, opts));
    file = r.catch(() => {});
    return r;
  };
  return base;
}
