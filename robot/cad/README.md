# Sultana body (parametric CAD)

A [build123d](https://github.com/gumyr/build123d) model of Sultana's body,
built around the Waveshare ESP32-S3-Touch-LCD-1.85 (1.85" round 360×360 display
with an ESP32-S3 on its back) and an X27.168 gauge stepper for the arms.
Everything is driven by the `Params` dataclass at the top of
[`sultana_body.py`](sultana_body.py).

![front](renders/front_34.png)

## Run it

```bash
cd cad
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python build123d pyvista
```

```bash
.venv/bin/python sultana_body.py --render
```

That builds every part, runs the checks, writes STLs and a STEP assembly to
`out/`, and renders PNGs to `renders/`. A full run takes about two minutes, most
of it in the checks. `--quick` skips the checks.

The STEP assembly has every part in it, named: the printed parts, the bought
parts as placeholders, and every screw, magnet and the bearing.

## Assembly viewer

Every export also writes the viewer's data to `viewer/data/`, so the `viewer/`
folder is self-contained. Serve it with any static server:

```bash
cd viewer && npx http-server . -c-1
```

(`-c-1` turns off caching, so a reload picks up a fresh export.)

Then open the address it prints. The viewer steps through the assembly one
operation at a time, with each part sliding in along the direction it actually
goes in. You get:

- **Steps:** arrow keys or the buttons step through; click a step to play it.
- **Explode:** a slider that pulls everything apart along its assembly direction.
- **See-through shells**, and a **section** plane along X, Y or Z with a slider.
- **Parts list:** every part by name, with a checkbox to hide it. Click a part,
  in the list or the 3D view, to see its name and the step it goes in at.

The viewer loads three.js from a CDN, so it needs a network connection. After
changing a parameter, re-export and reload; the server can keep running.

Override any parameter on the command line:

```bash
.venv/bin/python sultana_body.py --set sphere_d=70 face_tilt_deg=12 arm_len=48 arm_tip_w=2
```

`--list` prints every parameter with its current value. `--min-sphere` finds the
smallest `sphere_d` at which everything still fits with the other parameters as
given.

The STEP file opens in Fusion 360 as plain solids, one component per part,
including the bought parts as placeholders. Fusion can't drive the parameters;
change them here and re-import.

## What you can change

The ones you'll most likely want:

| Parameter | What it does |
|---|---|
| `sphere_d` | Body diameter. Everything else follows. |
| `wall` | Shell wall thickness. |
| `face_tilt_deg` | How far the face looks up when the robot sits on a table. |
| `face_window_d`, `face_window_up`, `face_lip`, `face_rim_extra` | Visible opening and how far its centre sits above the glass's (negative: below, since the display's active area sits low in its glass), how much shell covers the glass edge, extra flat ring around the face. |
| `arm_rest_deg` | Arm angle above horizontal at offset 0. |
| `arm_travel_deg` | Range of offsets the slots and checks cover: -65 to 35, so 40° below horizontal to 60° above. The firmware should clamp to the same range. Lower than that, the tips meet the table (`summary.arm_tip_above_table_at_lowest`), and the lower snap catches have no room left. |
| `arm_len`, `arm_root_w`, `arm_tip_w`, `arm_t` | Visible arm length, taper (width at the root and tip, as seen from the front), and front-to-back depth. |
| `arm_curve_deg` | Bend the arm upward along its length. |
| `bottom_flat_d`, `back_flat_d` | The flat it sits on, and the flat that carries the USB-C port. |
| `speaker_mode`, `speaker_size`, `speaker_round` | `"bottom"` (fires down through the LED ring), `"back"` or `"none"`; size as w, d, h (a round speaker uses w as its diameter). |
| `speaker_rim_h`, `speaker_magnet_d` | The speaker's frame height at its rim (the clamp bears there) and the magnet cup standing up from its middle. |
| `clamp_foam`, `clamp_foam_gap` | The foam gasket under the speaker clamp, and how far it's squeezed. If the speaker is loose or the clamp won't seat, change `speaker_rim_h` by the difference. |
| `port` | `"socket"` (a panel-mount USB-C socket screwed on from inside, the default), `"pd"` (Adafruit HUSB238 board, held by a printed clamp; set `port_offset_x=4.5 port_roll_deg=90` with it) or `"fpc"` (a USB-C extension socket). |
| `sock_board`, `sock_hole_pitch`, `sock_body` | The panel-mount socket: its board (length, height, thickness), the spacing of its two screw holes, and the receptacle behind the board. |
| `sock_screw_len`, `sock_floor`, `sock_skin` | The socket's screws, the plastic left between their tips and the outside, and the wall left between the plug pocket and the board. |
| `plug_recess` | The pocket on the outside for the cable's overmould: width, height. |
| `gear_module`, `gear_teeth`, `pivot_z` | Gear size and pivot height. |
| `gear_backlash`, `gear_tip_trim`, `gear_root_extra`, `gear_spacing_extra` | How loose the mesh is: teeth thinner, tips shorter, the gaps between teeth deeper, and the gears further apart than standard. `summary.gear_mesh` gives the result (see What's approximate). |
| `snap_angles`, `snap_w`, `snap_t`, `snap_tip_t`, `snap_len`, `snap_engage`, `snap_hold_deg` | Where the catches sit; their width, thickness at root and tip, and length; how far they hook, and how hard they hold. The lower two sit between the arms' lowest reach and the floor, with only a few degrees to spare each way. |
| `lock_angles`, `lock_twist_deg`, `lock_draw`, `lug_bearing` | The display module's twist-lock: where the legs sit, how far it turns, how much the ramp pulls it in, and how much the lugs grip. Each leg sweeps the twist before its angle going in, which has to miss the snap hooks; the legs also have to stay out of the front carrier's cut-outs for the USB plug (55–125°) and the board's speaker plug (2–25°), and off the bottom, where the floor and LED ring leave no room (about 235–305°). |
| `posts` | The three posts between the carriers. Keep them out of the gear stubs' sweep, and their screws clear of the X27 and its sleeve, which go on first. |
| `strap_posts` | Where each X27 ear strap screws down, in the motor's own frame. |
| `clamp_arc`, `clamp_post_angles` | The arc of speaker rim the speaker clamp covers, and its three posts. Only the back-right half has room for it, and the first post has to stay clear of the snap hook at 315°. |
| `button`, `button_up`, `button_hole_d` | The back button: on or off, how far its centre sits above the USB-C socket's, and the plunger's hole. |
| `pd_post_u`, `pd_post_gap` | With `port="pd"`: the PD clamp's two posts, either side of the receptacle. |
| `tongue_rib` | The crush ribs on each arm's tongue: raise it for a tighter press fit and reprint the arms. |
| `wire_clips` | The wire clips inside the back shell: where each sits (azimuth, elevation, as the robot sits) and which way the wires run through it. |

The rest (clearances, magnets, post positions, bought-part sizes) are in
`Params` with a comment each.

## Checks

Every run prints a JSON report (also saved as `out/report.json`):

- **interference_mm3**: overlapping parts, including the bought-part placeholders,
  screws and washers. Only parts that are meant to touch (a gear and its arm, say)
  are skipped.
- **arm_travel**: the gears and arms swept across `arm_travel_deg` every 5°, against everything else.
- **back_shell_slide_on**: whether the back shell, with everything already fitted
  in it, can slide on from behind without hitting anything inside, and whether
  the snap hooks, bent in as they ride over the shell's blocks, hit anything.
- **display_module_in**: the display module (board, USB plug, front carrier and its screws), turned to the twist-lock's start angle, pushed into the bezel from behind and then turned home, checked against the bezel at each step.
- **back_shell_loading**: the back shell's bench work in order. The LED ring,
  speaker and speaker clamp drop in from above; the USB-C socket, the button's
  switch and its plate come straight in onto the back wall. Each is checked
  against what's already there. The speaker is
  pushed every way with its clamp on, to check it can't move more than 0.6 mm.
  Then a screwdriver
  shaft is stood on each of the socket's and the button plate's screws, to check it
  has a straight path out of the shell's open side. (With `port="pd"` the PD board
  and its clamp are checked instead of the socket, and the board is pushed every
  way to check the clamp holds it.)
