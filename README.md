# LOCKSTEP — Ragdoll Arena

**Pose in secret. Collide in public.**

LOCKSTEP is a browser-based multiplayer fighting game built around physics ragdolls. Each round has two halves:

1. **Plan (15 s, private).** Every player poses their own fighter: arms and legs with IK handles, joints, hip height (crouch or jump), a lunge target and a facing direction. Opponents' moves from the *previous* round loop as translucent replay ghosts, so you can study them. Your current plan is never sent anywhere until the timer ends.
2. **Resolve (simultaneous).** All plans lock in at the same moment. The host's physics world drives every ragdoll toward its target pose with joint motors, and physics decides the result.

You are eliminated when your **head or torso touches the floor**, or when you are **knocked out of the ring**. The last fighter standing wins. If the last fighters go down together, the higher score wins; equal scores are a draw.

> **Status:** the client and Worker typecheck cleanly, practice matches run in the browser, and the local Worker + D1 start and migrate. Physics was tuned with a headless bot-vs-bot simulation. Online play across several real browsers has not been tested yet. See [Known risks](#known-risks).

> **Seeing a white screen?** Don't open `index.html` directly (double-clicking it, or a "Live Server" extension). The game is TypeScript and only runs through Vite: run `npm run dev` and open http://localhost:5173.

---

## Features

| Area | What is implemented |
|---|---|
| Ragdolls | 16 rigid bodies per fighter (boxes plus a sphere head) joined by 15 Rapier joints: ball joints, plus hinges at the elbows and knees. Each fighter has black joint balls, a face texture and an optional hat. No self-collision. |
| Muscles | PD joint motors drive each joint toward the planned pose. Strength scales with the fighting style. Balance assist fades out once a fighter is knocked over, so a downed fighter can't stand back up by magic. |
| Pose editor | Mouse-first controls: drag hand/ankle handles (two-bone IK with joint limits), drag body parts to rotate joints, drag the hip handle to crouch or charge a jump, drag the floor disc to lunge, and drag the arrow to set facing. Also: presets 1–9, mirror, turn, face nearest opponent, undo, reset, and an FK preview ghost. |
| Turn loop | intro → planning (15 s) → locking → resolution (1.7–4.5 s, ends early once bodies settle) → … up to 20 rounds |
| Skip vote | Space toggles your vote and the HUD shows `SKIP VOTES: x/y`. When every connected human has voted, planning ends at once. Bots never block a skip. Votes reset every round. |
| Combat | A hit counts when a hand/forearm (punch) or foot/shin (kick) makes real contact above the style's speed threshold. Knockback follows the contact direction and the closing speed. Head hits score ×1.5, and a KO within 3 s of a hit gives +25 credit. Per-limb and per-pair cooldowns stop one contact from scoring repeatedly. |
| Eliminations | Head or torso floor contact held for 8 physics steps, or a ring-out held for 6 steps. Eliminations within 12 steps of each other count as simultaneous. |
| Bots | Four personalities (puncher, kicker, defender, wildcard) at three difficulties. Bots plan with the same `PlannedAction` and IK as humans and read only public physical state. |
| Matchmaking | Duel (2) and Free-for-all (4). A room waits 5 s for humans, then fills the empty slots with bots. Empty rooms never start. |
| Networking | A star of WebRTC DataChannels around a peer host. The host runs the authoritative physics in a Web Worker and sends 30 Hz binary snapshots. Clients interpolate 110 ms behind. Sequence numbers and epochs reject stale data. |
| Resilience | Signaling reconnects automatically. A dropped player is replaced by a bot. If the host drops, the room elects a new host, which resumes from the last snapshot, and the match continues. |
| Progression | D1-backed profiles, coins, an inventory and loadouts. Purchases are atomic and validated on the server. Rewards are computed by the server from cross-checked match reports and are paid at most once per match. |
| Customization | 7 fighting styles, 12 faces, 10 hats and 9 color schemes, all from one data-driven catalog |
| Presentation | 3 arenas, a pulsing danger ring, a camera that keeps every fighter in frame, hit sparks and floating points, synthesized Web Audio sound (no asset files), and an animated HUD |

---

## Project layout

```
lockstep/
├─ index.html                 # canvas + UI layers
├─ src/
│  ├─ main.ts                 # entry
│  ├─ shared/                 # code shared by client, host and Worker (no three.js)
│  │  ├─ constants.ts         # timings, rules, rewards, limits
│  │  ├─ catalog.ts           # data-driven styles & cosmetics
│  │  ├─ protocol.ts          # signaling + peer message types
│  │  ├─ types.ts, rng.ts, botFill.ts
│  ├─ pose/                   # skeleton definition, poses, FK, analytic IK
│  ├─ physics/                # Rapier world, ragdoll builder, muscle/balance controller, tuning
│  ├─ game/
│  │  ├─ rules.ts             # outcome decision (last standing / simultaneous / draw)
│  │  ├─ snapshot.ts          # binary snapshot codec
│  │  ├─ host/                # MatchHost (authoritative), Combat, Elimination, worker + bridge
│  │  └─ client/              # MatchClient, snapshot interpolation, replay recorder
│  ├─ bots/BotBrain.ts        # bot planning
│  ├─ editor/PoseEditor.ts    # private planning UI (mouse + IK)
│  ├─ render/                 # Renderer, RagdollView, ArenaView, camera, effects, faces, hats
│  ├─ arenas/arenas.ts        # arena definitions (add maps here)
│  ├─ audio/Sfx.ts            # Web Audio synth
│  ├─ net/                    # REST api, signaling socket, WebRTC links, online/practice sessions
│  └─ ui/                     # App router, screens, HUD, CSS
├─ worker/src/                # Cloudflare Worker
│  ├─ index.ts                # API router + static assets
│  ├─ matchmaker.ts           # Matchmaker Durable Object (one per mode)
│  ├─ room.ts                 # MatchRoom Durable Object (lobby, signaling, host election, rewards)
│  ├─ db.ts                   # D1 profile/shop/reward logic
│  └─ ice.ts                  # STUN/TURN config from env/secrets
├─ migrations/0001_init.sql   # D1 schema
├─ wrangler.toml
└─ .dev.vars.example
```

### Who does what

| Cloudflare (Worker + Durable Objects + D1) | Peer-to-peer (WebRTC) |
|---|---|
| Profiles, coins, inventory, purchases | Locked-in actions, client → host |
| Matchmaking and lobby state | Authoritative physics snapshots, host → clients |
| Bot fill after 5 s | Match state: phase, timers, scores, skip votes |
| WebRTC offer/answer/ICE relay | Hit, bump and elimination events |
| Host election and migration | Ping/RTT |
| Cross-checking results and paying rewards | |

### Privacy of plans

- The pose editor only changes local state. Nothing is sent while you edit.
- When planning ends, the host broadcasts `lock`. Only then does each client send its single finalized `action`.
- Skip votes are just a boolean per player.
- Replays come from public physics snapshots of the previous round, never from planning data.

---

## Running locally

Requirements: **Node.js 20+** and npm. No Cloudflare account is needed for local development; Wrangler emulates Workers, Durable Objects and D1.

```bash
npm install
cp .dev.vars.example .dev.vars      # optional: only needed to test TURN
npm run db:migrate:local            # creates the local D1 tables
npm run dev                         # Vite on :5173 + wrangler dev on :8787
```

Open **http://localhost:5173**. Vite proxies `/api` (including the lobby WebSocket) to the Worker.

- **Practice vs bots** works even if the Worker isn't running. The game falls back to offline mode with a guest profile and no coins.
- Run `npm run typecheck` to check the client and the Worker.
- **Windows:** keep the project in a short path such as `C:\lockstep`. In a deeply nested folder, Wrangler's local SQLite file path gets too long and `db:migrate:local` or `dev` fails with `SQLITE_CANTOPEN`.

### Testing multiplayer in several tabs

Each browser profile keeps one player identity in `localStorage`. To act as different players in one browser, add `?profile=<label>`:

```
http://localhost:5173/?profile=a
http://localhost:5173/?profile=b
http://localhost:5173/?profile=c
http://localhost:5173/?profile=d
```

Suggested checks:

1. **Duel, 2 humans:** choose Duel in tabs `a` and `b` and click *Play online* within 5 s. Both land in the same room; the first tab to join hosts.
2. **FFA, 4 humans:** the same with four tabs and Free-for-all.
3. **Bot fill:** start a match in one tab only. After 5 s the room fills with bots and the lobby shows a countdown.
4. **Private posing:** while you pose in tab `a`, tab `b` shows only `a`'s replay ghost from the previous round, never the live edit. You can confirm in DevTools: no `action` message leaves a tab before `lock`.
5. **Replays:** from round 2, the opponents' previous round loops as ghosts. Press R or use the scrubber.
6. **Skip votes:** press Space in every human tab. The count goes to `x/x` and resolution starts at once. Press again to withdraw your vote.
7. **Combat, scoring, eliminations:** use preset 4 (Jab R) or 7 (Kick R), aim with the floor disc, and lock in. Points appear at the impact.
8. **Simultaneous elimination:** two fighters lunging off the edge together → decided on points, or a draw when tied.
9. **Disconnects:** close a non-host tab mid-match. Its fighter is taken over by a bot, and the HUD shows "BOT CONTROL". Close the host tab: within a few seconds another tab becomes host and shows "MATCH RECOVERED".
10. **Persistence:** win online, reload, and your coins are still there. Buy an item, reload, and it is still owned and equipped.

Background tabs keep simulating because the host physics runs in a Web Worker. Rendering in hidden tabs is still throttled by the browser.

---

## Cloudflare setup and deployment

1. **Log in:** `npx wrangler login`
2. **Create the D1 database:**
   ```bash
   npx wrangler d1 create lockstep-db
   ```
   Copy the printed `database_id` into `wrangler.toml`.
3. **Apply migrations:** `npm run db:migrate:remote`
4. **Configure TURN (recommended).** STUN alone fails behind symmetric NATs. Pick one option:
   - **Cloudflare Realtime TURN:** create a TURN key in the dashboard (Realtime → TURN), then:
     ```bash
     npx wrangler secret put TURN_KEY_ID
     npx wrangler secret put TURN_KEY_API_TOKEN
     ```
     The Worker mints short-lived credentials per request at `GET /api/ice`.
   - **Any other TURN provider:**
     ```bash
     npx wrangler secret put TURN_URLS        # e.g. turn:turn.example.com:3478,turns:turn.example.com:5349
     npx wrangler secret put TURN_USERNAME
     npx wrangler secret put TURN_CREDENTIAL
     ```

   TURN credentials never appear in frontend code. Only signed-in players can fetch them from `/api/ice`.
5. **Deploy:** `npm run deploy` builds the client into `dist/`, then deploys the Worker, Durable Objects and static assets together.

**GitHub Actions:**
- `.github/workflows/ci.yml` typechecks, builds and dry-runs the Worker bundle on every push.
- `.github/workflows/deploy.yml` is a manual deploy. It needs the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets.

---

## Controls (planning phase)

| Input | Action |
|---|---|
| Drag cyan hand/ankle handles | Move the limb with IK (hold Shift to move in depth) |
| Drag the white hip handle | Down: crouch (feet stay planted). Up: charge a jump |
| Drag the floor disc | Lunge target (max 1.3 m) |
| Drag the arrow | Facing |
| Drag the head, chest or limbs | Rotate that joint directly |
| 1–9 | Pose presets (stance, guard, jabs, double, kicks, uppercut, brace) |
| Q / E | Turn |
| F | Face the nearest opponent |
| M | Mirror the pose |
| P | Preview the movement |
| X | Reset |
| Ctrl+Z | Undo |
| Space | Vote to skip planning |
| R | Play/pause the opponents' replay |
| Right-drag / wheel | Orbit / zoom the camera |

---

## Extending

- **New fighting style or cosmetic:** add an entry to `src/shared/catalog.ts`.
  - Styles are stat multipliers (`StyleStats`).
  - Faces and hats name a drawing recipe in `src/render/faces.ts` or `src/render/hats.ts`.
  - The shop, server validation and physics pick new entries up automatically.
- **New arena:** add an `ArenaDef` in `src/arenas/arenas.ts` with its shape, size, spawn radius, theme and supported modes.
- **Tuning:**
  - `src/physics/tuning.ts` controls muscle, balance, movement, jump and knockback feel.
  - `src/shared/constants.ts` controls timings, scoring, elimination grace periods and rewards.

## Security model and limitations

This is a **casual, peer-hosted** game, not a cheat-proof competitive server.

- The host browser is authoritative for physics, so a modified host could cheat inside its own match.
- Coins can never be granted by a client:
  - Clients only send a match report.
  - The MatchRoom collects reports from every connected human and takes the majority, preferring the host's report on a tie.
  - It validates the shape of the report and enforces a minimum match length (20 s).
  - It computes rewards itself from fixed rules.
  - It pays each player once per match id; the D1 primary key enforces this.
- In a match with one human and bots, the room has to trust that human's report. Rewards are modest and capped for that reason.
- Purchases are atomic D1 batches. The coin debit only succeeds when the player can afford the item and doesn't already own it.
- Profiles are identified by a random 40-character bearer token. Only its SHA-256 hash is stored.

## Known risks

- **Physics feel:** muscles, balance assist and knockback live in `src/physics/tuning.ts`. Fighters stay up through their own punches, kicks and jumps, but collisions while lunging into an opponent can still tangle both fighters and knock them down. That is partly by design.
- **Online play** has not been tested across separate browsers or networks. Behind strict NATs it needs a TURN server (see `.dev.vars.example`).
- **Wrangler config:** `run_worker_first = ["/api/*"]` needs Wrangler 4.20 or later.
- **D1:** the purchase and reward batches rely on `changes()` inside a batch.
- **Minor:** a host migration during the first planning phase shows a "round 0" banner.
