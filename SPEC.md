# Ride app: shared contract

Static installable web app (PWA) for one Belgian road cyclist on an iPhone. No build step, no framework,
no API keys. Plain ES modules in js/, each pure where possible, runnable in Safari 16.4+ AND in Node 26 for tests.
Will be hosted publicly: NEVER put a person's name, home town, coordinates, heart rate or FTP in code, tests or
comments. Use Leuven (50.8798, 4.7005) as the test location. UI text: plain, short English, metric, 24h clock.

Rider: paved surfaces only (road bike). Wants calm roads and good bike paths. Rides only in daylight, any day,
weekends preferred. Averages 23-27 km/h in winter, 26-29 in summer. Trains 3x a week (2 rides + 1 run) for general
fitness: calm in winter, building to 100 km+ rides from late spring 2027. Has done 170 km before.

## js/weather.js
fetchForecast({lat,lon,signal}) -> Forecast   (Open-Meteo, timezone=auto, 10 days, wind km/h; CORS is open)
Forecast = {fetchedAt:ms, tz, hours:[{t:'2027-01-05T13:00', temp, feels, rainProb, rain, snow, wind, gust, windDir, code, isDay, cloud, uv, vis}],
            days:[{date:'2027-01-05', sunrise:'2027-01-05T08:44', sunset:'...', tmin, tmax, code}]}
All times are LOCAL ISO strings without offset; never use toISOString for local dates.
bestWindows(forecast,{durationMin, now:'2027-01-05T10:20', dates?:[date], marginMin=20, stepMin=30}) -> Window[] best first
Window = {date,start,end,score:0-100, verdict:'great'|'good'|'fair'|'poor'|'no', reasons:[short strings], hazards:[strings],
          summary:{temp,feels,feelsMin,rainProb,rainMm,wind,gust,windDir,code,uv}}
  Whole window must lie between sunrise+margin and sunset-margin. 'no' = unsafe (ice, thunder, storm gusts, snow, dense fog).
  Ice risk must look at the preceding night and wet roads, not just air temperature at the start.
bestPerDay(forecast, opts) -> [{date, best:Window|null}] every forecast day in date order
planWeek(forecast, sessions, {now}) -> [{session, window:Window|null}]  put sessions (plan.js shape) on days: long ride prefers
  Sat/Sun, a rest day between hard/long days when possible, one session a day; null when outside the forecast or no safe window.
hourScores(forecast, date) -> [{t, score, isDay}] for a day ribbon.   codeText(code) -> 'Light rain'.

## js/routes.js
makeLoops({start:{lat,lon}, km, hills:'flat'|'rolling', windDir, windSpeed, count=3, seed, signal, onProgress}) -> Route[] best first
Route = {id, name, km, ascent, calmPct, bikePathPct, pavedPct, unpavedKm, mainRoadKm, windNote, score, warnings:[], why:'one sentence',
         coords:[[lat,lon,ele]...], profile:[[km,ele]...] (<=120 points), towns?:[]}
  Uses https://brouter.de/brouter (free shared server: max 1 request at a time, few requests per call, cache, back off, time out).
  Way tags are in properties.messages, use them for calm/paved/bike-path percentages (weighted by distance).
  Start into the wind so it helps on the way home. Distance within 8% of km. Avoid out-and-back spurs. Paved is a hard preference.
toGPX(route) -> string (escaped, valid GPX 1.1 track)

## js/kit.js
CATALOG = [{type, slot, label, group, warmth, rain, wind, hint}]   every common cycling garment, slots: head,eyes,neck,base,jersey,outer,hands,legs,feet,extras
recommend({wardrobe:[{id,type,name,warmth?:1-5}], weather:Window.summary, intensity, durationMin, coldness:-1|0|1, activity:'ride'|'run', dark?:bool})
  -> {wear:[{slot, item|null, idealType, why}], pack:[{item|null, idealType, why}], missing:[{type,label,why}], note}
  Chooses only from owned items, says what is missing if nothing suitable is owned. Accounts for riding wind chill.
water({durationMin, temp, feels, intensity, weightKg?, bottles:[ml], activity}) -> {totalMl, perHourMl, fill:[{ml, what}], refillMl, carbsG, note}

## js/plan.js
weekFor(date:'YYYY-MM-DD') -> {n, monday, phase, theme, recovery:bool, totalMin, sessions:[Session]} | {before:true,starts} for earlier dates
Session = {id:'2027-W01-long' (stable), kind:'ride'|'run', role:'long'|'short'|'run', title, detail, min, km (rides), intensity:'easy'|'tempo'|'threshold', hills:'flat'|'rolling'}
allWeeks() -> array.  Plan starts Monday 2027-01-04.

## js/places.js
suggest(q) -> [{name, exact, lat?, lon?}] while typing; locate(name) -> {lat,lon,name}; addressAt(lat,lon) -> name|null.
Geopunt (Flanders and Brussels) first, Photon for towns and everywhere else.

## js/history.js
Reads the rider's private file (rides as encoded polylines, climbs). decode, knownRoads, familiar(coords, known) -> %, climbsOn(coords, climbs).
The private file (my-ride-data.json) is loaded in Settings and stays in localStorage. NEVER put it in this folder.

## Trip (js/plan.js, state S.trip)
weekFor(date, trip) and allWeeks(trip) take {start:'2027-07-09', days:[{from,to,km,up}]} or null. The build is fitted so the three weeks
before the trip are always: longest ride, two long days, rest. start must be between TRIP_FROM and TRIP_TO.
Session roles: short, run, long, second (the day after long, replaces short), trip (has its own date, never on the Ride tab).
The trip itself comes from the private file, never from this folder.

## Look (js/theme.js, S.theme)
dark (default), light or auto. theme.js runs before the first paint, sets data-theme on <html> and sends the event ritje-theme.
All colours are variables at the top of style.css; the route line colours are LINES in app.js. In dark mode the map tiles are inverted with CSS.

## js/training.js
steps(session, {ftp, shift, climb}) -> warm-up, blocks, rest and ride home with minutes, watts and km. Tempo 76-90% of FTP, climbs 95-105%, easy 55-75%.
placeBlocks(coords, session) moves the tempo blocks to the part of a route with the fewest sharp corners.

## js/fuel.js
DRINKS and GELS hold the products, fuelPlan() turns the carbs from water() into scoops and gels. S.drink and S.gel: a product key, 'own' or 'none'.

## makeClimbLoops (js/routes.js)
Loops over the rider's own climbs for the climb training. The repeats are not in the line, extraKm says how much they add.

## Closed roads
S.closed: [{lat, lon, name}], spots the rider marked. makeLoops and makeClimbLoops take them as `closed` and send them as a ban (a nogo without a weight).
usesClosed(coords, spots) tells whether a line passes one. A spot within 60 m of the start is left out, or no ride could start.

## js/works.js
roadworks({start, km, from, to}) reads GIPOD, the Flemish register: 'shut' (closed for cars and bikes), 'bike' (only the bike path), 'works' (sewer or road works in progress, may be closed). null outside Flanders. The box asked for is on a 0.05 degree grid.
worksOn(coords, list) -> where a route runs through them, with spots on the route. makeLoops and makeClimbLoops take blocked(coords) => spots and plan again around what they hit. Only 'shut' is avoided by itself, the others are shown with a "Go around it" button.

## Along the water
The BRouter profile gets consider_river=1. Its answers carry estimated_river_class per stretch; 5 or 6 on a calm road counts as waterKm. Such routes score higher and the text says how many km run along the water.
