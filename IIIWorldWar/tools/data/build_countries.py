#!/usr/bin/env python3
"""
III World War — başlangıç verisi üretici (data/countries.json + data/blocs.json).

Kaynaklar
  * World Bank Open Data API (CC BY 4.0) — her ülke için en güncel boş olmayan değer (mrnev=1):
    GSYİH, nüfus, büyüme, enflasyon, vergi geliri, borç, askeri harcama, silahlı kuvvet personeli,
    sanayi/imalat/tarım payları, petrol/gaz/maden rantları, ekilebilir arazi.
  * Elle derlenmiş tablolar (aşağıda): kamuya açık kaynaklardan yuvarlanmış YAKLAŞIK değerler —
    SIPRI 2024 nükleer başlık tahminleri, worldsteel 2023 çelik, USGS 2023 nadir toprak, EIA/Energy
    Institute 2023 petrol & gaz üretimi, büyük orduların teçhizat envanteri (IISS/GFP benzeri açık
    kaynak tahminleri, oyun dengesi için yuvarlanmış).

Veri olmayan alanlar boş bırakılır; motor (ww3-core `data::derive`) eksikleri GSYİH, nüfus ve
askeri harcamadan türetir. Böylece mod'lar yalnızca değiştirmek istedikleri alanları yazabilir.

Kullanım: python3 tools/data/build_countries.py   (önbellek: .cache/worldbank/)
"""
from __future__ import annotations

import datetime as dt
import json
import pathlib
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
CACHE = ROOT / ".cache" / "worldbank"

INDICATORS = {
    "gdp_usd": "NY.GDP.MKTP.CD",
    "population": "SP.POP.TOTL",
    "gdp_growth_pct": "NY.GDP.MKTP.KD.ZG",
    "inflation_pct": "FP.CPI.TOTL.ZG",
    "tax_revenue_pct_gdp": "GC.TAX.TOTL.GD.ZS",
    "debt_pct_gdp": "GC.DOD.TOTL.GD.ZS",
    "military_spending_pct_gdp": "MS.MIL.XPND.GD.ZS",
    "military_personnel": "MS.MIL.TOTL.P1",
    "industry_pct_gdp": "NV.IND.TOTL.ZS",
    "manufacturing_pct_gdp": "NV.IND.MANF.ZS",
    "agriculture_pct_gdp": "NV.AGR.TOTL.ZS",
    "oil_rents_pct_gdp": "NY.GDP.PETR.RT.ZS",
    "gas_rents_pct_gdp": "NY.GDP.NGAS.RT.ZS",
    "mineral_rents_pct_gdp": "NY.GDP.MINR.RT.ZS",
    "population_growth_pct": "SP.POP.GROW",
    "arable_land_ha": "AG.LND.ARBL.HA",
}

# Natural Earth ADM0_A3 → World Bank ISO3 (farklı olanlar)
NE_TO_WB = {"SDS": "SSD", "KOS": "XKX", "PSX": "PSE", "ROU": "ROU"}

# --- Elle derlenmiş tablolar (yaklaşık, yuvarlanmış) ---------------------------------------

