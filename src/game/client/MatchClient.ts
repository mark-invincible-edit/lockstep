// Client side of a match (every player runs one, the host included via loopback).
// It renders interpolated host snapshots, runs the private pose editor during
// planning, sends the finalized action only when the host requests the lock-in,
// plays the previous round as replay ghosts, and drives HUD, sound and effects.

import { Vector3 } from 'three';
import type { Sfx } from '../../audio/Sfx';
import { edgeDistance, getArena } from '../../arenas/arenas';
import { PoseEditor } from '../../editor/PoseEditor';
import { readPartPos } from '../../pose/fk';
import { P, PLAYER_FLOATS } from '../../pose/skeleton';
import { RagdollView, type RagdollLook } from '../../render/RagdollView';
import type { Renderer } from '../../render/Renderer';
import { NET, SLOT_COLORS, SLOT_NAMES } from '../../shared/constants';
import { safeParse, type HostMsg } from '../../shared/protocol';
import type { MatchResult, MatchSetup, Phase, PlannedAction, PublicMatchState } from '../../shared/types';
import { Hud } from '../../ui/screens/Hud';
import { decodeSnapshot } from '../snapshot';
import type { ClientLink } from './ClientLink';
import { ReplayRecorder, type ReplayTrack } from './ReplayTrack';
import { SnapshotBuffer } from './SnapshotBuffer';

export interface MatchClientEvents {
  ended(result: MatchResult, setup: MatchSetup, mySlot: number): void;
  leave(): void;
  /** First welcome received. */
  joined?(setup: MatchSetup, mySlot: number): void;
  /** Called on every phase change. */
  phase?(phase: Phase): void;
}

export interface MatchClientDeps {
  renderer: Renderer;
  sfx: Sfx;
  uiRoot: HTMLElement;
}

const _v = new Vector3();

export class MatchClient {
  setup: MatchSetup | null = null;
  mySlot = -1;
  state: PublicMatchState | null = null;
  private epoch = 0;
  private link: ClientLink;
  private readonly buffer = new SnapshotBuffer();
  private readonly recorder = new ReplayRecorder();
  private replay: ReplayTrack | null = null;
  private replayClock = 0;
  private replayPlaying = true;
  private views: RagdollView[] = [];
  private replayViews: RagdollView[] = [];
  private render = new Float32Array(0);
  private replayBuf = new Float32Array(0);
  private editor: PoseEditor | null = null;
  private hud: Hud | null = null;
  private lastAction: PlannedAction | null = null;
  private myVote = false;
  private localDeadline = 0;
  private rtt = 0;
  private matchStartLocal = 0;
  private hidden = new Set<number>();
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private readonly unsubFrame: () => void;
  private readonly onKeyBound = (e: KeyboardEvent) => this.onKey(e);
  private ended = false;
  private stageReady = false;
  private disposed = false;
  private lastPing = 0;

  constructor(private readonly deps: MatchClientDeps, link: ClientLink, private readonly sessionId: string, private readonly events: MatchClientEvents) {
    this.link = link;
    this.attach(link, 0);
    this.unsubFrame = deps.renderer.onFrame((dt, now) => this.frame(dt, now));
    window.addEventListener('keydown', this.onKeyBound);
    this.pingTimer = setInterval(() => this.ping(), NET.pingIntervalMs);
  }

  /** (Re)attaches to a host link. Used at start and after host migration. */
  attach(link: ClientLink, epoch: number) {
    if (this.link !== link) this.link.close();
    this.link = link;
    link.setHandler((d) => this.onData(d));
    link.send({ t: 'hello', sessionId: this.sessionId, epoch });
    this.ping();
  }

  /** Data the next host needs to resume after a migration. */
  resumeData(): { state: PublicMatchState; transforms: Float32Array | null; elapsedMs: number } | null {
    if (!this.state) return null;
    return {
      state: this.state,
      transforms: this.buffer.latest ? this.buffer.latest.data.slice() : null,
      elapsedMs: this.matchStartLocal ? performance.now() - this.matchStartLocal : 0,
    };
  }

  get currentEpoch() {
    return this.epoch;
  }

  setNetStatus(text: string | null) {
    this.hud?.setNet(text);
  }

  // ------------------------------------------------------------------ network input

