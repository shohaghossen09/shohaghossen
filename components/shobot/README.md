# SHOBOT — 3D robot host

A walking, running, talking, sleeping 3D robot that hosts the portfolio. Fully additive:
one import + `<ShobotHost />` in `app/layout.tsx`, the model in `public/models/shobot.glb`,
and everything else lives in this folder. **No new npm dependencies** (own tiny WebGL engine).

## What he does
- Runs in on load, introduces himself, and gives a short line for each scroll chapter
  (hero, about, services, work, process, value, contact) and for /about, /work, /cv.
- Explores the whole page: he scans the real page (headings, cards, images), runs to a launch point and leaps onto
  those surfaces, sits/waves/dances up there, rides them as you scroll and drops down when they leave the screen
  (`engine/platforms.ts`, `explore` / `leap` in `engine/brain.ts`).
- Idles with a personality: walks, runs, waves, jumps, dances, spins, sits, thinks, looks around.
- Climbs onto the bottom nav pill like a platform when he crosses it.
- Falls asleep (Zzz, dimmed antenna glow) after ~40 s of no activity; any scroll/click/key wakes him.
- Follows your cursor with head + eyes, blushes when you hover, giggles/spins if you click fast.
- Clicking him just makes him wave and say hi (or wakes him up). There is no pop-up menu any more.
- On the home page, when the footer card appears at the very end, he runs over and sits on top of it
  (`perch` in `engine/brain.ts`, footer detection in `engine/shobot.ts`); he hops down when you scroll back up.
- Respects `prefers-reduced-motion` (no travelling/jumping), hides when printing, renders nothing
  if WebGL or the model is unavailable.

## Files
- `ShobotHost.tsx` — React overlay: canvas, speech bubble, click reaction, preferences.
- `dialogue.ts` — everything he says (edit freely).
- `engine/theme.ts` — colour themes (sage-green toy look by default; 10 colours each).
- `engine/behaviors.ts` — animation clips (walk, run, wave, dance, sleep ...).
- `engine/brain.ts` — what he decides to do, when he sleeps, how he reacts.
- `engine/rig.ts`, `renderer.ts`, `glb.ts`, `math.ts`, `pose.ts`, `shobot.ts` — loader, rig, WebGL, glue.

