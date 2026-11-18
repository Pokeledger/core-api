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
{ "statusCode": 404, "code": "ITEM_NOT_FOUND", "message": "Item not found" }
```

`message` est destiné au développeur, en anglais : l'application traduit `code`. Un `400` ajoute `errors`,
un `{ "field", "code" }` par champ invalide (contrat Android, `docs/api/inventory.md` du frontend) :

```json
{ "statusCode": 400, "code": "VALIDATION_FAILED", "message": "quantity must be ...",
  "errors": [{ "field": "quantity", "code": "NOT_POSITIVE" }] }
```

| Champ | Codes d'erreur de champ |
| --- | --- |
| `quantity` | `REQUIRED`, `NOT_INTEGER`, `NOT_POSITIVE`, `TOO_LARGE` (au plus 2 147 483 647) |
| `finish` | `INVALID` (ni `normal`, ni `holo`, ni `reverse`), `NOT_AVAILABLE` (la carte n'a pas cette finition) |
| `cardId` | `REQUIRED`, `INVALID` |

| Statut | `code` | Quand |
| --- | --- | --- |
| `400` | `VALIDATION_FAILED` | champ invalide ou inconnu, corps vide, finition inexistante pour la carte |
| `401` | `UNAUTHORIZED` | jeton absent, mal formé, inconnu ou expiré (même réponse dans tous les cas) |
| `403` | `FORBIDDEN` | rôle insuffisant |
| `404` | `CARD_NOT_FOUND` | carte inconnue du catalogue, ou carte locale d'un autre compte (même réponse) |
| `404` | `ITEM_NOT_FOUND` | possession absente ou d'un autre compte |
| `404` | `NOT_FOUND` | autre ressource absente (classeur, route inconnue) |
| `409` | `QUANTITY_OVERFLOW` | le total d'une possession dépasserait 2 147 483 647 |
| `409` | `CONFLICT` | carte retirée du catalogue ; carte locale qui existe déjà au catalogue |
| `503` | `SERVICE_UNAVAILABLE` | vérification du catalogue impossible (panne, quota, délai de 3 s dépassé) |
| `500` | `INTERNAL_ERROR` | erreur inattendue, sans détail |

Un `503` n'est jamais un « absent » : l'application propose de réessayer.

## Une possession (`item`)

Forme lue par l'application Android (`PossessionDto`) :

```json
{
  "id": "12",
  "card": {
    "id": "swsh3-136",
    "name": "Eevee",
    "setId": "swsh3",
    "setName": "Darkness Ablaze",
    "number": "136",
    "printedTotal": 189,
    "rarity": "Rare",
    "supertype": "Pokémon",
    "types": ["Colorless"],
    "nationalPokedexNumbers": [133],
    "imageSmall": null,
    "evolvesFrom": null,
    "availableFinishes": ["normal", "holo", "reverse"],
    "isLocal": false
  },
  "finish": "holo",
  "quantity": 5,
  "duplicates": 4,
  "scanned": false
}
```

- `id` est un **texte** opaque (Android le lit comme tel), même s'il s'écrit avec des chiffres ; les
  routes l'acceptent dans le chemin sans changement.
- `duplicates = max(quantity − 1, 0)`, par carte **et** finition (RM-INV-07).
- La carte porte les noms d'Android : `number` (colonne `collection_number`), `nationalPokedexNumbers`
  (colonne `pokedex_numbers`), `setName` et `printedTotal` (table `catalog.sets`, `name` et `total`),
  `isLocal` (`ownerId` non nul : carte personnelle, sans extension). Les colonnes que l'application ne
  lit pas (`providerId`, `ownerId`, `imageLarge`, `isSecret`, `status`…) ne sont pas envoyées.
- `availableFinishes` : les finitions dont le fournisseur n'a pas dit `false`. Quand il ne dit rien
  (`null`), les trois sont proposées (RM-INV-03).
- Hors de ce PR : `photoUrl` et `cover` (routes de photo et de couverture, pas encore dans Core).

## Inventaire

### `POST /collection/items`

```json
{ "cardId": "swsh3-136", "finish": "holo", "quantity": 2, "scanned": false }
```

`scanned` est facultatif (`false` par défaut). Si la carte et la finition existent déjà, la quantité
**s'additionne** de façon atomique (aucun ajout perdu). `201` pour une nouvelle possession, `200` pour
un cumul sur une possession existante ; le corps est le même (le **total** après ajout). `409
QUANTITY_OVERFLOW` si le total dépasserait 2 147 483 647.

Une carte absente de la base locale déclenche une vérification auprès de catalog-sync :
`absent` → `404 CARD_NOT_FOUND`, `unavailable` → `503`.

Autres refus : `409` si la carte est retirée, `400` (`finish` : `NOT_AVAILABLE`) si la finition n'existe pas
pour la carte (`hasHolo: false`, par exemple), `404 CARD_NOT_FOUND` pour la carte locale d'un autre compte.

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
| `name` | contient (sans casse), 100 caractères au plus |
| `setId` | égal (sans casse) ; `personal` : les cartes personnelles, sans extension |
| `supertype` | `Pokémon`, `Trainer`, `Energy` (sans casse) |
| `rarity` | égal (sans casse) |
| `number` | numéro de collection, égal |
| `nationalPokedexNumber` | numéro national, entier de 1 à 2 147 483 647 |
| `cardId` | les possessions d'une carte, toutes finitions |
| `secret` | `true` ou `false` (une carte dont la valeur est inconnue n'est pas secrète) |
| `finish` | `normal`, `holo`, `reverse` |
| `quantity` | entier ≥ 1 : quantité **exacte d'une possession** (une carte, une finition) |
| `minQuantity` | entier ≥ 1 : quantité **minimale d'une possession** (se combine avec `quantity`) |
| `doublesOnly` | `true` : seulement les possessions avec au moins un double |
| `sort` | `name` (défaut), `set`, `rarity`, `quantity`, `quantity_asc` (voir ci-dessous) |
| `page` | entier ≥ 1 (défaut 1) |
| `pageSize` | 1 à 100 (défaut 20) |

Un paramètre inconnu ou invalide donne `400`. Les critères de carte (`name`, `setId`, `supertype`,
`rarity`, `number`, `nationalPokedexNumber`, `secret`) et la pagination sont **partagés avec `GET /catalog/cards`**
(`src/cards/card-criteria.ts`) : même lecture, mêmes messages d'erreur, même condition en base. Les `%`,
`_` et `\` saisis sont des caractères ordinaires, pas des jokers : `name=%` ne trouve aucune carte.

```json
{ "items": [ { "id": "12", "...": "..." } ], "page": 1, "pageSize": 20, "total": 45 }
```

**Ordre (`sort`)** : les possessions d'une même carte restent ensemble et l'ordre est identique d'une page
à l'autre. Le sens est fixe pour chaque valeur (il n'y a plus de paramètre `order`).

- `name` : nom de la carte (sans casse), puis identifiant de la carte, puis finition `normal`, `holo`, `reverse`.
- `set` : nom de l'extension (sans casse, les cartes personnelles à la fin), puis valeur numérique des
  premiers chiffres du numéro de collection (`25` avant `133` ; sans chiffres à la fin), puis les clés de `name`.
- `rarity` : les plus rares d'abord, puis les clés de `name`. **Le classement est une liste fixe**
  (`src/cards/rarity-rank.ts`, à valider avec le client) ; une rareté absente, `None` ou inconnue passe à la fin.
- `quantity` / `quantity_asc` : le plus (ou le moins) d'exemplaires d'abord, toutes les finitions de la carte
  additionnées parmi les possessions retenues, puis les clés de `name`.

Ces ordres se calculent sur les possessions retenues du compte, en mémoire, puis la page est chargée : adapté
à un inventaire personnel, à revoir pour de très gros volumes. `pageSize` va de 1 à 100 (défaut 20).

### `PATCH /collection/items/:id`

```json
{ "quantity": 3, "finish": "reverse", "scanned": true }
```

Au moins un champ. `quantity`, si fournie, est le **total souhaité**, pas un incrément. Changer la `finish`
vers une finition déjà présente **fusionne** les deux lignes (RM-INV-08) ; les classeurs déjà liés à la cible
gardent un seul lien. `400` (`finish` : `NOT_AVAILABLE`) si la finition n'existe pas pour la carte.
`200` avec la possession résultante ; après une fusion, son `id` est celui de la possession conservée.

**Finition et quantité ensemble** (l'écran d'édition d'Android envoie toujours les deux) : la quantité
saisie **remplace** celle de la source *avant* la fusion, puis les quantités s'additionnent. Exemple : 2 holo
et 4 reverse, on passe le holo en reverse avec la quantité 3 → 7 reverse. Sans `quantity`, la source garde
toute sa quantité. `409 QUANTITY_OVERFLOW` si le total fusionné dépasse 2 147 483 647.

> ⚠️ Cette règle remplace l'ancien refus (`400`) de « finition + quantité » quand la cible existe : c'est la
> règle proposée par le frontend (RM-INV-08 « à écrire côté backend »). À valider en revue.

### `DELETE /collection/items/:id`

Retire la possession et ses liens aux classeurs ; la carte du catalogue est conservée (RM-INV-09).
`200` : `{ "id": "12" }` (l'identifiant retiré, que l'application exige comme acquittement) ; `404 ITEM_NOT_FOUND`
si la possession est déjà retirée, inconnue ou d'un autre compte.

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

### Lectures enrichies et sauvegarde de l'ordre (P2A26E1-159)

Android peut activer le nouveau format avec l'en-tête
`X-PokeLedger-Binders-Version: 2` sur les deux lectures. La version Android qui
utilise `CoreV1BinderRoutes` reçoit toujours un tableau et des identifiants
numériques en omettant cet en-tête et les nouveaux paramètres.

| Route | Format enrichi |
| --- | --- |
| `GET /binders?name=…&cardId=…` | `{items: [{id, name, cardCount, possessionIds, color, revision}]}`. Le compteur couvre toutes les entrées. `possessionIds` liste uniquement les possessions de la carte filtrée et vaut `[]` sans filtre de carte. |
| `GET /binders/:binderId?sort=…` | `{id, name, color, revision, sort, entries, coverage}`. Chaque entrée contient `{id, position, possession}`. |
| `PUT /binders/:binderId/order` | `{ "entryIds": ["12", "18"], "expectedRevision": 4 }`. Renvoie le détail en ordre `custom`, avec la nouvelle révision. |

Les identifiants d'entrée et de possession sont des chaînes. La position exposée
commence à 1, comme dans les DTO Android. Les routes historiques d'items
continuent à utiliser les positions stockées à partir de 0. `cardId` et `sort`
activent aussi le format enrichi sur leurs routes respectives. Le tri par défaut
est `custom`. Les autres valeurs sont `number`, `lineage`, `name`, `set`,
`rarity`, `finish` et `pokedex`. Un tri de lecture conserve les positions
personnelles. La couverture de lignée compte les cartes distinctes avec une
lignée connue dans le catalogue actif. Elle vaut `null` pour les autres tris.
La personnalisation de couleur et les métadonnées de photo relèvent des contrats
N1 et A3. Ce format retourne actuellement `color: null`, `photoUrl: null` et
`cover: false`.

La liste envoyée à `PUT /order` contient exactement une fois chaque identifiant
d'entrée actuel. `[]` est valide pour un classeur vide. Une liste invalide
renvoie `400 INVALID_ORDER`, une révision dépassée `409 REVISION_CONFLICT`, et
un classeur inconnu ou privé `404`. La révision commence à 0. Les changements
d'entrées, y compris les suppressions en cascade depuis l'inventaire, changent
la révision. Le client relit le détail après un conflit avant de proposer un
nouvel enregistrement.

Pour migrer Android, utiliser les DTO enrichis sur les GET avec l'en-tête
ci-dessus, puis envoyer les identifiants de **BinderEntry** et la révision du
détail au PUT global. La route historique de déplacement unitaire reste
disponible durant cette migration. Appliquer la migration Prisma avant de
déployer cette version de Core.