# Ham petrol üretimi, bin varil/gün (2023)
OIL_KBD = {
    "USA": 12900, "RUS": 10100, "SAU": 9600, "CAN": 4900, "IRQ": 4300, "CHN": 4200, "IRN": 3600,
    "ARE": 3400, "BRA": 3400, "KWT": 2600, "MEX": 1900, "KAZ": 1900, "NOR": 1800, "NGA": 1400,
    "QAT": 1300, "LBY": 1200, "AGO": 1100, "DZA": 1000, "OMN": 1000, "COL": 780, "VEN": 780,
    "GBR": 700, "ARG": 650, "AZE": 600, "IND": 600, "IDN": 600, "EGY": 550, "MYS": 500, "ECU": 470,
    "GUY": 400, "AUS": 350, "TUR": 90,
}
# Doğal gaz üretimi, milyar m³/yıl (2023)
GAS_BCM = {
    "USA": 1035, "RUS": 586, "IRN": 251, "CHN": 234, "CAN": 190, "QAT": 181, "AUS": 152, "SAU": 120,
    "NOR": 116, "DZA": 100, "TKM": 80, "MYS": 70, "ARE": 58, "IDN": 58, "EGY": 57, "UZB": 50,
    "OMN": 42, "ARG": 41, "NGA": 40, "AZE": 37, "GBR": 36, "IND": 34, "KAZ": 30, "PAK": 30, "THA": 30,
    "MEX": 27, "TTO": 26, "BGD": 22, "NLD": 10, "TUR": 1,
}
# Nadir toprak elementleri, ton/yıl (USGS 2023)
RARE_EARTH_T = {
    "CHN": 240000, "USA": 43000, "MMR": 38000, "AUS": 18000, "THA": 7100, "IND": 2900, "RUS": 2600,
    "MDG": 960, "VNM": 600, "BRA": 80,
}
# Ham çelik, milyon ton/yıl (worldsteel 2023)
STEEL_MT = {
    "CHN": 1019, "IND": 140.8, "JPN": 87, "USA": 81.4, "RUS": 76, "KOR": 66.7, "DEU": 35.4,
    "TUR": 33.7, "BRA": 31.9, "IRN": 31, "ITA": 21.1, "TWN": 19.4, "VNM": 19, "MEX": 16.2,
    "CAN": 12.2, "ESP": 11.4, "EGY": 10.4, "FRA": 10, "SAU": 10, "AUT": 7, "BEL": 6.9, "POL": 6.4,
    "UKR": 6.2, "NLD": 6, "GBR": 5.6, "SWE": 4.4, "KAZ": 4, "ZAF": 4.9, "ARG": 5, "AUS": 5.4,
}
# Nükleer başlıklar (SIPRI Yearbook 2024 tahmini envanter)
NUCLEAR_WARHEADS = {
    "RUS": 5580, "USA": 5044, "CHN": 500, "FRA": 290, "GBR": 225, "IND": 172, "PAK": 170, "ISR": 90,
    "PRK": 50,
}

