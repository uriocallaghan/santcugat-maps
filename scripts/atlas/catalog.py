"""Adapta límits administratius a l'espai mètric de cada mapa."""
import json
import math
import re
import unicodedata
from dataclasses import dataclass
from difflib import SequenceMatcher
from urllib.parse import quote
from xml.etree import ElementTree

import shapely
from pyproj import Transformer
from shapely.geometry import Point, shape

from storage import fetch

WFS = ("https://geoserveis.icgc.cat/servei/catalunya/divisions-administratives/wfs"
       "?service=WFS&version=2.0.0&request=GetFeature"
       "&typeNames=divisions_administratives_wfs:divisions_administratives_{}"
       "&outputFormat=GEOJSON&srsName=EPSG:25831")
ATOM = "https://www.catastro.hacienda.gob.es/INSPIRE/buildings/{0}/ES.SDGC.bu.atom_{0}.xml"
ID = re.compile("[a-z0-9][a-z0-9_-]{0,79}")


@dataclass
class Place:
    id: str
    name: str
    crs: int
    area: shapely.Geometry
    center: Point
    cadastre: dict | None = None

    def info(self):
        west, south, east, north = self.area.bounds
        size = math.ceil((max(east - west, north - south) + 400) / 1000) * 1000
        # Manté les peces de 500 m dins d'un byte per eix i limita les graelles de treball.
        if size > 64000:
            raise ValueError(f"{self.id}: cal subdividir el territori ({size} m)")
        x = round((west + east - size) / 2)
        y = round((south + north - size) / 2)
        return dict(id=self.id, name=self.name, crs=f"EPSG:{self.crs}",
                    bbox=dict(minE=x, minN=y, maxE=x + size, maxN=y + size),
                    view=dict(x=self.center.x - x, z=y + size - self.center.y,
                              h=min(5200, size * 0.6)),
                    cadastre=self.cadastre)


def geometry(feature):
    area = shape(feature["geometry"])
    if not area.is_valid:
        # El WFS pot posar exteriors disjunts a la llista d'interiors.
        area = shapely.make_valid(area)
    if area.geom_type not in ("Polygon", "MultiPolygon") or area.is_empty or not area.is_valid:
        raise ValueError(f"Límit invàlid: {feature['properties']}")
    return area


def normalize(name):
    return re.sub("[^A-Z]", "", unicodedata.normalize("NFKD", name.upper()))


def feeds(cache, province):
    path = fetch(ATOM.format(province), cache / f"b{province}", ElementTree.parse)
    for entry in ElementTree.parse(path).findall("{*}entry"):
        coords = list(map(float, entry.findtext("{*}polygon").split()))
        lat, lon = coords[::2], coords[1::2]
        title = entry.findtext("{*}title").strip().removesuffix(" buildings")
        code, name = title.split("-", 1)
        url = entry.find("{*}link[@rel='enclosure']").get("href")
        if not re.fullmatch(r"\d{5}", code) or not url.startswith("https://www.catastro.hacienda.gob.es/"):
            raise ValueError(f"Enllaç ATOM inesperat: {title}")
        yield (min(lon), min(lat), max(lon), max(lat)), dict(
            code=code, name=name, url=quote(url, safe=":/%"), updated=entry.findtext("{*}updated"))


def match_cadastre(place, entries, xy):
    # L'envolupant ATOM correspon als edificis, no al terme. Ha de contenir el cap de municipi.
    x, y = xy
    candidates = []
    for (w, s, e, n), entry in entries:
        if w <= x <= e and s <= y <= n:
            score = SequenceMatcher(None, normalize(place.name), normalize(entry["name"])).ratio()
            candidates.append((score, entry))
    candidates.sort(key=lambda item: -item[0])
    if not candidates or candidates[0][0] < 0.45 or (
            len(candidates) > 1 and candidates[0][0] - candidates[1][0] < 0.1):
        raise ValueError(f"Correspondència cadastral ambigua: {place.name}")
    return candidates[0][1]


def catalonia(cache, buildings=True):
    def layer(name, filename):
        def read(path):
            obj = json.loads(path.read_bytes())
            if obj["crs"]["properties"]["name"] != "EPSG:25831" or len(obj["features"]) != 947:
                raise ValueError(f"Cobertura ICGC inesperada: {name}")
            return obj["features"]
        return read(fetch(WFS.format(name), cache / filename, read))

    centers = {f["properties"]["CODIMUNI"]: shape(f["geometry"])
               for f in layer("capsdemunicipi_capmunicipi", "centers.json")}
    entries = {p: list(feeds(cache, p)) for p in ("08", "17", "25", "43")} if buildings else {}
    to_geo = Transformer.from_crs(25831, 4326, always_xy=True)
    for feature in layer("municipis_5000", "bounds.json"):
        props = feature["properties"]
        code = props["CODIMUNI"]
        area = geometry(feature)
        if not area.contains(centers[code]) or abs(area.area - props["SHAPE_Area"]) > 10:
            raise ValueError(f"Superfície o cap de municipi incoherent: {code}")
        place = Place(code, props["NOMMUNI"], 25831, area, centers[code])
        if buildings:
            xy = to_geo.transform(place.center.x, place.center.y)
            place.cadastre = match_cadastre(place, entries[code[:2]], xy)
        yield place


def geojson(path):
    """GeoJSON RFC 7946. Un CRS UTM local per terme, també a l'hemisferi sud."""
    collection = json.loads(path.read_bytes())
    if collection.get("type") != "FeatureCollection":
        raise ValueError("Cal una FeatureCollection GeoJSON")
    for feature in collection["features"]:
        props = feature["properties"]
        area = geometry(feature)
        west, south, east, north = area.bounds
        if west < -180 or east > 180 or east - west > 180 or south < -80 or north > 84:
            raise ValueError(f"Límit fora de la cobertura UTM o que travessa l'antimeridià: {props['id']}")
        center = Point(props["center"]) if "center" in props else area.representative_point()
        if not area.contains(center):
            raise ValueError(f"Centre fora del terme: {props['id']}")
        crs = (32600 if center.y >= 0 else 32700) + min(60, int((center.x + 180) / 6) + 1)
        project = Transformer.from_crs(4326, crs, always_xy=True).transform
        yield Place(props["id"], props["name"], crs,
                    shapely.transform(area, project, interleaved=False), Point(project(center.x, center.y)))


def catalog(cache, boundaries=None, buildings=True):
    places = {}
    cadastre_codes = set()
    for place in geojson(boundaries) if boundaries else catalonia(cache, buildings):
        if (not isinstance(place.id, str) or not ID.fullmatch(place.id) or place.id in places
                or not isinstance(place.name, str) or not place.name.strip()):
            raise ValueError(f"Identificador invàlid o duplicat: {place.id}")
        if place.cadastre:
            code = place.cadastre["code"]
            if code in cadastre_codes:
                raise ValueError(f"Codi cadastral duplicat: {code}")
            cadastre_codes.add(code)
        place.info()
        places[place.id] = place
    if not places:
        raise ValueError("Catàleg buit")
    return places
