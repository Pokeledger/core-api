Après un scan, l'application envoie **un seul appel** au backend : `POST catalog/match`. Seul le texte lu est envoyé, jamais la photo.

## Ce qui est envoyé

Corps JSON (`MatchRequestDto`, [CatalogDtos.kt:64](app/src/main/java/ca/cstjean/pokeledger/data/catalog/remote/CatalogDtos.kt:64)) :

```json
{ "name": "Eevee", "collectorNumber": "133/165", "pokedexNumber": 133 }
```

Les trois champs sont optionnels, et un champ absent n'est pas envoyé :

| Champ | Origine (`CardTextParser`) |
| --- | --- |
| `name` | Le plus grand texte du quart supérieur de la photo. On retire l'étiquette de stade (Basic, Stage 1/2), les PV (« HP 60 »), la ligne « Evolves from » et les caractères parasites. Il faut au moins 3 lettres, et le nom est limité à 100 caractères. |
| `collectorNumber` | Le motif `133/165`, cherché d'abord dans le bas de la carte (à partir de 55 % de la hauteur), puis partout ailleurs. |
| `pokedexNumber` | Un entier. Il vient du début de la ligne d'espèce « No. 133 », entre 1 et 1500. Seul ce champ n'est pas du texte. |

Dans `CatalogRepositoryImpl.match` ([CatalogRepositoryImpl.kt:52](app/src/main/java/ca/cstjean/pokeledger/data/catalog/CatalogRepositoryImpl.kt:52)), `name` et `collectorNumber` sont passés par `trim()`, et une chaîne vide devient `null`.

## Comment

- **Requête** : `POST catalog/match?page=N&pageSize=…`. La pagination est en paramètres de requête ([CatalogApi.kt:45](app/src/main/java/ca/cstjean/pokeledger/data/catalog/remote/CatalogApi.kt:45)). Le premier affichage montre au plus 10 candidats, puis « Plus… » demande la page suivante.
- **Réseau** : Retrofit et kotlinx.serialization, sur l'URL de base de Core (`CORE_BASE_URL`), avec le jeton de session de l'utilisateur. Il n'y a aucune reprise automatique du client Core.
- **Garde-fou** : sans `name` ni `pokedexNumber`, l'application n'appelle pas le serveur. Elle renvoie directement « aucune correspondance ». Le `collectorNumber` seul ne suffit pas.
- **Réponse** : une page de cartes du catalogue (`CatalogPageDto`, le même format que la recherche). Le serveur choisit les candidats. L'application ne fait aucun classement.

## Ce qui n'est pas envoyé

- La photo du scan reste en mémoire. Elle ne part que si l'utilisateur coche « Utiliser la photo du scan pour cette carte » à la confirmation, et passe alors par `PUT /collection/items/{id}/photo`.
- Rien n'est ajouté à la collection avant la confirmation sur l'écran d'ajout (RM-SCN-08).

Le contrat de `catalog/match` est **proposé** par le frontend dans `docs/api/inventory.md`, et il est simulé par `pokeledger.mock.catalog`. Le backend ne l'a donc pas encore confirmé.