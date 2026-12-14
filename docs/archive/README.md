# Archive

Plans and design notes whose work is finished, superseded or dropped. They're
kept for the reasoning behind decisions, not as a description of the code:
each starts with a note on what happened to it. What's still open from them is
in [`../ROADMAP.md`](../ROADMAP.md).

| Document | What it was | Status (2026-11-26) |
|---|---|---|
| [`cloud-bridge/`](cloud-bridge/PLAN.md) | The hosted bridge with accounts and buses, so a robot needn't be on the agent's network: [PLAN](cloud-bridge/PLAN.md), and the [setup and test checklist](cloud-bridge/SETUP_AND_TESTING.md) from before its first deployment | Built and deployed as `bridge-server/` and `sultanabridge.of.glass` |
| [`face-presets/`](face-presets/PLAN.md) | Face data as presets: stored with an account on the hosted bridge, downloaded by devices, edited on the bridge's site, with the old `face-editor/` app retired | Built (2026-12-14); its §6 records each step. The hosted bridge not yet deployed with the Face Editor. Current docs: [`FACE_PRESETS.md`](../FACE_PRESETS.md) |
| [`SULTANA_PLAN.md`](SULTANA_PLAN.md) | Shipping Sultana as a Claude Code plugin plus a Mac app with the bridge inside | Done, apart from Developer ID signing and notarisation |
| [`mac-app/`](mac-app/README.md) | Discovery and plan for the Mac app: [README](mac-app/README.md) (brief), [PLAN](mac-app/PLAN.md), [BRIDGE](mac-app/BRIDGE.md), [ENGINE](mac-app/ENGINE.md), [MACOS](mac-app/MACOS.md) | Built as `sultana-app/macos/`; ENGINE §2's event rules moved to `docs/firmware/EVENT_RULES.md` |
| [`DYNAMIC_EMOTION_AND_VERB_ARRAYS.md`](DYNAMIC_EMOTION_AND_VERB_ARRAYS.md) | Making the emotion and verb lists editable instead of hard-coded | Mostly built (the face editor adds and removes them); slug-based behaviour mapping still open |
| [`NEW_BLEND_IMPLEMENTATION_PLAN.md`](NEW_BLEND_IMPLEMENTATION_PLAN.md) | Barycentric blending of emotion faces over valence/arousal | Built, then changed (point anchors, verb timelines) |
| [`NEW_FACEPARAM_PLAN.md`](NEW_FACEPARAM_PLAN.md) | The open/arc eye and mouth shape model | Built |
| [`ART_COLLABORATION.md`](ART_COLLABORATION.md) | Letting an artist draw face designs as SVG | Never built |
