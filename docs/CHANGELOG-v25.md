# v25

## Lane map: Streets first, no Light / Dark
- The Light and Dark styles (Carto) are gone. They need a key / referrer the app does not have and showed a blank map. The map now offers **Streets, Satellite and Terrain**, and opens on **Streets** so the map and the route are visible right away.
- A Light or Dark choice saved by an older version falls back to Streets. If a style's tiles fail, the fallback order is Streets, Satellite, Terrain.
- The Carto host was removed from the CSP (`index.html` and the single-file build) and from `docs/NETWORK.md`.

## Three postings per load (System > 3 x 3 matrix > "Postings built per load")
- New setting `matrixLayout`: `grid9` (default, the full 3 x 3) or `diag3`.
- `diag3` builds A-A, B-B and C-C only: Aiken, SC to Fletcher, OK; Augusta, GA to Wichita Falls, TX; Lexington, SC to Lexington, OK. The alternate cities are the same ones the grid would have used, just without the cross pairings.
- The postings keep their grid names (B-B is "Nearby 4", C-C is "Nearby 8"), so labels, the lane map, DAT export, cover tracking and Auto Rescue reshuffles all work for both layouts. Reshuffle and Reshuffle wider build the layout you have chosen.
- Loads already on the board keep the postings they have. Texts that said "9 postings" follow the setting.

## Hand edits to a posting are remembered
- Change the **city or state** on any nearby posting (say Lawton, OK to Denton, TX) and the matrix for that end of the lane is saved. The next load from (or to) the same market is built with those cities. Before, only "Remember these picks" in the preview saved anything.
- A toast says what was remembered. System > 3 x 3 matrix > "Cities it remembers" lists them and has **Forget**.
- Nothing is saved until the typed city and state exist together in the ZIP Map (so typing the city first, while the old state is still there, saves nothing; fixing the state does). Editing the Original posting, or the A end of a posting, does not change the memory. Reshuffles ignore the memory so they keep finding new cities.
- One remembered city for an end is now honoured too (the ranking fills the other slot).

## Mark covered
- **Primary checkbox** (off by default): "Mark as a primary carrier for <lane>". On Log cover, the carrier becomes a primary for the load's lane with the cover rate as their usual rate, and is suggested first on matching loads. Ticking it again for the same carrier and lane updates their entry instead of adding a duplicate.
- **The posting is picked for you.** When you choose or type a carrier, the dialog selects the posting that carrier actually wrote about (inquiries on this load's postings). If they quoted the rate you are logging, that posting wins; then any posting where they quoted; then the one with the most back and forth, then the newest. No match means the first posting, as before. A line under the box says why. If you pick a posting yourself, the carrier no longer moves it.
- Outreach drafts are not used as evidence (they are sent for the Original posting whatever the carrier ends up answering).

## Tests
- Unit: `tests/unit/v25.test.js` (13). E2E: `tests/e2e/v25.mjs` (31): map defaults, the System setting, the board with three rows, editing city and state in the cells, rebuilding the same load, the Mark covered dialog.