# Teçhizat: tanks, afv, artillery, fighters, attack_helicopters, drones, air_defense,
#           carriers, destroyers, frigates, submarines, ballistic_missiles, hypersonic, cyber(0-100)
EQUIP_FIELDS = [
    "tanks", "afv", "artillery", "fighters", "attack_helicopters", "drones", "air_defense",
    "carriers", "destroyers", "frigates", "submarines", "ballistic_missiles", "hypersonic", "cyber",
]
EQUIPMENT = {
    "USA": [4600, 45000, 2600, 1850, 1000, 900, 480, 11, 73, 22, 66, 400, 20, 98],
    "CHN": [5000, 35000, 9800, 1600, 280, 700, 750, 3, 50, 47, 61, 900, 60, 92],
    "RUS": [4000, 20000, 7000, 1200, 550, 400, 650, 1, 11, 11, 59, 450, 40, 90],
    "IND": [4200, 10000, 4100, 600, 40, 120, 300, 2, 12, 13, 18, 150, 2, 70],
    "KOR": [2200, 14000, 5800, 400, 110, 100, 120, 0, 12, 18, 22, 300, 0, 80],
    "GBR": [210, 5000, 150, 200, 50, 60, 40, 2, 6, 9, 10, 0, 0, 88],
    "JPN": [500, 5500, 600, 330, 110, 30, 150, 0, 36, 6, 24, 0, 0, 78],
    "TUR": [2200, 9500, 2800, 300, 100, 400, 80, 1, 0, 17, 12, 100, 0, 65],
    "PAK": [3700, 11000, 4600, 380, 50, 60, 60, 0, 0, 9, 8, 250, 0, 45],
    "ITA": [200, 6500, 200, 220, 60, 30, 50, 2, 4, 12, 8, 0, 0, 65],
    "FRA": [220, 6000, 200, 260, 60, 30, 50, 1, 2, 11, 9, 0, 1, 85],
    "BRA": [430, 2500, 800, 80, 20, 10, 30, 0, 0, 7, 6, 0, 0, 50],
    "IDN": [330, 2500, 700, 50, 20, 20, 30, 0, 0, 7, 4, 0, 0, 40],
    "IRN": [1900, 3000, 3200, 190, 50, 800, 250, 0, 0, 7, 19, 800, 5, 70],
    "EGY": [3600, 11000, 2200, 250, 90, 50, 150, 2, 0, 13, 8, 30, 0, 40],
    "AUS": [60, 2000, 50, 100, 25, 20, 10, 0, 3, 8, 6, 0, 0, 75],
    "ISR": [1300, 7000, 650, 240, 50, 350, 40, 0, 0, 7, 5, 100, 0, 95],
    "UKR": [1100, 9000, 1800, 80, 30, 1500, 80, 0, 0, 1, 0, 50, 0, 75],
    "DEU": [300, 5000, 150, 220, 50, 20, 40, 0, 0, 11, 6, 0, 0, 80],
    "ESP": [330, 4000, 300, 150, 30, 20, 30, 1, 0, 11, 2, 0, 0, 65],
    "POL": [900, 4500, 900, 90, 30, 40, 40, 0, 0, 2, 1, 50, 0, 65],
    "VNM": [1300, 3000, 3000, 80, 20, 10, 80, 0, 0, 9, 6, 50, 0, 50],
    "SAU": [1000, 10000, 600, 290, 50, 60, 100, 0, 0, 7, 0, 60, 0, 55],
    "TWN": [1000, 3500, 1700, 280, 90, 50, 120, 0, 4, 22, 4, 50, 0, 75],
    "THA": [600, 2500, 900, 100, 10, 10, 30, 1, 0, 8, 0, 0, 0, 40],
    "PRK": [6000, 2500, 8800, 400, 20, 20, 200, 0, 0, 2, 70, 300, 2, 75],
    "GRC": [1300, 3500, 600, 200, 30, 10, 50, 0, 0, 13, 11, 0, 0, 50],
    "CAN": [80, 3000, 150, 80, 0, 10, 10, 0, 0, 12, 4, 0, 0, 70],
    "MEX": [0, 3000, 300, 20, 0, 10, 0, 0, 0, 7, 0, 0, 0, 40],
    "SWE": [110, 2000, 50, 100, 0, 10, 20, 0, 0, 7, 5, 0, 0, 75],
    "DZA": [2000, 7000, 1100, 140, 40, 20, 150, 0, 0, 8, 6, 20, 0, 30],
    "NGA": [150, 1500, 300, 20, 15, 10, 10, 0, 0, 2, 0, 0, 0, 25],
    "ARE": [400, 6000, 300, 150, 30, 50, 40, 0, 0, 6, 0, 10, 0, 60],
    "ZAF": [200, 2000, 200, 25, 10, 10, 10, 0, 0, 4, 3, 0, 0, 40],
    "AZE": [500, 1500, 600, 30, 20, 100, 30, 0, 0, 1, 4, 20, 0, 40],
    "NLD": [20, 2500, 50, 40, 20, 10, 20, 0, 4, 2, 4, 0, 0, 75],
}

# World Bank'ta bulunmayan ekonomiler (resmî istatistik kurumlarından yuvarlanmış, 2024)
MANUAL_ECONOMY = {
    "TWN": {"gdp_usd": 7.8e11, "population": 23.4e6, "gdp_growth_pct": 4.3, "inflation_pct": 2.2,
            "tax_revenue_pct_gdp": 12.0, "debt_pct_gdp": 28.0, "military_spending_pct_gdp": 2.5,
            "military_personnel": 169000, "industry_pct_gdp": 36.0, "manufacturing_pct_gdp": 31.0,
            "agriculture_pct_gdp": 1.5, "population_growth_pct": -0.1, "arable_land_ha": 6.0e5},
}

