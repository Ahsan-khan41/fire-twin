# FireTwin

Upload a floor plan, see it in 3D, find the fire safety problems, burn it, fix it, and burn it again.

For construction engineers and building authorities checking a **planned** building. It is one web app that runs on a computer. Plans and burns are saved in MongoDB on that same computer and are not sent anywhere else.

## Run it

MongoDB must be running locally. With Homebrew: `brew services start mongodb-community`.

```bash
pnpm install
```

```bash
pnpm dev
```

Then open http://localhost:5199. Run the tests with `pnpm test`; they use a temporary database and delete it afterwards.

Settings, all optional: `MONGODB_URI` (default `mongodb://127.0.0.1:27017`), `MONGODB_DB` (default `firetwin`), `PORT` (default 5199). For a production build, run `pnpm build` then `pnpm start`.

## Pages

| Page | Link |
|---|---|
| All plans | `/plans` |
| Add a plan | `/plans/new` |
| Plan: scale, building details, corrections | `/plans/<id>/setup` |
| 3D and checks: problems, fixes, start a burn | `/plans/<id>/design` |
| Burns: every burn of this plan | `/plans/<id>/burns` |
| One burn, replayed | `/plans/<id>/burns/<burn id>` |

IDs are random, so links cannot be guessed. Changes save as you make them.

## What is stored

| Collection | Holds |
|---|---|
| `plans` | Name, scale, corrections, building details and accepted fixes |
| `burns` | Results of each burn, numbered per plan |
| `planFiles` (GridFS) | The uploaded drawing |
| `recordings` (GridFS) | The full burn, with the design as it was, so old burns replay the same after the plan changes |

There are no user accounts. The server only answers requests from this computer; add sign-in before sharing it on a network.

## How it works

1. **Upload** a PDF, PNG, JPG or SVG of one floor.
2. **Check the reading.** The app finds walls, rooms, doors, windows and stairs. Set the scale from one known length, and correct mistakes with the Exits, Wall, Erase and Stair tools.
3. **3D model.** Built from the drawing, with the drawing as its floor.
4. **Problems and fixes.** Each has a code clause, and most have a one-click fix.
5. **Burn it.** Click where the fire starts. Smoke, flames and people play back on a timeline.
6. **Fix and burn again.** Every burn is kept in a table for comparison.

## What it checks

Rules come from the Building Code of Pakistan, Fire Safety Provisions 2016, for new buildings.

| Check | Clause |
|---|---|
| Number, width and separation of exits | 10.11, 10.10, 10.12.4 |
| Walking distance to an exit, around walls | Table 10.11.1 |
| Stair width, step depth and height, steps per flight | 10.16.5 to 10.16.8 |
| Door width | 10.9.1.4.2 |
| Extinguishers: how many and where | 9.6.3.2.1.2 |
| Exit signs and emergency lights | 10.15.1.1, 10.14.1.5 |
| Whether an alarm or sprinklers are required | 9.7.2, 9.3.2 |

Anything a plan cannot show, such as step height or wall fire rating, is marked **Check**, never passed.

## How the burn works

- **Fire:** standard t-squared growth, limited by the air reaching the room.
- **Smoke:** a two-zone model, with a hot layer above clear air in each room and flow through doorways. Room filling is tested against the NFPA 92 correlation.
- **People:** each walks the cheapest route to an exit, slows in crowds and smoke, queues at doors and changes route when smoke blocks the way.
- **Warning:** with an alarm or an opened sprinkler, people start leaving 15 to 65 seconds later. Without one, they wait until they notice smoke, or 3.5 minutes.
- **Repeats:** each burn runs five times with different people, and results are shown as ranges.

**Limits.** This is a simplified model for comparing designs. It does not predict a real fire and has not been validated by a fire engineer. Reaction times, smoke yields and the overcome threshold are assumptions in `src/core/sim.ts`. Extinguishers do not affect the burn.

## Not included yet

- More than one floor at a time
- DWG or DXF files (export a PDF first)
- Walls drawn as two thin lines with a hollow middle may need manual correction
- Existing buildings, which have different limits
- Hospitals, assembly halls and hotels
- Fire doors, smoke extraction and stair pressurisation
- Exporting a report
- Deleting or renaming a plan
- User accounts

## Code

| File | Does |
|---|---|
| `src/core/plan.ts` | Finds walls in the drawing |
| `src/core/geometry.ts` | Rooms, doors, exits, stairs, walking distance |
| `src/core/rules.ts` | Code checks and fixes |
| `src/core/sim.ts` | Fire, smoke and people |
| `src/Viewer.ts` | 3D view and animation |
| `src/App.tsx`, `src/pages/` | Page links and pages |
| `src/PlanLayout.tsx` | Loads a plan by ID and saves changes |
| `server/api.ts`, `server/schema.ts` | API, validation and storage |
