// In-match HUD: phase + countdown, scoreboard, skip votes, pose tools, replay
// controls and banners. Only nodes whose content changed are touched each frame.

import { PRESETS } from '../../pose/pose';
import { SLOT_COLORS } from '../../shared/constants';
import { getColorScheme } from '../../shared/catalog';
import type { MatchSetup, Phase, PublicMatchState } from '../../shared/types';
import { h, ICONS, setText, toggleClass } from '../dom';

export interface HudActions {
  preset(id: string): void;
  reset(): void;
  mirror(): void;
  face(): void;
  preview(): void;
  undo(): void;
  turn(dir: 1 | -1): void;
  vote(): void;
  toggleReplay(): void;
  scrubReplay(fraction: number): void;
  leave(): void;
}

const PHASE_LABEL: Record<Phase, string> = {
  waiting: 'CONNECTING',
  intro: 'GET READY',
  planning: 'PLAN',
  locking: 'LOCKING IN',
  resolution: 'RESOLVE',
  ended: 'MATCH OVER',
};

interface CardRefs {
  root: HTMLElement;
  score: HTMLElement;
  status: HTMLElement;
}

export class Hud {
  readonly root: HTMLElement;
  private readonly phase: HTMLElement;
  private readonly timer: HTMLElement;
  private readonly timerBar: HTMLElement;
  private readonly round: HTMLElement;
  private readonly cards: CardRefs[] = [];
  private readonly skip: HTMLElement;
  private readonly skipCount: HTMLElement;
  private readonly tools: HTMLElement;
  private readonly replay: HTMLElement;
  private readonly replayBtn: HTMLElement;
  private readonly replaySlider: HTMLInputElement;
  private readonly banner: HTMLElement;
  private readonly bannerTitle: HTMLElement;
  private readonly bannerSub: HTMLElement;
  private readonly net: HTMLElement;
  private readonly spectate: HTMLElement;
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private deadline = 0;
  private duration = 1;
  private lastSecond = -1;
  private currentPhase: Phase = 'waiting';
  onSecond: ((s: number) => void) | null = null;

  constructor(parent: HTMLElement, private readonly setup: MatchSetup, private readonly mySlot: number, private readonly actions: HudActions) {
    this.phase = h('div', { class: 'hud-phase' }, 'CONNECTING');
    this.timer = h('div', { class: 'hud-timer' }, '--');
    this.timerBar = h('div', { class: 'hud-timerbar-fill' });
    this.round = h('div', { class: 'hud-round' }, '');

    const board = h('div', { class: 'hud-board' });
    for (const p of setup.players) {
      const scheme = getColorScheme(p.loadout.colors);
      const color = SLOT_COLORS[p.slot] ?? '#fff';
      const score = h('div', { class: 'card-score' }, '0');
      const status = h('div', { class: 'card-status' }, '');
      const root = h('div', { class: `hud-card${p.slot === mySlot ? ' me' : ''}`, style: `--slot:${color};--body:${scheme?.body ?? color}` },
        h('div', { class: 'card-swatch' }),
        h('div', { class: 'card-main' },
          h('div', { class: 'card-name' }, p.name, p.slot === mySlot ? h('span', { class: 'tag tag-you' }, 'YOU') : null, p.isBot ? h('span', { class: 'tag' }, 'BOT') : null),
          status,
        ),
        score,
      );
      board.append(root);
      this.cards.push({ root, score, status });
    }

    this.skipCount = h('span', { class: 'skip-count' }, '0/0');
    this.skip = h('button', { class: 'hud-skip', onclick: () => actions.vote() },
      h('kbd', null, 'SPACE'), h('span', null, 'SKIP VOTES'), this.skipCount);

    const presetBtns = PRESETS.map((p) =>
      h('button', { class: 'tool', title: `${p.name} (${p.key})`, onclick: () => actions.preset(p.id) }, h('kbd', null, p.key), p.name));
    const tool = (label: string, key: string, fn: () => void) => h('button', { class: 'tool', title: `${label} (${key})`, onclick: fn }, h('kbd', null, key), label);
    this.tools = h('div', { class: 'hud-tools' },
      h('div', { class: 'tools-title' }, 'POSE'),
      h('div', { class: 'tools-row presets' }, presetBtns),
      h('div', { class: 'tools-row' },
        tool('Turn L', 'Q', () => actions.turn(1)),
        tool('Turn R', 'E', () => actions.turn(-1)),
        tool('Face', 'F', () => actions.face()),
        tool('Mirror', 'M', () => actions.mirror()),
        tool('Preview', 'P', () => actions.preview()),
        tool('Undo', 'Ctrl Z', () => actions.undo()),
        tool('Reset', 'X', () => actions.reset()),
      ),
      h('details', { class: 'tools-help' },
        h('summary', null, 'How to pose'),
        h('ul', null,
          h('li', null, h('b', null, 'Drag glowing handles'), ' – hands & ankles follow with IK (Shift: move in depth)'),
          h('li', null, h('b', null, 'Drag the white hip handle'), ' – down to crouch, up to charge a jump'),
          h('li', null, h('b', null, 'Drag the floor disc'), ' – lunge target · ', h('b', null, 'drag the arrow'), ' – facing'),
          h('li', null, h('b', null, 'Drag head / chest / limbs'), ' – rotate that joint'),
          h('li', null, h('b', null, 'Right-drag'), ' – orbit camera · ', h('b', null, 'wheel'), ' – zoom'),
        ),
      ),
    );

    this.replayBtn = h('button', { class: 'replay-btn', title: 'Play / pause (R)', html: ICONS.pause, onclick: () => actions.toggleReplay() });
    this.replaySlider = h('input', { type: 'range', min: '0', max: '1000', value: '0', class: 'replay-slider' });
    this.replaySlider.addEventListener('input', () => actions.scrubReplay(Number(this.replaySlider.value) / 1000));
    this.replay = h('div', { class: 'hud-replay' },
      h('div', { class: 'replay-title' }, 'LAST ROUND REPLAY'),
      h('div', { class: 'replay-row' }, this.replayBtn, this.replaySlider),
      h('div', { class: 'replay-hint' }, 'Ghosts show what opponents did. Their new plans stay hidden.'),
    );

    this.bannerTitle = h('div', { class: 'banner-title' });
    this.bannerSub = h('div', { class: 'banner-sub' });
    this.banner = h('div', { class: 'hud-banner' }, this.bannerTitle, this.bannerSub);
    this.net = h('div', { class: 'hud-net' });
    this.spectate = h('div', { class: 'hud-spectate' }, 'ELIMINATED · SPECTATING');

    this.root = h('div', { class: 'hud' },
      h('div', { class: 'hud-top' },
        board,
        h('div', { class: 'hud-center' }, this.round, this.phase, this.timer, h('div', { class: 'hud-timerbar' }, this.timerBar)),
        h('div', { class: 'hud-right' },
          h('button', { class: 'btn-ghost small', onclick: () => actions.leave() }, 'Leave'),
          this.net),
      ),
      this.banner,
      this.spectate,
      h('div', { class: 'hud-bottom' }, this.tools, this.skip, this.replay),
    );
    parent.append(this.root);
    this.setEditorVisible(false);
    this.setReplay(null);
    toggleClass(this.spectate, 'show', false);
  }

