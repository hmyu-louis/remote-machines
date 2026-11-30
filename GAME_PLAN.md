# Remote Machines Game Plan

Remote Machines is a lightweight, single-player 3D browser game for operating machines from a remote station. The first playable machine is a cabless tracked excavator. Make a controlled cut, carry a full bucket through a swing, and place the spoil accurately. Both cameras support the entire job. The excavator has a low equipment housing, an offset camera pod, exposed hydraulic cylinders, and a visible marker at the front of the tracks.

## First Playable Job

The prototype starts above the marked trench with room to pivot and try each joint. Deliver 0.10 m³ of soil to the stockpile to complete the job. You can keep operating throughout the yard after delivery. Restart restores the original terrain, rocks, and machine pose.

For the longer grading job, the starting tuning targets are a 3 × 1 m trench with a 0.5 m target depth and a 0.25 m³ bucket. That makes the nominal cut six full buckets. To complete the job, bring at least 80% of the trench floor within 0.10 m of grade and deliver at least 1.2 m³ of spoil to the stockpile. The trench overlay shows shallow, in-tolerance, and overcut areas. An optional grade readout shows the height of the cutting edge relative to the target floor. The player still steers the cut through the joints. [Caterpillar grade guidance reference](https://www.cat.com/en_US/articles/for-owners/grade-with-assist-efficiency.html)

A typical scoop takes several coordinated actions. Lower the boom until the teeth meet the surface, draw the stick in while curling the bucket, then raise the boom to clear the trench. Slew toward the pile and open the bucket once the lip is over it. A deep bite slows the linkage. A shallow bite fills the bucket more slowly. The HUD reports bucket fill, cut depth, spoil delivered, and the immediate cause when motion is limited.

## Desktop Controls

| Input | Action | Reference frame |
| --- | --- | --- |
| `W` / `S` | Drive forward / reverse | Track chassis |
| `A` / `D` | Steer left / right. Pivot in place at up to about 40° per second | Track chassis |
| `Q` / `E` | Slew the upper body left / right through 360° | Upper body relative to the tracks |
| `J` / `L` | Retract / extend the stick | Stick pivot on the boom |
| `I` / `K` | Raise / lower the boom | Boom pivot on the upper body |
| `U` / `O` | Open / curl the bucket | Bucket pivot on the stick |
| Hold `Shift` | Reduce travel, slew, and joint speed for fine control | All motion axes |
| `C` | Toggle onboard and third-person views | Camera |
| `V` | Switch third-person follow between the upper body and tracks | Camera |
| Right mouse drag / wheel | Pan the onboard camera or orbit outside / zoom outside | Camera |
| `Esc` | Pause and open the controls and restart menu | Session |

The left hand handles travel and slew. The right hand has a dedicated pair for each joint. `J` + `O` retracts the stick and curls the bucket together. `I` can raise the boom during the same motion. Opposite inputs on a single axis cancel. The machine accepts all six motion axes concurrently. Each key pair maps to a signed command that can also accept proportional input from a gamepad later. The keyboard layout keeps the boom, stick, bucket, and slew functions independently operable. [Caterpillar bucket and arm control reference](https://parts.cat.com/en/catcorp/product/175-6296)

## Machine Response

- **Tracks.** Mix travel and steering into left and right track speeds and normalize them together to preserve their ratio. Opposing track speeds pivot the machine. Unequal speeds produce an arc, with gentler steering during travel. Ramp the steering and cap its pivot rate independently of the forward speed. Each track accelerates and brakes at a bounded rate, and a reversal passes through zero. Track speed drives the tread animation. Track contact samples keep chassis pitch and roll tied to the changing terrain. Steep steps and unsupported trench edges limit travel, with reverse available to back away.
- **Slew.** The upper body carries its own angle relative to the chassis. Turning the chassis carries the upper body with it. Counter-slewing can hold the bucket approximately on its world heading. Slew has inertia and decelerates to a hold when released. The camera never enters the steering calculation.
- **Hydraulics.** Each joint has its own lever response, rate, travel limits, and damping near its end stops. Releasing a key brings that joint to a hold. Cylinders extend between their actual mounting points. The boom, stick, and bucket draw from a shared simulated flow allowance. When simultaneous demand exceeds it, their joint rates scale down together. A joint at a stop releases its allocation so the other joints can keep moving. Tune slew separately and reduce available motion under heavy digging resistance. [Caterpillar simultaneous implement flow reference](https://www.cat.com/en_US/products/new/equipment/hydraulic-mining-shovels/hydraulic-mining-shovels/130421.html)
- **Contact and load.** The shed, fence, and barriers block the chassis and bucket on contact. Survey stakes tip over when struck. The arm envelope limits motion into the machine and allows retreat. Track support, arm reach, slew direction, and bucket load feed a simple stability estimate. Near the limit, the HUD warns and commands that increase the load moment slow down. Commands that lower the moment remain available.

## Onboard and Third Person Cameras

Start in an elevated third-person work view that follows the upper body and frames the bucket and at least part of the tracks. `V` selects a chassis-following view for travel. Mouse orbit and zoom are optional. The camera retracts when ground or props obstruct its path, with damped follow and an immediate correction for occlusion.

`C` switches to the camera pod mounted beside the boom. A wide view and limited pan let the player see the cutting edge and dump area from the machine. Both views show a track-forward arrow and an upper-body heading marker. When the upper body faces aft, `W` still moves toward the front of the tracks. A camera switch preserves held inputs, machine pose, and bucket load. Losing focus or hiding the tab pauses the game and clears held keys. Resume requires a deliberate action.

## Terrain and Soil Transfer

Use a heightfield for the yard, with roughly 0.25 m cells. The same surface supplies bucket, track, and camera queries and the visible terrain. Soil throughout the playable yard can be cut down to a bedrock layer roughly 0.72 m deep. Fixed foundations stay firm. Target-grade overlays come from the job geometry and allow the player to see both undercut and overcut.

At each simulation step, sweep the bucket edge across its previous and proposed positions. Cut where the teeth move through diggable soil in the cutting direction at a viable bucket angle. Limit the volume collected by the swept area, resistance, and remaining bucket capacity. A full bucket can displace loose soil to either side while bedrock limits the tool's depth. The bucket's back, underside, and side plates can push dirt into a ridge. The tracks move raised spoil along their path.

Opening a tipped bucket starts a bounded flow that continues while it is open after the command is released. Falling clumps leave the bucket mouth and follow gravity to the ground. Each impact adds its share to the pile and steep slopes settle locally. Transfers preserve the total soil volume on the ground, in the bucket, and in the air. Landed soil can be scooped or pushed again.

The tracks and bucket can push loose rocks and roll large boulders. Bucket-sized rocks can ride in the bucket after a low curl. They share bucket capacity with soil and fall under gravity when released.

## Browser Architecture and Performance

- Use one Vite and Three.js project that builds to static files. Build the machine and site from a compact set of reusable meshes and materials. Start with one directional shadow, cap device pixel ratio, pool particles, and update only the terrain chunks touched by a cut or deposit.
- Run the simulation at 60 Hz with a bounded catch-up loop. Interpolate poses for rendering. Input supplies signed motion commands. The simulation consumes commands and owns the machine pose, contacts, terrain, and soil inventory. Rendering, camera rigs, and the HUD read that state. Job rules consume terrain and stockpile measurements.
- Keep track geometry, joint pivots, limits, response curves, and capacity in an excavator configuration. Keep track drive, slew, and the digging linkage together in the excavator module. Add future categories such as tanks and walkers as modules within `remote-machines/`, each with its own movement and controls. Share the browser interface, input handling, camera utilities, and render loop across categories as they are added.
- Target smooth 60 fps at 1080p on a laptop with integrated graphics and an initial compressed download at or below 1 MiB. Profile sustained digging and dumping as well as idle rendering. The release check records the machine, browser, load size, and frame timings.

## Build Order and Acceptance Checks

| Phase | Deliverable | Pass condition |
| --- | --- | --- |
| 1. Machine and cameras | Graybox yard, differential tracks, independent slew, three articulation axes, both cameras | `W` + `Q` travels and slews at once. `A` and `D` pivot smoothly at rest and steer more gently on the move. `C` can switch during a moving, held-key command without interrupting it. Drive direction stays legible at 180° of slew. |
| 2. Control feel and contact | Rate limits, hydraulic flow sharing, track support, contact envelopes, and precision mode | `H` + `I` + `U` works on the test keyboards. `Shift` enables a smaller correction. A joint at its stop leaves other joints operable. Releasing input settles the machine without drift. A blocked motion allows recovery inputs. |
| 3. Excavation and job | Cut, fill, spill, deposit, grade overlay, scoring, and restart | Digging works throughout the playable yard, and a cut and dump change both terrain regions. Full buckets can displace soil and empty near ground level. Soil volume is conserved within numerical tolerance. The delivery job can be completed in each view. |
| 4. Browser release | Static build, visual and audio feedback, performance and input checks | Scripted runs produce matching simulation results at 30, 60, and 120 Hz render cadences. Blur and tab changes clear input. The camera clears obstacles. Chrome, Edge, and Firefox complete the job, and profiling confirms the artifact and frame budgets. |
