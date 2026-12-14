// Locker (customize: equip / unequip owned items) and Shop (buy items) share this
// screen. Everything is rendered from the data-driven catalog; selecting an item
// previews it on the 3D fighter before buying or equipping. All purchases and
// equips go through the backend, which validates ownership and coins.

import { itemsOfKind, NULLABLE_KINDS, styleRatings, type CatalogItem } from '../../shared/catalog';
import type { ItemKind, Loadout } from '../../shared/types';
import { faceDataUrl } from '../../render/faces';
import type { App } from '../App';
import { clear, h, ICONS } from '../dom';
import { lookFor, topBar, type Screen } from '../widgets';

const TABS: { kind: ItemKind; label: string }[] = [
  { kind: 'style', label: 'Fighting styles' },
  { kind: 'face', label: 'Faces' },
  { kind: 'hat', label: 'Hats' },
  { kind: 'colors', label: 'Colors' },
];

type Mode = 'locker' | 'shop';

export class ItemScreen implements Screen {
  readonly el: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly tabBtns: HTMLButtonElement[] = [];
  private selected: CatalogItem | null = null;
  private busy = false;

  constructor(private readonly app: App, private mode: Mode, private tab: ItemKind) {
    this.grid = h('div', { class: 'item-grid', role: 'listbox' });
    this.detail = h('aside', { class: 'item-detail panel' });
    const tabs = h('div', { class: 'tabs', role: 'tablist' },
      TABS.map((t) => {
        const b = h('button', { class: 'tab', role: 'tab', onclick: () => this.setTab(t.kind) }, t.label);
        b.dataset.kind = t.kind;
        this.tabBtns.push(b);
        return b;
      }));
    const modeSwitch = h('div', { class: 'seg' },
      h('button', { class: `seg-btn${mode === 'locker' ? ' active' : ''}`, onclick: () => app.locker(this.tab) }, 'Locker'),
      h('button', { class: `seg-btn${mode === 'shop' ? ' active' : ''}`, onclick: () => app.shop(this.tab), disabled: !app.online }, 'Shop'),
    );
    this.el = h('div', { class: `screen screen-items mode-${mode}` },
      topBar(mode === 'shop' ? 'Shop' : 'Customize', () => app.menu(), app.online ? app.profile.coins : null, modeSwitch),
      h('div', { class: 'items-body' },
        h('section', { class: 'items-list' }, tabs, this.grid),
        h('div', { class: 'items-stage' }),
        this.detail,
      ),
    );
    app.renderer.leftDragOrbits = true;
    app.showcase.show([lookFor(0, app.profile.loadout)], { pose: 'guard', spin: 0 });
    this.setTab(tab);
  }

  back() {
    this.app.menu();
    return true;
  }

  private owns(it: CatalogItem) {
    return it.price === 0 || this.app.profile.owned.includes(it.id);
  }

  private equipped(it: CatalogItem) {
    const l = this.app.profile.loadout;
    return l[it.kind as keyof Loadout] === it.id;
  }

  private setTab(kind: ItemKind) {
    this.tab = kind;
    for (const b of this.tabBtns) {
      const on = b.dataset.kind === kind;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    }
    const items = this.visibleItems();
    const keep = this.selected && this.selected.kind === kind && items.includes(this.selected) ? this.selected : null;
    const equipped = items.find((i) => this.equipped(i));
    this.select(keep ?? equipped ?? items[0] ?? null);
  }

  private visibleItems(): CatalogItem[] {
    const all = itemsOfKind(this.tab) as CatalogItem[];
    if (this.mode === 'locker') return all.filter((i) => this.owns(i));
    return all.slice().sort((a, b) => Number(this.owns(a)) - Number(this.owns(b)) || a.price - b.price);
  }

  private select(it: CatalogItem | null) {
    this.selected = it;
    this.renderGrid();
    this.renderDetail();
    // Preview the selection on the fighter without equipping it.
    const loadout: Loadout = { ...this.app.profile.loadout };
    if (it) loadout[it.kind] = it.id;
    this.app.showcase.setLook(0, lookFor(0, loadout));
    if (it?.kind === 'style') this.app.showcase.setPose(0, previewPose(it.id));
  }

  private renderGrid() {
    clear(this.grid);
    const items = this.visibleItems();
    if (items.length === 0) {
      this.grid.append(h('div', { class: 'empty-note' }, 'Nothing here yet. ', this.app.online ? h('button', { class: 'link', onclick: () => this.app.shop(this.tab) }, 'Visit the shop') : 'Unlock items online.'));
      return;
    }
    for (const it of items) {
      const owned = this.owns(it);
      const card = h('button', {
        class: `item-card rarity-${it.rarity}${this.selected === it ? ' selected' : ''}${this.equipped(it) ? ' equipped' : ''}${owned ? ' owned' : ''}`,
        role: 'option',
        'aria-selected': String(this.selected === it),
        onclick: () => this.select(it),
      },
        h('div', { class: 'item-thumb' }, thumb(it)),
        h('div', { class: 'item-name' }, it.name),
        h('div', { class: 'item-price' },
          this.equipped(it) ? h('span', { class: 'badge eq' }, 'EQUIPPED')
            : owned ? h('span', { class: 'badge own' }, it.price === 0 ? 'FREE' : 'OWNED')
            : h('span', { class: 'price' }, h('span', { class: 'coin-icon', html: ICONS.coin }), it.price.toLocaleString())),
      );
      this.grid.append(card);
    }
  }

