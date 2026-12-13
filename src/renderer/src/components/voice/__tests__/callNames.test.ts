import { describe, expect, it, vi } from 'vitest'
import type { IncomingCall } from '@shared/voiceProtocol'
import type { VoiceSnapshot } from '@/voice/client'

vi.mock('@/state/voice', () => ({ voice: { snapshot: {} }, useVoice: () => ({}), onStreamStart: () => () => {} }))
vi.mock('@/state/pulse', () => ({ usePulse: () => ({ calls: [] }), dismissCall: () => {} }))
const { callerName, roomName } = await import('../CallLayer')

const user = (username: string) => ({ id: username, username }) as never
const member = (username: string, you = false) => ({ user: user(username), you }) as unknown as VoiceSnapshot['members'][number]

describe('call names on the phone and car screens', () => {
  it('names who is calling, and the group it is from', () => {
    expect(callerName({ roomId: 'r', from: user('ann'), group: null, at: 1 } as IncomingCall)).toBe('ann')
    expect(callerName({ roomId: 'r', from: user('ann'), group: { id: 'g', name: 'Squad' }, at: 1 } as IncomingCall)).toBe('ann (Squad)')
  })
  it('names the call you are in by who else is in it, or who you are calling', () => {
    expect(roomName({ members: [member('me', true), member('ann'), member('bo')], room: null })).toBe('ann, bo')
    expect(roomName({ members: [member('me', true)], room: { ringing: [user('cy')] } as never })).toBe('cy')
    expect(roomName({ members: [], room: null })).toBe('Vanity voice')
    expect(roomName({ members: ['a', 'b', 'c', 'd', 'e'].map((n) => member(n)), room: null })).toBe('a, b, c and 2 more')
  })
})
