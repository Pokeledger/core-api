# Contrat HTTP : inventaire et classeurs

Service Core. Règles métier : `RM-INV`, `RM-BND`, `RM-CAT-12`, `RM-CAT-14`, `RM-SEC-02`.
Prose en français, champs en anglais.

## Principes

- Toutes les routes exigent `Authorization: Bearer <jeton>`. Sans jeton valide : `401`.
- L'utilisateur vient **toujours de la session**. Il n'y a aucun identifiant d'utilisateur dans
  l'adresse ni dans le corps ; en envoyer un dans le corps donne `400`.
- Une ressource d'un autre compte répond `404`, comme si elle n'existait pas.
- **La quantité n'existe que dans l'inventaire** (`items`), une ligne par carte **et** par finition.
  Un classeur ne fait que pointer vers une possession et fixer sa position.
- **Mon inventaire** est le classeur par défaut, virtuel : `GET /collection/items`. Il n'a pas de `binderId`.
- Finitions : `normal`, `holo`, `reverse`.
- Jetons de développement (faux Auth) : `mock-token-user-a` et `mock-token-user-b`.

## Erreurs

```json
{ "statusCode": 404, "code": "NOT_FOUND", "message": "Item not found" }
```

`message` est destiné au développeur, en anglais : l'application traduit `code`.

| Statut | `code` | Quand |
| --- | --- | --- |
| `400` | `VALIDATION_FAILED` | champ invalide ou inconnu, corps vide, finition inexistante pour la carte |
| `401` | `UNAUTHORIZED` | jeton absent, mal formé, inconnu ou expiré (même réponse dans tous les cas) |
| `403` | `FORBIDDEN` | rôle insuffisant |
| `404` | `NOT_FOUND` | ressource absente ou d'un autre compte ; carte inconnue du catalogue |
| `409` | `CONFLICT` | carte retirée du catalogue ; carte locale qui existe déjà au catalogue |
| `413` | `PAYLOAD_TOO_LARGE` | photo supérieure à 5 Mio |
| `503` | `SERVICE_UNAVAILABLE` | vérification du catalogue impossible (panne, quota, délai de 3 s dépassé) |
| `500` | `INTERNAL_ERROR` | erreur inattendue, sans détail |

Un `503` n'est jamais un « absent » : l'application propose de réessayer.

## Une possession (`item`)

```json
{
  "id": 12,
  "userId": "11111111-1111-4111-8111-111111111111",
  "cardId": "swsh3-136",
  "finish": "holo",
  "quantity": 5,
  "doubles": 4,
  "scanned": false,
  "card": {
    "id": "swsh3-136",
    "providerId": "swsh3-136",
    "ownerId": null,
    "setId": "swsh3",
    "name": "Eevee",
    "collectionNumber": "136",
    "pokedexNumbers": [133],
    "rarity": "Rare",
    "supertype": "Pokémon",
    "types": ["Colorless"],
    "subtypes": [],
    "evolvesFrom": null,
    "imageSmall": null,
    "imageLarge": null,
    "isSecret": false,
    "hasNormal": true,
    "hasHolo": true,
    "hasReverse": null,
    "status": "active",
    "updatedAt": "2026-11-04T10:00:00.000Z"
  }
}
```

`doubles = max(quantity − 1, 0)`, par carte **et** finition (RM-INV-07).
`hasNormal`, `hasHolo`, `hasReverse` : `null` signifie « inconnu », les trois finitions sont acceptées.
`ownerId` n'est pas `null` pour une carte locale.

## Inventaire

### `POST /collection/items`

```json
{ "cardId": "swsh3-136", "finish": "holo", "quantity": 2, "scanned": false }
```

`scanned` est facultatif (`false` par défaut). Si la carte et la finition existent déjà, la quantité
**s'additionne** de façon atomique (aucun ajout perdu). `201` avec la possession.

Une carte absente de la base locale déclenche une vérification auprès de catalog-sync :
`absent` → `404`, `unavailable` → `503`.

Autres refus : `409` si la carte est retirée, `400` si la finition n'existe pas pour la carte
(`hasHolo: false`, par exemple), `404` pour la carte locale d'un autre compte.

### `POST /collection/items/local`

Ajoute une carte qui n'existe pas dans l'API (RM-CAT-12).

```json
{ "name": "Ma carte maison", "number": "7", "setId": "swsh3", "finish": "normal", "quantity": 2 }
```

`setId` ne sert qu'à vérifier l'absence : la carte créée n'est dans aucun set officiel.
`name`, `number` et `setId` : texte non vide, 200 caractères au plus. Seul un verdict `absent` autorise
la création ; `found` → `409`, `unavailable` → `503`. Refaire la même demande (nom et numéro)
réutilise la carte du compte. `201` avec la possession.