- **torque**: mass, centre of mass and inertia of each gear + arm from the actual geometry, the torque the X27 needs (gravity at the worst angle plus inertia at `accel_limit_dps2`), and the margin against the X27 datasheet.

A clean run reports `none` and then `clear` for the other four.

`notes` lists anything the model adjusted or wants you to know. The front
carrier, motor plate and straps sit close above the speaker, so the model trims
them to keep 0.4 mm clear of it and its clamp, and says how much it took
(nothing at the defaults). A big number there means a parameter change has
pushed something into the speaker. It also warns when the snap hooks bend past
2% strain going on (`summary.snap_strain_pct` gives the figure: 1.5% at the
defaults).

The overlap check only looks at parts where they end up. The path checks cover
the moves that need room on the way in. Screwdriver access and wiring aren't
checked, so step through the viewer for those.

## Parts

Printed (STLs in `out/`): `bezel`, `back_shell`, `carrier_front`,
`carrier_back`, `motor_strap` (two small straps in one file), `gear_left`,
`gear_right`, `arm_left`, `arm_right`, `speaker_clamp`, `button_plate` (and
`pd_clamp` with `port="pd"`). The wire clips are part of `back_shell`. `pinion_fit_test` is a
test plate for sizing the left gear's pinion hole (see What's approximate).

