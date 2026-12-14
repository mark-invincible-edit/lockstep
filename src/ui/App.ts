// Screen router and owner of the long-lived services (renderer, audio, API client,
// the current match session). Screens are plain classes that build DOM; the 3D
// stage behind them is shared (menus use the Showcase, matches use MatchClient).

import { Sfx } from '../audio/Sfx';
import { Api, ApiError, AuthStore } from '../net/api';
import { OnlineSession } from '../net/OnlineSession';
import { PracticeSession } from '../net/PracticeSession';
import { Renderer } from '../render/Renderer';
import { Showcase } from '../render/Showcase';
import { isFreeItem } from '../shared/catalog';
import type { GameMode, ItemKind, Loadout, MatchResult, MatchSetup, PlayerProfile } from '../shared/types';
import { h } from './dom';
import { loadGuestProfile, saveGuestProfile } from './guest';
import { BootScreen } from './screens/BootScreen';
import { ItemScreen } from './screens/ItemScreen';
import { LobbyScreen } from './screens/LobbyScreen';
import { MainMenu } from './screens/MainMenu';
import { ProfileScreen } from './screens/ProfileScreen';
import { ResultsScreen } from './screens/ResultsScreen';
import type { Screen } from './widgets';

type Stage = 'menu' | 'lobby' | 'game' | 'results';

export class App {
  readonly api = new Api(new AuthStore());
  readonly sfx = new Sfx();
  readonly renderer: Renderer;
  readonly showcase: Showcase;
  profile!: PlayerProfile;
  online = false;
  mode: GameMode = localStorage.getItem('lockstep.mode') === 'ffa' ? 'ffa' : 'duel';

  private readonly screenLayer: HTMLElement;
  private readonly gameLayer: HTMLElement;
  private readonly toastLayer: HTMLElement;
  private current: Screen | null = null;
  private session: OnlineSession | PracticeSession | null = null;
  private stage: Stage = 'menu';
  private results: ResultsScreen | null = null;
  private pendingRewards: { coins: number; won: boolean; note?: string } | null = null;

