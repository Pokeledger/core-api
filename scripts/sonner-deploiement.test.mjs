// Essais de la « sonnette » : node --test scripts/sonner-deploiement.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { sonner } from './sonner-deploiement.mjs';

const CLE = 'cle-d-essai';

function faussePorte(status, corps = {}) {
  const appels = [];
  const envoyer = async (url, options) => {
    appels.push({ url, options });
    return { status, json: async () => corps, text: async () => JSON.stringify(corps) };
  };
  return { appels, envoyer };
}

test('lance la pipeline automatique sur main du dépôt infra avec la clé', async () => {
  const porte = faussePorte(201, { build_number: 42 });

  const numero = await sonner({ cle: CLE, envoyer: porte.envoyer });

  assert.equal(numero, 42);
  assert.equal(porte.appels.length, 1);
  const { url, options } = porte.appels[0];
  assert.equal(url, 'https://api.bitbucket.org/2.0/repositories/cstjean/pokeledger-infra/pipelines/');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers.Authorization, `Bearer ${CLE}`);
  assert.deepEqual(JSON.parse(options.body), {
    target: {
      type: 'pipeline_ref_target',
      ref_type: 'branch',
      ref_name: 'main',
      selector: { type: 'custom', pattern: 'automatique' },
    },
  });
});

test('refuse d’appeler sans clé et dit quelle variable manque', async () => {
  const porte = faussePorte(201);

  await assert.rejects(sonner({ cle: '', envoyer: porte.envoyer }), /DEPLOIEMENT_TOKEN/);
  assert.equal(porte.appels.length, 0);
});

test('échoue avec le code reçu quand Bitbucket refuse, sans montrer la clé', async () => {
  const porte = faussePorte(401, { error: { message: 'Token is invalid or expired' } });

  await assert.rejects(sonner({ cle: CLE, envoyer: porte.envoyer }), (erreur) => {
    assert.match(erreur.message, /401/);
    assert.match(erreur.message, /expired/);
    assert.ok(!erreur.message.includes(CLE));
    return true;
  });
});
