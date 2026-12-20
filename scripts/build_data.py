#!/usr/bin/env python3
"""
Pipeline de préparation des données pour l'observatoire de la
Communauté de communes du Sud-Artois (2010–2025) :
  - Contours & communes via geo.api.gouv.fr
  - Établissements Sirene (Insee Parquet via DuckDB) sur 2010–2025
  - Attributions de Compensation (AC) & Dépenses d'équipement (travaux)
    via les balances comptables DGFiP 2010–2025 (data.economie.gouv.fr)

Usage :
  - Mode réel (Parquet Sirene + balances DGFiP) :
      python scripts/build_data.py
  - Mode simulation sans fichiers Sirene :
      python scripts/build_data.py --mock
  - Rafraîchir le cache DGFiP depuis l'API data.economie.gouv.fr :
      python scripts/build_data.py --refresh-dgfip
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import random
import sys
from pathlib import Path
from typing import Any

import duckdb
import requests

EPCI_SEARCH_URL = "https://geo.api.gouv.fr/epcis?nom=Sud-Artois"
EPCI_COMMUNES_URL = (
    "https://geo.api.gouv.fr/epcis/{siren}/communes?format=geojson&geometry=contour"
)
DGFIP_BASE_URL = (
    "https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/"
    "balances-comptables-des-communes-en-{year}/records"
)
DEFAULT_SIREN_EPCI = "200035442"
YEARS = list(range(2010, 2026))
AC_START_YEAR = 2017

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
SIRENE_DIR = DATA_DIR / "sirene"
AC_CSV_PATH = DATA_DIR / "ac_communes.csv"
DGFIP_CACHE_PATH = DATA_DIR / "dgfip_2010_2025.json"
DOCS_DATA_DIR = ROOT_DIR / "docs" / "data"
CONTOURS_OUT = DOCS_DATA_DIR / "communes_contours.geojson"
STATS_OUT = DOCS_DATA_DIR / "donnees_sud_artois.json"


def ring_area_and_centroid(ring: list[list[float]]) -> tuple[float, float, float]:
    """Calcule l'aire signée et le centroïde (lon, lat) d'un anneau GeoJSON."""
    if len(ring) < 3:
        lon = sum(p[0] for p in ring) / max(len(ring), 1)
        lat = sum(p[1] for p in ring) / max(len(ring), 1)
        return 0.0, lon, lat

    area_acc = 0.0
    cx_acc = 0.0
    cy_acc = 0.0
    for i in range(len(ring) - 1):
        x0, y0 = ring[i][0], ring[i][1]
        x1, y1 = ring[i + 1][0], ring[i + 1][1]
        cross = x0 * y1 - x1 * y0
        area_acc += cross
        cx_acc += (x0 + x1) * cross
        cy_acc += (y0 + y1) * cross

    area = area_acc * 0.5
    if abs(area) < 1e-12:
        lon = sum(p[0] for p in ring) / len(ring)
        lat = sum(p[1] for p in ring) / len(ring)
        return 0.0, lon, lat

    return abs(area), cx_acc / (6.0 * area), cy_acc / (6.0 * area)


def compute_geometry_centroid(geometry: dict[str, Any]) -> list[float]:
    """Retourne [lat, lon] du centroïde d'un Polygon ou MultiPolygon GeoJSON."""
    gtype = geometry.get("type")
    coords = geometry.get("coordinates", [])

    if gtype == "Polygon" and coords:
        _, lon, lat = ring_area_and_centroid(coords[0])
        return [round(lat, 6), round(lon, 6)]

    if gtype == "MultiPolygon" and coords:
        total_area = 0.0
        weighted_lon = 0.0
        weighted_lat = 0.0
        for poly in coords:
            if not poly:
                continue
            area, lon, lat = ring_area_and_centroid(poly[0])
            total_area += area
            weighted_lon += area * lon
            weighted_lat += area * lat
        if total_area > 0:
            return [
                round(weighted_lat / total_area, 6),
                round(weighted_lon / total_area, 6),
            ]
        _, lon, lat = ring_area_and_centroid(coords[0][0])
        return [round(lat, 6), round(lon, 6)]

    return [50.103, 2.851]


def round_coords(coords: Any, precision: int = 5) -> Any:
    """Réduit la précision des coordonnées GeoJSON pour alléger le fichier."""
    if isinstance(coords, (int, float)):
        return round(coords, precision)
    if isinstance(coords, list):
        return [round_coords(c, precision) for c in coords]
    return coords


