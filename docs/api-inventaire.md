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

`message` est destiné au développeur, en anglais : l'application traduit `code`. Certains `400` ajoutent `errors`,
un `{ "field", "code" }` pour certaines erreurs de champ (contrat Android, `docs/api/inventory.md` du frontend) :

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
| `413` | `PHOTO_TOO_LARGE` | photo supérieure à 5 Mio |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | photo qui n'est pas un vrai JPEG, PNG ou WebP (type déclaré refusé, ou contenu qui ne correspond pas) |
| `429` | `TOO_MANY_REQUESTS` | plus de 30 vérifications Cardex en une minute pour ce compte (en-tête `Retry-After` en secondes) ; catalog-sync n'a pas été appelé |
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
    "printedTotal": null,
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
  "photoUrl": "collection/items/12/photo?v=1763553600000",
  "scanned": false,
  "cover": false
}
```

`photoUrl` est `null` sans photo personnelle. Sinon c'est le chemin **relatif** de
`GET /collection/items/:id/photo`, sans `/` initial (`collection/items/7/photo?v=1763553600000`), suivi de `?v=` et de la date d'envoi
de la photo en millisecondes : le chemin change à chaque remplacement, donc l'application ne garde
jamais une ancienne image en cache. `photoUrl` est un chemin relatif à l'adresse de Core, comme les photos des classeurs partagés ;
il ne dépend d'aucun réglage (la variable `CORE_PUBLIC_URL` n'existe plus).
Le même `photoUrl` est dans toutes les lectures de possession (inventaire, rayons, ajout, modification,
couverture, photo) et dans `possession` du détail de classeur v2.

- `id` est une chaîne décimale dans la réponse Android ; les routes de possession
  interprètent ce même identifiant comme un entier dans le chemin.
- `duplicates = max(quantity − 1, 0)`, par carte **et** finition (RM-INV-07).
- La carte porte les noms d'Android : `number` (colonne `collection_number`), `nationalPokedexNumbers`
  (colonne `pokedex_numbers`), `setName` (table `catalog.sets`, `name`). `printedTotal` est `null` tant qu’une source fiable du total hors secrètes n’est pas disponible : `catalog.sets.total` est le total général fournisseur et peut inclure les secrètes.
  `isLocal` (`ownerId` non nul : carte personnelle, sans extension). Les colonnes que l'application ne
  lit pas (`providerId`, `ownerId`, `imageLarge`, `isSecret`, `status`…) ne sont pas envoyées.
- `availableFinishes` : les finitions dont le fournisseur n'a pas dit `false`. Quand il ne dit rien
  (`null`), les trois sont proposées (RM-INV-03).
- `cover` indique la finition sélectionnée. La photo personnelle est accessible par les routes de photo ci-dessous.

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

#### Marqueur de scan (P2A26E1-201)

`scanned` est **déclaré par le client** : `true` quand l'ajout confirme un candidat de
`GET /catalog/cards/match`, omis ou `false` pour un ajout depuis la recherche ou une saisie manuelle.
Core ne le déduit pas et ne le vérifie pas ; une valeur non booléenne répond `400 VALIDATION_FAILED`.
Il vit à deux niveaux :

| Niveau | Où | Sens |
| --- | --- | --- |
| Acquisition | `history.movement_events.scanned`, exposé par `GET /history/events` sur les événements `acquisition` | Le mode de **cet** ajout. Un ancien client qui omet le champ donne `false` ; les événements antérieurs à la migration `20261124100000_movement_event_scanned` valent `false` (inconnu, rien n'est reconstitué) |
| Possession | `collection.items.scanned`, dans la réponse de toutes les routes de possession | « Au moins une acquisition scannée » : un ajout non scanné ne le remet jamais à `false`, la fusion de finition garde `true` |

Possession cumulée depuis plusieurs modes : 1 scannée puis 2 manuelles donnent une possession de 3,
`scanned: true`, et deux acquisitions dans l'historique (`scanned: true` pour 1, `false` pour 2).
Le nombre de copies scannées se lit dans l'historique. Les retraits, corrections et imports n'ont pas
de marqueur.

Autres refus : `409` si la carte est retirée, `400` (`finish` : `NOT_AVAILABLE`) si la finition n'existe pas
pour la carte (`hasHolo: false`, par exemple), `404 CARD_NOT_FOUND` pour la carte locale d'un autre compte.

### `POST /collection/items/local`

Ajoute une carte qui n'existe pas dans l'API (RM-CAT-12).

```json
{ "name": "Ma carte maison", "number": "7", "setId": "swsh3", "finish": "normal", "quantity": 2 }
```

`setId` ne sert qu'à vérifier l'absence : la carte créée n'est dans aucun set officiel.
`name`, `number` et `setId` : texte non vide, 200 caractères au plus. Pour une nouvelle carte,
seul un verdict `absent` autorise la création ; `found` → `409`, `unavailable` → `503`.
Refaire la même demande (nom et numéro) réutilise la carte du compte sans nouvelle vérification.
`201` avec la possession.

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

### `GET /collection/sets`

La vue « Par extension » de l'application : **une ligne par extension**, avec les premières cartes possédées,
pour qu'une extension lointaine ne demande pas de charger les cartes de celles qui la précèdent. Mêmes règles et
mêmes erreurs `400` que `GET /collection/items`, avec ces paramètres seulement : `name`, `rarity`,
`nationalPokedexNumber`, `finish`, `quantity`, `minQuantity`, `page`, `pageSize` et `sort`. Les filtres réduisent
les cartes de chaque ligne : une extension sans carte correspondante n'est pas listée. `setId` ne s'applique pas
(un rayon est une extension) et, comme tout paramètre inconnu, donne `400`.

- **Pagination par extension** : `page` (≥ 1, défaut 1) et `pageSize` (1 à 100, défaut 20). `total` est le nombre
  d'extensions, pas de cartes.
- **Ordre (`sort`)** : `name` (défaut) : nom de l'extension sans casse, puis `setId` ; les cartes personnelles
  (sans extension) en dernier. `cards` : le plus de **cartes** possédées d'abord ; `cards_asc` : le moins d'abord ;
  à égalité, l'ordre de `name`. Tout autre `sort` donne `400`.
- **Une ligne** : `setId` et `setName` (absents pour les cartes personnelles), `cardCount` (nombre de **cartes**
  que le compte possède de l'extension, une carte en deux finitions compte une fois) et `items` : les possessions
  des **10 premières cartes** par numéro de collection (les finitions d'une carte ensemble), dans la forme d'une
  possession de `GET /collection/items`. Au-delà de 10 cartes, l'application ouvre
  `GET /collection/items?setId=<setId>&sort=set` (`setId=personal` pour les cartes personnelles), qui donne les
  mêmes possessions dans le même ordre.

```json
{
  "items": [
    { "setId": "swsh3", "setName": "Darkness Ablaze", "cardCount": 2, "items": [ { "id": "12", "...": "..." } ] },
    { "cardCount": 1, "items": [ { "id": "15", "...": "..." } ] }
  ],
  "page": 1,
  "pageSize": 10,
  "total": 2
}
```

### `GET /collection/summary`

Les totaux des possessions retenues par les **mêmes filtres** que `GET /collection/items`, sur toute la
collection et non sur une page : `name`, `setId`, `rarity`, `finish`, `nationalPokedexNumber`, `quantity`,
`minQuantity`. `page`, `pageSize`, `sort` et `cardId` ne s'appliquent pas et donnent `400`.

```json
{ "copies": 412, "distinctCards": 287, "duplicates": 38 }
```

| Champ | Règle |
| --- | --- |
| `copies` | Somme des quantités (exemplaires), entier qui peut dépasser 32 bits |
| `distinctCards` | Cartes différentes : une carte possédée en deux finitions compte une fois |
| `duplicates` | Somme de `max(quantité - 1, 0)` par possession (par carte ET finition) |

Une collection vide donne `200` avec trois zéros. Comme la liste, ces deux routes lisent les possessions
retenues du compte en mémoire : adapté à un inventaire personnel (environ 10 000 cartes), à revoir pour de très
gros volumes.

### `PATCH /collection/items/:id`

```json
{ "quantity": 3, "finish": "reverse", "scanned": true }
```

Au moins un champ. `quantity`, si fournie, est le **total souhaité**, pas un incrément. Changer la `finish`
vers une finition déjà présente **fusionne** les deux lignes (RM-INV-08) ; les classeurs déjà liés à la cible
gardent un seul lien. `400` (`finish` : `NOT_AVAILABLE`) si la finition n'existe pas pour la carte.
`200` avec la possession résultante ; après une fusion, son `id` est celui de la possession conservée.
Une possession déjà marquée `scanned: true` ne revient pas à `false`.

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

### Photo d'une possession

`PUT /collection/items/:id/photo` remplace la photo personnelle avec la partie `image` d'un
`multipart/form-data` (contrat Android). Formats JPEG, PNG et WebP, 5 Mio au plus. Le type est
lu dans les **octets** (signatures PNG, JPEG, `RIFF…WEBP`) et doit concorder avec le type
déclaré. Réponse : `200` avec la **possession complète** (`photoUrl` à jour). Erreurs : `400
VALIDATION_FAILED` (`errors: [{ "field": "image", "code": "REQUIRED" }]`) si la partie manque,
`413 PHOTO_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `404 ITEM_NOT_FOUND` (possession absente ou d'un
autre compte). La photo est enregistrée dans `collection.items."imageScanned"` (`BYTEA`, `NULL`
par défaut) ; la colonne `photoUpdatedAt` (`NULL` sans photo) porte la date d'envoi et versionne `photoUrl`.