  constructor(root: HTMLElement, canvas: HTMLCanvasElement, fxLayer: HTMLElement) {
    this.renderer = new Renderer(canvas, fxLayer);
    this.showcase = new Showcase(this.renderer);
    this.screenLayer = h('div', { class: 'screen-layer' });
    this.gameLayer = h('div', { class: 'game-layer' });
    this.toastLayer = h('div', { class: 'toast-layer', 'aria-live': 'polite' });
    root.append(this.gameLayer, this.screenLayer, this.toastLayer);

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.current?.back?.()) e.preventDefault();
    });
    // Subtle click feedback on every button.
    root.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button:not(:disabled)')) this.sfx.click();
    });
  }

  // ------------------------------------------------------------------ boot

  async boot() {
    const boot = new BootScreen(this);
    this.show(boot);
    this.online = await this.api.health();
    if (!this.online) {
      this.profile = loadGuestProfile();
      this.menu();
      this.toast('Game server unreachable: offline practice only. Coins and the shop need the server.', 'warn', 6000);
      return;
    }
    if (this.api.token) {
      try {
        this.profile = await this.api.getProfile();
        this.menu();
        return;
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 404)) this.api.auth.clear();
        else {
          this.profile = loadGuestProfile();
          this.online = false;
          this.menu();
          this.toast(`Could not load your profile (${(err as Error).message}). Playing offline.`, 'warn', 6000);
          return;
        }
      }
    }
    boot.askName();
  }

  async createProfile(name: string) {
    this.profile = await this.api.createProfile(name);
    this.sfx.coins();
    this.menu();
    this.toast(`Welcome, ${this.profile.name}! You start with ${this.profile.coins} coins.`, 'good');
  }

  // ------------------------------------------------------------------ navigation

  show(screen: Screen) {
    this.current?.dispose?.();
    this.screenLayer.replaceChildren(screen.el);
    this.current = screen;
    this.results = screen instanceof ResultsScreen ? screen : null;
  }

  menu() {
    this.endSession();
    this.stage = 'menu';
    this.show(new MainMenu(this));
  }

  locker(tab: ItemKind = 'style') {
    this.show(new ItemScreen(this, 'locker', tab));
  }

  shop(tab: ItemKind = 'style') {
    this.show(new ItemScreen(this, 'shop', tab));
  }

  profileScreen() {
    this.show(new ProfileScreen(this));
  }

  setMode(mode: GameMode) {
    this.mode = mode;
    localStorage.setItem('lockstep.mode', mode);
  }

  // ------------------------------------------------------------------ profile

  setProfile(p: PlayerProfile) {
    const gained = p.coins - (this.profile?.coins ?? p.coins);
    this.profile = p;
    if (!this.online) saveGuestProfile(p);
    for (const el of document.querySelectorAll<HTMLElement>('.coin-amount')) el.textContent = p.coins.toLocaleString();
    if (gained > 0) {
      for (const el of document.querySelectorAll<HTMLElement>('.coin-chip')) {
        el.classList.remove('bump');
        void el.offsetWidth;
        el.classList.add('bump');
      }
    }
  }

  async equip(kind: ItemKind, itemId: string | null) {
    if (!this.online) {
      // Offline guests can only wear free items; nothing is persisted server-side.
      const loadout: Loadout = { ...this.profile.loadout };
      if (kind === 'style' || kind === 'face') {
        if (itemId && isFreeItem(itemId)) loadout[kind] = itemId;
      } else {
        loadout[kind] = itemId && isFreeItem(itemId) ? itemId : null;
      }
      this.setProfile({ ...this.profile, loadout });
      return;
    }
    this.setProfile(await this.api.equip(kind, itemId));
  }

  async buy(itemId: string) {
    if (!this.online) throw new Error('The shop needs the game server');
    this.setProfile(await this.api.buy(itemId));
    this.sfx.coins();
  }

  async rename(name: string) {
    if (!this.online) {
      this.setProfile({ ...this.profile, name: name.trim().slice(0, 16) || 'Guest' });
      return;
    }
    this.setProfile(await this.api.rename(name));
  }

  // ------------------------------------------------------------------ matches

  private deps() {
    return { api: this.api, renderer: this.renderer, sfx: this.sfx, uiRoot: this.gameLayer };
  }

  playOnline(mode: GameMode = this.mode) {
    if (!this.online) {
      this.toast('Online play needs the game server. Try Practice instead.', 'warn');
      return;
    }
    this.endSession();
    this.setMode(mode);
    this.stage = 'lobby';
    this.pendingRewards = null;
    const screen = new LobbyScreen(this, mode, 'online');
    this.show(screen);
    const session: OnlineSession = new OnlineSession(this.deps(), mode, {
      lobby: (v) => this.session === session && screen.setLobby(v),
      setup: (setup, you) => this.session === session && screen.setSetup(setup, you),
      started: () => this.session === session && this.enterGame(),
      ended: (result, setup, slot) => this.session === session && this.matchEnded(result, setup, slot, true),
      rewards: (coins, won, profile, note) => this.onRewards(coins, won, profile, note),
      error: (msg) => {
        if (this.session !== session || this.stage === 'results') return;
        this.toast(msg, 'bad');
        this.menu();
      },
      leave: () => this.session === session && this.menu(),
    });
    this.session = session;
    void session.start();
  }

  practice(mode: GameMode = this.mode) {
    this.endSession();
    this.setMode(mode);
    this.stage = 'lobby';
    this.pendingRewards = null;
    const screen = new LobbyScreen(this, mode, 'practice');
    this.show(screen);
    const session: PracticeSession = new PracticeSession(
      { renderer: this.renderer, sfx: this.sfx, uiRoot: this.gameLayer },
      mode,
      this.profile.name,
      this.profile.loadout,
      {
        started: () => this.session === session && this.enterGame(),
        ended: (result, setup, slot) => this.session === session && this.matchEnded(result, setup, slot, false),
        leave: () => this.session === session && this.menu(),
      },
    );
    this.session = session;
    screen.setSetup(session.setup, session.sessionId);
  }

  private enterGame() {
    this.stage = 'game';
    this.showcase.clear();
    (document.activeElement as HTMLElement | null)?.blur?.();
    // The HUD lives in the game layer (owned by MatchClient); this screen is empty.
    this.show({ el: h('div', { class: 'screen screen-game' }), back: () => false });
  }

  private matchEnded(result: MatchResult, setup: MatchSetup, mySlot: number, online: boolean) {
    this.stage = 'results';
    // Keep the room socket alive briefly so the server's reward message can arrive.
    if (this.session instanceof OnlineSession) this.session.dispose(20_000);
    else this.session?.dispose();
    this.session = null;
    const screen = new ResultsScreen(this, result, setup, mySlot, online);
    this.show(screen);
    if (this.pendingRewards) screen.setRewards(this.pendingRewards.coins, this.pendingRewards.won, this.pendingRewards.note);
  }

  private onRewards(coins: number, won: boolean, profile: PlayerProfile | null, note?: string) {
    if (profile) this.setProfile(profile);
    if (coins > 0) this.sfx.coins();
    this.pendingRewards = { coins, won, note };
    this.results?.setRewards(coins, won, note);
  }

  /** Leaves any running match or lobby. */
  endSession() {
    const s = this.session;
    this.session = null;
    s?.dispose();
    this.renderer.leftDragOrbits = true;
  }

  // ------------------------------------------------------------------ toasts

  toast(text: string, tone: 'good' | 'bad' | 'warn' | 'info' = 'info', ms = 3800) {
    const el = h('div', { class: `toast toast-${tone}`, role: 'status' }, text);
    this.toastLayer.append(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 400);
    }, ms);
  }
}
