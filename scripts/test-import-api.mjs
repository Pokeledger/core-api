import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const repoDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const dir =
  process.env.IMPORT_TEST_OUTPUT || path.resolve(repoDir, '../test-import56');
await mkdir(path.join(dir, 'csv'), { recursive: true });
const results = [];
async function test(name, action) {
  try {
    await action();
    results.push({ name, status: 'PASS' });
  } catch (e) {
    results.push({ name, status: 'FAIL', detail: e.message });
  }
  console.log(`${results.at(-1).status}: ${name}`);
}
async function request(base, route, { token, body, method = 'GET' } = {}) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const response = await fetch(`${base}${route}`, { method, headers, body });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: response.status, data };
}
const core = 'http://localhost:3000',
  auth = 'http://localhost:3001';
assert.equal((await request(core, '/health/live')).status, 200);
assert.equal((await request(auth, '/health/live')).status, 200);
// Données synthétiques explicites, réservées à la stack locale import56.
const seed = `SET ROLE core_svc;
INSERT INTO catalog.sets (id,name,total) VALUES ('qa-import56','QA Import 56',3) ON CONFLICT DO NOTHING;
INSERT INTO catalog.cards (id,"setId",name,collection_number,has_normal,has_holo,has_reverse) VALUES
('qa-import56-a','qa-import56','QA Card A','001',true,true,true),
('qa-import56-b','qa-import56','QA Card B','002',true,false,false),
('qa-import56-c','qa-import56','QA Card C','003',true,true,true)
ON CONFLICT DO NOTHING;`;
const seeded = spawnSync(
  'docker',
  [
    'exec',
    '-i',
    'pokeledger-import56-postgres-1',
    'bash',
    '-c',
    'exec psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
  ],
  { input: seed, encoding: 'utf8' },
);
assert.equal(seeded.status, 0, seeded.stderr);
const username = `qa56_${Date.now()}`;
const password =
  process.env.QA_PASSWORD || `Qa56!${randomBytes(20).toString('hex')}`;
const register = await request(auth, '/auth/register', {
  method: 'POST',
  body: { username, email: `${username}@example.com`, password },
});
assert.equal(register.status, 201, JSON.stringify(register.data));
const login = await request(auth, '/auth/login', {
  method: 'POST',
  body: { identifier: username, password },
});
assert.equal(login.status, 200);
const token = login.data.token;
assert.ok(token);
for (const [cardId, quantity] of [
  ['qa-import56-a', 3],
  ['qa-import56-c', 7],
]) {
  const added = await request(core, '/collection/items', {
    token,
    method: 'POST',
    body: { cardId, finish: 'normal', quantity },
  });
  assert.equal(added.status, 201, JSON.stringify(added.data));
}
const header = 'pokeledger_card_id,finish,quantity\n';
const files = {
  '01-valide.csv':
    header +
    'qa-import56-a,normal,2\nqa-import56-a,normal,1\nqa-import56-a,holo,1\nqa-import56-b,normal,4\n',
  '02-mixte.csv':
    header +
    'qa-import56-a,normal,2\nqa-import56-inconnue,normal,1\nqa-import56-a,promo,1\nqa-import56-a,normal,0\nqa-import56-b,holo,1\n',
  '03-alias.csv':
    'set_name,collector_number,product_name,printing_variance,quantity\nQA Import 56,001,QA Card A,holofoil,2\nQA Import 56,001,QA Card A,reverseHolofoil,1\n',
  '04-malforme.csv': header + '"qa-import56-a,normal,2\n',
  '05-debordement.csv': header + 'qa-import56-a,normal,2147483647\n',
  '06-colonnes.csv': 'name,quantity\nQA Card A,2\n',
  '07-10001-lignes.csv': header + 'qa-import56-a,normal,1\n'.repeat(10_001),
  '08-plus-de-1Mio.csv': header + 'x'.repeat(1024 * 1024),
};
for (const [name, text] of Object.entries(files))
  await writeFile(path.join(dir, 'csv', name), text, 'utf8');