`DELETE /collection/items/:id/photo` supprime la photo et répond `200` avec la **possession
complète** (`photoUrl: null`) ; `404 ITEM_NOT_FOUND` si la possession est absente ou d'un autre compte.
`GET /collection/items/:id/photo` retourne les octets et leur type d'image (le paramètre `?v=` est
ignoré), ou `404` si la possession ou la photo est absente. Ces routes nécessitent une session
et ne donnent accès qu'aux possessions de son utilisateur. Les réponses n'envoient jamais les octets.

**Ancienne route gardée** : `PUT /collection/items/:id` (partie `photo`) répond toujours `200 { "updated": true }`.
Décision : aucun client connu ne s'y oppose et elle ne coûte rien ; elle partage la validation de la nouvelle
route, donc elle accepte aussi WebP et ses refus portent les mêmes codes (`413 PHOTO_TOO_LARGE`,
`415 UNSUPPORTED_MEDIA_TYPE`, et `400` si la partie `photo` manque). Elle est dépréciée : l'application
utilise `PUT /collection/items/:id/photo`.

**Adresse** : `photoUrl` est un chemin relatif ; l'application le joint à l'adresse de Core qu'elle utilise déjà
(photos des classeurs partagés : même principe). Core n'a plus besoin de connaître sa propre adresse publique.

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
| `PUT /binders/:binderId` | `{ "name": "...", "complete": true }` (au moins un champ ; `expectedRevision` facultatif, voir plus bas) | le classeur |
| `DELETE /binders/:binderId` | | `{ "deleted": true }` ; les possessions restent |
| `GET /binders/:binderId/items` | | liens dans l'ordre manuel, avec la possession et sa carte |
| `POST /binders/:binderId/items` | `{ "itemId": 12 }` | le lien, ajouté en dernière position (attribuée de façon atomique, voir « Ajouts simultanés ») |
| `PUT /binders/:binderId/items/:itemId` | `{ "position": 0 }` | le lien |
| `DELETE /binders/:binderId/items/:itemId` | | `{ "deleted": true }` ; la quantité ne bouge pas |