Bought:

- Waveshare ESP32-S3-Touch-LCD-1.85
- X27.168 gauge stepper (the `.168` has the internal end stop the firmware homes against)
- Brass pinion for the X27's shaft: 0.3 module, 7 teeth, 0.98 mm bore (2.7 mm
  OD, 2.95 mm long), pressed into the left gear, with Loctite 603 or 638 (or
  thin CA) to fix it to the shaft
- VID6606 stepper driver on an SOP-28 to DIP adapter, with 2 × 100 nF and 22 µF
- Panel-mount USB-C socket on a small board: 20.5 × 7 mm, 1 mm thick, two 2.5 mm
  holes 16 mm apart, the receptacle's mouth flush with the board's front face
- 2 × 5.1 kΩ resistors, one from each of the socket's CC pads to GND, unless the
  board already has them
- Short right-angle USB-C plug pigtail (USB 2.0 data + power) into the Waveshare board
- 8 × WS2812B ring, 32 mm OD (e.g. https://www.amazon.co.uk/dp/B0BPN2DFL5)
- 1N4001 (or any silicon diode) for the LED ring's supply, see wiring
- 470–1000 µF / 6.3 V capacitor on the 5 V rail
- Speaker: Adafruit 1890 mini metal speaker (28 mm × 4.5 mm, 8 Ω, 0.25 W
  rated, 0.5 W max, wire leads); for a different one, set `speaker_size`. The
  board's amplifier can push about 1.3 W, several times what this speaker takes:
  turn the board's volume trimmer well down and cap the volume in firmware
- 2 mm adhesive-backed foam (EVA or neoprene) for the speaker clamp's gasket
- MR105ZZ ball bearing (5 × 10 × 4 mm, metal shields rather than rubber seals,
  which drag) for the right gear; set `bearing=false` to use a plain printed pin
- 6 × 6 mm through-hole tactile switch (4 legs, 3.5 mm body) for the back
  button. Pick the plunger height by feel: the wall is 1.8 mm thick, so the
  plunger has to stand more than that above the body to come through (a 6 mm
  switch stands about 0.7 mm proud, a 7 mm one about 1.7 mm). Expect to steady
  the robot with your other hand while you press it
- M2 screws, all pan head unless noted:
  - 3 × M2×4 machine screws into the board's brass standoffs, each with an M2
    washer (DIN 125, 5 mm OD) under the head
  - 3 × M2×5 self-tapping, motor plate onto the carrier posts
  - 2 × M2×5 self-tapping, USB-C socket
  - 2 × M2×5 self-tapping, button plate
  - 2 × M2×6 self-tapping, X27 ear straps
  - 3 × M2×6 countersunk self-tapping, speaker clamp

## Wiring

Power and data come in through one USB-C port on the back:

```
Mac ── USB-C ── socket (CC1 and CC2 each to GND through 5.1 kΩ)
                 ├─ 5 V + GND ─┬─ 1000 µF
                 │             ├─ VID6606 VDD
                 │             ├─ diode ── LED ring 5 V
                 │             └─ USB-C plug VBUS/GND ──┐
                 └─ D+ / D- ─────── USB-C plug D+/D- ───┴── Waveshare board USB-C
```

The two 5.1 kΩ resistors are what make a USB-C host or charger turn its 5 V on,
and it then supplies up to 1.5 A or 3 A without any negotiation. There is no
Power Delivery chip: a power-only one (the HUSB238 used before) stopped the
Mac from seeing the board over a C-to-C cable.

| ESP32-S3 pin | Where | Use |
|---|---|---|
| GPIO44 | UART header RXD | VID6606 f(scx) (step); quiet during boot |
| GPIO43 | UART header TXD | VID6606 CW/CCW (direction); it chatters at boot, which is harmless here |
| GPIO12 | test pad TP1 (labelled IO12, next to BOOT) | LED ring data |
| GPIO13 | test pad TP2 (labelled IO13) | The button on the back: the tactile switch between TP2 and GND (the firmware turns on the pin's pull-up). The VID6606's RESET is tied to its supply instead. |

- The Waveshare I2C header's pin order is SCL, SDA, 3V3, GND, the reverse of
  STEMMA QT, so make up a cable rather than using a stock Qwiic cable. Check
  the connector pitch on the board before buying cables.
- The speaker goes on header J10, across one channel's pair (VOLP/VOLN or
  VORP/VORN); never ground a speaker lead. The amplifier's volume is a trimmer
  on the board (R57), not software.
- The VID6606 reads logic-high from 3.15 V at a 5 V supply. An ESP32 output
  clears that with little margin; if stepping is unreliable, add a 74AHCT125.
- WS2812Bs at 5 V want 3.5 V data. Powering the ring through a silicon diode
  (about 4.3 V) brings that down to about 3 V, which the 3.3 V data line clears.

## Assembly

The viewer animates these same steps.

1. Lay the bezel face down.
2. Plug the right-angle USB-C into the display board. Do this first: once the
   board is in the bezel there's no room to get it in.
3. Screw `carrier_front` to the board's three brass standoffs (M2×4, a washer
   under each head). The heads sit in counterbores, below the gears. Board and
   carrier are now one module.
