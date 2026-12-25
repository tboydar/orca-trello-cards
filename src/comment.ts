/**
 * What the plugin writes on a card. Always in this form, so people can tell it from a person's words,
 * and only what helps the board: no paths, hosts or anything else about this computer.
 */
function comment(what: string, facts: Record<string, string | null>): string {
  const lines = Object.entries(facts).flatMap(([name, value]) => (value ? [`- ${name}: ${value}`] : []))
  return [`🤖 **Trello Cards for Orca**: ${what}`, '', ...lines].join('\n').trim()
}

const code = (text: string | null) => (text ? `\`${text.replace(/`/g, '')}\`` : null)

export const startedComment = (agent: string, branch: string | null, at: Date) =>
  comment('an agent started on this card.', {
    Agent: agent,
    Branch: code(branch),
    Started: `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`
  })

export const doneComment = (branch: string | null, link: string | null) =>
  comment('the work on this card is ready for review.', {
    Branch: code(branch),
    'Pull request': link
  })
