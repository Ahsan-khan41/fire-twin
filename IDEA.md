# FireTwin: idea brief for review

**In one line:** upload a building's floor plan, see it in 3D, find its fire safety problems, burn it, fix it, and burn it again before anyone builds it.

**What we want from you:** challenge the idea and make the "wow moment" stronger. Our questions are at the end.

## The problem

A code check can say that a planned building breaks a rule. It does not show what that means for the people inside, or which fix helps most. FireTwin shows both on the building's own plan.

**Who it is for:** construction engineers checking a planned building, and government reviewers approving one. We have not yet interviewed either group.

## What works today

FireTwin is a working web app that runs on one computer.

1. **Upload** a floor plan (PDF, PNG, JPG or SVG, one floor).
2. **Set the scale** and correct any walls, exits or stairs it misread.
3. **See it in 3D.**
4. **Get a list of problems**, such as too few stairs, a stair that is too narrow, or missing extinguishers and alarms. Each shows its clause in the Building Code of Pakistan, Fire Safety Provisions 2016. Many have a one-click fix.
5. **Burn it.** Choose where the fire starts, then watch smoke spread and people try to get out.
6. **Fix it and burn it again**, then compare the results.

Plans and burns are saved, and each has its own page and link.

### Example: our sample office, 65 people, same fire

| Design | Overcome by smoke or heat | Everyone out |
|---|---|---|
| As drawn | 12 to 20 | No |
| With the suggested fixes | 0 | 1:50 to 2:01 (min:sec) |

Each burn runs 5 times with different people, so results are ranges. We drew this sample plan ourselves. These numbers compare two designs; they do not predict a real fire.

## The wow moment we propose (not built yet)

### "Find the deadliest fire"

Today the user chooses where the fire starts. Instead, they would press one button:

1. The app burns **every room** in the building.
2. The 3D floor becomes a **risk map**, coloured by how many people are overcome when the fire starts in each room.
3. It jumps to the worst room and plays that fire.
4. It tests every fix and **ranks them by people saved**. For example (made-up numbers): "Second stair: 14 fewer people overcome. Wider door: 1 fewer."
5. It replays the same fire **before and after, side by side**.

**Why we think it works:** the user goes from "you broke clause 10.11.2" to "this room is the most dangerous, and this one change helps most". It also builds on the burn engine we already have.

### What could follow

- **A PDF report** with problems, clauses, fixes and before/after results. This may be what engineers would pay for.
- **Proof of accuracy:** compare our results with an established fire simulator, such as NIST's FDS, and publish the differences.
- **Cost of each fix,** to show the most lives saved for the money.

We would leave out AI chat, a mobile app and VR for now.

## Our honest rating

This is the builder's own opinion, not outside feedback.

- **As a demo: 7/10.** It works from start to finish.
- **As a YC application: 3/10.** No engineer has used it, there is no sign of demand yet, and the fire results have not been checked against an accepted model.

## Weak points

- **Reading real drawings is not reliable yet.** It uses fixed rules on the image, not AI. On the first outside drawing we tried, a screenshot of a home, it found the walls and all four windows but missed the stair.
- **A wrong scale spoils everything.** On that same drawing, one wall was entered as 15 m when it was probably about 4 m. The app read the whole floor as one room and gave no warning.
- **The fire model is simplified.** It is meant for comparing designs, not predicting deaths.
- **It covers one floor and part of one country's code.** A licensed fire engineer must still confirm the design.
- **No sign-in yet,** so it cannot be shared online.

## Questions for you

1. Is "Find the deadliest fire" a real wow moment? What would make it stronger?
2. What should someone see in the first 30 seconds of a demo?
3. Who would pay first: engineers, builders, government or insurers? Why?
4. What similar products do you know, and what would make this clearly different?
5. What proof would you need before trusting the results?
6. If we could build only one more thing, what should it be?
7. What would make you reject this idea?
