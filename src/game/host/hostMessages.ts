// Messages between the main thread (HostBridge) and the host simulation worker.

import type { MatchResult, MatchSetup } from '../../shared/types';
import type { ResumeData } from './MatchHost';

export type ToWorker =
  | { k: 'init'; setup: MatchSetup; resume: ResumeData | null }
  | { k: 'msg'; from: string; data: string | ArrayBuffer }
  | { k: 'peer'; sessionId: string; connected: boolean }
  | { k: 'dispose' };

export type FromWorker =
  | { k: 'ready' }
  | { k: 'send'; to: string; data: string | ArrayBuffer; reliable: boolean }
  | { k: 'log'; msg: string }
  | { k: 'started' }
  | { k: 'ended'; result: MatchResult }
  | { k: 'error'; msg: string };
