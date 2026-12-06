export const APPWRITE_ANALYTICS_CONFIG = {
  endpoint: 'https://fra.cloud.appwrite.io/v1',
  projectId: '6b0c4a2f00140c4381aa',
  propertyId: '6b1476c5e7677150a8ab',
} as const

export const APPWRITE_ANALYTICS_EVENTS = [
  'signup_completed',
  'login_completed',
  'guest_session_started',
  'friend_request_sent',
  'message_sent',
  'post_published',
] as const

export type AppwriteAnalyticsEvent = typeof APPWRITE_ANALYTICS_EVENTS[number]

export function isAppwriteAnalyticsEvent(value: string): value is AppwriteAnalyticsEvent {
  return APPWRITE_ANALYTICS_EVENTS.includes(value as AppwriteAnalyticsEvent)
    && /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(value)
}