def fetch_epci_siren() -> tuple[str, str]:
    """Vérifie et récupère le code SIREN exact de la CC Sud-Artois."""
    try:
        resp = requests.get(EPCI_SEARCH_URL, timeout=15)
        resp.raise_for_status()
        epcis = resp.json()
        for epci in epcis:
            if "sud" in epci.get("nom", "").lower() and "artois" in epci.get("nom", "").lower():
                return epci["code"], epci["nom"]
    except requests.RequestException as exc:
        print(f"[Avertissement] Recherche EPCI impossible ({exc}), utilisation du SIREN {DEFAULT_SIREN_EPCI}.")
    return DEFAULT_SIREN_EPCI, "CC du Sud Artois"


def fetch_communes_geojson(siren: str) -> dict[str, Any]:
    """Récupère les communes et contours GeoJSON depuis geo.api.gouv.fr."""
    url = EPCI_COMMUNES_URL.format(siren=siren)
    resp = requests.get(url, timeout=30)
    resp.raise_for_status()
    raw = resp.json()

    features = []
    for feat in raw.get("features", []):
        props = feat.get("properties", {})
        geom = feat.get("geometry", {})
        centroid = compute_geometry_centroid(geom)
        clean_geom = {
            "type": geom.get("type"),
            "coordinates": round_coords(geom.get("coordinates"), 5),
        }
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "code": props["code"],
                    "nom": props["nom"],
                    "population": props.get("population", 0),
                    "centroid": centroid,
                },
                "geometry": clean_geom,
            }
        )

    features.sort(key=lambda f: f["properties"]["nom"])
    return {"type": "FeatureCollection", "features": features}