# --- Bloklar ve ikili ilişkiler (2025 sonu itibarıyla) -------------------------------------

BLOCS = {
    "NATO": {"kind": "military", "members": [
        "ALB", "BEL", "BGR", "CAN", "HRV", "CZE", "DNK", "EST", "FIN", "FRA", "DEU", "GRC", "HUN",
        "ISL", "ITA", "LVA", "LTU", "LUX", "MNE", "NLD", "MKD", "NOR", "POL", "PRT", "ROU", "SVK",
        "SVN", "ESP", "SWE", "TUR", "GBR", "USA"]},
    "EU": {"kind": "economic", "members": [
        "AUT", "BEL", "BGR", "HRV", "CYP", "CZE", "DNK", "EST", "FIN", "FRA", "DEU", "GRC", "HUN",
        "IRL", "ITA", "LVA", "LTU", "LUX", "MLT", "NLD", "POL", "PRT", "ROU", "SVK", "SVN", "ESP",
        "SWE"]},
    "BRICS": {"kind": "economic", "members": [
        "BRA", "RUS", "IND", "CHN", "ZAF", "EGY", "ETH", "IRN", "ARE", "IDN"]},
    "CSTO": {"kind": "military", "members": ["RUS", "BLR", "KAZ", "KGZ", "TJK"]},
    "SCO": {"kind": "political", "members": [
        "CHN", "RUS", "IND", "PAK", "KAZ", "KGZ", "TJK", "UZB", "IRN", "BLR"]},
    "GCC": {"kind": "military", "members": ["SAU", "ARE", "QAT", "KWT", "BHR", "OMN"]},
    "ASEAN": {"kind": "economic", "members": [
        "BRN", "KHM", "IDN", "LAO", "MYS", "MMR", "PHL", "SGP", "THA", "VNM", "TLS"]},
}
# Rakip blok çiftleri → başlangıç ilişki cezası
BLOC_RIVALRIES = [["NATO", "CSTO", -45]]
# İkili ilişki ayarları (-100 düşman … +100 müttefik), simetrik
RELATIONS = [
    ["USA", "ISR", 80], ["USA", "GBR", 85], ["USA", "JPN", 75], ["USA", "KOR", 75], ["USA", "AUS", 75],
    ["USA", "TWN", 60], ["USA", "SAU", 40], ["USA", "IND", 35], ["USA", "CHN", -45], ["USA", "RUS", -65],
    ["USA", "IRN", -85], ["USA", "PRK", -90], ["USA", "CUB", -60], ["USA", "VEN", -55],
    ["RUS", "UKR", -100], ["RUS", "BLR", 85], ["RUS", "CHN", 55], ["RUS", "IRN", 50], ["RUS", "PRK", 60],
    ["RUS", "GEO", -50], ["RUS", "SYR", 20], ["RUS", "IND", 40], ["RUS", "POL", -60], ["RUS", "GBR", -60],
    ["RUS", "EST", -55], ["RUS", "LVA", -55], ["RUS", "LTU", -55], ["RUS", "FIN", -45],
    ["CHN", "TWN", -70], ["CHN", "JPN", -35], ["CHN", "IND", -30], ["CHN", "PRK", 55], ["CHN", "PAK", 70],
    ["CHN", "PHL", -40], ["CHN", "VNM", -15], ["CHN", "KOR", -10],
    ["IND", "PAK", -75], ["KOR", "PRK", -90], ["JPN", "PRK", -70], ["JPN", "KOR", 20],
    ["ISR", "IRN", -100], ["ISR", "PSX", -90], ["ISR", "LBN", -70], ["ISR", "SYR", -60], ["ISR", "EGY", 15],
    ["ISR", "ARE", 30], ["ISR", "TUR", -40],
    ["SAU", "IRN", -40], ["SAU", "ARE", 70], ["SAU", "YEM", -60], ["IRN", "IRQ", 40], ["IRN", "SYR", 10],
    ["ARM", "AZE", -70], ["AZE", "TUR", 90], ["TUR", "GRC", -25], ["TUR", "CYP", -60], ["TUR", "CYN", 95],
    ["TUR", "PAK", 55], ["TUR", "QAT", 60], ["TUR", "UKR", 30], ["TUR", "SYR", -20], ["GRC", "CYP", 90],
    ["UKR", "POL", 70], ["UKR", "GBR", 75], ["UKR", "BLR", -70], ["MAR", "DZA", -60],
    ["SRB", "KOS", -80], ["ETH", "ERI", -50], ["SDN", "SDS", -30], ["VEN", "GUY", -50],
    ["AFG", "PAK", -40], ["EGY", "SAU", 55], ["EGY", "ARE", 55], ["QAT", "SAU", 10],
]