async function preview(name, options = {}) {
  const form = new FormData();
  form.set('format', options.format ?? 'pokeledger_csv_v1');
  if (!options.missing) form.set('file', new Blob([files[name]]), name);
  return request(core, '/collection/imports/preview', {
    method: 'POST',
    token: options.anonymous ? undefined : token,
    body: form,
  });
}
const before = (await request(core, '/collection/items', { token })).data;
let previewId;
await test('Aperçu valide : fusion, finitions et doublons du CSV', async () => {
  const r = await preview('01-valide.csv');
  assert.equal(r.status, 201);
  assert.deepEqual(r.data.summary, {
    validRows: 4,
    unrecognized: 0,
    invalidRows: 0,
    copiesToAdd: 8,
  });
  assert.deepEqual(
    r.data.rows.map((x) => [x.existingQuantity, x.resultingQuantity]),
    [
      [3, 6],
      [3, 6],
      [0, 1],
      [0, 4],
    ],
  );
  assert.equal(r.data.revision, 1);
  assert.ok(Date.parse(r.data.expiresAt) > Date.now());
  previewId = r.data.id;
  await writeFile(
    path.join(dir, 'exemple-apercu.json'),
    JSON.stringify(r.data, null, 2),
  );
});
await test('Lignes inconnues et invalides avec motifs', async () => {
  const r = await preview('02-mixte.csv');
  assert.equal(r.status, 201);
  assert.deepEqual(r.data.summary, {
    validRows: 1,
    unrecognized: 1,
    invalidRows: 3,
    copiesToAdd: 2,
  });
  assert.deepEqual(
    r.data.rows.map((x) => x.reasonCode),
    [
      null,
      'CARD_NOT_FOUND',
      'INVALID_FINISH',
      'INVALID_QUANTITY',
      'FINISH_UNAVAILABLE',
    ],
  );
});
await test('Alias CollectHolo et correspondance descriptive', async () => {
  const r = await preview('03-alias.csv');
  assert.equal(r.status, 201);
  assert.equal(r.data.summary.validRows, 2);
  assert.deepEqual(
    r.data.rows.map((x) => x.finish),
    ['holo', 'reverse'],
  );
});
await test('Dépassement de quantité finale refusé', async () => {
  const r = await preview('05-debordement.csv');
  assert.equal(r.status, 201);
  assert.equal(r.data.rows[0].reasonCode, 'QUANTITY_OVERFLOW');
  assert.equal(r.data.summary.copiesToAdd, 0);
});
for (const [name, status, code] of [
  ['04-malforme.csv', 400, 'INVALID_IMPORT'],
  ['06-colonnes.csv', 400, 'INVALID_IMPORT'],
  ['07-10001-lignes.csv', 413, 'IMPORT_TOO_LARGE'],
  ['08-plus-de-1Mio.csv', 413, 'IMPORT_TOO_LARGE'],
])
  await test(`Refus ${name} : HTTP ${status}`, async () => {
    const r = await preview(name);
    assert.equal(r.status, status);
    assert.equal(r.data.code, code);
  });
await test('Format non pris en charge : 415', async () => {
  const r = await preview('01-valide.csv', { format: 'other' });
  assert.equal(r.status, 415);
});
await test('Fichier absent : 400', async () => {
  assert.equal((await preview('01-valide.csv', { missing: true })).status, 400);
});
await test('Session absente : 401', async () => {
  assert.equal(
    (await preview('01-valide.csv', { anonymous: true })).status,
    401,
  );
});
await test('Aucune possession modifiée par les aperçus et erreurs', async () => {
  assert.deepEqual(
    (await request(core, '/collection/items', { token })).data,
    before,
  );
});
const confirm = (id, revision = 1, session = token) =>
  request(core, `/collection/imports/${id}/confirm`, {
    token: session,
    method: 'POST',
    body: { previewRevision: revision },
  });
const history = async () =>
  (await request(core, '/history/events?type=import', { token })).data.items;
