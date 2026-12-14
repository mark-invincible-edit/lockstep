// End-of-match screen: winner, final scores, and the coins the server granted
// (rewards are computed and paid by the backend, never by this client).

import { SLOT_COLORS } from '../../shared/constants';
import type { MatchResult, MatchSetup } from '../../shared/types';
import type { App } from '../App';
import { h, ICONS } from '../dom';
import { coinChip, dots, lookFor, type Screen } from '../widgets';

const REASON: Record<MatchResult['reason'], string> = {
  'last-standing': 'Last fighter standing',
  simultaneous: 'Simultaneous knockout, decided on points',
  'round-limit': 'Round limit reached, decided on points',
};

export class ResultsScreen implements Screen {
  readonly el: HTMLElement;
  private readonly reward: HTMLElement;

  constructor(private readonly app: App, result: MatchResult, private readonly setup: MatchSetup, mySlot: number, private readonly online: boolean) {
    const won = !result.draw && result.winner === mySlot;
    const winner = result.winner !== null ? setup.players[result.winner] : null;
    const title = result.draw ? 'DRAW' : won ? 'VICTORY' : 'DEFEAT';
    const tone = result.draw ? 'neutral' : won ? 'good' : 'bad';

    const order = setup.players.slice().sort((a, b) => {
      if (a.slot === result.winner) return -1;
      if (b.slot === result.winner) return 1;
      return (result.scores[b.slot] ?? 0) - (result.scores[a.slot] ?? 0);
    });
    const rows = order.map((p, i) =>
      h('div', { class: `res-row${p.slot === mySlot ? ' me' : ''}${p.slot === result.winner ? ' win' : ''}`, style: `--slot:${SLOT_COLORS[p.slot]}` },
        h('span', { class: 'res-rank' }, String(i + 1)),
        h('span', { class: 'res-swatch' }),
        h('span', { class: 'res-name' }, p.name, p.isBot ? h('span', { class: 'tag' }, 'BOT') : null, p.slot === mySlot ? h('span', { class: 'tag tag-you' }, 'YOU') : null),
        h('span', { class: 'res-score' }, String(result.scores[p.slot] ?? 0)),
      ));

    this.reward = h('div', { class: 'res-reward' });
    if (online) this.reward.append(h('span', { class: 'muted' }, 'Server is verifying the result', dots()));
    else this.reward.append(h('span', { class: 'muted' }, 'Practice match · no coins. Play online to earn.'));

    this.el = h('div', { class: 'screen screen-results' },
      h('div', { class: 'res-panel panel', dataset: { tone } },
        h('div', { class: 'res-kicker' }, `${setup.mode === 'duel' ? 'DUEL' : 'FREE-FOR-ALL'} · ${result.rounds} ROUND${result.rounds === 1 ? '' : 'S'}`),
        h('h1', { class: 'res-title' }, title),
        h('div', { class: 'res-reason' }, result.draw ? 'Tied on points: nobody takes it.' : `${winner?.name ?? '?'} wins · ${REASON[result.reason]}`),
        h('div', { class: 'res-table' }, rows),
        this.reward,
        h('div', { class: 'res-actions' },
          h('button', { class: 'btn-primary', onclick: () => (online ? app.playOnline(setup.mode) : app.practice(setup.mode)) }, h('span', { html: ICONS.play }), online ? 'Play again' : 'Practice again'),
          h('button', { class: 'btn', onclick: () => app.menu() }, 'Main menu'),
        ),
      ),
    );

    app.renderer.leftDragOrbits = true;
    const showcase = winner ? [lookFor(winner.slot, winner.loadout)] : setup.players.map((p) => lookFor(p.slot, p.loadout));
    app.showcase.show(showcase, { pose: winner ? 'double' : 'stance', spin: 0.2 });
  }

  setRewards(coins: number, won: boolean, note?: string) {
    if (!this.online) return;
    this.reward.replaceChildren(
      coins > 0
        ? h('div', { class: 'res-coins' },
            h('span', null, won ? 'Win bonus + participation' : 'Participation'),
            h('div', { class: 'coin-chip gain bump' }, h('span', { class: 'coin-icon', html: ICONS.coin }), h('span', null, `+${coins}`)),
            h('span', { class: 'muted' }, 'Balance ', coinChip(this.app.profile.coins)))
        : h('span', { class: 'muted' }, note ?? 'No coins this time.'),
    );
  }

  back() {
    this.app.menu();
    return true;
  }

  get matchId() {
    return this.setup.matchId;
  }
}
