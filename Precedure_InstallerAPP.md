# Comment installer BoLac (appli native Android) sur ton téléphone

Ce fichier explique comment installer — ou mettre à jour — la version native
de BoLac sur ton téléphone Android, sans câble USB et sans aide.

## Où trouver le fichier à installer

Le fichier s'appelle **`BoLac.apk`**, il se trouve dans le dossier :

```
D:\OneDrive\Documents\Application web\BoLac\bolac-code\BoLac-app\BoLac.apk
```

Ce dossier est synchronisé automatiquement par OneDrive — le fichier
apparaît donc aussi sur ton téléphone via l'appli OneDrive, sans rien faire
de plus. Chaque fois que Claude met à jour l'appli native, ce même fichier
est remplacé par la nouvelle version.

## Étapes d'installation (ou de mise à jour)

1. Sur ton téléphone, ouvre l'appli **OneDrive**.
2. Navigue vers **Documents → Application web → BoLac → bolac-code → BoLac-app**.
3. Touche **BoLac.apk** (télécharge-le si OneDrive te le demande), puis
   touche **Ouvrir**.
4. **La toute première fois seulement**, Android va probablement bloquer
   l'installation avec un message du genre *« Pour votre sécurité, votre
   téléphone n'est pas autorisé à installer des applications inconnues
   depuis cette source »*.
   - Touche **Paramètres** dans ce message.
   - Active **« Autoriser depuis cette source »** pour l'appli OneDrive.
   - Reviens en arrière et touche de nouveau le fichier `BoLac.apk`.
5. Touche **Installer**.

C'est tout ! Les fois suivantes (mises à jour), Android reconnaît que
c'est toujours BoLac et remplace simplement l'ancienne version — **tes
trajets, waypoints et photos déjà enregistrés dans l'appli native restent
intacts**, pas besoin de désinstaller entre deux versions.

## Une seule exception : la version du 16 décembre 2026

L'ancienne clé de signature a été perdue (disque C: effacé). Pour passer à la
version du 16 décembre 2026, il faut donc **désinstaller une fois** l'ancienne
application, ce qui efface ses données :

1. Vérifie que la sauvegarde `.zip` existe dans OneDrive, sous
   `Application web/BoLac/BoLac-donnees/2026-12-16/`, et qu'aucun trajet n'a été
   enregistré depuis.
2. Désinstalle BoLac, puis installe `BoLac.apk` (étapes ci-dessus).
3. Dans BoLac : **Sauvegarde → Choisir un fichier à importer**, et choisis le
   `.zip`.

## Sauvegarder ses données

**Sauvegarde → Télécharger la sauvegarde (.zip)**, puis choisis **OneDrive** dans
la fenêtre de partage. À faire après tes sorties : c'est la seule copie de tes
trajets en dehors du téléphone.

## Construire une nouvelle version (notes pour Claude)

- **Organisation des dossiers :** `Application web/BoLac/` contient trois
  dossiers : `bolac-code/` (le code et le dépôt Git), `BoLac-cle/` (la clé de
  signature) et `BoLac-donnees/` (copies de données privées). Ne jamais faire
  `git init` dans `BoLac/` : seul `bolac-code/` est un dépôt.
- **Clé de signature :** `Application web/BoLac/BoLac-cle/` (hors du dépôt Git).
  `android/app/build.gradle` la cherche à `../../BoLac-cle/` depuis `android/`,
  donc elle doit rester à côté de `bolac-code/`. Ne jamais la remplacer ni la
  supprimer. La construction échoue volontairement si elle est absente.
- **Outils** (sur C:, à réinstaller s'ils disparaissent) : JDK 21 et SDK Android
  (`platforms;android-36`, `build-tools;35.0.0` et `36.0.0`). Le chemin du SDK
  va dans `android/local.properties` (`sdk.dir=...`).
- **Commandes :** `npm run build`, puis `npx cap sync android`, puis
  `gradlew.bat assembleDebug` dans `android/`, avec `JAVA_HOME` sur le JDK 21.
- **Résultat :** `%LOCALAPPDATA%/BoLac-build/app/outputs/apk/debug/app-debug.apk`,
  à copier sous `BoLac-app/BoLac.apk`.
- **Version « debug » voulue :** elle permet de récupérer les données par câble
  USB (adb, puis DevTools de la WebView) si la sauvegarde ne fonctionne pas.

## Petit rappel : PWA vs appli native

Il y a deux façons d'avoir BoLac sur ton téléphone, et elles ne partagent
**pas** leurs données entre elles :

- **La PWA** (celle installée depuis le navigateur / bo-lac-lac.vercel.app)
  — se met à jour toute seule, mais le suivi GPS peut s'interrompre si
  l'écran se verrouille pendant un enregistrement.
- **L'appli native** (celle de ce fichier `BoLac.apk`) — c'est celle à
  utiliser pour enregistrer de vraies sorties, le suivi GPS continue même
  écran verrouillé. Se met à jour seulement quand tu réinstalles le
  fichier `BoLac.apk` (voir ci-dessus).

Si un jour tu as des trajets dans l'une et pas dans l'autre : dans
l'appli d'où viennent les trajets, va dans **Sauvegarde → Télécharger la
sauvegarde (.zip)**, puis dans l'autre appli, **Sauvegarde → Importer**
ce fichier .zip.
