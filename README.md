# Carte interactive — Évolution économique de la CC du Sud-Artois (2000–2025)

Application web **100 % statique** permettant aux maires et élus de la **Communauté de communes du Sud-Artois** (SIREN `200035442`, 64 communes) de visualiser l'évolution des établissements actifs, ouvertures et fermetures entre **2000 et 2025**, et de la comparer à l'**Attribution de Compensation (AC)** reversée par l'EPCI.

## Structure du projet

```text
.
├── .github/workflows/deploy.yml   # Déploiement automatique sur GitHub Pages
├── data/
│   ├── ac_communes.csv            # Montants d'AC par commune (éditable)
│   └── sirene/                    # Fichiers Parquet Sirene locaux (ignorés par Git)
├── docs/                          # Site statique servi par GitHub Pages
│   ├── index.html
│   ├── app.js
│   ├── style.css
│   └── data/
│       ├── communes_contours.geojson
│       └── donnees_sud_artois.json
├── scripts/
│   └── build_data.py              # Pipeline DuckDB + geo.api.gouv.fr
├── requirements.txt
└── .gitignore
```

## 1. Installation des dépendances Python

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

## 2. Générer les données

### Option A — Mode simulation (`--mock`)
Permet de tester immédiatement l'interface sans télécharger les fichiers Sirene :

```bash
python3 scripts/build_data.py --mock
```

### Option B — Données réelles Insee (Base Sirene Parquet + DuckDB)
1. Téléchargez les fichiers Parquet officiels de la base Sirene depuis [data.gouv.fr (Base Sirene des entreprises et de leurs établissements)](https://www.data.gouv.fr/fr/datasets/base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret/) dans `data/sirene/` :
   - `StockEtablissement.parquet`
   - `StockEtablissementHistorique.parquet`
   - `StockEtablissementLiensSuccession.parquet` *(optionnel, recommandé pour exclure les simples transferts/reprises)*

   Exemple avec `curl` (liens permanents `object.files.data.gouv.fr`) :
   ```bash
   mkdir -p data/sirene
   curl -L -o data/sirene/StockEtablissement.parquet \
     https://object.files.data.gouv.fr/data-pipeline-api/sirene/stock/StockEtablissement_utf8.parquet
   curl -L -o data/sirene/StockEtablissementHistorique.parquet \
     https://object.files.data.gouv.fr/data-pipeline-api/sirene/stock/StockEtablissementHistorique_utf8.parquet
   curl -L -o data/sirene/StockEtablissementLiensSuccession.parquet \
     https://object.files.data.gouv.fr/data-pipeline-api/sirene/stock/StockEtablissementLiensSuccession_utf8.parquet
   ```

2. Lancez le pipeline DuckDB :
   ```bash
   python3 scripts/build_data.py
   ```

## 3. Renseigner l'Attribution de Compensation (`data/ac_communes.csv`)

Le fichier `data/ac_communes.csv` est automatiquement généré avec les 64 communes de la CC du Sud-Artois (`code_insee,nom,ac_euros`).
1. Remplissez la colonne `ac_euros` avec les montants annuels officiels (issus du rapport CLECT ou du budget de la CC Sud-Artois).
2. Relancez `python3 scripts/build_data.py` (ou `--mock`) pour recalculer automatiquement le ratio `ac_par_entreprise_active` dans `docs/data/donnees_sud_artois.json`.

## 4. Tester en local

```bash
python3 -m http.server 8000 -d docs
```
Puis ouvrez `http://localhost:8000`.

## 5. Déploiement GitHub Pages

Le workflow `.github/workflows/deploy.yml` publie automatiquement le dossier `docs/` sur GitHub Pages à chaque push sur `main`.
Dans les paramètres du dépôt GitHub (**Settings → Pages → Source**), sélectionnez **GitHub Actions** (ou **Deploy from a branch** → `main` / `/docs`).