  private onData(d: string | ArrayBuffer) {
    if (this.disposed) return;
    if (typeof d !== 'string') {
      const f = decodeSnapshot(d);
      if (!f) return;
      if (!this.buffer.push(f, performance.now())) return;
      if (this.state?.phase === 'resolution' || (this.state?.phase === 'ended' && !f.keyframe)) this.recorder.add(f);
      return;
    }
    const msg = safeParse<HostMsg>(d);
    if (!msg) return;
    switch (msg.t) {
      case 'welcome': return this.onWelcome(msg.setup, msg.slot, msg.epoch, msg.state);
      case 'state': return this.onState(msg.state);
      case 'lock': return this.onLock(msg.round);
      case 'skip': {
        if (this.state && msg.round === this.state.round) this.hud?.setSkip(msg.votes, msg.needed);
        return;
      }
      case 'hit': {
        const hit = msg.hit;
        this.later(() => {
          const r = this.deps.renderer;
          r.effects.hit(hit.pos, hit.kind, hit.power, hit.head);
          r.effects.label(hit.pos, `+${hit.points}`, `pts slot${hit.attacker}${hit.head ? ' head' : ''}`);
          if (hit.kind === 'punch') this.deps.sfx.punch(hit.power);
          else this.deps.sfx.kick(hit.power);
          r.rig.shake(0.04 * hit.power + (hit.victim === this.mySlot ? 0.08 : 0));
        });
        return;
      }
      case 'bump': {
        this.later(() => {
          this.deps.renderer.effects.bump(msg.pos, msg.power);
          this.deps.sfx.bump(msg.power);
        });
        return;
      }
      case 'elim': {
        this.later(() => this.onElim(msg.slot, msg.reason, msg.by));
        return;
      }
      case 'end': return this.onEnd(msg.result);
      case 'pong': {
        this.rtt = performance.now() - msg.c;
        if (!this.link.isLocal) this.hud?.setNet(this.rtt > 250 ? `${Math.round(this.rtt)} ms !` : `${Math.round(this.rtt)} ms`);
        return;
      }
    }
  }

  private later(fn: () => void) {
    setTimeout(() => !this.disposed && fn(), NET.interpDelayMs);
  }

  private ping() {
    const now = performance.now();
    if (now - this.lastPing < 500) return;
    this.lastPing = now;
    this.link.send({ t: 'ping', c: now });
  }

  private onWelcome(setup: MatchSetup, slot: number, epoch: number, state: PublicMatchState) {
    if (epoch < this.epoch) return;
    const first = !this.setup;
    this.epoch = epoch;
    this.setup = setup;
    this.mySlot = slot;
    if (first) this.build(setup);
    this.state = null; // accept the new epoch's state sequence
    this.onState(state);
    if (first) this.events.joined?.(setup, slot);
  }

  private build(setup: MatchSetup) {
    const r = this.deps.renderer;
    const n = setup.players.length;
    this.render = new Float32Array(n * PLAYER_FLOATS);
    this.replayBuf = new Float32Array(n * PLAYER_FLOATS);
    this.views = setup.players.map((p) => {
      const v = new RagdollView(this.lookOf(p.slot), { marker: true });
      v.setVisible(false);
      r.scene.add(v.root);
      return v;
    });
    this.replayViews = setup.players.map((p) => {
      const v = new RagdollView(this.lookOf(p.slot), { ghost: true, ghostOpacity: 0.2 });
      v.setVisible(false);
      r.scene.add(v.root);
      return v;
    });
    this.hud = new Hud(this.deps.uiRoot, setup, this.mySlot, {
      preset: (id) => this.editor?.applyPreset(id),
      reset: () => this.editor?.reset(),
      mirror: () => this.editor?.mirror(),
      face: () => this.editor?.faceNearest(),
      preview: () => this.editor?.preview(),
      undo: () => this.editor?.undo(),
      turn: (dir) => this.editor?.turn((dir * Math.PI) / 12),
      vote: () => this.toggleVote(),
      toggleReplay: () => this.toggleReplay(),
      scrubReplay: (f) => {
        if (!this.replay) return;
        this.replayPlaying = false;
        this.replayClock = f * this.replay.duration;
      },
      leave: () => this.events.leave(),
    });
    this.hud.onSecond = () => this.deps.sfx.tick();
    if (this.mySlot >= 0) {
      this.editor = new PoseEditor({
        renderer: r,
        opponents: () => this.opponentPositions(),
      }, this.lookOf(this.mySlot));
    }
  }

  private lookOf(slot: number): RagdollLook {
    const p = this.setup!.players[slot]!;
    return { slotColor: SLOT_COLORS[slot] ?? '#ffffff', loadout: p.loadout };
  }

  private onState(s: PublicMatchState) {
    if (s.epoch < this.epoch) return;
    if (this.state && s.epoch === this.state.epoch && s.seq <= this.state.seq) return;
    const prev = this.state;
    this.state = s;
    this.localDeadline = performance.now() + s.phaseRemainingMs - this.rtt / 2;
    this.hud?.setState(s, this.localDeadline);
    const changed = !prev || prev.phase !== s.phase || prev.round !== s.round;
    if (changed) this.onPhase(prev?.phase ?? null, s);
  }

  private get me() {
    return this.state?.players[this.mySlot] ?? null;
  }