### `GET /collection/items`

Filtres, tous facultatifs et combinables :

| Paramètre | Valeur |
| --- | --- |
| `name` | contient (sans casse) |
| `setId` | égal (sans casse) |
| `supertype` | `Pokémon`, `Trainer`, `Energy` (sans casse) |
| `rarity` | égal (sans casse) |
| `number` | numéro de collection, égal |
| `pokedex` | numéro national, entier ≥ 1 |
| `secret` | `true` ou `false` (une carte dont la valeur est inconnue n'est pas secrète) |
| `finish` | `normal`, `holo`, `reverse` |
| `minQuantity` | entier ≥ 1 |
| `doublesOnly` | `true` : seulement les possessions avec au moins un double |
| `sort` | `set` (défaut : set puis numéro), `name`, `quantity` |
| `order` | `asc` (défaut), `desc` |
| `page` | entier ≥ 1 (défaut 1) |
| `pageSize` | 1 à 100 (défaut 20) |

Un paramètre inconnu ou invalide donne `400`.

```json
{ "data": [ { "id": 12, "...": "..." } ], "page": 1, "pageSize": 20, "total": 45 }
```

L'ordre est déterministe : une possession ne change pas de page entre deux appels. Le numéro de
collection est un texte, donc l'ordre est alphabétique (`1`, `170`, `2`).

### `PATCH /collection/items/:id`

```json
{ "quantity": 3, "finish": "reverse", "scanned": true }
```

Au moins un champ. Changer la `finish` vers une finition déjà présente **fusionne** les deux lignes sans
perdre de quantité (RM-INV-08) ; les classeurs déjà liés à la cible gardent un seul lien.
`400` si la finition n'existe pas pour la carte. `200` avec la possession.

**Finition et quantité ensemble** : si la finition cible existe déjà, la demande est refusée (`400`).
Fusionner et fixer une quantité dans le même appel ferait disparaître des cartes sans prévenir.
Il faut deux appels : d'abord la `finish` (fusion), puis la `quantity`. Si la finition cible n'existe
pas encore, les deux champs sont acceptés ensemble.

### `DELETE /collection/items/:id`

Retire la possession et ses liens aux classeurs ; la carte du catalogue est conservée (RM-INV-09).
`200` : `{ "deleted": true }`.

### Photo d'une possession

`PUT /collection/items/:id/photo` remplace la photo personnelle avec un fichier
`photo` en `multipart/form-data`. Formats JPEG et PNG uniquement, signature et
type déclarés concordants, taille maximale 5 Mio. Réponse : `200 { "updated": true }`.
La photo est enregistrée dans `collection.items."imageScanned"` (`BYTEA`), qui vaut `NULL` par défaut.

`GET /collection/items/:id/photo` retourne les octets et leur type d'image, ou `404`
si la possession ou la photo est absente. `DELETE /collection/items/:id/photo`
supprime la photo : `200 { "deleted": true }`. Ces routes nécessitent une session
et ne donnent accès qu'aux possessions de son utilisateur. Les réponses d'inventaire
et de classeur ne contiennent pas les octets.

Lors d'une fusion de finitions, la photo unique est conservée. Si les deux
possessions ont une photo, la fusion est refusée (`409`) : il faut d'abord supprimer
la photo que l'on ne souhaite pas garder.

## Classeurs

Un classeur est un regroupement de possessions. Il ne change jamais les quantités (RM-BND-08).

| Route | Corps | Réponse |
| --- | --- | --- |
| `GET /binders?name=...` | | liste des classeurs du compte |
| `POST /binders` | `{ "name": "Mes Évoli", "complete": false }` | `201` le classeur |
| `GET /binders/:binderId` | | le classeur |
| `PUT /binders/:binderId` | `{ "name": "...", "complete": true }` (au moins un champ) | le classeur |
| `DELETE /binders/:binderId` | | `{ "deleted": true }` ; les possessions restent |
| `GET /binders/:binderId/items` | | liens dans l'ordre manuel, avec la possession et sa carte |
| `POST /binders/:binderId/items` | `{ "itemId": 12 }` | le lien, ajouté en dernière position |
| `PUT /binders/:binderId/items/:itemId` | `{ "position": 0 }` | le lien |
| `DELETE /binders/:binderId/items/:itemId` | | `{ "deleted": true }` ; la quantité ne bouge pas |

Lier deux fois la même possession ne crée pas de doublon. La possession doit appartenir au même compte
que le classeur (`404` sinon). Un corps qui contient une `quantity` est refusé (`400`).

```json
{ "id": 3, "binderId": 7, "itemId": 12, "position": 0 }
```