def fetch_indicator(code: str) -> dict[str, float]:
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f"{code}.json"
    if not path.exists():
        url = f"https://api.worldbank.org/v2/country/all/indicator/{code}?format=json&mrnev=1&per_page=20000"
        with urllib.request.urlopen(url, timeout=120) as r:
            path.write_bytes(r.read())
    data = json.loads(path.read_text())
    out: dict[str, float] = {}
    for row in data[1] or []:
        iso = row.get("countryiso3code")
        if iso and row.get("value") is not None:
            out[iso] = float(row["value"])
    return out


def main() -> None:
    geo = json.loads((ROOT / "data/geo/countries_50m.geojson").read_text())
    isos = [f["properties"]["iso3"] for f in geo["features"]]
    wb = {}
    for key, code in INDICATORS.items():
        wb[key] = fetch_indicator(code)
        print(f"  {code:22s} {len(wb[key]):4d} ülke")

    countries: dict[str, dict] = {}
    for iso in isos:
        wbi = NE_TO_WB.get(iso, iso)
        c: dict = {}
        econ = {k: round(wb[k][wbi], 4) for k in INDICATORS if wbi in wb[k]} or MANUAL_ECONOMY.get(iso, {})
        if econ:
            c["economy"] = econ
        res = {}
        if iso in OIL_KBD:
            res["oil_kbd"] = OIL_KBD[iso]
        if iso in GAS_BCM:
            res["gas_bcm_year"] = GAS_BCM[iso]
        if iso in RARE_EARTH_T:
            res["rare_earth_t_year"] = RARE_EARTH_T[iso]
        if iso in STEEL_MT:
            res["steel_mt_year"] = STEEL_MT[iso]
        if res:
            c["resources"] = res
        mil = {}
        if iso in EQUIPMENT:
            mil.update(dict(zip(EQUIP_FIELDS, EQUIPMENT[iso])))
        if iso in NUCLEAR_WARHEADS:
            mil["nuclear_warheads"] = NUCLEAR_WARHEADS[iso]
        if mil:
            c["military"] = mil
        countries[iso] = c

    out = {
        "format": 1,
        "generated": dt.date.today().isoformat(),
        "sources": [
            "World Bank Open Data (CC BY 4.0), most recent non-empty value per indicator",
            "SIPRI Yearbook 2024 (nuclear warheads, estimates)",
            "worldsteel 2023, USGS MCS 2024, EIA / Energy Institute 2023 (rounded)",
            "Equipment inventories: rounded open-source estimates, balanced for gameplay",
        ],
        "countries": countries,
    }
    (ROOT / "data/countries.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    blocs = {"format": 1, "blocs": BLOCS, "rivalries": BLOC_RIVALRIES, "relations": RELATIONS}
    (ROOT / "data/blocs.json").write_text(json.dumps(blocs, ensure_ascii=False, indent=1), encoding="utf-8")
    with_econ = sum(1 for c in countries.values() if "economy" in c)
    print(f"{len(countries)} ülke ({with_econ} ekonomik veriyle) → data/countries.json, data/blocs.json")


if __name__ == "__main__":
    main()
