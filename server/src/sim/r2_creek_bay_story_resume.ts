import type { SqlConnection } from '../db/driver.sqlite.ts';
import { reopenR2CreekStoryJournal, type R2CreekStoryJournalRead } from './r2_creek_bay_story_journal.ts';

const MODE = 'in-process-creek-story-resume@1';
const tokenBrand: unique symbol = Symbol('owned creek story read');
export interface R2CreekStoryReadToken { readonly [tokenBrand]: true }
const denied = <R extends string>(reason: R) => Object.freeze({ status: 'denied' as const, reason });
type Reader = ReturnType<typeof reopenR2CreekStoryJournal>[number];
type Row = Extract<ReturnType<Reader['readOwn']>, { status: 'owned-milestones' }>['milestones'][number];
type Milestone = Readonly<Pick<Row, 'stage' | 'route' | 'workMode'>>;

/**
 * Explicit in-process history-only resume. Installer sees the roster and
 * distributes one already authorized open() closure to each actor, not a
 * connection, token registry, configurable account ID, or network credential.
 * The caller owns the exact disposable #760 read connection. Neither actor
 * closure writes SQLite or restores/creates a world, body, custody, or reward.
 * Acknowledgement tracks what was read in this session, not a saved quest fact.
 */
export function installR2CreekStoryResume(
  mode: typeof MODE, connection: SqlConnection, journal: R2CreekStoryJournalRead,
) {
  if (mode !== MODE) throw new Error('Explicit captive Creek Bay history installer required');
  const actors = reopenR2CreekStoryJournal(connection, journal);
  function bind(reader: Reader) {
    let active = false;
    return Object.freeze({ actorId: reader.actorId, open() {
      if (active) return denied('STORY_HISTORY_ALREADY_OPEN');
      active = true;
      let closed = false;
      let current: {
        readonly key: string; readonly milestones: readonly Milestone[]; readonly token: R2CreekStoryReadToken;
        acknowledged: boolean;
      } | null = null;
      const unavailable = () => denied('STORY_JOURNAL_UNAVAILABLE');
      function owned() {
        const r = reader.readOwn();
        if (r.status !== 'owned-milestones') {
          current = null;
          return null;
        }
        // Scope and authorization are checked by the actual #760 reader.
        // Its raw receipt keys strengthen freshness but are never exposed.
        const key = JSON.stringify(r.milestones.map(m => [m.key, m.stage, m.route, m.workMode]));
        return { key, rows: r.milestones };
      }
      const session = Object.freeze({
        read() {
          if (closed) return denied('STORY_HISTORY_CLOSED');
          const fresh = owned();
          if (fresh === null) return unavailable();
          if (current === null || current.key !== fresh.key) {
            current = {
              key: fresh.key,
              milestones: Object.freeze(fresh.rows.map(({ stage, route, workMode }) => Object.freeze({ stage, route, workMode }))),
              token: Object.freeze({ [tokenBrand]: true as const }),
              acknowledged: false,
            };
          }
          const { token, milestones, acknowledged } = current;
          return Object.freeze({
            status: 'story-history' as const, source: 'creek-bay-private-journal' as const,
            mode: 'history-only' as const, milestones, token, acknowledged,
          });
        },
        acknowledge(token: unknown) {
          if (closed) return denied('STORY_HISTORY_CLOSED');
          const seen = current;
          if (seen === null || seen.token !== token) return denied('STALE_STORY_READ');
          const fresh = owned();
          if (fresh === null) return unavailable();
          if (seen.key !== fresh.key) {
            current = null;
            return Object.freeze({ status: 'refresh' as const, reason: 'STORY_HISTORY_CHANGED' as const });
          }
          if (seen.acknowledged) return Object.freeze({ status: 'acknowledged' as const, replayed: true });
          seen.acknowledged = true;
          return Object.freeze({ status: 'acknowledged' as const, replayed: false });
        },
        close() {
          if (closed) return;
          closed = true;
          current = null;
          active = false;
        },
      });
      return Object.freeze({ status: 'history-connected' as const, session });
    } });
  }
  return Object.freeze(actors.map(bind));
}
