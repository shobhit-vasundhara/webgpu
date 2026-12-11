# Car inbox

Drop a car model here as a `.glb` file (on Sketchfab: Download → glTF Binary). While `npm run dev` is running, it is
picked up within a few seconds, and the game reloads with the car in the garage. Without the dev server, run `npm run cars`.

The importer measures the model, puts it the right way round at real size, finds the four wheels so they spin and
steer, darkens the windows, drops number plates and ground planes, and keeps the model's own colours and livery.
The source moves to `assets-src/cars/<id>.glb`. A file it cannot read moves to `failed/` and the reason is printed in
the dev server's terminal.

## Fixing a car

Put a `.json` file with the same name next to the `.glb` before dropping it in (or edit
`assets-src/cars/<id>.override.json` later and run `npm run cars:rebuild <id>`). Any of:

```json
{ "name": "My Car", "tagline": "Short description", "flip": true, "scale": 1.2, "stars": 5,
  "mass": 1300, "torque": 850, "topSpeed": 250, "driveFront": 0.4,
  "paint": "MaterialName", "glass": ["Windows"], "drop": ["Interior"] }
```

- `flip`: the car drives backwards. `rot`: quarter turns, when it drives sideways.
- `scale`: size multiplier, when it comes out too big or small.
- `stars`: stars needed to unlock it (default 0).

Remove a car: `npm run cars:remove <id>`. The ids are in `src/shared/cars-auto.json`.
