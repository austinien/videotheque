// Sauvegarde : l'export SQL de outils/sauvegarde/sauvegarde.ps1 est restauré dans une base vide, puis comparé.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const ps1 = readFileSync(new URL("../../outils/sauvegarde/sauvegarde.ps1", import.meta.url), "utf8");
const structure = ps1.match(/\$requeteStructure = @'\r?\n([\s\S]*?)\r?\n'@/)[1];
const texte = async (db, sql) => Buffer.from((await db.query(sql)).rows[0].b, "base64").toString("utf8");
const exporter = async (db) => texte(db, await texte(db, structure));

const SCHEMA = `
  create table "MEMBRES" (id text primary key default ('recNEON' || substr(md5(random()::text), 1, 10)), "Prénom" text, "Créé le" timestamptz not null default now());
  create table "FILMS" (id text primary key, "Titre" text, "Note /10" numeric, "Genres" text[], "Vu" boolean, "Le" date, "Créé le" timestamptz not null default now());
  create table "AVIS" (id text primary key, "Membre" text references "MEMBRES"(id) on delete cascade, "Film" text references "FILMS"(id) on delete cascade);
  create unique index avis_membre_film on "AVIS" ("Membre", "Film");
  create table "L'été" ("Clé d'or" text);
  create table "VIDE" (id text primary key);`;

test("export puis restauration : mêmes données, mêmes règles", async () => {
  const source = new PGlite(), copie = new PGlite();
  await source.exec(SCHEMA);
  await source.exec(`insert into "MEMBRES" values ('m1', 'Zoé', '2026-12-01 10:11:12.123456+01')`);
  await source.query(`insert into "FILMS" values ('f1', $1, 7.10, $2, true, '2026-02-03'), ('f2', '', null, '{}', false, null), ('f3', null, 8, null, null, null)`,
    [`L'été \\ "meurtrier"\n$$ ; -- 🎬 %1$s`, ["Comédie", 'a,"b\\', "l'autre"]]);
  await source.exec(`insert into "AVIS" values ('a1', 'm1', 'f1'); insert into "L'été" values ('l''eau')`);

  const sql = await exporter(source);
  assert.match(sql, /-- Non sauvegardé : rien\n/);
  assert.match(sql, /-- FIN DE LA SAUVEGARDE : AVIS = 1, FILMS = 3, L'été = 1, MEMBRES = 1, VIDE = 0$/);

  await copie.exec(sql);
  for (const t of ["MEMBRES", "FILMS", "AVIS", "L'été", "VIDE"]) {
    const lire = (db) => db.query(`select x::text from "${t}" x order by 1`).then((r) => r.rows);
    assert.deepEqual(await lire(copie), await lire(source), t);
  }
  const sansDate = (s) => s.replace(/-- Faite le .*/, "");
  assert.equal(sansDate(await exporter(copie)), sansDate(sql));
  await assert.rejects(copie.exec(`insert into "AVIS" values ('a2', 'm1', 'f1')`), /avis_membre_film/);
  await assert.rejects(copie.exec("rollback; " + sql), /already exists/); // n'écrase jamais une base existante
});

test("ce qui n'est pas exporté est signalé", async () => {
  const db = new PGlite();
  await db.exec(`create table "FILMS" (id int generated always as identity primary key, a int, b int generated always as (a * 2) stored);
    create type humeur as enum ('gai'); create view v as select 1`);
  const sql = await exporter(db);
  for (const x of ["vues ou séquences", "types : humeur", "colonnes calculées"]) assert.ok(sql.includes(x), x);
});
