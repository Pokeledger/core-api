Après un scan, l'application doit envoyer **un seul appel** au backend : `GET /catalog/cards/match`. Seul le texte lu est envoyé, jamais la photo.

## Ce qui est envoyé

Les champs reconnus sont transmis en paramètres de requête :

```json
{ "name": "Eevee", "collectorNumber": "133/165", "pokedexNumber": 133 }
```

Les trois champs sont optionnels, et un champ absent n'est pas envoyé :

| Champ | Origine (`CardTextParser`) |
| --- | --- |
| `name` | Le plus grand texte du quart supérieur de la photo. On retire l'étiquette de stade (Basic, Stage 1/2), les PV (« HP 60 »), la ligne « Evolves from » et les caractères parasites. Il faut au moins 3 lettres, et le nom est limité à 100 caractères. |
| `collectorNumber` | Le motif `133/165`, cherché d'abord dans le bas de la carte (à partir de 55 % de la hauteur), puis partout ailleurs. |
| `pokedexNumber` | Un entier. Il vient du début de la ligne d'espèce « No. 133 », entre 1 et 1500. Seul ce champ n'est pas du texte. |

Dans `CatalogRepositoryImpl.match` du dépôt Android, `name` et `collectorNumber` sont passés par `trim()`, et une chaîne vide devient `null`.

## Comment

- **Requête** : `GET /catalog/cards/match?name=Eevee&collectorNumber=133%2F165&pokedexNumber=133&page=N&pageSize=10`. Le premier affichage montre au plus 10 candidats, puis « Plus… » demande la page suivante.
- **Réseau** : Retrofit et kotlinx.serialization, sur l'URL de base de Core (`CORE_BASE_URL`), avec le jeton de session de l'utilisateur. Il n'y a aucune reprise automatique du client Core.
- **Garde-fou de l'application** : sans `name` ni `pokedexNumber`, l'application n'appelle pas le serveur et renvoie directement « aucune correspondance », même si le serveur accepte `collectorNumber` seul.
- **Réponse** : une page de cartes du catalogue (`CatalogPageDto`, le même format que la recherche). Le serveur classe d'abord les correspondances du numéro de collection, puis par similarité du nom. L'application ne fait aucun classement.

## Ce qui n'est pas envoyé

- La photo du scan reste en mémoire. Elle ne part que si l'utilisateur coche « Utiliser la photo du scan pour cette carte » à la confirmation, et passe alors par `PUT /collection/items/{id}`.
- Rien n'est ajouté à la collection avant la confirmation sur l'écran d'ajout (RM-SCN-08).

Le client Android doit utiliser ce contrat ; l'ancienne route POST n'est plus disponible.
L'alias `GET /catalogue/cards/match` est également disponible. Voir
[routes.md](../routes.md) pour l'ensemble des routes Core.