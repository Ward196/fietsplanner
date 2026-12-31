# Ritje (fietsplanner)

A bike ride planner that runs in the browser and can be added to the home screen of a phone.

Open it: https://ward196.github.io/fietsplanner/

- Best moment to ride by weather and daylight
- Training plan with minutes and watts for every ride
- Three calm, paved loops from your start point that suit the training
- Routes like quiet paths along rivers and canals
- Routes go around streets that are closed on the day of the ride, from GIPOD, the Flemish road works register
- Mark a closed road yourself on the map, because the register is not complete
- Clothes from your own wardrobe, and how much to drink and eat
- GPX file for a Garmin or another bike computer
- Dark and light mode

## Your data

Your start point, clothes, rides and settings stay in the browser of your own device. There is no account and no server of our own. To work, the app sends the start point to the weather, address, route and map services listed in Settings.

Personal files, such as `my-ride-data.json`, do not belong in this repository. `.gitignore` keeps them out.

## Working on it

No build step. Serve the folder with any web server, for example `python -m http.server`, and run the tests with `npm test`. `SPEC.md` describes the modules. After a change, raise `V` in `sw.js` so phones fetch the new version.

Weather by Open-Meteo, addresses by Geopunt and Photon, closed streets by GIPOD (Digitaal Vlaanderen), routes by BRouter, maps © OpenStreetMap contributors.
