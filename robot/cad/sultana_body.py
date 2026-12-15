#!/usr/bin/env python3
"""Sultana's body: a parametric build123d model.

    .venv/bin/python sultana_body.py                      # build, check, export
    .venv/bin/python sultana_body.py --set sphere_d=70 face_tilt_deg=15
    .venv/bin/python sultana_body.py --render             # also write PNG previews
    .venv/bin/python sultana_body.py --min-sphere         # smallest sphere that fits everything
    .venv/bin/python sultana_body.py --list               # print every parameter

Every dimension lives in `Params`. Change a default there, or override it on
the command line with --set name=value (tuples as --set arm_travel_deg=-30,35).

Structure
---------
bezel          the front: face lip, glass seat, BOOT/RST pinholes, and the
               groove the display module twist-locks into.
carrier_front  (P1) screws to the board's brass standoffs. Its three legs carry
               the twist-lock lugs; it also carries the right gear's pin and three
               posts to P2.
carrier_back   (P2) holds the X27.168 in a sleeve; two straps (motor_strap) clamp its ears.
gear_left/right  involute gears, each with a stub that reaches out to just
               inside the shell. gear_left grips a brass pinion pressed into it,
               which is pressed on the X27 shaft; gear_right turns on a bearing.
arm_left/right plug into the stubs from outside, through slots in the back shell.
back_shell     slides on from behind and is held by three snap catches. Carries
               the back port (a panel-mount USB-C socket, screwed on from the
               inside), a tactile switch above it (held by button_plate), the
               LED ring and the speaker (held by speaker_clamp).

Frames
------
Body frame: the face looks toward -Y (build123d's "front" view), +X is the
viewer's right, +Z is up before tilting. The face plane is y = -face_y.
"Depth" means distance behind the face plane, so y = depth - face_y.
World frame: the body rotated about X so the face tilts up by face_tilt_deg.
The bottom flat, the LED ring and a bottom speaker are built in world coordinates.

Bought parts (display board, X27.168, port board, VID6606 board, LED ring,
speaker, pinion, tactile switch) are simple placeholders taken from their drawings, so the fit
checks mean something. They go into the STEP assembly but not the STLs.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from dataclasses import asdict, dataclass, fields, replace
from pathlib import Path

from build123d import (
    Align,
    Axis,
    Box,
    Circle,
    Compound,
    Cone,
    Cylinder,
    Plane,
    Polygon,
    Pos,
    Rectangle,
    Rot,
    Sphere,
    Vector,
    export_step,
    export_stl,
    extrude,
)
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.gp import gp_Ax1, gp_Dir, gp_Pnt

HERE = Path(__file__).resolve().parent


@dataclass
class Params:
    # --- Body -------------------------------------------------------------
    sphere_d: float = 68.0          # outer diameter of the body sphere
    wall: float = 1.8               # shell wall thickness
    face_tilt_deg: float = 16.0     # face tilted up from vertical (world)
    bottom_flat_d: float = 38.0     # flat the robot sits on (world-horizontal)
    base_offset_y: float = 2.0      # move the LED ring and bottom speaker back (world Y)
    bottom_wall: float = 1.6        # floor thickness (the LEDs sit in it)
    foot_h: float = 1.5             # three feet under the floor (sound + LED gap)
    back_flat_d: float = 26.0       # flat at the back that carries the USB-C port
    back_flat_elev_deg: float = 0.0 # tilt the back flat's normal up (body frame)

    # --- Face and display (Waveshare ESP32-S3-Touch-LCD-1.85) --------------
    glass_d: float = 55.0           # cover glass outline
    glass_clear: float = 0.25       # radial clearance around the glass
    face_lip: float = 1.2           # shell in front of the glass
    face_window_d: float = 46.6     # visible opening (active area is 45.68)
    face_window_up: float = -1.75   # window centre above the glass's centre (negative = below): the active
                                    # area sits about this much low in the glass (seen on the prints, glass snug)
    face_rim_extra: float = 0.0     # widen the flat face ring beyond the minimum
    display_rot_deg: float = 180.0  # board rotation; 0 = USB-C at the bottom as in Waveshare's drawing
    lcd_stack: float = 3.5          # glass + LCD in front of the PCB
    lcd_d: float = 53.0             # LCD module outline behind the glass (assumed)
    pcb_t: float = 1.6
    pcb_d: float = 47.86
    standoff_len: float = 4.0       # brass M2 standoffs on the PCB back
    standoff_slot: float = 1.5      # carrier holes are slots; positions come off a drawing
    usb_plug_w: float = 12.5        # right-angle USB-C plug body (keep-out)
    usb_plug_out: float = 5.0       # plug body beyond the receptacle mouth (use a slim right-angle plug)
    usb_plug_t: float = 6.5
    button_pinholes: bool = True    # pinholes for BOOT and RST
    pinhole_d: float = 1.6

    # --- Split between bezel and back shell --------------------------------
    split_after_pcb: float = 3.0    # split plane this far behind the PCB's back face (room for the twist-lock)
    lip_h: float = 1.5              # bezel lip that locates the back shell
    lip_clear: float = 0.2
    assembly_clear: float = 0.6     # internals vs. the back shell as it slides on
    # Snap catches hold the back shell on: hooks on the bezel ride over blocks
    # inside the back shell and drop into pockets. Pull the shell straight back
    # firmly to open it.
    # The hook is fused to the bezel's lip for its first lip_h behind the seam, so only the
    # part behind the lip bends. Keep that length long and the hook tapered: bending strain
    # grows with thickness and falls with length squared (the first print's 8 mm hooks bent
    # to ~7% and took a set).
    snap_angles: tuple = (90.0, 225.0, 315.0)  # around the seam, clear of the arm slots and twist-lock. The lower
                                    # two sit between the arms' lowest reach and the floor (below ~228/312 they
                                    # meet it), so more arm travel down leaves them no room
    snap_w: float = 8.0             # hook width: hold and stiffness grow with it, strain doesn't
    snap_t: float = 1.6             # hook thickness at the root
    snap_tip_t: float = 1.0         # ... tapering to this at the tip
    snap_root: float = 2.0          # how far in front of the seam the hook is rooted into the bezel wall
    snap_len: float = 12.0          # hook length behind the seam
    snap_engage: float = 0.8        # barb height; the hook flexes about this much going on
    snap_hold_deg: float = 50.0     # barb's holding face (90 = only opens by prying)
    snap_clear: float = 0.15
    magnets: bool = False           # two magnets at the bottom to pull the seam tight. Off: at this size
                                    # their pads reach into the glass's path (display_module_in check)
    magnet_d: float = 5.0
    magnet_h: float = 1.5
    magnet_angles: tuple = (250.0, 290.0)

    # --- Carrier plates ---------------------------------------------------
    p1_t: float = 2.5               # thick enough for washer counterbores with a floor under them
    p2_t: float = 1.6
    gear_gap_front: float = 0.4     # P1 back face to gear front face
    gear_gap_back: float = 1.0      # gear back face to P2 (X27 shaft collar needs >= 0.8)
    post_d: float = 5.0             # P1-to-P2 posts (M2 screws through P2)
    posts: tuple = (0.0, 14.0, -2.5, -16.0, 7.0, -15.0)  # x,z pairs, relative to (0, pivot_z); out of the
                                    # gear stubs' sweep, and the left one clear of the X27's sleeve, which covers
                                    # its screw
    # The display module (board + front carrier) twist-locks into the bezel: lugs on
    # three legs of the front carrier go in through slots in the bezel's back edge,
    # then turn along a groove whose ramp pulls the glass down onto the face lip.
    # (Screw bosses can't work here: the glass has to pass them on its way in.)
    lock_angles: tuple = (350.0, 50.0, 200.0)  # where the legs end up. Each sweeps the lock_twist_deg before it
                                    # going in, which has to miss the snap hooks; and each has to stay clear of
                                    # P1's cut-outs for the USB plug (55-125) and the board's speaker plug (2-25),
                                    # and off the bottom (the floor and LED ring, about 235-305)
    lock_twist_deg: float = 15.0    # turn to lock: clockwise, looking from behind
    lock_draw: float = 0.3          # how far the ramp pulls the module forward over the turn
    leg_w: float = 4.0
    leg_t: float = 1.2
    lug_t: float = 1.0              # lug thickness front to back
    lug_bearing: float = 0.7        # how far the lug overlaps the groove's back wall
    lock_clear: float = 0.2
    screw_pilot_d: float = 1.7      # M2 self-tapping into PLA
    screw_clear_d: float = 2.3
    screw_head: tuple = (3.8, 1.3)  # M2 pan head: diameter, height
    washer: tuple = (5.0, 0.3)      # M2 washer (DIN 125) under the standoff screws: OD, thickness. P1's
                                    # counterbores fit it with the head below P1's back face, clear of the gears

    # --- Gears ----------------------------------------------------------------
    gear_module: float = 1.0
    gear_teeth: int = 18
    gear_t: float = 4.0
    gear_backlash: float = 0.25     # each tooth this much thinner at the pitch circle (0.15 meshed a little tight)
    gear_tip_trim: float = 0.1      # teeth this much shorter than a full addendum, for root clearance
    gear_root_extra: float = 0.3    # gaps between the teeth this much deeper than standard: printed roots fill in,
                                    # and the tips scraped them (felt as a notch at every tooth)
    gear_spacing_extra: float = 0.2 # the gears' centres this much further apart than their pitch circles meet
    pivot_z: float = 4.0            # pivot height in the face plane (body frame)
    # The left gear doesn't grip the X27's smooth 1 mm shaft itself: a brass pinion presses
    # into a round hole in the gear's back face, its teeth biting into the plastic, and the
    # pinion is pressed (and Loctited) onto the shaft.
    pinion: tuple = (2.7, 2.95)     # 0.3 module 7-tooth brass pinion, 0.98 mm bore: OD, length
    pinion_hole_d: float = 2.5      # its press-fit hole; pick it with pinion_fit_test.stl (0 = a hex pocket for epoxy)
    pinion_pocket_af: float = 3.4   # the hex pocket's size across flats, when pinion_hole_d is 0
    pinion_test_holes: tuple = (2.0, 3.0, 0.1)  # the fit test plate's holes: smallest, largest, step
    x27_bore_d: float = 1.1         # centring bore through the rest of the gear (clearance)
    pin_d: float = 3.0              # without a bearing, the other gear runs on a printed pin from P1
    pin_clear: float = 0.3
    bearing: bool = True            # run gear_right on a 5x10x4 ball bearing (MR105ZZ) instead
    bearing_size: tuple = (5.0, 10.0, 4.0)  # bore, OD, width
    bearing_fit: float = 0.05       # gear bore = OD + this; tune so the bearing presses in
    bearing_pin_fit: float = -0.05  # pin = bore + this; a 5 mm steel dowel works too
    bearing_collar_d: float = 6.6   # pin shoulder that bears on the inner race only
    stub_w: float = 5.6             # stub from the gear out to the arm socket
    socket_w: float = 3.0           # arm tongue socket (in the stub end)
    socket_t: float = 2.6
    socket_len: float = 6.0
    tongue_fit: float = 0.15        # tongue is this much smaller than the socket
    tongue_rib: float = 0.25        # crush rib along each side of the tongue (press fit; 0 = none).
                                    # Tighter fit: raise it and reprint the arms
    cw_r: float = 0.0               # counterweight lobe radius from the pivot (0 = none)
    cw_d: float = 7.0               # lobe diameter
    cw_insert_g: float = 0.0        # extra mass glued into the lobe

    # --- Arms (separate parts) ------------------------------------------------
    arm_rest_deg: float = 25.0      # arm angle above horizontal at offset 0
    arm_travel_deg: tuple = (-65.0, 35.0)  # offsets the slots and checks cover (-65 = 40 deg below horizontal)
    arm_len: float = 26.0           # from the stub end to the tip
    arm_root_w: float = 8.0         # width where it leaves the stub (seen from the front)
    arm_tip_w: float = 4.6          # width at the tip
    arm_t: float = 3.2              # depth front-to-back
    arm_curve_deg: float = 0.0      # bend the arm upward along its length (0 = straight)
    slot_clear: float = 0.6

    # --- X27.168 (Juken drawing X27.168.02) ---------------------------------
    motor_dir_deg: float = 180.0    # direction from shaft to housing centre (0 = +X)
    x27_body_d: float = 30.4
    x27_body_h: float = 9.6
    x27_shaft_offset: float = 5.05
    x27_shaft_len: float = 8.9      # above the housing
    x27_collar_h: float = 2.2       # the 2 mm collar at the shaft root
    x27_rear_h: float = 4.4         # pins and pegs behind the housing
    x27_peg_d: float = 1.85
    x27_ears: tuple = (6.0, 13.5, 2.35)    # mounting bosses, full housing height: along, across (+-) from the shaft, radius
    x27_pins: tuple = (2.19, 9.81, 11.43)  # rear solder pins at along = a or b, across = +-c
    sleeve_wall: float = 1.2
    sleeve_h: float = 5.0
    # Each ear is clamped to the plate by a small strap: its rear peg goes through one end,
    # an M2 x 6 through the other into a post fused to the sleeve. The peg stops the strap
    # turning. The upper post sits toward the shaft to stay inside the shell.
    strap_w: float = 4.0            # strap width, narrow enough to pass between the rear pins
    strap_t: float = 1.6
    strap_posts: tuple = (6.0, 18.8, -1.4, -17.6)  # (along, across) of the +across ear's post, then the -across ear's
    strap_post_d: float = 5.0

    # --- Back port ----------------------------------------------------------
    # "socket": a panel-mount USB-C socket on a small board, screwed on from the inside.
    # "pd": Adafruit HUSB238 switchable (ADA5991), held by pd_clamp; it wants
    # port_offset_x=4.5 and port_roll_deg=90. "fpc": a USB-C extension socket.
    port: str = "socket"
    # The panel-mount socket: the receptacle stands up from the back of a small board and
    # its mouth is flush with the board's front face. The board sits face-on against a pad
    # inside the back wall and two screws go through its holes into the pad, from the
    # inside. The pad is there for the screws: the wall alone is too thin for them to bite
    # without coming through. That puts the mouth further in, so the pocket for the cable's
    # overmould (plug_recess) is cut deeper to meet it.
    sock_board: tuple = (20.5, 7.0, 1.0)  # length (along the receptacle's width), height, thickness
    sock_hole_pitch: float = 16.0   # the two mounting holes, either side of the receptacle
    sock_hole_d: float = 2.5
    sock_body: tuple = (9.2, 3.5, 7.5)  # receptacle behind the board: width, height, depth (assumed)
    sock_wire_room: float = 6.0     # kept clear behind the receptacle for its solder joints and wires
    sock_screw_len: float = 5.0     # M2 self-tapping pan head, through the board into the pad
    sock_tip_room: float = 0.4      # hole depth past the screw's tip
    sock_floor: float = 0.8         # plastic left between the end of each screw hole and the outside
    sock_skin: float = 0.6          # wall left between the plug pocket's floor and the board (0 = none)
    sock_pad_margin: float = 1.2    # pad beyond the board, and beyond the plug pocket
    # ADA5991 layout from Adafruit's STEP, terminal block left off. Each box is
    # (u0, u1, v0, v1, i0, i1): u across the width from its centre line, v up from the
    # PCB's underside, i in from the USB end of the PCB.
    pd_pcb: tuple = (-10.16, 10.16, 0.0, 1.57, 0.0, 27.81)
    pd_usbc: tuple = (-4.46, 4.48, 0.57, 4.77, -1.12, 6.78)  # mid-mount, overhangs the PCB end
    pd_tall: tuple = (-9.52, -4.57, 1.57, 4.53, 8.55, 14.55,   # STEMMA QT
                      1.46, 9.46, 1.57, 4.09, 10.64, 19.84)     # DIP switch
    pd_small_h: float = 1.0         # everything else on the top side
    # The PD board is held by a forked plate that slides down the board until it meets the
    # receptacle's inner end (everything else on the board is lower), then screws into two
    # posts on the back wall, one each side of the receptacle: plug force goes into the
    # posts, not the internals.
    pd_clamp_t: float = 1.6
    pd_post_u: float = 0.0          # the posts' height along the board's width (0 = level with the receptacle)
    pd_post_d: float = 5.0
    pd_post_gap: float = 0.4        # between each post and the board / receptacle
    pd_slot_clear: float = 0.25
    fpc_size: tuple = (12.5, 12.0, 6.5)  # panel end of a 90-degree FPC USB-C extension
    port_offset_x: float = 0.0      # receptacle position on the back flat
    port_offset_z: float = 0.0
    port_roll_deg: float = 0.0      # 0 = the receptacle lies level; 90 = it stands on end
    usbc_cut: tuple = (9.4, 4.4)
    plug_recess: tuple = (13.0, 7.5)  # outside pocket for the cable's overmould

    # --- Back button: a 6 x 6 mm through-hole tactile switch -----------------------------
    # Above the USB-C socket on the back flat. The switch sits plunger-out in a shallow pocket
    # on the back wall's inside, the plunger through a hole. A plate screwed to a boss either
    # side presses it against the wall, running between its two rows of legs (top and bottom).
    button: bool = True
    button_up: float = 8.5          # its centre above the socket's centre
    button_body: tuple = (6.0, 6.0, 3.5)  # switch body: width, height, plunger face to base
    button_legs: tuple = (6.5, 4.5, 3.5)  # leg rows apart (top and bottom), legs apart in a row, length past the base
    button_hole_d: float = 4.0      # the plunger's hole (most are 3.5 round)
    button_plunger: float = 2.5     # plunger above the body, for the placeholder only (a 6 mm switch). Any
                                    # plunger standing more than the wall's thickness above its body comes through
    button_pocket_clear: float = 0.2
    button_pocket_h: float = 2.0    # the pocket's walls, from the wall's inside
    button_boss_u: float = 6.2      # the plate's two bosses, either side of the switch's centre
    button_boss_d: float = 5.0
    button_plate: tuple = (4.6, 1.6)  # the plate's width over the switch (it fits between the leg rows), thickness
    button_squeeze: float = 0.2     # the bosses stop this much short of the switch's base, so the plate clamps it
    button_screw_len: float = 5.0   # M2 self-tapping, through the plate into a boss

    # --- VID6606 on an SOP-28 adapter -------------------------------------------
    drv_size: tuple = (18.0, 20.5, 5.0)  # x, z, thickness
    drv_pos: tuple = (19.5, -1.0)   # (x, z) on the back of P2
    drv_standoff: float = 1.6       # stands off P2 to clear the post screw heads (foam tape)

    # --- Base LEDs: 8 x WS2812B ring --------------------------------------------
    led_ring_od: float = 32.0
    led_ring_id: float = 18.0
    led_ring_t: float = 3.2
    led_count: int = 8
    led_window: float = 5.4
    led_ring_rot_deg: float = 22.5

    # --- Speaker ------------------------------------------------------------------
    speaker_mode: str = "bottom"    # "bottom" (fires down through the LED ring), "back", "none"
    speaker_size: tuple = (28.0, 28.0, 4.5)  # box w, d, h; set speaker_round to use w as a diameter.
                                             # Default: Adafruit 1890 (28 x 4.5 mm, 8 ohm, 0.25 W rated)
    speaker_rim_h: float = 2.3      # height of the speaker's frame at its rim; the rest of speaker_size's
                                    # height is the magnet cup on its back (set from the first print's gap)
    speaker_magnet_d: float = 12.8  # the magnet cup's diameter (0 = a plain cylinder)
    speaker_round: bool = True
    speaker_rot_deg: float = 45.0
    speaker_lift: float = 0.5       # foam tape between the LED ring and the speaker
    speaker_back_pos: tuple = (0.0, 0.0)  # (x, z) on the back flat when speaker_mode = "back"
    grille_hole_d: float = 1.6
    grille_pitch: float = 3.0
    # The LED ring drops onto the floor, the speaker onto the ring, and a clamp plate over
    # the speaker screws down into three posts (countersunk M2 from the top), squeezing a
    # foam gasket onto the speaker's frame. A ring round the magnet cup stops the speaker
    # sliding; an arc over the back-right half carries the posts (the display board, front
    # carrier and motor plate leave no room for it at the front and left).
    clamp_t: float = 1.6
    clamp_magnet_clear: float = 0.5 # the ring's bore round the magnet cup
    clamp_ring_r: float = 9.5       # the ring round the magnet cup reaches out to here
    clamp_foam: float = 2.0         # foam gasket under the clamp (adhesive EVA or neoprene)
    clamp_foam_gap: float = 1.2     # ... squeezed to this: the gap between the clamp and the speaker's frame
    clamp_arc: tuple = (320.0, 140.0)  # the plate runs counter-clockwise (seen from above) from the first angle to the second; 90 = back
    clamp_post_r: float = 18.6      # posts, from the ring's centre: just clear of the LED ring
    clamp_post_d: float = 4.5
    clamp_post_angles: tuple = (355.0, 40.0, 115.0)  # the first clear of the snap hook at 315
    foot_angles: tuple = (30.0, 150.0, 270.0)
    foot_r: float = 15.0

    # --- Wire clips inside the back shell -----------------------------------------
    # Open hooks on the inner wall to press wires into, so they stay against the wall while
    # the back shell slides on. Each is (azimuth, elevation, run): azimuth round the body from
    # straight back (+ = right, seen from behind), elevation up from level (body frame), and
    # which way the wires run through it (0 = up and down the wall, 90 = around it). World
    # frame (as the robot sits), so the low ones stay clear of the speaker clamp.
    wire_clips: tuple = ((-40.0, -25.0, 0.0), (40.0, -25.0, 0.0), (-40.0, 8.0, 0.0), (40.0, 8.0, 0.0))
    clip_gap: float = 2.2           # room for wires between the wall and the hook
    clip_w: float = 3.4             # ... and across the hook
    clip_len: float = 4.0           # along the wires
    clip_t: float = 1.0
    clip_mouth: float = 1.1         # the opening the wires push through

    # --- Material and motion (torque check) ---------------------------------------
    pla_density: float = 1.24       # g/cm^3; thin arms print nearly solid
    tau_dyn_min: float = 1.0        # X27 dynamic torque at 200 deg/s and 5 V, mNm (datasheet min)
    tau_dyn_typ: float = 1.45
    tau_hold: float = 3.5           # holding torque, powered (min)
    accel_limit_dps2: float = 4000.0
    speed_peak_dps: float = 385.0   # fastest expression today: 49 deg there-and-back in 400 ms
    mesh_eff: float = 0.9


# ----------------------------------------------------------------------------
# Geometry helpers
# ----------------------------------------------------------------------------

BIG = 400.0


def slab(face2d, y0: float, y1: float):
    """Extrude an XZ sketch (u = x, v = z) so it fills y0..y1."""
    return extrude(Plane.XZ.offset(-y1) * face2d, amount=y1 - y0)


def y_box(y0: float, y1: float, size: float = BIG):
    return Pos(0, (y0 + y1) / 2, 0) * Box(size, y1 - y0, size)


def z_box(z0: float, z1: float, size: float = BIG):
    return Pos(0, 0, (z0 + z1) / 2) * Box(size, size, z1 - z0)


def y_cyl(x: float, z: float, y0: float, y1: float, d: float):
    return Pos(x, (y0 + y1) / 2, z) * Rot(X=90) * Cylinder(d / 2, y1 - y0)


def cyl_along(p0, direction, length: float, d: float):
    pl = Plane(origin=Vector(*p0), z_dir=Vector(*direction))
    return pl * Cylinder(d / 2, length, align=(Align.CENTER, Align.CENTER, Align.MIN))


def circle_at(x: float, z: float, d: float):
    return Pos(x, z) * Circle(d / 2)


def rect_at(x, z, w, h, deg=0.0):
    return Pos(x, z) * Rot(0, 0, deg) * Polygon((-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2), align=None)


def rot2(x: float, z: float, deg: float):
    a = math.radians(deg)
    return (x * math.cos(a) - z * math.sin(a), x * math.sin(a) + z * math.cos(a))


def hull2(points):
    """Convex hull (monotone chain) of 2D points, CCW."""
    pts = sorted(set((round(x, 4), round(y, 4)) for x, y in points))

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower, upper = [], []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def circle_pts(x, z, r, n=48):
    return [(x + r * math.cos(2 * math.pi * i / n), z + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def sector(cx, cz, r_in, r_out, a0, a1, n=72):
    """Annular sector about (cx, cz), angles in degrees, a0 < a1."""
    outer = [(cx + r_out * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
              cz + r_out * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]
    inner = [(cx + r_in * math.cos(math.radians(a1 - (a1 - a0) * i / n)),
              cz + r_in * math.sin(math.radians(a1 - (a1 - a0) * i / n))) for i in range(n + 1)]
    return Polygon(*(outer + inner), align=None)


def involute_gear(module, teeth, backlash, pa_deg=20.0, steps=10, tip_trim=0.0, root_extra=0.0):
    """2D involute spur gear centred on the origin, a tooth on +X."""
    pa = math.radians(pa_deg)
    rp = module * teeth / 2
    rb = rp * math.cos(pa)
    ra = rp + module - tip_trim
    rf = rp - 1.25 * module - root_extra
    inv = lambda a: math.tan(a) - a  # noqa: E731
    half = math.pi / (2 * teeth) - backlash / (2 * rp)

    def theta(r):
        return half + inv(pa) - inv(math.acos(min(1.0, rb / r)))

    r0 = max(rb, rf)
    radii = [r0 + (ra - r0) * i / steps for i in range(steps + 1)]
    pts = []
    for k in range(teeth):
        c = 2 * math.pi * k / teeth
        if rf < r0:
            pts.append((rf * math.cos(c - theta(r0)), rf * math.sin(c - theta(r0))))
        for r in radii:
            pts.append((r * math.cos(c - theta(r)), r * math.sin(c - theta(r))))
        for r in reversed(radii):
            pts.append((r * math.cos(c + theta(r)), r * math.sin(c + theta(r))))
        if rf < r0:
            pts.append((rf * math.cos(c + theta(r0)), rf * math.sin(c + theta(r0))))
    return Polygon(*pts, align=None)


def arm_centreline(px, pz, angle_deg, r0, length, curve_deg, n=12):
    """Points along the arm from radius r0 (from the pivot) to the tip; curve bends it upward."""
    pts = []
    a = math.radians(angle_deg)
    x, z = px + r0 * math.cos(a), pz + r0 * math.sin(a)
    pts.append((x, z, a))
    sign = 1.0 if math.cos(a) >= 0 else -1.0  # bend toward +Z on both sides
    for i in range(1, n + 1):
        h = a + sign * math.radians(curve_deg) * (i / n)
        step = length / n
        x += step * math.cos(h)
        z += step * math.sin(h)
        pts.append((x, z, h))
    return pts


def arm_outline_pts(px, pz, angle_deg, r0, length, w0, w1, curve_deg, grow=0.0):
    cl = arm_centreline(px, pz, angle_deg, r0, length, curve_deg)
    n = len(cl) - 1
    left, right = [], []
    for i, (x, z, h) in enumerate(cl):
        w = (w0 + (w1 - w0) * i / n) / 2 + grow
        nx, nz = -math.sin(h), math.cos(h)
        left.append((x + nx * w, z + nz * w))
        right.append((x - nx * w, z - nz * w))
    return left, right, cl[-1]


def arm_outline(px, pz, angle_deg, r0, length, w0, w1, curve_deg, grow=0.0):
    left, right, (tx, tz, _) = arm_outline_pts(px, pz, angle_deg, r0, length, w0, w1, curve_deg, grow)
    poly = Polygon(*(right + list(reversed(left))), align=None)
    return poly + circle_at(tx, tz, w1 + 2 * grow)


def vol(s) -> float:
    return sum(x.volume for x in s.solids()) if s is not None else 0.0


def boxes_meet(a, b) -> bool:
    """Whether two BoundBoxes intersect. (build123d's BoundBox.overlaps is False when one box
    contains the other, which made every check skip parts sitting inside a shell's box.)"""
    return (a.min.X <= b.max.X and b.min.X <= a.max.X and a.min.Y <= b.max.Y and b.min.Y <= a.max.Y
            and a.min.Z <= b.max.Z and b.min.Z <= a.max.Z)


def overlap(a, b) -> float:
    try:
        return vol(a & b)
    except Exception:
        return float("nan")


# ----------------------------------------------------------------------------
# The model
# ----------------------------------------------------------------------------


class Sultana:
    def __init__(self, p: Params):
        self.p = p
        self.R = p.sphere_d / 2
        self.Rin = self.R - p.wall
        self.notes: list[str] = []
        self._derive()

    def _derive(self):
        p = self.p
        self.glass_r = p.glass_d / 2 + p.glass_clear
        need_r = self.glass_r + p.wall + p.face_rim_extra
        if need_r >= self.R:
            raise SystemExit(f"sphere_d {p.sphere_d} is too small for a {p.glass_d} mm glass")
        self.face_y = p.face_lip + math.sqrt(self.R**2 - need_r**2)
        self.face_r = math.sqrt(self.R**2 - self.face_y**2)

        self.d_glass = p.face_lip
        self.d_pcb_front = self.d_glass + p.lcd_stack
        self.d_pcb_back = self.d_pcb_front + p.pcb_t
        self.d_split = self.d_pcb_back + p.split_after_pcb
        self.d_p1 = self.d_pcb_back + p.standoff_len
        self.d_gear = self.d_p1 + p.p1_t + p.gear_gap_front
        self.d_p2 = self.d_gear + p.gear_t + p.gear_gap_back
        self.d_motor = self.d_p2 + p.p2_t
        self.d_motor_back = self.d_motor + p.x27_body_h

        collar_end = self.d_motor - p.x27_collar_h
        self.shaft_tip_depth = self.d_motor - p.x27_shaft_len
        gear_back = self.d_gear + p.gear_t
        if collar_end < gear_back + 0.2:
            self.notes.append(f"X27 collar reaches the gear: raise gear_gap_back by {gear_back + 0.2 - collar_end:.2f}")
        self.shaft_engage = gear_back - max(self.shaft_tip_depth, self.d_gear)
        if self.shaft_engage < 3.0:
            self.notes.append(f"X27 shaft engages its gear by only {self.shaft_engage:.1f} mm")

        self.pitch_r = p.gear_module * p.gear_teeth / 2
        self.tip_r = self.pitch_r + p.gear_module - p.gear_tip_trim
        self.root_r = self.pitch_r - 1.25 * p.gear_module - p.gear_root_extra
        half_gap = self.pitch_r + p.gear_spacing_extra / 2
        self.pivots = {"L": (-half_gap, p.pivot_z), "R": (half_gap, p.pivot_z)}

        # The back shell slides on from behind, so everything behind the lip has to
        # pass through its narrowest point.
        self.r_pass = self.r_inner_at(self.d_split + p.lip_h) - p.assembly_clear
        self.stub_len = self._stub_len()

        if p.port == "socket":
            beside = p.sock_hole_pitch / 2 - p.screw_pilot_d / 2 - p.plug_recess[0] / 2
            if beside < 0.6:
                self.notes.append(f"port: only {beside:.2f} mm of plastic between the plug pocket and each "
                                  "screw hole; narrow plug_recess")

        e = math.radians(p.back_flat_elev_deg)
        self.back_n = Vector(0, math.cos(e), math.sin(e))
        self.back_dist = math.sqrt(self.R**2 - (p.back_flat_d / 2) ** 2)
        self.floor_z = -math.sqrt(self.R**2 - (p.bottom_flat_d / 2) ** 2)

    def gear_mesh(self):
        """The mesh as modelled: centre distance, room between each tip and the other gear's
        root, play between the teeth's sides (at the pitch circle, both teeth together), and
        contact ratio (how many tooth pairs share the load on average; under ~1.2 it gets notchy)."""
        p = self.p
        a = 2 * self.pivots["R"][0]
        pa = math.radians(20.0)
        rb = self.pitch_r * math.cos(pa)
        aw = math.acos(min(1.0, 2 * rb / a))  # working pressure angle at this spacing
        contact = (2 * math.sqrt(max(self.tip_r**2 - rb**2, 0.0)) - a * math.sin(aw)) / (math.pi * p.gear_module * math.cos(pa))
        return {
            "centre_distance": round(a, 2),
            "tip_to_root": round(a - self.tip_r - self.root_r, 2),
            "backlash": round(2 * p.gear_backlash + 2 * p.gear_spacing_extra * math.tan(pa), 2),
            "contact_ratio": round(contact, 2),
        }

    def y(self, depth: float) -> float:
        return depth - self.face_y

    def r_inner_at(self, depth: float) -> float:
        yy = self.y(depth)
        return math.sqrt(max(self.Rin**2 - yy**2, 0.0))

    def to_world(self, shape):
        return Rot(X=-self.p.face_tilt_deg) * shape

    def rest_angle(self, side):
        return self.p.arm_rest_deg if side == "R" else 180 - self.p.arm_rest_deg

    def travel_angles(self, side):
        lo, hi = self.p.arm_travel_deg
        base = self.rest_angle(side)
        return (base + lo, base + hi) if side == "R" else (base - hi, base - lo)

    def _stub_len(self):
        """Longest stub (from the pivot) whose end stays inside r_pass over the whole travel."""
        p = self.p
        px, pz = self.pivots["R"]
        a0, a1 = self.travel_angles("R")
        best = 1e9
        half = p.stub_w / 2
        for i in range(41):
            a = math.radians(a0 + (a1 - a0) * i / 40)
            for s in (-half, half):
                # point at distance t along the stub, offset s sideways: |c + t u| = r_pass
                cx = px - s * math.sin(a)
                cz = pz + s * math.cos(a)
                ux, uz = math.cos(a), math.sin(a)
                b = cx * ux + cz * uz
                c = cx * cx + cz * cz - self.r_pass**2
                t = -b + math.sqrt(max(b * b - c, 0.0))
                best = min(best, t)
        return best

    # -- shells ----------------------------------------------------------------
    def _outer_and_hollow(self):
        p = self.p
        R, Rin = self.R, self.Rin
        y_face = -self.face_y
        n = self.back_n
        cut_back = Plane(origin=n * self.back_dist, z_dir=n) * Box(BIG, BIG, BIG, align=(Align.CENTER, Align.CENTER, Align.MIN))
        outer = (Sphere(R) & y_box(y_face, R + 1)) - cut_back
        hollow = Sphere(Rin) & y_box(y_face + p.face_lip, R)
        hollow = hollow - (Plane(origin=n * (self.back_dist - p.wall), z_dir=n)
                           * Box(BIG, BIG, BIG, align=(Align.CENTER, Align.CENTER, Align.MIN)))
        seat = y_cyl(0, 0, y_face + p.face_lip, y_face + p.face_lip + p.lcd_stack + 0.5, 2 * self.glass_r)
        window = y_cyl(0, p.face_window_up, y_face - 1, y_face + p.face_lip + 0.1, p.face_window_d)
        if p.face_window_d / 2 + abs(p.face_window_up) > self.glass_r - 1.0:
            self.notes.append("the face window reaches within 1 mm of the glass's edge; the lip won't cover it")
        outer_w = self.to_world(outer) - z_box(-BIG, self.floor_z)
        hollow_w = self.to_world(hollow + seat) - z_box(-BIG, self.floor_z + p.bottom_wall)
        return outer_w, hollow_w, self.to_world(window)

    def shells(self):
        p = self.p
        outer_w, hollow_w, window_w = self._outer_and_hollow()
        self.outer_w = outer_w
        shell = outer_w - hollow_w - window_w
        ys = self.y(self.d_split)
        bezel = shell & self.to_world(y_box(-BIG, ys))
        back = shell & self.to_world(y_box(ys, BIG))
        # lip: the inner half of the wall continues past the split on the bezel
        r_mid = self.Rin + p.wall / 2
        lip = (Sphere(r_mid) - Sphere(self.Rin)) & y_box(ys, ys + p.lip_h)
        for ang in self.magnet_list():  # the magnets meet face to face, so no lip there
            lip = lip - self._wall_pad(ang, 0, ys - 1, ys + p.lip_h + 1, p.magnet_d + 3.0)
        lip_cut = (Sphere(r_mid + p.lip_clear) - Sphere(self.Rin - 2)) & y_box(ys - 0.01, ys + p.lip_h + p.lip_clear)
        bezel = bezel + (self.to_world(lip) - z_box(-BIG, self.floor_z + p.bottom_wall))
        back = back - self.to_world(lip_cut)
        bezel = self._bezel_features(bezel)
        back = self._back_features(back)
        back = back - self.to_world(self.arm_slots())
        return bezel, back

    def _wall_pad(self, angle_deg, r_in, y0, y1, width):
        a = math.radians(angle_deg)
        r_mid = (r_in + self.R + 2) / 2
        block = (Pos(r_mid * math.cos(a), (y0 + y1) / 2, r_mid * math.sin(a))
                 * Rot(Y=-angle_deg) * Box(self.R + 2 - r_in, y1 - y0, width))
        return block & Sphere(self.R - 0.01)

    # -- twist-lock between the display module and the bezel ---------------------------
    def lock_geom(self):
        """Lug and leg depths and radii. The sphere flares outward going back, so the
        lug's outer face is set from the wall at its back face (where it bears) and the
        leg from the wall at its front (the narrowest point it has to pass)."""
        p = self.p
        d_lug1 = self.d_split - 1.1          # lug back face, locked
        d_lug0 = d_lug1 - p.lug_t
        r_leg_out = self.r_inner_at(d_lug0) - p.lock_clear
        r_lug_out = self.r_inner_at(d_lug1) + p.lug_bearing
        return {"d_lug0": d_lug0, "d_lug1": d_lug1, "r_leg_in": r_leg_out - p.leg_t, "r_leg_out": r_leg_out,
                "r_lug_out": r_lug_out, "r_groove": r_lug_out + p.lock_clear}

    def lock_half_angle(self):
        g = self.lock_geom()
        return math.degrees(math.asin((self.p.leg_w / 2 + self.p.lock_clear) / g["r_leg_in"]))

    def lock_legs(self):
        """P1's legs and lugs (body frame, locked position)."""
        p = self.p
        g = self.lock_geom()
        out = None
        for ang in p.lock_angles:
            pl = self._snap_plane(ang)
            leg = Polygon((g["r_leg_in"], self.y(g["d_lug0"])), (g["r_leg_out"], self.y(g["d_lug0"])),
                          (g["r_leg_out"], self.y(self.d_p1 + 0.5)), (g["r_leg_in"], self.y(self.d_p1 + 0.5)), align=None)
            lug = Polygon((g["r_leg_out"] - 0.3, self.y(g["d_lug0"])), (g["r_lug_out"], self.y(g["d_lug0"])),
                          (g["r_lug_out"], self.y(g["d_lug1"])), (g["r_leg_out"] - 0.3, self.y(g["d_lug1"])), align=None)
            s = extrude(pl * (leg + lug), amount=p.leg_w / 2, both=True)
            out = s if out is None else out + s
        return out

    def lock_cuts(self):
        """The bezel's side: an entry slot at each leg's starting angle, and a groove the
        lug turns along whose back wall ramps forward by lock_draw."""
        p = self.p
        g = self.lock_geom()
        half = self.lock_half_angle()
        r_in = g["r_leg_out"] - 0.5
        y_front = self.y(g["d_lug0"] - p.lock_clear)
        out = None
        for ang in p.lock_angles:
            start = ang - p.lock_twist_deg
            slot = slab(sector(0, 0, r_in, g["r_groove"], start - half, start + half),
                        y_front, self.y(self.d_split + p.lip_h + 0.2))
            out = slot if out is None else out + slot
            n = 10
            # the groove starts just inside the slot's far edge: started at the slot's near edge,
            # its faces coincided with the slot's and OCC dropped both (the leg at 200 deg)
            a0, a1 = start + half - 0.05, ang + half
            for k in range(n):
                s0 = a0 + (a1 - a0) * k / n
                s1 = a0 + (a1 - a0) * (k + 1) / n
                # back wall depth: lug_t behind the front at the locked end, + draw at the start
                frac = max(0.0, min(1.0, (ang - half - s1) / max(p.lock_twist_deg, 1e-6)))
                y_back = self.y(g["d_lug1"] + p.lock_draw * frac)
                out = out + slab(sector(0, 0, r_in, g["r_groove"], s0, s1 + 0.01), y_front, y_back)
        return out

    def magnet_r(self):
        # as far out as the wall allows, leaving 0.8 mm of skin outside the pocket
        y = self.y(self.d_split)
        r_outer = math.sqrt(self.R**2 - y**2)
        return r_outer - 0.8 - self.p.magnet_d / 2

    def magnet_pad_r_in(self):
        return self.magnet_r() - self.p.magnet_d / 2 - 1.0

    def magnet_list(self):
        return self.p.magnet_angles if self.p.magnets else ()

    # -- snap catches ------------------------------------------------------------------
    def snap_radii(self):
        """(block face, hook outside, hook inside) radii. The block face is the back
        shell's narrowest inner radius along the hook, so the block is thinnest at the
        seam and thickens toward the back as the sphere flares out."""
        p = self.p
        r_block = self.r_inner_at(self.d_split + p.lip_h + p.lip_clear)
        r_out = r_block - p.snap_clear
        return r_block, r_out, r_out - p.snap_t

    def _snap_plane(self, angle_deg):
        """Local x = radial, local y = body +Y (depth), local z = around the seam."""
        a = math.radians(angle_deg)
        return Plane(origin=(0, 0, 0), x_dir=(math.cos(a), 0, math.sin(a)), z_dir=(-math.sin(a), 0, math.cos(a)))

    def _barb_profile(self, grow=0.0):
        """Barb outline in the snap plane (radial, y), its tip at the hook's end."""
        p = self.p
        _, r_out, _ = self.snap_radii()
        e = p.snap_engage
        tip = self.y(self.d_split + p.snap_len)
        ramp = e / math.tan(math.radians(30))           # lead-in the shell's edge rides up
        hold = e / math.tan(math.radians(p.snap_hold_deg))
        y_top_back = tip - 0.3 - ramp
        y_top_front = y_top_back - 0.6
        pts = [(r_out - 0.01, y_top_front - hold - grow), (r_out + e + grow, y_top_front - grow),
               (r_out + e + grow, y_top_back + grow), (r_out - 0.01, tip - 0.3 + grow)]
        return pts

    def snap_hook(self, angle_deg):
        """Rooted into the bezel wall in front of the seam and fused to the lip behind it; free
        to bend from the lip's back edge, tapering from snap_t there to snap_tip_t at the tip."""
        p = self.p
        _, r_out, r_in = self.snap_radii()
        ys = self.y(self.d_split)
        y_root = self.y(self.d_split - p.snap_root)
        y_free = self.y(self.d_split + p.lip_h)
        y1 = self.y(self.d_split + p.snap_len)
        beam = Polygon((r_in, y_root), (r_out + 1.0, y_root), (r_out + 1.0, ys), (r_out, ys), (r_out, y1),
                       (r_out - p.snap_tip_t, y1), (r_in, y_free), align=None)
        barb = Polygon(*self._barb_profile(), align=None)
        return extrude(self._snap_plane(angle_deg) * (beam + barb), amount=p.snap_w / 2, both=True)

    def bent_hook(self, angle_deg):
        """A hook as it rides over the shell's block: swung inward about the lip's back edge so
        its tip moves by the full flex. A real cantilever bends less than this along its length."""
        p = self.p
        _, r_out, _ = self.snap_radii()
        a = math.radians(angle_deg)
        y_free = self.y(self.d_split + p.lip_h)
        y1 = self.y(self.d_split + p.snap_len)
        ang = math.degrees(math.atan2(p.snap_engage - p.snap_clear, y1 - y_free))
        axis = Axis((r_out * math.cos(a), y_free, r_out * math.sin(a)), (-math.sin(a), 0, math.cos(a)))
        hook = self.snap_hook(angle_deg)
        tip = Vector(r_out * math.cos(a), y1, r_out * math.sin(a))
        for sign in (1, -1):  # whichever way moves the tip inward
            moved = (Pos(0, 0, 0) * hook).rotate(axis, sign * ang)
            probe = Pos(tip.X, tip.Y, tip.Z) * Box(0.01, 0.01, 0.01)
            t2 = probe.rotate(axis, sign * ang).center()
            if math.hypot(t2.X, t2.Z) < r_out:
                return moved
        return hook

    def hook_room(self):
        """2D region (body x, z) a plate behind the seam keeps out of for the snap hooks to bend."""
        p = self.p
        _, r_out, _ = self.snap_radii()
        r_clear = r_out - p.snap_tip_t - (p.snap_engage - p.snap_clear) - 0.6
        out = None
        for ang in p.snap_angles:
            a = math.radians(ang)
            r = rect_at(math.cos(a) * (r_out + 2), math.sin(a) * (r_out + 2), 2 * (r_out + 2 - r_clear), p.snap_w + 2.0, ang)
            out = r if out is None else out + r
        return out

    def snap_strain(self):
        """Peak bending strain in a hook as it rides over the block. It bends from the lip's
        back edge to where the barb's top bears, as a beam tapering in thickness (Bayer's
        snap-fit coefficients: 1.5 for a straight beam, 0.92 tapering to half)."""
        p = self.p
        ramp = p.snap_engage / math.tan(math.radians(30))
        length = p.snap_len - p.lip_h - (0.6 + ramp)
        k = 1.5 - 1.16 * (1 - p.snap_tip_t / p.snap_t)
        return k * p.snap_t * (p.snap_engage - p.snap_clear) / max(length, 0.1) ** 2

    def snap_block(self, angle_deg):
        """The back shell's side: a block the hook rides over, and the pocket for the
        barb (cut from the whole shell, since the barb can reach past the block into
        the wall)."""
        p = self.p
        r_block, _, _ = self.snap_radii()
        y0 = self.y(self.d_split + p.lip_h + p.lip_clear)
        y1 = self.y(self.d_split + p.snap_len + 1.2)
        block = extrude(self._snap_plane(angle_deg) * Polygon(
            (r_block, y0), (self.R + 1, y0), (self.R + 1, y1), (r_block, y1), align=None), amount=p.snap_w / 2 + 1.0, both=True)
        pocket_pts = self._barb_profile(grow=0.25)
        pocket_pts = [(r_block - 0.5, pocket_pts[0][1]), *pocket_pts, (r_block - 0.5, pocket_pts[-1][1])]
        pocket = extrude(self._snap_plane(angle_deg) * Polygon(*pocket_pts, align=None),
                         amount=p.snap_w / 2 + 0.2, both=True)
        return block & Sphere(self.R - 0.01), pocket

    def _bezel_features(self, bezel):
        p = self.p
        y_seat_end = self.y(self.d_glass + p.lcd_stack + 0.5)
        bezel = bezel - self.to_world(self.lock_cuts())
        g = self.lock_geom()
        skin = math.sqrt(self.R**2 - self.y(g["d_lug0"] - p.lock_clear) ** 2) - g["r_groove"]
        if skin < 0.5:
            self.notes.append(f"twist-lock groove leaves {skin:.2f} mm of wall outside it")
        # magnets: pockets face back, in pads between the glass seat and the split
        ys = self.y(self.d_split)
        rm = self.magnet_r()
        for ang in self.magnet_list():
            pad = self._wall_pad(ang, self.magnet_pad_r_in(), y_seat_end, ys, p.magnet_d + 2.4)
            x, z = rm * math.cos(math.radians(ang)), rm * math.sin(math.radians(ang))
            bezel = bezel + self.to_world(pad)
            bezel = bezel - self.to_world(y_cyl(x, z, ys - p.magnet_h - 0.1, ys + 0.01, p.magnet_d + 0.2))
        if self.magnet_list() and ys - p.magnet_h - 0.1 - y_seat_end < 0.4:
            self.notes.append("magnet pockets leave under 0.4 mm behind them; use thinner magnets")
        for ang in p.snap_angles:
            bezel = bezel + self.to_world(self.snap_hook(ang))
        strain = self.snap_strain()
        if strain > 0.02:
            self.notes.append(f"snap hooks bend to {strain:.1%} strain going on; PLA takes a set past ~2% "
                              "(longer, thinner or more tapered hooks, or less engagement)")
        if p.button_pinholes:
            for name, (bx, bz) in self.board_buttons().items():
                if name == "PWR":
                    continue
                a = math.atan2(bz, bx)
                yb = self.y(self.d_pcb_front + p.pcb_t / 2)
                bezel = bezel - self.to_world(cyl_along((bx, yb, bz), (math.cos(a), 0, math.sin(a)), self.R, p.pinhole_d))
        return bezel & self.outer_w

    def port_frame(self):
        p = self.p
        n = self.back_n
        up = Vector(0, -n.Z, n.Y)
        right = Vector(1, 0, 0)
        o = n * self.back_dist + right * p.port_offset_x + up * p.port_offset_z
        a = math.radians(p.port_roll_deg)
        ax_u = right * math.cos(a) + up * math.sin(a)
        return o, ax_u, n

    def port_size(self):
        return self.p.pd_size if self.p.port == "pd" else self.p.fpc_size

    def _back_features(self, back):
        p = self.p
        ys = self.y(self.d_split)
        # magnets: pads just behind the split, pockets face forward
        rm = self.magnet_r()
        for ang in self.magnet_list():
            y1 = ys + p.magnet_h + 1.2
            pad = self._wall_pad(ang, self.magnet_pad_r_in(), ys, y1, p.magnet_d + 2.4)
            x, z = rm * math.cos(math.radians(ang)), rm * math.sin(math.radians(ang))
            back = back + self.to_world(pad)
            back = back - self.to_world(y_cyl(x, z, ys - 1, ys + p.magnet_h + 0.1, p.magnet_d + 0.2))
        for ang in p.snap_angles:
            block, pocket = self.snap_block(ang)
            back = back + self.to_world(block) - self.to_world(pocket)
        # back port: the receptacle's opening, an outside recess for the plug's overmould down
        # to the receptacle's mouth, and the two posts the PD clamp screws to
        o, ax_u, n = self.port_frame()
        if p.port == "socket":
            mouth = p.wall + self.sock_pad_h()  # from the outside in to the receptacle's mouth
            recess_depth = max(mouth - p.sock_skin, 0.0)
        else:
            mouth = 2.5
            into_wall = -p.pd_usbc[4] - 0.1 if p.port == "pd" else 0.8  # how far the receptacle reaches into the wall
            recess_depth = max(p.wall - into_wall, 0.0)
        cut = Plane(origin=o - n * (mouth + 0.5), x_dir=ax_u, z_dir=n) * Box(
            *p.usbc_cut, mouth + 10, align=(Align.CENTER, Align.CENTER, Align.MIN))
        recess = Plane(origin=o - n * recess_depth, x_dir=ax_u, z_dir=n) * Box(
            *p.plug_recess, 10, align=(Align.CENTER, Align.CENTER, Align.MIN))
        if p.port == "pd":
            back = back + (self.to_world(self.pd_posts()) & self.outer_w)
        if p.port == "socket":
            back = back + (self.to_world(self.sock_pad()) & self.outer_w)
        back = back - self.to_world(cut) - self.to_world(recess)
        if p.port == "socket":
            back = back - self.to_world(self.sock_pilots())
        if p.button:
            back = back + (self.to_world(self.btn_pad()) & self.outer_w)
            back = back - self.to_world(self.btn_cuts())

        # floor: LED windows, feet, a low wall that locates the LED ring, and the speaker
        # clamp's posts with their screw holes from underneath
        fz = self.floor_z
        top = fz + p.bottom_wall
        oy = p.base_offset_y
        r_led = (p.led_ring_od + p.led_ring_id) / 4
        for i in range(p.led_count):
            a = math.radians(p.led_ring_rot_deg + 360 * i / p.led_count)
            back = back - (Pos(r_led * math.cos(a), oy + r_led * math.sin(a), fz + p.bottom_wall / 2)
                           * Rot(Z=math.degrees(a)) * Box(p.led_window, p.led_window, p.bottom_wall + 2))
        for ang in p.foot_angles:
            a = math.radians(ang)
            back = back + Pos(p.foot_r * math.cos(a), p.foot_r * math.sin(a), fz - p.foot_h / 2) * Cylinder(2.0, p.foot_h)
        behind_split = self.to_world(y_box(ys + p.lip_h + p.lip_clear, BIG))
        r_wall = p.led_ring_od / 2 + 0.3
        ring_wall = Pos(0, oy, top + p.led_ring_t / 2) * (
            Cylinder(r_wall + 1.1, p.led_ring_t) - Cylinder(r_wall, p.led_ring_t + 0.1))
        back = back + (ring_wall & self.outer_w & behind_split)
        if p.speaker_mode == "bottom":
            # the clamp sits on the posts; its foam takes up the speaker's height
            s_top = self.clamp_z0()
            pilot = 6.0 - p.clamp_t + 0.6  # an M2 x 6 through the plate, plus room at the tip
            for px, py in self.clamp_post_xy():
                post = Pos(px, py, (top - 1 + s_top) / 2) * Cylinder(p.clamp_post_d / 2, s_top - top + 1)
                back = back + (post & self.outer_w & behind_split)
                back = back - Pos(px, py, s_top - pilot / 2 + 0.05) * Cylinder(p.screw_pilot_d / 2, pilot + 0.1)

        for az, el, run in p.wire_clips:
            back = back + (self.wire_clip(az, el, run) & self.outer_w)

        if p.speaker_mode == "bottom":
            g_r = p.led_ring_id / 2 - 1.2
            back = self._grille(back, lambda gx, gy: Pos(gx, oy + gy, fz + p.bottom_wall / 2) * Cylinder(
                p.grille_hole_d / 2, p.bottom_wall + 2), g_r)
        elif p.speaker_mode == "back":
            n = self.back_n
            up = Vector(0, -n.Z, n.Y)
            sx, sy, _ = p.speaker_size
            c = n * self.back_dist + Vector(1, 0, 0) * p.speaker_back_pos[0] + up * p.speaker_back_pos[1]
            g_r = min(sx, sy) / 2 - 2
            pl = Plane(origin=c - n * (p.wall + 1), x_dir=(1, 0, 0), z_dir=n)
            back = self._grille(back, lambda gx, gy: self.to_world(pl * Pos(gx, gy, 0) * Cylinder(
                p.grille_hole_d / 2, p.wall + 4, align=(Align.CENTER, Align.CENTER, Align.MIN))), g_r)
        return back

    def wire_clip(self, az, el, run):
        """An open hook on the inner wall (world frame): a post standing off the wall, a
        finger over the wires, and a lip at its end leaving a mouth to push them through."""
        p = self.p
        a, e, r = math.radians(az), math.radians(el), math.radians(run)
        out_dir = Vector(math.sin(a) * math.cos(e), math.cos(a) * math.cos(e), math.sin(e))
        n = Vector(-out_dir.X, -out_dir.Y, -out_dir.Z)                    # into the body
        up_t = Vector(-math.sin(a) * math.sin(e), -math.cos(a) * math.sin(e), math.cos(e))
        side_t = n.cross(up_t)
        t = up_t * math.cos(r) + side_t * math.sin(r)                      # along the wires
        b = n.cross(t)                                                     # across the hook
        pl = Plane(origin=out_dir * self.Rin, x_dir=b, z_dir=n)
        w, g, ct, L = p.clip_w, p.clip_gap, p.clip_t, p.clip_len
        base_top = 0.4

        def box(x0, x1, z0, z1):
            return pl * Pos((x0 + x1) / 2, 0, (z0 + z1) / 2) * Box(x1 - x0, L, z1 - z0)

        clip = box(-w / 2 - ct - 0.6, w / 2 + 0.6, -1.4, base_top)                   # pad, into the wall
        clip = clip + box(-w / 2 - ct, -w / 2, 0, base_top + g + ct)                 # post
        clip = clip + box(-w / 2 - ct, w / 2 + ct, base_top + g, base_top + g + ct)  # finger
        clip = clip + box(w / 2, w / 2 + ct, base_top + p.clip_mouth, base_top + g)  # lip
        return clip

    def _grille(self, back, hole, g_r):
        p = self.p
        k = int(g_r // p.grille_pitch) + 1
        for i in range(-k, k + 1):
            for j in range(-k, k + 1):
                gx = i * p.grille_pitch
                gy = j * p.grille_pitch + (p.grille_pitch / 2 if i % 2 else 0)
                if math.hypot(gx, gy) <= g_r:
                    back = back - hole(gx, gy)
        return back

    # -- arm slots (back shell only) ------------------------------------------------
    def arm_slots(self):
        p = self.p
        ys = self.y(self.d_gear + p.gear_t / 2)
        t = p.arm_t + 2 * p.slot_clear
        sk = None
        for side, (px, pz) in self.pivots.items():
            a0, a1 = self.travel_angles(side)
            r_in = self.stub_len - 0.5
            s = sector(px, pz, r_in, self.stub_len + p.arm_len + 2, a0, a1)
            for a in (a0, a1):
                s = s + arm_outline(px, pz, a, self.stub_len, p.arm_len, p.arm_root_w, p.arm_tip_w,
                                    p.arm_curve_deg if side == "R" else p.arm_curve_deg, grow=p.slot_clear)
            # arms that curve sweep a wider band; cover it by sampling
            if p.arm_curve_deg:
                for i in range(1, 8):
                    a = a0 + (a1 - a0) * i / 8
                    s = s + arm_outline(px, pz, a, self.stub_len, p.arm_len, p.arm_root_w, p.arm_tip_w,
                                        p.arm_curve_deg, grow=p.slot_clear)
            s = s - circle_at(px, pz, 2 * r_in)
            sk = s if sk is None else sk + s
        return slab(sk, ys - t / 2, ys + t / 2)

    # -- display board placeholder ----------------------------------------------------
    def board_xz(self, x, z):
        """Waveshare back-view coordinates -> body (front view), then the board rotation."""
        return rot2(-x, z, self.p.display_rot_deg)

    def board_buttons(self):
        raw = {"PWR": (-23.6, 27.5 - 12.46), "BOOT": (-23.6, 27.5 - 22.93), "RST": (-23.6, 27.5 - 33.60)}
        return {k: self.board_xz(*v) for k, v in raw.items()}

    def board_standoffs(self):
        raw = [(-15.9, 15.8), (21.9, 0.9), (-15.9, -14.2)]  # measured off the drawing, +-1.5 mm
        return [self.board_xz(*v) for v in raw]

    def usb_mouth(self):
        mx, mz = self.board_xz(0, 27.5 - 49.69)
        r = math.hypot(mx, mz)
        return (mx, mz), (mx / r, mz / r)

    def display_board(self):
        p = self.p
        y = self.y
        glass = y_cyl(0, 0, y(self.d_glass), y(self.d_glass + 0.7), p.glass_d)
        lcd = y_cyl(0, 0, y(self.d_glass + 0.7), y(self.d_pcb_front), p.lcd_d)
        pcb = y_cyl(0, 0, y(self.d_pcb_front), y(self.d_pcb_back), p.pcb_d)
        comps = y_cyl(0, 0, y(self.d_pcb_back), y(self.d_p1 - 0.05), p.pcb_d - 4)
        (mx, mz), (ux, uz) = self.usb_mouth()
        yc = y(self.d_pcb_front + p.pcb_t / 2)
        rec = Plane(origin=(mx - ux * 3.7, yc, mz - uz * 3.7), x_dir=(uz, 0, -ux), z_dir=(ux, 0, uz)) * Box(9.0, 3.3, 7.4)
        return glass + lcd + pcb + comps + rec

    def usb_plug(self):
        p = self.p
        (mx, mz), (ux, uz) = self.usb_mouth()
        yc = self.y(self.d_pcb_front + p.pcb_t / 2)
        pl = Plane(origin=(mx, yc, mz), x_dir=(uz, 0, -ux), z_dir=(ux, 0, uz))
        body = pl * Box(p.usb_plug_w, p.usb_plug_t, p.usb_plug_out, align=(Align.CENTER, Align.CENTER, Align.MIN))
        r_c = math.hypot(mx, mz) + p.usb_plug_out / 2
        r_c = min(r_c, self.r_pass - 2.2)
        cable = y_cyl(ux * r_c, uz * r_c, yc + p.usb_plug_t / 2 - 0.5, self.y(self.d_p2 + p.p2_t + 2), 4.0)
        return body + cable

    # -- carriers ------------------------------------------------------------------
    def post_xz(self):
        q = self.p.posts
        return [(q[i], self.p.pivot_z + q[i + 1]) for i in range(0, len(q), 2)]

    def carrier_front(self):
        p = self.p
        y0, y1 = self.y(self.d_p1), self.y(self.d_p1 + p.p1_t)
        r_out = self.r_pass
        # outline: hull of what P1 has to reach (standoffs, twist-lock legs, pin, posts),
        # so the bottom of the body stays free for the base LEDs and speaker
        g = self.lock_geom()
        r_leg = (g["r_leg_in"] + g["r_leg_out"]) / 2
        cb_d, cb_h = self.counterbore()
        pts = []
        for sx, sz in self.board_standoffs():
            pts += circle_pts(sx, sz, p.standoff_slot + cb_d / 2 + 1.2, 24)
        for a in p.lock_angles:
            pts += circle_pts(r_leg * math.cos(math.radians(a)), r_leg * math.sin(math.radians(a)), p.leg_w / 2 + 1.0, 24)
        for px, pz in [*self.post_xz(), *self.pivots.values()]:
            pts += circle_pts(px, pz, p.post_d / 2 + 1.5, 24)
        sk = Polygon(*hull2(pts), align=None) & Circle(r_out)
        (mx, mz), (ux, uz) = self.usb_mouth()
        ang = math.degrees(math.atan2(uz, ux))
        sk = sk - rect_at(ux * r_out, uz * r_out, 2 * (r_out - math.hypot(mx, mz) + 3), 34, ang)
        spk = self.board_xz(21.0, -5.0)
        sa = math.degrees(math.atan2(spk[1], spk[0]))
        sk = sk - rect_at(math.cos(math.radians(sa)) * r_out, math.sin(math.radians(sa)) * r_out, 10, 12, sa)
        for ang_m in self.magnet_list():  # room for the back shell's magnet pads to slide past
            a = math.radians(ang_m)
            sk = sk - rect_at(math.cos(a) * r_out, math.sin(a) * r_out, 2 * (r_out - self.magnet_pad_r_in() + 0.6),
                              p.magnet_d + 3.6, ang_m)
        r_hook_in = self.snap_radii()[2]
        for ang_s in p.snap_angles:  # room for the snap hooks and their flex, all through the twist
            for k in range(5):
                a_deg = ang_s + p.lock_twist_deg * k / 4
                a = math.radians(a_deg)
                sk = sk - rect_at(math.cos(a) * r_out, math.sin(a) * r_out, 2 * (r_out - r_hook_in + 1.2), p.snap_w + 2.0, a_deg)
        def standoff_slots(d):
            out = None
            for sx, sz in self.board_standoffs():
                r = math.hypot(sx, sz)
                s_ = rect_at(sx, sz, 2 * p.standoff_slot, d, math.degrees(math.atan2(sz, sx)))
                for s in (-1, 1):
                    s_ = s_ + circle_at(sx + s * p.standoff_slot * sx / r, sz + s * p.standoff_slot * sz / r, d)
                out = s_ if out is None else out + s_
            return out

        sk = sk - standoff_slots(p.screw_clear_d)
        lx, lz = self.pivots["L"]
        sk = sk - circle_at(lx, lz, 2.4)
        plate = slab(sk, y0, y1) + self.lock_legs()
        plate = plate - slab(standoff_slots(cb_d), y1 - cb_h, y1 + 0.1)
        if p.p1_t - cb_h < 0.7:
            self.notes.append(f"P1 leaves {p.p1_t - cb_h:.2f} mm under its counterbores; raise p1_t")
        rx, rz = self.pivots["R"]
        y_p2 = self.y(self.d_p2)
        y_gear0, y_gear1 = self.y(self.d_gear), self.y(self.d_gear + p.gear_t)
        if p.bearing:
            bore, _, _ = p.bearing_size
            plate = plate + y_cyl(rx, rz, y1 - 0.1, y_gear0, p.bearing_collar_d)
            plate = plate + y_cyl(rx, rz, y1 - 0.1, y_gear1 + 0.3, bore + p.bearing_pin_fit)
        else:
            plate = plate + y_cyl(rx, rz, y1 - 0.1, y_gear1 + 0.5, p.pin_d)
        for px, pz in self.post_xz():
            plate = plate + (y_cyl(px, pz, y1 - 0.1, y_p2, p.post_d) - y_cyl(px, pz, y1 + 0.5, y_p2 + 0.1, p.screw_pilot_d))
        return self._keep_out_of_speaker(plate, "carrier_front")

    def counterbore(self):
        """P1's standoff screw counterbores: a washer under the head, the head below P1's back face."""
        p = self.p
        return p.washer[0] + 0.3, p.screw_head[1] + p.washer[1] + 0.1

    def motor_centre(self):
        lx, lz = self.pivots["L"]
        a = math.radians(self.p.motor_dir_deg)
        return lx + self.p.x27_shaft_offset * math.cos(a), lz + self.p.x27_shaft_offset * math.sin(a)

    def motor_xz(self, along, across):
        """A point in the X27's own frame (along = shaft toward the housing centre) -> body x, z."""
        lx, lz = self.pivots["L"]
        a = math.radians(self.p.motor_dir_deg)
        ax, az = math.cos(a), math.sin(a)
        return lx + along * ax - across * az, lz + along * az + across * ax

    def x27_ear_xz(self):
        al, ac, _ = self.p.x27_ears
        return [self.motor_xz(al, s * ac) for s in (-1, 1)]

    def strap_post_xz(self):
        q = self.p.strap_posts
        return [self.motor_xz(q[0], q[1]), self.motor_xz(q[2], q[3])]

    def carrier_back(self):
        p = self.p
        y0, y1 = self.y(self.d_p2), self.y(self.d_p2 + p.p2_t)
        mcx, mcz = self.motor_centre()
        ms = p.x27_body_d / 2 + 0.15 + p.sleeve_wall
        pts = circle_pts(mcx, mcz, ms)
        for px, pz in [*self.post_xz(), *self.strap_post_xz()]:
            pts += circle_pts(px, pz, p.post_d / 2 + 1.5, 24)
        dx, dz = p.drv_pos
        w, h, _ = p.drv_size
        pts += [(dx - w / 2, dz - h / 2), (dx + w / 2, dz - h / 2), (dx + w / 2, dz + h / 2), (dx - w / 2, dz + h / 2)]
        sk = Polygon(*hull2(pts), align=None)
        lx, lz = self.pivots["L"]
        sk = sk - circle_at(lx, lz, 4.3)
        for px, pz in self.post_xz():
            sk = sk - circle_at(px, pz, p.screw_clear_d)
        sk = sk - self.hook_room()
        plate = slab(sk, y0, y1)
        # sleeve around the housing, notched for the two mounting ears so they key it
        r_in = p.x27_body_d / 2 + 0.15
        sleeve = (y_cyl(mcx, mcz, y1 - 0.1, y1 + p.sleeve_h, 2 * (r_in + p.sleeve_wall))
                  - y_cyl(mcx, mcz, y1 - 0.2, y1 + p.sleeve_h + 0.1, 2 * r_in))
        # strap posts, fused into the sleeve: the strap clamps the ears down onto the plate.
        # (Fusing them to the sleeve first, then the plate, keeps OCC's booleans happy.)
        yb = self.y(self.d_motor_back)
        for px, pz in self.strap_post_xz():
            sleeve = sleeve + y_cyl(px, pz, y1 - 0.1, yb, p.strap_post_d)
        ear_r = p.x27_ears[2]
        for ex, ez in self.x27_ear_xz():
            sleeve = sleeve - y_cyl(ex, ez, y1 - 0.2, y1 + p.sleeve_h + 0.1, 2 * (ear_r + 0.3))
        plate = plate + sleeve
        for px, pz in self.strap_post_xz():
            plate = plate - y_cyl(px, pz, yb - 5.0, yb + 0.1, p.screw_pilot_d)
        if p.port:
            plate = plate - self.port_envelope()
        return self._keep_out_of_speaker(plate & Sphere(self.r_pass), "carrier_back")

    def _keep_out_of_speaker(self, part, name):
        """Trim a body-frame part out of the speaker's room, noting how much went."""
        if self.p.speaker_mode != "bottom":
            return part
        keep = Rot(X=self.p.face_tilt_deg) * self.speaker_keepout()
        if not boxes_meet(part.bounding_box(), keep.bounding_box()):
            return part
        trimmed = part - keep
        lost = part.volume - trimmed.volume
        if lost > 0.05:
            self.notes.append(f"{name}: trimmed {lost:.1f} mm3 to clear the speaker and its clamp")
        return trimmed

    def motor_strap(self):
        """Two straps (printed as one part with two pieces), one per ear: the ear's rear peg
        through one end, a screw into the motor plate's post through the other. The ears are
        clamped between straps and plate."""
        p = self.p
        yb = self.y(self.d_motor_back)
        out = None
        al, ac, _ = p.x27_ears
        # the ear order matches strap_post_xz: the +across ear first
        for (ex, ez), (px, pz) in zip([self.motor_xz(al, ac), self.motor_xz(al, -ac)], self.strap_post_xz()):
            pts = circle_pts(ex, ez, p.strap_w / 2, 24) + circle_pts(px, pz, p.strap_post_d / 2, 24)
            tab = slab(Polygon(*hull2(pts), align=None), yb, yb + p.strap_t)
            tab = tab - y_cyl(px, pz, yb - 1, yb + p.strap_t + 1, p.screw_clear_d)
            tab = tab - y_cyl(ex, ez, yb - 1, yb + p.strap_t + 1, p.x27_peg_d + 0.25)
            out = tab if out is None else out + tab
        return self._keep_out_of_speaker(out, "motor_strap")

    # -- gears and arms ---------------------------------------------------------------
    def gear(self, side):
        p = self.p
        px, pz = self.pivots[side]
        y0 = self.y(self.d_gear)
        g = involute_gear(p.gear_module, p.gear_teeth, p.gear_backlash, tip_trim=p.gear_tip_trim,
                          root_extra=p.gear_root_extra)
        if side == "R" and p.gear_teeth % 2 == 0:
            g = Rot(0, 0, 180 / p.gear_teeth) * g
        g = Pos(px, pz) * g
        rest = self.rest_angle(side)
        a = math.radians(rest)
        L = self.stub_len
        stub = rect_at(px + math.cos(a) * L / 2, pz + math.sin(a) * L / 2, L, p.stub_w, rest)
        stub = stub + circle_at(px + math.cos(a) * L, pz + math.sin(a) * L, p.stub_w) - rect_at(
            px + math.cos(a) * (L + p.stub_w / 2), pz + math.sin(a) * (L + p.stub_w / 2), p.stub_w, p.stub_w + 2, rest)
        sk = g + stub
        if p.cw_r > 0:
            ca = a + math.pi
            sk = sk + circle_at(px + p.cw_r * math.cos(ca), pz + p.cw_r * math.sin(ca), p.cw_d)
        if side == "L":
            bore = p.x27_bore_d
        elif p.bearing:
            bore = p.bearing_size[1] + p.bearing_fit
        else:
            bore = p.pin_d + p.pin_clear
        sk = sk - circle_at(px, pz, bore)
        part = slab(sk, y0, y0 + p.gear_t)
        if side == "L":  # the brass pinion's hole, open to the back face
            if p.pinion_hole_d > 0:
                hole = circle_at(px, pz, p.pinion_hole_d)
            else:
                r = p.pinion_pocket_af / math.sqrt(3)
                hole = Polygon(*[(px + r * math.cos(math.radians(60 * k)), pz + r * math.sin(math.radians(60 * k)))
                                 for k in range(6)], align=None)
            part = part - slab(hole, y0 + p.gear_t - p.pinion[1] - 0.1, y0 + p.gear_t + 0.1)
        # arm socket in the stub end (flush with the stub's back face so the arm prints flat)
        sx, sz = px + math.cos(a) * (L - p.socket_len / 2), pz + math.sin(a) * (L - p.socket_len / 2)
        sock = slab(rect_at(sx, sz, p.socket_len + 0.02, p.socket_w, rest), y0 + p.gear_t - p.socket_t, y0 + p.gear_t + 0.1)
        return part - sock

    def arm(self, side):
        p = self.p
        px, pz = self.pivots[side]
        rest = self.rest_angle(side)
        a = math.radians(rest)
        y_back = self.y(self.d_gear + p.gear_t)
        y_front = y_back - p.arm_t
        curve = p.arm_curve_deg
        body = slab(arm_outline(px, pz, rest, self.stub_len, p.arm_len, p.arm_root_w, p.arm_tip_w, curve), y_front, y_back)
        tl = p.socket_len - 0.3
        tx, tz = px + math.cos(a) * (self.stub_len - tl / 2), pz + math.sin(a) * (self.stub_len - tl / 2)
        tw = p.socket_w - 2 * p.tongue_fit
        y_tongue = y_back - p.socket_t + p.tongue_fit
        tongue = slab(rect_at(tx, tz, tl + 0.02, tw, rest), y_tongue, y_back)
        if p.tongue_rib > 0:
            # a crush rib along each side, stopping short of the tip so the tongue starts in
            # straight; the socket's walls shave them down to a press fit
            rl = tl - 1.2
            rx, rz = px + math.cos(a) * (self.stub_len - rl / 2), pz + math.sin(a) * (self.stub_len - rl / 2)
            nx, nz = -math.sin(a), math.cos(a)
            ym = (y_tongue + y_back) / 2
            for s in (-1, 1):
                off = s * (tw / 2 + p.tongue_rib / 2 - 0.15)
                tongue = tongue + slab(rect_at(rx + nx * off, rz + nz * off, rl, p.tongue_rib + 0.3, rest), ym - 0.45, ym + 0.45)
        return body + tongue

    # -- other bought parts -----------------------------------------------------------
    def x27(self):
        """Housing, its two mounting ears (with rear pegs), the four rear pins, collar and shaft."""
        p = self.p
        mcx, mcz = self.motor_centre()
        lx, lz = self.pivots["L"]
        yf, yb = self.y(self.d_motor), self.y(self.d_motor_back)
        body = y_cyl(mcx, mcz, yf, yb, p.x27_body_d)
        for ex, ez in self.x27_ear_xz():
            body = body + y_cyl(ex, ez, yf, yb, 2 * p.x27_ears[2])
            body = body + y_cyl(ex, ez, yb - 0.01, yb + p.x27_rear_h, p.x27_peg_d)
        a1, a2, ac = p.x27_pins
        for along in (a1, a2):
            for s in (-1, 1):
                px, pz = self.motor_xz(along, s * ac)
                body = body + y_cyl(px, pz, yb - 0.01, yb + p.x27_rear_h, 1.2)  # pin + solder
        collar = y_cyl(lx, lz, yf - p.x27_collar_h, yf, 2.0)
        shaft = y_cyl(lx, lz, self.y(self.shaft_tip_depth), yf - p.x27_collar_h + 0.01, 1.0)
        return body + collar + shaft

    def pinion(self):
        p = self.p
        lx, lz = self.pivots["L"]
        back = self.d_gear + p.gear_t
        return y_cyl(lx, lz, self.y(back - p.pinion[1]), self.y(back), p.pinion[0])

    # -- the panel-mount socket, in its own frame ----------------------------------------
    def sock_pad_h(self):
        """How far the socket's board stands in from the back wall's inside: enough plastic
        under it for the screws to bite and still leave sock_floor between them and the outside."""
        p = self.p
        need = (p.sock_screw_len - p.sock_board[2]) + p.sock_tip_room + p.sock_floor
        return max(need - p.wall, 0.0)

    def sock_axes(self):
        """(origin, u, v, inward): origin is the middle of the receptacle's mouth, on the
        board's front face. u runs along the board's length, inward points into the shell."""
        o, ax_u, n = self.port_frame()
        origin = o - n * (self.p.wall + self.sock_pad_h())
        return origin, ax_u, n.cross(ax_u), -n

    def sock_box(self, u0, u1, v0, v1, i0, i1):
        origin, u, v, inward = self.sock_axes()
        pl = Plane(origin=origin, x_dir=u, z_dir=inward)  # local y = inward x u = -v
        return pl * Pos((u0 + u1) / 2, -(v0 + v1) / 2, (i0 + i1) / 2) * Box(u1 - u0, v1 - v0, i1 - i0)

    def sock_hole_u(self):
        return (-self.p.sock_hole_pitch / 2, self.p.sock_hole_pitch / 2)

    def sock_hole(self, u, i0, i1, d):
        """A cylinder square to the board at u along its length, from i0 to i1 (inward)."""
        origin, ax_u, ax_v, inward = self.sock_axes()
        c = origin + ax_u * u + inward * i0
        return cyl_along((c.X, c.Y, c.Z), (inward.X, inward.Y, inward.Z), i1 - i0, d)

    def sock_pad(self):
        """The block on the back wall's inside that the board sits on. It also walls in the
        plug pocket, which is cut into it from outside."""
        p = self.p
        length, height, _ = p.sock_board
        hu = max(length, p.plug_recess[0]) / 2 + p.sock_pad_margin
        hv = max(height, p.plug_recess[1]) / 2 + p.sock_pad_margin
        return self.sock_box(-hu, hu, -hv, hv, -(self.sock_pad_h() + p.wall + 0.5), 0.0)

    def sock_pilots(self):
        """Blind pilot holes for the two screws, from the pad's face toward the outside."""
        p = self.p
        depth = p.sock_screw_len - p.sock_board[2] + p.sock_tip_room
        out = None
        for u in self.sock_hole_u():
            hole = self.sock_hole(u, -depth, 0.1, p.screw_pilot_d)
            out = hole if out is None else out + hole
        return out

    def sock_screw_names(self):
        return [f"screw_m2x{self.p.sock_screw_len:g}_port_{i}" for i in (1, 2)]

    def sock_driver_paths(self, length=45.0, d=4.0):
        """A screwdriver's shaft standing on each socket screw's head."""
        p = self.p
        start = p.sock_board[2] + p.screw_head[1] + 0.2
        return [self.sock_hole(u, start, start + length, d) for u in self.sock_hole_u()]

    # -- the back button, in its own frame -----------------------------------------------
    def btn_axes(self):
        """(origin, u, v, inward): origin is the middle of the switch's plunger face, on the back
        wall's inside. u runs to the right, v up, inward into the shell."""
        p = self.p
        n = self.back_n
        up = Vector(0, -n.Z, n.Y)
        right = Vector(1, 0, 0)
        origin = n * (self.back_dist - p.wall) + right * p.port_offset_x + up * (p.port_offset_z + p.button_up)
        return origin, right, up, Vector(-n.X, -n.Y, -n.Z)

    def btn_box(self, u0, u1, v0, v1, i0, i1):
        origin, u, _, inward = self.btn_axes()
        pl = Plane(origin=origin, x_dir=u, z_dir=inward)  # local y = inward x u = up
        return pl * Pos((u0 + u1) / 2, (v0 + v1) / 2, (i0 + i1) / 2) * Box(u1 - u0, v1 - v0, i1 - i0)

    def btn_cyl(self, u, v, i0, i1, d):
        origin, ax_u, ax_v, inward = self.btn_axes()
        c = origin + ax_u * u + ax_v * v + inward * i0
        return cyl_along((c.X, c.Y, c.Z), (inward.X, inward.Y, inward.Z), i1 - i0, d)

    def btn_boss_top(self):
        return self.p.button_body[2] - self.p.button_squeeze

    def btn_pad(self):
        """The pocket's walls and the two bosses, from inside the wall (the shell trims them to it)."""
        p = self.p
        w, h, _ = p.button_body
        c, t = p.button_pocket_clear, 1.0
        root = -(p.wall + 0.5)
        frame = (self.btn_box(-w / 2 - c - t, w / 2 + c + t, -h / 2 - c - t, h / 2 + c + t, root, p.button_pocket_h)
                 - self.btn_box(-w / 2 - c, w / 2 + c, -h / 2 - c, h / 2 + c, root - 1, p.button_pocket_h + 1))
        for s in (-1, 1):
            frame = frame + self.btn_cyl(s * p.button_boss_u, 0, root, self.btn_boss_top(), p.button_boss_d)
        return frame

    def btn_cuts(self):
        """The plunger's hole, the pocket (so nothing else fills it), and the bosses' pilot holes."""
        p = self.p
        w, h, d = p.button_body
        c = p.button_pocket_clear
        cut = self.btn_cyl(0, 0, -(p.wall + 2), 0.1, p.button_hole_d)
        cut = cut + self.btn_box(-w / 2 - c, w / 2 + c, -h / 2 - c, h / 2 + c, 0, d + 0.5)
        depth = p.button_screw_len - p.button_plate[1] + 0.4
        for s in (-1, 1):
            cut = cut + self.btn_cyl(s * p.button_boss_u, 0, self.btn_boss_top() - depth, self.btn_boss_top() + 0.1,
                                     p.screw_pilot_d)
        return cut

    def tact_switch(self):
        """Placeholder: body, plunger, and four legs in two rows, top and bottom."""
        p = self.p
        w, h, d = p.button_body
        rows, pitch, leg = p.button_legs
        sw = self.btn_box(-w / 2, w / 2, -h / 2, h / 2, 0, d)
        sw = sw + self.btn_cyl(0, 0, -p.button_plunger, 0.01, 3.5)
        for su in (-1, 1):
            for sv in (-1, 1):
                u, v = su * pitch / 2, sv * rows / 2
                sw = sw + self.btn_box(u - 0.35, u + 0.35, v - 0.25, v + 0.25, d - 0.5, d + leg)
                v0, v1 = sorted((sv * (h / 2 - 0.01), v + sv * 0.25))  # from the body's side out to the leg
                sw = sw + self.btn_box(u - 0.35, u + 0.35, v0, v1, d - 0.5, d)
        return sw

    def button_plate(self):
        """A strip across the switch's base between its leg rows, widening at each end round a screw."""
        p = self.p
        bw, bt = p.button_plate
        i0 = p.button_body[2]
        bu = p.button_boss_u
        plate = self.btn_box(-bu, bu, -bw / 2, bw / 2, i0, i0 + bt)
        for s in (-1, 1):
            plate = plate + self.btn_cyl(s * bu, 0, i0, i0 + bt, p.button_boss_d + 0.5)
            plate = plate - self.btn_cyl(s * bu, 0, i0 - 1, i0 + bt + 1, p.screw_clear_d)
        return plate

    def btn_screw_names(self):
        return [f"screw_m2x{self.p.button_screw_len:g}_button_{i}" for i in (1, 2)]

    def btn_driver_paths(self, length=45.0, d=4.0):
        p = self.p
        start = p.button_body[2] + p.button_plate[1] + p.screw_head[1] + 0.2
        return [self.btn_cyl(s * p.button_boss_u, 0, start, start + length, d) for s in (-1, 1)]

    # -- the PD board, in its own frame -------------------------------------------------
    def pd_axes(self):
        """(origin, u, v, inward): origin is the middle of the PCB's USB end, on its underside.
        The board's receptacle is centred on the back flat's opening."""
        p = self.p
        o, ax_u, n = self.port_frame()
        v = n.cross(ax_u)
        u0, u1, v0, v1, _, _ = p.pd_usbc
        end = o - n * (p.wall + 0.1)
        origin = end - ax_u * ((u0 + u1) / 2) - v * ((v0 + v1) / 2)
        return origin, ax_u, v, -n

    def pd_box(self, u0, u1, v0, v1, i0, i1):
        origin, u, v, inward = self.pd_axes()
        pl = Plane(origin=origin, x_dir=u, z_dir=inward)  # local y = inward x u = -v
        return pl * Pos((u0 + u1) / 2, -(v0 + v1) / 2, (i0 + i1) / 2) * Box(u1 - u0, v1 - v0, i1 - i0)

    def port_board(self):
        p = self.p
        if p.port == "socket":
            length, height, t = p.sock_board
            bw, bh, bd = p.sock_body
            board = self.sock_box(-length / 2, length / 2, -height / 2, height / 2, 0.0, t)
            for u in self.sock_hole_u():
                board = board - self.sock_hole(u, -1.0, t + 1.0, p.sock_hole_d)
            return board + self.sock_box(-bw / 2, bw / 2, -bh / 2, bh / 2, 0.0, t + bd)
        if p.port != "pd":
            o, ax_u, n = self.port_frame()
            w, l, t = p.fpc_size
            return Plane(origin=o - n * (p.wall + 0.3), x_dir=ax_u, z_dir=-n) * Box(
                w, t, l, align=(Align.CENTER, Align.CENTER, Align.MIN))
        pcb = p.pd_pcb
        board = self.pd_box(*pcb) + self.pd_box(*p.pd_usbc)
        board = board + self.pd_box(pcb[0], pcb[1], pcb[3] - 0.01, pcb[3] + p.pd_small_h, pcb[4], pcb[5])
        t = p.pd_tall
        for k in range(0, len(t), 6):
            board = board + self.pd_box(*t[k:k + 6])
        return board

    def port_envelope(self):
        """What the motor plate has to keep clear of: the port board plus clearance."""
        p = self.p
        if p.port == "socket":
            length, height, t = p.sock_board
            bw, bh, bd = p.sock_body
            c = 0.6
            heads = t + p.screw_head[1] + c
            return (self.sock_box(-length / 2 - c, length / 2 + c, -height / 2 - c, height / 2 + c, -0.5, heads)
                    + self.sock_box(-bw / 2 - 1.5, bw / 2 + 1.5, -bh / 2 - 1.5, bh / 2 + 1.5, 0.0,
                                    t + bd + p.sock_wire_room))
        if p.port != "pd":
            o, ax_u, n = self.port_frame()
            w, l, t = p.fpc_size
            return Plane(origin=o - n * (p.wall + 0.3), x_dir=ax_u, z_dir=-n) * Box(
                w + 1.2, t + 1.2, l + 5, align=(Align.CENTER, Align.CENTER, Align.MIN))
        u0, u1, _, _, _, i1 = p.pd_pcb
        top = max(p.pd_usbc[3], *p.pd_tall[3::6])
        return self.pd_box(u0 - 0.6, u1 + 0.6, -0.6, top + 0.6, -3, i1 + 0.6)

    def pd_clamp_i(self):
        """Inward position of the PD clamp plate's wall side: the receptacle's inner end."""
        return self.p.pd_usbc[5]

    def pd_post_uv(self):
        """(u, v) of the clamp's two posts: one under the PCB, one beside the receptacle."""
        p = self.p
        r = p.pd_post_d / 2
        return [(p.pd_post_u, p.pd_pcb[2] - p.pd_post_gap - r), (p.pd_post_u, p.pd_usbc[3] + p.pd_post_gap + r)]

    def pd_clamp(self):
        """A fork across the board at the receptacle's inner end. The slot between its tines
        passes the PCB and everything on it except the taller receptacle, so screwing it
        toward the back wall clamps the board there. The slot runs out of the fork's lower
        end, so nothing hangs below the board (the speaker is just under it)."""
        p = self.p
        c = p.pd_slot_clear
        u0, u1, v0, v1, _, _ = p.pd_pcb
        i0 = self.pd_clamp_i()
        i1 = i0 + p.pd_clamp_t
        (pu, va), (_, vb) = self.pd_post_uv()
        r = p.pd_post_d / 2
        plate = self.pd_box(min(pu - r - 1.2, p.pd_usbc[0]), u1 + c + 2.0, va - r - 1.0, vb + r + 1.0, i0, i1)
        plate = plate - self.pd_box(u0 - c - 10, u1 + c, v0 - c, v1 + p.pd_small_h + c, i0 - 1, i1 + 1)
        t = p.pd_tall
        for k in range(0, len(t), 6):
            tu0, tu1, _, tv1, _, _ = t[k:k + 6]
            plate = plate - self.pd_box(tu0 - c, tu1 + c, v0 - c, tv1 + c, i0 - 1, i1 + 1)
        for u, v in self.pd_post_uv():
            plate = plate - self.pd_hole(u, v, i0 - 1, i1 + 1, p.screw_clear_d)
        return plate

    def pd_hole(self, u, v, i0, i1, d):
        """A cylinder along the board's length at (u, v), from i0 to i1."""
        origin, ax_u, ax_v, inward = self.pd_axes()
        c = origin + ax_u * u + ax_v * v + inward * i0
        return cyl_along((c.X, c.Y, c.Z), (inward.X, inward.Y, inward.Z), i1 - i0, d)

    def pd_posts(self):
        """The clamp's two posts on the back wall's inside, from the wall to the clamp. They
        stop 0.15 short of it, so the screws pull the plate onto the receptacle."""
        p = self.p
        out = None
        for u, v in self.pd_post_uv():
            post = self.pd_hole(u, v, -p.wall - 0.5, self.pd_clamp_i() - 0.15, p.pd_post_d)
            post = post - self.pd_hole(u, v, 0.8, self.pd_clamp_i() + 0.1, p.screw_pilot_d)
            out = post if out is None else out + post
        return out

    def driver_board(self):
        p = self.p
        w, h, t = p.drv_size
        dx, dz = p.drv_pos
        y1 = self.y(self.d_p2 + p.p2_t)
        return Pos(dx, y1 + p.drv_standoff + t / 2, dz) * Box(w, t, h)

    # -- fasteners, magnets, bearing (named so the assembly lists every part) --------
    def _screw(self, x, z, y_head_back, length):
        """M2 pan-head screw pointing toward the face, head's back face at y_head_back."""
        hd, hh = self.p.screw_head
        head = y_cyl(x, z, y_head_back - hh, y_head_back, hd)
        shank = y_cyl(x, z, y_head_back - hh - length, y_head_back - hh + 0.01, 1.9)
        return head + shank

    def fasteners(self):
        """{name: (shape in body frame, parts it is meant to overlap)}"""
        p = self.p
        out = {}
        cb_d, cb_h = self.counterbore()
        y_cb_floor = self.y(self.d_p1 + p.p1_t - cb_h)
        wd, wt = p.washer
        for i, (sx, sz) in enumerate(self.board_standoffs(), 1):
            out[f"washer_m2_{i}"] = (y_cyl(sx, sz, y_cb_floor, y_cb_floor + wt, wd) - y_cyl(sx, sz, y_cb_floor - 1, y_cb_floor + 1, 2.2),
                                     {"carrier_front"})
            out[f"screw_m2x4_standoff_{i}"] = (self._screw(sx, sz, y_cb_floor + wt + p.screw_head[1], 4.0),
                                              {"carrier_front", "display_board", f"washer_m2_{i}"})
        y_p2_back = self.y(self.d_p2 + p.p2_t)
        for i, (x, z) in enumerate(self.post_xz(), 1):
            out[f"screw_m2x5_post_{i}"] = (self._screw(x, z, y_p2_back + p.screw_head[1], 5.0),
                                          {"carrier_back", "carrier_front"})
        y_strap_back = self.y(self.d_motor_back) + p.strap_t
        for i, (x, z) in enumerate(self.strap_post_xz(), 1):
            out[f"screw_m2x6_strap_{i}"] = (self._screw(x, z, y_strap_back + p.screw_head[1], 6.0),
                                           {"motor_strap", "carrier_back"})
        if p.port == "pd":
            origin, ax_u, ax_v, inward = self.pd_axes()
            i_head = self.pd_clamp_i() + p.pd_clamp_t
            for i, (u, v) in enumerate(self.pd_post_uv(), 1):
                c = origin + ax_u * u + ax_v * v + inward * i_head
                out_dir = Vector(-inward.X, -inward.Y, -inward.Z)
                head = cyl_along((c.X, c.Y, c.Z), (inward.X, inward.Y, inward.Z), p.screw_head[1], p.screw_head[0])
                shank = cyl_along((c.X, c.Y, c.Z), (out_dir.X, out_dir.Y, out_dir.Z), 6.0, 1.9)
                out[f"screw_m2x6_pd_{i}"] = (head + shank, {"pd_clamp", "back_shell"})
        if p.port == "socket":
            origin, ax_u, ax_v, inward = self.sock_axes()
            out_dir = Vector(-inward.X, -inward.Y, -inward.Z)
            for name, u in zip(self.sock_screw_names(), self.sock_hole_u()):
                c = origin + ax_u * u + inward * p.sock_board[2]  # under the head, on the board's back
                head = cyl_along((c.X, c.Y, c.Z), (inward.X, inward.Y, inward.Z), p.screw_head[1], p.screw_head[0])
                shank = cyl_along((c.X, c.Y, c.Z), (out_dir.X, out_dir.Y, out_dir.Z), p.sock_screw_len, 1.9)
                out[name] = (head + shank, {"port_board", "back_shell"})
        if p.button:
            origin, ax_u, ax_v, inward = self.btn_axes()
            out_dir = Vector(-inward.X, -inward.Y, -inward.Z)
            for name, s in zip(self.btn_screw_names(), (-1, 1)):
                c = origin + ax_u * (s * p.button_boss_u) + inward * (p.button_body[2] + p.button_plate[1])
                head = cyl_along((c.X, c.Y, c.Z), (inward.X, inward.Y, inward.Z), p.screw_head[1], p.screw_head[0])
                shank = cyl_along((c.X, c.Y, c.Z), (out_dir.X, out_dir.Y, out_dir.Z), p.button_screw_len, 1.9)
                out[name] = (head + shank, {"button_plate", "back_shell"})
        ys = self.y(self.d_split)
        rm = self.magnet_r()
        for i, ang in enumerate(self.magnet_list(), 1):
            x, z = rm * math.cos(math.radians(ang)), rm * math.sin(math.radians(ang))
            out[f"magnet_bezel_{i}"] = (y_cyl(x, z, ys - p.magnet_h, ys, p.magnet_d), {"bezel"})
            out[f"magnet_back_{i}"] = (y_cyl(x, z, ys, ys + p.magnet_h, p.magnet_d), {"back_shell"})
        if p.bearing:
            bore, od, w = p.bearing_size
            rx, rz = self.pivots["R"]
            y0 = self.y(self.d_gear)
            ring = y_cyl(rx, rz, y0, y0 + w, od) - y_cyl(rx, rz, y0 - 1, y0 + w + 1, bore)
            out["bearing_mr105zz"] = (ring, {"gear_right", "carrier_front"})
        return out

    def led_ring(self):
        p = self.p
        top = self.floor_z + p.bottom_wall
        return Pos(0, p.base_offset_y, top + p.led_ring_t / 2) * (
            Cylinder(p.led_ring_od / 2, p.led_ring_t) - Cylinder(p.led_ring_id / 2, p.led_ring_t + 1))

    def speaker_top(self):
        p = self.p
        return self.floor_z + p.bottom_wall + p.led_ring_t + p.speaker_lift + p.speaker_size[2]

    def speaker_rim_top(self):
        """Top of the speaker's frame at its rim, where the clamp's foam bears."""
        p = self.p
        rim = p.speaker_rim_h if p.speaker_magnet_d > 0 else p.speaker_size[2]
        return self.floor_z + p.bottom_wall + p.led_ring_t + p.speaker_lift + rim

    def clamp_z0(self):
        """Underside of the speaker clamp, and the top of its posts."""
        return self.speaker_rim_top() + self.p.clamp_foam_gap

    def clamp_post_xy(self):
        p = self.p
        return [(p.clamp_post_r * math.cos(math.radians(a)), p.base_offset_y + p.clamp_post_r * math.sin(math.radians(a)))
                for a in p.clamp_post_angles]

    def clamp_bore_r(self):
        p = self.p
        return p.speaker_magnet_d / 2 + p.clamp_magnet_clear if p.speaker_magnet_d > 0 else p.clamp_ring_r - 2.0

    def speaker_clamp_sketch(self, grow=0.0):
        """The clamp plate's outline (world XY): a ring round the speaker's magnet cup, an arc
        over the back-right of its frame, and a lug out to each post."""
        p = self.p
        oy = p.base_offset_y
        r_in = self.clamp_bore_r() - grow
        r_out = p.speaker_size[0] / 2 + 1.5
        a0, a1 = p.clamp_arc
        if a1 <= a0:
            a1 += 360
        sk = Pos(0, oy) * sector(0, 0, r_in, r_out + grow, a0 - grow * 4, a1 + grow * 4)
        sk = sk + (Pos(0, oy) * Circle(p.clamp_ring_r + grow) - Pos(0, oy) * Circle(r_in))
        half = p.clamp_post_d / 2 + 0.5 + grow
        for px, py in self.clamp_post_xy():
            a = math.degrees(math.atan2(py - oy, px))
            r0, r1 = p.clamp_ring_r, p.clamp_post_r
            mid = (r0 + r1) / 2
            sk = sk + Pos(math.cos(math.radians(a)) * mid, oy + math.sin(math.radians(a)) * mid) * Rot(0, 0, a) * Rectangle(
                r1 - r0, 2 * half)
            sk = sk + Pos(px, py) * Circle(half)
        return sk

    def speaker_clamp(self):
        """The clamp plate, screwed down into the three posts from above with countersunk
        M2 x 6s. It sits on the posts; the foam under it takes up the speaker's height."""
        p = self.p
        z0 = self.clamp_z0()
        plate = Pos(0, 0, z0) * extrude(self.speaker_clamp_sketch(), amount=p.clamp_t)
        hd = p.screw_head[0] + 0.2
        for px, py in self.clamp_post_xy():
            plate = plate - Pos(px, py, z0 + p.clamp_t / 2) * Cylinder(p.screw_clear_d / 2, p.clamp_t + 0.2)
            sink = (hd - p.screw_clear_d) / 2  # 90 degree countersink
            plate = plate - Pos(px, py, z0 + p.clamp_t - sink / 2 + 0.05) * Cone(p.screw_clear_d / 2, hd / 2, sink + 0.1)
        return plate

    def speaker_foam(self):
        """The gasket under the clamp, as squeezed: wherever the clamp is over the speaker's frame."""
        p = self.p
        oy = p.base_offset_y
        sk = self.speaker_clamp_sketch() & (Pos(0, oy) * Circle(p.speaker_size[0] / 2))
        return Pos(0, 0, self.speaker_rim_top()) * extrude(sk, amount=p.clamp_foam_gap)

    def speaker_keepout(self):
        """World-frame room the speaker and its clamp need, for the internals to keep out of."""
        p = self.p
        oy = p.base_offset_y
        r = p.speaker_size[0] / 2 + 0.4
        z0 = self.floor_z + p.bottom_wall + p.led_ring_t
        rim_top = self.speaker_rim_top()
        keep = Pos(0, oy, (z0 + rim_top + 0.4) / 2) * Cylinder(r, rim_top + 0.4 - z0)
        if p.speaker_magnet_d > 0:
            s_top = self.speaker_top()
            keep = keep + Pos(0, oy, (z0 + s_top + 0.4) / 2) * Cylinder(p.speaker_magnet_d / 2 + 0.4, s_top + 0.4 - z0)
        z1 = self.clamp_z0()
        return keep + Pos(0, 0, rim_top) * extrude(self.speaker_clamp_sketch(grow=0.4), amount=z1 - rim_top + p.clamp_t + 0.4)

    def speaker(self):
        p = self.p
        sx, sy, sh = p.speaker_size
        if p.speaker_round and p.speaker_magnet_d > 0 and p.speaker_mode == "bottom":
            # face down: the frame at the bottom, the magnet cup standing up from its middle
            z0 = self.floor_z + p.bottom_wall + p.led_ring_t + p.speaker_lift
            frame = Pos(0, p.base_offset_y, z0 + p.speaker_rim_h / 2) * Cylinder(sx / 2, p.speaker_rim_h)
            cup = Pos(0, p.base_offset_y, z0 + sh / 2) * Cylinder(p.speaker_magnet_d / 2, sh)
            return frame + cup
        shape = Cylinder(sx / 2, sh) if p.speaker_round else Box(sx, sy, sh)
        if p.speaker_mode == "bottom":
            z0 = self.floor_z + p.bottom_wall + p.led_ring_t + p.speaker_lift
            return Pos(0, p.base_offset_y, z0 + sh / 2) * Rot(Z=p.speaker_rot_deg) * shape
        if p.speaker_mode == "back":
            n = self.back_n
            up = Vector(0, -n.Z, n.Y)
            c = n * (self.back_dist - p.wall - 0.3 - sh / 2) + Vector(1, 0, 0) * p.speaker_back_pos[0] + up * p.speaker_back_pos[1]
            return self.to_world(Plane(origin=c, x_dir=(1, 0, 0), z_dir=n) * shape)
        return None

    # -- build ------------------------------------------------------------------------
    def build(self):
        tw = self.to_world
        bezel, back = self.shells()
        parts = {
            "bezel": bezel,
            "back_shell": back,
            "carrier_front": tw(self.carrier_front()),
            "carrier_back": tw(self.carrier_back()),
            "motor_strap": tw(self.motor_strap()),
            "gear_left": tw(self.gear("L")),
            "gear_right": tw(self.gear("R")),
            "arm_left": tw(self.arm("L")),
            "arm_right": tw(self.arm("R")),
        }
        p = self.p
        if p.port == "pd":
            parts["pd_clamp"] = tw(self.pd_clamp())
        if p.speaker_mode == "bottom":
            parts["speaker_clamp"] = self.speaker_clamp()
        if p.button:
            parts["button_plate"] = tw(self.button_plate())
        bought = {
            "display_board": tw(self.display_board()),
            "usb_plug_keepout": tw(self.usb_plug()),
            "x27": tw(self.x27()),
            "pinion_7t": tw(self.pinion()),
            "port_board": tw(self.port_board()),
            "vid6606_board": tw(self.driver_board()),
            "led_ring": self.led_ring(),
        }
        spk = self.speaker()
        if spk is not None:
            bought["speaker"] = spk
        if p.button:
            bought["tact_switch"] = tw(self.tact_switch())
        self.hosts = {"pinion_7t": {"x27", "gear_left"}}  # pressed onto the shaft, and into the gear
        for name, (shape, hosts) in self.fasteners().items():
            bought[name] = tw(shape)
            self.hosts[name] = hosts
        if p.speaker_mode == "bottom":  # countersunk screws down through the speaker clamp
            bought["speaker_foam"] = self.speaker_foam()
            self.hosts["speaker_foam"] = {"speaker_clamp", "speaker"}
            top = self.clamp_z0() + p.clamp_t
            hd = p.screw_head[0]
            sink = (hd - 2.0) / 2
            for i, (px, py) in enumerate(self.clamp_post_xy(), 1):
                screw = (Pos(px, py, top - sink / 2) * Cone(1.0, hd / 2, sink)
                         + Pos(px, py, top - 3.0) * Cylinder(0.95, 6.0))
                bought[f"screw_m2x6_speaker_{i}"] = screw
                self.hosts[f"screw_m2x6_speaker_{i}"] = {"back_shell", "speaker_clamp"}
        return parts, bought


# ----------------------------------------------------------------------------
# Checks
# ----------------------------------------------------------------------------


def mass_props(shape, density, axis_p, axis_d):
    props = GProp_GProps()
    for s in shape.solids():
        BRepGProp.VolumeProperties_s(s.wrapped, props)
    com = props.CentreOfMass()
    I = props.MomentOfInertia(gp_Ax1(gp_Pnt(*axis_p), gp_Dir(*axis_d)))
    rho = density / 1000.0
    return props.Mass() * rho, (com.X(), com.Y(), com.Z()), I * rho  # g, mm, g*mm^2


def torque_report(m: Sultana):
    p = m.p
    tilt = math.radians(p.face_tilt_deg)
    out = {}
    for side in ("L", "R"):
        px, pz = m.pivots[side]
        part = m.gear(side) + m.arm(side)
        yc = m.y(m.d_gear + p.gear_t / 2)
        mass, com, I = mass_props(part, p.pla_density, (px, yc, pz), (0, 1, 0))
        mx, mz = com[0] - px, com[2] - pz
        if p.cw_r > 0 and p.cw_insert_g > 0:
            ca = math.radians(m.rest_angle(side) + 180)
            mx = (mass * mx + p.cw_insert_g * p.cw_r * math.cos(ca)) / (mass + p.cw_insert_g)
            mz = (mass * mz + p.cw_insert_g * p.cw_r * math.sin(ca)) / (mass + p.cw_insert_g)
            I += p.cw_insert_g * p.cw_r**2
            mass += p.cw_insert_g
        rc = math.hypot(mx, mz)
        grav = mass * 9.81 * math.cos(tilt) * rc / 1000.0  # g * m/s^2 * mm -> mNm
        out[side] = {"mass_g": round(mass, 2), "com_from_pivot_mm": round(rc, 1),
                     "inertia_g_mm2": round(I), "gravity_worst_mNm": round(grav, 3)}
    alpha = math.radians(p.accel_limit_dps2)
    I_tot = (out["L"]["inertia_g_mm2"] + out["R"]["inertia_g_mm2"]) * 1e-9  # kg m^2
    inertial = I_tot * alpha * 1000  # mNm
    gl, gr = out["L"]["gravity_worst_mNm"], out["R"]["gravity_worst_mNm"]
    need = gl + (gr + inertial) / p.mesh_eff
    out["both"] = {
        "gravity_worst_mNm": round(gl + gr, 3),
        "inertia_at_accel_limit_mNm": round(inertial, 3),
        "needed_mNm": round(need, 3),
        "margin_vs_datasheet_min": round(p.tau_dyn_min / need, 2),
        "margin_vs_datasheet_typ": round(p.tau_dyn_typ / need, 2),
        "hold_margin": round(p.tau_hold / (gl + gr), 1),
        "note": f"X27 torque is specified at 200 deg/s; the fastest expression peaks at {p.speed_peak_dps:.0f} deg/s",
    }
    return out


def rotate_about(shape, m: Sultana, side, deg):
    px, pz = m.pivots[side]
    return shape.rotate(Axis((px, 0, pz), (0, -1, 0)), deg)


def fit_report(m: Sultana, parts, bought):
    """Interference between parts, over the arm travel, and while the back shell slides on."""
    hits = []
    allp = {**parts, **bought}
    # Pairs that touch by design. Keep this short: every pair here is a blind spot (the
    # X27's ears hitting the motor plate's sleeve hid behind ("x27", "carrier_back")).
    pairs_ok = {
        frozenset(x) for x in [
            ("carrier_front", "gear_right"), ("carrier_front", "carrier_back"),
            ("display_board", "usb_plug_keepout"), ("led_ring", "speaker"), ("gear_left", "gear_right"),
            ("gear_left", "arm_left"), ("gear_right", "arm_right"), ("bezel", "display_board"),
            ("bezel", "carrier_front"), ("carrier_front", "display_board"),
        ]
    }
    hosts = getattr(m, "hosts", {})
    names = list(allp)
    bbs = {k: v.bounding_box() for k, v in allp.items()}
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            if frozenset((a, b)) in pairs_ok or b in hosts.get(a, ()) or a in hosts.get(b, ()):
                continue
            if not boxes_meet(bbs[a], bbs[b]):
                continue
            v = overlap(allp[a], allp[b])
            if v > 0.3:
                hits.append(f"{a} x {b}: {v:.1f}")
    # bezel x display / carrier are touching by design; check they don't overlap much
    for a, b in [("bezel", "display_board"), ("bezel", "carrier_front")]:
        v = overlap(allp[a], allp[b])
        if v > 2.0:
            hits.append(f"{a} x {b}: {v:.1f}")

    # gears + arms over their travel (body frame, then to world)
    p = m.p
    sweep = []
    # rides with the gears: the pinion turns with the left gear, the bearing's outer race with the right
    fixed = {k: v for k, v in allp.items() if not k.startswith(("gear_", "arm_", "pinion"))}
    lo, hi = p.arm_travel_deg
    steps = max(2, int(math.ceil((hi - lo) / 5.0)))  # every ~5 deg: the ends alone miss things in between
    for side in ("L", "R"):
        moving = m.gear(side) + m.arm(side)
        if side == "L":
            moving = moving + m.pinion()
        hit_names = set()
        for k in range(steps + 1):
            off = lo + (hi - lo) * k / steps
            deg = off if side == "R" else -off
            moved = m.to_world(rotate_about(moving, m, side, deg))
            mb = moved.bounding_box()
            for b, sb in fixed.items():
                if b in hit_names or (side == "R" and b == "bearing_mr105zz") or not boxes_meet(mb, sb.bounding_box()):
                    continue
                if side == "L" and b == "x27":
                    v = overlap(moved, sb) - overlap(m.to_world(rotate_about(m.pinion(), m, side, deg)), sb)
                else:
                    v = overlap(moved, sb)
                if v > 0.3:
                    sweep.append(f"{side} at {off:+.0f} deg x {b}: {v:.1f}")
                    hit_names.add(b)

    # assembly: the back shell slides on along body -Y, starting behind. Only its
    # material inside the pass radius can meet the internals on the way in.
    # Everything fitted into the back shell on the bench comes along with it.
    tilt = m.p.face_tilt_deg
    inner_band = (Rot(X=tilt) * parts["back_shell"]) & (Rot(X=90) * Cylinder(m.r_pass + m.p.assembly_clear, BIG))
    riders = [k for k in allp if k in BACK_BENCH or k.startswith(BACK_BENCH_SCREWS)]
    internals = [k for k in allp if k not in riders and k not in ("bezel", "back_shell", "arm_left", "arm_right")]
    moving = Compound(children=list(inner_band.solids()) + [s for k in riders for s in (Rot(X=tilt) * allp[k]).solids()])
    inside = {k: Rot(X=tilt) * allp[k] for k in internals}
    assembly = set()
    t = 1.0
    while t < 50:
        moved = Pos(0, t, 0) * moving
        mb = moved.bounding_box()
        for k, s in inside.items():
            if k not in assembly and boxes_meet(mb, s.bounding_box()) and overlap(moved, s) > 0.3:
                assembly.add(k)
        t += 2.0
    assembly = sorted(assembly)
    # the snap hooks bend inward as they ride over the shell's blocks: they need that room too
    for ang in p.snap_angles:
        bent = m.bent_hook(ang)
        bb = bent.bounding_box()
        for k, s in inside.items():
            if boxes_meet(bb, s.bounding_box()) and overlap(bent, s) > 0.3:
                assembly.append(f"snap hook at {ang:.0f} deg, bent in, x {k}")
    return hits or "none", sweep or "clear", assembly or "clear", display_path(m, allp)


# What goes into the back shell on the bench, in order, before it slides on.
BACK_BENCH = ("led_ring", "speaker", "speaker_foam", "speaker_clamp", "port_board", "pd_clamp", "tact_switch",
              "button_plate")
BACK_BENCH_SCREWS = ("screw_m2x6_speaker", "screw_m2x6_pd", "screw_m2x4_port", "screw_m2x5_port",
                     "screw_m2x6_port", "magnet_back", "screw_m2x4_button", "screw_m2x5_button", "screw_m2x6_button")


def world_dir(m: Sultana, v):
    t = math.radians(-m.p.face_tilt_deg)
    return Vector(v.X, v.Y * math.cos(t) - v.Z * math.sin(t), v.Y * math.sin(t) + v.Z * math.cos(t))


def free_travel(shape, d, others, limit=6.0, step=0.1, tol=0.05):
    """How far `shape` moves along unit vector `d` before it meets any of `others`."""
    k = 1
    while k * step <= limit + 1e-9:
        moved = Pos(d.X * k * step, d.Y * k * step, d.Z * k * step) * shape
        mb = moved.bounding_box()
        if any(boxes_meet(mb, o.bounding_box()) and overlap(moved, o) > tol for o in others):
            return (k - 1) * step
        k += 1
    return None  # more than `limit`


def loading_report(m: Sultana, allp):
    """The back shell's bench work, in order: each part comes in along the way it goes in,
    against the shell and what's already in it. Then whether the speaker can move with its
    clamp on. Then, for the panel-mount socket, whether a
    screwdriver can reach its two screws in a straight line; for the PD board, how far it
    can move each way once its clamp is screwed down."""
    p = m.p
    out = []
    shell = allp["back_shell"]
    have = [shell]
    up = Vector(0, 0, 1)
    origin, ax_u, v, inward = m.pd_axes()
    w_in = world_dir(m, inward)
    out_n = Vector(-w_in.X, -w_in.Y, -w_in.Z)
    # (part, the way it travels to its seat, how far out it starts)
    moves = [("led_ring", -1 * up, 12.0), ("speaker", -1 * up, 12.0), ("speaker_clamp", -1 * up, 12.0)]
    if p.port == "pd":
        moves += [("port_board", out_n, 8.0), ("pd_clamp", out_n, 20.0)]
    elif p.port == "socket":
        moves += [("port_board", out_n, 25.0)]
    if p.button:
        moves += [("tact_switch", out_n, 12.0), ("button_plate", out_n, 15.0)]
    for name, d, dist in moves:
        if name not in allp:
            continue
        back = Vector(-d.X, -d.Y, -d.Z)  # walk it back out along its path
        shape = allp[name]
        if name == "speaker_clamp" and "speaker_foam" in allp:  # the gasket is stuck under it
            shape = Compound(children=[*shape.solids(), *allp["speaker_foam"].solids()])
        free = free_travel(shape, back, have, limit=dist, step=0.5)
        if free is not None:
            out.append(f"{name} meets something {free + 0.5:.1f} mm before its seat")
        have.append(shape)
    for k in [k for k in allp if k.startswith(("screw_m2x6_speaker", "screw_m2x6_pd"))]:
        have.append(allp[k])
    if "speaker" in allp and "speaker_clamp" in allp:
        # with its clamp on, the speaker shouldn't slide or lift (the first print's could)
        spk = allp["speaker"]
        others = [s for s in have if s is not spk]
        for label, d in (("+x", Vector(1, 0, 0)), ("-x", Vector(-1, 0, 0)), ("+y", Vector(0, 1, 0)),
                         ("-y", Vector(0, -1, 0)), ("up", up)):
            free = free_travel(spk, d, others, limit=2.0, step=0.1)
            if free is None or free > 0.6:
                out.append(f"speaker moves {'>2' if free is None else f'{free:.1f}'} mm {label} with its clamp on")
    fitted = {k: allp[k] for k in allp
              if k in ("back_shell", *BACK_BENCH) or k.startswith("screw_m2x6_speaker")}
    drives = []
    if p.port == "socket":
        drives += list(zip(m.sock_screw_names(), m.sock_driver_paths()))
    if p.button:
        drives += list(zip(m.btn_screw_names(), m.btn_driver_paths()))
    for name, path in drives:
        shaft = m.to_world(path)
        sb = shaft.bounding_box()
        blocked = [k for k, s in fitted.items() if boxes_meet(sb, s.bounding_box()) and overlap(shaft, s) > 0.05]
        if blocked:
            out.append(f"no straight screwdriver path to {name}: {', '.join(blocked)} in the way")
    if p.port == "pd" and "pd_clamp" in allp:
        board = allp["port_board"]
        others = [s for s in have if s is not board]
        w_u, w_v = world_dir(m, ax_u), world_dir(m, v)
        for label, d in (("inward", w_in), ("outward", out_n), ("+u", w_u), ("-u", -1 * w_u),
                         ("+v", w_v), ("-v", -1 * w_v)):
            free = free_travel(board, d, others, limit=2.0, step=0.05)
            if free is None or free > 0.4:
                out.append(f"port_board moves {'>2' if free is None else f'{free:.2f}'} mm {label} with its clamp on")
    return out or "clear"


def display_path(m: Sultana, allp):
    """The display module (board, plug, front carrier and its screws) goes into the
    bezel turned to the twist-lock's start angle, glass first from behind, then turns
    home. Check both against the bezel and its magnets."""
    p = m.p
    tilt = p.face_tilt_deg
    mod_names = [k for k in allp if k in ("display_board", "usb_plug_keepout", "carrier_front")
                 or k.startswith(("screw_m2x4_standoff", "washer_m2"))]
    module = Compound(children=[s for k in mod_names for s in (Rot(X=tilt) * allp[k]).solids()])
    fixed = Compound(children=[s for k in allp if k == "bezel" or k.startswith("magnet_bezel")
                               for s in (Rot(X=tilt) * allp[k]).solids()])
    axis = Axis((0, 0, 0), (0, -1, 0))
    hits = []
    start = module.rotate(axis, -p.lock_twist_deg)
    fb = fixed.bounding_box()
    t = 0.5
    while t < 30:
        moved = Pos(0, t, 0) * start
        if boxes_meet(moved.bounding_box(), fb):
            v = overlap(moved, fixed)
            if v > 0.5:
                hits.append(f"pushing in, {t:.1f} mm out: {v:.1f}")
        t += 1.0
    for k in range(6):
        ang = -p.lock_twist_deg * (1 - k / 5)
        v = overlap(module.rotate(axis, ang), fixed)
        if v > 0.5:
            hits.append(f"turning, {ang:+.0f} deg: {v:.1f}")
    return hits or "clear"


def arm_tip_above_table(m: Sultana):
    """The arms' lowest point at the bottom of their travel, above the table the feet stand on."""
    p = m.p
    lo = p.arm_travel_deg[0]
    table = m.floor_z - p.foot_h
    low = min(m.to_world(rotate_about(m.arm(side), m, side, lo if side == "R" else -lo)).bounding_box().min.Z
              for side in ("L", "R"))
    return round(low - table, 1)


def summary(m: Sultana, parts):
    p = m.p
    bb = parts["bezel"].bounding_box().add(parts["back_shell"].bounding_box())
    return {
        "sphere_d": p.sphere_d,
        "overall_mm": {"width": round(bb.size.X, 1), "depth": round(bb.size.Y, 1), "height": round(bb.size.Z, 1)},
        "flat_face_d": round(2 * m.face_r, 1),
        "window_d": p.face_window_d,
        "window_vs_body": round(p.face_window_d / p.sphere_d, 2),
        "depths_behind_face": {
            "pcb_front": round(m.d_pcb_front, 2), "split": round(m.d_split, 2), "carrier_front": round(m.d_p1, 2),
            "gears": round(m.d_gear, 2), "motor_plate": round(m.d_p2, 2), "motor_back": round(m.d_motor_back, 2),
            "back_flat": round(m.face_y + m.back_dist, 2),
        },
        "stub_len_from_pivot": round(m.stub_len, 1),
        "snap_strain_pct": round(100 * m.snap_strain(), 2),
        "arm_reach_from_pivot": round(m.stub_len + p.arm_len, 1),
        "arm_tip_above_table_at_lowest": arm_tip_above_table(m),
        "x27_shaft_in_gear_mm": round(m.shaft_engage, 2),
        "gear_mesh": m.gear_mesh(),
        **({"port": {
            "type": p.port,
            "mouth_behind_outside": round(p.wall + m.sock_pad_h(), 2),
            "plug_pocket": [*p.plug_recess, round(max(p.wall + m.sock_pad_h() - p.sock_skin, 0.0), 2)],
            "screw_thread_in_plastic": round(p.sock_screw_len - p.sock_board[2], 2),
            "plastic_beside_screw_hole": round(p.sock_hole_pitch / 2 - p.screw_pilot_d / 2 - p.plug_recess[0] / 2, 2),
        }} if p.port == "socket" else {"port": {"type": p.port}}),
    }


def check(p: Params, quick=False):
    m = Sultana(p)
    parts, bought = m.build()
    rep = {"summary": summary(m, parts), "torque": torque_report(m), "notes": m.notes}
    if not quick:
        hits, sweep, asm, disp = fit_report(m, parts, bought)
        rep["interference_mm3"] = hits
        rep["arm_travel"] = sweep
        rep["back_shell_slide_on"] = asm
        rep["display_module_in"] = disp
        rep["back_shell_loading"] = loading_report(m, {**parts, **bought})
    return m, parts, bought, rep


CHECKS = ("interference_mm3", "arm_travel", "back_shell_slide_on", "display_module_in", "back_shell_loading")


def is_clear(rep):
    return all(rep.get(k) in ("none", "clear") for k in CHECKS)


# ----------------------------------------------------------------------------
# CLI
# ----------------------------------------------------------------------------


def parse_overrides(p: Params, items):
    names = {f.name for f in fields(Params)}
    for item in items or []:
        k, _, v = item.partition("=")
        if k not in names:
            raise SystemExit(f"unknown parameter {k!r} (use --list)")
        cur = getattr(p, k)
        if isinstance(cur, bool):
            val = v.lower() in ("1", "true", "yes", "on")
        elif isinstance(cur, int):
            val = int(v)
        elif isinstance(cur, float):
            val = float(v)
        elif isinstance(cur, tuple):
            val = tuple(float(x) for x in v.split(","))
        else:
            val = v
        setattr(p, k, val)
    return p


def pinion_fit_test(p: Params):
    """A plate of round holes, each labelled with its diameter, as deep as the left gear's
    pinion hole. Print it flat like the gear and push the pinion into each hole in turn; the
    one that takes it with a firm press is pinion_hole_d. The holes go through, so a pin from
    the back pushes the pinion out again."""
    from build123d import Text
    lo, hi, step = p.pinion_test_holes
    sizes = [round(lo + step * i, 3) for i in range(int(round((hi - lo) / step)) + 1)]
    t = p.pinion[1] + 0.1  # the gear's hole depth
    pitch, margin, label_h = hi + 3.4, 3.0, 4.2
    w = pitch * len(sizes) + 2 * margin - (pitch - hi)
    h = hi + 2 * margin + label_h
    plate = Pos(w / 2, h / 2, t / 2) * Box(w, h, t)
    for i, d in enumerate(sizes):
        x = margin + hi / 2 + pitch * i
        y = h - margin - hi / 2
        plate = plate - Pos(x, y, t / 2) * Cylinder(d / 2, t + 1)
        label = Text(f"{d:.{max(1, len(str(step).split('.')[-1]))}f}", font_size=2.4)
        plate = plate - Pos(x, margin + label_h / 2 - 0.6, t - 0.4) * extrude(label, amount=1.0)
    return plate


def export_all(parts, bought, report, p, out: Path):
    out.mkdir(parents=True, exist_ok=True)
    for name, shape in parts.items():
        export_stl(shape, str(out / f"{name}.stl"), tolerance=0.02, angular_tolerance=0.1)
    export_stl(pinion_fit_test(p), str(out / "pinion_fit_test.stl"), tolerance=0.01, angular_tolerance=0.1)
    children = []
    for name, shape in {**parts, **bought}.items():
        solids = list(shape.solids())
        for i, s in enumerate(solids, 1):
            s.label = name if len(solids) == 1 else f"{name}_{i}"
        c = Compound(children=solids)
        c.label = name
        children.append(c)
    asm = Compound(children=children)
    asm.label = "sultana"
    export_step(asm, str(out / "sultana_assembly.step"))
    (out / "params.json").write_text(json.dumps(asdict(p), indent=2))
    (out / "report.json").write_text(json.dumps(report, indent=2))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--set", nargs="*", metavar="NAME=VALUE", help="override parameters")
    ap.add_argument("--out", default=str(HERE / "out"), help="export directory")
    ap.add_argument("--no-export", action="store_true")
    ap.add_argument("--quick", action="store_true", help="skip the (slow) interference checks")
    ap.add_argument("--render", action="store_true", help="write PNG previews to renders/")
    ap.add_argument("--min-sphere", action="store_true", help="find the smallest sphere_d with no collisions")
    ap.add_argument("--list", action="store_true", help="print all parameters and exit")
    args = ap.parse_args(argv)

    p = parse_overrides(Params(), args.set)
    if args.list:
        print(json.dumps(asdict(p), indent=2))
        return
    if args.min_sphere:
        lo, hi = 62.0, 90.0
        while hi - lo > 0.5:
            mid = round((lo + hi) / 2, 2)
            try:
                _, _, _, rep = check(replace(p, sphere_d=mid))
                ok = is_clear(rep)
            except SystemExit:
                ok = False
            print(f"sphere_d {mid}: {'fits' if ok else 'collides'}", flush=True)
            lo, hi = (lo, mid) if ok else (mid, hi)
        print(f"smallest sphere_d that fits: {hi}")
        p = replace(p, sphere_d=hi)

    m, parts, bought, report = check(p, quick=args.quick)
    print(json.dumps(report, indent=2))
    if not args.no_export:
        from viewer_export import export_viewer

        export_all(parts, bought, report, p, Path(args.out))
        export_viewer(m, parts, bought, report, HERE / "viewer" / "data")
        print(f"exported to {args.out} and viewer/data")
    if args.render:
        from render import render_all

        render_all(parts, bought, HERE / "renders")


if __name__ == "__main__":
    main(sys.argv[1:])
