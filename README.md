# Transit Game

A Mini Metro style public transport game on a real OpenStreetMap map, anywhere in the world. You build the whole network yourself: connect where people live to where they work, keep your balance above zero, and watch the cities grow around your lines. You can connect the whole world if you can afford it.

Personal project, single player, not advertised. Plain HTML, CSS and JavaScript, no build step. Current version: **v129** (`CACHE` in `sw.js` is `transit-game-v129`).

- Repo: github.com/folkiovermore/transit-game (Monika uploads the files herself from a zip; her GitHub is not linked to Claude).
- Hosted on GitHub Pages, installable as an app (PWA), online only.
- Played on phone and PC, one at a time; saves move between them with backup files.

## Rules for working on this game

- **Real routes only.** Monika builds only lines that exist in real life (real trams, metros, rail, ferries, flights). Route suggestions must be real; check facts before suggesting (mistakes so far: trams in Biała Podlaska and Lublin, a Heuston–airport rail link, Frankfurt Airport having no rail).
- **No "import a real line" or auto-build feature.** Constructing the lines herself is the fun part.
- **Never put the CARTO map key in the code** (the repo is public). She types it into the start-screen "Map key" box and it stays in her browser.
- For batch changes, make one test version first for her to check.
- Every release: bump `CACHE` in `sw.js`, run `node tests/test.js`, build the single-file test artifact, zip the folder without `tests/`, update this README.

## Settled design

- Whole world, one big map, any city. No limit on the number of lines; lines in different places need not be connected.
- Lines route themselves with 45° and 90° bends only, no curves. Flights fly straight.
- No timetables, signalling or double tracks. A line is a chain of stops.
- Modern day only. Cities grow over time. You lose when the balance stays below zero for 3 days.
- Modes unlock by total passengers carried.
- Dark theme. Touch and mouse equally.
- Homes and jobs come from real OpenStreetMap data.

## How to play

- **New game:** type a city on the start screen and press New game. Optional: paste a free CARTO key (carto.com/basemaps/apikey) for dark map tiles; without one, OpenStreetMap tiles are darkened.
- **New line:** Lines > New line (v115: the button is at the top of the Lines tab, above the filters and the list; big buttons no longer get squeezed in a full sheet) > pick a mode, then tap the map. Each tap adds a stop (tapping an existing station joins it, which makes interchanges). **Done** finishes; two vehicles are bought.
- **Extend:** select a line, tap an end ring, tap the map. Lines extend from both ends.
- **Insert a stop:** line panel > Insert a stop, then tap the map or a station; it joins the nearest section (dashed preview).
- **Loops:** while adding stops to a line with 3+ stops, tap the stop at the other end. **Open the loop** turns it back into a line.
- **Branches:** line panel > Add a branch, tap the stop where it splits, choose which end it shares. See Branches below.
- **Flip a bend:** tap a segment of the selected line.
- **Vehicles:** − and +, or type a number (up to 250 per line since v96, was 150). **Change type** picks the vehicle type for the whole fleet.
- **Rename / Colour / Reverse / Delete** in the line panel. Empty name = automatic name.
- **Stations:** tap a station to open its lines (tap a line chip, v89), rename it, use the real stop there, remove it from a line, or delete it once no line uses it. The Station tool places stand-alone stations.
- **Follow a passenger:** tap a stop with a working line > Follow a passenger. See below.
- **Cities:** Lines button > Cities tab (v92), Stats > Cities, or the city link in a stop's panel.
- **Undo:** the ↶ Undo button that appears bottom left after a change (9 s), Menu > Undo, or Ctrl+Z on a computer.
- **Find a place:** magnifier next to the speed buttons. Show on map, or Add as stop while editing a line.
- **Demand** shows homes (orange) and jobs (blue) as a heat map, with a legend.
- **Stats:** balance, riders, profit, coverage, history charts, lines ranked by profit, stops leaving people behind.
- **Goals:** active goals, recently missed, achievements.
- **Menu:** map switches, mode switches, map data loading, building options, save and backup.
- Keyboard: Space pauses, Esc cancels.

## Transport modes

| Mode | Unlocks at (total passengers) | Speed | Reach of a stop | Min. stop spacing |
|---|---|---|---|---|
| Bus | start | 20 km/h | 550 m | 40 m |
| Tram | 15,000 | 30 km/h | 700 m | 100 m |
| Ferry | 40,000 | 25 km/h | 4 km | 500 m |
| Light rail | 50,000 | 40 km/h | 800 m | 300 m |
| Coach | 75,000 | 70 km/h | 1.5 km | 5 km |
| Commuter rail | 100,000 | 80 km/h | 1.5 km | 400 m |
| Metro | 300,000 | 55 km/h | 900 m | 300 m |
| Intercity rail | 1,500,000 | 160 km/h | 2.5 km | 8 km |
| High-speed rail (v93) | 2,000,000 | 250 km/h | 3 km | 20 km |
| Plane | 3,000,000 | 650 km/h | 25 km (flights and long trips only) | 150 km |

All numbers live in `MODES` and `BAL` at the top of `js/sim.js` (`catchM`, `unlockPax`, `minSpacingM`, costs). Stations must be at least 40 m apart.

- **High-speed rail (v93):** `MODES.hsr` (tag HSR): track €2.6M/km, stations €1.5M, trains €8M (€4,500 a day), 3-minute stops. Types: short set 300, single set (AVE, ICE 3) 420 (base), double-deck (TGV Duplex) 510, long set (Eurostar e320) 900, two double-deck sets 1,020. Drawn as a white train with a nose at both ends. Real stops snap to railway stations within 800 m. To let fast trains compete, a flight now counts 60 minutes of check-in and security when riders choose their route (`MODES.plane.boardMin`, routing only; capacity unchanged): a 500 km trip goes by high-speed rail, 1,500 km by plane (test in `tests/test.js`). Riders and profit on the day-1213 save were unchanged by this.
- **Planes:** airports cost 20M (15k a day), planes 15M (60k a day), route track almost nothing, fares 20% of the normal per-km fare. Drawn as dashed straight lines, not bundled. An airport's 25 km reach counts only for flights and long-distance trips; everyday trips use ground reach (v71, otherwise one bus at an airport carried a whole city).
- **Ferries:** the game has no water map. You place ferry stops yourself; a new ferry stop with no ferry terminal and no water within 600 m gets a warning, not a block (`checkWater`).

