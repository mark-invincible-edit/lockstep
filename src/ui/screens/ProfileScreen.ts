// Player profile: name, record, collection progress.

import { CATALOG } from '../../shared/catalog';
import type { App } from '../App';
import { h, setText } from '../dom';
import { itemName, lookFor, topBar, type Screen } from '../widgets';

export class ProfileScreen implements Screen {
  readonly el: HTMLElement;

  constructor(private readonly app: App) {
    const p = app.profile;
    const owned = new Set(p.owned);
    const total = CATALOG.length;
    const have = CATALOG.filter((i) => owned.has(i.id) || i.price === 0).length;
    const rate = p.stats.matches > 0 ? Math.round((p.stats.wins / p.stats.matches) * 100) : 0;

    const input = h('input', { class: 'input', value: p.name, maxlength: '16', 'aria-label': 'Fighter name', spellcheck: 'false' });
    const msg = h('div', { class: 'form-error' });
    const save = h('button', { class: 'btn', type: 'submit' }, 'Rename');
    const form = h('form', { class: 'rename' }, input, save);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (name.length < 2) {
        setText(msg, 'Use at least 2 characters.');
        return;
      }
      save.disabled = true;
      app.rename(name)
        .then(() => {
          setText(msg, '');
          app.toast('Name saved', 'good', 1800);
        })
        .catch((err: Error) => setText(msg, err.message))
        .finally(() => (save.disabled = false));
    });

    const stat = (label: string, value: string) => h('div', { class: 'pstat' }, h('div', { class: 'pstat-v' }, value), h('div', { class: 'pstat-l' }, label));

    this.el = h('div', { class: 'screen screen-profile' },
      topBar('Profile', () => app.menu(), app.online ? p.coins : null),
      h('div', { class: 'profile-panel panel' },
        h('label', { class: 'label' }, 'Fighter name'),
        form,
        msg,
        h('div', { class: 'pstats' },
          stat('Matches', String(p.stats.matches)),
          stat('Wins', String(p.stats.wins)),
          stat('Win rate', `${rate}%`),
          stat('Coins', p.coins.toLocaleString()),
        ),
        h('div', { class: 'collection' },
          h('div', { class: 'collection-head' }, h('span', null, 'Collection'), h('span', null, `${have}/${total}`)),
          h('div', { class: 'progress' }, h('i', { style: `width:${(have / total) * 100}%` })),
        ),
        h('div', { class: 'loadout-list' },
          h('div', null, h('span', null, 'Style'), h('b', null, itemName(p.loadout.style))),
          h('div', null, h('span', null, 'Face'), h('b', null, itemName(p.loadout.face))),
          h('div', null, h('span', null, 'Hat'), h('b', null, itemName(p.loadout.hat, 'None'))),
          h('div', null, h('span', null, 'Colors'), h('b', null, itemName(p.loadout.colors, 'Player color'))),
        ),
        h('button', { class: 'btn', onclick: () => app.locker() }, 'Customize'),
        h('p', { class: 'fineprint' }, app.online
          ? 'Your progress is stored on the game server and tied to a private key saved in this browser. Clearing site data loses access to it.'
          : 'Offline guest profile. Connect to the game server to earn coins and unlock items.'),
      ),
    );
    app.showcase.show([lookFor(0, p.loadout)], { pose: 'stance', spin: 0.15 });
  }

  back() {
    this.app.menu();
    return true;
  }
}
