# Routes HTTP de Core

## Session du portail d’administration (P2A26E1-206)

`GET /admin/session` exige un bearer opaque valide et le rôle `admin`.
Réponse 200 `{ "userId": "<uuid>", "role": "admin" }`, `Cache-Control: no-store`.
Session absente/expirée/supprimée : 401 ; rôle autre que admin : 403.
Même garde SQL en lecture seule que `/admin/catalog/sync`, vérifiée à chaque appel.
Ne crée ni ne renouvelle de session, ne lit pas `auth.users`, ne renvoie jamais le token.
Le portail utilise cette route pour protéger ses pages, Swagger et les JSON OpenAPI.