### Vehicle types (v68)

One type per line for the whole fleet (`line.tier`, `TIERS[mode]`; `vehCap`, `vehPrice`, `vehDay`, `setTier`). Switching buys the new fleet and sells the old one at half price. New lines start on the base type (marked).

- Bus: midibus 45, single-decker 80 (base), double-decker 100, bendy 130, double bendy 180
- Coach: midi 35, coach 50, double-deck 80
- Tram: 30 m 150, 40 m 200, 55 m 300, two coupled 400
- Light rail: 2/3/4 cars 260/400/530
- Metro: 4/6/8/10 cars 550/800/1100/1350
- Commuter rail: 3/6/8/12 cars 350/600/800/1200
- Intercity: 5/9/12 cars 400/700/900, double-deck pair 1100
- Ferry: water bus 100, passenger ferry 300, large 800, cruise ferry 1800
- Plane: Embraer E175 88, 737-800/A320 180, 737 MAX 10/A321neo 220, A330/787 300, A380 520

## Lines

- **Automatic names (v84):** a line without a name of your own is named after its ends with a mode tag: `[IC] Dublin - Galway` (different towns), `[BUS] Dublin Abbey Street - Brackenstown Road` (same town: town plus end stops), `[M] Madrid loop`, flights by ICAO code `[PLANE] EIDW - LEMD`. Tags: BUS, TRAM, LR, M, CR, IC, C, F, PLANE. Names update as the line changes, max 40 characters (`autoLineName`, `updateAutoNames` in `js/game.js`). Towns come from Nominatim (`s.town`), airport codes from OpenStreetMap (`s.icao`): a new airport stop gets its code through real-stop snapping, older airports get a code-only lookup when a flight needs it. No airport database needed. Airport code fixes (v87): the code lookup jumps the real-stop queue, is asked again a minute after a failed request (busy servers used to leave the line named after towns, e.g. "Haarlemmermeer - Lisbon"), is retried once a session when an earlier lookup found no code, an airport with an ICAO code wins over a nearby airfield without one, and the IATA code (`s.iata`) is the fallback. Typing a name sets `autoNamed = false`; saving an empty name switches automatic naming back on. Until the town is known, a line shows its colour name ("Green line") or Line N.
- **Colours:** 20 swatches plus a custom picker (`PALETTE`, `setLineColor`). **No clashes at a stop (v77):** a line whose colour the game picked (`autoColor`) changes colour when it shares a stop with a line of the same colour (`fixLineColor` in `js/sim.js`). A colour you picked never changes. Lines in the same branch family are ignored by this check.
- **Loops (v65):** stored as the first station repeated at the end (`A B C D A`), so routing, lengths and drawing need no special case (`isLoop`, `stopCount`, `openLoop`). A loop can't be extended (use Insert a stop); removing the joining stop moves the join; a loop keeps 3+ stops. Opening refunds half the closing track. Vehicles go round, half each way.
- **Branches (v85):** a branch is its own line (own vehicles, riders and vehicle type) that runs over part of its main line and then goes its own way, like the Piccadilly line to Heathrow and Uxbridge. `S.createBranch(state, lineId, stationId, 'start'|'end')` copies the shared stops with the split stop last, sets `branchOf` to the family's main line, same colour, 2 vehicles. It is drawn on top of the main line where they share track (`group` in `layoutLines`), pays nothing extra for shared track and platforms (`sharedWithParent` counts the main line and older branches), always extends from its own end (`pickEnd`), can't be reversed, and shares colour changes with the family. Not for flights, loops or at an end stop. Deleting the main line makes its branches ordinary lines. The line panel shows "Branch of …" and lists branches.
- **Walking interchanges (v67):** stops on working lines within 350 m that don't share a line are joined for riders: 5-minute change plus the walk at 80 m a minute (`walkLinks`, `BAL.walkM`, `BAL.walkSpeed`). Drawn as dotted white lines and listed in the stop panel.
- **Lines list:** search, sort (oldest, newest, name, profit, riders, most crowded, stops, length, vehicles), filter by mode, country and status (crowded, overloaded, losing money, nearly empty, hit by an event, unfinished). Choices remembered in this browser.

## Stops, real stops and landmarks

- **Station names:** nearest street from Nominatim, one request a second; only coordinates are sent. Country and town come with it. Names you type are kept (`custom`).
- **Real stops (v73):** a new stop on a line looks up the nearest real stop of that mode on OpenStreetMap (bus 120 m, tram 150 m, stations 300–500 m, ferry terminals 600 m, airports with an IATA code 15 km; `STOP_TAGS`, `stopQuery`, `pickStop` in `js/osm.js`), moves onto it if spacing allows (`canMoveTo`) and takes its name (`s.real`). Switch: Menu > Building > Use real stops. v90: rail-type stops also match stations drawn as areas (`nwr` instead of `node`) and stations tagged only `public_transport=station` (ranked after the usual tags), so stops like Rivas Vaciamadrid (Madrid line 9) are found. **Use real stops for all my stops** (v74) does the whole network, one request per map area (`stopsBoxQuery`, `startRealAll`). Typed names are never replaced.
- **Landmarks (v73):** stadiums, theme parks, zoos, shopping centres, museums, sights with a Wikipedia article, universities and hospitals load in the background for every area with data (`landmarkQuery`, `parseLandmarks`, `pumpLandmarks`, `state.landmarks`). Visitor landmarks add job-like demand (`LANDMARK` weights). Icons from zoom 13, listed as Nearby in the stop panel. A landmark counts as served with a stop within 400 m.

