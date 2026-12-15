"""Export the model for the assembly viewer (viewer/index.html).

Writes viewer/data/parts/<name>.stl for every part (printed, bought and
fasteners) and viewer/data/manifest.json with each part's label, colour and
group, the assembly steps, and the explode directions. The viewer folder is
then self-contained: serve it with any static server (`npx http-server .`).

A step is a list of moves. Each move takes some parts from an offset `from`
to an offset `to` (world mm, relative to the assembled position), so a part
can be put together with others on the bench and then moved home as a group.
"""

from __future__ import annotations

import json
import math
import time
from dataclasses import asdict
from pathlib import Path

from build123d import export_stl

LABELS = {
    "bezel": "Bezel",
    "back_shell": "Back shell",
    "carrier_front": "Front carrier (P1)",
    "carrier_back": "Motor plate (P2)",
    "motor_strap": "Ear straps (two pieces)",
    "pd_clamp": "PD board clamp (fork)",
    "speaker_clamp": "Speaker clamp",
    "speaker_foam": "Foam gasket under the speaker clamp (2 mm, squeezed)",
    "pinion_7t": "Brass pinion, 0.3 module, 7 teeth",
    "gear_left": "Left gear, on the X27 shaft",
    "gear_right": "Right gear, on the bearing",
    "arm_left": "Left arm",
    "arm_right": "Right arm",
    "display_board": "Waveshare ESP32-S3-Touch-LCD-1.85",
    "usb_plug_keepout": "Right-angle USB-C plug and cable",
    "x27": "X27.168 stepper",
    "port_board": "Adafruit HUSB238 PD board (ADA5991)",
    "vid6606_board": "VID6606 driver board",
    "led_ring": "WS2812B ring, 8 LEDs",
    "speaker": "Speaker (Adafruit 1890)",
    "bearing_mr105zz": "MR105ZZ bearing, 5×10×4",
    "tact_switch": "6×6 mm tactile switch, through-hole (GPIO13)",
    "button_plate": "Button plate",
}

COLOURS = {
    "bezel": "#ece8df",
    "back_shell": "#e2ddd2",
    "carrier_front": "#7fb3d5",
    "carrier_back": "#5d9cc9",
    "motor_strap": "#4a86b5",
    "pd_clamp": "#8e6cc0",
    "speaker_clamp": "#86a8c8",
    "speaker_foam": "#3d405b",
    "pinion_7t": "#c9a227",
    "gear_left": "#7ee0c3",
    "gear_right": "#6fd3b5",
    "arm_left": "#7ee0c3",
    "arm_right": "#7ee0c3",
    "display_board": "#1d3557",
    "usb_plug_keepout": "#e76f51",
    "x27": "#f4a261",
    "port_board": "#6a4c93",
    "vid6606_board": "#2a9d8f",
    "led_ring": "#e63946",
    "speaker": "#495057",
    "bearing_mr105zz": "#c0c6cc",
    "tact_switch": "#343a40",
    "button_plate": "#86a8c8",
}


def label_for(name: str) -> str:
    if name in LABELS:
        return LABELS[name]
    if name.startswith("screw_m2x4_standoff"):
        return f"M2×4 machine screw into a board standoff ({name[-1]})"
    if name.startswith("screw_m2x5_post"):
        return f"M2×5 self-tapping screw into a post ({name[-1]})"
    if name.startswith("washer_m2"):
        return f"M2 washer under a standoff screw ({name[-1]})"
    if name.startswith("screw_m2x6_strap"):
        return f"M2×6 self-tapping screw, ear strap ({name[-1]})"
    if name.startswith("screw_m2x6_pd"):
        return f"M2×6 self-tapping screw, PD clamp ({name[-1]})"
    if name.startswith("screw_m2x") and "_port_" in name:
        return f"M2×{name.split('x')[1].split('_')[0]} self-tapping screw, USB-C socket ({name[-1]})"
    if name.startswith("screw_m2x") and "_button_" in name:
        return f"M2×{name.split('x')[1].split('_')[0]} self-tapping screw, button plate ({name[-1]})"
    if name.startswith("screw_m2x6_speaker"):
        return f"M2×6 countersunk self-tapping screw, speaker clamp ({name[-1]})"
    if name.startswith("magnet_bezel"):
        return f"5×1.5 mm magnet in the bezel ({name[-1]})"
    if name.startswith("magnet_back"):
        return f"5×1.5 mm magnet in the back shell ({name[-1]})"
    return name


