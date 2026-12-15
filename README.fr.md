<img src="src/renderer/logo.svg" alt="" width="96">

# DiskSweep

[![CI](https://github.com/chbenamrane/disksweep/actions/workflows/ci.yml/badge.svg)](https://github.com/chbenamrane/disksweep/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Un nettoyeur d'espace disque pour Windows qui montre ce qu'il va supprimer, ne supprime que ce que vous cochez et confirmez, et ne suit jamais les jonctions ni les liens symboliques.**

**[Télécharger l'installateur Windows](https://github.com/chbenamrane/disksweep/releases/latest)** (non signé)

[English version](README.md)

![DiskSweep affichant les fichiers de cache avant suppression (données de démonstration)](docs/screenshot.png)

## Ce qu'il nettoie

- Sans droits administrateur : fichiers temporaires, caches des navigateurs (ni cookies, ni mots de passe, ni historique), miniatures, shaders DirectX, rapports d'erreurs, caches npm / pip / Yarn, corbeille.
- Avec droits administrateur (UAC) : `C:\Windows\Temp`, résidus de Windows Update, Optimisation de la distribution, `Windows.old`, anciens composants (WinSxS), journaux et vidages système.

`Windows.old` et la corbeille peuvent contenir des fichiers personnels : vérifiez avant de confirmer. La suppression est définitive.

## Installation

Il faut Windows 10 ou 11, Node.js 22 ou plus récent, et Git.

```powershell
git clone https://github.com/chbenamrane/disksweep.git
```

```powershell
cd disksweep
```

```powershell
npm install
```

```powershell
npm start
```

Pour fabriquer l'installateur (`dist/DiskSweep-Setup-<version>.exe`, non signé) :

```powershell
npm run dist
```

## Utilisation

1. Cliquez sur **Analyser**.
2. Si besoin, **Analyser les dossiers système** (fenêtre UAC).
3. Ouvrez une catégorie pour voir ses fichiers, puis cochez ce qu'il faut nettoyer. Rien n'est coché par défaut.
4. Ou cochez **Tout sélectionner**. **Lancer le nettoyage…**, puis confirmez.

Les détails techniques, les règles de sécurité et les tests sont décrits dans la [version anglaise](README.md).

## Licence

[MIT](LICENSE)
