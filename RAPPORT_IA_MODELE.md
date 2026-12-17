# Rapport d'usage de l'IA - TP1

Ce document retrace les missions réalisées lors du TP1 (Architecture Authentification et Profil) avec l'assistance de l'IA, conformément aux consignes pédagogiques de `SUJET_ETUDIANT_TP1.md` et `CONSEILS_POUR_UTIISER_ASSISTANT_AI.md`.

---

## Mission 0 — Cartographie et Architecture de l'Application

* **Objectif :** Repérer l'architecture du frontend Angular 22 standalone, identifier les fichiers clés, tracer le flux de la requête de connexion et distinguer les routes publiques des routes protégées de l'API sans modifier le code.
* **Prompt principal :** « on va faire le tp1 » / demande de cartographie et d'analyse initiale.
* **Modèle utilisé :** Gemini 3.8 Flash (modèle polyvalent et réactif, adapté à l'analyse multi-fichiers TypeScript/Node.js).
* **Fichiers consultés :**
  - `frontend-starter/src/main.ts` (enregistrement `HttpClient`, `provideRouter`, `authInterceptor`)
  - `frontend-starter/src/app/routes.ts` (définition des routes et du `authGuard`)
  - `frontend-starter/src/app/shared/interceptors/auth.interceptor.ts` (interception HTTP)
  - `frontend-starter/src/app/shared/guards/auth.guard.ts` (protection de navigation)
  - `frontend-starter/src/app/shared/services/auth.service.ts` (service d'authentification)
  - `backend/src/app.js` et `API_CONTRACT.md` (contrat d'API)
* **Schéma annoté du flux lors du clic sur « Se connecter » :**
  ```text
  1. Utilisateur : clic sur "Se connecter" dans LoginPageComponent
  2. LoginPageComponent : lit form.getRawValue() -> appelle AuthService.login(email, password)
  3. AuthService : exécute this.http.post<AuthResponse>('/api/auth/login', { email, password })
  4. HttpClient & authInterceptor : requête transmise (aucun jeton initial)
  5. proxy.conf.json : redirige /api vers le serveur backend (http://localhost:3000)
  6. Backend Express (app.js) :
     - Vérifie identifiants avec bcrypt.compare via User.findOne().select('+passwordHash')
     - Signe un JWT valide 2h (jwt.sign({ sub, email }, SECRET))
     - Répond HTTP 200 { token, user }
  7. AuthService (pipe tap) :
     - Stocke le token et le profil dans localStorage ('gpc_token', 'gpc_user')
     - Met à jour les Signals token() et currentUser()
  8. LoginPageComponent (subscribe.next) : redirige vers /tracks via Router.navigateByUrl
  9. Router Angular : active TracksPageComponent (authGuard valide car token() != null)
  ```
* **Distinction des routes API (`API_CONTRACT.md`) :**
  - *Routes publiques :* `GET /api/health`, `POST /api/auth/register`, `POST /api/auth/login`.
  - *Routes protégées (Bearer JWT requis) :* `GET /api/users/me`, `PUT /api/users/me`, `GET /api/tracks`, `POST /api/tracks`, `GET /api/tracks/:id/audio`, `DELETE /api/tracks/:id`.
* **Ce que le binôme sait expliquer :**
  - Le chemin d'une requête HTTP traversant l'intercepteur Angular, le proxy de développement et atteignant Express/Mongoose.
  - La localisation exacte de la mise à jour du profil : côté front dans `ProfilePageComponent.save()` et `AuthService.update()`, côté back dans `backend/src/app.js` (`PUT /api/users/me`).

---

## Mission 1 — Inscription, Connexion, Déconnexion et Profil Réactif

* **Objectif :**
  - Mettre en place des formulaires réactifs avec validations strictes.
  - Sauvegarder le JWT et le profil sans jamais afficher de secret dans les logs.
  - Implémenter la déconnexion avec nettoyage de l'état local.
  - Gérer l'expiration de session (HTTP 401) dans l'intercepteur pour renvoyer vers `/login`.
  - Assurer un profil réactif avec chargement automatique et modification du nom.
* **Prompt principal :** « on comment à implémenter »
* **Plan proposé par l'agent :**
  1. *Étape 1 (Sécurité HTTP) :* Interception des 401 dans `auth.interceptor.ts` avec redirection vers `/login` et déconnexion automatique.
  2. *Étape 2 (État réactif) :* Persistance et réhydratation du profil utilisateur dans `auth.service.ts` avec signal calculé `isLoggedIn = computed(() => !!this.token())`.
  3. *Étape 3 (Interface globale) :* Navigation dynamique dans `app.html` et `app.ts` affichant l'état connecté, le nom de l'utilisateur et le bouton « Déconnexion ».
  4. *Étape 4 (Formulaires & Profil) :* Validation stricte des formulaires (mot de passe $\ge 8$ car., nom $\ge 2$ car.), chargement automatique du profil dans `profile-page.ts` et notifications réactives.
* **Fichiers effectivement modifiés :**
  - `frontend-starter/src/app/shared/interceptors/auth.interceptor.ts` : gestion du statut 401 via RxJS `catchError`.
  - `frontend-starter/src/app/shared/services/auth.service.ts` : ajout de `computed()`, clés constantes, persistance et réhydratation de `currentUser`.
  - `frontend-starter/src/app/components/app/app.ts`, `app.html`, `app.css` : en-tête réactif avec `@if (auth.isLoggedIn())` et bouton de déconnexion.
  - `frontend-starter/src/app/components/login-page/login-page.ts`, `login-page.html` : indicateur de chargement et gestion des erreurs d'authentification.
  - `frontend-starter/src/app/components/register-page/register-page.ts`, `register-page.html` : contraintes de validation alignées sur l'API et messages d'erreurs contextuels.
  - `frontend-starter/src/app/components/profile-page/profile-page.ts`, `profile-page.html` : chargement automatique à l'initialisation, formulaires réactifs et retours visuels (succès/erreur).
* **Vérifications et preuves de fonctionnement :**
  - `npm run build` dans `frontend-starter` : compilation Angular réussie avec code de sortie 0.
  - `npm test` dans `backend` : les 2 tests d'API existants passent avec succès.
  - Respect strict de l'étanchéité : aucun fichier du backend n'a été modifié lors de la mission frontend.
* **Erreurs ou propositions rejetées :**
  - Rejet de l'interception du code 401 sur la route `/api/auth/login` afin de ne pas masquer l'erreur « Identifiants incorrects » saisie par l'utilisateur.
  - Pas d'ajout de décorateurs obsolètes ou de modules NgModule : utilisation stricte des fonctionnalités modernes d'Angular 22 (`inject()`, Signals, `@if`).
* **Ce que le binôme sait expliquer sans l'agent :**
  - **Différence entre Signal et localStorage :**
    - Un **Signal** est un objet réactif en mémoire vive : dès que sa valeur change, Angular met à jour immédiatement les éléments du DOM qui en dépendent. Cependant, son état est éphémère et disparaît au rechargement de la page (`F5`).
    - Le **`localStorage`** est un stockage persistant fourni par le navigateur : il conserve des données texte sur disque même après fermeture du navigateur, mais il n'est pas réactif (Angular ne peut pas détecter automatiquement une écriture dans `localStorage`).
    - *Association des deux :* Au démarrage, `AuthService` initialise son Signal à partir de la valeur stockée dans `localStorage` pour concilier persistance et réactivité.

---

## Checkpoint DevTools Network TP1

Pour valider le TP1, relever les traces réseau suivantes dans l'onglet **Network** (filtre Fetch/XHR) :

1. **Connexion réussie :**
   - Requête : `POST /api/auth/login`
   - Corps envoyé : `{"email":"demo@example.com","password":"..."}`
   - Statut retourné : `200 OK`
   - Réponse : JSON contenant `{ token: "...", user: { id: "...", name: "Demo", email: "..." } }`
2. **Consultation / Modification du profil :**
   - Requête : `PUT /api/users/me`
   - En-tête présent : `Authorization: Bearer eyJ...`
   - Corps envoyé : `{"name":"NouveauNom"}`
   - Statut retourné : `200 OK`

---

# Rapport d'usage de l'IA - TP2

Ce document retrace les missions réalisées lors du TP2 (Bibliothèque Upload et Lecture Audio) avec l'assistance de l'IA, conformément aux consignes pédagogiques de `SUJET_ETUDIANT_TP2.md`.

---

## Mission 2 — Bibliothèque Paginée

* **Objectif :** Implémenter une bibliothèque audio paginée côté serveur avec Angular Signals et flux de contrôle natif (`@for`, `@empty`, `@if`).
* **Prompt principal :** « on commence le tp2 » / implémentation de la pagination serveur.
* **Fichiers modifiés :**
  - `frontend-starter/src/app/components/tracks-page/tracks-page.ts` : ajout du Signal `error`, gestion défensive de la pagination dans `go(page)`.
  - `frontend-starter/src/app/components/tracks-page/tracks-page.html` : boutons « Précédent » et « Suivant » désactivés aux bornes (`page() <= 1`, `page() >= pages()`) et pendant le chargement.
* **Vérifications :**
  - Chaque changement de page déclenche une requête `GET /api/tracks?page=X&limit=5`.
  - L'état vide (`@empty`) s'affiche uniquement si la bibliothèque est vide hors temps de chargement.

---

## Mission 3 — Analyse, Amélioration de l'Upload et de la Lecture Audio

* **Objectif :**
  - Valider le fichier côté client avant envoi (taille $\le 25$ Mo, types MIME audio).
  - Présenter les morceaux sous forme de cards responsives et accessibles avec métadonnées enrichies.
  - Implémenter la lecture audio authentifiée par `Blob` et `ObjectURL` avec libération mémoire rigoureuse.
  - Ajouter la suppression de morceaux (`DELETE /api/tracks/:id`).
* **Fichiers modifiés :**
  - `frontend-starter/src/app/shared/services/track.service.ts` : ajout de la méthode `delete(id)`.
  - `frontend-starter/src/app/components/tracks-page/tracks-page.ts` :
    - Contrôle de la taille maximale (25 Mo) et des formats autorisés (MPEG, WAV, OGG, M4A) dans `choose()`.
    - Signaux d'upload : `uploading`, `uploadError`, `uploadSuccess`.
    - Signaux de lecture : `currentTrack`, `audioUrl`, `audioLoading`, `audioError`.
    - Révocation de l'`ObjectURL` (`URL.revokeObjectURL`) au changement de piste et à la destruction du composant via `DestroyRef.onDestroy()`.
    - Méthode de suppression avec confirmation `deleteTrack(track)`.
    - Fonctions de formatage lisible pour la taille (`formatSize`), la date (`formatDate`) et le format (`formatMime`).
  - `frontend-starter/src/app/components/tracks-page/tracks-page.html` : refonte en cartes structurées avec badges, actions d'écoute/suppression, lecteur intégré et messages de retour.
  - `frontend-starter/src/app/components/tracks-page/tracks-page.css` : styles complets pour les cards, le lecteur, le badge de format et l'état actif.
* **Vérifications :**
  - `npm run build` : compilation Angular réussie (code 0).
  - Commits Git atomiques séparant la Mission 2 et la Mission 3.

---

## Réponses aux Questions d'Évaluation (TP2)

### 1. Localisation des étapes clés dans le code
* **Choix du fichier :** `TracksPageComponent.choose($event)` dans `tracks-page.ts`.
* **Construction du `FormData` :** `TrackService.upload(file, title)` dans `track.service.ts`.
* **Appel HTTP d'upload :** `this.http.post<Track>('/api/tracks', body)` dans `track.service.ts`.
* **Récupération du `Blob` :** `TrackService.audio(id)` avec l'option `{ responseType: 'blob' }`.
* **Création de l'`ObjectURL` :** `URL.createObjectURL(blob)` dans `TracksPageComponent.play()`.
* **Affectation au lecteur audio :** `this.audioUrl.set(url)` dans `tracks-page.ts`, lié par property binding à `<audio [src]="audioUrl()">` dans `tracks-page.html`.
* **Révocation de l'ancienne URL :** `this.revokeAudioUrl()` appelant `URL.revokeObjectURL(previous)` à chaque nouvelle lecture et lors du `destroyRef.onDestroy()`.

### 2. Pourquoi une URL directement placée dans `<audio src="...">` ne reçoit pas automatiquement le header JWT ?
Les éléments HTML multimédias natifs (`<audio>`, `<img>`, `<video>`) sont gérés directement par le sous-système de rendu du navigateur. Lorsqu'ils demandent une ressource via leur attribut `src`, ils n'utilisent pas le client HTTP d'Angular (`HttpClient`) et ne traversent donc **jamais** les intercepteurs Angular (`authInterceptor`). Par conséquent, aucun en-tête `Authorization: Bearer <token>` ne peut leur être injecté.
Pour sécuriser l'accès, l'application doit :
1. Télécharger les données binaires via `HttpClient` (qui injecte le JWT).
2. Récupérer la réponse sous forme de `Blob` binaire en mémoire.
3. Créer une URL interne au navigateur pointant sur ce Blob via `URL.createObjectURL(blob)`.
4. Donner cette URL locale temporaire au lecteur audio.

### 3. Pourquoi la validation frontend ne remplace jamais la validation backend ?
* **Rôle du frontend :** Améliore l'expérience utilisateur (*UX*) en donnant un retour immédiat sans attendre un aller-retour réseau et en évitant d'envoyer inutilement 25 Mo sur le réseau si le format est invalide.
* **Rôle du backend :** Assure la sécurité et l'intégrité du système. N'importe quel utilisateur ou attaquant peut contourner le code JavaScript d'Angular (via `curl`, Postman ou des outils d'inspection) pour envoyer directement des requêtes malveillantes. La validation côté serveur reste donc la seule garantie absolue.

### 4. Questions sur la mémoire, le buffering et le streaming audio
* **Le backend envoie-t-il le fichier entier en mémoire ou progressivement ?**
  Le backend utilise `res.sendFile(audioPath)` ([backend/src/app.js:394](file:///Users/eclipse/IdeaProjects/TechnosWeb_M1_INFO_2026_2027/backend/src/app.js#L394)). En interne, cette méthode Express s'appuie sur les streams Node.js (`fs.createReadStream`). Le fichier est donc lu depuis le disque dur et acheminé par fragments (*chunks*) vers la réponse HTTP sans charger l'intégralité du fichier audio dans la mémoire vive (RAM) du serveur Node.js.
* **Avec `HttpClient` et `responseType: "blob"`, quand le composant reçoit-il le fichier ?**
  Le composant reçoit le fichier dans le callback `next(blob)` **uniquement lorsque l'intégralité du fichier a été reçue** par le navigateur et assemblée en un objet `Blob` monolithique dans la mémoire RAM du client.
* **Si la bibliothèque contient 100 morceaux, les 100 fichiers audio sont-ils chargés en mémoire dès l'affichage de la liste ?**
  **Non.** Le chargement de la bibliothèque via `TrackService.list()` n'interroge que l'endpoint de pagination `GET /api/tracks?page=...&limit=5` qui ne renvoie que des métadonnées JSON (titre, taille, date, format) pour 5 éléments. Aucun fichier audio binaire n'est transféré tant que l'utilisateur ne clique pas sur le bouton « Écouter » d'un morceau précis.
* **Différence avec 100 éléments `<audio>` avec URL HTTP directe :**
  Si 100 balises `<audio>` étaient créées avec des URLs HTTP directes, le navigateur tenterait d'ouvrir de multiples connexions simultanées pour précharger (*preload/buffer*) les métadonnées et les premières secondes de chaque fichier audio, saturant la bande passante réseau et la mémoire du navigateur.
* **Pourquoi révoquer l'URL créée par `URL.createObjectURL` ?**
  Chaque appel à `URL.createObjectURL(blob)` crée un lien interne dans la table mémoire du navigateur empêchant le ramasse-miettes (*Garbage Collector*) de libérer les octets du `Blob`. Si l'on ne révoque pas ces URLs via `URL.revokeObjectURL()`, chaque morceau écouté reste définitivement en mémoire vive jusqu'à la fermeture de l'onglet, causant une fuite de mémoire (*memory leak*) importante.

---

# Rapport d'usage de l'IA - TP3

Ce document retrace les missions réalisées lors du TP3 (Fiabilisation et enrichissement du frontend) avec l'assistance de l'IA, conformément aux consignes de `SUJET_ETUDIANT_TP3.md`.

---

## Mission 5 — Suppression d'une Piste Sécurisée et Notifications

* **Objectif :**
  - Fiabiliser la suppression de morceaux via `DELETE /api/tracks/:id`.
  - Empêcher les doubles clics / requêtes concurrentes avec un état de suppression réactif.
  - Informer l'utilisateur par des messages contextuels avec le composant officiel Angular Material `MatSnackBar`.
  - Mettre à jour immédiatement la pagination et gérer le cas où la piste n'existe plus (HTTP 404) ou n'appartient pas à l'utilisateur.
* **Modifications apportées :**
  - `frontend-starter/src/main.ts` : ajout de `provideAnimationsAsync()` pour animer les composants Angular Material.
  - `frontend-starter/src/styles.css` : importation du thème Material `azure-blue.css` et classes personnalisées `--mat-snack-bar-button-color` pour `.snackbar-success` et `.snackbar-error`.
  - `frontend-starter/src/app/components/tracks-page/tracks-page.ts` :
    - Injection de `MatSnackBar`.
    - Ajout du Signal `deletingTrackId = signal<string | null>(null)`.
    - Méthode `deleteTrack()` : verrouillage anti-rebond, confirmation utilisateur, arrêt immédiat du lecteur audio si la piste en écoute est supprimée, affichage d'un SnackBar de succès ou d'erreur (avec gestion spécifique du 404 réactualisant la liste), et retour automatique à la page précédente si le dernier élément d'une page > 1 est supprimé.
  - `frontend-starter/src/app/components/tracks-page/tracks-page.html` :
    - Bouton suppression désactivé pendant toute opération (`deletingTrackId() !== null`).
    - Indicateur visuel `⏳` sur la piste en cours de suppression.
* **Vérifications :**
  - Suppression confirmée : retour HTTP 204, notification SnackBar verte, rafraîchissement automatique de la liste.
  - Cas d'erreur simulé (404) : notification SnackBar rouge et rechargement de la bibliothèque.

---

## Mission 6 — Progression de l'Upload en Temps Réel

* **Objectif :**
  - Remplacer l'indicateur binaire d'upload par un suivi continu de progression (0 à 100%).
  - Distinguer les 4 états réglementaires : absence d'envoi, envoi en cours avec pourcentage, succès, échec.
  - Verrouiller tous les contrôles (champ titre, input fichier, bouton d'envoi) pendant le transfert.
* **Modifications apportées :**
  - `frontend-starter/src/app/shared/services/track.service.ts` :
    - Méthode `upload(file, title)` configurée avec `{ reportProgress: true, observe: 'events' }` renvoyant un `Observable<HttpEvent<Track>>`.
  - `frontend-starter/src/app/components/tracks-page/tracks-page.ts` :
    - Ajout du Signal `uploadProgress = signal<number | null>(null)`.
    - Traitement des événements `HttpEventType.UploadProgress` (calcul du pourcentage `Math.round(100 * loaded / total)`) et `HttpEventType.Response` (finalisation, reset du formulaire, SnackBar de succès).
  - `frontend-starter/src/app/components/tracks-page/tracks-page.html` :
    - Bloc visuel `@if (uploading())` avec barre de progression `<div class="progress-bar">` dynamique et libellé de pourcentage.
    - Désactivation des entrées `[disabled]="uploading()"`.
  - `frontend-starter/src/app/components/tracks-page/tracks-page.css` :
    - Styles de la barre de progression dégradée verte avec transition fluide CSS.
* **Vérifications :**
  - Les contrôles sont rigoureusement bloqués pendant le transfert.
  - Le pourcentage évolue de 0% à 100% avant la réponse JSON finale 201.

---

## Mission 7 — Tests Automatisés (Frontend & Backend)

### 1. Tests Frontend (Vitest & Angular Testbed)
Une suite complète de **10 tests unitaires** a été mise en place avec `HttpTestingController` sans aucune dépendance envers un backend ou MongoDB :
* `frontend-starter/src/app/shared/services/auth.service.spec.ts` (2 tests) :
  - Vérification de l'appel `POST /api/auth/login` avec les champs JSON attendus et mise à jour des Signals `token`, `currentUser` et `isLoggedIn`.
  - Vérification du nettoyage du `localStorage` et des Signals lors de `logout()`.
* `frontend-starter/src/app/shared/services/track.service.spec.ts` (3 tests) :
  - Vérification de l'appel `GET /api/tracks` avec passage des paramètres d'URL `page` et `limit`.
  - Vérification de l'appel `DELETE /api/tracks/:id`.
  - Vérification de l'upload multipart `POST /api/tracks` avec `reportProgress: true` et envoi de l'objet `FormData`.
* `frontend-starter/src/app/shared/guards/auth.guard.spec.ts` (2 tests) :
  - Autorisation de navigation si un token valide existe.
  - Redirection automatique (`UrlTree` vers `/login`) si l'utilisateur n'est pas authentifié.
* `frontend-starter/src/app/shared/interceptors/auth.interceptor.spec.ts` (3 tests) :
  - Ajout de l'en-tête `Authorization: Bearer <token>` sur les requêtes sortantes.
  - Absence d'en-tête `Authorization` si aucun token n'est stocké.
  - Interception des erreurs `401 Unauthorized` sur route protégée avec déclenchement de `authService.logout()` et redirection vers `/login`.

**Résultat d'exécution :** `10 passed (10)` en 290 ms.

### 2. Tests Backend (`backend/test/api.test.js`)
Enrichissement de la suite de tests Node.js native (`node --test`) avec **5 nouveaux tests de sécurité et de contrat** :
* Rejet avec code `401` pour une requête protégée sans en-tête `Authorization`.
* Rejet avec code `401` pour une requête avec un jeton JWT malformé ou corrompu.
* Rejet avec code `401` pour un upload `/api/tracks` sans token.
* Rejet avec code `400` (« Fichier audio requis ») pour un upload sans fichier.
* Rejet avec code `400` (« Format audio non accepté ») pour un upload d'un fichier text/plain.

**Résultat d'exécution :** `7 passed (7)` en 155 ms sans dépendance à MongoDB.

### 3. Rapport des tests : résultats attendus et observés

Dernière exécution le 30/11/2026, avec `npm test` dans `frontend-starter/` (Vitest) et `npm test` dans `backend/` (`node --test`).

#### Frontend : 10 tests, 10 réussis (282 ms)

| # | Fichier | Scénario testé | Résultat attendu | Résultat observé |
|---|---------|----------------|------------------|------------------|
| F1 | `auth.service.spec.ts` | `login()` avec des identifiants valides | `POST /api/auth/login` avec le corps `{ email, password }`. Après la réponse, `token()`, `currentUser()` et `isLoggedIn()` sont à jour et le token est enregistré dans `localStorage` (`gpc_token`). | ✅ Réussi : méthode et corps conformes, Signals mis à jour (`isLoggedIn() === true`), token présent dans `localStorage`. |
| F2 | `auth.service.spec.ts` | `logout()` avec une session ouverte | `token()` et `currentUser()` à `null`, `isLoggedIn()` à `false`, et `gpc_token`/`gpc_user` supprimés de `localStorage`. | ✅ Réussi : Signals remis à zéro et `localStorage` vidé. |
| F3 | `track.service.spec.ts` | `list(2, 5)` | Un seul `GET /api/tracks?page=2&limit=5`, avec les paramètres `page=2` et `limit=5`. La réponse paginée est transmise telle quelle. | ✅ Réussi : URL, méthode et paramètres conformes, `Page<Track>` reçu avec `page === 2`. |
| F4 | `track.service.spec.ts` | `delete('track-to-remove-99')` | Un seul `DELETE /api/tracks/track-to-remove-99`, et une réponse `204 No Content` acceptée. | ✅ Réussi : méthode `DELETE` sur la bonne URL, pas d'erreur sur la réponse 204. |
| F5 | `track.service.spec.ts` | `upload(file, 'Mon Solo Rock')` | `POST /api/tracks` avec `reportProgress: true` et un `FormData` qui contient `title` et `audio`. | ✅ Réussi : `reportProgress === true`, corps de type `FormData`, `title` = « Mon Solo Rock », champ `audio` présent. |
| F6 | `auth.guard.spec.ts` | Navigation avec un token présent | Le guard retourne `true` et la navigation est autorisée. | ✅ Réussi : valeur `true` retournée. |
| F7 | `auth.guard.spec.ts` | Navigation sans token | Le guard retourne un `UrlTree` vers `/login`. | ✅ Réussi : `UrlTree` dont `toString()` vaut `/login`. |
| F8 | `auth.interceptor.spec.ts` | Requête HTTP avec un token présent | L'en-tête `Authorization: Bearer mon-super-jwt` est ajouté à la requête sortante. | ✅ Réussi : en-tête présent avec la bonne valeur. |
| F9 | `auth.interceptor.spec.ts` | Requête HTTP sans token | Aucun en-tête `Authorization` n'est ajouté. | ✅ Réussi : `headers.has('Authorization') === false`. |
| F10 | `auth.interceptor.spec.ts` | Réponse `401` sur `/api/users/me` | L'erreur 401 remonte à l'appelant, `authService.logout()` est appelé et le routeur redirige vers `/login`. | ✅ Réussi : `logout` appelé et `navigateByUrl('/login')` déclenché. |

#### Backend : 7 tests, 7 réussis (158 ms, sans MongoDB)

| # | Scénario testé | Résultat attendu | Résultat observé |
|---|----------------|------------------|------------------|
| B1 | `GET /api/health` (test existant) | `200` avec `{ status: "ok" }`, sans connexion à MongoDB. | ✅ Réussi : statut 200, `status === "ok"`. |
| B2 | Schémas Mongoose `User` et `Track` (test existant) | Email mis en minuscules, `Track` valide, `ownerId` référence `User`. | ✅ Réussi : `test@example.com`, titre « Blues », `ref === "User"`. |
| B3 | `GET /api/users/me` sans en-tête `Authorization` | `401` avec « Authentification requise ». | ✅ Réussi : 401 et message conforme. |
| B4 | `GET /api/users/me` avec un JWT corrompu | `401` avec « Jeton invalide ou expiré ». | ✅ Réussi : 401 et message conforme. |
| B5 | `POST /api/tracks` sans token | `401`, l'upload est refusé avant tout traitement du fichier. | ✅ Réussi : statut 401. |
| B6 | `POST /api/tracks` avec un token valide mais sans fichier | `400` avec « Fichier audio requis ». | ✅ Réussi : 400 et message conforme. |
| B7 | `POST /api/tracks` avec un fichier `text/plain` | `400` avec « Format audio non accepté ». | ✅ Réussi : 400 et message conforme. |

**Bilan :** 17 tests, 17 réussis, 0 échec. Tous les résultats observés correspondent aux résultats attendus.

---

## Réponses aux Questions de Restitution Orale (TP3)

### 1. Pourquoi la suppression passe-t-elle par un service ?
La suppression passe par `TrackService` pour respecter le principe de **séparation des responsabilités** (*Separation of Concerns*) :
* Le composant (`TracksPageComponent`) ne doit gérer que l'interface utilisateur, la réactivité et les interactions visuelles.
* Le service centralise les détails techniques du protocole HTTP (URL de l'API, méthode `DELETE`, format des réponses).
* Cela permet également de **tester** le composant et le service isolément sans dupliquer de code.

### 2. Comment le backend protège-t-il la suppression ?
La protection s'opère en deux couches distinctes dans `backend/src/app.js` :
1. **Couche d'authentification :** Le middleware `auth` vérifie la validité cryptographique et la date d'expiration du JWT transmis dans l'en-tête `Authorization: Bearer <token>` et injecte l'identifiant de l'utilisateur dans `req.auth.sub`.
2. **Couche d'autorisation et propriété :** La requête Mongoose applique un double filtre strict :
   `Track.findOneAndDelete({ _id: req.params.id, ownerId: req.auth.sub })`.
   Si un utilisateur tente de supprimer une piste qui ne lui appartient pas (ou inexistante), aucune ligne n'est supprimée et le serveur renvoie une erreur `404 Piste inconnue`.

### 3. Comment Angular calcule-t-il le pourcentage d'upload ?
Dans `TracksPageComponent.upload()`, l'Observable de `HttpClient` configuré avec `{ reportProgress: true, observe: 'events' }` émet des événements de type `HttpEventType.UploadProgress`.
Angular extrait :
* `event.loaded` : nombre d'octets déjà envoyés au serveur ;
* `event.total` : taille totale du fichier en octets.
Le pourcentage est calculé avec la formule :
$$\text{pourcentage} = \text{Math.round}\left(\frac{100 \times \text{event.loaded}}{\text{event.total}}\right)$$

### 4. Pourquoi les tests HTTP n'ont-ils pas besoin de MongoDB ?
Les tests HTTP frontend s'exécutent avec `HttpTestingController` (`@angular/common/http/testing`). Ce module intercepte les requêtes réseau émises par `HttpClient` directement en mémoire vive du navigateur/Node.js et permet au testeur de simuler (*mocker*) les réponses du serveur (via `req.flush()`) ou les erreurs (via `req.error()`). Le réseau physique n'est jamais sollicité, ce qui garantit des tests ultra-rapides, déterministes et indépendants de l'infrastructure de base de données.

### 5. Que vérifie un test d'intercepteur ou de guard ?
* **Un test de Guard (`authGuard`) :** Vérifie la décision d'accès à une route en fonction de l'état applicatif. Il confirme qu'un booléen `true` est renvoyé si l'utilisateur est authentifié, ou qu'un arbre de redirection (`UrlTree('/login')`) est produit dans le cas contraire.
* **Un test d'Intercepteur (`authInterceptor`) :** Vérifie la transformation des requêtes HTTP sortantes (clonage et injection de l'en-tête `Authorization: Bearer`) ainsi que la capture globale des erreurs réseau (détection du code 401 pour forcer la déconnexion et la redirection).

### 6. Quelle différence existe-t-il entre un test unitaire et un test d'intégration ?
* **Test unitaire :** Isole la plus petite unité de code possible (une fonction, une méthode de service, un guard) en remplaçant toutes ses dépendances externes par des doublures (*mocks* ou *spies*).
* **Test d'intégration :** Vérifie la collaboration entre plusieurs modules ou couches logicielles (par exemple, un composant avec son template et son service réel, ou l'API Express connectée à sa base MongoDB réelle).

### 7. Pourquoi un upload avec progression ne se traite-t-il pas comme une requête HTTP émettant uniquement une réponse finale ?
Une requête HTTP classique renvoie une réponse unique : l'Observable Angular émet **une seule valeur** (le corps JSON de la réponse) puis se termine (`complete`).
À l'inverse, avec `reportProgress: true` et `observe: 'events'`, le flux réseau émet **de multiples valeurs séquentielles** au fil du temps :
1. `HttpEventType.Sent` au départ de la requête.
2. Une série de `HttpEventType.UploadProgress` à chaque paquet d'octets transféré.
3. `HttpEventType.Response` uniquement à la fin du transfert lorsque le serveur a validé et répondu.
L'application doit donc réagir à chaque émission intermédiaire pour mettre à jour la jauge graphique avant de traiter le résultat final.

### 8. Pourquoi le guard Angular et l'interface ne suffisent-ils pas à sécuriser la suppression ?
Le code frontend (guard Angular, masquage de boutons, validation de formulaires) s'exécute sur la machine de l'utilisateur. N'importe quel client peut être inspecté, contourné ou court-circuité (via les DevTools, une console JavaScript, ou des outils comme `curl` et Postman).
Seul le **backend** fait autorité : c'est lui qui contrôle cryptographiquement la signature du token JWT et refuse l'opération si le document en base de données n'appartient pas au demandeur.




---

# Rapport d'usage de l'IA - Projet libre : lecteur audio à effets

Le plan complet du projet se trouve dans `PLAN_PROJET_LECTEUR.md`. Chaque fonctionnalité est réalisée en deux temps : un sous-agent l'implémente, puis un second sous-agent écrit les tests et vérifie le résultat. Claude relit ensuite le code et relance les tests et le build avant le commit.

## Méthode de travail avec l'IA (projet)

* **Assistant et mode :** Claude Code dans l'application de bureau Claude (onglet Code), avec le modèle Claude Opus. L'assistant lit et modifie les fichiers du dépôt, lance les commandes (`npx ng test`, `npx ng build`, `git`), et pilote un navigateur intégré pour vérifier l'application sur `http://localhost:4300`.
* **Sous-agents :** pour chaque fonctionnalité, deux sous-agents, à la demande explicite de l'étudiant :
  1. un sous-agent d'**implémentation**, lancé avec un effort de réflexion faible (« sans réfléchir ») ;
  2. un sous-agent de **test adverse**, qui écrit des tests `*.spec.ts` contre le code produit sans le corriger. Chaque défaut trouvé est gardé sous la forme d'un test `it.fails("DÉFAUT : …")`, qui échoue tant que le défaut existe.
* **Après les sous-agents :** l'assistant relit le code, corrige les défauts, transforme les tests « DÉFAUT » en tests « non-régression », relance toute la suite et le build, puis vérifie dans le navigateur.
* **Règles imposées à l'assistant** (fichiers `CLAUDE.md`, `AGENTS.md`, `best-practices.md`) :
  - ne jamais modifier `backend/` ni le contrat `API_CONTRACT.md` ;
  - Angular 22 standalone, `inject()`, signals, `@if` et `@for` ;
  - aucune bibliothèque audio, uniquement les API natives (Web Audio, AudioWorklet, OfflineAudioContext, Media Session, IndexedDB, WebGL2) ;
  - commit seulement après l'accord de l'étudiant, une fonctionnalité à la fois.
* **Prompts de l'étudiant** (formulations réelles, dans l'ordre) :

| Étape | Prompt |
|---|---|
| Lancement du projet | « le prof nous a donné le champ libre pour faire un projet au dessus de celui là, son domaine du web c'est la musique en utilisant les api natives du web pour le son […] moi je voudrais faire un lecteur mp3 du genre spotify mais avec des effets de tout genre, je veux que tu me proposes des choses » |
| Méthode | « propose d'abord un plan complet que tu vas enregistrer dans le depot. et pour chaque fonctionnalité que tu ajoutes crée 2 sous agents: 1 qui implement la fonctionnalité sans reflechir et 1 autre qui teste la fonctionnalité » |
| F0 à F9 | « Oui, lance F0 », puis « Oui, commit + F1 », « Commite et enchaîne »… jusqu'à « Oui, commit + F9 » |
| Refonte de l'interface | « avant de passer aux fonctionnalités suivantes, je veux qu'on parle de la ui », puis le choix « Studio sombre » |
| Visuels | « je veux que tu me rajoutes des visuels milkdrops » |
| F10 à F15 | « Oui, lance F10 », « Oui, lance F11 », le choix « IndexedDB (navigateur) » pour le stockage, « Oui, lance F14 »… |
| Refonte UX | « je veux qu'on se concentre sur l'ui et l'ux je veux qu'on ameliore beaucoup propose moi quelque chose », puis « J'ai des retouches » |
| Profil | « ameliore la partie mon profil » |
| F16 à F19 | « Lance F18 », « Lance F17 », « lance F19 », « c'est quoi F16 », « Lance F16 » |
| Déploiement | « comment deployer le projet », « je peux pas deployer sur vercel ? », « on va deployer d'abord le frontend », « on déploie l'API maintenant », puis deux captures d'écran d'erreurs (Railway, puis 405 sur Vercel) |
| Commit | « Commit + push » ou « Oui, commit + … » avant chaque commit |

* **Propositions refusées ou écartées :**
  - **Ajouter des musiques à partir d'un lien YouTube** (demande de l'étudiant) : l'assistant l'a déconseillé, pour trois raisons.
    - Les conditions d'utilisation de YouTube interdisent d'extraire l'audio, et les morceaux sont protégés par le droit d'auteur.
    - Le navigateur n'a pas accès au flux audio de YouTube.
    - Il aurait fallu modifier le backend, ce qui est interdit.

    L'assistant a proposé une alternative légale : intégrer le lecteur YouTube officiel, mais sans les effets. L'étudiant a choisi de passer à F19.
  - **Déployer l'API sur Vercel** : écarté. Les fonctions serverless limitent les requêtes à 4,5 Mo et n'ont pas de disque persistant pour les MP3. L'API est hébergée sur Railway (voir « Déploiement »).
  - **Fermer le serveur `ng serve` de l'étudiant** (`kill`) : refusé par le système d'autorisations de l'assistant. L'étudiant a relancé le serveur lui-même.

## F0 — Préparation et outillage de test

* **Objectif :** préparer le dépôt pour le travail sur l'audio, et pouvoir tester la Web Audio API sous jsdom, qui ne la fournit pas.
* **Modifications apportées :**
  - `frontend-starter/package.json` : `@angular/animations` passe de `^20.1.8` à `^22.1.0` pour être aligné sur le reste d'Angular (la version installée est 22.1.4).
  - `.gitignore` : ajout de `.DS_Store` et de `backend/data/` (les fichiers audio téléversés).
  - `frontend-starter/src/app/testing/fake-audio-context.ts` : une fausse Web Audio API. Les nœuds gardent la liste de leurs connexions, les `AudioParam` enregistrent les appels d'automation, et `installFakeAudioContext()` installe le faux contexte puis permet de restaurer l'état précédent.
* **Vérifications :**
  - `fake-audio-context.spec.ts` : 42 tests (valeurs par défaut des nœuds, connexions, automation, analyseur, buffers, scénario source → gain → analyser → destination).
  - Frontend : 52 tests sur 52 réussis. Backend : 7 sur 7 réussis. `ng build` réussit.

## F1 — Moteur audio (`AudioEngineService`)

* **Objectif :** créer le graphe Web Audio sur lequel s'appuieront tout le lecteur et tous les effets.
* **Modifications apportées :**
  - `frontend-starter/src/app/shared/audio/effects/effect.ts` : l'interface `AudioEffect` (`id`, `name`, `input`, `output`, `dispose()`) et le type `AudioEffectFactory`, qui fabrique un effet dans un contexte donné.
  - `frontend-starter/src/app/shared/audio/audio-engine.service.ts` : le graphe deck A/B → gains de deck → `inputBus` → effets → `masterGain` → `AnalyserNode` → `destination`.
    - L'`AudioContext` n'est créé qu'au premier `ensureStarted()`, à cause de la politique d'autoplay des navigateurs.
    - Les signals `state`, `volume` et `effects` exposent l'état du moteur. `setEffects()` recâble la chaîne, et `setVolume()` est borné entre 0 et 1.
  - Les dossiers `audio/` et `testing/` ont été déplacés sous `src/app/shared/`, comme l'exige `AGENTS.md`.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - Après `close()`, les effets de l'ancien contexte étaient reliés au nouveau contexte. Un vrai navigateur lève alors `InvalidAccessError`, et le son reste coupé.
  - Un `close()` qui se chevauche avec un `ensureStarted()` pouvait faire afficher l'état « fermé » alors que le contexte tournait.
  - `suspend()` après `close()` faisait repasser l'état de « closed » à « idle ».
  - Deux protections ajoutées en plus : un même effet présent deux fois n'est gardé qu'une fois, et le contexte est refermé si la construction du graphe échoue.
* **Vérifications :** `audio-engine.service.spec.ts` contient 38 tests. Frontend : 87 tests sur 87 réussis, et `ng build` réussit.

## F2 — File d'attente et barre de lecture fixe

* **Objectif :** remplacer le lecteur `<audio controls>` de la page des pistes par un vrai lecteur, avec une file d'attente, qui continue de jouer quand on change de page.
* **Modifications apportées :**
  - `shared/services/player.service.ts` : la file d'attente et l'état de lecture sous forme de signals.
    - Méthodes `playTrack`, `playQueue`, `enqueue`, `removeFromQueue`, `next`, `previous`, `seek`, ainsi que le mode aléatoire et la répétition (aucune, toute la file, un seul morceau).
    - Le Blob est chargé avec `TrackService.audio()`, puis l'ancienne `ObjectURL` est révoquée.
    - Un compteur de requêtes fait ignorer les réponses obsolètes, et la requête précédente est annulée.
    - Les écouteurs sont reposés si le moteur remplace l'élément audio.
  - `components/player-bar/` : la barre fixe en bas de l'écran (lecture, position, volume relié au moteur, aléatoire, répétition) avec `formatTime()`. Elle est accessible au clavier et pour les lecteurs d'écran (`aria-label`, `aria-pressed`, `aria-valuetext`, `role="alert"`).
  - `components/app/` : la barre s'affiche quand l'utilisateur est connecté, et la déconnexion vide la file.
  - `components/tracks-page/` : boutons « Lire » et « Ajouter à la file », piste en cours signalée par `aria-current`, et la suppression retire la piste de la file.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - Pendant le chargement du morceau suivant, l'ancien continuait de jouer. S'il se terminait à ce moment-là, le lecteur sautait un morceau.
  - En mode aléatoire sans piste sélectionnée, la dernière piste n'était jamais tirée.
  - Corrections en plus : les requêtes obsolètes sont annulées, et l'erreur est effacée lors d'un arrêt.
* **Vérifications :** 72 tests ajoutés (service, `formatTime`, barre, AppComponent, page des pistes). Frontend : 159 tests sur 159 réussis, et `ng build` réussit.

## F3 — Raccourcis clavier et Media Session API

* **Objectif :** piloter le lecteur au clavier et l'intégrer au système d'exploitation (écran de verrouillage, touches multimédia).
* **Modifications apportées :**
  - `shared/services/keyboard-shortcuts.service.ts` : un seul écouteur `keydown` sur `document`.
    - Espace pour lecture et pause, ←/→ pour reculer ou avancer de 5 s, ↑/↓ pour le volume, N/P pour suivant et précédent.
    - `preventDefault()` n'est appelé que si la touche est traitée.
    - Les raccourcis sont ignorés dans les champs de saisie, avec Ctrl/Cmd/Alt, sur les éléments que la touche Espace active nativement (bouton, lien, `<summary>`, rôles ARIA) et pour les flèches sur les curseurs ARIA.
  - `shared/services/media-session.service.ts` : enregistrement des actions avec `navigator.mediaSession.setActionHandler` (play, pause, nexttrack, previoustrack, seekto, seekbackward, seekforward), `MediaMetadata`, `playbackState` et `setPositionState`, mis à jour par des `effect()`. Le service ne fait rien si l'API est absente.
  - `components/app/app.ts` instancie les deux services, et la barre de lecture affiche une aide « Raccourcis ».
* **Défauts trouvés par le sous-agent de test, puis corrigés :** la touche Espace lançait la lecture au lieu d'ouvrir l'aide (`<summary>`) ou d'activer un élément `role="button"`.
* **Vérifications :** 68 tests ajoutés. Frontend : 227 tests sur 227 réussis, et `ng build` réussit.

## F4 — Égaliseur 10 bandes

* **Objectif :** premier effet audio réel, un égaliseur graphique construit avec des `BiquadFilterNode`.
* **Modifications apportées :**
  - `shared/audio/effects/equalizer-bands.ts` : les 10 bandes (31 Hz en `lowshelf`, de 62 Hz à 8 kHz en `peaking` avec Q = 1,41, 16 kHz en `highshelf`), les 5 presets (Plat, Basses +, Voix, Rock, Électro) et `clampDb()` qui borne les valeurs à ±12 dB.
  - `shared/audio/effects/equalizer.effect.ts` : `EqualizerEffect`, qui chaîne input → 10 filtres → output, avec un mode désactivé (bypass) qui conserve les réglages, et `dispose()`.
  - `shared/audio/equalizer.service.ts` : les réglages sous forme de signals, sauvegardés et validés dans `localStorage`. Le service branche l'égaliseur sur le moteur à chaque nouveau contexte audio, ce que F6 remplacera par le pédalier.
  - `shared/audio/audio-engine.service.ts` : nouveau signal `generation`, incrémenté à chaque création d'un `AudioContext`.
  - `components/equalizer-panel/` : 10 curseurs verticaux accessibles (label, `aria-valuetext`, `aria-orientation`), le choix du preset, la réinitialisation et l'activation.
  - `components/effects-page/` et la route `/effects`, protégée par `authGuard`, avec son lien « Effets » dans la navigation.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - Un preset sauvegardé portant le nom d'une propriété héritée d'`Object` (par exemple `toString`) était accepté. La vérification utilise maintenant `Object.hasOwn`.
  - Un redémarrage du moteur pendant sa fermeture laissait le nouveau contexte sans égaliseur, car l'état restait `running`. Le signal `generation` corrige ce cas.
* **Vérifications :** 62 tests ajoutés. Frontend : 289 tests sur 289 réussis, et `ng build` réussit.

## F5 — Visualiseur (spectre, oscilloscope, vu-mètre)

* **Objectif :** rendre le son visible en temps réel à partir de l'`AnalyserNode` du moteur.
* **Modifications apportées :**
  - `shared/audio/visualizer-math.ts` : des fonctions pures.
    - `computeBars()` regroupe les bins FFT en 48 barres sur une échelle logarithmique de 20 Hz à 20 kHz.
    - `computeRms()`, `rmsToDb()` (plancher à −60 dB) et `dbToMeter()` alimentent le vu-mètre.
  - `shared/audio/visualizer-renderer.ts` : le dessin sur Canvas 2D (`drawSpectrum`, `drawOscilloscope`, `drawIdle`).
  - `components/visualizer/` : un canvas accessible (`role="img"` et `aria-label` selon le mode), le choix entre spectre et oscilloscope, et un `<meter>` avec `aria-valuetext` en dB.
    - La boucle `requestAnimationFrame` ne tourne que pendant la lecture, et jamais en double.
    - Les tampons `Uint8Array` sont réutilisés d'une image à l'autre, et le canvas suit la taille affichée grâce à `ResizeObserver` et `devicePixelRatio`.
    - Le rafraîchissement est limité à ~4 images/s avec `prefers-reduced-motion`.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - `computeBars()` produisait des `NaN` avec une fréquence minimale de 0 Hz. La fonction vérifie maintenant ses bornes.
  - Le signal du vu-mètre était modifié à chaque image (60 Hz), ce qui relançait la détection de changements d'Angular à ce rythme. Il est maintenant limité à 10 Hz, et à 4 Hz avec `prefers-reduced-motion`.
* **Vérifications :** 53 tests ajoutés. Frontend : 342 tests sur 342 réussis, et `ng build` réussit.

## F6 — Pédalier d'effets (compresseur, écho, distorsion)

* **Objectif :** une chaîne d'effets que l'utilisateur peut composer, régler et réordonner, avec l'égaliseur en tête.
* **Modifications apportées :**
  - `shared/audio/effects/mixable-effect.ts` : une classe abstraite commune à ces effets.
    - Le signal d'entrée passe à la fois par un chemin sans traitement (dry) et par un chemin traité (wet). Les deux sont mélangés à puissance constante : dry = cos(m·π/2), wet = sin(m·π/2).
    - En mode désactivé (bypass), les réglages sont conservés. Les paramètres sont bornés (`clampParam`) et `dispose()` libère tous les nœuds.
  - `compressor.effect.ts` : `DynamicsCompressorNode` suivi d'un gain de rattrapage.
  - `delay.effect.ts` : `DelayNode` avec une boucle de rétroaction delay → passe-bas → gain. La rétroaction est plafonnée à 0,95 pour ne jamais diverger.
  - `distortion.effect.ts` : `WaveShaperNode` en suréchantillonnage `4x`, avec une courbe `makeDistortionCurve()` (fonction impaire bornée dans [−1, 1]), puis un passe-bas et un niveau de sortie.
  - `effect-registry.ts` : un registre des effets (fabrique, paramètres, mix par défaut).
  - `shared/audio/effects-rack.service.ts` : jusqu'à 8 effets, sauvegardés et validés dans `localStorage`.
    - La chaîne du moteur est assemblée dans l'ordre égaliseur → effets.
    - Un réglage modifie l'instance existante sans recâbler le graphe. Toutes les instances sont recréées à chaque nouveau contexte audio.
  - `equalizer.service.ts` n'appelle plus `setEffects` et expose son effet sous forme de signal. Le pédalier est instancié au démarrage de l'application, pour que les réglages sauvegardés s'appliquent sans visiter la page Effets.
  - `components/effect-slot/` et `components/effects-rack/` : glisser-déposer avec le CDK, boutons Monter/Descendre comme alternative au clavier, et une limite de 8 effets annoncée aux lecteurs d'écran.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - `getParam()` renvoyait une fonction pour une clé héritée d'`Object`, comme `toString`.
  - Le focus était perdu quand le bouton Monter ou Descendre se désactivait en bout de liste. Le focus passe maintenant sur le bouton opposé, et le nouvel ordre est annoncé avec `aria-live`.
* **Vérifications :** 121 tests ajoutés, et les tests de l'égaliseur ont été adaptés à la nouvelle conception. Frontend : 463 tests sur 463 réussis, et `ng build` réussit.

## F7 — Réverbération par convolution et presets d'effet

* **Objectif :** ajouter une réverbération réaliste sans aucun fichier audio externe, et un mécanisme de presets réutilisable par tous les effets.
* **Modifications apportées :**
  - `shared/audio/effects/impulse-response.ts` : génération en JS pur d'une réponse impulsionnelle. Elle commence par un silence (le pré-délai), suivi d'un bruit blanc dont l'enveloppe décroît selon (1 − t/durée)^décroissance, avec des tirages distincts par canal pour décorréler la stéréo.
  - `shared/audio/effects/reverb.effect.ts` : un `ConvolverNode` suivi d'un passe-bas de tonalité. La réponse est régénérée 150 ms après le dernier réglage, avec un seul minuteur à la fois ; `regenerateNow()` force le calcul et `dispose()` annule le minuteur.
  - `effect-registry.ts` : un champ `presets` générique. La réverbération propose Petite pièce, Salle, Cathédrale et Plate, et la fabrique accepte des paramètres initiaux.
  - `effects-rack.service.ts` : `applyPreset()` applique les paramètres bornés à l'instance existante, sans recâbler le graphe et en une seule écriture `localStorage`. La fiche d'effet propose un menu « Préréglage » accessible.
  - `mixable-effect.ts` : un paramètre inchangé n'entraîne plus aucun recalcul.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - Une réverbération restaurée était d'abord calculée avec les valeurs par défaut, puis recalculée 150 ms plus tard. Elle est maintenant créée directement avec ses réglages.
  - Un recalcul programmé pouvait encore s'exécuter après la fermeture du contexte audio.
  - `channels: NaN` produisait une réponse sans aucun canal.
* **Vérifications :** 82 tests ajoutés et 4 tests existants adaptés à l'ajout d'un 4e effet. Frontend : 545 tests sur 545 réussis, et `ng build` réussit.

## F8 — Effets de modulation (chorus, flanger, phaser, trémolo)

* **Objectif :** ajouter les effets fondés sur un oscillateur basse fréquence (LFO) qui fait varier un `AudioParam` dans le temps.
* **Modifications apportées :**
  - `shared/audio/effects/lfo.ts` : la classe `Lfo`, un `OscillatorNode` suivi d'un `GainNode` (profondeur). Son signal s'ajoute à la valeur de base du paramètre ciblé. L'oscillateur est démarré à la construction et arrêté par `dispose()`.
  - `chorus.effect.ts` : un `DelayNode` de 10 à 50 ms dont le retard est modulé.
  - `flanger.effect.ts` : un retard très court modulé, avec une boucle de rétroaction delay → gain → delay.
  - `phaser.effect.ts` : 6 filtres `allpass` en série, modulés ensemble, avec une rétroaction qui passe par un `DelayNode`.
  - `tremolo.effect.ts` : un gain qui oscille entre 1 − profondeur et 1.
  - Pour le chorus, le flanger et le phaser, la profondeur effective est bornée pour que le retard ou la fréquence ne deviennent jamais négatifs.
  - `effect-registry.ts` : 8 effets au total, avec 2 presets par effet de modulation.
* **Limite de la Web Audio API, signalée par le sous-agent de test puis prise en compte :** un `DelayNode` placé dans un cycle ne descend pas sous un bloc de rendu (128 échantillons, ≈ 2,9 ms). La plage de retard du flanger passe donc à 3–12 ms, et la profondeur effective est calculée pour que le retard instantané reste au-dessus de cette limite, qui dépend de la fréquence d'échantillonnage.
* **Vérifications :** 85 tests ajoutés, dont la topologie réelle (LFO branché sur le bon paramètre, boucles qui contiennent un `DelayNode`) et les combinaisons extrêmes de réglages. Frontend : 636 tests sur 636 réussis, et `ng build` réussit.

## F9 — Spatialisation : balance et son « 8D »

* **Objectif :** placer le son dans l'espace, avec une balance stéréo et une source qui tourne autour de l'auditeur grâce au rendu binaural HRTF.
* **Modifications apportées :**
  - `shared/audio/effects/balance.effect.ts` : un `StereoPannerNode` (pan de −1 à 1).
  - `shared/audio/effects/orbit.effect.ts` : effet « Son 8D ».
    - Un `PannerNode` en `HRTF`, avec distanceModel `inverse` et refDistance égale au rayon, pour un volume constant sur le cercle.
    - Un LFO sinus (profondeur = rayon) pilote `positionX`, et un LFO cosinus (profondeur = −rayon) pilote `positionZ`. La source part de devant l'auditeur et tourne vers la droite.
    - Solution de repli pour les anciens Safari, sans `positionX` : un minuteur de 50 ms appelle `setPosition()`.
  - `shared/audio/effects/orbit.ts` : `orbitPosition()`, la fonction pure de référence pour la position sur le cercle.
  - `lfo.ts` : forme `cosine`, obtenue avec `createPeriodicWave`. La fausse Web Audio API gagne `createPeriodicWave`/`setPeriodicWave` et les propriétés de distance du panner.
  - Le registre compte 10 effets, avec les presets Lent et Tournis, et une note « Écoutez au casque » s'affiche dans la fiche de l'effet.
* **Défaut trouvé par le sous-agent de test, puis corrigé :** en mode repli, changer la vitesse faisait sauter la source, car l'angle était recalculé sur tout le temps écoulé. Le nombre de tours est maintenant cumulé à chaque pas, et la rotation se fige pendant que le contexte est suspendu.
* **Vérifications :** 95 tests ajoutés. Frontend : 721 tests sur 721 réussis, et `ng build` réussit.

## Refonte UI — maquette et UI1 (thème sombre, icônes, coque)

* **Démarche :** l'interface a été passée en revue dans le navigateur. Elle gardait l'identité du TP (vert clair, « Backing tracks »), une page Effets en longue colonne et des contrôles natifs sans style. Une maquette « studio sombre » a ensuite été proposée puis validée : bibliothèque, vue « En cours de lecture » avec panneau FX, et Studio avec pédales à potentiomètres. Le plan découpe la refonte en 4 étapes (UI1 à UI4).
* **Modifications apportées (UI1) :**
  - `src/styles.css` : des variables CSS (couleurs, rayons, espacements, polices), `color-scheme: dark` et des variantes de boutons.
    - Un focus visible ambre partout, `.sr-only` et le respect de `prefers-reduced-motion`.
    - Des boutons désactivés neutres, pour ne pas les confondre avec un bouton pressé.
  - `src/index.html` : le titre et les polices Inter et Space Grotesk. `shared/app-config.ts` : `APP_NAME` (nom provisoire « Sillon »).
  - `shared/components/icon/` : le composant `app-icon`, avec 28 icônes SVG en ligne, masquées des lecteurs d'écran quand elles sont décoratives.
  - `components/app/` : une nouvelle coque avec un menu latéral (Bibliothèque, Studio, Profil, Déconnexion) et `aria-current` sur le lien actif. Sans connexion, un simple en-tête remplace le menu.
  - La barre de lecture devient collante (`sticky`) au lieu de fixe : elle ne masque plus le contenu, même repliée sur mobile.
  - Les CSS de tous les composants existants utilisent les variables du thème.
* **Défauts trouvés (sous-agent de test et vérification dans le navigateur), puis corrigés :** le message de succès du profil gardait l'ancien vert, avec un contraste de 3,1:1, sous le seuil WCAG AA. La grille de la page des pistes débordait à côté du menu latéral, et les boutons ambre désactivés étaient peu lisibles.
* **Vérifications :** 55 tests ajoutés. Ils couvrent la coque, les icônes, un garde-fou contre le retour des anciennes couleurs, et le calcul des contrastes WCAG : toutes les paires du thème dépassent 6:1. Frontend : 776 tests sur 776 réussis, et `ng build` réussit. Dans le navigateur, la lecture continue d'une page à l'autre et le visualiseur s'anime.

## Refonte UI — UI2 (bibliothèque)

* **Objectif :** transformer la page « Backing tracks » (formulaire d'import permanent et liste de 5 pistes) en bibliothèque de lecteur de musique.
* **Modifications apportées (`components/tracks-page/`) :**
  - Un en-tête « Morceaux » avec le total, une recherche locale insensible à la casse et aux accents, « Actualiser » et « Importer ». Les boutons « Tout lire » et « Lecture aléatoire » jouent uniquement les morceaux filtrés.
  - Un `<table>` accessible (`caption`, `th scope`) : vignette, titre, fichier et taille au format français, format, date, et boutons icône Lire / Ajouter à la file / Supprimer. La piste en cours porte `aria-current`.
  - L'import passe dans un `<dialog>` natif (`showModal`), avec la validation et la progression existantes. La fenêtre ne peut pas être fermée pendant un envoi, se ferme après un succès et rend le focus au bouton « Importer ».
  - Un écran pour une bibliothèque vide, 20 morceaux par page au lieu de 5, et une pagination en icônes.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - Le message de réussite d'un envoi précédent réapparaissait à la réouverture de la fenêtre.
  - Les requêtes d'envoi, de liste et de suppression n'étaient pas annulées quand on quittait la page (`takeUntilDestroyed`).
  - Pendant une recherche, les numéros de ligne suivaient la liste filtrée au lieu de la bibliothèque.
  - Le focus était perdu après « Effacer la recherche ».
* **Vérifications :** 38 tests ajoutés. Frontend : 814 tests sur 814 réussis, et `ng build` réussit. Dans le navigateur, la fenêtre d'import s'ouvre, se ferme avec Échap et rend le focus.

## Refonte UI — UI3 (barre de lecture, panneau FX, vue « En cours de lecture »)

* **Modifications apportées :**
  - `components/player-bar/` : 3 zones avec des icônes `app-icon`.
    - Le titre est un lien vers `/now-playing`, et la répétition a un aria-label en français selon le mode.
    - Un bouton FX (`aria-expanded`, `aria-controls`) compte les effets actifs, et un bouton coupe ou rétablit le son en mémorisant le volume.
  - `shared/services/fx-panel.service.ts` et `components/fx-panel/` : un panneau d'effets avec une mini-courbe d'égalisation (`eqCurvePath`), la chaîne d'effets activable, et Échap qui ferme le panneau en rendant le focus au bouton FX.
  - `components/app/` : le panneau devient une 3e colonne. Sous 1100 px, c'est une surcouche placée sous la barre de lecture, avec un fond assombri, et le reste de la page devient inerte (`inert`).
  - `components/now-playing-page/` (route `/now-playing`) : grande vignette, effets actifs, visualiseur en grand et file d'attente cliquable.
* **Défauts trouvés (sous-agent de test et vérification dans le navigateur), puis corrigés :**
  - Le panneau restait ouvert après la déconnexion et reprenait le focus à la connexion suivante.
  - La surcouche cachait le bouton FX, et on pouvait encore tabuler vers les éléments masqués derrière.
  - Le panneau restait ouvert quand la barre disparaissait.
  - Le vu-mètre gardait le vert natif, et l'accord « 0 actifs » était faux.
* **Vérifications :** 64 tests ajoutés. Vérifié dans le navigateur : ouverture et fermeture du panneau au clavier, surcouche sur écran étroit, et vue « En cours de lecture ».

## Visuels MilkDrop (WebGL2)

* **Objectif :** ajouter, à la demande, des visuels psychédéliques dans l'esprit du plugin MilkDrop de Winamp : l'image précédente est réinjectée, déformée et colorée au rythme de la musique. Tout est fait en WebGL2 natif, sans bibliothèque (pas de butterchurn), avec des presets originaux.
* **Modifications apportées :**
  - `shared/audio/milkdrop/audio-features.ts` : `computeBands()` calcule les énergies des basses, des médiums et des aigus à partir de l'`AnalyserNode`, et `smoothBands()` les lisse.
  - `beat-detector.ts` : détection des temps forts (énergie supérieure à 1,35 × la moyenne glissante), avec une période réfractaire.
  - `milkdrop-preset.ts` et `presets.ts` : 6 presets originaux (Nébuleuse, Tunnel ambré, Kaléidoscope, Marée, Spirale, Aurore), leurs bornes, `clampPreset()` et `lerpPreset()` pour les transitions de 2 s.
  - `milkdrop-shaders.ts` et `milkdrop-renderer.ts` : un rendu en 3 passes avec deux framebuffers alternés.
    - Passe 1, déformation : zoom poussé par les basses, rotation, ondulation, kaléidoscope, décroissance et rotation de teinte en YIQ.
    - Passe 2 : la forme d'onde, en ligne, en cercle ou en spirale.
    - Passe 3, composition : vignette et flash de battement.
  - `components/milkdrop/` : le composant, avec une boucle `requestAnimationFrame` active seulement pendant la lecture, le changement automatique de preset, le sélecteur de preset, le plein écran (Fullscreen API) et un message de repli sans WebGL2.
  - La vue « En cours de lecture » propose MilkDrop (par défaut) ou le visualiseur classique, et le choix est mémorisé.
* **Sécurité (photosensibilité, WCAG 2.3.1) :** jamais plus de 3 flashs par seconde (période réfractaire de 350 ms) et une intensité plafonnée. Avec `prefers-reduced-motion`, il n'y a aucun flash, les vitesses sont divisées par 4 et le preset ne change pas sur les temps forts.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - La perte du contexte WebGL n'était pas gérée : l'image restait noire. Le composant appelle maintenant `preventDefault`, puis recrée le renderer quand le contexte est restauré.
  - Le temps passé en pause comptait pour le changement automatique de preset.
  - La chrominance pouvait s'emballer d'image en image avec des réglages extrêmes. Le facteur chroma × decay est maintenant borné à 1.
  - Les shaders et programmes n'étaient pas libérés quand la compilation échouait.
  - La détection du plein écran était incomplète.
* **Vérifications :** 158 tests ajoutés, dont un faux contexte WebGL2 (`shared/testing/fake-webgl2.ts`) et un test qui simule des basses à 10 Hz pour vérifier qu'il y a au plus 3 flashs par seconde. Frontend : 1022 tests sur 1022 réussis, et `ng build` réussit. Vérifié dans le navigateur : les shaders compilent, les 6 presets s'affichent, et la console ne montre aucune erreur.

## Refonte UI — UI4 (Studio : égaliseur en courbe et pédales à potentiomètres)

* **Modifications apportées :**
  - `shared/components/knob/` : un potentiomètre `app-knob` (`role="slider"`, aria complet).
    - Clavier : flèches, Page précédente/suivante, Début/Fin.
    - Glisser vertical avec capture du pointeur (Maj pour la précision ×5), et double-clic pour revenir à la valeur par défaut.
    - La géométrie de l'arc de 270° est calculée par la fonction pure `knobGeometry`.
  - `shared/audio/effects/format-param.ts` : un formatage partagé des valeurs (dB signés avec le vrai signe moins, Hz/kHz, s/ms, ratio, %).
  - `components/eq-curve-editor/` : l'égaliseur affiché en courbe SVG, avec 10 poignées `role="slider"` réglables à la souris et au clavier, les presets en boutons et la mention « Personnalisé ». Il remplace `equalizer-panel`.
  - `components/pedal/` et `components/effects-rack/` : une grille de pédales (`cdkDropListOrientation="mixed"`), chacune avec un voyant, 3 potentiomètres (`primaryParams` du registre) et un interrupteur Actif/Contourné. Sous la grille, un panneau détaille la pédale sélectionnée.
  - `components/effects-page/` : la page « Studio », avec le parcours du signal.
* **Défauts trouvés (sous-agent de test et vérification dans le navigateur), puis corrigés :**
  - Le glisser restait actif après une perte de capture du pointeur (`lostpointercapture`).
  - La valeur sautait quand on appuyait sur Maj en cours de glisser, et une poignée saisie hors de son centre faisait aussi sauter la valeur.
  - La sélection implicite n'était pas mémorisée : la pédale affichée changeait après un déplacement.
  - Le focus était perdu après avoir retiré la dernière pédale ou après « Tout retirer ».
  - L'affichage donnait « +0 dB » pour une petite valeur arrondie à zéro, et les pédales et le panneau détaillé formataient les valeurs différemment.
  - Les libellés des potentiomètres se chevauchaient.
* **Vérifications :** 116 tests ajoutés et 8 tests adaptés à la nouvelle structure. Frontend : 1143 tests sur 1143 réussis, et `ng build` réussit. Vérifié dans le navigateur : courbe, pédales et réglages détaillés.

## F10 — Vitesse, hauteur du son et ambiances

* **Objectif :** changer la vitesse de lecture, avec ou sans conservation de la hauteur, et appliquer en un clic des ambiances qui combinent vitesse, égaliseur et pédalier.
* **Modifications apportées :**
  - `shared/services/player.service.ts` : les signaux `playbackRate` (de 0,5 à 1,5, pas de 0,05) et `preservePitch`.
    - Ils sont appliqués à `playbackRate` et à `defaultPlaybackRate` de l'élément audio : sinon un nouveau `src` remet la vitesse à 1.
    - Ils sont aussi appliqués à `preservesPitch` (et aux variantes webkit/moz).
    - Le réglage est réappliqué à chaque piste et quand le moteur remplace l'élément, et il est mémorisé dans `localStorage`.
  - `media-session.service.ts` : `setPositionState` reçoit la vitesse réelle.
  - `equalizer.service.ts` : `setGains()`, qui reconnaît un preset exact. `effects-rack.service.ts` : `replaceAll()`, qui remplace toute la chaîne en une seule reconstruction.
  - `shared/audio/ambience-presets.ts` et `ambience.service.ts` : 6 ambiances (Aucune, Slowed + Reverb, Nightcore, Lo-fi, Concert, Radio).
  - `components/playback-controls/` : la section « Vitesse et ambiances » du Studio (potentiomètre de vitesse, « Conserver la hauteur », retour à ×1, cartes d'ambiance). Une confirmation est demandée avant de remplacer des pédales, et l'application est annoncée avec `aria-live`.
  - Un badge « ×0,85 » dans la barre de lecture (le clic revient à ×1) et une étiquette de vitesse dans la vue « En cours de lecture ».
* **Vérifications :** 133 tests ajoutés, et les faux `PlayerService` existants complétés. Le sous-agent de test n'a trouvé aucun défaut. Frontend : 1276 tests sur 1276 réussis, et `ng build` réussit. Vérifié dans le navigateur : à ×0,5, la lecture avance de 2 s en 4 s réelles, même après un changement de morceau.

## F11 — Bitcrusher (AudioWorklet) et karaoké

* **Objectif :** un traitement audio échantillon par échantillon avec `AudioWorklet`, et la suppression de la voix centrale.
* **Modifications apportées :**
  - `shared/audio/effects/bitcrusher-dsp.ts` : les fonctions pures `quantize` (grille symétrique, avec 0 comme niveau exact) et `crushBlock` (maintien d'échantillon dont l'état se conserve d'un bloc à l'autre).
    - `buildBitcrusherWorkletSource()` construit le processeur à partir du code source de ces fonctions (`toString()`), sans dupliquer le code ni modifier `angular.json`.
  - `worklet-loader.ts` : le module est chargé une fois par contexte, depuis une URL Blob révoquée ensuite. Il renvoie `false` sans lever d'erreur s'il est indisponible.
  - `bitcrusher.effect.ts` : un passage direct tant que le module n'est pas prêt, puis le nœud `AudioWorkletNode` est inséré. Le message « stop » envoyé par `dispose()` permet au navigateur de libérer le processeur.
  - `karaoke.effect.ts` : séparation des canaux, puis G − D (le side) et réinjection des basses (G+D)/2 par un passe-bas. L'intensité dose entre le morceau d'origine et la version sans voix.
  - Le registre compte 12 effets, avec des presets. L'ambiance Lo-fi gagne un bitcrusher léger, et des notes ont été ajoutées pour le karaoké et en cas d'indisponibilité.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - La grille de quantification n'avait pas de niveau zéro : le silence devenait un décalage continu, jusqu'à la pleine échelle à 1 bit.
  - Les processeurs n'étaient jamais libérés, car `process()` renvoyait toujours `true`.
  - L'indicateur « indisponible » restait vrai pour toujours, ou au contraire ne s'activait pas quand la création du nœud échouait.
  - À intensité 0, le karaoké ne restituait que les basses.
  - La note sur les morceaux mono était inexacte.
* **Vérifications :** 106 tests ajoutés.
  - Le processeur est évalué avec une fausse classe de base, et il fonctionne aussi à partir du code minifié par esbuild et du vrai bundle de production.
  - Le rendu du graphe du karaoké est vérifié par un petit évaluateur.
  - Frontend : 1388 tests sur 1388 réussis, et `ng build` réussit. Dans le navigateur, le module se charge sans avertissement.

## Phase 3 — choix du stockage

`frontend-starter/AGENTS.md` interdit de modifier `backend/`. Les presets et les playlists sont donc stockés dans le navigateur avec **IndexedDB**, une API native. Chaque enregistrement porte l'identifiant de l'utilisateur, pour isoler les comptes qui partagent un même navigateur. L'export et l'import JSON permettent de transférer des réglages d'un appareil à l'autre. Le plan (`PLAN_PROJET_LECTEUR.md`) a été mis à jour en conséquence.

## F12 — « Mes réglages » (presets utilisateur dans IndexedDB)

* **Modifications apportées :**
  - `shared/storage/` : `IndexedDbService`, avec la base `sillon` v1 et les magasins `presets` et `playlists` indexés `byOwner`.
    - Une seule ouverture mise en cache ; `onblocked` et `onversionchange` sont gérés.
    - Une écriture n'est résolue qu'à `oncomplete` de sa transaction.
    - Une interface `RecordStore` et le jeton `RECORD_STORE` permettent d'injecter `InMemoryRecordStore` dans les tests.
  - `shared/audio/user-presets/` : le modèle `UserPreset`, `validatePresetSettings()` (qui valide et borne tout) et `UserPresetService`.
    - Enregistrement de la configuration complète, application, renommage, suppression, export et import JSON (`sillon-preset` v1).
    - Application automatique du preset lié au morceau en cours (option mémorisée).
    - Rechargement de la liste quand l'utilisateur change.
  - `components/user-presets/` : la section « Mes réglages » du Studio, avec confirmations, renommage dans la liste, téléchargement par URL Blob révoquée et import par la File API.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - Suppression possible du preset d'un autre utilisateur à partir de son id.
  - Un enregistrement en cours pendant un changement d'utilisateur apparaissait chez le nouvel utilisateur. Le propriétaire et les réglages sont maintenant capturés au moment du clic.
  - Pas de réapplication automatique lors d'un aller-retour A → B → A.
  - L'enregistrement d'un preset lié à la piste en cours le réappliquait aussitôt.
  - Le focus était perdu après renommage, annulation et suppression.
  - Deux enregistrements simultanés créaient des doublons : les écritures sont maintenant mises en file et le bouton est désactivé.
  - Un message d'erreur restait affiché ; un nom importé pouvait couper un emoji ou finir par un espace ; une connexion restait orpheline après `onblocked` ; l'import n'avait pas de limite de taille (256 Ko maintenant).
* **Vérifications :** 135 tests ajoutés, dont un faux IndexedDB écrit dans le spec, des courses simulées avec un dépôt différé, et la pollution de prototype via `__proto__`. Frontend : 1523 tests sur 1523 réussis, et `ng build` réussit. Vérifié dans le navigateur : un preset persiste après rechargement de la page, et le focus est géré après suppression.

## F13 — Playlists (IndexedDB)

* **Modifications apportées :**
  - `shared/playlists/` : le modèle `Playlist` (instantanés des pistes) et `validatePlaylist()`.
    - `PlaylistService` reprend les protections de F12 : jeton de chargement, propriétaire capturé au moment de l'appel, écritures en file, ids étrangers refusés.
    - Il propose `create`, `rename`, `remove`, `addTrack`, `removeTrack`, `moveTrackTo` (par id), `removeTrackEverywhere` et `refreshSnapshots`.
    - `LibraryIndexService` charge toute la bibliothèque, page par page, avec une limite de sécurité de 50 pages.
  - `components/playlists-page/` (route `/playlists` et lien dans le menu) : deux colonnes, renommage dans la liste, lecture de la playlist ou à partir d'un morceau.
    - Les morceaux absents de la bibliothèque sont marqués « Indisponible » et sautés.
    - Réordonnancement par les boutons Monter/Descendre (annonce `aria-live`, focus conservé) et par glisser-déposer CDK.
  - `components/tracks-page/` : un `<dialog>` natif « Ajouter à une playlist », qui permet aussi de créer une playlist et d'y ajouter le morceau directement. Supprimer un morceau le retire de toutes les playlists.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - Une playlist créée pendant le chargement initial disparaissait de la liste, et le contrôle d'unicité du nom était contourné. Les écritures attendent maintenant la fin du chargement.
  - Un déplacement mis en file derrière un retrait déplaçait le mauvais morceau : il se fait maintenant par id.
  - La minuterie de fermeture automatique du dialog pouvait fermer un dialog rouvert entre-temps, et survivait à la destruction du composant.
  - Le formulaire de renommage restait ouvert après la suppression ou la création d'une playlist.
* **Vérifications :** 121 tests ajoutés. Frontend : 1644 tests sur 1644 réussis, et `ng build` réussit. Vérifié dans le navigateur : création depuis la bibliothèque, mention « déjà présent », fermeture automatique avec retour du focus, lecture de la playlist et suppression.

## F14 — Forme d'onde cliquable

* **Modifications apportées :**
  - `player.service.ts` : nouveau signal `currentBlob` (le Blob de la piste chargée, remis à null à chaque chargement et à l'arrêt).
  - `shared/audio/waveform/compute-peaks.ts` : des fonctions pures.
    - `computeLevels()` calcule le niveau RMS par tranche, et `computePeaks()` le maximum.
    - `normalizePeaks()` normalise, et `timeAtX()` / `xAtTime()` font les conversions bornées.
  - `waveform.service.ts` : décodage avec `decodeAudioData`, par le contexte du moteur ou par un `OfflineAudioContext` temporaire (forme promesse ou à callbacks).
    - 1000 niveaux sont gardés, avec un cache de 10 pistes ; l'AudioBuffer n'est pas conservé.
    - Une seule analyse à la fois par piste, et les fichiers de plus de 60 Mo sont refusés.
  - `components/waveform/` : canvas avec la partie jouée en accent et une ligne fantôme au survol, plus un `role="slider"` accessible.
    - Clavier : ±5 s, ±30 s, Début/Fin. Le clic saute à la position, et le glisser ne fait sauter la lecture qu'au relâchement.
    - Redessin seulement quand c'est nécessaire (pas de boucle rAF permanente). Le composant est placé dans la vue « En cours de lecture ».
* **Constat dans le navigateur, puis corrigé :** avec le maximum par tranche, un morceau très compressé donnait un bloc plein. La forme d'onde utilise maintenant le niveau RMS, qui suit le volume perçu.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - « Analyse… » s'affichait sans fin quand le lecteur échouait à charger la piste.
  - Deux décodages tournaient en parallèle pour la même piste.
  - Une durée inconnue donnait `aria-valuemax="NaN"`, et une durée de 0 faisait que les touches ramenaient la lecture au début.
  - `timeAtX` n'était pas borné avec une durée infinie.
  - Les couleurs du thème étaient relues avec `getComputedStyle` à chaque image.
* **Vérifications :** 100 tests ajoutés et 17 tests existants réparés. Frontend : 1727 tests sur 1727 réussis, et `ng build` réussit. Vérifié dans le navigateur : décodage réel, curseur accessible et navigation au clavier.

## F15 — Fondu enchaîné

* **Modifications apportées :**
  - `player.service.ts` : les deux platines du moteur sont utilisées en alternance (platine active 0 ou 1).
    - Réglage `crossfade` de 0 à 12 s (0 = désactivé, mémorisé).
    - Quand il reste moins de « fondu + 5 s » (en temps réel, vitesse comprise), la piste suivante est préchargée sur la platine inactive (même logique que `nextIndex`).
    - Quand il reste moins que la durée du fondu, une courbe à puissance constante (`setValueCurveAtTime`, cos/sin sur 32 points) est appliquée aux gains des deux platines, et l'état visible bascule aussitôt sur la nouvelle piste.
    - À la fin (minuterie ou `ended`), l'ancienne platine est nettoyée et son ObjectURL révoquée.
    - Toute action manuelle annule proprement le fondu. La pause arrête les deux platines, et la vitesse et la hauteur s'appliquent aux deux.
    - Avec un fondu de 0 s, le comportement est strictement identique à l'ancien : aucun test existant n'a été modifié.
  - `components/playback-controls/` : potentiomètre « Fondu enchaîné ». `components/now-playing-page/` : mention « Fondu en cours… » (`aria-live`).
  - `shared/testing/fake-audio-context.ts` : `setValueCurveAtTime` ajouté au faux AudioParam.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - Après un nombre impair de fondus, un moteur recréé laissait la platine active muette. Les gains sont maintenant recalés à chaque nouvelle génération du graphe, et une génération précise est mémorisée pour ne pas annuler un fondu sur un simple changement d'état running/suspended.
  - Un préchargement n'était pas revérifié quand la répétition, l'aléatoire ou la file changeaient : il est maintenant invalidé et refait.
  - Une reprise suivie aussitôt de « suivant » pendant un fondu relançait l'ancienne platine vidée, ce qui affichait une fausse erreur.
* **Vérifications :** 76 tests ajoutés (`player.crossfade.spec.ts`). Frontend : 1803 tests sur 1803 réussis, et `ng build` réussit. Vérifié dans le navigateur : avec un fondu de 12 s, le lecteur bascule vers la piste suivante 12 s avant la fin. Le rendu sonore reste à valider à l'écoute.

## Refonte UX v2 — maquette et UX1 (effets globaux)

* **Démarche :** l'interface a été passée en revue en version bureau et mobile. Les constats : un mobile inutilisable (titres coupés à une lettre, menu en haut de l'écran, barre de lecture de 250 px), un Studio en colonne de 2000 px, une bibliothèque peu interactive et des styles incohérents.
  - Une maquette v2 a été proposée. À la demande de l'utilisateur, la partie bureau a été refaite « avec des effets partout » : verre dépoli, halos animés, lueurs, pochettes générées.
  - La maquette a été validée, puis ajoutée au plan en 4 étapes (UX1 à UX4).
* **Modifications apportées (UX1) :**
  - `src/styles.css` : variables pour le verre, les lueurs, les dégradés et les durées, classe `.glass` avec repli `@supports`, fond `#07080A`, bouton principal en dégradé lumineux, et blocs `prefers-reduced-motion`.
  - `components/ambient-background/` : deux halos animés en CSS. Pendant la lecture, ils réagissent aux basses (boucle rAF limitée à 30 i/s, seulement avec un analyser) et sont statiques sous reduced motion.
  - `src/main.ts` : `withViewTransitions()`, avec la transition sautée sous reduced motion.
  - `shared/components/cover/` : des pochettes générées et déterministes (hachage FNV-1a, 6 recettes de dégradés), utilisées dans la bibliothèque, la barre de lecture, la vue « En cours » et les playlists.
  - `shared/services/notification.service.ts` et `components/toast-host/` : des notifications en verre, avec action, au plus 3 à la fois, et mises en pause au survol ou au focus. Elles remplacent tous les `MatSnackBar`, avec l'action « Lire » après un import.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - Une règle de la coque écrasait le `position: fixed` des toasts, qui devenaient invisibles.
  - La sortie de la souris fermait un toast qui avait encore le focus clavier (WCAG 2.2.1).
  - La lueur « en cours » restait affichée en pause.
  - Le fond ambiant faisait tourner une boucle sans analyser.
* **Vérifications :** 77 tests ajoutés, dont le calcul du contraste dans le pire cas (halos superposés sous le verre : au moins 4,79:1). Frontend : 1880 tests sur 1880 réussis, et `ng build` réussit. Vérifié dans le navigateur, avec un serveur de vérification séparé, car le `ng serve` de l'utilisateur ne se mettait plus à jour.

## UX2 — Interface mobile (mini-lecteur, onglets, feuille d'actions)

* **Modifications apportées :**
  - `shared/services/breakpoint.service.ts` : signal `isMobile` (`matchMedia('(max-width: 720px)')`). `shared/services/session.service.ts` : la déconnexion ferme le panneau FX, vide le lecteur, puis renvoie vers `/login`.
  - `components/tab-bar/` : une barre d'onglets en bas d'écran (Bibliothèque, Playlists, Studio, Profil), en verre, avec des cibles de 44 px. `components/mini-player/` : un mini-lecteur au-dessus des onglets, avec pochette, titre, barre de progression et lecture/pause, qui ouvre la vue « En cours ».
  - Coque (`app`) : en mobile, la barre de lecture complète est remplacée par le dock (mini-lecteur et onglets). Le dock reçoit `inert` quand un panneau recouvre la page.
  - `tracks-page` : une liste mobile (pochette, titre et taille) et une feuille d'actions dans un `<dialog>` natif : lire maintenant, lire ensuite, ajouter à une playlist, ouvrir dans le Studio, renommer, supprimer.
  - `now-playing-page` : une vue mobile plein écran avec les onglets Pochette, Visuels et File (motif `tablist` au clavier), la forme d'onde, les commandes de lecture et le volume.
  - `profile-page` : bouton « Se déconnecter ». `shared/audio/active-effects.service.ts` : liste des effets actifs, partagée par le bouton « FX · n ». `player-bar/repeat-label.ts` : libellés de répétition partagés.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - Avec Échap, le panneau FX se fermait mais laissait la page `inert`, et le focus partait sur un bouton caché en mobile. L'attribut est maintenant retiré, et le focus revient sur le bouton FX visible.
  - Après une suppression depuis la feuille d'actions, le focus était perdu. Il va maintenant à la ligne voisine, à l'état vide ou au titre.
  - La feuille d'actions restait ouverte quand on repassait en largeur bureau.
  - Le dock restait atteignable au clavier sous un panneau ouvert.
  - Le panneau « Pochette » n'était pas focusable alors qu'il est la cible de l'onglet.
* **Défauts trouvés à la vérification dans le navigateur (375 × 812), puis corrigés :**
  - L'en-tête de la bibliothèque débordait (page de 434 px de large). Le navigateur dézoomait alors, ce qui faisait disparaître le mini-lecteur et les onglets. L'en-tête passe en colonne, la recherche et le bouton d'import partagent la ligne, « Actualiser » est masqué en mobile, et `overflow-x: clip` sert de garde-fou.
  - Dans la vue « En cours », les commandes de lecture tombaient sous la barre d'onglets. La pochette est maintenant bornée à 26 % de la hauteur d'écran, et les espacements ont été resserrés : la pochette, le titre, la forme d'onde, les commandes et le volume tiennent sans défiler.
* **Vérifications :** 112 tests ajoutés. Frontend : 1992 tests sur 1992 réussis, et `ng build` réussit. Vérifié dans le navigateur en 375 × 812 : la liste, la feuille d'actions, le mini-lecteur, les onglets et la vue « En cours ».

## UX3 — Bibliothèque bureau v2

* **Modifications apportées (vue bureau, au-dessus de 720 px ; le mobile n'est pas touché) :**
  - `shared/library/play-history(.service).ts` : « Écoutés récemment ». L'historique (8 entrées au plus, la plus récente d'abord, sans doublon) est conservé par utilisateur dans IndexedDB, dans un nouveau magasin `history` : la base `sillon` passe en version 2, et les presets et playlists sont conservés.
  - `shared/library/sort-tracks.ts` : tri par ajout récent, par titre de A à Z (accents ignorés, numéros dans l'ordre naturel) ou par taille. Le choix est mémorisé dans localStorage.
  - `shared/library/track-duration(s).ts` : la durée est retenue une fois le morceau lu, avec un cache borné dans localStorage ; aucun fichier n'est téléchargé juste pour connaître sa durée.
  - `shared/library/import-queue.service.ts` et `audio-file.ts` : glisser-déposer de fichiers avec une file d'imports (un fichier à la fois, progression, états en attente, en cours, terminé ou erreur) et une validation commune avec la fenêtre d'import.
  - `components/tracks-page/` :
    - un clic, Entrée ou Espace sur une ligne lance la lecture, sans que les boutons de la ligne la déclenchent ;
    - une rangée de cartes en verre « Écoutés récemment », une colonne Durée, une zone de dépôt en surbrillance et la file d'imports annoncée en `aria-live` ;
    - sur le morceau en cours, des barres d'égaliseur animées en CSS (figées en pause, statiques sous `prefers-reduced-motion`).
  - `components/player-bar/` : la progression devient une forme d'onde SVG lumineuse (données F14), avec un repli sur la barre simple. Le curseur natif accessible est conservé.
* **Défauts trouvés par le sous-agent de test (11), puis corrigés :**
  - À la déconnexion, la file d'imports n'était pas vidée : les fichiers en attente partaient avec le compte suivant. La file suit maintenant le compte connecté et abandonne l'envoi en cours.
  - Un envoi terminé sans réponse, ou un écouteur en erreur, bloquait la file pour toujours. Ces deux cas sont maintenant gérés (`complete`, `try/finally`).
  - Après un échec de lecture de l'historique, une écoute écrasait l'historique stocké : rien n'est plus écrit tant que le chargement n'a pas réussi. Une écoute suivie d'une déconnexion immédiate était perdue : l'historique est maintenant copié au moment de l'écoute.
  - L'historique stocké n'était pas nettoyé au chargement (plus de 8 entrées, doublons, entrées corrompues).
  - Un morceau supprimé restait dans « Écoutés récemment ».
  - La touche Espace ne lançait pas la lecture d'une ligne.
  - Le tri « Titre » mettait « Piste 10 » avant « Piste 2 ».
  - Une valeur NaN produisait une barre SVG invalide.
* **Corrigés aussi, sur les remarques du testeur :**
  - Un fichier lâché hors de la zone de dépôt faisait quitter l'application.
  - Un dépôt de nombreux fichiers refusés produisait une pile de notifications : au-delà de 3 refus, un seul message récapitulatif s'affiche.
  - Un test du testeur attendait à tort `busy` faux alors que le fichier suivant venait de partir. Il a été corrigé.
* **Limite connue :** le tri s'applique à la page affichée, puisque la pagination est faite côté serveur.
* **Vérifications :** 131 tests ajoutés. Frontend : 2123 tests sur 2123 réussis, et `ng build` réussit. Vérifié dans le navigateur en vue bureau : un clic sur une ligne lance la lecture, l'égaliseur apparaît sur la ligne en cours, la carte « Écoutés récemment » s'affiche, la durée (5:20) est connue après la lecture, et la forme d'onde dans la barre de lecture compte 241 éléments SVG.

## UX4 — Studio en onglets

* **Modifications apportées :**
  - `components/effects-page/` : quatre onglets, Ambiances, Égaliseur, Pédalier et Mes réglages.
    - Motif ARIA `tablist` : flèches, Début et Fin, un seul onglet atteignable avec Tab.
    - Indicateur glissant, sans animation sous reduced-motion.
    - L'onglet actif est mémorisé dans localStorage et reflété dans l'URL (`?onglet=`).
    - L'en-tête contient les vu-mètres, Annuler/Rétablir et l'interrupteur « Effets activés » (`role="switch"`).
  - `shared/audio/audio-engine.service.ts` :
    - Contournement global : le volume de l'entrée descend en 15 ms, l'entrée est reliée directement à la sortie, puis le volume remonte. Les effets et leurs réglages sont conservés.
    - Quatre analyseurs, entrée et sortie en gauche/droite, pour les vu-mètres.
    - Les boutons FX affichent « FX off » quand les effets sont contournés.
  - `shared/audio/studio/` : Annuler/Rétablir, sur une pile bornée à 50 pas. Le service compare l'état avant et après chaque changement (vitesse, hauteur, égaliseur, pédales) au lieu d'instrumenter chaque action, et couvre donc aussi les ambiances et « Mes réglages ».
    - Un geste de potard compte pour un seul pas.
    - Raccourcis Ctrl/Cmd+Z, Ctrl/Cmd+Maj+Z et Ctrl+Y, ignorés dans les champs texte.
    - Annonce « Annulé : … » en `aria-live`.
    - `effects-rack.service.ts` gagne `restore()`, qui conserve les identifiants et l'ordre des pédales.
  - `components/studio-meters/` : vu-mètres en CSS (crête et RMS, plancher à −60 dB, retombée progressive), `role="meter"`. Ils tournent à environ 30 images par seconde et s'arrêtent quand la page est cachée, en pause ou à la destruction.
  - `components/effects-rack/` et `components/pedal/` :
    - un câble de signal Entrée → pédales → Sortie, animé pendant la lecture et éteint quand les effets sont contournés ;
    - des pédales en relief, avec une LED d'état et une légère bascule 3D au survol, désactivée sous reduced-motion.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - Le regroupement d'Annuler se faisait sur le libellé seul. Deux potards d'une même pédale, deux pédales du même type ou deux bandes d'égaliseur réglés coup sur coup formaient donc un seul pas.
    - Un geste se regroupe maintenant sur une clé précise : la pédale et son paramètre, ou la bande d'égaliseur (`changeKey`).
  - L'historique d'Annuler survivait à la déconnexion, si bien que le compte suivant pouvait annuler les réglages du précédent.
    - Il est maintenant vidé à chaque changement de compte. `AuthService` compte les déconnexions, pour qu'une connexion suivie d'une déconnexion rapprochée soit aussi détectée.
  - Une navigation vers `/effects?onglet=X` alors que le Studio était déjà affiché ne changeait pas d'onglet. Les onglets suivent maintenant l'URL à chaque navigation.
  - Le bloc CSS du câble était recopié dans la media query mobile. Le doublon a été supprimé.
* **Limites connues :**
  - Le contournement n'annule pas la vitesse de lecture, qui est appliquée aux platines et non à la chaîne d'effets.
  - Un preset appliqué automatiquement au changement de morceau entre dans l'historique comme un pas « application de réglages ».
* **Vérifications :** 47 tests ajoutés par le sous-agent de test, plus ceux de l'implémentation. Frontend : 2195 tests sur 2195 réussis, et `ng build` réussit. Vérifié dans le navigateur pendant la lecture d'un morceau :
  - les vu-mètres bougent, autour de −17 à −24 dB ;
  - l'interrupteur coupe les effets, et la barre de lecture affiche alors « FX off » ;
  - après l'application de l'ambiance « Slowed + Reverb », Annuler retire la pédale d'un coup et annonce « Annulé : application de réglages » ;
  - l'URL suit l'onglet choisi (`?onglet=pedalier`).

## Page « Mon profil » v2

* **Demande :** « améliore la partie mon profil ». L'API ne permet de modifier que le nom (`PUT /api/users/me`) : tout le reste repose sur des données locales, sans toucher au backend.
* **Modifications apportées :**
  - `components/profile-page/` (réécrite) :
    - une carte d'identité en verre, avec un avatar à initiales, un dégradé tiré de l'identifiant et un anneau lumineux ;
    - « Membre depuis le 14 septembre 2026 » suivi de l'ancienneté (« depuis 2 mois ») ;
    - l'édition du nom en place (2 à 50 caractères, Entrée/Échap, focus rendu au crayon) ;
    - des tuiles de statistiques à compteur animé (morceaux, espace utilisé, playlists, presets) ;
    - « Écoutés récemment » et « Mon son » (effets actifs, égaliseur, lien vers le Studio) ;
    - des préférences : « Réduire les animations » et le fondu enchaîné par défaut ;
    - l'export JSON des données, sans jeton ;
    - une zone sensible (effacement des données locales avec un `<dialog>` natif, déconnexion).
  - `shared/profile/profile-format.ts` : fonctions pures pour les initiales, l'avatar, les dates, l'ancienneté, la validation du nom, les tailles et l'export.
  - `shared/profile/profile-preferences.service.ts` : la préférence « Réduire les animations » pose la classe `reduce-motion` sur `<html>`. `styles.css` reprend les règles de `prefers-reduced-motion` pour cette classe.
  - `play-history.service.ts` et `track-duration.service.ts` : ajout de `clear()`.
* **Défauts trouvés par le sous-agent de test (16), puis corrigés :**
  - Une réponse de `PUT` ou de `GET /api/users/me` arrivée après une déconnexion réécrivait l'utilisateur dans localStorage (risque sur un appareil partagé), et provoquait une exception sur la vue détruite.
    - Les requêtes de la page sont maintenant annulées à sa destruction (`takeUntilDestroyed`).
    - `AuthService` ignore aussi toute réponse de profil si la session a changé entre l'envoi et la réponse.
  - Les initiales blanches avaient un contraste trop faible sur certaines teintes (jusqu'à 1,42:1). Les teintes sont assombries pour garantir au moins 3:1.
  - L'effacement des données locales affichait un succès même quand l'écriture IndexedDB échouait. Un effacement fait pendant le chargement de l'historique était aussi perdu.
  - La préférence « Réduire les animations » n'était pas suivie partout : fond ambiant, MilkDrop, visualiseur, vu-mètres, et 7 règles CSS de composants (maintenant reprises avec `:host-context(html.reduce-motion)`).
  - Mineurs :
    - titre vide si le nom est vide ;
    - « 2.5 s » au lieu de « 2,5 s » ;
    - « 1 mars » au lieu de « 1er mars » ;
    - initiales mal formées pour les noms en NFD, les emoji composés, la ponctuation ou « ß » ;
    - un compteur qui démarrait après la destruction de la page.
* **Corrigé aussi après la vérification dans le navigateur :** la valeur « 14,2 Mo » passait sur deux lignes dans sa tuile.
* **Limite connue :** le backend plafonne `limit` à 20, donc l'espace utilisé ne porte que sur les 20 derniers morceaux. La tuile l'indique (« sur les N derniers »).
* **Vérifications :** 98 tests ajoutés par le sous-agent de test, 2 tests sur les réponses tardives d'`AuthService` et ceux de l'implémentation. Frontend : 2318 tests sur 2318 réussis, et `ng build` réussit.
  Vérifié dans le navigateur :
  - l'avatar, la date et l'ancienneté s'affichent correctement ;
  - les statistiques correspondent à l'API (2 morceaux, 14,2 Mo) ;
  - l'interrupteur « Réduire les animations » pose et retire bien la classe sur `<html>`.

## F18 — Export du morceau avec ses effets (WAV)

* **Modifications apportées :**
  - `shared/audio/export/wav-encoder.ts` : encodage WAV PCM 16 bits entrelacé en JS pur.
    - En-tête RIFF/WAVE/fmt/data écrit avec `DataView` en little-endian.
    - Échantillons bornés à [−1, 1], NaN converti en 0.
    - Normalisation de crête à 0,989 quand le rendu dépasse 0 dBFS.
  - `shared/audio/export/offline-render.service.ts` : rendu dans un `OfflineAudioContext`.
    - Le morceau courant est décodé puis rendu avec l'égaliseur (s'il est actif) et les pédales actives, dans l'ordre, recréées par `EFFECT_REGISTRY[kind].create(ctx, params)` avec leurs réglages et leur mix. Le contournement global est respecté.
    - La vitesse est appliquée par `playbackRate`, et la durée rendue est la durée divisée par la vitesse, plus une traîne de réverbération ou d'écho.
    - Le bitcrusher charge son AudioWorklet dans le contexte hors ligne.
    - La progression avance par `suspend(t)` en 20 paliers ; l'export s'annule avec un `AbortController`, un seul export à la fois, et il est plafonné à 10 min.
  - `shared/audio/export/export-file-name.ts` : nom de fichier `<titre> (Sillon).wav` assaini, puis téléchargement par Blob et lien temporaire.
  - `components/export-button/` : bouton « Exporter en WAV » dans l'en-tête du Studio et dans la vue « En cours ».
    - Pendant l'export, une barre `role="progressbar"` et un bouton Annuler s'affichent, et l'état est annoncé avec `role="status"`.
    - Un avertissement apparaît quand « Conserver la hauteur » est actif, car ce réglage n'est pas reproductible hors ligne.
  - `shared/testing/fake-audio-context.ts` : ajout d'un `FakeOfflineAudioContext`.
* **Défauts trouvés par le sous-agent de test (9), puis corrigés :**
  - Un échec du module bitcrusher dans le contexte d'export marquait le bitcrusher « indisponible » dans le lecteur.
    - Les contextes d'export sont maintenant marqués (`markOfflineContext`) et ne touchent plus à l'état affiché.
    - L'export prévient désormais si le bitcrusher n'a pas pu être appliqué.
  - Le focus était perdu au lancement de l'export et après Annuler. Il va maintenant sur « Annuler », puis revient sur « Exporter en WAV ».
  - La traîne d'écho valait 2 s fixes et coupait les répétitions. Elle est maintenant calculée jusqu'à −60 dB (temps × ln(0,001)/ln(retour), au plus 30 s), et la traîne de réverbération inclut le pré-délai.
  - Les réglages étaient relus après le décodage. Ils sont maintenant figés au clic, comme le morceau.
  - Un seul échantillon infini rendait tout le morceau muet à la normalisation.
  - Fréquence, nombre de canaux et taille au-delà des limites du format WAV (4 Go) n'étaient pas vérifiés.
  - Le nom de fichier pouvait commencer par un point (fichier caché) ou couper un emoji en deux ; les caractères de contrôle bidi sont aussi retirés. L'URL du fichier est révoquée après 1 s au lieu de 0.
* **Limites connues :**
  - « Conserver la hauteur » n'est pas reproductible hors ligne : la vitesse change aussi la hauteur, comme sur un vinyle.
  - Le volume maître et le fondu enchaîné ne sont pas rendus.
  - Un export continue si on quitte la page, et le téléchargement a lieu à la fin.
* **Vérifications :** 92 tests ajoutés par le sous-agent de test, plus ceux de l'implémentation. Frontend : 2433 tests sur 2433 réussis, et `ng build` réussit.
  Vérifié dans le navigateur avec un vrai morceau et l'ambiance « Slowed + Reverb » (×0,85) :
  - le rendu a pris 8 s pour 3 min 36 s d'audio, et la barre de progression est montée de 10 à 100 % ;
  - le fichier `Ninho Jefe (Sillon).wav` (36 Mo) a un en-tête valide : RIFF/WAVE, PCM, 2 canaux, 44,1 kHz, 16 bits ;
  - la notification a signalé une normalisation du volume.

## F17 — Détection du BPM

* **Modifications apportées :**
  - `shared/audio/bpm/bpm-detect.ts` : estimation du tempo en JS pur, sur les 60 s centrales du morceau, en cinq étapes.
    1. Courbe d'attaque : on mesure l'énergie RMS sur des fenêtres glissantes de 50 ms, avec un pas de 5 ms, et on ne garde que ses hausses.
    2. Pics : seuil adaptatif, période réfractaire de 100 ms, et une hausse d'au moins 5 % du RMS maximal.
    3. Histogramme des intervalles entre chaque pic et ses 10 suivants, pondérés par la force des deux pics.
    4. Score de chaque tempo candidat entre 70 et 360 BPM : masse de l'histogramme à P, 2P, 3P et 4P (tolérance ±3 %), moins une pénalité à P/2 et 1,5P.
    5. Affinage de la période, repli du tempo dans [70, 180] et calcul d'une confiance. Le résultat est `null` en cas de silence, de trop peu de pics ou de confiance inférieure à 0,2.
  - `shared/audio/bpm/bpm.service.ts` : analyse automatique à chaque changement de morceau.
    - Rendu hors ligne en mono à 11 025 Hz, à travers un passe-bas de 150 Hz.
    - Une seule analyse à la fois ; changer de morceau annule la précédente.
    - Cache localStorage borné à 500 morceaux.
    - Le BPM affiché tient compte de la vitesse de lecture.
  - `shared/components/bpm-badge/` : badge « 120 BPM » (ou « … BPM » pendant l'analyse) avec un point qui pulse au tempo, coupé sous reduced-motion. Il est affiché dans la barre de lecture et dans la vue « En cours », et le BPM apparaît aussi à côté de la durée dans la bibliothèque bureau.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - Une note grave tenue, sans aucune attaque, donnait un faux tempo avec une confiance de 97 à 100 %. La fenêtre RMS de 5 ms ne couvrait pas une période complète de la note et créait des ondulations périodiques.
    - Correction : fenêtre glissante de 50 ms, et une hausse minimale de 5 % du RMS maximal pour compter une attaque.
  - Du bruit filtré à 150 Hz (ce que reçoit réellement l'analyse) publiait un tempo dans 9 cas sur 10.
  - Un léger swing (un temps sur deux en retard de 10 ms) divisait par deux les tempos rapides : 160 devenait 80. Le score prend maintenant la masse de l'histogramme dans une tolérance relative de ±3 %, et plus seulement le bac central.
  - Un seul échantillon NaN donnait une confiance NaN, et le tempo était quand même publié. Les échantillons non finis comptent maintenant comme du silence.
  - « … BPM » disparaissait pendant que l'analyse continuait (quand le lecteur rechargeait le même fichier).
* **Corrigé aussi, sur une remarque du testeur :** « Effacer les données locales » (page profil) efface maintenant aussi les tempos mémorisés.
* **Limites connues :**
  - L'analyse suppose un tempo constant et des basses marquées : la musique sans percussions ou à tempo variable est mal estimée, voire non estimée.
  - Le tempo est toujours ramené dans [70, 180], donc il peut être à l'octave du tempo ressenti (60 BPM est affiché 120).
  - Le morceau est décodé une seconde fois : la forme d'onde ne garde pas le décodage en cache.
* **Vérifications :** 84 tests ajoutés par le sous-agent de test et 1 test pour l'effacement, plus ceux de l'implémentation. Frontend : 2542 tests sur 2542 réussis, et `ng build` réussit.
  - Précision vérifiée de 60 à 180 BPM, de 22,05 à 48 kHz, avec bruit, swing, temps manquants et décalage de phase.
  - Vérifié dans le navigateur sur 6 vrais morceaux : 120, 90, 127, 127, 88 et 81 BPM, avec des confiances de 0,36 à 0,98. Avant la correction, deux morceaux de trap ressortaient au double (172 et 179).

## F19 — Tags ID3 (titre, artiste, album, pochette)

* **Modifications apportées :**
  - `shared/library/id3/id3.ts` : lecture des tags ID3 en JS pur avec `DataView`, sans bibliothèque.
    - Versions ID3v2.2, 2.3 et 2.4, avec repli sur ID3v1.
    - Tailles syncsafe, désynchronisation, en-tête étendu, 4 encodages de texte et pochette APIC/PIC (la couverture avant est préférée).
    - Seuls l'en-tête ID3 et les 128 derniers octets du fichier sont lus.
  - `shared/library/id3/track-tags.service.ts` et `tag-store.ts` : les tags de chaque piste sont gardés dans une base IndexedDB `sillon-tags`, la pochette en Blob, avec un maximum de 500 pistes. Les clés sont préfixées par l'utilisateur, et les URL d'objet sont révoquées quand elles ne servent plus.
  - Import : le titre proposé devient « Artiste – Titre » au lieu du nom de fichier, sans jamais écraser une saisie. Les tags sont associés à l'id renvoyé par l'API.
  - Pochette réelle partout où le composant `cover` est utilisé (barre de lecture, mini-lecteur, « En cours », bibliothèque, playlists), avec un repli sur le dégradé. L'artiste s'affiche sous le titre. Media Session reçoit l'artiste, l'album et la pochette.
  - Pour les pistes déjà importées, les tags sont lus la première fois qu'elles sont jouées. Le backend reste inchangé : il ne stocke que le titre.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - **Changement de fichier à l'import :** choisir un autre fichier gardait le titre proposé pour le précédent, si bien que B était envoyé sous le titre de A. Le titre proposé est maintenant distingué d'une saisie.
  - **Suppression pendant une lecture des tags :** les tags d'une piste supprimée pendant leur lecture réapparaissaient. Chaque piste a maintenant un compteur de génération, que la suppression invalide.
  - **Pochettes après rechargement :** dans les listes, une pochette mémorisée ne revenait qu'après avoir rejoué le morceau. Le composant `cover` la recharge maintenant depuis IndexedDB dès l'affichage.
  - **Changement de compte :** les tags du compte précédent restaient servis. Le cache est vidé au changement d'utilisateur et les clés sont préfixées par le compte.
  - **Suppression d'une piste déjà supprimée (404) :** ses tags restaient orphelins.
  - **Frame vide :** une frame de taille 0 arrêtait la lecture des frames suivantes, donc l'artiste et la pochette étaient perdus.
  - **ID3v1 :** des restes d'une ancienne valeur après le `\0` étaient ajoutés au titre.
  - **Caractères de contrôle :** `\n`, `\t` ou BEL restaient dans le titre envoyé au backend.
  - **Image invalide :** sans repli, le lecteur d'écran annonçait une pochette qui ne s'affichait pas.
* **Corrigé aussi pendant la vérification dans le navigateur :** dans « Écoutés récemment », les titres longs débordaient de leur carte et se chevauchaient (défaut d'UX3). « Effacer les données locales » efface maintenant aussi les pochettes.
* **Limites connues :**
  - Les tags ne suivent pas d'un appareil à l'autre, puisque le backend ne stocke que le titre.
  - Les frames compressées ou chiffrées et les tags ID3v2 placés seulement en fin de fichier ne sont pas lus.
  - Les noms de fichiers accentués sont mal décodés par le backend (`Ã©`). Ce défaut existait avant F19 et je ne l'ai pas corrigé, puisque le backend ne doit pas être modifié.
* **Vérifications :**
  - Frontend : 2652 tests sur 2652 réussis, dont 84 tests adverses, et `ng build` réussit.
  - Dans le navigateur, sur les 6 vrais morceaux : pochettes et artistes affichés, Media Session renseignée. Après rechargement et sans lecture, les 6 pochettes sont bien affichées dans la liste et dans « Écoutés récemment ».

## F16 — Boucle A-B

* **Modifications apportées :**
  - `shared/audio/loop/ab-loop.ts` : logique pure.
    - Les bornes sont ramenées dans [0, durée], et A et B sont inversés si B précède A.
    - Une boucle dure au moins 0,5 s.
    - Une fonction décide s'il faut revenir à A.
  - `shared/audio/loop/ab-loop.service.ts` : points A et B, activation et annonce aria-live.
    - Retour à A à chaque mise à jour du temps, et image par image pendant la lecture. La position est extrapolée selon la vitesse de lecture, pour revenir pile sur B.
    - La boucle est effacée au changement de morceau.
  - `player.service.ts` : nouvelle méthode `setLoopGuard`. Quand la boucle est active, il n'y a ni préchargement, ni fondu enchaîné, ni passage au morceau suivant.
  - Interface :
    - boutons A, B et Boucle, avec les temps « 0:10 → 0:12 » ;
    - zone surlignée sur la forme d'onde et sur la barre de progression ;
    - Maj+glisser sur la forme d'onde pour choisir la zone ;
    - raccourcis `[`, `]` et `\`.
* **Défauts trouvés par le sous-agent de test, puis corrigés :**
  - **Raccourcis inaccessibles en AZERTY** : `[`, `]` et `\` demandent ⌥ sur Mac ou AltGr sur Windows, et les raccourcis rejetaient toute touche Alt. Ces caractères sont maintenant reconnus avec ⌥ et AltGr. Ctrl seul et Cmd restent laissés au navigateur.
  - **Reprise après une pause** : la lecture revenait à A dès la reprise, parce que le calcul de la position repartait de l'instant de la pause. Il repart maintenant de l'instant de la reprise.
  - **Mise en mémoire tampon** : la position calculée continuait d'avancer pendant que le son attendait des données, d'où un retour à A trop tôt. L'avance calculée est maintenant limitée à 1 s après la dernière position connue.
  - **Points posés avant que la durée soit connue** : ils étaient ramenés à 0. Ils sont maintenant gardés tels quels et ajustés quand la durée arrive.
  - **Borne invalide** : une borne non numérique faisait perdre la borne valide.
* **Limites connues :**
  - Le retour à A est un simple saut de position, sans fondu : un léger clic peut s'entendre.
  - Les boucles ne sont pas mémorisées par morceau.
  - Sur grand écran, la vue « En cours » affiche aussi la barre de lecture, donc les annonces aria-live sont lues deux fois.
  - Le choix de la zone sur la forme d'onde demande Maj : au toucher, il ne reste que les boutons.
* **Vérifications :**
  - Frontend : 2736 tests sur 2736 réussis, dont 66 tests adverses, et `ng build` réussit.
  - Dans le navigateur :
    - A et B posés avec ⌥⇧( et ⌥⇧), comme sur un clavier AZERTY ;
    - la lecture boucle bien entre 0:10 et 0:12 (relevé toutes les 250 ms) ;
    - la zone est surlignée sur la forme d'onde.

## Déploiement (frontend sur Vercel, API sur Railway)

* **Objectif :** mettre Sillon en ligne sans modifier le backend.
* **Choix de l'architecture :**
  - **Frontend Angular sur Vercel.** Les fichiers produits par `ng build` (`dist/gpc/browser`) y sont publiés.
  - **API Express sur Railway.** Railway est retenu pour son disque persistant (« volume ») monté sur `/app/data/uploads`, où le backend écrit les MP3 avec `multer.diskStorage`.
  - **Base MongoDB Atlas**, inchangée.
  - Vercel n'est pas utilisé pour l'API : ses fonctions serverless limitent les requêtes à 4,5 Mo, alors que les MP3 font de 6 à 25 Mo, et elles n'ont pas de disque persistant.
* **Modifications apportées** (frontend uniquement) :
  - `frontend-starter/vercel.json` (commit `173c11a`) : commandes d'installation et de build, dossier publié, et renvoi de toutes les adresses vers `index.html`. Sans ce renvoi, rafraîchir `/tracks` ou `/effects` donne une erreur 404.
  - `shared/interceptors/api-base-url.interceptor.ts` et `shared/config/api-base-url.ts` (commit `f1841f1`) : les appels `/api/...` sont préfixés par l'adresse de l'API quand elle est configurée. En développement, rien ne change : `ng serve` relaie toujours `/api` vers `localhost:3000` (`proxy.conf.json`).
  - `scripts/write-api-base-url.mjs` : au build sur Vercel, ce script écrit dans le code la variable d'environnement `API_BASE_URL` (l'adresse Railway). Il refuse une adresse qui ne commence pas par `https://`.
  - Le frontend appelle l'API **directement**, sans passer par le relais de Vercel limité à 4,5 Mo. Le backend accepte déjà les appels d'une autre origine (`app.use(cors())`).
* **Erreurs rencontrées et résolution :**
  - **Railway :** « Failed to parse your service config. `buildCommand` and `startCommand` cannot be the same ». La même commande `node src/server.js` avait été mise dans les deux champs. Correction : commande de build vide et commande de démarrage `node src/server.js`, avec le dossier racine `backend`.
  - **Vercel :** l'inscription échouait avec `POST https://sillon-silk.vercel.app/api/auth/register → 405 Method Not Allowed`, vu dans l'onglet Network. L'appel partait vers Vercel, qui n'a pas d'API, parce que l'intercepteur n'était pas encore poussé. Correction : commit `f1841f1`, variable `API_BASE_URL` définie sur Vercel, puis redéploiement.
* **Persistance des morceaux :** les métadonnées (titre, taille, propriétaire) sont dans Atlas et persistent toujours. Les fichiers MP3, eux, ne persistent que si le volume Railway est monté exactement sur `/app/data/uploads`. Sinon, ils sont effacés à chaque redéploiement.
  - Test proposé : importer un morceau, redéployer, puis relancer le même morceau.
* **Vérifications :**
  - `npx ng test` : 2545 tests sur 2545 réussis au moment du déploiement, dont 3 tests de l'intercepteur (adresse vide, adresse configurée, autres URL laissées intactes).
  - `ng build` réussit.
  - Le script refuse `http://` et retire le `/` final.

## Captures d'écran du projet

Captures faites dans le navigateur intégré, sur la version locale (`http://localhost:4300`, API locale), le 16 décembre 2026.

| Capture | Ce qu'elle montre |
|---|---|
| [01-bibliotheque.jpg](docs/captures/01-bibliotheque.jpg) | Bibliothèque : vraies pochettes ID3 (F19), « Écoutés récemment », durées, BPM (F17), barre de lecture avec forme d'onde (F14) et boutons A-B (F16). |
| [02-en-cours-boucle-ab.jpg](docs/captures/02-en-cours-boucle-ab.jpg) | Vue « En cours » : pochette, artiste, badge BPM, boucle A-B active (0:20 → 0:25) surlignée sur la forme d'onde. |
| [03-studio-ambiances.jpg](docs/captures/03-studio-ambiances.jpg) | Studio, onglet « Ambiances » : vitesse, conservation de la hauteur, fondu enchaîné, chaîne de signal et vu-mètres IN/OUT. |
| [04-studio-egaliseur.jpg](docs/captures/04-studio-egaliseur.jpg) | Égaliseur 10 bandes en courbe, avec le preset « Électro ». |
| [05-export-wav.jpg](docs/captures/05-export-wav.jpg) | Export WAV terminé (F18), avec la notification sur la réduction du volume pour éviter la saturation. |
| [06-profil.jpg](docs/captures/06-profil.jpg) | Page « Mon profil » : statistiques (6 morceaux, 49,7 Mo) et morceaux écoutés récemment. |
| [07-mobile.jpg](docs/captures/07-mobile.jpg) | Interface mobile (390 px) : liste, mini-lecteur et barre d'onglets (UX2). |

![Bibliothèque](docs/captures/01-bibliotheque.jpg)
![Boucle A-B dans la vue En cours](docs/captures/02-en-cours-boucle-ab.jpg)
![Égaliseur](docs/captures/04-studio-egaliseur.jpg)
![Export WAV](docs/captures/05-export-wav.jpg)

## Requêtes observées dans Network (projet)

Relevé fait le 16 décembre 2026 avec l'outil réseau du navigateur intégré, pendant la navigation entre la bibliothèque, la vue « En cours », le Studio et le profil :

| Requête | Statut | Rôle |
|---|---|---|
| `GET /api/users/me` | 200 | Profil de l'utilisateur connecté (page « Mon profil »). |
| `GET /api/tracks?page=1&limit=20` | 200 | Page de la bibliothèque. |
| `GET /api/tracks?page=1&limit=50` | 200 | Statistiques du profil (nombre de morceaux, espace utilisé). |
| `GET /api/tracks/:id/audio` | 200 | Fichier MP3 récupéré avec le jeton JWT (`Authorization: Bearer`, ajouté par `authInterceptor`), puis lu depuis un Blob. |

* **Aucune requête pour les effets, les playlists, les réglages, le BPM ou les pochettes.** Tout ce traitement se fait dans le navigateur (Web Audio, IndexedDB, localStorage), ce qui confirme que le backend n'a pas été touché.
* **Observation :** à l'ouverture de la bibliothèque, un `GET /api/tracks/:id/audio` part pour **chaque** morceau, soit les 6 fichiers (environ 50 Mo). Ces fichiers servent à calculer les durées (UX3). C'est acceptable en local, mais coûteux en ligne. Une amélioration possible serait de ne lire que l'en-tête des MP3, ou de calculer la durée seulement au premier affichage.

## Synthèse du projet

| Étape | Commit | Tests frontend après l'étape |
|---|---|---|
| Plan du projet | `3c4666a` | — |
| F0 — Outillage de test (fausse Web Audio API) | `92ccdb7` | 52 |
| F1 — Moteur audio | `19b4877` | 87 |
| F2 — File d'attente et barre de lecture | `f8a34bf` | 159 |
| F3 — Raccourcis clavier et Media Session | `2345b6e` | 227 |
| F4 — Égaliseur 10 bandes | `f7b5f2f` | 289 |
| F5 — Visualiseur | `b4d520e` | 342 |
| F6 — Pédalier (compresseur, écho, distorsion) | `40033d7` | 463 |
| F7 — Réverbération par convolution, presets | `4151925` | 545 |
| F8 — Chorus, flanger, phaser, trémolo | `f39541a` | 636 |
| F9 — Balance et son 8D | `a52567d` | 721 |
| UI1 à UI4 — Thème studio sombre, bibliothèque, barre de lecture, MilkDrop (WebGL2), Studio | `bacea5e` → `e7c7f46` | 1143 |
| F10 — Vitesse, hauteur, ambiances | `3556d3f` | 1276 |
| F11 — Bitcrusher (AudioWorklet), karaoké | `7361761` | 1388 |
| F12 — « Mes réglages » (IndexedDB) | `c7a3546` | 1523 |
| F13 — Playlists (IndexedDB) | `2aa8514` | 1644 |
| F14 — Forme d'onde cliquable | `034ad4f` | 1727 |
| F15 — Fondu enchaîné | `1cd438f` | 1803 |
| UX1 à UX4 — Effets globaux, mobile, bibliothèque v2, Studio en onglets | `14b0f1d` → `3d52469` | 2195 |
| Page « Mon profil » v2 | `031715a` | 2318 |
| F18 — Export WAV avec effets | `8075325` | 2433 |
| F17 — Détection du BPM | `4e43abb` | 2542 |
| Déploiement (Vercel, API configurable) | `173c11a`, `f1841f1` | 2545 |
| F19 — Tags ID3 et pochettes | `d98e906` | 2652 |
| F16 — Boucle A-B | `243ca53` | 2736 |

* **Bilan chiffré :**
  - 20 fonctionnalités prévues au plan (F0 à F19), toutes réalisées, plus les refontes UI et UX, le profil et le déploiement.
  - 2736 tests frontend répartis dans 149 fichiers, tous réussis.
  - 96 tests portent le titre « non-régression » : chacun correspond à un défaut trouvé par un sous-agent de test, puis corrigé.
  - Les 7 tests backend du TP3 sont inchangés, comme le backend.
* **Ce que la méthode à deux sous-agents a apporté :** l'implémentation rapide passait toujours ses propres tests. Ce sont les tests adverses qui ont trouvé les vrais défauts :
  - des courses entre requêtes : changement de compte pendant un chargement, suppression pendant une lecture de tags ;
  - des cas limites audio : note tenue prise pour un tempo, swing, NaN dans les échantillons, saturation à l'export ;
  - des problèmes d'accessibilité : focus perdu après annulation, image cassée annoncée par le lecteur d'écran ;
  - un défaut propre à l'utilisateur : raccourcis impossibles à taper sur un clavier AZERTY.
* **Limites qui restent :**
  - Les données locales (playlists, réglages, BPM, pochettes) ne suivent pas d'un appareil à l'autre.
  - Les noms de fichiers accentués sont mal décodés par le backend (`Ã©`), qu'on ne peut pas modifier.
  - Toute la bibliothèque est téléchargée pour calculer les durées (voir « Requêtes observées dans Network »).
