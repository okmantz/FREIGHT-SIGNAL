Freight Signal v25 update: paste these files over the repo (same paths, keep the folders), commit, push.

MAP: the Dark and Light styles are gone (they needed an API key and showed a blank map). The lane map offers Streets / Satellite / Terrain and opens on Streets, so the
     map and the route are visible right away. (Find trucks > Plan the move > "Open map".)
3 POSTINGS: System > 3 x 3 matrix > "Postings built per load". Choose "Three postings only" and each load becomes A-A, B-B and C-C
     (for example Aiken SC to Fletcher OK, Augusta GA to Wichita Falls TX, Lexington SC to Lexington OK) instead of nine. Default stays nine.
REMEMBERS YOUR EDITS: change the city or state of a nearby posting (Lawton OK to Denton TX) and the next load from / to the same market is built with your cities.
     System > 3 x 3 matrix > "Cities it remembers" lists them and has Forget.
MARK COVERED: new checkbox "Mark as a primary carrier for this lane" (off by default), and the "Which posting covered it?" box now picks the posting the carrier actually
     answered (first posting if it cannot tell).
See docs/CHANGELOG-v25.md.

dist/freight-signal.html is the rebuilt single-file version; it is only needed if you use that file.
After deploying, hard-refresh once (Ctrl+Shift+R).
