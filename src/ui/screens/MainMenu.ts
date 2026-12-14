// Main menu: mode select, play / practice, links to locker, shop and profile,
// volume. The player's own fighter idles on the stage behind it.

import { getItem } from '../../shared/catalog';
import type { GameMode } from '../../shared/types';
import type { App } from '../App';
import { h, ICONS } from '../dom';
import { coinChip, itemName, lookFor, type Screen } from '../widgets';

const MODES: { id: GameMode; name: string; sub: string }[] = [
  { id: 'duel', name: 'Duel', sub: '1 v 1' },
  { id: 'ffa', name: 'Free-for-all', sub: '4 players' },
];

export class MainMenu implements Screen {
  readonly el: HTMLElement;

  constructor(private readonly app: App) {
    const p = app.profile;
    const modeBtns = MODES.map((m) =>
      h('button', { class: `mode-btn${app.mode === m.id ? ' active' : ''}`, 'aria-pressed': String(app.mode === m.id), dataset: { mode: m.id } },
        h('span', { class: 'mode-name' }, m.name), h('span', { class: 'mode-sub' }, m.sub)));
    for (const b of modeBtns) {
      b.addEventListener('click', () => {
        app.setMode(b.dataset.mode as GameMode);
        for (const o of modeBtns) {
          o.classList.toggle('active', o === b);
          o.setAttribute('aria-pressed', String(o === b));
        }
      });
    }

    const vol = h('input', { type: 'range', min: '0', max: '100', value: String(Math.round(app.sfx.volume * 100)), class: 'vol-slider', 'aria-label': 'Volume' }) as HTMLInputElement;
    vol.addEventListener('input', () => app.sfx.setVolume(Number(vol.value) / 100));

    const style = getItem(p.loadout.style);
    this.el = h('div', { class: 'screen screen-menu' },
      h('header', { class: 'menu-top' },
        h('button', { class: 'profile-chip', onclick: () => app.profileScreen(), title: 'Profile' },
          h('span', { class: 'profile-dot' }), h('span', { class: 'profile-name' }, p.name),
          h('span', { class: 'profile-sub' }, app.online ? `${p.stats.wins} wins` : 'offline')),
        app.online ? coinChip(p.coins) : h('div', { class: 'offline-chip' }, 'OFFLINE'),
      ),
      h('section', { class: 'menu-main' },
        h('h1', { class: 'logo big' }, 'LOCK', h('span', null, 'STEP')),
        h('p', { class: 'tagline' }, 'Pose in secret. Collide in public.'),
        h('div', { class: 'mode-select', role: 'group', 'aria-label': 'Game mode' }, modeBtns),
        h('button', { class: 'btn-primary big', onclick: () => app.playOnline(app.mode), disabled: !app.online },
          h('span', { html: ICONS.play }), 'Play online'),
        h('button', { class: 'btn', onclick: () => app.practice(app.mode) }, 'Practice vs bots'),
        h('nav', { class: 'menu-links' },
          h('button', { class: 'link-btn', onclick: () => app.locker() }, h('b', null, 'Customize'), h('small', null, `${style?.name ?? 'Balanced'} · ${itemName(p.loadout.face)}`)),
          h('button', { class: 'link-btn', onclick: () => app.shop(), disabled: !app.online }, h('b', null, 'Shop'), h('small', null, app.online ? 'Styles, faces, hats, colors' : 'Needs server')),
          h('button', { class: 'link-btn', onclick: () => app.profileScreen() }, h('b', null, 'Profile'), h('small', null, app.online ? `${p.stats.matches} matches` : 'Guest')),
        ),
      ),
      h('section', { class: 'menu-how' },
        h('div', { class: 'how-step' }, h('span', { class: 'how-n' }, '1'), h('div', null, h('b', null, 'Plan · 15s'), h('p', null, 'Pose limbs, crouch, aim a lunge. Nobody sees it.'))),
        h('div', { class: 'how-step' }, h('span', { class: 'how-n' }, '2'), h('div', null, h('b', null, 'Lock in'), h('p', null, 'Every plan is revealed at the same instant.'))),
        h('div', { class: 'how-step' }, h('span', { class: 'how-n' }, '3'), h('div', null, h('b', null, 'Collide'), h('p', null, 'Physics decides. Head or torso down, or ring-out, and you are out.'))),
      ),
      h('footer', { class: 'menu-foot' },
        h('label', { class: 'vol' }, h('span', { html: ICONS.sound }), vol),
      ),
    );

    app.showcase.show([lookFor(0, p.loadout)], { pose: 'guard', spin: 0.18 });
  }
}
