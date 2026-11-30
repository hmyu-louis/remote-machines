# Remote Machines

Operate the R-01 excavator and R-02 dump truck from a full-viewport remote station. Both vehicles start in the corner car park. Drive out to the marked trench and deliver 0.10 m³ of soil to the stockpile to complete the job.

## Run locally

```sh
npm install
npm run dev
```

Open the local URL printed by Vite. Use `npm run build` to generate a static site in `dist/` and `npm run preview` to serve that build locally.

## Teleoperation cameras & HUD

Click the 3D view to capture the mouse for Battleship-style pan/tilt camera aiming (or drag with the mouse when unlocked). The R-01 carries four physical onboard camera pods plus a third-person chase rig, paired with a top-down 2D clearance radar showing the trench, stockpile ring, obstacles, boulders, track heading, tail-swing radius, and active camera FOV cone:

1. **Mast Cam (`1`, default)** — Elevated left-outboard PTZ gimbal on the open-frame sensor arch overlooking both front tracks, boom, and worksite.
2. **Stick Cam (`2`)** — Dipper-mounted work camera aimed straight into the bucket teeth and trench floor with zero blind spot in deep cuts.
3. **Right Wing Cam (`3`)** — Right shoulder outrigger camera eliminating cross-boom blind spots over the stockpile and right track.
4. **Rear Cam (`4`)** — Wide-angle counterweight camera for reversing out of the car park and checking tail-swing clearance.

## Scoop and dump

1. Drive out of the corner car park with `W`/`S` and `A`/`D` to reach the marked trench.
2. Hold `K` briefly to lower the teeth into the soil (switch to **Stick Cam** with `Tab` or `2` for a close-up view of the cutting edge).
3. Hold `J` and `O` together to pull the stick in and curl the bucket. Use `K` for a deeper bite.
4. Raise the boom with `I`, then use `E` to swing right toward the ring. Extend the stick with `L` if you need more reach.
5. Hold `U` over the ring to empty the bucket. Dirt falls from the mouth and adds to the pile as it lands.

## Haul soil and rocks with the dump truck

1. Press `Y` to switch vehicles. Drive the truck with `W` / `S` and steer with `A` / `D`. In onboard view, `1` selects the drive camera, `2` looks into the bed, and `3` looks rearward.
2. Park with the lowered bed within reach of the excavator. Switch back, raise the boom with `I`, extend the stick with `L`, and swing over the bed. Hold `U` to unload soil and any rocks in the bucket. The bed holds up to 1.25 m³ combined, and the HUD shows how many rocks it carries.
3. Swing the excavator clear and switch back to the truck. Drive to the unload point and hold `I` to tip the bed and open the tailgate. Soil and rocks fall behind the truck. Hold `K` to lower the bed and close the gate.

## Work around the yard

The trench stripes mark the job area. You can dig, deposit, and rescoop soil throughout the yard, down to a bedrock layer roughly 0.72 m deep. A full bucket pushes excess soil into ridges. The tracks respond to uneven terrain. Survey stakes tip over on contact, while the shed, fence, and barriers stop the tracks or bucket.

To use the bucket like a blade, fully curl it with `O`, then ease down with `K` until the HUD shows the bucket back touching the ground. Drive forward with `W` to push a ridge, or use `Q` / `E` to sweep soil sideways. The tracks also shove loose spoil as they pass over it.

Both the tracks and bucket can push rocks. To pick up a small rock, place the teeth just below its middle, curl with `O`, and lift with `I`. Try the practice rock near the trench. The Rocks readout counts the load, and `U` rolls it out. Large boulders are too big to lift and can be pushed or rolled.

| Input | Action |
| --- | --- |
| `Y` | Switch between the excavator and dump truck |
| `W` / `S` | Drive forward or reverse |
| `A` / `D` | Steer. The excavator can pivot in place |
| `Q` / `E` | Slew the upper body |
| `J` / `L` | Retract or extend the stick |
| `I` / `K` | Raise or lower the boom or dump bed |
| `U` / `O` | Open or curl the bucket |
| Hold `Shift` | Fine control (32% speed) |
| Click + Mouse | Lock mouse to pan/tilt active PTZ camera or orbit chase view (drag fallback supported) |
| `Tab` / `1`–`4` | Cycle or select an onboard camera on the active vehicle |
| `C` / `V` | Toggle Onboard ↔ Chase view / toggle Chase follow mode |
| `Z` / Scroll | Toggle `2×` optical zoom (or zoom distance in Chase view) |
| `R` | Recenter active camera bore-sight |
| `Esc` | Release mouse and open pause / sensitivity / controls menu |

Drive directions are relative to the tracks. The HUD bearing rose and clearance radar show track heading, upper-body slew, and camera sightline separately. See [the game plan](GAME_PLAN.md) for the larger project.

Run `npm test` to check vehicle motion, excavator-to-truck soil transfer, stockpile delivery, rock handling, and camera mounts.
