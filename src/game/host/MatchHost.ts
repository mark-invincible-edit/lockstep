// The authoritative match simulation, run by exactly one peer (the host) inside a
// Web Worker. It owns the Rapier world and the phase machine:
//
//   waiting -> intro -> [planning -> locking -> resolution]* -> ended
//
// Planning is private: the host never receives a player's pose until it requests the
// lock-in, and it broadcasts nothing about anybody's plan. During resolution it steps
// physics at a fixed 120 Hz, streams 30 Hz snapshots, detects hits and eliminations
// and decides the outcome. It talks to the outside world only through HostIO.

import { Vector3 } from 'three';
import { getArena, spawnPoints } from '../../arenas/arenas';
import { BotBrain, fighterView, type WorldView } from '../../bots/BotBrain';
import { initPhysics, PhysicsWorld } from '../../physics/PhysicsWorld';
import { Ragdoll } from '../../physics/Ragdoll';
import { RagdollController } from '../../physics/RagdollController';
import { computeFK, readPartPos } from '../../pose/fk';
import { defaultAction, holdAction, makeQuatArray, poseToLocalQuats, sanitizeAction, yawOf, yawQuat, defaultPose } from '../../pose/pose';
import { P, PLAYER_FLOATS } from '../../pose/skeleton';
import type { ArenaDef } from '../../arenas/arenas';
import { getStyleStats, type StyleStats } from '../../shared/catalog';
import { PHYSICS, RULES, TIMING } from '../../shared/constants';
import { safeParse, type ClientMsg, type HostMsg, type HitEvent } from '../../shared/protocol';
import { mulberry32, type Rng } from '../../shared/rng';
import type {
  ElimReason,
  MatchPlayer,
  MatchResult,
  MatchSetup,
  Phase,
  PlannedAction,
  PublicMatchState,
} from '../../shared/types';
import { decideOutcome } from '../rules';
import { encodeSnapshot } from '../snapshot';
import { CombatSystem } from './Combat';
import { EliminationTracker } from './Elimination';

export interface HostIO {
  /** to: a sessionId or '*' for everyone (the local player included). */
  send(to: string, data: string | ArrayBuffer, reliable: boolean): void;
  log(msg: string): void;
  /** Called once when the match ends (for the room report). */
  ended?(result: MatchResult): void;
  started?(): void;
}

/** What a newly elected host needs to continue a match after host migration. */
export interface ResumeData {
  state: PublicMatchState;
  /** Last known body transforms (n * 112 floats), or null to respawn everybody. */
  transforms: Float32Array | null;
  /** Session that left (its slot becomes bot controlled). */
  departedSessionId: string | null;
  elapsedMs: number;
}

interface HostPlayer {
  slot: number;
  info: MatchPlayer;
  style: StyleStats;
  ragdoll: Ragdoll | null;
  controller: RagdollController | null;
  alive: boolean;
  score: number;
  elimReason: ElimReason | null;
  elimStep: number;
  connected: boolean;
  helloed: boolean;
  botControlled: boolean;
  brain: BotBrain | null;
  pending: PlannedAction | null;
  lastAction: PlannedAction;
  vote: boolean;
  lastHit: { by: number; atMs: number } | null;
  /** Final transforms of a removed (eliminated) ragdoll, still drawn by clients. */
  frozen: Float32Array;
}

const _p = new Vector3();

export class MatchHost {
  static async create(setup: MatchSetup, io: HostIO, resume: ResumeData | null): Promise<MatchHost> {
    await initPhysics();
    return new MatchHost(setup, io, resume);
  }

  private readonly arena: ArenaDef;
  private readonly pw: PhysicsWorld;
  private readonly players: HostPlayer[];
  private readonly combat: CombatSystem;
  private readonly elim: EliminationTracker;
  private readonly rng: Rng;
  private readonly transforms: Float32Array;

  private epoch: number;
  private phase: Phase = 'waiting';
  private round = 0;
  private phaseEnd = 0;
  private phaseDuration = 0;
  private stateSeq = 0;
  private snapSeq = 0;
  private stepIndex = 0;
  private resStartStep = 0;
  private settleSince: number | null = null;
  private pendingEndStep: number | null = null;
  private lastElimStep = -1;
  private acc = 0;
  private lastTick = performance.now();
  private matchStart = performance.now();
  private elapsedBefore = 0;
  private stateDirty = true;
  private skipVotes = 0;
  private skipNeeded = 0;
  private result: MatchResult | null = null;
  private disposed = false;

