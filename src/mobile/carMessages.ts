/** What a message notification's Reply or Mark as read needs from the app. */
export interface MessageActionDeps {
  send(kind: 'chat' | 'group', id: string, text: string): Promise<unknown>
  markRead(kind: 'chat' | 'group', id: string): Promise<unknown>
  /** Shows the sent reply under their message (text), or stops the notification waiting (none). */
  replied(conversation: string, text?: string): Promise<unknown>
}

/**
 * A reply typed on a message notification, or spoken in the car: send it, then show it there.
 * Mark as read: open the chat on the server, which marks it read.
 */
export async function handleMessageAction(d: { type: 'reply' | 'read'; conversation: string; text?: string }, deps: MessageActionDeps): Promise<void> {
  const [kind, id = ''] = String(d.conversation).split(/:(.*)/s)
  if (!id || (kind !== 'chat' && kind !== 'group')) return
  if (d.type === 'read') {
    await deps.markRead(kind, id).catch(() => {})
    return
  }
  const body = typeof d.text === 'string' ? d.text.slice(0, 4000).trim() : ''
  const sent = body ? await deps.send(kind, id, body).then(() => true, () => false) : false
  await deps.replied(d.conversation, sent ? body : undefined).catch(() => {})
}