  private canPlan(): boolean {
    const me = this.me;
    return !!me && me.alive && !me.botControlled;
  }

  private onPhase(prev: Phase | null, s: PublicMatchState) {
    const sfx = this.deps.sfx;
    switch (s.phase) {
      case 'intro': {
        if (s.round === 0) {
          this.matchStartLocal = performance.now();
          const setup = this.setup!;
          this.hud?.showBanner(setup.mode === 'duel' ? 'DUEL' : 'FREE-FOR-ALL', getArena(setup.arenaId).name.toUpperCase(), 'accent', 2400);
          sfx.matchStart();
        } else {
          // A new host took over after the previous one disconnected.
          this.hud?.showBanner('MATCH RECOVERED', 'A new host took over · scores kept', 'accent', 1800);
        }
        break;
      }
      case 'planning': {
        if (!this.matchStartLocal) this.matchStartLocal = performance.now();
        // Previous round becomes the replay.
        const track = this.recorder.finish();
        if (track) {
          this.replay = track;
          this.replayClock = 0;
          this.replayPlaying = true;
        }
        this.myVote = false;
        this.hud?.setMyVote(false);
        // Fighters eliminated last round leave the arena now.
        s.players.forEach((p) => {
          if (!p.alive) this.hidden.add(p.slot);
        });
        const plan = this.canPlan();
        const latest = this.buffer.latest;
        if (plan && this.editor && latest) {
          this.editor.begin(latest.data, this.mySlot * PLAYER_FLOATS, this.lastAction);
        }
        this.hud?.setEditorVisible(plan);
        this.hud?.setSpectating(!!this.me && !this.me.alive);
        this.hud?.showBanner(`ROUND ${s.round}`, plan ? 'Plan your move · it stays secret until everyone locks in' : 'Watching', 'neutral', 1500);
        sfx.roundStart();
        break;
      }
      case 'locking': {
        this.editor?.end();
        this.hud?.setEditorVisible(false);
        break;
      }
      case 'resolution': {
        this.editor?.end();
        this.hud?.setEditorVisible(false);
        this.recorder.begin(s.round);
        this.replay = null;
        for (const v of this.replayViews) v.setVisible(false);
        this.hud?.setReplay(null);
        sfx.resolve();
        break;
      }
      case 'ended': {
        this.editor?.end();
        this.hud?.setEditorVisible(false);
        break;
      }
      default:
        break;
    }
    void prev;
    this.events.phase?.(s.phase);
  }

  private onLock(round: number) {
    if (!this.state || round !== this.state.round) return;
    if (!this.canPlan() || !this.editor) return;
    const action = this.editor.isActive ? this.editor.getAction() : this.lastAction;
    if (!action) return;
    this.lastAction = action;
    this.link.send({ t: 'action', round, action });
    this.editor.end();
    this.hud?.setEditorVisible(false);
    this.hud?.showBanner('LOCKED IN', 'Everyone moves at once', 'accent', 900);
    this.deps.sfx.lockIn();
  }

  private onElim(slot: number, reason: string, by: number | null) {
    const view = this.views[slot];
    view?.setEliminated(true);
    const pos = readPartPos(this.render, slot * PLAYER_FLOATS, P.pelvis, _v);
    const color = SLOT_COLORS[slot] ?? '#fff';
    this.deps.renderer.effects.elimination([pos.x, Math.max(0.3, pos.y), pos.z], color);
    this.deps.renderer.effects.label([pos.x, Math.max(0.6, pos.y) + 0.8, pos.z], 'OUT', `out slot${slot}`);
    this.deps.sfx.elimination();
    const name = this.setup?.players[slot]?.name ?? SLOT_NAMES[slot] ?? '';
    const how = reason === 'ringout' ? 'RING-OUT' : reason === 'head' ? 'HEAD DOWN' : 'KNOCKED DOWN';
    const credit = by !== null && this.setup ? `KO by ${this.setup.players[by]!.name}` : how;
    const mine = slot === this.mySlot;
    this.hud?.showBanner(mine ? 'YOU ARE OUT' : `${name.toUpperCase()} IS OUT`, credit, mine ? 'bad' : 'good', 1600);
    this.deps.renderer.rig.shake(0.18);
  }

  private onEnd(result: MatchResult) {
    if (this.ended) return;
    this.ended = true;
    const setup = this.setup!;
    const won = result.winner === this.mySlot;
    const title = result.draw ? 'DRAW' : won ? 'VICTORY' : `${(setup.players[result.winner!]?.name ?? 'Someone').toUpperCase()} WINS`;
    const sub = result.reason === 'simultaneous' ? 'Double knockout · decided on points' : result.reason === 'round-limit' ? 'Round limit · decided on points' : 'Last one standing';
    this.hud?.showBanner(title, sub, result.draw ? 'neutral' : won ? 'good' : 'bad', 0);
    this.deps.sfx.matchEnd(won);
    setTimeout(() => !this.disposed && this.events.ended(result, setup, this.mySlot), 2600);
  }