def colour_for(name: str) -> str:
    if name in COLOURS:
        return COLOURS[name]
    if name.startswith(("screw_", "washer_")):
        return "#9aa0a6"
    if name.startswith("magnet_"):
        return "#8d99ae"
    return "#cccccc"


def group_for(name: str, printed) -> str:
    if name in printed:
        return "printed"
    if name.startswith(("screw_", "washer_", "magnet_", "bearing_")):
        return "hardware"
    return "bought"


def _add(*vs):
    return tuple(sum(c) for c in zip(*vs))


def _mul(v, k):
    return tuple(c * k for c in v)


def steps_for(m, names):
    """The assembly sequence, in world coordinates."""
    t = math.radians(-m.p.face_tilt_deg)

    def world(v):
        x, y, z = v
        return (x, y * math.cos(t) - z * math.sin(t), y * math.sin(t) + z * math.cos(t))

    back = world((0, 1, 0))       # body +Y: from behind
    front = _mul(back, -1)
    up = (0.0, 0.0, 1.0)
    zero = (0.0, 0.0, 0.0)
    n = m.back_n
    inward = world((-n.X, -n.Y, -n.Z))  # away from the back flat, into the shell
    _, (ux, uz) = m.usb_mouth()
    usb_out = world((ux, 0, uz))

    def arm_dir(side):
        a = math.radians(m.rest_angle(side))
        return world((math.cos(a), 0, math.sin(a)))

    def pick(prefix):
        return [n for n in names if n.startswith(prefix)]

    port = m.p.port
    port_screws = [n for n in names if n.startswith("screw_m2x") and "_port_" in n]
    button_screws = [n for n in names if n.startswith("screw_m2x") and "_button_" in n]

    twist_axis = list(world((0, -1, 0)))  # turning about it is counter-clockwise from the front
    twist = m.p.lock_twist_deg

    def mv(parts, frm, to=zero, rot=None):
        out = {"parts": [p for p in parts if p in names], "from": list(frm), "to": list(to)}
        if rot is not None:
            out.update({"rot_from": rot[0], "rot_to": rot[1], "axis": twist_axis})
        return out

    board_bench = _mul(back, 70)
    motor_bench = _mul(back, 75)
    shell_bench = _mul(back, 135)
    shell_parts = ["back_shell", *pick("magnet_back"), "led_ring", "speaker", "speaker_clamp", "speaker_foam",
                   *pick("screw_m2x6_speaker"), "port_board", "pd_clamp", *pick("screw_m2x6_pd"), *port_screws,
                   "tact_switch", "button_plate", *button_screws]
    motor_parts = ["carrier_back", "x27", "pinion_7t", "motor_strap", *pick("screw_m2x6_strap"),
                   "vid6606_board", "gear_left"]
    module = ["display_board", "usb_plug_keepout", "carrier_front", *pick("washer_m2"), *pick("screw_m2x4_standoff")]

    def at(base, *offs):
        return _add(base, *offs)
    unlocked = (-twist, -twist)

    steps = [
        {
            "title": "Bezel and magnets" if pick("magnet_bezel") else "Bezel",
            "text": ("Press the two magnets into the pockets at the bottom of the bezel, flush with the seam. "
                     "Note their polarity: the back shell's pair has to attract them.") if pick("magnet_bezel") else
                    "Lay the bezel face down. The three slots in its back edge are where the display module's "
                    "legs go in.",
            "moves": [mv(["bezel"], zero), mv(pick("magnet_bezel"), _mul(back, 25))],
        },
        {
            "title": "USB-C plug into the board",
            "text": "Plug the right-angle USB-C plug into the display board first. Once the board is in the bezel "
                    "there's no room to get it in.",
            "moves": [mv(["display_board"], board_bench, board_bench, unlocked),
                      mv(["usb_plug_keepout"], _add(board_bench, _mul(usb_out, 25)), board_bench, unlocked)],
        },
        {
            "title": "Front carrier onto the board",
            "text": "Lay the front carrier on the board's three brass standoffs and fix it with M2×4 machine screws, "
                    "an M2 washer under each head. The holes are slots, to take up error in the standoff positions, "
                    "and the heads sit in counterbores below the gears. The board and carrier are now one module.",
            "moves": [mv(["carrier_front"], _add(board_bench, _mul(back, 35)), board_bench, unlocked),
                      mv(pick("washer_m2"), _add(board_bench, _mul(back, 18)), board_bench, unlocked),
                      mv(pick("screw_m2x4_standoff"), _add(board_bench, _mul(back, 25)), board_bench, unlocked)],
        },
        {
            "title": "Display module in, then turn",
            "text": f"Line the carrier's three legs up with the slots in the bezel's back edge and push the module "
                    f"in, glass first. Then turn it {twist:.0f}° clockwise, looking from behind, until it stops: the "
                    "lugs ride up a ramp in the groove and pull the glass down onto the face lip.",
            "moves": [mv(module, board_bench, zero, unlocked), mv(module, zero, zero, (-twist, 0.0))],
        },
        {
            "title": "Right gear on its bearing",
            "text": "Press the bearing into the right gear, then push the gear onto the front carrier's pin. "
                    "The pin's shoulder touches only the bearing's inner race."
                    if "bearing_mr105zz" in names else
                    "Push the right gear onto the front carrier's pin.",
            "moves": [mv(["gear_right"], _mul(back, 45), _mul(back, 45)),
                      mv(["bearing_mr105zz"], _mul(back, 65), _mul(back, 45)),
                      mv(["gear_right", "bearing_mr105zz"], _mul(back, 45))],
        },
        {
            "title": "Motor plate, on the bench",
            "text": "Push the X27 into the motor plate's sleeve, its two ears in the notches, then put a strap over "
                    "each ear's rear peg and screw it to its post (M2×6). Wire the X27 to the VID6606 board and stick "
                    "that on with foam tape. Press the brass pinion into the left gear's hole from its back face "
                    "until flush, with a 0.9 mm drill bit through both to keep it square. Power the X27 and drive it "
                    "into its end stop. Put a drop of retaining compound (Loctite 603 or 638) or thin CA on the shaft "
                    "and press the gear on with its stub pointing where home should be, until it's 0.4 mm short of "
                    "the collar at the shaft's root (a slotted business card as a spacer). The shaft's end carries "
                    "on through the gear into a hole in the front carrier.",
            "moves": [mv(["carrier_back"], motor_bench, motor_bench),
                      mv(["x27"], _add(motor_bench, _mul(back, 30)), motor_bench),
                      mv(["motor_strap"], _add(motor_bench, _mul(back, 22)), motor_bench),
                      mv(pick("screw_m2x6_strap"), _add(motor_bench, _mul(back, 30)), motor_bench),
                      mv(["vid6606_board"], _add(motor_bench, _mul(back, 35)), motor_bench),
                      mv(["gear_left"], _add(motor_bench, _mul(front, 30)), _add(motor_bench, _mul(front, 30))),
                      mv(["pinion_7t"], _add(motor_bench, _mul(front, 18)), _add(motor_bench, _mul(front, 30))),
                      mv(["gear_left", "pinion_7t"], _add(motor_bench, _mul(front, 30)), motor_bench)],
        },
        {
            "title": "Motor plate onto the posts",
            "text": "Slide the plate onto the three posts so the left gear meshes with the right gear at the same "
                    "angle, and screw it down with three M2×5 self-tappers.",
            "moves": [mv(motor_parts, motor_bench), mv(pick("screw_m2x5_post"), _mul(back, 25))],
        },
        {
            "title": "Back shell, on the bench",
            "text": ("Magnets into the back shell's pads. " if pick("magnet_back") else "") +
                    "Drop the LED ring onto the floor inside its low wall, LEDs down, and the speaker face down on "
                    "the ring. Stick 2 mm adhesive foam under the clamp, lay it over the speaker with its ring round "
                    "the magnet, and screw it into the three posts with countersunk M2×6s: the foam squeezes to "
                    "about 1.2 mm and holds the speaker down. " + (
                        f"Solder the wires to the USB-C socket first. Lay it mouth down on the pad inside the back "
                        f"wall, over the opening, and screw it down through its two holes with M2×{m.p.sock_screw_len:g} "
                        "self-tappers, straight in from the shell's open side. " + (
                            "Solder a wire to each of two diagonally opposite legs of the tactile switch (a "
                            "diagonal pair always switches, whichever legs are joined inside). Push it plunger "
                            "first into the pocket above the socket with its legs at the top and bottom, and "
                            f"screw the plate across its back with two M2×{m.p.button_screw_len:g} self-tappers: "
                            "the plate runs between the two rows of legs. " if m.p.button else "") +
                        "Then wire across: the socket's 5 V "
                        "and GND to the capacitor, the VID6606, the LED ring (through the diode) and the USB-C "
                        "plug; its D+ and D- to the plug; LED data to GPIO12; the speaker to J10" +
                        ("; the switch between test pad TP2 (GPIO13) and GND" if m.p.button else "") +
                        ". Press the wires into the clips on the shell's inner wall so they stay against it."
                        if port == "socket" else
                        "Put the PD board's "
                        "USB-C receptacle into the opening in the back, slide the fork down the board until it stops "
                        "on the receptacle, and screw it to the two posts beside the receptacle (M2×6). Then wire "
                        "across: PD board 5 V and GND to the capacitor, the VID6606, the LED ring (through the diode) "
                        "and the USB-C plug; its D+ and D- to the plug; LED data to GPIO12; the speaker to J10."),
            "moves": [mv(["back_shell"], shell_bench, shell_bench),
                      mv(pick("magnet_back"), at(shell_bench, _mul(front, 25)), shell_bench),
                      mv(["led_ring"], at(shell_bench, _mul(front, 50), _mul(up, 10)), at(shell_bench, _mul(up, 10))),
                      mv(["led_ring"], at(shell_bench, _mul(up, 10)), shell_bench),
                      mv(["speaker"], at(shell_bench, _mul(front, 50), _mul(up, 12)), at(shell_bench, _mul(up, 12))),
                      mv(["speaker"], at(shell_bench, _mul(up, 12)), shell_bench),
                      mv(["speaker_clamp", "speaker_foam"], at(shell_bench, _mul(front, 45), _mul(up, 15)), at(shell_bench, _mul(up, 15))),
                      mv(["speaker_clamp", "speaker_foam"], at(shell_bench, _mul(up, 15)), shell_bench),
                      mv(pick("screw_m2x6_speaker"), at(shell_bench, _mul(up, 18)), shell_bench),
                      *([mv(["port_board"], at(shell_bench, _mul(inward, 45)), shell_bench),
                         mv(port_screws, at(shell_bench, _mul(inward, 50)), shell_bench),
                         mv(["tact_switch"], at(shell_bench, _mul(inward, 25)), shell_bench),
                         mv(["button_plate"], at(shell_bench, _mul(inward, 35)), shell_bench),
                         mv(button_screws, at(shell_bench, _mul(inward, 42)), shell_bench)]
                        if port == "socket" else
                        [mv(["port_board"], at(shell_bench, _mul(front, 40), _mul(inward, 8)), at(shell_bench, _mul(inward, 8))),
                         mv(["port_board"], at(shell_bench, _mul(inward, 8)), shell_bench),
                         mv(["pd_clamp"], at(shell_bench, _mul(inward, 28)), shell_bench),
                         mv(pick("screw_m2x6_pd"), at(shell_bench, _mul(inward, 30)), shell_bench)])],
        },
        {
            "title": "Slide the back shell on",
            "text": "Bring it straight on from behind until the three catches click; the clips keep the wires against "
                    "the wall, so tuck in only what's left. "
                    "The lip at the seam locates it. To open it, pull it "
                    "straight back firmly.",
            "moves": [mv(shell_parts, shell_bench)],
        },
        {
            "title": "Arms in",
            "text": "Push each arm through its slot into its gear stub, straight along the arm: the ribs on its "
                    "tongue make it a press fit. The catches hold the shell, so the arms carry no load and swing "
                    "clear of the slot edges.",
            "moves": [mv(["arm_left"], _mul(arm_dir("L"), 30)), mv(["arm_right"], _mul(arm_dir("R"), 30))],
        },
    ]
    # where the camera looks from (direction from the parts toward the camera)
    from_behind = list(world((0.65, 1.0, 0.75)))
    from_front = list(world((-0.7, -1.0, 0.45)))
    into_shell = list(world((1.0, -0.9, 0.8)))  # into the back shell's open side
    for i, s in enumerate(steps):
        s["moves"] = [mv_ for mv_ in s["moves"] if mv_["parts"]]
        s["view"] = from_front if i == len(steps) - 1 else from_behind
    shell_step = next(s for s in steps if s["title"] == "Back shell, on the bench")
    shell_step["view"] = into_shell
    shell_step["focus"] = "step"  # frame just this step's parts
    return steps


