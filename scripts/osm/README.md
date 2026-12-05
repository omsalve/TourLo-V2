# OSM -> blueprint scene data

    npm run osm               # downloads OpenStreetMap data once (cached), builds the scene data
    npm run osm -- --refresh  # re-download

The area is fetched in ~2 km tiles (`OVERPASS_TILE_DEG` in `config.mjs`), each retried with backoff
across the mirrors in `OVERPASS_URLS`. Finished tiles are cached in `.cache/tiles/`, so if public
Overpass servers are busy (HTTP 502/504) just rerun later: it resumes from the missing tiles.

Writes `public/data/osm/churchgate.json` + `.bin`. The site falls back to the schematic
streets from Blender until this file exists. Edit `config.mjs` to move the hero, change the
area, or fix a landmark that was matched wrongly. Anything it had to guess is printed under
"CHECK THESE" and shown in the scene's dev panel. Data © OpenStreetMap contributors (ODbL).