4. Line the carrier's three legs up with the slots in the bezel's back edge,
   push the module in glass first, and turn it 15° clockwise (looking from
   behind) until it stops. The lugs ride up a ramp in the groove and pull the
   glass down onto the face lip.
5. Press the bearing into `gear_right` and push it onto the pin.
6. On the bench: push the X27 into `carrier_back`'s sleeve with its two ears
   in the notches, put a strap over each ear's rear peg and screw it to its post
   (M2×6). Stick the VID6606 board on with foam tape and wire it up. Press the
   brass pinion into `gear_left`'s hole from the gear's back face until it's
   flush: run a 0.9 mm drill bit (or any pin that fits the pinion's 0.98 mm
   bore) through the pinion and the gear's bore to keep it square, and press
   with a vise or a flat block. The pinion's teeth bite into the hole's walls.
   Then power the X27 and drive it into its end stop. Put a drop of Loctite
   603/638 or thin CA on the shaft and press the gear on with its stub at the
   angle you want as home, until its back face is 0.4 mm short of the collar at
   the shaft's root, 2.6 mm from the housing face. A business card with a slot
   cut in it makes a good spacer; don't let the gear touch the collar, which
   doesn't turn. The shaft's end carries on through the gear, 1.9 mm into a
   hole in `carrier_front`: don't cut it.