Lier deux fois la même possession ne crée pas de doublon. Lier une autre finition de la même carte
au même classeur renvoie `409 CARD_ALREADY_IN_BINDER`. La carte peut figurer dans plusieurs classeurs.
La possession doit appartenir au même compte
que le classeur (`404` sinon). Un corps qui contient une `quantity` est refusé (`400`).

```json
{ "id": 3, "binderId": 7, "itemId": 12, "cardId": "swsh3-136", "position": 0 }
```

`POST /binders` et `PUT /binders/:binderId` acceptent `color` au format
`#RRGGBB` ou `null` pour la couleur par défaut. Core normalise les lettres
en majuscules. Omettre `color` conserve la couleur lors d'une modification.
La couleur est renvoyée dans les lectures de classeurs.

À la migration, l'entrée ayant la première position (puis le plus petit ID
en cas d'égalité) conserve son ID et sa position. Si l'une des finitions
liées est marquée comme couverture, elle devient la possession représentative.
Sinon, la première finition est conservée. Les possessions et leurs quantités
restent dans l'inventaire. Seuls les liens en double dans le classeur sont retirés.

### Lectures enrichies et sauvegarde de l'ordre (P2A26E1-159)

Android peut activer le nouveau format avec l'en-tête
`X-PokeLedger-Binders-Version: 2` sur les deux lectures. La version Android qui
utilise `CoreV1BinderRoutes` reçoit toujours un tableau et des identifiants
numériques en omettant cet en-tête et les nouveaux paramètres.

