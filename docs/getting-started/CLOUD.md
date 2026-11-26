# Sultana cloud: robots and agents on different networks

Normally everything is on one machine or one WiFi network: your agent's hooks
go to the bridge in the Sultana app, and a robot on the same network finds
that bridge by itself. Nothing here changes that, and none of it needs an
account.

Sultana cloud is for when they are apart: a robot at home showing an agent on
your work laptop, a robot on a network where it can't find your Mac, or an
agent running on a server. It is a bridge on the internet
(`https://sultanabridge.of.glass`, or [one you run](../../bridge-server/README.md#hosted-mode))
that agents publish to and robots follow.

## How it fits together

- You sign in to the **dashboard** at the hosted bridge's address and have one
  or more **buses**. A bus is one stream of agent events. A new account
  starts with one called Main.
- Things that publish to a bus: a Mac running the Sultana app (its own bridge
  relays this Mac's agents up), or another machine's agent.
- Things that follow a bus: robots, and the Sultana app's Dock robot.
- Everything that connects is a **device** with its own key, which you can
  take away in the dashboard. A key works for any bus in your account.

One robot follows one bus. Two agents on the same bus don't blend: the robot
shows whichever started a turn most recently. To keep agents apart, give each
a bus and a robot.

## Share this Mac's agents

1. In the Sultana app, open Settings ▸ Bridge ▸ Sultana cloud and click
   **Sign In…**. Your browser opens the dashboard with a code filled in.
2. Sign in to the dashboard if asked, name this Mac, pick a bus, and click
   **Add to my account**. The app carries on by itself within a few seconds.
3. Back in Settings, **Share this Mac's agents to** now names that bus, and a
   green line says it is sharing.

Your agents are set up exactly as before: their hooks still go to the bridge
on this Mac, which now also passes each event up.

**Include raw hook events** sends the agents' whole hook payloads up as well:
prompts, file contents, command output. Nothing uses them yet. Leave it off
unless you have something that does.

**Dock robot follows** chooses what the robot in your Dock shows: this Mac's
own bridge, or a bus, which may be carrying agents from somewhere else.

## Add a robot

1. Hold the robot's BOOT button while you plug it in, until its screen says
   CONFIG MODE.
2. Join the `robot-…` WiFi network it shows, and open the address under it
   in a browser (usually `http://192.168.4.1`).
3. Enter your WiFi network and password, choose **Sultana cloud**, and save.
4. The robot restarts, joins your WiFi, and shows a code.
5. In the dashboard, open Devices ▸ **Add a robot or a Mac**, enter the code,
   name the robot and pick the bus it should follow.

The robot collects its key within a few seconds and connects. It keeps the
key and the bus across restarts, on any WiFi network it knows.

From the robot's page in the dashboard you can change its display (face, text
or debug), turn its arm movement off, test the arm, set its face colours, and
move it to another bus. It switches at once.

To give a robot to someone else, or if you lose one, remove it under Devices:
its key stops working immediately. A removed robot shows a new code the next
time it starts.

Both robots can do this. A sultana-bot-v3 flashed before the cloud client
existed needs new firmware first, built with the 3 MB app partition scheme
([`robot/sultana-bot-v3/README.md`](../../robot/sultana-bot-v3/README.md#build-and-flash));
its WiFi settings survive the reflash.

## An agent on another machine

A machine without the Sultana app can publish to a bus in two ways. Either
way, first make it a key: Devices ▸ **Add a machine or tool** in the
dashboard. The key is shown once, with both setups ready to copy.

- **Run a bridge there that relays.** The agents on that machine are set up
  as for any local bridge, Claude Code's plugin included.
  ```bash
  BRIDGE_TOKEN="$(openssl rand -hex 24)" BRIDGE_UPSTREAM_KEY=sdk_... \
    node bridge-server/dist/index.js --upstream https://sultanabridge.of.glass --upstream-bus bus_...
  ```
- **Send hooks straight to the hosted bridge** with the
  [forwarders](../../bridge-server/forwarders/README.md#straight-to-a-hosted-bridge):
  set `BRIDGE_URL`, `BRIDGE_TOKEN` (the key) and `BRIDGE_BUS` where the
  forwarder runs. Simpler, with nothing to keep running. For Claude Code
  that means `claude-hook-forward.mjs` in place of the plugin, which only
  posts to this machine; it sends the text between tool calls itself.

Claude Code's cloud sessions aren't supported yet.

## What the hosted bridge sees

Agent events pass through it: the prompt, the agent's replies, and a short
summary of each tool call (a file name, a command). It relays them to
whatever follows the bus and stores none of it. File contents and command
output are only in raw hook events, which stay on your machine unless you
turn them on.

Any device key can read and send commands on every bus in your account, so
treat an account as one person's.

## When something is wrong

| What you see | What to do |
|---|---|
| The app says "didn't accept this Mac's key" | The Mac was removed in the dashboard. Sign out and in again. |
| The app says "That bus no longer exists" | Pick another bus under Share, or Dock robot follows. |
| The robot shows "Can't reach …" | It has WiFi but can't reach the hosted bridge. Check the network's internet access; it keeps trying. |
| The robot shows a code again after working | It was removed in the dashboard. Add it again with the new code. |
| The robot is online in the dashboard but shows nothing | Check it follows the bus your agent publishes to, and that the bus's page shows events arriving. |
| A robot's settings page says it isn't connected | Settings are stored on the robot, so they can only be changed while it is online. |