## Look
Smooth glossy toy-plastic shading (soft wrapped light, sheen + highlight, no outlines), a curved smile,
big glossy eyes, a zigzag wire antenna plus a straight orange stick, and a soft shadow cast on the floor
(rendered into a small shadow map and blurred; falls back to a CSS blob if the GPU can't do it).
Tweak the shadow in `engine/renderer.ts` (`shadowDir`, `shadowHalf`) and `engine/shobot.ts` (`strength`, `contact`).

## Handy tweaks
- Size: `BASE_W` / `BASE_H` in `engine/shobot.ts`.
- Sleepiness: `SLEEP_AFTER` in `engine/brain.ts`.
- Where he stands per chapter: `STATIONS` in `engine/brain.ts` (0 = left edge, 1 = right edge).
- Remove completely: delete the two SHOBOT lines in `app/layout.tsx`.
- Debug poses: open the site with `?shobot-debug` and use `window.__shobot.brain.debug = { action: "dance", t: 1 }`.

## About page: drive-around world
`/about` is a small 3D toy island (inspired by explorable-world portfolios): SHOBOT drives a buggy, you park on
six glowing stations (Origin, Craft, Tech, Work, Process, Contact) and each opens a card with your real content from
`data/portfolioData.ts`. Controls: W A S D / arrows, Space jump, Shift boost, B handbrake (drift), H horn, M map, N sound, R reset; touch gets a stick + buttons.
The old scroll-style About page has been removed; if WebGL is unavailable the page shows a short message with TRY AGAIN and BACK HOME.
Pushable crates, cones, balls and a ten-pin bowling triangle, a spinning windmill, soft shadows, dust, tyre marks,
boost flames, confetti at stations, drifting petals, camera shake and a progress tracker with a "next station" compass.
**Physics** (`world/engine/physics.ts`, no libraries): the buggy is a dynamic vehicle model — tyre grip from slip angle with a friction circle,
weight transfer (lift off or brake and the tail steps out), a 4-speed gearbox with shift cuts and rev limiter, wheel-spin, handbrake drifts,
spring-damper body pitch / roll / bounce and visible wheel travel, steering assist, grass is slipperier than the road. Hits are impulses at the contact
point, so clipping a corner spins you. Two yellow ramps launch the car (boost for more air). Props are small rigid bodies: crates, cones and pins
tip over and tumble, a 3-2-1 crate pyramid collapses when its base is knocked out, balls really roll and bounce.
**Physics update:** the simulation runs at a fixed 120 Hz whatever the frame rate (same grip, same jumps, no tunnelling) and the car is drawn
interpolated between steps, so motion is smooth at 60 / 120 / 144 Hz. Wall hits now use restitution that fades at low speed, Coulomb scrape friction
(a glancing blow scrubs speed instead of sliding on at full speed), crumple loss, and kick the body on its springs.
**Day cycle (automatic, four clear looks):** the world runs its own clock, one day is eight minutes (`T_CYCLE` in `world.ts`; the page opens on a fresh morning). A small chip shows the phase and the clock time.
`KEYS` in `world.ts` is a table of keyframes (sun colour, sky, haze, ground bounce, exposure); the sun and the moon follow real arcs, shadows stretch long when the light is low.
- **Morning** (about 05:30 to 12:00): low, cool gold light from the east, pale mist over the meadow, fresh blue sky, dew-bright grass.
- **Afternoon** (about 12:00 to 16:30): high white sun, deep blue sky, crisp air and short shadows at noon, warming to gold.
- **Evening** (about 16:30 to 19:30): long orange golden-hour light, a red-orange sunset with a glowing horizon and warm clouds, then a violet dusk with the first lamps.
- **Night** (about 19:30 to 05:00): the moonlit night described below.
Night swaps the whole light rig (`Atmosphere.night` / `moon` / `hl*` in `shobot/engine/nature.ts`): a bright silver-blue full moon that drifts across the sky and lights the land,
a deep blue sky full of twinkling stars, a big moon disc with seas and craters, dense haze, lit street lamps and windows, two real headlamp cones that light the road, grass and props
in front of the car, tail lights, **150 fireflies** that blink on their own rhythm and scatter when you drive close, crickets; birds sleep. The HUD switches to a dark skin at night.
Tune `NIGHTA` in `world.ts` (moon colour, haze, exposure) for a brighter or darker night. A soft vignette and film grain sit over the scene (`.aw-vig`).
**Round 6 — tracks, ponds, frogs, stars:**
- **Tyre tracks** (`shobot/engine/trail.ts`): a wrap-around map of the ground around the car (1024 x 1024 texels, 10 cm each, two channels). Every wheel presses a print into it:
  grass lies down in the print and wears through to brown soil when you spin or drift, sand gets grooves (with a lit groove wall), the road only shows skid marks. Tyres that leave a pond
  carry water out and leave wet dark prints that dry over a few metres. Prints last a few minutes and the buffer follows the car.
- **Real pond basins:** the ponds are dug-out bowls (the meadow floor has a hole, `uHoleA` in the surface shader; `Terrain.basins` in `physics.ts`), the water is below the lawn,
  and the car really drives down into them: tyres sink about half way and the body sinks with them. Each wet tyre throws spray, churns white foam and sends rings across the water; the bow wave piles up at the grille.
- **Frogs** (`world.ts`, `frogs`): 2 to 5 per pond, sitting on lily pads and the bank. They blink, swell their throat when they croak (synthesised croak, panned, more at night), hop pad to pad with a splash ring,
  float with only the back and eyes showing, and jump away from the buggy or a big splash.
- **Golden stars:** about 30 spinning gold coins on the roads, up above the ramps (jump for them), in the meadow and one in the middle of each pond; the HUD counts them, and cheers for airtime, big splashes and the first startled frog.
**Mobile:** safe-area insets, `100dvh`, controls that ride above the page-nav pill in portrait, a compact two-by-two button pad and side card in landscape, 44px-class tap targets, tap to dismiss the intro,
pinch-zoom / drag-orbit, adaptive resolution. The contact form uses 16px inputs so iOS does not zoom on focus.
Station signs are placed by search (`signs` in `world.ts`) on open ground beside each pad, clear of every road, and get a solid collider wall.
**Map:** a small round minimap sits top-left (always north-up). Click it, press M or use the MAP button to open the full map (like a battle-royale map).
Both are painted from the real scene: shallow-water halo and foam, sand, mottled meadow, ponds, every tree (shadow + lit canopy), the cottages, the winding roads
with kerbs and dashed lines, and the six station pads. **You are the buggy** — a top-down car icon with headlights and a light cone that turns with the car.
Visited stations are ticked; click a station or its legend entry to see where it is; Esc / M / x closes it.
Sound is synthesised live with the Web Audio API (no audio files): a chill generative music loop, an engine that follows the gearbox
(shifts, rev limiter, exhaust crackle, turbo whistle on boost), tyre roll that changes between road and grass, squeal, handbrake ratchet, reverse beeper,
suspension thumps, material-specific impacts (wood crates, plastic cones, rubber balls, tree trunks, metal posts, stone) panned and attenuated by distance,
starter-motor start-up, horn (H), jump and landing, station chimes, breeze and birdsong. It starts on the first key press or tap;
N or the SOUND button mutes (remembered, and muting suspends audio).
**Performance:** props outside the camera are culled (spatial cells), the shadow pass is culled too, glow sprites are drawn
in one batch, tyre marks are one dynamic mesh, GL state/uniforms are cached, the render resolution adapts to frame time,
pixel ratio is capped at 1.5, MSAA is only used on low-DPI screens, the loop slows to 30 fps when nothing moves, and the
driver robot uses a low-detail copy of the model (`new Rig(gltf, renderer, 34)`; the home-page mascot keeps full detail).
**Realistic look** (`shobot/engine/nature.ts`, zero dependencies): the About world renders with a physically-flavoured shader —
linear-light sun + sky light, soft sky reflections, world-space surface variation, haze and filmic (ACES) tone mapping — and a natural palette
(`NAT` table in `world.ts`). The island now sits in a real sea:
- **Bigger island** (radius 112, about 3.5x the area) with a real winding road network: a main road that swings in and out between the six stations
  (smooth Catmull-Rom curves, gravel shoulder, painted edge and dashed centre lines) plus three bending lanes from the start pad. `layout.ts` builds the roads once;
  the 3D scene, the grass mask, scenery placement and the map all read the same `ROADS`.
- **Grass**: a dense lawn (about 13,000 tufts / 50,000 blades) in a 40-unit window around the buggy, with a wider meadow of bigger blades (about 10,000 tufts) beyond it.
  Every blade sways in a wind that gusts and turns (`nature.wind`), bends away from the buggy, takes soft shadows, is lit with translucency, and soft flower
  meadows (yellow, white, pink, violet) grow from a painted map (`world/engine/mask.ts`) that also keeps grass off roads, pads, ramps and ponds. The physics reads the same
  map, so the buggy slides on grass. Density adapts to frame time first (`nature.grassDraw`), then the render scale; phones start lighter.
- **Trees** (`world/engine/flora.ts`): oak, birch, spruce, poplar, blossom and palm, each built from bent branch tubes and ragged leaf clusters (a pool of variants, then scaled and rotated),
  planted in forests, groves and lone trees. The canopy shader breaks the surface into leaf clusters. Plus bushes, boulders, reeds, cattails and wild flowers.
- **Everything sways**: wind bends trees (trunk and canopy together), bushes, reeds, flowers and palm fronds in the vertex shader, with leaf flutter on top; petals, leaves and
  butterflies drift on the same wind.
- **Water**: a sea with a wide beach (dry sand, damp sand, sea floor), long swell, whitecaps, Fresnel sky reflection, sun glitter and sparkle, Beer-Lambert colour
  (red absorbed first), moving caustics on the bottom, and shore foam. A lake and three ponds with muddy banks, stones, reeds, lily pads and ambient raindrop rings.
  Drive in: spray, rings spreading on the surface, a splash sound, wading hiss, a little drag. Wave sound swells as you near the beach.
- **Objects** (`world/engine/props.ts`): barn with a fenced paddock and hay bales, lighthouse, pier with a rowboat, beach umbrellas and loungers, a campsite with tents and a flickering
  campfire, benches, fences, stone walls, signposts, lamps, houses, stumps, logs and mushrooms. Extra pushables: a crate wall, a cone slalom and a pit of balls.
- **Your own models** (`public/models/shobot-car.smdl`, `cottage.smdl`): the buggy and the cottages are converted from the supplied `car.glb` / `cottage.glb`
  by `tools/glb2smdl.py` (`python3 tools/glb2smdl.py car.glb public/models/shobot-car.smdl --mode car`, `... cottage.glb public/models/cottage.smdl --mode static`).
  The converter bakes node transforms, drops the generic grunge textures and keeps each material as a flat PBR-ish colour, de-duplicates the four wheels and writes a compact
  file that `world/engine/smodel.ts` loads. The wheels spin and steer, SHOBOT sits in the cockpit, and ten cottages (with chimney smoke) replace the old procedural houses.
  If a model file fails to load the world falls back to the earlier procedural buggy and houses.
- **Camera — every angle:** drag (or one-finger swipe) to orbit around the buggy (any yaw and pitch), wheel / pinch to zoom, right-drag or Q / E to turn, C to cycle overview / chase / free,
  double-click to snap back to the default overview.
- **Info on the station signs:** every sign shows real content on both faces (readable from any camera angle): Origin (name, role, years, projects shipped, Awwwards, degree),
  Craft (the six services), Tech Garage (stack chips), Featured Work (each project with its headline result), How I Work (the six steps) and Say Hello (email, phone, socials, location, availability).
  The text is painted on a canvas by `world/engine/boards.ts` and drawn as a mip-mapped textured quad (`Renderer.createDecal` / `drawDecal`).
  **To change what a sign says, edit `data/portfolioData.ts`, or the layout of each board in `components/world/boardContent.ts`** (add awards, a thesis, certificates and so on as extra `items`, `stats` or `chips`).
- **Things break:** barrels, picket fences, pumpkins and hay bales are solid when you bump them slowly and burst into staves, rails, chunks and straw when you hit them fast
  (flying pieces bounce, tumble, settle and fade; R resets them). Crates, cones, balls and pins still tumble as rigid bodies.
- **Birds** (`world.ts`): gulls and swallows circle over the island (flapping, gliding and banking into the turn, with the odd gull cry), and songbirds peck and hop on the roads —
  drive close and they startle, flutter off and land somewhere else. Chirps are synthesised and panned.
- It is stylised-realistic (no photo textures or ray tracing), tuned to run in real time in a browser.
- `components/world/AboutExperience.tsx` — mounts the world, hides the floating SHOBOT, failure screen.
- `components/world/AboutWorld.tsx` — HUD, station cards, touch controls, sound/map buttons, day/night chip.
- `components/world/MapView.tsx` — minimap + full map (painted from `getFeatures()`; the buggy icon).
- `components/world/boardContent.ts` — what each station sign says; `components/world/engine/boards.ts` — paints it.
- `components/world/engine/smodel.ts` — loader for the converted car / cottage models; `tools/glb2smdl.py` — the converter.
- `components/world/engine/world.ts` — scene, physics, rendering. Stations: `layout.ts` `ZONES` (and `ZONE_UI` in `AboutWorld.tsx`).
- `components/world/engine/physics.ts` — car model, terrain ramps, rigid-body props (unit-testable, no DOM).
- `components/world/engine/audio.ts` — all the sound (music, engine, effects); tweak `CHORDS` / `BPM` for another vibe.
- `components/world/engine/geometry.ts` — procedural toy meshes.
- `components/world/engine/flora.ts`, `props.ts`, `mask.ts` — trees and plants, scenery objects, the painted grass/ground map.

## Calm mode (content pages)

On every page except `/` (and the suspended `/about`) SHOBOT no longer roams the whole screen or hops onto cards. `shobot.ts` measures the text, cards, images and the nav that intersect the strip he occupies along the bottom edge, finds the widest clear gap and gives the brain that `lane`; stations and `goto` targets are clamped into it and he walks back in if the page scroll closes his gap. When no gap of about 120 px exists (phones over a long card) he fades out (`data-away="1"`) instead of standing in front of text, and fades back in when one opens. Surface-hopping (`scanSegments`) and the footer perch are off in calm mode.

## Start pad
The three lanes run in under the start pad (their first point sits at r = 2.6) and the pad itself is a small tarmac roundabout (same material as the lanes, sandy shoulder ring, painted ring and a lighter hub), so no grass wedge shows where a square lane end meets the round pad.

## Autumn plaza (/about world)
A new area added next to the realistic island, not instead of it. `findClear` gives it the biggest free space (radius 17, falling back to 15 / 13 / 11), claimed before any plants so nothing grows through it.
- **Ground**: orange cobblestones (rows 1.2 m, bricks 1.8 m, offset every other row, 40 % of tiles tinted), cream rings, a sandy rim; the grass mask is cleared under it (`plazas` in `MaskSpec`) and tyre tracks still print on it.
- **River**: a long, winding, shallow ford with the stylised teal water (`vFoam >= 2` switches the water shader to the teal / white-foam look; `foam = vFoam - 2`). It runs straight through the plaza, then a steering walker (`walk()` in world.ts) carries it on in both directions, round roads, pads, ponds, ramps and anything already claimed, until it runs out of room, and it opens into a small pool at each end. There are no curbs: the buggy drives in (`riverGap()` -> `wheelInWater`, same spray / foam / drag as the ponds), the grass mask is cleared along it (`rivers` in `MaskSpec`), and reeds and pebbles line the banks outside the plaza.
- **Bridge**: two `Terrain` ramps meeting in the middle make a hump (1.3 m) with matching planks and rails; the car really drives over it.
- **Letters**: `SHOHAG` and `HOSSEN` are 12 rigid `letter` props: chunky white / pale-lavender stone slabs with bevelled edges (`PROP_DEFS.letter`, mass 1.6, little bounce). They tip, slide, spin and settle like the crates, and make a stone "tok" (`BumpKind "brick"` in audio.ts) with a puff of dust.
- **Dressing**: 17 autumn trees (the island's own oaks and birches in autumn colours), a camp fire (lit at night), a barrel, footballs, a crate tower, a cone slalom, and floating tags ("Great works!", "Cross the bridge", ...) projected like the zone labels (`.aw-label-tag`).

## Everything is a prop (round 8)
- **Lamp-posts** (`lampPost()` in props.ts): slim dark-iron post, collar rings, a small caged lantern with a pointed cap. Every lamp (island roads and plaza) is a `lamp` prop that topples and lies on its side (`BumpKind "lamp"`); the night glow (`Toy.glowY`) rides on the lantern wherever it ends up.
- **Benches** (slatted wood on iron ends), **log seats** (`log`), **stacks of pale stone blocks topped with a lantern** (`block`, `lantern`; stacking works for crates and blocks alike) are props too. A `Toy` can now carry `extra` meshes drawn with the same matrix (lamp glass, crate frame, cone collars).
- **Crates** are wood with a darker frame and cross braces, **cones** have white reflective collars.
- **Keep the driving surfaces clear**: `noGo()` (roads, start roundabout, station pads, ramps / bridge, river) is checked by `spawn()` / `spawnParts()`; groups (crate pyramid, cone row, ball row) are moved as a whole to the nearest clear spot with `shiftGroup()`. No coins float over the bridge any more.

## Realistic trees and rocks (round 7)
- **Foliage** (`REAL_FS`, `vLeaf`): the canopy is lace: leaf-sized gaps that grow towards the silhouette (`discard` on smooth noise), a colour per leaf cluster, shaded undersides, back-lit translucency. `oak()` also grows two side twigs per bough and finer, double-lumped leaf masses; `oak` / `birch` take optional leaf roles (the plaza uses `aleaf0..3`).
- **Rocks**: `rockMesh()` (flora.ts) is a low-poly lump with 5-7 flat fracture cuts and flat normals; `Material.surf = 1` (`uSurf`) adds bedding planes, grain, flecks, cracks, moss on sky-facing faces and dark damp feet.
- **Bark**: `Material.surf = 2` gives long vertical ridges and fissures and a little moss near the ground (roles `bark`, `tbark`).

## Round 9: stone letters, drums, river, bridge
- **Name letters** are now real letter shapes (S H O G A E N): each glyph is a few thick round-ended strokes extruded into a white-lavender stone slab. They stay physical props with the brick-knock sound.
- **Brick sound** retuned to the reference recording (430-670 Hz knock body, 60-170 Hz thud, ~0.2 s tail, almost no highs).
- **Explosive red drums** (`explode()` in world.ts): fireball glows, flame blobs, sparks, dust, camera shake, a shockwave (`blastProp`) that throws nearby props and the car, and a chain reaction to neighbouring drums. Two drums stand beside the name on the plaza. Sound: `blast` in audio.ts (crack, 50-180 Hz thump, crackle, falling stones).
- **River** shader (nature.ts, stylised branch): glowing aqua fringe at the banks, teal to deep navy toward the middle, thin white wavy contour lines.
- **Bridge**: the planks knock under the wheels (one wood hit per plank, scaled by speed) and kick up a little dust.

## Round 10: smooth on phones
- **Quality tier ("lite")**: chosen automatically for touch screens, <=4 GB devices and <=4 cores (`?q=low` / `?q=high` in the address bar forces one). Lite = render scale 1.0 (was up to 1.5), 256 px shadow map, no multisampling, a thinner meadow, cheaper surface/water shaders (`#ifdef LITE` in nature.ts / renderer.ts; same look, fewer noise lookups per pixel), fewer glow sprites.
- **Adaptive scale** reacts faster on phones (under ~33 fps for half a second steps the meadow, then the render scale, down to 0.5).
- **Draw calls** per frame cut from ~780 to ~250: barrels/hay/shards, birds, coins and frogs are now frustum-culled (and shadow-culled to the shadow window).
- **Physics**: sleeping props are no longer stepped or pair-tested every 1/120 s (CPU for props went from ~40 ms to ~1.5 ms per simulated second when parked); at most 5 physics steps per frame on phones, so a slow frame plays in slight slow motion instead of snowballing.
- **Tyre-track texture** (2 MB) is uploaded every 4th frame on phones.
- **CSS**: no `backdrop-filter` blur over the canvas on touch screens (dock, HUD pills, panels): the blur was recomputed every frame.

## Round 11: smoothness on every device
Measured with a software renderer (relative frame cost): grass ~45%, surface shaders ~30%, shadows and water minor.
- **Cheap sky reflections**: every pixel used to evaluate the full procedural sky (clouds, stars, moon noise) just for a faint reflection. Matte surfaces now use `skyCheap()`; only glossy ones (car paint, glass: `uSpecW > 0.45`) keep the full sky. About 30% less frame cost on its own.
- **Meadow**: 5 chunks instead of 7 on desktop (3 on phones); the blade vertex shader drops blades with no grass under them before doing any work; wind noise is simplified on phones.
- **Dynamic resolution**: the render scale is capped by a pixel budget (2.3 M pixels desktop, 0.95 M phones; a 4K or 3x phone screen no longer asks for 6 M heavily shaded pixels), and a frame-time controller trims it (and every other step the meadow) whenever the smoothed frame time stays above ~46 fps. Parked frames, tab switches and shader compiles are ignored.
- **60 fps cap**: 120/144 Hz screens no longer do double the work for nothing.
- `roadClearance` uses a segment grid (identical results, faster island build).
- Test switches: `?q=low` / `?q=high` after `/about`.

## Round 12: river end to end, bridges, one water, denser meadow, funnier SHOBOT
- **Golden stars and their counter removed** (world.ts, AboutWorld.tsx).
- **River runs the whole island** (north shore to south shore): a searched winding path that crosses each road at a good angle, widens towards the sea and slopes down into it. Sandy banks, wet sand under the water, pebbles and reeds on the banks. The grass mask follows the real width at every point.
- **Bridges**: one at every road crossing and one at the plaza, all from `terrain.bridges` (physics.ts `Bridge` + `bridgeProfile`). A level deck with a smooth S-curve approach (no kink for the wheels), planks, beams, piles in the water, posts and two rails each side. The rails are real colliders (`Circle.h` = deck + 1.05) so the buggy cannot drive off the side; planks knock under the wheels.
- **One water**: sea, river and ponds share one shader branch (same colour model, same waves: two crossing swells + two scales of ripples; the stylised river branch is gone). Ponds are deeper-tinted to match.
- **Name at the start**: the stone SHOHAG / HOSSEN letters are also placed on the clearest grass patch in front of the start roundabout (searched at build time so they never block a road).
- **Meadow** about 1.7x denser around the buggy (4 near chunks in a 36 u window on desktop, 3 in 30 u on phones; far layer unchanged).
- **Backface culling** is now on for solid meshes in the realistic pass (`Renderer.cullReal`, `Material.twoSided` to opt out; leaf cards (flutter/sway) stay double sided). Checked by screenshot diff with culling on/off.
- **Birds**: wings are arm + hand with finger feathers, the hand lags the arm; tails per species (fan, fork, upturned); legs only while standing or landing; gulls have dark wing tips. Phones use the old single-piece wing and a shorter draw distance.
- **Home page, phones**: the character video is shown fitted to the screen (top area) on the portrait layout with the studio wall extended and soft-faded, instead of a cover crop that blew him up. Canvas ignores address-bar height jitter; dpr capped at 1.5 under 768 px.
- **Website mobile polish** (globals.css): no tap flash, no double-tap delay, lighter glass blur on touch devices, no film grain, animations off on narrow screens; the heavy blurred orbs on /work are desktop only.
- **SHOBOT** is smaller on phones (0.64 / 0.58) and has 8 new routines: flex, robot dance, backflip, sneeze, salute, dizzy (after a spin), football kick, shimmy, each with its own quips. Clicking him now does a hello or a random routine; three fast clicks = spin then dizzy.

## Round 13: a real river bed, deeper ponds, flames, bird calls, denser meadow, sharper phones
- **The river is dug into the ground.** `physics.ts` `RiverChannel` gives the bed depth (1.05 u at the middle, soft banks, fading to nothing before the beach); `Terrain.at()` uses it, so the buggy really drives down into it and the wheels sit in water below -0.26. The meadow floor has a hole there (blue channel of the painted map, discarded in the turf shader), a trench mesh with a sandy bed fills it, and the water surface sits a hand below the meadow. Water depth uses the same factor as the ponds (x3.6), so river, ponds and sea are one colour.
- **Ponds** are about twice as deep (basin 0.95 / 0.72 / 0.62 / 0.55). Their muddy bank rings are trimmed where the river passes.
- **Roads and the plaza are cut where the river runs** (the bridges carry the traffic); the plaza floor is a grid with the river's cells left out plus a stone kerb. Bridge decks sit at road height, have stone thresholds, taller end posts and rails that come down to knee height at the ends.
- **Bowling-pin sets on the roads** (physics props, knock them over).
- **Start name only**: the plaza letters are gone, SHOHAG / HOSSEN stand at the start point.
- **Car no longer rebounds at full speed** from solid objects (inelastic collision response, rebound speed capped, spin capped).
- **Meadow**: three layers (packed lawn, mid meadow, large far blades up to ~90 u) so grass covers the whole island, not just around the car.
- **Flames**: tongues of fire (hot core, orange body, red tip, then smoke) for every camp fire, and a fireball plus a fire that keeps burning for a few seconds after each drum blast.
- **Birds**: eight voices (songbird, gull, warbler, cuckoo, crow, woodpecker, sparrow, dove, robin) and a call every 1.5 - 6 s from a random side.
- **Phones**: render density up to 2.0 (budget 1.35 M pixels, floor 0.6) instead of 1.0, 384 px shadow map. The frame-time controller still trims it on slow phones.

## Round 14: fireball blasts, brick name, thunder, rollback fix, denser meadow
- **Blast** is now a fireball like the reference clip: a yellow ball that swells, boils with spinning orange lava lumps, then cools to a dark crust and shrinks; fewer, darker debris shards and a shorter after-fire.
- **Name in bricks**: SHOHAG / HOSSEN are chunky square-ended brick letters (bigger, heavier physics props) standing on a paved stone pad about 14 u from the start. The pad is searched at build time, claimed so trees and the river avoid it, and the meadow is cleared on it.
- **Thunder at night**: now and then a jagged violet-white bolt drops in front of the camera, the sky and scene flash, pink sparks burst where it lands, and the thunder (crack + low rumble) arrives later the farther it is (`audio.thunder`). Off with reduced motion.
- **Car rolling backwards after a hit (root cause)**: engine braking pushed the car backwards whenever it was already moving backwards, so it accelerated away from the wall with no input. It now always opposes the direction of travel. Separation push-out also reduced (0.9 -> 0.4).
- **Meadow**: three layers with more tufts and wider windows (about 150 u for the far blades) so no bare patches show; phones drop layers first when the frame time needs it.

## Round 15: works gallery, thunder shake, fire sound, wider meadow, cleaner scene
- **Works gallery**: `/about` has a round stone stage (found at build time on open ground, about 30 u from the start) with nine small sculptures on glowing plinths, one per entry of `ALL_PROJECTS` (shield, film reel, globe, trophy, radar, shovel, monitor wall, neural net, rocket). They turn and bob. Click / tap one (pointer shows a hand on hover), or park next to it and press Enter, to open the normal `ProjectModal`. Engine API: `works` + `onWork` options, `pickWork(x, y, open?)`, `openNearWork()`. Colour comes from each project's `color`; the exhibit order follows `ALL_PROJECTS`.
- **Thunder**: the camera also shakes a little when the thunder arrives (after the flash, stronger when close; not with reduced motion).
- **Fire sound**: `audio.crackle()` pops and flutters for campfires and blast fires; plank knocks, blasts, bricks, splashes, birds and thunder were already there.
- **Meadow**: a fourth grass layer (about 100 u) and a wider far layer (about 155 u); phones no longer start with a thinned meadow. When frames get slow the game now lowers the resolution first and trims grass only down to a floor (75% of the chunks, 62% on phones).
- **Cleaner scene**: no scattered mushrooms or loose pumpkins, far fewer loose hay bales; the key card fades five seconds after the first drive key.
- **Bridges (round 15b)**: the flat deck now runs `hw + 3.2` m past each bank (plaza bridge `hw + 3.0`) so both ends land on the road / solid ground; drive test on all four bridges: no airborne frames, no falls.
- **Exhibits (round 15b)**: every exhibit has its own idle motion (shield sways, reel spins, globe turns, trophy bounces, radar sweeps, shovel digs, screens flicker, network drifts, rocket hums); a click makes it jump, spin and throw sparks of its colour, then the project opens after ~0.4 s.