def explode_for(steps, names):
    """Each move a part makes contributes its direction, scaled by how late the step is."""
    out = {n: [0.0, 0.0, 0.0] for n in names}
    for i, s in enumerate(steps):
        for mv_ in s["moves"]:
            d = [f - t for f, t in zip(mv_["from"], mv_["to"])]
            length = math.sqrt(sum(c * c for c in d))
            if length < 1e-6:
                continue
            k = (10 + 3 * i) / length
            for n in mv_["parts"]:
                out[n] = [o + c * k for o, c in zip(out[n], d)]
    return out


def export_viewer(m, parts, bought, report, vdir: Path):
    pdir = vdir / "parts"
    pdir.mkdir(parents=True, exist_ok=True)
    for old in pdir.glob("*.stl"):
        old.unlink()
    allp = {**parts, **bought}
    names = list(allp)
    for name, shape in allp.items():
        export_stl(shape, str(pdir / f"{name}.stl"), tolerance=0.04, angular_tolerance=0.2)
    steps = steps_for(m, names)
    labels = {"port_board": {"socket": "Panel-mount USB-C socket", "fpc": "USB-C extension socket"}.get(m.p.port)}
    placed = {n for s in steps for mv_ in s["moves"] for n in mv_["parts"]}
    manifest = {
        "generated": time.strftime("%Y-%m-%d %H:%M:%S"),
        "units": "mm",
        "up": [0, 0, 1],
        "parts": [{"name": n, "label": labels.get(n) or label_for(n), "group": group_for(n, parts), "colour": colour_for(n),
                   "file": f"parts/{n}.stl"} for n in names],
        "unplaced": sorted(set(names) - placed),
        "steps": steps,
        "explode": explode_for(steps, names),
        "report": report,
        "params": asdict(m.p),
    }
    (vdir / "manifest.json").write_text(json.dumps(manifest, indent=1))
    return vdir
