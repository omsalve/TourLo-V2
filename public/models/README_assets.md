# TourLo hero tower v01 - Three.js handoff

Files
- tourlo_hero_v01_meshopt.glb  (71 KB, use this one; needs MeshoptDecoder)
- tourlo_hero_v01.glb          (157 KB, uncompressed fallback)
- ../blender/TourLo_Hero_v01.blend (source; PREVIEW_ONLY collection is render-only, never exported)

Budget: 3,932 triangles + 5,086 line segments, 17 draw calls, no textures, no normals, no UVs.

Units and axes: 1 unit = 1 metre. Blender +Y = north, -X = west (Arabian Sea side).
glTF is Y-up, so in Three.js: north = -Z, west = -X, up = +Y.
HERO_Root origin = podium centre at grade. The city file will move this root to the real site coordinate; nothing inside moves.

Structure (every node carries extras: tl_role, tl_tier, tl_part, tl_block)
- *_Fill   triangle meshes. Render with MeshBasicMaterial({color:#11151B}) + polygonOffset(1,1) so lines sit on top
           and hidden back-facade lines are masked.
- *_Lines_Primary / Secondary / Detail / Annot   LINES primitives (load as THREE.LineSegments).
  Rebuild as LineSegments2 + LineMaterial (screen-space width) for real line weight:
  Primary 1.6px #EEF2F4 | Secondary 1.1px #B4BEC7 | Detail 0.8px #6F7C88 | Annot 0.8px #333D47
  Fade Detail + Annot out with camera distance (detail is noise in the wide shot).
- HERO_Tower_Lines_Xray  core + column grid, cyan #39D5FF. Hidden by default; show on selection.
- Parts: HERO_Tower, HERO_Podium, HERO_Entrance, HERO_Site, HERO_Ground, HERO_Annot

Anchors (empties, read positions with getWorldPosition)
- ENTRANCE_Door     door threshold
- RIPPLE_Origin     ripple centre (front of entrance steps)
- ROUTE_Start       route start at the entrance; ROUTE_Gate = where the route leaves the plot
- LABEL_Hero, LABEL_L00, LABEL_L01_Podium, LABEL_L25_Roof, LABEL_L_Crown  HTML label anchors

Selection: select by tl_part (or tl_block for the whole building). On select: brighten that part's
Lines_* materials, set its Fill opacity to ~0.35 and show HERO_Tower_Lines_Xray.

Glow (v02) - gradient halo, Primary + Secondary lines only
- Colours from the brand mark: azure #0068D6 (at grade) -> cyan #12A8DE (crown, ~106 m). Mid key at 55%.
- Line cores stay off-white; only the halo carries the gradient. Detail/Annot lines get no glow.
- Three.js: render Primary+Secondary into a separate glow layer (camera.layers / selective bloom), with the
  halo colour = mix(#0068D6, #12A8DE, smoothstep(0.0, 106.0, worldY)). Blur it in two passes and add it over the scene:
  tight ~7px @ 0.24, wide ~48px @ 0.48 (at 1080p; scale with resolution). Fill meshes write black into
  the glow layer so the halo is masked by the building. No full-scene bloom.
- Blender preview equivalent: PREVIEW_GLOW collection + "Glow" view layer + compositor (TL_Compositor).


# POI: Bombay Hospital v01  (tourlo_poi_bombay_hospital_v01_meshopt.glb, 31 KB)
468 triangles + 2,443 line segments, 15 draw calls. Same materials/tiers as the hero.
Parts: POI_Hosp_WingA (fin wing), POI_Hosp_Shaft (jharokha shaft), POI_Hosp_WingB (tall wing + tanks), POI_Hosp_Arcade.
Extras on every node: tl_poi="bombay_hospital", tl_category="hospital" -> filter by category in the Neighbourhood beat.
Anchors: POI_Hosp_Label (HTML label), POI_Hosp_Entrance (route destination), POI_Hosp_Marker (marker base).
Default state: lines only, no glow. Active (its category selected / route destination): add the gradient glow layer.
Massing is from photos of the Marine Lines campus, not survey data: snap POI_BombayHospital_Root to the OSM footprint.


# POI: Churchgate (two separate assets, place each on its own OSM footprint)
- tourlo_poi_churchgate_wrhq_v01_meshopt.glb  - Western Railway HQ (landmark). Anchors POI_WRHQ_Label/Entrance/Marker.
- tourlo_poi_churchgate_station_v01_meshopt.glb - concourse + 3 barrel-vault sheds + platforms + track stub (+Y = north).
  Anchors POI_CGS_Label/Entrance/Marker. Tracks are a 420 m stub; the OSM railway layer continues them.
Both tagged tl_category="transport". Shed fill is a closed volume (no DoubleSide needed).


# POIs: Eros Cinema, Wankhede Stadium, Cathedral & John Connon School (gamified massing from public references)
- tourlo_poi_eros_cinema_v01_meshopt.glb      tl_category="entertainment". Apex at origin, wings run +X/+Y: rotate root to the junction.
- tourlo_poi_wankhede_stadium_v01_meshopt.glb tl_category="entertainment". Origin = pitch centre. Roofs over N/S stands only.
- tourlo_poi_cathedral_school_v01_meshopt.glb tl_category="education".     Origin = front centre of main range.
Each has POI_*_Label / _Entrance / _Marker anchors. Default = lines only; active = gradient glow layer.


# CITY ROADS + CONNECTIVITY (v01, illustrative street layout - every node has tl_verified=false)
Files: tourlo_city_roads_v01_meshopt.glb, tourlo_route_hero_churchgate_v01_meshopt.glb,
       tourlo_route_hero_churchgate_v01.json, tourlo_pedestrian_graph_v01.json
Same origin as HERO_Root (metres). OSM was not reachable from the build workspace, so the street layout is a
stand-in (Marine Drive, Veer Nariman Rd, Maharshi Karve Rd, 2 local streets). The road builder
(Blender text block "tl_roads.py") runs unchanged on OSM centrelines once the data is supplied.

Road layers (all LINES except the fill):
- CITY_Roads_Fill            carriageway surface, MeshBasicMaterial #0B0E13 (slightly lighter than ground). Also a good ripple surface.
- CITY_Roads_Lines_Kerb      Secondary weight      - CITY_Roads_Lines_Footpath   Detail (property line)
- CITY_Roads_Lines_Markings  Detail (centre, lanes, stop lines)   - CITY_Roads_Lines_Zebra  Detail
- CITY_Roads_Lines_Seawall   Primary (promenade edge on Marine Drive)
- LABEL_Road_*               HTML label anchors (extras.tl_label = road name)

Route (connectivity beat):
- tourlo_route_hero_churchgate_v01.json: points[] in Three.js coords + cumulative_m[]. Draw-on:
  build a Line2 / tube from points, set uniform uProgress 0->1 over ~2.4 s (ease-in-out), discard fragments
  where cumulative/length > uProgress. Colour #12A8DE core + the gradient glow layer; it is the brightest thing on screen.
  Then widen the camera to frame the bounding box of points (+15%).
- tourlo_pedestrian_graph_v01.json: walkable network (footpaths + zebra crossings) for computing new routes
  live (Dijkstra/A*) from ROUTE_Start to any POI_*_Entrance.
- Routes stay hidden until a destination is clicked.
