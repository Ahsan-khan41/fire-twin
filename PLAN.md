# FireTwin

Upload a floor plan, see it in 3D, find the fire safety problems, burn it, fix it, and burn it again.

For construction engineers and building authorities checking a **planned** building. It is one web app that runs on a computer. Plans and burns are saved in MongoDB, on that same computer unless `.env` points to an online database. Nothing is sent anywhere else unless you turn on the AI engineer.

## Run it

Unless `.env` points to an online database, MongoDB must be running locally. With Homebrew: `brew services start mongodb-community`.

```bash
pnpm install
```

```bash
pnpm dev
```

Then open http://localhost:5199. Run the tests with `pnpm test`; they use a temporary database and delete it afterwards.

Settings, all optional: `MONGODB_URI` (default `mongodb://127.0.0.1:27017`, or an Atlas address) and `MONGODB_DB` (default `firetwin`), from `.env` or the shell, and `PORT` (default 5199), from the shell. Restart after a change. For a production build, run `pnpm build` then `pnpm start`.

## Put it online

The app needs two free accounts: [MongoDB Atlas](https://www.mongodb.com/atlas) for the plans and [Render](https://render.com) for the server. `render.yaml` holds the settings.

1. **Atlas:** create a free cluster and a database user. Under Network Access allow `0.0.0.0/0`, because a free Render server has no address of its own. That makes the database password the only lock, so use a long, random one. Copy the `mongodb+srv://` address and put the password in it.
2. **GitHub:** push this code. Render builds what is on GitHub.
3. **Render:** choose New, then Blueprint, and pick the repository. It asks for:
   - `MONGODB_URI`: the Atlas address
   - `APP_PASSWORD`: the password people will sign in with, at least 12 characters
   - `ANTHROPIC_API_KEY`: only for AI. It can be left out
4. Open the `onrender.com` address Render shows, and sign in.

- Everyone with the password can open, change and delete every plan, and turn on AI, which is billed to your key.
- To sign everyone out, change `APP_PASSWORD`. A sign-in lasts 30 days.
- For your own domain, add it in Render and set `PUBLIC_HOST` to it.
- The free server sleeps when nobody uses it, so the first visit is slow. The AI engineer burns on the server, so it is slow there too. Other burns run in the visitor's browser.
- The server refuses to start online without a password.
- Render installs exactly what `pnpm-lock.yaml` lists. After changing `package.json`, run `pnpm install --lockfile-only --ignore-workspace` in this folder and commit the file, or the build fails.

## How it is used

1. **Upload a floor plan.** This is the only required step.
2. **The app works by itself.** It finds the walls, reads the names and sizes, works out the scale and the ways out, builds the 3D model, checks the code and burns every room. Rooms show up on the 3D map as they finish.
3. **One page gives the answer.** How many people may not get out, where the worst fire is, that fire playing in 3D, and what to fix with what each fix achieves.
4. **"Fix everything and burn again"** applies the fixes, burns every room again and plays before and after side by side.

The 3D view can be moved, turned, zoomed and reset at any time, also while rooms are burning; before and after move together. Every problem that has a place has "Show me where", and the longest walk is drawn as a line to its exit. The app says "AI", never a product name.

While a fire plays, each design lists what it has against fire, and greys out what it lacks. When the alarm or the sprinklers go off, their entry lights up with the time, a marker on the model shows where, and the sound plays: three beeps and a pause for the alarm, hissing water for sprinklers. It can be muted. Only the alarm, sprinklers and exits change how a fire goes; extinguishers, signs and lights are shown but have no effect on it.

It asks one question, and only when no size can be read on the drawing: how wide is this building? What it had to assume (use, storeys, people, ceiling, fire type) is listed on the result and can be changed there. Drawing tools (exits, scale, walls, stairs, outdoors, room names) are behind "Something wrong? Correct it".

With AI on, Claude also reads the drawing and double-checks the exits and stairs. It may take out a false exit by itself, because that can only make the building look worse. Anything that would make the building look safer waits for a person to say yes.

## Pages

| Page | Link |
|---|---|
| All plans | `/plans` |
| Add a plan | `/plans/new` |
| The result: verdict, fires in 3D, fixes, assumptions, past burns, AI engineer | `/plans/<id>` |
| Correct the drawing | `/plans/<id>/correct` |
| One past burn, replayed | `/plans/<id>/burns/<burn id>` |

Older links (`setup`, `design`, `risk`, `burns`) lead to the right page. IDs are random, so links cannot be guessed. Changes save as you make them.

New exits are planned together: the fewest that bring everyone within the walking limit, off a shared space where possible. Sprinklers are suggested when their longer limit saves several stairs. Floor too deep inside for any outside wall is reported for an architect, not "fixed".

## What is stored

| Collection | Holds |
|---|---|
| `plans` | Name, scale, corrections, building details and accepted fixes |
| `burns` | Results of each burn, numbered per plan |
| `risks` | The latest risk map and fix ranking of each plan |
| `engineerRuns` | The latest AI engineer run of each plan |
| `settings` | Whether AI is turned on |
| `planFiles` (GridFS) | The uploaded drawing |
| `recordings` (GridFS) | The full burn, with the design as it was, so old burns replay the same after the plan changes |

There are no user accounts. On your computer the server only answers requests from that computer. Online, everyone signs in with one shared password and sees the same plans.

## How it works

1. **Upload** a PDF, PNG, JPG or SVG of one floor.
2. **Check the reading.** The app finds walls, rooms, doors, windows and stairs. The scale comes from the sizes written on it. Mistakes can be corrected with the Exits, Wall, Erase and Stair tools behind "Something wrong? Correct it".
3. **3D model.** Drawn by the app from what it read: walls, windows, doors, floors and room names. The uploaded picture is not used in it; it stays on the correction page to check against. Every exit and piece of equipment is modelled where it is placed, with a symbol above it and a key at the top right.
4. **Problems and fixes.** Each has a code clause, and most have a one-click fix.
5. **Burn it.** Click where the fire starts. Smoke, flames and people play back on a timeline.
6. **Fix and burn again.** Every burn is kept in a table for comparison.
7. **Find the deadliest fire.** Burns every room, colours the 3D plan by how many people do not get out, tests each fix against the worst fire, and replays that fire before and after.

## AI engineer

Off until someone turns it on, at the bottom of any plan's result. The server refuses AI requests while it is off.

Claude proposes a design, the code checks and the burn measure it, and Claude tries again, up to 6 times. The app picks the best design from the measurements: fewest code problems first, then fewest people not getting out. Claude's written conclusion is labelled as Claude's.

- **What is sent:** the plan image, room and exit measurements, building details, code problems and burn results. The plan's file name and ID are not sent, but anything printed on the drawing is.
- **Where:** Anthropic's Claude API, which keeps data for 30 days with the default model, `claude-opus-5-6`. If a safety check declines a request, another Claude model may finish it.
- **Cost:** billed to your Claude API account. Each run shows an approximate cost.
- **Setup:** put `ANTHROPIC_API_KEY` in `.env`. `ANTHROPIC_MODEL` there picks the model. Changes apply to the next run. Without a key there, the app uses a key set in the shell or an `ant auth login` sign-in.
- **Tests** use a stand-in for the Claude API, so they send nothing and cost nothing.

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
- **Repeats:** each burn runs several times with people in different places. Every number is the worst of those runs, and the fire shown is that same run, so the picture and the number always agree.

**Limits.** This is a simplified model for comparing designs. It does not predict a real fire and has not been validated by a fire engineer. Reaction times, smoke yields and the overcome threshold are assumptions in `src/core/sim.ts`. Extinguishers, signs, emergency lights and the width of inside doors do not affect how people move in the burn. The risk map starts one fire per room and burns it 3 times; the deadliest fire and each fix are burned 5 times.

## Sample plans

`public/samples/` holds eleven clean floor plans to upload, drawn by `python3 scripts/make-samples.py`. Stairs of one building line up between its floors. Doors, stair sizes and fire equipment are our own on all of them, so the results say nothing about any real building.

| Files | Based on |
|---|---|
| `office-*` | Redrawn from the [Faisal One brochure](https://d1cfquefcjh1gg.cloudfront.net/miscs/Faisal-One-Digital-Brochure-com.pdf), Karachi: ground floor, and floors 11 to 21 |
| `mall-*` | Traced from the first floor of [Dolce Mall](https://zameenlelo.com/dolce-mall-karachi/), Bahria Town Karachi. Small shops are merged, and the ground floor is the same outline with street doors |
| `apartments-*` | Our own layout; flat types follow [Coral Towers](https://cdn.pk.emaar.com/wp-content/uploads/2020/09/Coral-Towers_-Brochure.pdf), Karachi |
| `school-*` | Our own layout; room count follows [TCF's standard school](https://tcfcanada.org/schools/) |
| `factory-*` | Our own layout; floor uses follow a Karachi garment factory in the [International Accord's public list](https://internationalaccord.org/wp-content/uploads/2025/12/Factory-Disclosure-Report-Pakistan-December-2025.pdf) |

## Not included yet

- More than 20,000 people in one burn. Everyone on a floor is followed; the limit only guards against a mistyped number

- More than one floor at a time
- DWG or DXF files (export a PDF first)
- Room names and sizes are read off the drawing on this computer (Tesseract, no internet), or by Claude when AI is on. Very small writing can be missed, so names and the scale can be corrected
- Unusual drawings can still be misread. The correction page has tools for walls, stairs, exits and outdoor spaces
- Existing buildings, which have different limits
- Hospitals, assembly halls and hotels
- Fire doors, smoke extraction and stair pressurisation
- Exporting a report
- Renaming a plan
- User accounts

## Code

| File | Does |
|---|---|
| `src/core/plan.ts` | Finds walls in the drawing |
| `src/core/hollow.ts` | Finds walls drawn as two thin lines, and their windows |
| `src/floor.ts`, `src/equipment.ts`, `src/icons.tsx` | The 3D floor, the safety equipment and its symbols |
| `src/core/geometry.ts` | Rooms, doors, exits, stairs, walking distance |
| `src/core/rules.ts` | Code checks and fixes |
| `src/core/sim.ts` | Fire, smoke and people |
| `src/core/risk.ts` | Risk map, fix ranking, and building and comparing AI designs |
| `src/Viewer.ts` | 3D view and animation |
| `src/App.tsx`, `src/pages/` | Page links and pages |
| `src/PlanLayout.tsx` | Loads a plan by ID and saves changes |
| `server/api.ts`, `server/schema.ts` | API, validation and storage |
| `server/engineer.ts`, `server/pool.ts` | AI engineer, and burns on the server |
