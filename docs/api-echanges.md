# Confirmation d'un échange physique · P2A26E1-198 (suite de P2A26E1-162, N3.10)

Contrat de `POST /trade-proposals/{id}/complete`, à reporter dans le `trades-contract.md` du dépôt
frontend (non accessible depuis ce dépôt). Les autres routes des propositions sont dans
[routes.md](../routes.md#propositions-déchange). Tout exige une session Bearer valide.

**Statut des règles : proposées, à valider par la PO** (RM-SOC-09 et A29 étaient ouverts). Ce sont les
plus simples compatibles avec RM-SOC-07 (« aucune transition ne modifie un stock »).

## États et transitions

```
pending ──accept (propriétaire)──► accepted ──complete (demandeur ou propriétaire)──► completed
   │                                  │
   ├─reject (propriétaire)─► rejected └─cancel (demandeur ou propriétaire)──────────► cancelled
   └─cancel (demandeur)────► cancelled
```

| Action | Qui | État de départ | État d'arrivée |
| --- | --- | --- | --- |
| `accept` | propriétaire | `pending` | `accepted` |
| `reject` | propriétaire | `pending` | `rejected` |
| `cancel` | demandeur (`pending`) ; l'un ou l'autre (`accepted`) | `pending`, `accepted` | `cancelled` |
| **`complete`** | **demandeur ou propriétaire** | **`accepted`** | **`completed`** |

- `completed`, `rejected` et `cancelled` sont **finaux** : aucune action ne les quitte.
- **Une seule confirmation suffit** : l'un des deux participants marque l'échange terminé, sans
  double confirmation. Chaque transition ajoute 1 à `revision`.
- **Aucun effet sur la collection** : confirmer ne modifie jamais `collection.items` (comme toute la
  marketplace). Les participants mettent leur inventaire à jour eux-mêmes ; l'offre n'est pas modifiée.
- **Répétition** : rejouer `complete` sur une proposition terminée n'est pas idempotent, c'est une erreur
  claire : `409 INVALID_TRANSITION` avec la révision courante, `409 REVISION_CONFLICT` avec une révision
  périmée. Le client relit alors `GET /trade-proposals/{id}` : si `status` vaut `completed`, c'est un succès.
- **Deux confirmations simultanées** (même `expectedRevision`) : exactement une réussit (`200`), l'autre
  reçoit `409 REVISION_CONFLICT` (transaction sérialisable). Jamais de `500`.
- **Contact** : inchangé (RM-SOC-08), il n'est lu que pour une proposition `accepted` ; après `completed`,
  `GET /trade-proposals/{id}/contact` répond `403 CONTACT_NOT_AVAILABLE`.
- **Liste** : `GET /trade-proposals?status=completed` renvoie maintenant les propositions terminées (elle
  renvoyait une page vide). Une proposition terminée n'apparaît plus sous `status=accepted`.

## Route

`POST /trade-proposals/{id}/complete`, corps `{ "expectedRevision": 2 }`, sans autre champ.
Réponse `200` : `ProposalDto` (même forme que `accept`) avec `status: "completed"` et `revision` + 1.

| Code | `code` | Cas |
| --- | --- | --- |
| `400` | `VALIDATION_FAILED` | `expectedRevision` absent ou invalide (`errors: [{ field, code }]`) |
| `401` | `UNAUTHORIZED` | session absente ou expirée |
| `404` | `PROPOSAL_NOT_FOUND` | proposition inconnue, identifiant mal formé, ou compte qui n'en est pas participant (tiers) |
| `409` | `REVISION_CONFLICT` | `expectedRevision` périmée (dont la perdante d'une confirmation simultanée) |
| `409` | `INVALID_TRANSITION` | état autre que `accepted` (en attente, refusée, annulée, déjà terminée) |

Ordre des contrôles : session, participant (`404`), révision (`409 REVISION_CONFLICT`), transition permise
(`409 INVALID_TRANSITION`). Android doit traiter : `404` (proposition disparue : la retirer de la liste),
`409 REVISION_CONFLICT` et `409 INVALID_TRANSITION` (relire la proposition puis afficher son état réel),
`401` (reconnexion), `400` (bogue client). Le statut `completed` s'ajoute à `ProposalDto.status`
(`pending`, `accepted`, `rejected`, `cancelled`, `completed`).

## Parcours complet (exemple, jetons omis)

Alice possède 3 × Carte A, Bob 2 × Carte B. Alice est propriétaire de l'offre, Bob le demandeur.

```
POST /trade-offers                  (Alice)  {"itemId":"1","quantity":2}                 -> 201 OfferDto
POST /trade-proposals               (Bob)    {"offerId":"<offre>","quantity":1,
                                              "offeredItems":[{"itemId":"2","quantity":1}]} -> 201 {"status":"pending","revision":1,...}
POST /trade-proposals/{id}/accept   (Alice)  {"expectedRevision":1}                      -> 200 {"status":"accepted","revision":2,...}
GET  /trade-proposals/{id}/contact  (Bob)                                                -> 200 {"participants":[...]}  (se retrouver)
POST /trade-proposals/{id}/complete (Bob)    {"expectedRevision":2}                      -> 200 {"status":"completed","revision":3,...}
POST /trade-proposals/{id}/complete (Bob)    {"expectedRevision":3}                      -> 409 {"code":"INVALID_TRANSITION"}
POST /trade-proposals/{id}/complete (Alice)  {"expectedRevision":2}                      -> 409 {"code":"REVISION_CONFLICT"}
GET  /trade-proposals?direction=incoming&status=completed (Alice)                         -> 200 {"items":[{"status":"completed",...}],"total":1,...}
GET  /collection/items              (Alice, Bob)                                         -> quantités inchangées (3 et 2)
```

Corps d'erreur : `{ "statusCode": 409, "code": "INVALID_TRANSITION", "message": "This transition is not allowed in the current state" }`.

## Migration

`20261124100000_trade_proposal_completed` ajoute la valeur `completed` à l'enum
`collection.trade_proposal_status` (aucune table, aucune donnée touchée). À déployer avant le code.
