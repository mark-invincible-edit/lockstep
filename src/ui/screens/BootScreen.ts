// First screen: connects to the backend, then (for new players) asks for a name and
// creates a persistent server-side profile.

import { SLOT_COLORS } from '../../shared/constants';
import { DEFAULT_LOADOUT } from '../../shared/types';
import type { App } from '../App';
import { h, setText } from '../dom';
import { dots, type Screen } from '../widgets';

export class BootScreen implements Screen {
  readonly el: HTMLElement;
  private readonly body: HTMLElement;

  constructor(private readonly app: App) {
    this.body = h('div', { class: 'boot-body' }, h('div', { class: 'boot-status' }, 'Connecting', dots()));
    this.el = h('div', { class: 'screen screen-boot' },
      h('div', { class: 'boot-card panel' },
        h('h1', { class: 'logo' }, 'LOCK', h('span', null, 'STEP')),
        h('p', { class: 'tagline' }, 'Pose in secret. Collide in public.'),
        this.body,
      ),
    );
    app.showcase.show([{ slotColor: SLOT_COLORS[0], loadout: DEFAULT_LOADOUT }], { pose: 'guard', spin: 0.25 });
  }

  askName() {
    const input = h('input', { class: 'input', maxlength: '16', placeholder: 'Fighter name', autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
    const err = h('div', { class: 'form-error' });
    const btn = h('button', { class: 'btn-primary', type: 'submit' }, 'Create fighter') as HTMLButtonElement;
    const form = h('form', { class: 'boot-form' },
      h('label', { class: 'label' }, 'Choose a name'),
      input,
      err,
      btn,
      h('p', { class: 'fineprint' }, 'Your profile, coins and unlocks are stored on the game server. This browser keeps a private key to it.'),
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (name.length < 2) {
        setText(err, 'Use at least 2 characters.');
        return;
      }
      btn.disabled = true;
      setText(err, '');
      this.app.createProfile(name).catch((e2: Error) => {
        btn.disabled = false;
        setText(err, e2.message || 'Could not create profile');
      });
    });
    this.body.replaceChildren(form);
    setTimeout(() => input.focus(), 50);
  }
}