def fetch_dgfip_balances(
    communes: list[dict[str, Any]], refresh: bool = False
) -> dict[str, dict[str, dict[str, float]]]:
    """
    Récupère pour chaque commune et chaque année (2010–2025) depuis data.economie.gouv.fr :
      - ac : Attribution de Compensation nette = obnetcre(73211) - obnetdeb(739211, 739111)
      - eq : Dépenses d'équipement / travaux = SUM(obnetdeb) sur comptes 20*, 21*, 23* hors 204*
    """
    if DGFIP_CACHE_PATH.exists() and not refresh:
        print(f"   -> Chargement du cache DGFiP ({DGFIP_CACHE_PATH.relative_to(ROOT_DIR)})")
        with DGFIP_CACHE_PATH.open("r", encoding="utf-8") as f:
            return json.load(f)

    codes_5 = [c["code"] for c in communes]
    codes_set = set(codes_5)
    insee3_str = [c[2:] for c in codes_5]
    insee3_int = [str(int(c[2:])) for c in codes_5]

    result: dict[str, dict[str, dict[str, float]]] = {
        c: {str(y): {"ac": 0.0, "eq": 0.0} for y in YEARS} for c in codes_5
    }

    session = requests.Session()

    for year in YEARS:
        url = DGFIP_BASE_URL.format(year=year)
        if year <= 2015:
            dept_filter = "ndept='62' AND budget='BP'"
            insee_list = ",".join(f"'{x}'" for x in insee3_str)
        elif year <= 2018:
            dept_filter = "ndept='062' AND cbudg=1"
            insee_list = ",".join(insee3_int)
        else:
            dept_filter = "ndept='062' AND cbudg='1'"
            insee_list = ",".join(f"'{x}'" for x in insee3_str)

        # 1) Attributions de compensation (73211, 739211, 739111)
        ac_where = (
            f"{dept_filter} AND insee IN ({insee_list}) "
            "AND compte IN ('73211','739211','739111')"
        )
        offset = 0
        while True:
            resp = session.get(
                url,
                params={"where": ac_where, "limit": 100, "offset": offset},
                timeout=30,
            )
            resp.raise_for_status()
            rows = resp.json().get("results", [])
            for row in rows:
                code5 = "62" + str(row["insee"]).zfill(3)
                if code5 not in codes_set:
                    continue
                compte = str(row.get("compte", ""))
                if compte == "73211":
                    result[code5][str(year)]["ac"] += float(row.get("obnetcre") or 0.0)
                elif compte in ("739211", "739111"):
                    result[code5][str(year)]["ac"] -= float(row.get("obnetdeb") or 0.0)
            if len(rows) < 100:
                break
            offset += 100

        # 2) Dépenses d'équipement / travaux (comptes 20*, 21*, 23* hors 204*)
        eq_where = (
            f"{dept_filter} AND insee IN ({insee_list}) "
            "AND (startswith(compte,'20') OR startswith(compte,'21') OR startswith(compte,'23')) "
            "AND NOT startswith(compte,'204')"
        )
        resp_eq = session.get(
            url,
            params={
                "select": "insee, sum(obnetdeb) as equip",
                "where": eq_where,
                "group_by": "insee",
                "limit": 100,
            },
            timeout=30,
        )
        resp_eq.raise_for_status()
        for row in resp_eq.json().get("results", []):
            code5 = "62" + str(row["insee"]).zfill(3)
            if code5 in codes_set:
                result[code5][str(year)]["eq"] = round(float(row.get("equip") or 0.0), 2)

        # Arrondi AC
        for code5 in codes_5:
            result[code5][str(year)]["ac"] = round(result[code5][str(year)]["ac"], 2)

        print(f"   -> Balances DGFiP {year} récupérées.")

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with DGFIP_CACHE_PATH.open("w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, separators=(",", ":"))

    return result


def sync_ac_csv(
    communes: list[dict[str, Any]], dgfip: dict[str, dict[str, dict[str, float]]]
) -> None:
    """Exporte les AC 2025 officielles DGFiP dans data/ac_communes.csv."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with AC_CSV_PATH.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["code_insee", "nom", "ac_euros"])
        for c in communes:
            code = c["code"]
            val = dgfip[code]["2025"]["ac"]
            val_str = f"{val:.2f}".rstrip("0").rstrip(".") if val != 0 else "0"
            writer.writerow([code, c["nom"], val_str])


def build_mock_stats(communes: list[dict[str, Any]]) -> dict[str, dict[int, dict[str, int]]]:
    """Génère des statistiques simulées 2010–2025 par commune (mode --mock)."""
    rng = random.Random(200035442)
    stats: dict[str, dict[int, dict[str, int]]] = {}

    macro_trend = {
        2010: 0.01, 2011: 0.01, 2012: -0.01, 2013: -0.02, 2014: 0.00,
        2015: 0.01, 2016: 0.02, 2017: 0.02, 2018: 0.03, 2019: 0.03,
        2020: 0.01, 2021: 0.04, 2022: 0.03, 2023: 0.02, 2024: 0.01,
        2025: 0.01,
    }

    for c in communes:
        code = c["code"]
        pop = max(c.get("population") or 100, 40)
        base_2010 = max(4, int(round(pop * rng.uniform(0.06, 0.12))))
        local_drift = rng.uniform(-0.018, 0.028)

        actifs = base_2010
        commune_series: dict[int, dict[str, int]] = {}

        for year in YEARS:
            if year == 2010:
                ouvertures = max(0, int(round(actifs * rng.uniform(0.05, 0.10))))
                fermetures = max(0, int(round(actifs * rng.uniform(0.04, 0.09))))
                solde = ouvertures - fermetures
            else:
                expected_rate = macro_trend[year] + local_drift + rng.uniform(-0.03, 0.03)
                turnover = max(1, int(round(actifs * rng.uniform(0.06, 0.12))))
                solde = int(round(actifs * expected_rate))
                if solde >= 0:
                    fermetures = max(0, turnover // 2 - solde // 3)
                    ouvertures = fermetures + solde
                else:
                    ouvertures = max(0, turnover // 2 + solde // 3)
                    fermetures = ouvertures - solde
                actifs = max(1, actifs + solde)

            commune_series[year] = {
                "a": actifs,
                "o": ouvertures,
                "f": fermetures,
                "s": solde,
                "e": actifs - base_2010,
            }

        stats[code] = commune_series

    return stats


def build_sirene_stats(communes: list[dict[str, Any]]) -> dict[str, dict[int, dict[str, int]]]:
    """
    Interroge les fichiers Parquet Sirene locaux via DuckDB sur 2010–2025.
    """
    etab_path = SIRENE_DIR / "StockEtablissement.parquet"
    hist_path = SIRENE_DIR / "StockEtablissementHistorique.parquet"
    succ_path = SIRENE_DIR / "StockEtablissementLiensSuccession.parquet"

    if not etab_path.exists() or not hist_path.exists():
        raise FileNotFoundError(
            f"Fichiers Parquet Sirene introuvables dans {SIRENE_DIR}.\n"
            "Téléchargez StockEtablissement.parquet et StockEtablissementHistorique.parquet "
            "depuis data.gouv.fr (voir README.md) ou lancez avec --mock."
        )

    codes_insee = [c["code"] for c in communes]
    con = duckdb.connect(database=":memory:")
    con.execute("PRAGMA threads=4;")

    con.execute("CREATE TEMP TABLE target_communes (code VARCHAR);")
    con.executemany("INSERT INTO target_communes VALUES (?);", [(c,) for c in codes_insee])

    con.execute(
        f"""
        CREATE TEMP TABLE etab_local AS
        SELECT
            siret,
            codeCommuneEtablissement AS code_insee,
            COALESCE(
                YEAR(TRY_CAST(dateCreationEtablissement AS DATE)),
                1900
            ) AS annee_creation,
            etatAdministratifEtablissement AS etat_actuel
        FROM read_parquet('{etab_path.as_posix()}')
        WHERE codeCommuneEtablissement IN (SELECT code FROM target_communes);
        """
    )

    if succ_path.exists():
        print("   -> Prise en compte de StockEtablissementLiensSuccession.parquet...")
        con.execute(
            f"""
            CREATE TEMP TABLE transferts AS
            SELECT DISTINCT siretEtablissementPredecesseur AS siret
            FROM read_parquet('{succ_path.as_posix()}')
            WHERE (transfertSiege = TRUE OR continuiteEconomique = TRUE)
              AND siretEtablissementPredecesseur IN (SELECT siret FROM etab_local);
            """
        )
    else:
        con.execute("CREATE TEMP TABLE transferts (siret VARCHAR);")

    con.execute(
        f"""
        CREATE TEMP TABLE hist_local AS
        SELECT
            h.siret,
            TRY_CAST(h.dateDebut AS DATE) AS date_debut,
            TRY_CAST(h.dateFin AS DATE) AS date_fin,
            h.etatAdministratifEtablissement AS etat,
            LAG(h.etatAdministratifEtablissement) OVER (
                PARTITION BY h.siret ORDER BY TRY_CAST(h.dateDebut AS DATE)
            ) AS etat_prec
        FROM read_parquet('{hist_path.as_posix()}') h
        INNER JOIN etab_local e ON e.siret = h.siret
        WHERE h.dateDebut IS NOT NULL;
        """
    )

    con.execute(
        """
        CREATE TEMP TABLE fermetures_annuelles AS
        SELECT
            e.code_insee,
            YEAR(h.date_debut) AS annee,
            COUNT(DISTINCT h.siret) AS fermetures
        FROM hist_local h
        JOIN etab_local e ON e.siret = h.siret
        LEFT JOIN transferts t ON t.siret = h.siret
        WHERE h.etat = 'F'
          AND (h.etat_prec IS NULL OR h.etat_prec = 'A')
          AND t.siret IS NULL
          AND YEAR(h.date_debut) BETWEEN 2010 AND 2025
        GROUP BY e.code_insee, YEAR(h.date_debut);
        """
    )

    con.execute(
        """
        CREATE TEMP TABLE ouvertures_annuelles AS
        SELECT
            code_insee,
            annee_creation AS annee,
            COUNT(*) AS ouvertures
        FROM etab_local
        WHERE annee_creation BETWEEN 2010 AND 2025
        GROUP BY code_insee, annee_creation;
        """
    )

    con.execute(
        """
        CREATE TEMP TABLE annees AS
        SELECT UNNEST(RANGE(2010, 2026)) AS annee;
        """
    )

    con.execute(
        """
        CREATE TEMP TABLE actifs_annuels AS
        SELECT
            e.code_insee,
            a.annee,
            COUNT(DISTINCT e.siret) AS actifs
        FROM annees a
        JOIN etab_local e
          ON e.annee_creation <= a.annee
        JOIN hist_local h
          ON h.siret = e.siret
         AND h.etat = 'A'
         AND h.date_debut <= MAKE_DATE(a.annee, 12, 31)
         AND (h.date_fin IS NULL OR h.date_fin >= MAKE_DATE(a.annee, 12, 31))
        GROUP BY e.code_insee, a.annee;
        """
    )

    rows = con.execute(
        """
        SELECT
            c.code AS code_insee,
            a.annee,
            COALESCE(act.actifs, 0) AS actifs,
            COALESCE(ouv.ouvertures, 0) AS ouvertures,
            COALESCE(fer.fermetures, 0) AS fermetures
        FROM target_communes c
        CROSS JOIN annees a
        LEFT JOIN actifs_annuels act ON act.code_insee = c.code AND act.annee = a.annee
        LEFT JOIN ouvertures_annuelles ouv ON ouv.code_insee = c.code AND ouv.annee = a.annee
        LEFT JOIN fermetures_annuelles fer ON fer.code_insee = c.code AND fer.annee = a.annee
        ORDER BY c.code, a.annee;
        """
    ).fetchall()

    con.close()

    stats: dict[str, dict[int, dict[str, int]]] = {c: {} for c in codes_insee}
    base_2010: dict[str, int] = {}

    for code, year, actifs, ouvertures, fermetures in rows:
        if year == 2010:
            base_2010[code] = int(actifs)
        solde = int(ouvertures) - int(fermetures)
        stats[code][int(year)] = {
            "a": int(actifs),
            "o": int(ouvertures),
            "f": int(fermetures),
            "s": solde,
            "e": int(actifs) - base_2010.get(code, int(actifs)),
        }

    return stats


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Génère les données statiques (GeoJSON + JSON) 2010–2025 pour la CC Sud-Artois."
    )
    parser.add_argument(
        "--mock",
        action="store_true",
        help="Génère des données Sirene simulées sans les fichiers Parquet.",
    )
    parser.add_argument(
        "--refresh-dgfip",
        action="store_true",
        help="Force le re-téléchargement des balances comptables DGFiP 2010–2025.",
    )
    args = parser.parse_args()

    print("1. Vérification de l'EPCI CC Sud-Artois via geo.api.gouv.fr...")
    siren, epci_nom = fetch_epci_siren()
    print(f"   -> {epci_nom} (SIREN : {siren})")

    print("2. Récupération des communes et contours GeoJSON...")
    geojson = fetch_communes_geojson(siren)
    communes = [f["properties"] for f in geojson["features"]]
    print(f"   -> {len(communes)} communes récupérées.")

    print("3. Récupération des balances comptables DGFiP 2010–2025 (AC & Travaux)...")
    dgfip = fetch_dgfip_balances(communes, refresh=args.refresh_dgfip)
    sync_ac_csv(communes, dgfip)

    if args.mock:
        print("4. Génération des statistiques entreprises en mode --mock (2010–2025)...")
        stats = build_mock_stats(communes)
        mode = "mock"
    else:
        print("4. Traitement des fichiers Parquet Sirene avec DuckDB (2010–2025)...")
        stats = build_sirene_stats(communes)
        mode = "sirene"

    DOCS_DATA_DIR.mkdir(parents=True, exist_ok=True)

    with CONTOURS_OUT.open("w", encoding="utf-8") as f:
        json.dump(geojson, f, ensure_ascii=False, separators=(",", ":"))

    communes_payload: dict[str, Any] = {}
    for c in communes:
        code = c["code"]
        ac_2025 = round(dgfip[code]["2025"]["ac"], 2)
        actifs_2025 = stats[code][2025]["a"]
        ac_par_ent_2025 = (
            round(ac_2025 / actifs_2025, 2) if actifs_2025 > 0 else None
        )

        ac_cumul_17_25 = round(
            sum(dgfip[code][str(y)]["ac"] for y in range(AC_START_YEAR, 2026)), 2
        )
        eq_cumul_17_25 = round(
            sum(dgfip[code][str(y)]["eq"] for y in range(AC_START_YEAR, 2026)), 2
        )
        ac_sur_eq_pct = (
            round((ac_cumul_17_25 / eq_cumul_17_25) * 100, 1)
            if eq_cumul_17_25 > 0
            else None
        )

        series_out: dict[str, dict[str, Any]] = {}
        for y in YEARS:
            ys = str(y)
            series_out[ys] = {
                **stats[code][y],
                "ac": round(dgfip[code][ys]["ac"], 2),
                "eq": round(dgfip[code][ys]["eq"], 2),
            }

        communes_payload[code] = {
            "nom": c["nom"],
            "population": c.get("population", 0),
            "ac_euros": ac_2025,
            "ac_par_entreprise_active": ac_par_ent_2025,
            "ac_cumul_17_25": ac_cumul_17_25,
            "eq_cumul_17_25": eq_cumul_17_25,
            "ac_sur_eq_pct": ac_sur_eq_pct,
            "centroid": c["centroid"],
            "series": series_out,
        }

    output_payload = {
        "meta": {
            "epci": epci_nom,
            "siren": siren,
            "annees": YEARS,
            "ac_start_year": AC_START_YEAR,
            "mode": mode,
            "has_ac": True,
            "nb_communes": len(communes),
            "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        },
        "communes": communes_payload,
    }

    with STATS_OUT.open("w", encoding="utf-8") as f:
        json.dump(output_payload, f, ensure_ascii=False, separators=(",", ":"))

    contours_kb = CONTOURS_OUT.stat().st_size / 1024
    stats_kb = STATS_OUT.stat().st_size / 1024
    print("5. Export terminé :")
    print(f"   - {CONTOURS_OUT.relative_to(ROOT_DIR)} ({contours_kb:.1f} Ko)")
    print(f"   - {STATS_OUT.relative_to(ROOT_DIR)} ({stats_kb:.1f} Ko)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