7. Slide that plate onto the three posts so the gears mesh, and screw it down (M2×5).
8. On the bench, into the back shell: drop the LED ring onto the floor inside
   its low wall, LEDs down, then the speaker face down on the ring. Stick 2 mm
   foam under `speaker_clamp`, lay it over the speaker with its ring round the
   magnet, and screw it into its three posts (countersunk M2×6). The clamp sits
   on the posts and the foam squeezes to about 1.2 mm onto the speaker's frame;
   the ring round the magnet stops it sliding. Solder the wires to the USB-C socket first, then lay it mouth down on
   the pad inside the back wall, over the opening, and screw it down through
   its two holes (M2×5), straight in from the shell's open side. Nothing shows
   on the outside but the pocket and the socket's mouth. Solder a wire to each
   of two diagonally opposite legs of the tactile switch (a diagonal pair always
   switches, whichever legs are joined inside), push it plunger first into the
   pocket above the socket with its legs at the top and bottom, and screw
   `button_plate` across its back (M2×5): the plate runs between the two rows
   of legs. Wire everything, and
   press the wires into the four clips on the back shell's inner wall so they
   stay against it.
9. Slide the back shell on from behind until the three catches click.
10. Push the arms through the slots into the gear stubs, straight along each
    arm. The ribs on the tongues make it a press fit; if an arm works loose over
    time, raise `tongue_rib` and reprint the arm.

**What holds it closed:** three snap catches around the seam (top, and lower
left and lower right at 225° and 315°, below the arms' reach). Each is a hook
on the bezel that rides over a block inside the
back shell and drops into a pocket. The barb's holding face is angled
(`snap_hold_deg`, 50° by default), so a firm straight pull opens it without
tools; at 90° it would only open by prying.

**What holds the display in:** the twist-lock, not screws. Screw bosses inside
the bezel would sit in the glass's path. At this size the shell only leaves 2–3
mm between that path and the wall, too little for a boss. The same goes for
the seam magnets I had before, so they're off by default (`magnets=true` turns
them back on, and the `display_module_in` check flags them). To take the
display out, turn the module back 15° and lift it out.

The arms carry no load. With the shell held by the catches, they sit in their
slots with 0.6 mm clearance on each side. They're 26 mm long, 8 mm wide at the
root and 4.6 mm at the tip, which brings the X27's torque margin down to about
1.45× its datasheet minimum (2.1× typical; `torque` in the report). If it skips
steps on the fastest expressions, slow those or thin the arms (`arm_t`). The
estimate takes the arms as solid; with sparse infill they're lighter.

The hooks flex by about `snap_engage - snap_clear` going on. Each is fused to
the bezel's lip for its first 1.5 mm behind the seam, so only the length behind
the lip bends, and the barb bears about 2 mm short of the tip. On the first print
that left about 4 mm bending, which strained the hooks to about 7% and they took
a set. They're now 12 mm long, tapered from 1.6 to 1.0 mm thick and 8 mm wide:
about 1.5% strain. The model warns past 2%. They print upright (bezel face
down), so they bend across the layers: keep the strain low rather than making
them thicker.

Print the gears and arms flat; the arm tongues sit flush with one face so they
print without support. I haven't worked out print orientations for the shells
yet; expect them to need some support.

## What's approximate

These came off drawings and listings, not calipers. Measure the real parts and
update `Params` before printing anything that matters:

- Brass standoff positions on the Waveshare board (read off its dimension
  drawing; `carrier_front` uses ±1.5 mm slots to cover the error).
- The LCD outline behind the glass (`lcd_d`, assumed 53 mm) and the board's
  component height (`standoff_len`).
