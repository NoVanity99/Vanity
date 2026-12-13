import type { MessageNotice } from '@shared/ipc'
import type { FriendNote } from '@/state/friends'

/** What the Windows / Android notification says, and what clicking it opens. */
export function systemNotification(note: Omit<FriendNote, 'id'>): { title: string; body: string; action: string; message?: MessageNotice } {
  const name = note.friend.username
  // On Android a message is a conversation you can reply to, on the phone or in the car.
  const message = (conversation: string): MessageNotice => ({ conversation, title: note.group?.name ?? name, group: !!note.group, sender: name, senderKey: note.friend.id, text: note.detail ?? 'New message', avatar: note.friend.avatar ?? null })
  if (note.group) return { title: `${name} in ${note.group.name}`, body: note.detail ?? 'New message', action: `group:${note.group.id}`, message: message(`group:${note.group.id}`) }
  if (note.kind === 'message') return { title: name, body: note.detail ?? 'Sent you a message', action: `chat:${note.friend.id}`, message: message(`chat:${note.friend.id}`) }
  if (note.kind === 'playing') return { title: `${name} is playing`, body: note.friend.status.gameName ?? note.action, action: `friend:${note.friend.id}` }
  if (note.kind === 'request') return { title: 'Friend request', body: `${name} wants to be your friend.`, action: 'friends' }
  if (note.kind === 'voice') return { title: `${name} is in voice`, body: `${name} ${note.action}. Join them on the Voice page.`, action: 'voice' }
  return { title: `${name} is online`, body: `${name} ${note.action}`, action: `friend:${note.friend.id}` }
}