  private constructor(private readonly setup: MatchSetup, private readonly io: HostIO, resume: ResumeData | null) {
    this.arena = getArena(setup.arenaId);
    this.pw = new PhysicsWorld(this.arena);
    this.rng = mulberry32(setup.seed ^ (resume ? 0x9e3779b9 : 0));
    this.epoch = resume ? resume.state.epoch + 1 : 1;
    const n = setup.players.length;
    this.transforms = new Float32Array(n * PLAYER_FLOATS);

    const spawns = spawnPoints(this.arena, setup.mode, n);
    const local = makeQuatArray();
    poseToLocalQuats(defaultPose(), local);

    this.players = setup.players.map((info, slot) => {
      const style = getStyleStats(info.loadout.style);
      const prev = resume?.state.players[slot];
      const alive = prev ? prev.alive : true;
      const frozen = new Float32Array(PLAYER_FLOATS);
      if (resume?.transforms) {
        frozen.set(resume.transforms.subarray(slot * PLAYER_FLOATS, (slot + 1) * PLAYER_FLOATS));
      } else {
        const s = spawns[slot]!;
        computeFK(_p.set(s.x, 1.0, s.z), yawQuat(s.yaw), local, frozen, 0);
      }
      const heading = yawOf({ x: frozen[3]!, y: frozen[4]!, z: frozen[5]!, w: frozen[6]! });
      const isBot = info.isBot;
      const departed = !!resume && info.sessionId !== null && info.sessionId === resume.departedSessionId;
      const p: HostPlayer = {
        slot,
        info,
        style,
        ragdoll: null,
        controller: null,
        alive,
        score: prev?.score ?? 0,
        elimReason: prev?.elimReason ?? null,
        elimStep: alive ? -1 : 0,
        connected: isBot,
        helloed: isBot,
        botControlled: isBot || departed || (prev?.botControlled ?? false),
        brain: isBot && info.bot ? new BotBrain(info.bot, this.rng) : null,
        pending: null,
        lastAction: defaultAction(heading),
        vote: false,
        lastHit: null,
        frozen,
      };
      if (alive) this.spawnRagdoll(p, frozen);
      return p;
    });

    this.combat = new CombatSystem(this.players);
    this.elim = new EliminationTracker(n, this.pw, this.arena);

    if (resume) {
      this.round = resume.state.phase === 'planning' || resume.state.phase === 'locking' ? resume.state.round - 1 : resume.state.round;
      this.elapsedBefore = resume.elapsedMs;
      this.stateSeq = resume.state.seq;
    }
    this.enterPhase('waiting', resume ? 6_000 : TIMING.lobbyConnectTimeoutMs);
    this.io.log(`host ready: ${setup.matchId} epoch ${this.epoch}${resume ? ' (resumed)' : ''}`);
  }

  // ------------------------------------------------------------------ lifecycle

  private spawnRagdoll(p: HostPlayer, transforms: Float32Array) {
    p.ragdoll = new Ragdoll(this.pw, p.slot, p.style.massScale, transforms, 0);
    p.controller = new RagdollController(p.ragdoll, p.style);
    p.controller.heading = yawOf({ x: transforms[3]!, y: transforms[4]!, z: transforms[5]!, w: transforms[6]! });
  }