  private renderDetail() {
    const it = this.selected;
    clear(this.detail);
    if (!it) return;
    const owned = this.owns(it);
    const equipped = this.equipped(it);
    const canAfford = this.app.profile.coins >= it.price;

    const body: (HTMLElement | null)[] = [
      h('div', { class: `detail-rarity rarity-${it.rarity}` }, it.rarity.toUpperCase()),
      h('h2', { class: 'detail-name' }, it.name),
      h('p', { class: 'detail-desc' }, it.description),
    ];
    if (it.kind === 'style') {
      body.push(h('div', { class: 'stat-bars' },
        styleRatings(it.data.stats).map((r) =>
          h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, r.label), h('span', { class: 'stat-bar' }, h('i', { style: `width:${(r.value / 5) * 100}%` }))))));
      body.push(h('div', { class: 'pros-cons' },
        h('ul', { class: 'pros' }, it.data.pros.map((p) => h('li', null, p))),
        h('ul', { class: 'cons' }, it.data.cons.map((c) => h('li', null, c)))));
    }

    let action: HTMLElement;
    if (owned) {
      if (equipped) {
        action = NULLABLE_KINDS.includes(it.kind)
          ? h('button', { class: 'btn', onclick: () => this.run(() => this.app.equip(it.kind, null), `${it.name} unequipped`) }, 'Unequip')
          : h('button', { class: 'btn', disabled: true }, 'Equipped');
      } else {
        action = h('button', { class: 'btn-primary', onclick: () => this.run(() => this.app.equip(it.kind, it.id), `${it.name} equipped`) }, 'Equip');
      }
    } else if (!this.app.online) {
      action = h('button', { class: 'btn', disabled: true }, 'Needs server');
    } else {
      action = h('button', {
        class: 'btn-primary buy',
        disabled: !canAfford,
        onclick: () => this.run(async () => {
          await this.app.buy(it.id);
          await this.app.equip(it.kind, it.id);
        }, `${it.name} unlocked and equipped`),
      }, h('span', null, canAfford ? 'Buy' : 'Not enough coins'), h('span', { class: 'price' }, h('span', { class: 'coin-icon', html: ICONS.coin }), it.price.toLocaleString()));
    }
    body.push(h('div', { class: 'detail-actions' }, action));
    if (!owned && this.app.online && !canAfford) body.push(h('p', { class: 'fineprint' }, `You need ${(it.price - this.app.profile.coins).toLocaleString()} more coins. Win online matches to earn them.`));
    this.detail.append(...body.filter((x): x is HTMLElement => !!x));
  }

  private async run(fn: () => Promise<void>, okMsg: string) {
    if (this.busy) return;
    this.busy = true;
    for (const b of this.detail.querySelectorAll('button')) (b as HTMLButtonElement).disabled = true;
    try {
      await fn();
      this.app.toast(okMsg, 'good', 2200);
    } catch (err) {
      this.app.toast((err as Error).message || 'Something went wrong', 'bad');
    } finally {
      this.busy = false;
      this.app.showcase.setLook(0, lookFor(0, this.app.profile.loadout));
      this.renderGrid();
      this.renderDetail();
    }
  }
}

function previewPose(styleId: string): string {
  if (styleId.includes('kick')) return 'kickR';
  if (styleId.includes('boxer') || styleId.includes('brawler')) return 'jabR';
  if (styleId.includes('wrestler') || styleId.includes('juggernaut')) return 'brace';
  if (styleId.includes('acrobat')) return 'upperL';
  return 'guard';
}

function thumb(it: CatalogItem): HTMLElement {
  switch (it.kind) {
    case 'face':
      return h('img', { src: faceDataUrl(it.data.recipe, '#f2f4ff'), alt: '', loading: 'lazy' });
    case 'colors':
      return h('div', { class: 'swatch-pair' },
        h('i', { style: `background:${it.data.body}` }),
        h('i', { style: `background:${it.data.accent ?? it.data.body}` }),
        h('i', { class: 'joint', style: `background:${it.data.joint}` }));
    case 'style': {
      const r = styleRatings(it.data.stats);
      return h('div', { class: 'mini-bars' }, r.map((x) => h('i', { style: `height:${(x.value / 5) * 100}%` })));
    }
    case 'hat':
      return h('div', { class: 'hat-glyph', dataset: { recipe: it.data.recipe } }, it.name.slice(0, 2).toUpperCase());
  }
}
