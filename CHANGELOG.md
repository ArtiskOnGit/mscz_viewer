# Historique des versions

Les APK de chaque version sont dans les [Releases GitHub](https://github.com/ArtiskOnGit/mscz_viewer/releases) ; l'application web (iPhone, navigateurs) est mise à jour en même temps. Les versions antérieures à la 0.12.1 sont décrites dans leurs releases et dans l'historique git.

## Série 0.12.1 → 0.12.4 — « Ouvrir avec… » sur Android (2026-12-01)

**Contexte.** Un utilisateur sous **Android 16** (Samsung, gestionnaire **« Mes fichiers »**) ne pouvait pas ouvrir un `.mscz` directement avec Pupitre : l'application n'était pas proposée dans « Ouvrir avec », alors que « Partager → Pupitre » fonctionnait. Quatre versions ont été nécessaires, chacune corrigeant une couche du problème, au fil de ses retours.

### 0.12.1 — Types de fichiers élargis

- **Problème.** Le `.mscz` n'a pas de type MIME officiel : chaque application en invente un. Pupitre ne déclarait qu'une liste de 8 types précis (`application/octet-stream`, `application/zip`, `application/x-musescore`…), et Android ne propose une application que si le type annoncé figure dans sa déclaration.
- **Correction.** Les filtres « Ouvrir avec », « Partager » et « Partager plusieurs fichiers » acceptent **tous les types `application/*`** et `text/xml`.
- **Effet de bord assumé.** Pupitre est aussi proposé pour d'autres documents (PDF, APK…) ; l'import les refuse avec « type de fichier non pris en charge ».
- **Résultat chez l'utilisateur.** Pupitre apparaissait pour les `.apk` et `.pdf`, mais toujours pas pour les `.mscz`.

### 0.12.2 — Reconnaissance par extension

- **Hypothèse.** Samsung « Mes fichiers » annonce un type imprévisible pour les extensions inconnues, mais ses liens contiennent le chemin du fichier.
- **Correction.** Filtre « Ouvrir avec » par **extension** (`.mscz`, `.mscx`, `.mxl`, `.musicxml`, `pathPattern`, avec des variantes pour les noms contenant plusieurs points), quel que soit le type annoncé (`mimeType="*/*"`).
- **Résultat chez l'utilisateur.** Toujours pas de Pupitre pour les `.mscz`.

### 0.12.3 — Filtre sans type

- **Cause trouvée.** Pour une extension inconnue, Samsung envoie le fichier **sans aucun type MIME**. Or, sur Android, un filtre qui déclare un type (même `*/*`) ne correspond **jamais** à une demande sans type.
- **Correction.** Ajout d'un filtre par extension **sans `mimeType`**, et de `text/*` dans le filtre général (cas « Ouvrir en tant que : Texte »).
- **Résultat chez l'utilisateur.** Pupitre s'ouvrait bien, mais affichait « *1000009384 : unsupported file type* ».

### 0.12.4 — Lecture du fichier par Android (ContentResolver)

- **Cause trouvée.** Samsung transmet un lien interne de la médiathèque Android, `content://media/external/file/1000009384` : **sans nom ni extension** (« 1000009384 » est le numéro interne du fichier). Pupitre le lisait avec une méthode générique (`@capacitor/filesystem`, puis le serveur local de la WebView) qui ne renvoyait **pas le contenu du fichier** — très probablement une page de l'application elle-même. Faute de nom et de contenu valide, le format n'était pas reconnu.
- **Correction.**
  - Nouveau module Android natif **`OpenedFilePlugin`** : il lit le fichier par la voie standard d'Android (`ContentResolver`), récupère son **vrai nom** (`DISPLAY_NAME`, ex. « Stay With Me.mscz »), son type, sa taille, et son contenu exact (limite 50 Mo). Les anciennes méthodes restent en secours ; une page HTML reçue à la place du fichier est refusée.
  - Reconnaissance du format **par le contenu d'abord** (archive ZIP contenant un `.mscx` → `.mscz`, `META-INF/container.xml` → `.mxl`, XML MuseScore ou MusicXML), puis par l'extension, puis par le type MIME. Un fichier reçu sans extension est enregistré avec la bonne (ex. `1000009384.mscz`).
  - **Message d'erreur détaillé** pour les fichiers reçus d'une autre application : raison (lecture impossible, fichier vide, trop gros, contenu non reconnu) et une ligne « Détails » (nom et type reçus, taille, méthode de lecture qui a fonctionné ou échoué), en français et en anglais.
- **Vérifications.** 331 tests unitaires (dont : partitions MuseScore 3.6, 4.5 et 4.7 renommées « 1000009384 », lecture native simulée, démarrage à froid et à chaud, page HTML refusée, fichier trop gros ou vide) ; code Android compilé par la CI GitHub.
- **À confirmer sur l'appareil** : toucher un `.mscz` dans Samsung « Mes fichiers », application fermée puis en arrière-plan.

**Documentation associée** : [docs/TESTS_APPAREIL.md](docs/TESTS_APPAREIL.md) (retours de l'utilisateur, étape par étape) et le complément de l'ADR-024 dans [docs/DECISIONS.md](docs/DECISIONS.md).
