# v24

## Lane map (Find trucks > Plan the move > Open map)
- `js/ui/maplane.js` (new): Leaflet 1.9.4 (vendored, BSD-2, `js/vendor/leaflet/`) in a modal. Pickup and drop pins, the road route, mile markers, the nine posting markets
  (A/B/C pickups and drops from the 3x3), open trucks (your Truck Book and the team's) and 25/50/100/150 mile rings.
- Routing (`js/core/routing.js`): Valhalla truck costing (height, width, length, weight from the equipment) -> OSRM demo -> a labelled estimate (dashed line, "Estimate").
  Results cached per lane for the session. Only the two ZIP-centre coordinates are sent.
- Tiles (`js/core/maplayers.js`): OpenStreetMap, Carto Light/Dark, Esri Satellite, OpenTopoMap. If a style's tiles fail it switches to the next one.
- Miles by state: real US Census state borders (`data/us-states.json`, embedded in the single-file build), point-in-polygon along the route.
- Drive time and driver days: 11 h driving / 10 h reset estimate (`transitEstimate`), earliest delivery from the pickup time.
- Road miles are saved on the load (`routeMiles`, `routeKey`) and `tripMiles` prefers them, only while the lane text is unchanged.
- CSP: `img-src` and `connect-src` gained the map hosts (index.html and the single-file build, both generated from `maplayers.js`). A unit test checks they agree.

## Auto Rescue reshuffle
- No lifetime cap. `rescueMaxReshuffles` (default 6) is now how many rounds keep widening the reach; then it starts over at the normal reach.
- A failed reshuffle no longer counts as a round and retries in about 10 minutes.
- Each round passes the states already used (`usedStates`) so the cross-state pick is a state not tried before; the foreign-market score floor dropped from 40% to 20% of the best pick.
- The app catches up on tab focus, visibility change and coming back online (browsers slow timers in background tabs).
- A notice appears on any page when a reshuffle happens (before, only the board showed it).
- Limit: if a market is inland, in a big single-state metro (Phoenix, Dallas), no nearby market in another state exists, so the states stay and the cities rotate.

## Engine
- `suggestRate`: points far from the weighted median (under 70% or over 140%) count a quarter as much; a pickup within 6 / 24 / 48 h adds 8 / 5 / 2%.
- `scoreTruck`: deadhead scored and shown as road miles (straight line x the road factor), the radius test is still on the straight line.
- `transitEstimate`: driver days never fewer than rest stops + 1.
- Still not live DAT RateView data: the app cannot read it. Estimates stay labelled.

## Tests
- Unit: 304. E2E: `tests/e2e/v24.mjs` (map zoom/pan/fit/layers/fallbacks/CSP, multi-round reshuffle) with mocked tile and route servers; `single.mjs` also opens the map from the single file.
