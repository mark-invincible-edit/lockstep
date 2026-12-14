// Small UI building blocks shared by several screens.

import { getItem } from '../shared/catalog';
import { SLOT_COLORS } from '../shared/constants';
import type { Loadout } from '../shared/types';
import type { RagdollLook } from '../render/RagdollView';
import { h, ICONS } from './dom';

export interface Screen {
  readonly el: HTMLElement;
  /** Escape key / back navigation. Return true when handled. */
  back?(): boolean;
  dispose?(): void;
}

export function coinChip(amount: number): HTMLElement {
  return h('div', { class: 'coin-chip', title: 'Coins' }, h('span', { class: 'coin-icon', html: ICONS.coin }), h('span', { class: 'coin-amount' }, amount.toLocaleString()));
}

export function topBar(title: string, onBack: (() => void) | null, coins: number | null, extra?: HTMLElement): HTMLElement {
  return h('header', { class: 'topbar' },
    onBack
      ? h('button', { class: 'btn-back', onclick: onBack, title: 'Back (Esc)' }, h('span', { html: ICONS.back }), 'Back')
      : h('div', { class: 'brand-mini' }, 'LOCK', h('b', null, 'STEP')),
    h('div', { class: 'topbar-title' }, title),
    h('div', { class: 'topbar-right' }, extra ?? null, coins !== null ? coinChip(coins) : null),
  );
}

export function lookFor(slot: number, loadout: Loadout): RagdollLook {
  return { slotColor: SLOT_COLORS[slot] ?? SLOT_COLORS[0], loadout };
}

export function itemName(id: string | null, fallback = '—'): string {
  return getItem(id)?.name ?? fallback;
}

/** Animated "…" free label for slots still searching. */
export function dots(): HTMLElement {
  return h('span', { class: 'dots' }, h('i'), h('i'), h('i'));
}
