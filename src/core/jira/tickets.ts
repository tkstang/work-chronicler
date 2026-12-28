/** Turning JIRA issues into records */

import type { JiraTicket } from '@wc-types/ticket';

import type { JiraIssue } from './api';

/** The fields a record is made from */
export const TICKET_FIELDS = [
  'summary',
  'issuetype',
  'status',
  'created',
  'resolutiondate',
  'customfield_10016',
  'description',
];

/** The record of an issue, as it is stored in the work log */
export function toTicket(
  { key, fields }: JiraIssue,
  place: { org: string; project: string; baseUrl: string },
): JiraTicket {
  // The field ID varies by JIRA instance
  const storyPoints = fields.customfield_10016;
  return {
    key,
    summary: fields.summary ?? '',
    project: place.project,
    org: place.org,
    issueType: fields.issuetype?.name ?? 'unknown',
    status: fields.status?.name ?? 'unknown',
    storyPoints: typeof storyPoints === 'number' ? storyPoints : null,
    url: `${place.baseUrl}/browse/${key}`,
    createdAt: fields.created ?? new Date().toISOString(),
    resolvedAt: fields.resolutiondate ?? null,
    linkedPRs: [],
  };
}

/** An issue's description as plain text */
export function toTicketBody({ fields: { description } }: JiraIssue): string {
  if (!description) return '';
  if (typeof description === 'string') return description;
  return 'content' in description ? extractTextFromAdf(description) : '';
}

/**
 * Extract plain text from Atlassian Document Format
 */
function extractTextFromAdf(adf: unknown): string {
  if (!adf || typeof adf !== 'object') return '';

  const doc = adf as { content?: unknown[] };
  if (!doc.content || !Array.isArray(doc.content)) return '';

  const extractFromNode = (node: unknown): string => {
    if (!node || typeof node !== 'object') return '';

    const n = node as { type?: string; text?: string; content?: unknown[] };

    if (n.type === 'text' && n.text) {
      return n.text;
    }

    if (n.content && Array.isArray(n.content)) {
      return n.content.map(extractFromNode).join('');
    }

    return '';
  };

  return doc.content
    .map((node) => {
      const text = extractFromNode(node);
      const n = node as { type?: string };
      // Add newlines after paragraphs and headings
      if (n.type === 'paragraph' || n.type?.startsWith('heading')) {
        return `${text}\n\n`;
      }
      return text;
    })
    .join('')
    .trim();
}
