Freight Signal v24 update: paste these files over the repo (same paths, keep the folders), commit, push.

NEW: Open map. On any load: Find trucks > Plan the move > "Open map: lane, pickup, drop and route". A pop-up map with the pickup (P), the drop (D), the road route
     between them (truck routing), road miles, drive time and driver days, miles in each state, the nine DAT posting markets, open trucks and mileage rings.
     Zoom with the wheel, the + / - buttons, double-click or pinch; drag to look around; Fit route; Full screen; Streets / Light / Dark / Satellite / Terrain; Go to a city or ZIP.
     The road miles are saved on the load and used for the rate suggestion.
FIXED: Auto Rescue reshuffle. It no longer stops after 6 rounds, it keeps going as long as the rescue runs (reach widens for 6 rounds, then starts over), every round puts in
     different cities and prefers a state that earlier rounds did not use, a failed reshuffle no longer uses up a round, it catches up the moment you come back to the tab,
     and you get a notice on every page when it happens.
BETTER ENGINE: rate suggestions ignore outliers and add a pickup-is-close premium, use road miles from the map when you have opened it, and truck matching scores road distance
     instead of straight-line distance.
See docs/CHANGELOG-v24.md.

NETWORK: the map is the only new network use, and only while the map window is open. See docs/NETWORK.md. Map tiles and routes come from free public servers
     (OpenStreetMap, Carto, Esri, OpenTopoMap, FOSSGIS Valhalla, OSRM demo). Fine for your own team; if you sell or license the app, switch to a paid tile and routing provider (the hosts are all in js/core/maplayers.js and js/core/routing.js).

dist/freight-signal.html is the rebuilt single-file version; it is only needed if you use that file.
After deploying, hard-refresh once (Ctrl+Shift+R).