  private removeRagdoll(p: HostPlayer) {
    if (!p.ragdoll) return;
    p.ragdoll.readTransforms(p.frozen, 0);
    p.ragdoll.dispose();
    p.ragdoll = null;
    p.controller = null;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const p of this.players) this.removeRagdoll(p);
    this.pw.dispose();
  }

  // ------------------------------------------------------------------ input

  onPeerMessage(sessionId: string, raw: string | ArrayBuffer) {
    if (typeof raw !== 'string') return;
    const msg = safeParse<ClientMsg>(raw);
    if (!msg) return;
    const p = this.players.find((pl) => pl.info.sessionId === sessionId);
    if (!p) return;

    switch (msg.t) {
      case 'hello': {
        p.helloed = true;
        p.connected = true;
        p.botControlled = false;
        this.sendTo(sessionId, { t: 'welcome', epoch: this.epoch, slot: p.slot, setup: this.setup, state: this.buildState() });
        this.io.send(sessionId, this.snapshot(true), true);
        this.recountVotes();
        this.stateDirty = true;
        break;
      }
      case 'action': {
        if (this.phase !== 'locking' || msg.round !== this.round || !p.alive || p.botControlled) return;
        p.pending = sanitizeAction(msg.action, p.lastAction.heading);
        if (this.allLocked()) this.enterResolution();
        break;
      }
      case 'vote': {
        if (this.phase !== 'planning' || msg.round !== this.round || !p.alive || p.botControlled) return;
        p.vote = !!msg.on;
        this.recountVotes();
        this.broadcast({ t: 'skip', round: this.round, votes: this.skipVotes, needed: this.skipNeeded });
        if (this.skipNeeded > 0 && this.skipVotes >= this.skipNeeded) this.enterLocking();
        break;
      }
      case 'ping': {
        this.sendTo(sessionId, { t: 'pong', c: msg.c, h: performance.now() });
        break;
      }
    }
  }

  /** Transport-level connect/disconnect of a human peer. */
  onPeerStatus(sessionId: string, connected: boolean) {
    const p = this.players.find((pl) => pl.info.sessionId === sessionId);
    if (!p || p.info.isBot) return;
    if (connected) return; // control returns on 'hello'
    p.connected = false;
    p.helloed = false;
    p.vote = false;
    p.botControlled = true; // a bot keeps their fighter playing
    if (!p.brain) p.brain = new BotBrain({ personality: 'puncher', difficulty: 'normal' }, this.rng);
    this.recountVotes();
    this.stateDirty = true;
    if (this.phase === 'planning' && this.skipNeeded > 0 && this.skipVotes >= this.skipNeeded) this.enterLocking();
    if (this.phase === 'locking' && this.allLocked()) this.enterResolution();
  }

  // ------------------------------------------------------------------ loop

  tick(): void {
    if (this.disposed) return;
    const now = performance.now();
    switch (this.phase) {
      case 'waiting': {
        const humans = this.players.filter((p) => !p.info.isBot && !p.botControlled);
        if (humans.every((p) => p.helloed) || now >= this.phaseEnd) {
          for (const p of humans) {
            if (!p.helloed) this.onPeerStatus(p.info.sessionId!, false);
          }
          this.enterPhase('intro', this.round === 0 ? TIMING.introMs : 1_200);
          if (this.round === 0) this.matchStart = now;
          this.io.started?.();
        }
        break;
      }
      case 'intro':
        if (now >= this.phaseEnd) this.enterPlanning();
        break;
      case 'planning':
        if (now >= this.phaseEnd) this.enterLocking();
        break;
      case 'locking':
        if (now >= this.phaseEnd || this.allLocked()) this.enterResolution();
        break;
      case 'resolution':
        this.runPhysics(now);
        break;
      case 'ended':
        break;
    }
    this.lastTick = now;
    if (this.stateDirty) {
      this.stateDirty = false;
      this.broadcast({ t: 'state', state: this.buildState() });
    }
  }

  private runPhysics(now: number) {
    this.acc += Math.min(100, now - this.lastTick);
    let steps = 0;
    const dtMs = PHYSICS.dt * 1000;
    while (this.acc >= dtMs && steps < PHYSICS.maxStepsPerTick && this.phase === 'resolution') {
      this.acc -= dtMs;
      steps++;
      this.physicsStep();
    }
    if (steps >= PHYSICS.maxStepsPerTick) this.acc = Math.min(this.acc, dtMs * 2);
  }

  // ------------------------------------------------------------------ phases

  private enterPhase(phase: Phase, durationMs: number) {
    this.phase = phase;
    this.phaseDuration = durationMs;
    this.phaseEnd = performance.now() + durationMs;
    this.stateDirty = true;
  }

  private enterPlanning() {
    this.round++;
    for (const p of this.players) {
      p.vote = false;
      p.pending = null;
    }
    this.recountVotes();
    const anyHuman = this.skipNeeded > 0;
    this.enterPhase('planning', anyHuman ? TIMING.planningMs : TIMING.planningNoHumansMs);
    this.broadcast({ t: 'skip', round: this.round, votes: 0, needed: this.skipNeeded });
  }

  private enterLocking() {
    if (this.phase !== 'planning') return;
    this.enterPhase('locking', TIMING.lockTimeoutMs);
    // Bots (and bot-controlled slots) decide now, from the physical state only.
    const view = this.worldView();
    for (const p of this.players) {
      if (!p.alive || !p.botControlled) continue;
      if (!p.brain) p.brain = new BotBrain({ personality: 'puncher', difficulty: 'normal' }, this.rng);
      p.pending = p.brain.decide(p.slot, view);
    }
    this.broadcast({ t: 'lock', round: this.round, epoch: this.epoch });
    if (this.allLocked()) this.enterResolution();
  }

  private allLocked(): boolean {
    return this.players.every((p) => !p.alive || p.pending !== null || (!p.connected && !p.botControlled));
  }

  private enterResolution() {
    if (this.phase !== 'locking') return;
    for (const p of this.players) {
      if (!p.alive || !p.controller) continue;
      const action = p.pending ?? holdAction(p.lastAction);
      p.controller.setAction(action);
      p.lastAction = action;
      p.pending = null;
      p.vote = false;
    }
    this.resStartStep = this.stepIndex;
    this.settleSince = null;
    this.acc = 0;
    this.enterPhase('resolution', TIMING.resolutionMaxMs);
  }

  private endResolution() {
    for (const p of this.players) {
      p.controller?.endResolution();
      if (!p.alive) this.removeRagdoll(p);
    }
    this.io.send('*', this.snapshot(true), true);
    if (this.round >= RULES.maxRounds) {
      this.endMatch();
      return;
    }
    this.enterPlanning();
  }

  private endMatch() {
    if (this.phase === 'ended') return;
    const durationMs = this.elapsedBefore + (performance.now() - this.matchStart);
    this.result = decideOutcome(
      this.players.map((p) => ({ slot: p.slot, alive: p.alive, score: p.score, elimStep: p.elimStep })),
      this.round,
      Math.round(durationMs),
    );
    for (const p of this.players) p.controller?.endResolution();
    this.io.send('*', this.snapshot(true), true);
    this.enterPhase('ended', 0);
    this.broadcast({ t: 'state', state: this.buildState() });
    this.stateDirty = false;
    this.broadcast({ t: 'end', result: this.result });
    this.io.ended?.(this.result);
  }

  // ------------------------------------------------------------------ physics

  private physicsStep() {
    const t = (this.stepIndex - this.resStartStep) * PHYSICS.dt;
    const simMs = this.stepIndex * PHYSICS.dt * 1000;

    this.combat.recordVelocities();
    for (const p of this.players) {
      if (!p.controller || !p.ragdoll) continue;
      p.controller.update(t, this.grounded(p));
    }

    this.pw.step((e) => {
      if (!e.started || e.a.kind !== 'part' || e.b.kind !== 'part') return;
      const { hits, bump } = this.combat.onContact(e, simMs);
      for (const h of hits) this.applyHit(h, simMs);
      if (bump) this.broadcast({ t: 'bump', pos: bump.pos, power: bump.power });
    });
    this.stepIndex++;

    for (const p of this.players) {
      if (!p.ragdoll) continue;
      p.controller?.clampVelocities();
      if (p.ragdoll.isCorrupt()) {
        this.io.log(`ragdoll ${p.slot} blew up, respawning`);
        this.respawn(p);
        continue;
      }
      if (!p.alive) continue;
      const reason = this.elim.check(p.slot, p.ragdoll);
      if (reason) this.eliminate(p, reason, simMs);
    }

    if ((this.stepIndex - this.resStartStep) % PHYSICS.snapshotEverySteps === 0) {
      this.io.send('*', this.snapshot(false), false);
    }

    if (this.pendingEndStep !== null) {
      if (this.stepIndex >= this.pendingEndStep) this.endMatch();
      return;
    }

    const tMs = (this.stepIndex - this.resStartStep) * PHYSICS.dt * 1000;
    if (tMs >= TIMING.resolutionMaxMs) {
      this.endResolution();
      return;
    }
    if (tMs >= TIMING.resolutionMinMs) {
      const settled = this.players.every((p) => !p.alive || !p.ragdoll || p.ragdoll.maxSpeed() < TIMING.settleSpeed);
      if (settled) {
        if (this.settleSince === null) this.settleSince = tMs;
        if (tMs - this.settleSince >= TIMING.settleHoldMs) this.endResolution();
      } else this.settleSince = null;
    }
  }

  private grounded(p: HostPlayer): boolean {
    const r = p.ragdoll;
    if (!r) return false;
    return this.pw.touchingFloor(r.colliders[P.footL]!.handle) || this.pw.touchingFloor(r.colliders[P.footR]!.handle)
      || this.pw.touchingFloor(r.colliders[P.shinL]!.handle) || this.pw.touchingFloor(r.colliders[P.shinR]!.handle);
  }

  private applyHit(h: HitEvent, simMs: number) {
    const att = this.players[h.attacker]!;
    const vic = this.players[h.victim]!;
    att.score += h.points;
    vic.lastHit = { by: att.slot, atMs: simMs };
    this.broadcast({ t: 'hit', hit: h });
    this.stateDirty = true;
  }

  private eliminate(p: HostPlayer, reason: ElimReason, simMs: number) {
    p.alive = false;
    p.elimReason = reason;
    p.elimStep = this.stepIndex;
    p.vote = false;
    p.controller?.setLimp();
    this.elim.reset(p.slot);
    let by: number | null = null;
    if (p.lastHit && simMs - p.lastHit.atMs <= RULES.koCreditMs && p.lastHit.by !== p.slot) {
      by = p.lastHit.by;
      this.players[by]!.score += RULES.koBonus;
    }
    this.lastElimStep = this.stepIndex;
    this.broadcast({ t: 'elim', slot: p.slot, reason, by });
    this.stateDirty = true;
    const alive = this.players.filter((pl) => pl.alive).length;
    if (alive <= 1) this.pendingEndStep = this.lastElimStep + RULES.simultaneousElimWindowSteps;
  }

  private respawn(p: HostPlayer) {
    const last = p.frozen;
    let x = 0, z = 0;
    if (Number.isFinite(last[0]!) && Number.isFinite(last[2]!)) { x = last[0]!; z = last[2]!; }
    if (p.ragdoll) {
      p.ragdoll.dispose();
      p.ragdoll = null;
      p.controller = null;
    }
    const buf = new Float32Array(PLAYER_FLOATS);
    computeFK(_p.set(x, 1.0, z), yawQuat(p.lastAction.heading), poseToLocalQuats(defaultPose(), makeQuatArray()), buf, 0);
    if (p.alive) this.spawnRagdoll(p, buf);
    else p.frozen.set(buf);
  }

  // ------------------------------------------------------------------ views & messages

  private recountVotes() {
    const voters = this.players.filter((p) => !p.info.isBot && p.alive && p.connected && !p.botControlled);
    this.skipNeeded = voters.length;
    this.skipVotes = voters.filter((p) => p.vote).length;
  }

  private worldView(): WorldView {
    this.fillTransforms();
    return {
      arena: this.arena,
      fighters: this.players.map((p) => fighterView(p.slot, p.alive, this.transforms, p.slot * PLAYER_FLOATS)),
    };
  }

  private fillTransforms() {
    for (const p of this.players) {
      if (p.ragdoll) p.ragdoll.readTransforms(this.transforms, p.slot * PLAYER_FLOATS);
      else this.transforms.set(p.frozen, p.slot * PLAYER_FLOATS);
    }
  }

  private snapshot(keyframe: boolean): ArrayBuffer {
    this.fillTransforms();
    return encodeSnapshot({
      seq: ++this.snapSeq,
      epoch: this.epoch,
      hostTime: performance.now(),
      round: this.round,
      keyframe,
      alive: this.players.map((p) => p.alive),
      data: this.transforms,
    });
  }

  private buildState(): PublicMatchState {
    return {
      seq: ++this.stateSeq,
      epoch: this.epoch,
      round: this.round,
      phase: this.phase,
      phaseRemainingMs: Math.max(0, Math.round(this.phaseEnd - performance.now())),
      phaseDurationMs: this.phaseDuration,
      players: this.players.map((p) => ({
        slot: p.slot,
        score: p.score,
        alive: p.alive,
        elimReason: p.elimReason,
        connected: p.info.isBot ? true : p.connected,
        botControlled: p.botControlled,
      })),
      skipVotes: this.skipVotes,
      skipNeeded: this.skipNeeded,
      result: this.result,
    };
  }

  private broadcast(msg: HostMsg) {
    this.io.send('*', JSON.stringify(msg), true);
  }

  private sendTo(sessionId: string, msg: HostMsg) {
    this.io.send(sessionId, JSON.stringify(msg), true);
  }

  /** Current pelvis position of a slot (debug / tests). */
  pelvisOf(slot: number): Vector3 {
    this.fillTransforms();
    return readPartPos(this.transforms, slot * PLAYER_FLOATS, P.pelvis, new Vector3());
  }
}
