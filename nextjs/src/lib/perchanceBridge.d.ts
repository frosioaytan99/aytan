export type PerchanceImageMessage = {
  imageDataUrl: string
  autoSend: boolean
}

export declare function parsePerchanceImageMessage(value: unknown): PerchanceImageMessage | null
