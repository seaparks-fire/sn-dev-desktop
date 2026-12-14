// Builds the redacted ticket text pasted into the Claude project. No Electron imports.
import type { Job } from './work';

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// Australian-style phone numbers: 04xx xxx xxx, (02) xxxx xxxx, +61 ..., 13/1300/1800 numbers.
const PHONE = /(\+?61[\s-]?|\(0\d\)\s?|\b0)\d([\s-]?\d){7,8}\b|\b1[38]00[\s-]?\d{3}[\s-]?\d{3}\b/g;

export interface RedactOptions { names: boolean; emails: boolean; phones: boolean }
const ALL: RedactOptions = { names: true, emails: true, phones: true };

export function redact(text: string, people: string[], o: RedactOptions = ALL): string {
  let out = o.emails ? text.replace(EMAIL, '[EMAIL]') : text;
  if (o.phones) out = out.replace(PHONE, '[PHONE]');
  if (!o.names) return out;
  // Longest names first, so "Jane Smith" goes before "Jane".
  for (const name of [...new Set(people)].filter((p) => p.trim().length > 1).sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(escapeRe(name), 'gi'), '[PERSON]');
  }
  return out;
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type PromptMode = 'analyse' | 'tests' | 'worknote';

// The Project's instructions cover "analyse"; the other modes say up front that they want something else.
const MODE_INTRO: Record<PromptMode, string> = {
  analyse: '',
  tests: 'Task: draft test steps for this requirement instead of the usual analysis.\n1. Manual test cases as a table (ID, steps, expected result): happy path, edge cases, negative cases, and role/access checks.\n2. An ATF test plan using standard ATF step types (Impersonate, Open a Catalog Item, Set Variable Values, Submit a Catalog Item, Validate Record, etc.), one test per scenario.',
  worknote: 'Task: draft an update for this ticket instead of the usual analysis. Give two versions, both marked DRAFT:\n1. Work note (internal, technical).\n2. Customer-visible comment (plain English, no jargon, no promised dates).',
};

export function buildPrompt(job: Job, mode: PromptMode = 'analyse', o: RedactOptions & { attachments: boolean } = { ...ALL, attachments: true }): string {
  const people = [...job.people, ...job.notes.map((n) => n.by)];
  const parts = [
    `${job.number} (${({ sc_task: 'catalog task', sc_req_item: 'requested item', incident: 'incident' })[job.table]}) · ${job.state} · ${job.priority}`,
    `Short description: ${job.shortDescription}`,
    job.description && `Description:\n${job.description}`,
    job.parent && `Context: ${job.parent}`,
    job.vars.length && (job.table !== 'incident' ? 'Catalog variables:\n' : 'Details:\n') + job.vars.map((v) => `- ${v.label}: ${v.value}`).join('\n'),
    job.notes.length && 'Recent notes (newest first):\n' + job.notes.map((n) => `- [${n.type === 'work_notes' ? 'work note' : 'comment'}] ${n.text}`).join('\n'),
    o.attachments && job.attachments.length && `Attachments (not included): ${job.attachments.join(', ')}`,
  ].filter(Boolean) as string[];
  return redact([MODE_INTRO[mode], ...parts].filter(Boolean).join('\n\n'), people, o);
}