| Route | Format enrichi |
| --- | --- |
| `GET /binders?name=…&cardId=…` | `{items: [{id, name, cardCount, possessionIds, color, revision}]}`. Le compteur couvre toutes les entrées. `cardId` ne retire aucun classeur : la réponse contient tous les classeurs du compte (sélecteur de classeurs d'une carte, P2A26E1-188), y compris ceux qui ne contiennent pas la carte et les classeurs vides. `possessionIds` liste uniquement les possessions de la carte filtrée dans ce classeur ; il vaut `[]` si le classeur ne la contient pas, et `[]` sans filtre de carte. `name` filtre toujours par nom. |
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
La personnalisation de couleur relève du contrat N1. `possession.cover` est
la valeur de l'inventaire (P2A26E1-189) : `true` seulement pour la finition
choisie avec `PUT /collection/items/{itemId}/cover` (voir « Couverture d'une
possession »), et `photoUrl` est celui de la possession (voir « Une possession »).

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

### Écritures v2 et contrôle de révision (P2A26E1-187)

Les quatre écritures ci-dessous suivent la même règle que les lectures : le format
v2 s'active avec `X-PokeLedger-Binders-Version: 2`, et la révision attendue
s'envoie dans `expectedRevision`, **indépendamment** de l'en-tête. Sans en-tête,
la réponse reste celle de l'ancienne forme (ligne du classeur ou lien, identifiants
numériques). Avec l'en-tête, la réponse est le **détail du classeur** en ordre
`custom`, avec sa nouvelle révision, comme `PUT /binders/:binderId/order` :
`{id, name, color, revision, sort, entries, coverage}`. Android n'a donc plus à
relire le classeur après une écriture.

| Route | Révision attendue | Réponse sans en-tête | Réponse avec l'en-tête v2 | Sans `expectedRevision` |
| --- | --- | --- | --- | --- |
| `POST /binders` | sans objet : la création n'a pas de révision précédente (le classeur naît à la révision 0) ; `expectedRevision` est refusé (`400`) | `201` ligne du classeur | `201` détail (vide, révision 0) | sans objet |
| `PUT /binders/:binderId` | `expectedRevision` dans le corps, avec au moins un de `name`, `complete`, `color` | `200` ligne du classeur | `200` détail | écriture historique : appliquée sans comparaison (dernière écriture gagnante) |
| `POST /binders/:binderId/items` | `expectedRevision` accepté dans le corps mais **non comparé** (P2A26E1-216) : l’ajout ne réécrit pas l’ordre des autres cartes | `201` lien | `201` détail | identique : sans comparaison |
| `DELETE /binders/:binderId/items/:itemId` | `?expectedRevision=` dans l'adresse (pas de corps) | `200` `{ "deleted": true }` | `200` détail | écriture historique : sans comparaison |

Comportement commun, pour une modification d'un classeur existant (sauf l'ajout, voir
« Ajouts simultanés » plus bas) :

- La comparaison et la mise à jour de la révision se font dans la **même transaction** :
  `PUT` compare dans l'`UPDATE` même ; le retrait verrouille d'abord le classeur par un
  `UPDATE` conditionnel sur la révision. Deux clients qui partent de la même révision :
  un seul réussit, l'autre reçoit `409 REVISION_CONFLICT`.
