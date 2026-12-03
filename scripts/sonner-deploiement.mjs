// La « sonnette » : une nouvelle étiquette de version prévient pokeledger-infra,
// qui lance alors la mise en ligne (pipeline « custom: automatique » sur main).
// Le même fichier vit dans les quatre dépôts. Voir pokeledger-infra, docs/11.
import { fileURLToPath } from 'node:url';

const PORTE = 'https://api.bitbucket.org/2.0/repositories/cstjean/pokeledger-infra/pipelines/';
const DELAI_MAX_MS = 30_000;
const DEMANDE = {
  target: {
    type: 'pipeline_ref_target',
    ref_type: 'branch',
    ref_name: 'main',
    selector: { type: 'custom', pattern: 'automatique' },
  },
};

export async function sonner({ cle, envoyer = fetch }) {
  if (!cle) {
    throw new Error('Variable DEPLOIEMENT_TOKEN absente (Repository settings > Pipelines > Repository variables).');
  }
  const reponse = await envoyer(PORTE, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(DEMANDE),
    signal: AbortSignal.timeout(DELAI_MAX_MS),
  });
  if (reponse.status !== 201) {
    const detail = (await reponse.text()).slice(0, 300);
    throw new Error(`Bitbucket a refusé de lancer la mise en ligne (code ${reponse.status}) : ${detail}`);
  }
  return (await reponse.json()).build_number;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const numero = await sonner({ cle: process.env.DEPLOIEMENT_TOKEN });
    console.log(`Mise en ligne demandée : pipeline ${numero} de pokeledger-infra.`);
  } catch (erreur) {
    console.error(erreur.message);
    process.exitCode = 1;
  }
}
