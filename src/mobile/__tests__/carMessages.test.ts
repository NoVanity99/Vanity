import { describe, expect, it, vi } from 'vitest'
import { handleMessageAction } from '../carMessages'

const deps = () => ({ send: vi.fn(async () => ({})), markRead: vi.fn(async () => ({})), replied: vi.fn(async () => {}) })

describe('replying from a message notification (phone or car)', () => {
  it('sends a reply to a friend and shows it under their message', async () => {
    const d = deps()
    await handleMessageAction({ type: 'reply', conversation: 'chat:f1', text: '  on my way ' }, d)
    expect(d.send).toHaveBeenCalledWith('chat', 'f1', 'on my way')
    expect(d.replied).toHaveBeenCalledWith('chat:f1', 'on my way')
  })
  it('sends to a group chat', async () => {
    const d = deps()
    await handleMessageAction({ type: 'reply', conversation: 'group:g:1', text: 'yes' }, d)
    expect(d.send).toHaveBeenCalledWith('group', 'g:1', 'yes')
  })
  it('stops the notification waiting when sending fails or nothing was said', async () => {
    const d = deps()
    d.send.mockRejectedValueOnce(new Error('offline'))
    await handleMessageAction({ type: 'reply', conversation: 'chat:f1', text: 'hi' }, d)
    expect(d.replied).toHaveBeenLastCalledWith('chat:f1', undefined)
    await handleMessageAction({ type: 'reply', conversation: 'chat:f1', text: '   ' }, d)
    expect(d.send).toHaveBeenCalledTimes(1)
    expect(d.replied).toHaveBeenLastCalledWith('chat:f1', undefined)
  })
  it('marks a chat read', async () => {
    const d = deps()
    await handleMessageAction({ type: 'read', conversation: 'group:g1' }, d)
    expect(d.markRead).toHaveBeenCalledWith('group', 'g1')
    expect(d.send).not.toHaveBeenCalled()
  })
  it('ignores anything that is not a chat', async () => {
    const d = deps()
    await handleMessageAction({ type: 'reply', conversation: 'voice', text: 'x' }, d)
    await handleMessageAction({ type: 'reply', conversation: 'friend:f1', text: 'x' }, d)
    expect(d.send).not.toHaveBeenCalled()
    expect(d.replied).not.toHaveBeenCalled()
  })
})