## Follow a passenger, cities, undo (v86)

- **Follow a passenger:** `S.samplePassenger(state, sid, kind, rnd)` picks someone living near the stop (a home block whose nearest ground stop it is, weighted by residents; airport-only stops use the 25 km reach), then where they go: an everyday trip to a job block (same gravity model as the day's calculation, `kind = 'local'`) or a long trip to a station 25 km+ away (long-distance and air falloff, `'long'`); `'any'` picks everyday 85% of the time. Airports with a ground line (v88): when no home has the stop as its nearest ground stop (Heathrow: the Piccadilly and LR stops around it are closer for everyone), the passenger is taken from the airport's 25 km reach instead (homes with no closer stop of yours, the same rule the long-distance and air demand use) on a long trip (`airHome`); Everyday trip then explains why there is none. The route is the quickest one over the network with the same ride times, waits, 5-minute changes and walking interchanges as `computeNetwork` (own graph, binary-heap Dijkstra). Returns legs (line, stops, km, minutes, peak load), changes, walking at both ends (over 2 km counts as a lift or taxi at about 25 km/h) and door-to-door time. The panel (`sheetTrip`) lists the trip step by step and warns when a leg is over 100% full; the map (`drawTrip`) shows the legs along their lines' own bends (`legPath`), dashed walks, a home pin, a destination pin (landmark icon when the destination is a landmark) and a yellow dot travelling the whole trip every 9 s. Buttons: Another passenger, Everyday trip, Long trip. About 0.2 s on a day-1173 save on a PC.
- **City pages:** stops are grouped by country and town from Nominatim (`s.cc`, `s.town`). v91: when a game opens, every stop on a line with no town yet (saves from before v84) is queued for Nominatim (`queueUnnamed`), one a second; the Cities list shows how many are left and refreshes as towns arrive. `computeNetwork` now also returns `stats.near[sid]` (residents and jobs whose nearest ground stop it is), `stats.from[sid]` and `stats.to[sid]` (riders a day starting and ending there). **Cities** (Stats) lists places by trips a day with search; a city page shows residents and jobs near its stops, trips by people living there and trips coming in, stops, left behind, modes, its lines busiest first (riders and profit, tap to open), the 5 busiest stops, landmarks served (stop within 400 m) and Show on map (`cityList`, `sheetCities`, `sheetCity`).
- **Undo:** after every change (`afterChange` → `undoTrack`) the game compares a signature of the stations and lines (ids, stops, bends, vehicles, type, mode, colour, own name, branch) and, if it changed, keeps a copy of how they were before plus the cost (balance change since the last mark; new days and goal rewards move the mark, `undoMark`). Undo (`doUndo`) restores stations and lines, gives the money back (vehicles at full price), keeps station names found since, and says what it undid ("Vehicles on [M] Lisbon Linha Verde: 10 → 12 (€3.50M back)"). Up to 30 steps, in memory only (starts fresh when a game is opened).

## Demand and the simulation (`js/sim.js`)

- A daily aggregate model, not per vehicle. Everyday trips follow a gravity model between home and job blocks (about 4 km falloff); trips are routed with Dijkstra over the network with wait, transfer and walking penalties. Peak capacity limits what a line carries. Income is fares (a trip's fare is split between its lines by fare-km, so a flight leg counts at its lower per-km fare; v102, before that flights showed up to 5x their revenue in line stats); costs are vehicles, track, platforms and maintenance.
- **Long-distance trips** of 25 km or more between stations (120 km falloff).
- **Air demand** (v41): between stations served by plane lines, trips of 300 km or more, 1,500 km falloff, 0.4% of residents a day, an airport counts homes and jobs within 60 km as its destination. Feeder lines to an airport add flights.
- **The 180° line (v112):** the game map is one copy of the world (game x plus the world x of the start centre between 0 and `state.wsz`). `S.addStation` puts a stop placed on the next copy (after panning past 180°) back on the real one (`wrapX`); `fixWrappedStops` in `js/game.js` does the same once for saves that already have one (Santiago Airport at 289° E on the day-1437 save; it had no town or country and its area could not load), then re-asks its town and country. Flights take the short way across 180° (`wrapDx` in `edgeLenFor`, the long-distance and air demand distances, follow a passenger), and `relayout` draws them that way, again shifted by a world width where they cross the edge (Auckland – Santiago over the Pacific, about 10,400 km on the game's map).
- **Wrapping the map (v113):** the map repeats past 180° like the background map. `draw` runs every layer except the background grid once for each copy of the world on screen (`copyOffsets`, at most 5), with `OX` set to that copy's offset (`toScreen` adds it, `toGame` takes it off); vehicles move once a frame, the editing preview is drawn only in the copy under the pointer, the "zoom in" note only in the copy at the centre. A tap is turned into a tap on the real copy (`copyAt`), and loading what is on screen wraps the view to −180°…180° (split in two when it spans 180°). Flights across 180° are still also drawn shifted by a world width (v112), for a copy whose own part of the world is off screen.
- **True distances:** the map is Web Mercator; `mScale(state, y)` gives metres per pixel at any latitude, and all lengths, costs and catchments use it. Game coordinates are map pixels at zoom 14.
- **Growth:** logistic. A block can reach 2x its size when it appeared (`BAL.growthCap`), 1.5x more with a working stop in reach. Blocks from saves before v50 are frozen; **Cities that grew too big** (Menu, old saves only) scaled oversized areas down once (v51).
- **Speed (v123):** `computeNetwork` keeps the trips and routes of its last run (`netCache`) and reuses them when only vehicles or vehicle types changed (`netSig`: day, homes and jobs, events, each line's mode and stops, stop positions; not vehicles): adding 40 buses on the day-1551 save took 6.9 s, now 0.4 s. A full run went from 5.5 s to 2.9 s: origin–destination pairs under 0.01 trips a day are not routed (`MIN_OD_TRIPS`; 3 in 4 of 615,000 pairs, 0.009% of the trips; riders −0.006%), the route search uses a binary heap ordered by time and then node number (the order the old scan used, so equal-time routes are chosen as before), and long-distance demand skips cells more than 10x its fall-off away (`LONG_CUT`).
- **Speed (v114):** `nearestReach` uses a grid over the reach list (`reachIndex`; stops reaching further than a cell, airports, in a short list checked every time): same answers on all 301,147 blocks of the day-1437 save, 3–4x faster, which removed most of the freeze at the end of each day (growth and goal numbers run it on the page). The heat map is drawn into its own canvas and reused while the view and the day stay the same, looking only at blocks in the grid cells on screen (`blockIndex`, `drawHeat`); vehicles off screen are skipped and fewer are drawn per line when zoomed far out; request markers look up their nearest stop at most every 2 s (`nnCache`). Day-1437 save in headless Chrome: Paris at 1x 47 → 59 frames a second; France at 8x 10 → 24 frames a second, longest freeze 1.6 s → 0.5 s.
- **Speed:** blocks sharing a ~500 m square and the same stop are added up before the gravity sum (v63); the calculation runs in a Web Worker (`js/worker.js`, v75) with blocks packed into one Float64Array, and falls back to the page when workers are unavailable (the Claude test build, file://) or after 25 s. The day bar waits until the numbers are in.

## Map data loading (`js/osm.js`, `js/game.js`)

- The world is cut into chunks of about 9 km, each loaded as four quarters (about 3.6 km). Each quarter is saved as soon as it arrives (`state.parts`); a chunk counts as loaded when all four are in (`state.chunks`). A quarter that times out or is too heavy is cut into four again, three levels deep.
- **Servers:** overpass-api.de, overpass.kumi.systems (old name of private.coffee), overpass.private.coffee, z.overpass-api.de, and ovp.dresel.systems with one endpoint per continent: `/api` Europe, `/api-as` Asia (Levant, Gulf, India, east and south-east Asia), `/api-na` Mexico, USA, Midwest, east coast and Florida, `/api-af` Africa (not right next to Spain), `/api-sa` South America, `/api-oc` Australia and New Zealand. A square goes to a regional server only if it lies fully inside one of its boxes (`OVERPASS`, `serversFor`). Requests are hedged across servers; the first good answer wins. Russian servers are left out.
- **Time limits:** 100 s on the server, 125 s in the browser (`REQ_SERVER_S`, `REQ_CLIENT_MS`).
- **Trouble:** a network failure or busy answer from every server pauses loading for 45 s, then 90 s, up to 3 min (`coolUntil`, `noteServerResult`); only time-outs and "too heavy" answers split a square. Error pages in XML or HTML are read and reported (v78).
- **Map data card** (Menu): areas loaded around your stops with a progress bar, a full scrolling "Missing data near" list (tap a stop to load it first), live readout of the running area (which quarter, seconds, attempt, each server's last answer, cooldown), failed and skipped areas. Buttons: **Load data around my stops**, **Load the centre of each stop first (airports first)**, **Skip this area**, **Try the skipped areas again**. Loading speed Careful 1 / Normal 2 / Fast 3 areas at once.
- Panning at zoom 13 or closer loads what is on screen when the queue is not running. Dashed squares are loaded, dark squares not yet.

## City requests (v93, `js/goals.js`)

- A town you serve (stops on working lines with that `s.town`, 2+ stops) asks for a connection: **area** = a neighbourhood 1.5–8 km from its stops with 1,500+ homes and jobs in a ~700 m square and no working stop within 800 m (40 days, stop within 500 m of the marker); **town** = a satellite town or village 6–35 km out with 3,000+ residents in a ~2 km square and no stop within 2 km (60 days, stop within 1 km). Picked from the 8 biggest candidates; towns weighted by the square root of their stop count.
- Done when a stop on a working line is within reach of the marker **and** joined to the asking town's network (same lines, shared stops or walking interchanges: `netGroups`). v100: the town's network only counts its stops more than 800 m (areas) / 2 km (towns) from the marker, because new stops at the marker often get the same town name (La Giustiniana is in Rome) and used to complete the request on their own. Reward 1.5x / 2.2x the goal reward base.
- At most 2 active; a new one 12–21 days after the last (first 3 days after loading). Stored in `state.req` (`active`, `next`, `mood`, `done`, `missed`). Town mood 0–100 (start 50): done +15, missed −10, declined −5; shown as 😀🙂😐😠 on the request card, the Cities list and the city page (flavour only for now).
- Goals sheet, **Requests** tab (v96; tabs are Goals | Requests | Badges): active requests (Show on map, Decline), Towns that asked (mood and ✅ connected / ❌ missed / ➖ declined / ↩️ withdrawn per town, tap for the city page), then past requests filtered All / Connected / Not connected. The Goals tab shows a one-line link when requests are waiting. Map: purple dashed ring with "🏛 Place → Town" on the place, and (v96) a second solid ring on the nearest stop that already counts as the asking town's network (v102: any stop joined to it, as `reqProgress` counts, via `reqNearest`; before, only stops named after the town, so Beaumarchais → Paris pointed at Gare du Nord instead of Aéroport CDG on RER B) ("🏛 Town network (nearest: Stop)"), the town's other stops as purple dots and a dotted line between the two. The place name comes from Nominatim (zoom 14: suburb for areas, village or town for towns), queued ahead of stop names (`pumpReqNames`). v105: neighbourhood, town and landmark requests are only made when the asking town's own stop is the nearest working stop to the place (`nearestIsOwn`); stops around Paris carry their suburbs' names (Sevran, Aulnay), so the v95 check below let Palaiseau ask for Chelles across Paris on the day-1377 save. v95: a town request is not made for a spot whose nearest served stop belongs to a bigger town you serve (Paris's 20th arrondissement was offered as a satellite of Palaiseau) (`partOfBigger`); such requests made earlier are withdrawn once with no mood penalty (result `withdrawn`). History (v94): every request that is done, missed or declined is logged in `state.req.hist` (newest first, up to 60: type, town, place, day asked, day finished, result, reward); Goals shows the last 5 under Past requests (Show all), each city page shows its own. Requests finished before v94 are only in the counts, except Monika's first one (Radzyń Podlaski → Międzyrzec Podlaski, +€4.40M), which v97 adds once to her history (`R.bf` in `ensureReq`), connected on day 1266 (v98 sets the day on saves that already had it). Achievements: Good neighbour (1), Town hall regular (5), Council favourite (15), Freedom of the city (40).

### Real places and big contracts (v99)

- `data/cities.json` (listed in `sw.js`): 24,323 towns and places of 15,000+ people from GeoNames (CC BY 4.0, via the all-the-cities npm package; credited in the map corner and `data/README.txt`), as `[name, cc, lat, lng, population, 1 if a district]`, ~940 KB (~380 KB compressed). The game loads it after a game opens (`loadPlaces`), puts each place on the game map and passes it to `TGGoals.setPlaces`. The test build in Claude cannot load it, so requests there fall back to homes and jobs.
- **All requests use real places when they can** (`placeRequest`): town requests pick a real town or village of up to 150,000 people 6–35 km out (no stop within 2 km, not part of a bigger served city), neighbourhood requests a named district (GeoNames PPLX) 1.5–8 km out; weighted by the square root of population. The card shows its real population. If no real place fits, the old homes-and-jobs search is used. The name shown is the GeoNames name until Nominatim answers (zoom 10 for towns, so it matches how your stops name towns).
- **Big contracts** (`type: 'link'`, `makeLink`): one at a time, the first ~10 days after loading, then every 25–40 days. Starts from a town you serve that matches a real place of 30,000+ (or has 15+ of your stops) and asks for a real city of 50,000+ that is 50–800 km away and not yet reached (weighted by population and distance, 350 km falloff). Under 120 km it is always ground only, over 600 km always any way, in between 50/50. Inside one country half of them also set a maximum quickest trip, stop to stop (ground: km at 130 km/h, 75 under 150 km, plus 1 h; any way: km at 450 km/h plus 2.5 h; rounded up to 30 min). Done when a stop within 5 km of the city (an airport within 25 km for any-way contracts) is joined to the town's network over working lines (no flights for ground only) within the time limit: `linkProgress` uses `S.networkTimes(state, fromIds, groundOnly)` (Dijkstra with the game's ride, wait, change and walk times). 90 days, reward 5x the goal reward base (7x with a time limit), both towns' moods +20. Map: rings on the city and on the town's nearest stop with a dotted line, labelled ground only / any way.

### More kinds of request (v104)

`makeRequest` now first tries the new kinds in a random weighted order (`NEW_REQ`), about 60% of the time; the area and town requests above are the fallback. Rewards and days: poi 1.6x / 40, airport 2x / 60, border 2.6x / 75, fresh 3x / 90.
- **poi:** the town's hospital, university, stadium, zoo or theme park (a landmark from `state.landmarks`, 1.5–8 km from its stops, no stop within 600 m, not part of a bigger served town; hospitals and universities 4x as likely). Names of single buildings or departments are skipped (`goodPoiName`). A stop within 500 m, joined to the town's network.
- **airport:** an airport on a working plane line, within 40 km of a served town, that is not joined to it on the ground. Looks at every served town (the biggest one near the airport asks), so it comes up whenever there is one (Madrid Barajas on the day-1289 save). Done when the airport stop is in the same ground network as the town (`netGroups(state, true)` leaves flights out).
- **border:** a real town of 15,000+ in another country, 8–60 km from the town's stops, with no stop within 2 km (Brest for Biała Podlaska). A stop within 1 km, joined to the town; both moods +20.
- **fresh:** a real city of 100,000+ within 300 km of your network with no stop within 15 km asks for lines of its own: 3 stops on working lines within 8 km of its centre, nothing else needed. It asks for itself (its own mood).

### Station link, feeder line and twin towns (v106)

Three more `NEW_REQ` kinds, weights 0.15 / 0.15 / 0.12 next to the v104 ones. Rewards and days: stlink 2x / 60, feeder 1.6x / 40, twin 3x / 90.
- **stlink:** two of a town's rail-type stations (commuter rail, intercity, HSR, metro, light rail; `STATION_MODES`), 350 m–15 km apart, not in the same ground network: the closest such pair, the station in the smaller network marked (Gare Montparnasse ↔ Denfert-Rochereau, Dublin Heuston ↔ Tara Street, Atocha-Cercanías ↔ Pacífico). Done when both are in one ground network (`netGroups(state, true)`; walking interchanges count). Map: ring on the station, a second ring "join to: …" on the other.
- **feeder:** a stop served only by coach, intercity or HSR lines, with no local line (bus, tram, light rail, metro, commuter rail, ferry; `LOCAL_MODES`) there or at a walking interchange (Hamburg Hbf, Porto Campanhã). Done when a local line serves it or a walking interchange to one. Intercity/HSR stops and busy ones (`stats.near`) are picked more often.
- **twin:** two towns you serve in different countries, both real places of 50,000+ with 3+ stops, 150–1,500 km apart, not yet joined: on the ground up to 600 km, any way above. Done when any stop named after the other town can be reached from the asking town's stops (`twinProgress`, not a radius: Lisboa-Oriente is 6.6 km from Lisbon's centre point). Both moods +15 (`cityB`).
- A stop is only in one active request at a time (`usedStop`).

### Ferry requests (v107)

- The game has no water map, so ferry requests use **real ferry routes** from OpenStreetMap (ways tagged `route=ferry`, `ferryQuery` / `parseFerries` in `js/osm.js`). `pumpFerries` in `js/game.js` asks for them once per 2° square that has stops on lines (box padded 0.3°), one request at a time when nothing else is loading, and again after 120 game days; routes under 1 km are left out. Kept in `state.ferries` (`id`, `name`, `aName`/`bName` from the `from`/`to` tags, both ends in game coordinates, `km`) and `state.ferDone`.
- `NEW_REQ.ferry` (weight 0.15, 2.2x, 60 days): a route up to 600 km with one end within 30 km of a town you serve (the town whose stop is nearest that end) and no ferry of yours on it. End names: the nearest real place within 15 km, else the route's `from`/`to` tags, else the part of its name that isn't the near town (`ferryEndName`: "Dublin – Holyhead" → Holyhead). Done when one working ferry line has a stop within 1 km of each end (`ferryLine`) and is joined to the town's network. Map: ring on the far end ("⛴ Ferry to …"), a second ring "⛴ ferry from: …" on the near end.
- Tested with sample routes only: the session that built it could not reach OpenStreetMap. Gdynia – Hel, which the day-1377 save already runs, is not offered.

### Corridors and capitals (v106 goals)

- **Corridor** (`corridor`, build): five real towns in one country roughly in a straight line, from a town you serve (real place of 50,000+) to a city of 50,000+ 150–450 km away, with three towns of 15,000+ within 12 km of the line, 25 km+ apart, in order (`makeCorridor`). E.g. Paris → Vitry-le-François → Saint-Dizier → Nancy → Strasbourg, Lisbon → Leiria → Figueira da Foz → Aveiro → Porto. Each leg counts when ground stops within 3 km of both towns are in one ground network (`corridorLegs`, `CORRIDOR_M`); progress is legs joined. Drawn on the map as yellow squares and lines (joined legs solid); Show on map fits the whole corridor. Not made when 3+ legs already exist.
- **Capital collector** (`capitals`, build): N national capitals in one ground network, N = the most joined now + 1 (at least 2); a capital counts with a ground stop within 10 km of it (`capitalsJoined`, `CAPITAL_M`). 86 capitals (`CAPITALS`), matched by name in the GeoNames places; Valletta, San Marino and Astana are not in them and are placed from coordinates (`CAPITAL_EXTRA`, using the projection `loadPlaces` now passes to `setPlaces`). Day-1377 save: Lisbon + Madrid joined, so the goal asks for 3.
- **Capitals by air** (`capitalsair`, build, v108): the same with flights counting (`capitalsJoined(state, true)`): a capital counts with any stop within 10 km or an airport within 25 km (`CAPITAL_AIR_M`). Target = joined now + 2 (at least 3). Day-1377 save: 8 (Vienna, Paris, Athens, Dublin, Amsterdam, Lisbon, Madrid, London), so it asks for 10; Mexico City does not count because the save's "Mexico City Airport" stop is 36 km from the centre. The ground-only Capital collector stays as it is.
- All three are place goals (3x as likely) and get 180 days before they are retired instead of 90.

### Flight goals (v109)

Airports are stops on working plane lines (`airInfo`). A listed airport counts when a stop's ICAO or IATA code matches, or it is within 15 km (`matchList`; list coordinates are projected with the function `loadPlaces` passes to `setPlaces`, kept as `PROJECT`). Day-1377 save numbers in brackets.
- **Busiest airports** (`busyair`): N of the 20 busiest airports by 2025 passengers (`BUSY_AIRPORTS`: ACI World figures as reported by CNN, WorldAtlas and others in April 2026; the session could not open ACI's own table). Target served + 1 (6: Atlanta, O'Hare, Heathrow, CDG, Amsterdam, Madrid).
- **Fly to N countries** (`aircountries`): airports in N countries, served + 1 (14).
- **Another hub** (`airhub2`): N airports with 5+ plane lines, only once one has 5 (7).
- **World hub** (`worldhub`): one airport with flights to N continents, its own included (Madrid: 3).
- **Round the world by air** (`roundworld`): airports in one network (any way) with no gap over 60° of longitude between them, going round (`roundGap`; 122°, Perth – San Francisco). Badge **Round the world** 🌍; 105 badges in all.
- **Airport links** (`airrail`): N airports with 2+ ground lines stopping within 1.5 km (2).
- **Domestic network** (`domestic`): N airports in one country joined by flights with both ends in it (2, United States); target at least 3, at most 10.
- **Island hopper** (`islandair`): N islands by air (`ISLANDS`, v110: 129 islands, 137 airports: the Balearics, all Canaries and the main Azores, Madeira and Porto Santo, Malta, Corsica, Sardinia, Sicily, Elba, Lampedusa, Pantelleria, Djerba, many Greek islands, Cyprus, Croatian and Baltic islands, Sylt, Iceland, Faroes, Svalbard, Lofoten, Scottish and Channel Islands, Scilly, Aran Islands, Greenland, Cape Verde, Zanzibar, Madagascar, Réunion, Seychelles, Maldives, Sri Lanka, the Caribbean, Bermuda, Hawaii, Canadian and New England islands, Galápagos, Easter Island, Tierra del Fuego, Japan, Korea, Taiwan, Hainan, Thai, Malaysian, Philippine and Indonesian islands, Tasmania, New Zealand, Fiji, Tahiti, Bora Bora, New Caledonia, Guam, Samoa, Bahrain, Hong Kong); the description names the ones nearest your airports (0; Isle of Man, Mykonos, Santorini…).
- All but Another hub and Airport links are place goals (3x as likely); Round the world, Busiest airports and Island hopper get 180 days (`LONG_GOALS`).

### Journeys (v104)

- One at a time, first ~3 days after loading, a new one 15–25 days after the last is finished or given up (`makeJourney`, `checkJourney`, `state.req.jour`, history `state.req.jhist`, count `state.req.jdone`).
- A chain of 4–5 real cities: it starts from a town you serve that matches a real place of 50,000+, then 3–4 more of 60,000+, each 60–300 km from the last and heading the same way (within 60°), the last one somewhere you don't reach yet. Places within 25 km of a city 3x their size are suburbs and skipped (`markSatellites`, using `la` from `data/cities.json` passed in by `loadPlaces`). Examples on the day-1289 save: Dublin → Belfast → Glasgow → Edinburgh, Paris → Orléans → Tours → Nantes, Madrid → Ciudad Real → Linares → Málaga.
- Each leg is done when a ground stop (no flights) within 5 km of the next city can be reached on the ground from stops within 5 km of the one before (`journeyStep`, `S.networkTimes(..., true)`), changes fine. Legs that already exist count at once. Legs must be done in order. No deadline; **Give up** ends it with no penalty.
- Reward: 3x the goal reward base a leg, 8x at the end, start town mood +20. Badges: Pathfinder (1), Wayfarer (3), Grand tour (10); 104 in all.
- Requests tab: journey card at the top (cities with ✅ ➡️ ⬜, day each leg was done, the next leg's progress, Show on map, Give up) and the last 5 journeys. Map: gold line through the cities, legs done solid, the next one dashed, the rest dotted; rings and 🧭 labels on the cities.

## Goals, events, achievements (`js/goals.js`)

- **Goals:** three active at once, paid in money. v104: no longer one of each kind; at most one numbers goal and one challenge at a time, and goals that send you somewhere on the map (serve the busy area, landmarks, a new place, countries, crossing a border, continents, long flights; `PLACE_GOALS`) are 3x as likely, numbers goals a third as likely (`goalWeight`). v102: a goal without a deadline that is still open after 90 days is retired with no penalty and replaced (`RETIRE_DAYS`, event `goalRetired`; v116: it is also listed; v117: as missed, with "(after 90 days)", under Recently missed, at Monika's wish; the 6 goals retired in her game before v116 are added to that list once (`G.rbf`: Airline 120,000 riders and Save up €29715.8M on day 1289, A star line €82.5M on 1381, 28 walking interchanges on 1417, Run lines in 7 separate places on 1471, Serve 530 landmarks on 1478)); on the day-1289 save this cleared "Airline: 120,000 riders" (day 986) and "Save up €29.7B" (day 994). Money targets: `niceUp` no longer returns 1.5x the value above 100M (it now steps 1, 2.5, 5 at any size), "Save up" asks for about 60 days of profit (between 1.1x and 1.4x the balance), "Reach €X in the bank within 20 days" asks for the balance plus 25 days of profit (at most 1.25x; it used to ask for 1.9x the balance in big games), both rounded up to 3 digits (`ceil3`); "Earn €X a day" and "Reach X riders" contracts ask for +10% once profit is over €1M a day or riders over 100,000 (was +20% / +25%). 48 types in four kinds: 25 build, 10 numbers, 7 contracts (time-limited, no penalty if missed, e.g. serve the marked busy area within 50 km; v103: a stop within 1 km of its marker counts, was 400 m, `SPOT_M`; landmark goals stay 400 m), 6 challenges (e.g. every line in profit, lean network with every line at least 25% full). Targets scale with the network, rewards with daily profit. Every goal can be skipped for free. The last 12 types you finished, missed or skipped are avoided while others fit (`G.recent`). Recently missed contracts are listed.
- **Seasons:** a year is 120 days. Summer +6% riders, winter −8%.
- **Events:** about one every 10 days, at most two at once. 34 types: 13 bad (strike, fuel prices, storm, flooding, signal failure…), 12 good (festival, big match, tourist boom, subsidy…) and 9 at landmarks you serve (cup final, stadium concert, blockbuster exhibition, baby animal at the zoo, big sales…). One-off bills never take more than 25% of your balance. `CATALOGUE`, `fx(state)`, `lmEvent`.
- **Achievements:** 105 permanent badges (passengers, riders, profit, savings, lines, stops, countries, continents, coverage, time, goals, network one-offs, fleet, distance, landmarks, real names). Kept in `state.ach` (`ACH`, `checkAch`, `achList`). Three or more at once show as one message.

## Saving (`js/storage.js`, `js/game.js`)

- IndexedDB (falls back to localStorage, then memory). v128: autosave at most once every 3 minutes (`AUTOSAVE_MS`): every change and day end marks the game for saving and one save follows when 3 minutes have passed since the last (writing a 12 MB save freezes the map briefly, worst on phones); leaving or hiding the game saves at once. Three older copies every five minutes, listed in the Save sheet; on a full phone they are deleted and the save retried (`freeSnapshots`).
- **Packed saves (v82):** blocks stored as short lists under `state.bk`, landmarks under `state.lk`, `state.pk = 1` (`packData`, `unpackData`, `parseSave`). Backups download as `.json.gz`; loading accepts `.json` and `.json.gz`. Old saves load as before. Changing the save format needs a migration.

## Files

- `index.html`, `style.css`: page and styling
- `js/routing.js`: 45°/90° auto-routing, parallel line bundling (branch families share a group)
- `js/sim.js`: modes, vehicle types, costs, demand, routing of riders, growth, lines, loops, branches
- `js/goals.js`: seasons, events, goals, achievements
- `js/osm.js`: OpenStreetMap queries and conversion into homes, jobs, real stops and landmarks
- `js/worker.js`: background daily calculation
- `data/cities.json`: real towns and places for city requests (GeoNames, CC BY 4.0)
- `js/storage.js`: saving
- `js/game.js`: map, drawing, input, panels, data loading, saving, start screen
- `tests/test.js`: run `node tests/test.js` (routing, economy, loops, walking, tiers, achievements, real stops, landmarks, events, colours, airport reach, branches, follow a passenger, per-stop numbers)
- `vendor/leaflet`: map library (BSD licence)
- `manifest.webmanifest`, `sw.js`, `icons/`, `.nojekyll`: app and hosting. Add any new file to `FILES` in `sw.js`.

## Put it on GitHub Pages

1. Upload everything in this folder to the root of the repo (the files, not a folder containing them).
2. Repo Settings > Pages: `main` branch, folder `/ (root)`.
3. The game is live at `https://<username>.github.io/<repo>/`. Install it from Chrome as an app.

If a new version doesn't show up, close and reopen the app once.

## Test build in Claude

A single-file copy is published as an artifact for quick checks. It can't reach the internet, so it uses a grid instead of map tiles, a generated city, no station names, and calculates on the page.

## Known limits

- No water map: lines can cross water for free and ferries aren't restricted to water (shore warning only).
- Growth adds generated blocks near existing demand; it doesn't follow real city expansion.
- Very large networks (day 1173: 54 lines, 166k blocks, 7,432 landmarks) are heavy on phones; the worker and packed saves keep it playable.
- Ideas not chosen yet: passenger flow map, line load chart, night trains, cable cars, passenger reviews, weather by place, ageing fleets, park & ride, tunnels and bridges with a water map, photo mode, records page, tube map view, network timelapse, daily newspaper, express services, through-running, station sizes, fares, line history.

## Version history (short)

- v41 air demand · v43 4x faster calculation · v47–v48 smaller squares, network pauses · v49 150 vehicles per line · v50–v52 growth ceiling and scale back · v53 live loading readout · v54 longer time limits · v55 centre of each stop first · v56 quarters saved as they finish · v57 busy-area goal within 50 km · v58–v59, v70 catchments · v60 full stop list · v61–v62, v79, v81 more servers and continent servers · v63 phone storage fix, faster gravity · v64 40-character line names · v65 loops · v66 12 more goal types · v67 walking interchanges · v68 vehicle types · v69 achievements · v71 airport reach for flights only · v72 naming goal checks at once · v73 real stops, landmarks · v74 real stops for all stops, ferry shore check · v75 background calculation, landmark events · v76 find a place · v77 no colour clashes · v78 server error pages · v80 per-server readout · v82 smaller saves · v83 more goals and badges · v84 automatic line names · v85 branches · v86 follow a passenger, city pages, undo · v87 airport code retry · v88 follow a passenger from airports · v89 line chips in the stop panel open the line · v90 more real stations found · v91 towns looked up for all stops · v92 Lines/Cities tabs · v93 high-speed rail, city requests · v94 request history · v95 no requests for a bigger city's districts · v96 250 vehicles, Requests tab, two-circle request markers · v97 first request added to history · v98 its day (1266) · v99 real places for requests, big contracts · v100 new stops at the marker no longer count as the town's network · v101 shorter automatic names · v129 the Europe server also covers Finland, the Baltics, Belarus, Ukraine, Moldova, the rest of Turkey, Cyprus, Malta, Crete, the Canaries, Madeira, the Azores and Svalbard (Helsinki was only on the global servers) · v128 autosave every 3 minutes; lines running side by side for part of their way bend cleanly and change lanes gently instead of with a sideways step (`smoothJoins` in `js/routing.js`) · v127 smoother day end: the calculation hands back which blocks have a stop in reach and the totals (`stats.cov`, `_served`), so the goal check and growth no longer work them out again on the page · v126 southern Mexico and the Yucatán on the North America server (Córdoba at 18.9° N was outside it) · v125 goals without a deadline show "missed in N days" (red from 10 days, `goalDays`); old goal titles show money in billions (`newMoney`) · v124 the street-named stops list (v121) taken out again: mostly Biała Podlaska stops whose real names are street names · v123 adding vehicles reuses the routes (6.9 s → 0.4 s), full calculation 5.5 s → 2.9 s · v122 Hawaii on the North America server; an empty answer from a regional server for homes and jobs waits for the others (`emptyHold`) · v121 list of stops named after a street (Stats › tile, `sheetNoName`, `streetStops`): grouped by town, tap to go there, or look up the real stop for all · v120 capitals hint names a capital split over networks that aren't joined (`capitalHint`) · v119 goal hints: which line, stop, airport or network is closest and what is missing (`goalHint`), rewards on one line · v118 tidier numbers: €39.3B, 2.99 bn passengers, km with separators; Stats tiles never overflow, Cities and countries tiles; the demand legend no longer covers an open panel · v117 goals open after 90 days count as missed, the 6 earlier ones added · v116 retired goals listed · v115 New line button at the top of the Lines tab · v114 faster: nearest-stop grid, cached heat map, fewer vehicles drawn, end-of-day save every 30 s at most · v113 the map wraps: lines, stops and taps on every copy · v112 stops and flights across the 180° line · v111 each map layer drawn on its own (`layer`), after lines vanished on a day-1434 save · v110 129 islands for Island hopper · v109 eight flight goals and a Round the world badge · v108 capitals by air goal · v107 ferry requests from real ferry routes · v106 station link, feeder line and twin-town requests, corridor and capital goals · v105 requests only for places nearest the asking town's own stops · v104 journeys, hospital/university/stadium, airport, cross-border and new-city requests, more place goals · v103 busy-area goals count a stop within 1 km · v102 per-line revenue fixed for trips with a flight (flights showed up to 5x their revenue), reachable money goals, goals retire after 90 days, request ring points at the nearest joined stop