- Une révision périmée renvoie `409 REVISION_CONFLICT` **sans aucune mutation**
  (pas de lien retiré, pas de renommage, pas d'ordre enregistré). Le client relit le
  détail, puis décide de rejouer.
- Ordre des contrôles : session (`401`), classeur du compte (`404 BINDER_NOT_FOUND`,
  y compris pour un classeur d'autrui avec une révision correcte ou périmée), révision
  (`409`, sauf pour l'ajout), puis règles de la route (possession absente ou d'autrui
  `404`, lien absent `404`, doublon `409 CARD_ALREADY_IN_BINDER`).
- Ajouter une possession déjà liée ne modifie rien (la révision reste la même) ; ajouter
  une autre finition de la même carte renvoie `409 CARD_ALREADY_IN_BINDER` sans modification.
  Le code d'erreur reste `CARD_ALREADY_IN_BINDER`, celui déjà publié.
- `expectedRevision` doit être un entier de 0 à 2 147 483 647 : sinon `400 VALIDATION_FAILED`
  (corps) ou `400` (adresse). Un paramètre d'adresse inconnu sur `DELETE` est refusé.
- La révision de départ est celle de la dernière lecture v2 ou de la dernière réponse v2
  d'écriture. Les écritures historiques (sans `expectedRevision`) continuent de fonctionner et
  augmentent la révision comme avant.

Quand retirer la relecture Android (proposition, à valider avec l'équipe Android) : une
fois Core déployé avec ce changement, la relecture du classeur après une écriture n'est plus
nécessaire pour les requêtes qui envoient l'en-tête v2 et lisent la réponse. Elle reste
nécessaire (a) pour toute écriture historique sans en-tête, et (b) après un `409` pour
resynchroniser la révision. À retirer côté Android quand les quatre écritures envoient
l'en-tête v2 et `expectedRevision`.

### Ajouts simultanés dans un même classeur (P2A26E1-216)

Rencontres 4 et 5 : deux personnes du même compte ajoutent une carte au même classeur en
même temps ; les deux ajouts doivent être gardés. Un ajout ne réécrit pas l'ordre des autres
cartes, il n'exige donc plus la dernière révision.

- `POST /binders/:binderId/items` accepte `expectedRevision` (toujours validé : `400` s'il
  est mal formé) mais **ne le compare plus** : une révision périmée ne donne plus `409`.
- Core verrouille la ligne du classeur avant de lire la dernière position : les ajouts
  simultanés passent l'un après l'autre, chacun reçoit sa position (la dernière + 1), et la
  révision augmente de 1 par ajout. Deux ajouts de cartes différentes partis de la même
  révision : les deux sont présents, révision finale +2.
- Même carte deux fois en même temps : une seule entrée. Même possession : les deux
  réponses rendent le lien unique, révision +1. Autre finition de la même carte : le
  second reçoit `409 CARD_ALREADY_IN_BINDER` (RM-BND-04), sans modification.
- La réponse v2 rend le détail avec la révision **après** l'ajout : Android la garde comme
  révision de départ de l'écriture suivante.

Écritures qui gardent `409 REVISION_CONFLICT` sur une révision périmée : `PUT /binders/:binderId`
(nom, `complete`, couleur), `PUT /binders/:binderId/order` (ordre complet) et
`DELETE /binders/:binderId/items/:itemId`. Android relit alors le classeur ; un ajout de
l'utilisateur n'est jamais perdu, puisque l'ajout lui-même ne reçoit plus ce `409`.
L'inventaire (`POST /collection/items`, cumul atomique, RM-ACC-13) et les objectifs n'ont
pas de contrôle de révision : aucune de leurs écritures ne renvoie `REVISION_CONFLICT`.

# Aperçu d’import CSV

`POST /collection/imports/preview` attend une session Bearer et un formulaire
`multipart/form-data` avec `file` et `format=pokeledger_csv_v1`. Le serveur accepte
un CSV UTF-8 de 32 Mio au maximum et jusqu’à 100 000 lignes de données
(P2A26E1-215 : un export de 100 000 possessions se réimporte ; une ligne d’export
fait environ 100 octets, la limite en octets ne refuse donc jamais avant la limite
de lignes). Au-delà de l’une ou l’autre : `413 IMPORT_TOO_LARGE`, avec un message
qui donne la limite dépassée (`CSV must contain at most 100000 data rows` ou
`CSV must be at most 32 MiB`). Rien n’est enregistré.

Les colonnes d’identité acceptées sont `pokeledger_card_id` ou `cardex_id`.
Sans identifiant, `set_name`, `number` (ou `collector_number`) et `name` (ou
`product_name`) doivent identifier une seule carte officielle. Une carte privée
est reconnue par son identifiant et uniquement pour son propriétaire.
`finish` (ou `printing_variance`) et `quantity` sont obligatoires.

La réponse 201 contient `id`, `revision`, `expiresAt`, `rows` et `summary`.
Chaque ligne contient `line`, `card`, `finish`, `quantity`, `existingQuantity`,
`resultingQuantity`, `status` et `reasonCode`. Les lignes reconnues pour la même
carte et finition affichent la même quantité finale, calculée après regroupement.
Le résumé contient `validRows`, `unrecognized`, `invalidRows` et `copiesToAdd`.
L’aperçu expire après 15 minutes et ne modifie pas les possessions.

Les erreurs de requête incluent `400 INVALID_IMPORT`, `413 IMPORT_TOO_LARGE`
et `415 UNSUPPORTED_IMPORT_FORMAT`.

## Confirmation d’import

`POST /collection/imports/{importId}/confirm`, Bearer du propriétaire, corps
JSON strict `{ "previewRevision": 1 }`. Réponse 200 :

```json
{"id":"UUID du lot","status":"completed","summary":{"copiesAdded":8,"cardsCreated":2,"cardsUpdated":1,"unrecognized":0}}
```

La quantité finale est `existant + somme importée` par carte/finition. Les autres
possessions restent intactes. `cardsCreated`/`cardsUpdated` comptent les possessions
carte/finition distinctes, pas les lignes CSV ; `unrecognized` compte toutes les
lignes ignorées, invalides incluses. Aucun remplacement global n’est possible.

La confirmation relit les possessions et la disponibilité des finitions dans une
transaction sérialisable, par lots (lecture par paquets de 5 000 cartes, mise à jour
et création groupées) pour tenir 100 000 lignes dans le délai de la transaction
(60 s). Un stock différent de l’aperçu ou une révision différente
donne `409 IMPORT_PREVIEW_STALE` : demander un nouvel aperçu. Un lot non confirmé
expiré donne `410 IMPORT_PREVIEW_EXPIRED`. Lot inconnu ou d’autrui :
`404 IMPORT_NOT_FOUND` ; session absente : 401 ; corps invalide :
`400 VALIDATION_FAILED`. Les conflits de concurrence entraînent une reprise
contrôlée ou un refus sans écriture partielle.

Mutation de stock, résultat persistant et événement Import sont atomiques.
Une confirmation répétée avec la même révision retourne exactement le résultat
déjà enregistré, même après expiration, sans ajout ni événement supplémentaire.
Un lot sans ligne applicable donne un résultat nul sans événement, car aucun
stock ne change. Abandonner l’aperçu suffit pour annuler : aucune route d’annulation
ni écriture de stock implicite. Les snapshots expirés ne sont pas appliqués.

## Historique des imports

`GET /history/events?type=import&order=desc&limit=20&cursor=...` retourne
`{items:[{id,type:"import",occurredAt,summary}],nextCursor}`. Bearer obligatoire,
compte courant uniquement ; `limit` 1–50 ; ordre `asc|desc`, date puis id.
Un curseur illisible donne `400 INVALID_CURSOR`. Un événement contient le bilan, sans carte,
finition ou delta. La même route sert aussi les acquisitions, retraits et corrections
(`type=acquisition|removal|correction`, ou sans `type` pour tout le flux) : voir
`routes.md`, section Historique.

## Format commun avec l’export

`GET /collection/export`, sans filtre ni pagination, renvoie tout l’inventaire du
compte en `text/csv; charset=utf-8`, pièce jointe `pokeledger-inventory.csv`.
UTF-8 sans BOM, virgules, CRLF, guillemets échappés ; inventaire vide = en-tête seul :

```csv
pokeledger_card_id,finish,quantity,set_name,number,name,variant,language,game
```

Ni classeurs, ni objectifs, ni secrets ou événements. `variant`, `language`, `game`
sont vides à l’export car non portés par les possessions. Les cartes personnelles
gardent leur identifiant privé, reconnu uniquement pour leur propriétaire.
À l’import, les alias CollectHolo `product_name`, `collector_number`,
`printing_variance`, `holofoil` et `reverseHolofoil` sont acceptés.
Une langue explicite autre que `en`, un jeu autre que Pokémon, une variante externe,
une carte gradée ou un produit scellé ne sont pas substitués à une carte officielle :
`UNSUPPORTED_CARD_REPRESENTATION` ou autre motif de validation de ligne.
Les métadonnées commerciales supplémentaires (prix, boutique, état) ne sont pas
importées. Sans identifiant local, la correspondance descriptive est exacte sans
casse, sur extension/numéro/nom ; zéro ou plusieurs correspondances sont signalées.

Preuves, scénarios et limites de compatibilité : [validation de l’import](import-validation.md).

## Couverture d'une possession (P2A26E1-161)

`PUT /collection/items/{itemId}/cover` utilise la session Bearer et ne demande
aucun corps. La réponse `200` contient la possession avec `cover: true`.
Une possession absente ou d'un autre compte renvoie `404 ITEM_NOT_FOUND`.

La sélection remplace dans la même transaction la couverture précédente de
la même carte pour ce compte. Une finition peut être sélectionnée même si
elle utilise uniquement l'image du catalogue. Retirer sa photo personnelle
conserve cette sélection. Retirer la possession sélectionnée laisse la carte
sans couverture choisie. Si les finitions sont fusionnées, la possession
conservée hérite de la couverture si l'une des deux était sélectionnée.