- The right-angle USB-C plug envelope (`usb_plug_*`). Use a slim plug; a bulky
  overmould won't fit between the board's edge and the shell.
- The X27's mounting ears (position and size) and rear pegs, which the sleeve
  notches and straps fit. Try the X27 in a printed `carrier_back` first.
- The speaker's frame height (`speaker_rim_h`, 2.3 mm): set from the 1.5–2.5 mm
  gap the first print's clamp left over the frame, with the LED ring resting on
  its LEDs. The 2 mm foam covers about ±0.5 mm of error; measure the gap again
  with the new clamp and adjust `speaker_rim_h` if it's off.
- `face_window_up` (-1.75 mm, below the glass's centre): the picture looked 1–2
  mm low in the first print's window. The next revision moved the window up by
  1.75 mm, the wrong way, which made it worse. With the smaller window there's
  only 0.5 mm of black border each side, so if you can see the border at the top
  or bottom, measure the top and bottom borders and move the window by half the
  difference.
- The USB-C socket's receptacle behind its board (`sock_body`, assumed 9.2 ×
  3.5 × 7.5 mm deep) and that its screw holes are centred on the receptacle.
- The plug pocket (`plug_recess`, 13 × 7.5 mm). The socket's mouth sits 5.2 mm
  in from the outside, so a cable whose overmould is bigger than the pocket
  won't reach it. Measure your cable. The pocket leaves 0.65 mm of plastic
  beside each screw hole, so don't widen it without need.
- The brass pinion's press-fit hole in `gear_left` (`pinion_hole_d`, 2.5 mm).
  Find yours with `out/pinion_fit_test.stl`: a plate of through holes from
  2.0 to 3.0 mm (`pinion_test_holes`), each labelled, as deep as the gear's hole.
  Print it flat, like the gear and with the same settings, and press the pinion
  into each hole in turn; the one that takes it with a firm press, square and
  without cracking, is your `pinion_hole_d`. Push it back out from behind with
  a pin. `pinion_hole_d=0` gives the old hex pocket, for epoxy.
- The gear mesh. The first print meshed a little tight; a later one, with
  thinner teeth (`gear_backlash` 0.25 mm) and tips cut 0.1 mm short
  (`gear_tip_trim`), bound with a notch at every tooth once the plates were
  screwed together. Most likely the tips were scraping the bottoms of the gaps
  between the other gear's teeth: a printer can't get right into the narrow
  bottom of each gap, and the left gear's position goes through the X27, its
  sleeve and the motor plate's screw holes, each with a little play. So the gaps
  are now 0.3 mm deeper (`gear_root_extra`) and the gears 0.2 mm further apart
  (`gear_spacing_extra`). `summary.gear_mesh` gives the result: 18.2 mm between
  centres, 0.85 mm between each tip and the other gear's root, 0.65 mm of play
  between the teeth, and a contact ratio of 1.21. Don't move the gears much
  further apart: at 0.4 mm the contact ratio drops to about 1.0, where one pair
  of teeth lets go just as the next takes over, which feels notchy too. The
  teeth only overlap by 1.6 mm, so the useful range is a few tenths. If the
  mesh still binds at one point in each turn rather than at every tooth, the
  left gear is wobbling on its pinion instead.
- Press fits (`bearing_fit`, `bearing_pin_fit`, `tongue_fit`)
  depend on your printer; print a test gear first.
- The twist-lock's grip (`lock_draw`, `lug_bearing`) and the snap catches'
  hold: print the bezel and front carrier and try them before the rest.

Printed so far: several revisions. The first showed the twist-lock working, a
gap over the speaker under its clamp, and snap hooks that bent. Later ones
showed the face window moved the wrong way, the gears binding at every tooth,
the brass pinion loose in its hole, and the arms unable to swing down past the
lower snap catches. Untested: the lower window, the gear mesh, the moved catches,
twist-lock legs, carrier posts and speaker clamp post, the bigger arms, and the
back button.
