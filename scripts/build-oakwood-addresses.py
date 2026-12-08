"""Builds apps/web/src/data/oakwood-addresses.json from Ohio's statewide address points (LBRS).

Download https://gis1.oit.ohio.gov/LBRS/_downloads/MOT_ADDS.zip (Montgomery County), unzip it, then:
  pip install pyshp pyproj
  python3 scripts/build-oakwood-addresses.py path/to/MOT_ADDS
Keeps only addresses whose jurisdiction is the City of Oakwood. Coordinates go from Ohio South state plane
(feet) to latitude and longitude.
"""
import json, sys, shapefile
from pyproj import Transformer

SUFFIX = {'AVE': 'Ave', 'RD': 'Rd', 'DR': 'Dr', 'CT': 'Ct', 'LN': 'Ln', 'PL': 'Pl', 'CIR': 'Cir', 'BLVD': 'Blvd', 'ST': 'St',
          'TER': 'Ter', 'WAY': 'Way', 'PKWY': 'Pkwy', 'TRL': 'Trl', 'SQ': 'Sq', 'ALY': 'Aly', 'PIKE': 'Pike', 'XING': 'Xing'}

def title(s):
    return ' '.join(w if w[:1].isdigit() else w.capitalize() for w in s.split())

def main(src, out):
    to_ll = Transformer.from_crs('EPSG:3735', 'EPSG:4326', always_xy=True)
    rows = []
    for rec in shapefile.Reader(src).iterRecords():
        d = rec.as_dict()
        if (d['MC_JAREA'] or '').upper() != 'OAKWOOD':
            continue
        street = ' '.join(x for x in [d['PRE_DIR'], title(d['STR_NAME']), SUFFIX.get(d['STR_TYPE'], title(d['STR_TYPE'] or '')), d['SUF_DIR']] if x)
        lng, lat = to_ll.transform(d['X_COORD'], d['Y_COORD'])
        unit = ' '.join(x for x in [title(d['UNIT_TYPE'] or ''), d['UNIT_NUM'] or ''] if x).strip()
        rows.append([f"{d['ADDR_NUM']} {street}", unit, d['ZIP'], round(lat, 6), round(lng, 6)])
    rows.sort(key=lambda r: (r[0].split(' ', 1)[1], int(''.join(c for c in r[0].split(' ')[0] if c.isdigit()) or 0), r[1]))
    json.dump({'source': 'Ohio LBRS address points, Montgomery County, City of Oakwood', 'fields': ['line', 'unit', 'zip', 'lat', 'lng'], 'rows': rows},
              open(out, 'w'), separators=(',', ':'))
    print(len(rows), 'addresses')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else 'apps/web/src/data/oakwood-addresses.json')
