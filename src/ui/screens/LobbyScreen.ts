// Matchmaking + lobby. Stage 1 (matchmaking): live room roster, open slots and the
// bot-fill countdown. Stage 2 (lobby): the locked line-up with 3D previews, styles,
// cosmetics and per-player ready state, until the host starts the match.

import { getArena } from '../../arenas/arenas';
import { SLOT_COLORS, SLOT_NAMES } from '../../shared/constants';
import type { LobbyPlayer } from '../../shared/protocol';
import type { GameMode, MatchSetup } from '../../shared/types';
import type { LobbyView } from '../../net/OnlineSession';
import type { App } from '../App';
import { clear, h, setText } from '../dom';
import { dots, itemName, lookFor, topBar, type Screen } from '../widgets';

export class LobbyScreen implements Screen {
  readonly el: HTMLElement;
  private readonly status: HTMLElement;
  private readonly sub: HTMLElement;
  private readonly roster: HTMLElement;
  private readonly countdown: HTMLElement;
  private view: LobbyView | null = null;
  private setup: MatchSetup | null = null;
  private you = '';
  private timer: ReturnType<typeof setInterval>;
  private readonly capacity: number;

  constructor(private readonly app: App, private readonly mode: GameMode, private readonly kind: 'online' | 'practice') {
    this.capacity = mode === 'duel' ? 2 : 4;
    this.status = h('div', { class: 'lobby-status' }, kind === 'online' ? 'Finding a room' : 'Setting up practice', dots());
    this.sub = h('div', { class: 'lobby-sub' }, kind === 'online' ? 'Looking for other fighters…' : 'Bots are warming up.');
    this.countdown = h('div', { class: 'lobby-countdown' });
    this.roster = h('div', { class: `lobby-roster n${this.capacity}` });
    this.el = h('div', { class: 'screen screen-lobby' },
      topBar(mode === 'duel' ? 'Duel · 1v1' : 'Free-for-all · 4 players', () => app.menu(), null,
        h('span', { class: `pill ${kind}` }, kind === 'online' ? 'ONLINE' : 'PRACTICE')),
      h('div', { class: 'lobby-head' }, this.status, this.sub, this.countdown),
      this.roster,
      h('div', { class: 'lobby-foot' },
        h('button', { class: 'btn', onclick: () => app.menu() }, 'Cancel'),
        h('p', { class: 'fineprint' }, 'Tip: a second browser tab with ?profile=2 in the URL joins as another player.'),
      ),
    );
    this.renderSlots();
    this.timer = setInterval(() => this.tick(), 100);
    // Before the line-up is known, preview just the local fighter.
    app.showcase.show([lookFor(0, app.profile.loadout)], { pose: 'stance', spin: 0.3 });
  }

  back() {
    this.app.menu();
    return true;
  }

  setLobby(v: LobbyView) {
    this.view = v;
    this.you = v.you;
    if (!this.setup) {
      const humans = v.players.length;
      setText(this.status, v.status === 'waiting' ? 'Matchmaking' : 'Match found');
      setText(this.sub, humans >= v.capacity ? 'Room full. Starting…' : `${humans}/${v.capacity} fighters in the room. Open slots fill with bots.`);
      this.renderSlots();
    } else {
      this.renderLineup();
    }
  }

  setSetup(setup: MatchSetup, you: string) {
    this.setup = setup;
    this.you = you;
    const arena = getArena(setup.arenaId);
    setText(this.status, this.kind === 'online' ? 'Lobby' : 'Practice');
    setText(this.sub, `${arena.name} · connecting fighters to the host…`);
    setText(this.countdown, '');
    this.app.renderer.setArena(arena);
    this.app.showcase.show(setup.players.map((p) => lookFor(p.slot, p.loadout)), { pose: 'guard', spin: 0.08 });
    this.renderLineup();
  }

  private tick() {
    if (this.setup || !this.view) return;
    if (this.view.fillAt !== null && this.view.status === 'waiting') {
      const s = Math.max(0, (this.view.fillAt - performance.now()) / 1000);
      setText(this.countdown, s > 0 ? `Bots fill open slots in ${s.toFixed(1)}s` : 'Filling with bots…');
    } else setText(this.countdown, '');
  }

  /** Matchmaking stage: humans so far + open slots. */
  private renderSlots() {
    clear(this.roster);
    const players: LobbyPlayer[] = this.view?.players ?? [];
    for (let i = 0; i < this.capacity; i++) {
      const p = players[i];
      if (p) {
        this.roster.append(this.card(i, p.name, p.sessionId === this.you, false, p.loadout.style, p.loadout.face, p.loadout.hat, p.connected ? 'IN ROOM' : 'RECONNECTING', p.connected));
      } else {
        this.roster.append(h('div', { class: 'lobby-card empty', style: `--slot:${SLOT_COLORS[i]}` },
          h('div', { class: 'lc-slot' }, SLOT_NAMES[i]),
          h('div', { class: 'lc-name' }, 'Searching', dots()),
          h('div', { class: 'lc-meta' }, 'A bot joins if nobody shows up'),
        ));
      }
    }
  }

  /** Lobby stage: the final line-up including bots. */
  private renderLineup() {
    const setup = this.setup;
    if (!setup) return;
    clear(this.roster);
    const lobby = new Map((this.view?.players ?? []).map((p) => [p.sessionId, p] as const));
    for (const p of setup.players) {
      let ready = true;
      let state = 'READY';
      if (!p.isBot && this.kind === 'online') {
        const lp = p.sessionId ? lobby.get(p.sessionId) : undefined;
        const isHost = p.sessionId === setup.hostSessionId;
        ready = isHost || !!lp?.ready;
        state = isHost ? 'HOST' : lp && !lp.connected ? 'DISCONNECTED' : ready ? 'READY' : 'CONNECTING';
      }
      if (p.isBot) state = `BOT · ${p.bot?.personality ?? ''} · ${p.bot?.difficulty ?? ''}`.toUpperCase();
      this.roster.append(this.card(p.slot, p.name, p.sessionId === this.you, p.isBot, p.loadout.style, p.loadout.face, p.loadout.hat, state, ready));
    }
  }

  private card(slot: number, name: string, you: boolean, bot: boolean, style: string, face: string, hat: string | null, state: string, ready: boolean): HTMLElement {
    return h('div', { class: `lobby-card${you ? ' you' : ''}${ready ? ' ready' : ''}`, style: `--slot:${SLOT_COLORS[slot]}` },
      h('div', { class: 'lc-slot' }, SLOT_NAMES[slot], you ? h('span', { class: 'tag tag-you' }, 'YOU') : null, bot ? h('span', { class: 'tag' }, 'BOT') : null),
      h('div', { class: 'lc-name' }, name),
      h('div', { class: 'lc-meta' }, h('b', null, itemName(style, 'Balanced')), ` · ${itemName(face)}${hat ? ` · ${itemName(hat)}` : ''}`),
      h('div', { class: 'lc-state' }, h('i', { class: 'lc-led' }), state),
    );
  }

  dispose() {
    clearInterval(this.timer);
  }
}