  // ------------------------------------------------------------------ local input

  private toggleVote() {
    if (!this.state || this.state.phase !== 'planning' || !this.canPlan()) return;
    this.myVote = !this.myVote;
    this.link.send({ t: 'vote', round: this.state.round, on: this.myVote });
    this.hud?.setMyVote(this.myVote);
    this.deps.sfx.vote(this.myVote);
  }

  private toggleReplay() {
    if (!this.replay) return;
    this.replayPlaying = !this.replayPlaying;
  }

  private onKey(e: KeyboardEvent) {
    if ((e.target as HTMLElement | null)?.tagName === 'INPUT' && (e.target as HTMLInputElement).type === 'text') return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) this.toggleVote();
    } else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) {
      this.toggleReplay();
    }
  }

  private opponentPositions(): Vector3[] {
    const out: Vector3[] = [];
    this.state?.players.forEach((p) => {
      if (p.slot === this.mySlot || !p.alive) return;
      out.push(readPartPos(this.render, p.slot * PLAYER_FLOATS, P.pelvis, new Vector3()));
    });
    return out;
  }

  // ------------------------------------------------------------------ per frame

  private frame(dt: number, now: number) {
    if (!this.setup || !this.state) return;
    const s = this.state;
    if (s.phase === 'waiting') {
      // Still in the lobby (other peers connecting): the lobby screen owns the stage.
      for (const v of this.views) v.setVisible(false);
      return;
    }
    if (!this.stageReady) {
      // First frame of the actual match: take over the stage from the lobby.
      this.stageReady = true;
      const r = this.deps.renderer;
      r.setArena(getArena(this.setup.arenaId));
      r.leftDragOrbits = false;
      r.rig.setAutoSpin(0);
      r.rig.setView(this.setup.players.length > 2 ? 0.6 : 0.0, 0.45);
    }
    const alive = this.buffer.sample(now, this.render);
    const focus: Vector3[] = [];
    let danger = 0;
    const arena = getArena(this.setup.arenaId);

    for (let i = 0; i < this.views.length; i++) {
      const v = this.views[i]!;
      if (!alive || this.hidden.has(i)) {
        v.setVisible(false);
        continue;
      }
      v.setVisible(true);
      v.setTransforms(this.render, i * PLAYER_FLOATS);
      v.update(dt);
      const st = s.players[i];
      if (st?.alive) {
        const p = readPartPos(this.render, i * PLAYER_FLOATS, P.pelvis, new Vector3());
        focus.push(p);
        const ed = edgeDistance(arena, p.x, p.z);
        danger = Math.max(danger, Math.min(1, Math.max(0, 1 - ed / (arena.dangerWidth + 0.4))));
      }
    }
    if (focus.length === 0) {
      for (let i = 0; i < this.views.length; i++) if (!this.hidden.has(i)) focus.push(readPartPos(this.render, i * PLAYER_FLOATS, P.pelvis, new Vector3()));
    }
    this.deps.renderer.rig.focus(focus);
    this.deps.renderer.arena?.setDanger(danger);

    // Replay ghosts of opponents during planning.
    const showReplay = (s.phase === 'planning' || s.phase === 'locking') && !!this.replay;
    if (showReplay && this.replay) {
      if (this.replayPlaying) {
        this.replayClock += dt * 1000;
        if (this.replayClock > this.replay.duration + 900) this.replayClock = 0;
      }
      this.replay.sample(Math.min(this.replayClock, this.replay.duration), this.replayBuf);
      for (let i = 0; i < this.replayViews.length; i++) {
        const v = this.replayViews[i]!;
        const show = i !== this.mySlot && !this.hidden.has(i);
        v.setVisible(show);
        if (show) v.setTransforms(this.replayBuf, i * PLAYER_FLOATS);
      }
      this.hud?.setReplay({ playing: this.replayPlaying, fraction: Math.min(1, this.replayClock / Math.max(1, this.replay.duration)) });
    } else {
      for (const v of this.replayViews) v.setVisible(false);
      this.hud?.setReplay(null);
    }

    this.hud?.tick(now);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubFrame();
    window.removeEventListener('keydown', this.onKeyBound);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.link.close();
    this.editor?.dispose();
    for (const v of this.views) v.dispose();
    for (const v of this.replayViews) v.dispose();
    this.hud?.dispose();
    this.deps.renderer.effects.clear();
    this.deps.renderer.arena?.setDanger(0);
    this.deps.renderer.leftDragOrbits = true;
  }
}