  setState(s: PublicMatchState, localDeadline: number) {
    this.currentPhase = s.phase;
    this.deadline = localDeadline;
    this.duration = Math.max(1, s.phaseDurationMs);
    setText(this.phase, PHASE_LABEL[s.phase]);
    this.root.dataset.phase = s.phase;
    toggleClass(this.root, 'hidden', s.phase === 'waiting');
    setText(this.round, s.round > 0 ? `ROUND ${s.round}` : this.setup.mode === 'duel' ? 'DUEL' : 'FREE-FOR-ALL');
    for (const p of s.players) {
      const c = this.cards[p.slot];
      if (!c) continue;
      setText(c.score, String(p.score));
      let status = '';
      if (!p.alive) status = p.elimReason === 'ringout' ? 'OUT · RING-OUT' : p.elimReason === 'head' ? 'OUT · HEAD DOWN' : 'OUT · KNOCKED DOWN';
      else if (!p.connected) status = 'RECONNECTING…';
      else if (p.botControlled && !this.setup.players[p.slot]!.isBot) status = 'BOT CONTROL';
      setText(c.status, status);
      toggleClass(c.root, 'out', !p.alive);
    }
    this.setSkip(s.skipVotes, s.skipNeeded);
    toggleClass(this.skip, 'show', s.phase === 'planning' && s.skipNeeded > 0);
  }

  setSkip(votes: number, needed: number) {
    setText(this.skipCount, `${votes}/${needed}`);
  }

  setMyVote(on: boolean) {
    toggleClass(this.skip, 'voted', on);
  }

  setEditorVisible(on: boolean) {
    toggleClass(this.tools, 'show', on);
  }

  setSpectating(on: boolean) {
    toggleClass(this.spectate, 'show', on);
  }

  setReplay(info: { playing: boolean; fraction: number } | null) {
    toggleClass(this.replay, 'show', !!info);
    if (!info) return;
    const icon = info.playing ? ICONS.pause : ICONS.play;
    if (this.replayBtn.innerHTML !== icon) this.replayBtn.innerHTML = icon;
    if (document.activeElement !== this.replaySlider) this.replaySlider.value = String(Math.round(info.fraction * 1000));
  }

  setNet(text: string | null) {
    setText(this.net, text ?? '');
    toggleClass(this.net, 'warn', !!text && text.includes('!'));
  }

  showBanner(title: string, sub = '', tone: 'neutral' | 'good' | 'bad' | 'accent' = 'neutral', ms = 1600) {
    setText(this.bannerTitle, title);
    setText(this.bannerSub, sub);
    this.banner.dataset.tone = tone;
    this.banner.classList.remove('show');
    void this.banner.offsetWidth; // restart animation
    this.banner.classList.add('show');
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    if (ms > 0) this.bannerTimer = setTimeout(() => this.banner.classList.remove('show'), ms);
  }

  tick(now: number) {
    const remain = Math.max(0, this.deadline - now);
    const counting = this.currentPhase === 'planning' || this.currentPhase === 'intro' || this.currentPhase === 'locking';
    const secs = Math.ceil(remain / 1000);
    setText(this.timer, counting ? String(secs) : this.currentPhase === 'resolution' ? '▶' : '');
    this.timerBar.style.transform = `scaleX(${counting ? Math.min(1, remain / this.duration) : 0})`;
    toggleClass(this.timer, 'urgent', this.currentPhase === 'planning' && remain < 3500);
    if (this.currentPhase === 'planning' && secs !== this.lastSecond) {
      this.lastSecond = secs;
      if (secs <= 3 && secs > 0) this.onSecond?.(secs);
    }
  }

  dispose() {
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.root.remove();
  }
}