let completed;
await test('Confirmation concurrente du même lot : même résultat, un événement', async () => {
  const replies = await Promise.all([
    confirm(previewId),
    confirm(previewId),
    confirm(previewId),
  ]);
  for (const r of replies) assert.equal(r.status, 200, JSON.stringify(r.data));
  completed = replies[0].data;
  for (const r of replies) assert.deepEqual(r.data, completed);
  assert.deepEqual(completed.summary, {
    copiesAdded: 8,
    cardsCreated: 2,
    cardsUpdated: 1,
    unrecognized: 0,
  });
  const events = await history();
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].summary, completed.summary);
});
const quantities = async () => {
  const r = await request(core, '/collection/items', { token });
  return Object.fromEntries(
    r.data.items.map((x) => [`${x.card.id}/${x.finish}`, x.quantity]),
  );
};
await test('Stocks fusionnés et autres possessions inchangées', async () => {
  assert.deepEqual(await quantities(), {
    'qa-import56-a/normal': 6,
    'qa-import56-a/holo': 1,
    'qa-import56-b/normal': 4,
    'qa-import56-c/normal': 7,
  });
});
await test('Rejeu séquentiel sans ajout ni événement', async () => {
  assert.deepEqual((await confirm(previewId)).data, completed);
  assert.equal((await history()).length, 1);
  assert.equal((await quantities())['qa-import56-a/normal'], 6);
});
await test('Révision périmée : 409', async () => {
  const r = await confirm(previewId, 2);
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'IMPORT_PREVIEW_STALE');
});
await test('Confirmation sans session : 401', async () => {
  assert.equal((await confirm(previewId, 1, null)).status, 401);
});
let secondToken;
await test('Isolation des comptes sur aperçu, confirmation et historique', async () => {
  const other = `${username}_b`;
  assert.equal(
    (
      await request(auth, '/auth/register', {
        method: 'POST',
        body: { username: other, email: `${other}@example.com`, password },
      })
    ).status,
    201,
  );
  secondToken = (
    await request(auth, '/auth/login', {
      method: 'POST',
      body: { identifier: other, password },
    })
  ).data.token;
  assert.equal((await confirm(previewId, 1, secondToken)).status, 404);
  const form = new FormData();
  form.set('format', 'pokeledger_csv_v1');
  form.set('file', new Blob([files['01-valide.csv']]), 'test.csv');
  const r = await request(core, '/collection/imports/preview', {
    method: 'POST',
    token: secondToken,
    body: form,
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.rows[0].existingQuantity, 0);
  assert.deepEqual(
    (await request(core, '/history/events?type=import', { token: secondToken }))
      .data.items,
    [],
  );
});
await test('Lot mixte : seules les lignes valides sont appliquées', async () => {
  const p = await preview('02-mixte.csv');
  const r = await confirm(p.data.id);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.summary, {
    copiesAdded: 2,
    cardsCreated: 0,
    cardsUpdated: 1,
    unrecognized: 4,
  });
  assert.equal((await quantities())['qa-import56-a/normal'], 8);
});
await test('Deux lots concurrents sur le même stock : un succès, un conflit', async () => {
  const a = await preview('01-valide.csv'),
    b = await preview('01-valide.csv');
  const replies = await Promise.all([confirm(a.data.id), confirm(b.data.id)]);
  assert.deepEqual(replies.map((x) => x.status).sort(), [200, 409]);
  assert.equal((await quantities())['qa-import56-a/normal'], 11);
});
function sql(command) {
  const r = spawnSync(
    'docker',
    [
      'exec',
      '-i',
      'pokeledger-import56-postgres-1',
      'bash',
      '-c',
      'exec psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
    ],
    { input: command, encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
await test('Aperçu expiré : 410, aucune mutation', async () => {
  const p = await preview('01-valide.csv');
  const before = await quantities();
  sql(
    `UPDATE collection.inventory_imports SET "expiresAt"=now()-interval '1 second' WHERE id='${p.data.id}'::uuid;`,
  );
  const r = await confirm(p.data.id);
  assert.equal(r.status, 410);
  assert.equal(r.data.code, 'IMPORT_PREVIEW_EXPIRED');
  assert.deepEqual(await quantities(), before);
});
await test('Rejeu du lot terminé après expiration : même résultat', async () => {
  sql(
    `UPDATE collection.inventory_imports SET "expiresAt"=now()-interval '1 second' WHERE id='${previewId}'::uuid;`,
  );
  assert.deepEqual((await confirm(previewId)).data, completed);
});
await test('Rollback réel : conflit sur la dernière possession après une première écriture', async () => {
  const p = await preview('01-valide.csv');
  assert.equal(
    (
      await request(core, '/collection/items', {
        token,
        method: 'POST',
        body: { cardId: 'qa-import56-b', finish: 'normal', quantity: 1 },
      })
    ).status,
    200,
  );
  const before = await quantities(),
    events = (await history()).length;
  assert.equal((await confirm(p.data.id)).status, 409);
  assert.deepEqual(await quantities(), before);
  assert.equal((await history()).length, events);
  assert.match(
    sql(
      `SELECT result IS NULL AS pending FROM collection.inventory_imports WHERE id='${p.data.id}'::uuid;`,
    ),
    /t/,
  );
});
await test('Export puis aperçu : format partagé et valeurs exactes', async () => {
  const r = await fetch(core + '/collection/export', {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/csv/);
  const csv = await r.text();
  assert.ok(
    csv.startsWith(
      'pokeledger_card_id,finish,quantity,set_name,number,name,variant,language,game\r\n',
    ),
  );
  files['09-export.csv'] = csv;
  await writeFile(path.join(dir, 'csv', '09-export.csv'), csv);
  const p = await preview('09-export.csv');
  assert.equal(p.status, 201);
  assert.equal(p.data.summary.invalidRows, 0);
  assert.equal(p.data.summary.validRows, 4);
});
await test('Variantes et langues non représentables explicitement signalées', async () => {
  files['external.csv'] =
    header.trimEnd() + ',language\nqa-import56-a,normal,1,Japanese\n';
  const p = await preview('external.csv');
  assert.equal(p.data.rows[0].reasonCode, 'UNSUPPORTED_CARD_REPRESENTATION');
});
await test('Bornes : 5001 et 10000 lignes et exactement 1 Mio acceptés', async () => {
  for (const rows of [5_001, 10_000]) {
    const fileName = `${rows}.csv`;
    files[fileName] = header + 'qa-import56-a,normal,1\n'.repeat(rows);
    const result = await preview(fileName);
    assert.equal(result.status, 201);
    assert.equal(result.data.summary.validRows, rows);
  }
  files['1mib.csv'] =
    header +
    'x'.repeat(1024 * 1024 - Buffer.byteLength(header) - ',normal,1\n'.length) +
    ',normal,1\n';
  assert.equal(Buffer.byteLength(files['1mib.csv']), 1024 * 1024);
  assert.equal((await preview('1mib.csv')).status, 201);
});
await test('UTF-8 invalide refusé sans écriture', async () => {
  const form = new FormData();
  form.set('format', 'pokeledger_csv_v1');
  form.set('file', new Blob([new Uint8Array([0xff, 0xfe])]), 'invalid.csv');
  const r = await request(core, '/collection/imports/preview', {
    token,
    method: 'POST',
    body: form,
  });
  assert.equal(r.status, 400);
});
await test('CSV vide exporté : confirmation neutre sans événement', async () => {
  files['empty.csv'] = header;
  const p = await preview('empty.csv');
  const count = (await history()).length;
  const r = await confirm(p.data.id);
  assert.equal(r.status, 200);
  assert.equal(r.data.summary.copiesAdded, 0);
  assert.equal((await history()).length, count);
});
await test('Carte privée : visible uniquement par son propriétaire', async () => {
  const userId = login.data.user.id;
  assert.match(userId, /^[a-f0-9-]{36}$/i);
  const privateId = `qa-import56-private-${userId}`;
  sql(
    `SET ROLE core_svc; INSERT INTO catalog.cards(id,owner_id,name,has_normal) VALUES ('${privateId}','${userId}','QA Private',true);`,
  );
  files['private.csv'] = header + `${privateId},normal,1\n`;
  assert.equal(
    (await preview('private.csv')).data.rows[0].status,
    'recognized',
  );
  const form = new FormData();
  form.set('format', 'pokeledger_csv_v1');
  form.set('file', new Blob([files['private.csv']]), 'private.csv');
  const r = await request(core, '/collection/imports/preview', {
    token: secondToken,
    method: 'POST',
    body: form,
  });
  assert.equal(r.data.rows[0].reasonCode, 'CARD_NOT_FOUND');
  assert.equal(r.data.rows[0].card, null);
});
await test('Identité descriptive ambiguë : aucun choix arbitraire', async () => {
  sql(`SET ROLE core_svc; INSERT INTO catalog.cards(id,"setId",name,collection_number,has_normal) VALUES
    ('qa-import56-ambiguous-1','qa-import56','QA Ambiguous','004',true),
    ('qa-import56-ambiguous-2','qa-import56','QA Ambiguous','004',true) ON CONFLICT DO NOTHING;`);
  files['ambiguous.csv'] =
    'set_name,number,name,finish,quantity\nQA Import 56,004,QA Ambiguous,normal,1\n';
  const r = await preview('ambiguous.csv');
  assert.equal(r.data.rows[0].reasonCode, 'AMBIGUOUS_CARD');
  assert.equal(r.data.rows[0].card, null);
});
await test('Historique : pagination, ordre et curseur lié au compte', async () => {
  const a = await request(core, '/history/events?type=import&limit=1', {
    token,
  });
  assert.equal(a.data.items.length, 1);
  assert.ok(a.data.nextCursor);
  const next = encodeURIComponent(a.data.nextCursor);
  const b = await request(
    core,
    `/history/events?type=import&limit=1&cursor=${next}`,
    { token },
  );
  assert.notEqual(a.data.items[0].id, b.data.items[0].id);
  assert.equal(
    (
      await request(
        core,
        `/history/events?type=import&order=asc&cursor=${next}`,
        { token },
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await request(core, `/history/events?type=import&cursor=${next}`, {
        token: secondToken,
      })
    ).status,
    400,
  );
});
await test('Fichier officiel CollectHolo inchangé : aperçu sans attribution inventée', async () => {
  files['collectholo-original.csv'] = await readFile(
    path.join(repoDir, 'test/fixtures-collectholo-portfolio.csv'),
    'utf8',
  );
  const before = await quantities();
  const r = await preview('collectholo-original.csv');
  assert.equal(r.status, 201);
  assert.equal(r.data.rows.length, 15);
  assert.equal(r.data.rows[0].reasonCode, 'CARD_NOT_FOUND');
  assert.equal(r.data.rows[1].reasonCode, 'UNSUPPORTED_CARD_REPRESENTATION');
  assert.equal(r.data.summary.validRows, 0);
  assert.deepEqual(await quantities(), before);
});
await test('Échec de persistance de l’événement : stock et résultat annulés', async () => {
  const p = await preview('01-valide.csv');
  const before = await quantities(),
    count = (await history()).length;
  const constraint = `qa56_event_failure_${p.data.id.replaceAll('-', '')}`;
  // Fault injection scoped to this unique test batch; removed even on failure.
  sql(
    `SET ROLE core_svc; ALTER TABLE history.import_events ADD CONSTRAINT ${constraint} CHECK ("importId" <> '${p.data.id}'::uuid) NOT VALID;`,
  );
  try {
    assert.equal((await confirm(p.data.id)).status, 500);
    assert.deepEqual(await quantities(), before);
    assert.equal((await history()).length, count);
    assert.match(
      sql(
        `SELECT result IS NULL AS pending FROM collection.inventory_imports WHERE id='${p.data.id}'::uuid;`,
      ),
      /\bt\b/,
    );
  } finally {
    sql(
      `SET ROLE core_svc; ALTER TABLE history.import_events DROP CONSTRAINT ${constraint};`,
    );
  }
  assert.equal((await confirm(p.data.id)).status, 200);
});
const report = {
  date: new Date().toISOString(),
  project: 'pokeledger-import56',
  username,
  results,
  limitations: [
    'Compatibilité réelle avec un fichier exporté par une application externe non démontrée par ces données synthétiques.',
    'Ce script ne prouve ni CI verte, ni revue de pair, ni rattachement des preuves à Jira.',
  ],
};
await writeFile(
  path.join(dir, 'rapport.json'),
  JSON.stringify(report, null, 2),
);
console.log(
  `Compte de test : ${username}. Rapport : ${path.join(dir, 'rapport.json')}`,
);
if (results.some((x) => x.status === 'FAIL')) process.exitCode = 1;
