import { Analytics, Client, Tracking } from 'appwrite'
import { APPWRITE_ANALYTICS_CONFIG, isAppwriteAnalyticsEvent, type AppwriteAnalyticsEvent } from './appwriteAnalyticsConfig'

let tracking: Tracking | null = null
let started = false

function getTracking(): Tracking {
  if (!tracking) {
    // The app has no shared browser-side Appwrite client yet; this single client
    // is shared by Analytics and Tracking for the lifetime of the page.
    const client = new Client()
      .setEndpoint(APPWRITE_ANALYTICS_CONFIG.endpoint)
      .setProject(APPWRITE_ANALYTICS_CONFIG.projectId)
    tracking = new Tracking(new Analytics(client), APPWRITE_ANALYTICS_CONFIG.propertyId)
  }
  return tracking
}

export function startAppwriteAnalytics(): void {
  if (typeof window === 'undefined' || started) return
  const instance = getTracking()
  instance.start()
  instance.enableAutoDownloadTracking()
  started = true
}

export function trackAppwriteEvent(
  name: AppwriteAnalyticsEvent,
  props: Record<string, string | number | boolean> = {},
): void {
  if (typeof window === 'undefined' || !isAppwriteAnalyticsEvent(name)) return
  startAppwriteAnalytics()
  getTracking().track(name, { props })
}
